/**
 * Transcribes again only the parts a previous run could not, and splices what
 * comes back into the transcript that run already produced.
 *
 * The parts are known: the plan that cuts a recording into parts is a pure
 * function of its duration and the engine's limit, so a recording prepares to
 * the same boundaries every time and the run recorded the bounds of what it
 * lost. That is what makes this a top-up rather than a second run: the parts
 * covering the missing stretches are sent and the rest of the recording is
 * not. A part is sent whole, though, so a plan that has grown coarser since
 * the failed run - a larger chunk size, an engine that takes the recording in
 * one request - sends more than was asked for. What the run reports having
 * sent is therefore what the session total is estimated from, rather than the
 * length of the stretches that were asked for.
 *
 * The transcript is completed wherever the run left it. Its own JSON output
 * is a serialized transcript and therefore the one lossless source, and every
 * transcript file is rewritten from it. A note the run inserted the transcript
 * into is filled in line by line, placed by the timecode links its lines open
 * with, so the user's edits around the gap survive. A recording whose outputs
 * are only subtitles or plain text cannot be spliced into without inventing
 * the segment ends and speakers those formats drop, so the retry says so
 * instead of silently degrading the transcript it was asked to complete.
 * @module transcription/retryFailedParts
 */

import type { App, TFile } from 'obsidian';
import {
	missingPartsWarning,
	overlapsRange,
	type PartFailure,
	type RecordingRange,
} from './partFailure';
import type { Transcript, TranscriptSegment } from './TranscriptTypes';
import {
	TranscriptNoteTopUp,
	type NoteTopUpAnswer,
	type RunNotes,
} from './noteTopUp';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { dominantSegmentLanguage } from './transcriptModel';
import type { CancellationToken } from '../utils/cancellation';
import {
	readRecordedTranscript,
	rewriteRecordedTranscriptFiles,
} from './recordedTranscript';
import type {
	TranscribeRunCost,
	TranscriptionSidecarAccess,
} from './TranscriptionService';
import type { FileOutput, NoteOutput } from '../sidecar/recordingSidecarModel';

/** What the retry did, in the terms the user is told it in. */
export interface RetryOutcome {
	/** Segments the top-up placed on the timeline. */
	recovered: number;
	/**
	 * Parts still missing afterwards: the ones that failed again, and the
	 * ones this top-up had no bounds to ask for.
	 */
	stillMissing: PartFailure[];
	/** Transcript files rewritten with the completed transcript. */
	rewritten: number;
	/** Notes of the run filled in with what came back. */
	updatedNotes: number;
	/**
	 * Notes of the run left as they were, because no line in them carries a
	 * timecode into the recording any more to place what came back by.
	 */
	keptNotes: number;
	/**
	 * The transcript with what came back spliced in, so whatever follows a
	 * finished run, such as its chapters, works from the completed text
	 * without reading the files back. Absent when nothing was attempted, and
	 * when the run left no JSON transcript to complete, as a note holds the
	 * text without the segment timings a transcript is made of.
	 */
	transcript?: Transcript;
	/**
	 * Seconds of audio the top-up sent, which is what it was billed for and
	 * what sizes the estimate when the engine reports no usage. Reported by
	 * the run rather than added up from the stretches asked for, because a
	 * part is sent whole and a plan coarser than the request sends more than
	 * it was asked for. Null when the run could not measure what it sent, and
	 * zero when nothing was attempted.
	 */
	sentSeconds: number | null;
	/**
	 * What the engine reported for those stretches, so the caller puts the
	 * spend into the session total by the rule every surface follows. Absent
	 * when nothing was sent.
	 */
	cost?: TranscribeRunCost;
	/** Why nothing was attempted, when nothing was. */
	blocked?: string;
}

/** Reads and writes the records the retry works from. */
export interface RetrySidecar {
	/** The parts the last run could not transcribe. */
	getFailedParts(
		path: string,
	): Promise<{ parts: PartFailure[]; recordedAt: string } | null>;
	/** Records what still could not be transcribed. */
	setFailedParts(path: string, parts: readonly PartFailure[]): Promise<void>;
	/** The transcript files and the notes the runs wrote. */
	getTranscript(
		path: string,
	): Promise<{ fileOutputs: FileOutput[]; noteOutputs: NoteOutput[] }>;
	/** Refreshes the record of a note the top-up wrote into. */
	recordNoteOutput(path: string, output: NoteOutput): Promise<void>;
}

/** What one top-up run of the engine answers with. */
export interface RetryRun {
	/** The segments that came back for the stretches that were sent. */
	transcript: Transcript;
	/** The parts that failed again. */
	missingParts: PartFailure[];
	/** What the engine reported for the run, for the session total. */
	cost: TranscribeRunCost;
	/** Seconds of audio the run actually sent; null when it could not tell. */
	sentSeconds: number | null;
}

/** Runs the missing stretches again; the service, narrowed to what is used. */
export type RetryRunner = (
	file: TFile,
	ranges: readonly RecordingRange[],
) => Promise<RetryRun>;

/** The slice of the transcription service a top-up drives. */
export interface RetryTranscriber {
	run(
		file: TFile,
		options: {
			notePathForLinks: string;
			onlyRanges: readonly RecordingRange[];
			sidecar?: TranscriptionSidecarAccess | undefined;
			skipPostProcessing?: boolean | undefined;
			token?: CancellationToken | undefined;
			onCost?: ((cost: TranscribeRunCost) => void) | undefined;
		},
	): Promise<RetryRun>;
}

/**
 * Turns the transcription service into the runner a top-up calls. The link
 * path is the recording's own: a top-up reads the segments and never renders
 * the Markdown those links would appear in.
 *
 * The sidecar travels with the run so the recovered segments carry the speaker
 * names the user assigned, exactly as a full re-run does. Without it the
 * engine's own labels come back and splice into a transcript that has since
 * been renamed, leaving one document that says both "Alice" and "Speaker 1"
 * for the same person.
 * @param service - The transcription service
 * @param sidecar - The recording's sidecar, for speaker-name continuity
 * @param token - Ends the top-up, for the plugin's unload
 * @param onCost - Told the cost so far as the engine bills it, because a
 *   top-up that fails afterwards returns nothing to read it from
 * @returns The runner
 */
export function serviceRunner(
	service: RetryTranscriber,
	sidecar?: TranscriptionSidecarAccess,
	token?: CancellationToken,
	onCost?: (cost: TranscribeRunCost) => void,
): RetryRunner {
	return async (file, ranges) => {
		const result = await service.run(file, {
			notePathForLinks: file.path,
			onlyRanges: ranges,
			...(sidecar ? { sidecar } : {}),
			token,
			onCost,
			// The rendered document is discarded here, so paying an LLM to
			// clean up or translate a handful of recovered segments buys
			// nothing and bills the user for it.
			skipPostProcessing: true,
		});
		return {
			transcript: result.transcript,
			missingParts: result.missingParts,
			cost: result.cost,
			sentSeconds: result.sentSeconds,
		};
	};
}

/** A transcript with the retried stretches replaced, and by how much. */
export interface SplicedTranscript {
	/** The completed transcript, segments in time order. */
	transcript: Transcript;
	/** How many segments the top-up placed on the timeline. */
	spliced: number;
}

/**
 * Replaces the stretches a top-up asked for with what came back for them.
 *
 * Decided by the stretches rather than by comparing segment starts. The parts
 * a recording prepares to are a function of its duration and of the settings
 * in force, so a chunk size or an engine changed between the run and the
 * top-up moves the boundaries: parts that already succeeded are sent again,
 * come back at offsets a few tenths of a second from the ones stored, and a
 * proximity test then reads them as new segments and writes the same speech
 * into the transcript twice. A stretch cannot drift, because the stretch is
 * what the top-up asked for and was billed for, so what it holds afterwards
 * is exactly what came back for it - and anything the answer carried from
 * outside it is dropped rather than added beside what is already there.
 *
 * A stretch that failed again and brought nothing back keeps what it held.
 * A part whose answer did not fit it is recorded as failed while its lines
 * that fit stay in the transcript, and replacing them with an empty answer
 * would delete billed text for no gain.
 * @param existing - The transcript the earlier run produced
 * @param recovered - Segments the retry brought back
 * @param ranges - The stretches the retry asked for
 * @param failedAgain - The stretches the retry recorded as failed
 * @returns The completed transcript and how many segments it took
 */
export function spliceSegments(
	existing: Transcript,
	recovered: readonly TranscriptSegment[],
	ranges: readonly RecordingRange[],
	failedAgain: readonly RecordingRange[] = [],
): SplicedTranscript {
	const overlaps =
		(stretches: readonly RecordingRange[]) =>
		(segment: TranscriptSegment): boolean =>
			stretches.some((range) => overlapsRange(segment, range));
	const inside = overlaps(ranges);
	const taken = recovered.filter(inside);
	const leftAsItWas = overlaps(
		failedAgain.filter((range) => !taken.some(overlaps([range]))),
	);
	const merged = [
		...existing.segments.filter(
			(segment) => !inside(segment) || leftAsItWas(segment),
		),
		...taken,
	];
	merged.sort((a, b) => a.start - b.start);
	return {
		// The language is counted again over the completed transcript, as a
		// stitched run counts it, because the stored one was measured without
		// the parts that failed and may not be the one most of the text is in.
		transcript: {
			...existing,
			segments: merged,
			language: dominantSegmentLanguage(merged) ?? existing.language,
		},
		spliced: taken.length,
	};
}

/**
 * Tops up a recording's transcript with the parts that failed.
 */
export class FailedPartRetry {
	/**
	 * @param app - Obsidian App, for reading and writing the outputs
	 * @param file - The recording to top up
	 * @param sidecar - Where the failed parts and the outputs are recorded
	 * @param run - Transcribes the given stretches of the recording
	 * @param settings - Plugin settings, for rendering lines into a note
	 */
	constructor(
		private readonly app: App,
		private readonly file: TFile,
		private readonly sidecar: RetrySidecar,
		private readonly run: RetryRunner,
		private readonly settings: AudioRecorderSettings,
	) {}

	/**
	 * Sends the recorded failed parts again and completes the transcript in
	 * the files and the notes the earlier run wrote.
	 * @returns What was recovered, what still is not, and what was rewritten
	 */
	async retry(): Promise<RetryOutcome> {
		const record = await this.sidecar.getFailedParts(this.file.path);
		const { ranges, unsent } = partitionParts(record?.parts ?? []);
		if (!record || ranges.length === 0) {
			return this.blocked(
				record
					? 'The parts that failed carry no measured end, so they cannot be asked for on their own. Transcribe the recording again instead.'
					: 'Nothing is missing from this transcript.',
			);
		}
		const section = await this.sidecar.getTranscript(this.file.path);
		// Only the recording's own transcript, never a translation: a
		// translation is a second document and topping it up would need the
		// translation pass, not the engine.
		const source = await readRecordedTranscript(
			this.app,
			section.fileOutputs,
		);
		const noteTopUp = new TranscriptNoteTopUp(
			this.app,
			this.file,
			this.settings,
		);
		const notes = await noteTopUp.notesOfRun(
			section.noteOutputs,
			record.recordedAt,
		);
		// Checked before the engine is called, so a top-up that has nowhere
		// to put its answer is never paid for.
		if (!source && notes.placeable.length === 0) {
			return this.blocked(
				notes.unplaceable.length > 0
					? 'The note this transcript was inserted into carries no timecode links into the recording any more, so the recovered lines would have no place in it. Turn on Transcript output > Include timestamps and Timestamps as player links, and transcribe again.'
					: 'Topping up needs the transcript the run wrote: its JSON transcript file, the only file format that keeps the segment timings, or the note it was inserted into. Neither is left for this recording, so set Transcript output > File format to JSON or Destination to Insert into note, and transcribe again.',
			);
		}
		const {
			transcript: recovered,
			missingParts,
			cost,
			sentSeconds,
		} = await this.run(this.file, ranges);
		const failedAgain = partitionParts(missingParts).ranges;
		const completed = source
			? spliceSegments(
					source.transcript,
					recovered.segments,
					ranges,
					failedAgain,
				)
			: null;
		// A part this top-up had no bounds for was never sent, so it is still
		// missing and stays on the record. Writing only what came back would
		// erase it, and an absent record means "nothing is missing".
		const stillMissing = [...unsent, ...missingParts];
		await this.sidecar.setFailedParts(this.file.path, stillMissing);
		const updatedNotes = await this.writeNotes(noteTopUp, notes, {
			recovered,
			ranges,
			failedAgain,
			callout: missingPartsWarning(stillMissing)?.callout ?? null,
		});
		return {
			recovered:
				completed?.spliced ??
				recovered.segments.filter((segment) =>
					ranges.some((range) => overlapsRange(segment, range)),
				).length,
			stillMissing,
			// Rewritten rather than added to, so a top-up leaves the same
			// outputs it found instead of a second set beside them.
			rewritten:
				source && completed
					? await rewriteRecordedTranscriptFiles(
							this.app,
							completed.transcript,
							source.outputs,
						)
					: 0,
			updatedNotes,
			keptNotes: notes.unplaceable.length,
			...(completed ? { transcript: completed.transcript } : {}),
			sentSeconds,
			cost,
		};
	}

	/**
	 * Fills in the run's notes and records every note of the run as written
	 * now, the ones left unchanged included. The failed parts were recorded
	 * again a moment ago, and a note older than that record reads as another
	 * run's, so without the refresh a second top-up of what failed again
	 * would pass the run's own notes by.
	 * @param noteTopUp - Writes into the notes
	 * @param notes - The run's notes
	 * @param answer - What the top-up brought back
	 * @returns How many notes changed
	 */
	private async writeNotes(
		noteTopUp: TranscriptNoteTopUp,
		notes: RunNotes,
		answer: NoteTopUpAnswer,
	): Promise<number> {
		let updated = 0;
		for (const note of notes.placeable) {
			if (await noteTopUp.write(note, answer)) {
				updated++;
			}
		}
		const writtenAt = new Date().toISOString();
		for (const note of [...notes.placeable, ...notes.unplaceable]) {
			await this.sidecar.recordNoteOutput(this.file.path, {
				...note.output,
				writtenAt,
			});
		}
		return updated;
	}

	/**
	 * An outcome that attempted nothing, and why.
	 * @param reason - What to tell the user
	 * @returns The outcome
	 */
	private blocked(reason: string): RetryOutcome {
		return {
			recovered: 0,
			stillMissing: [],
			rewritten: 0,
			updatedNotes: 0,
			keptNotes: 0,
			sentSeconds: 0,
			blocked: reason,
		};
	}
}

/**
 * Splits the recorded parts into the stretches a top-up can ask for and the
 * parts it cannot.
 *
 * A part carries a measured end only where the run cut the recording up; the
 * whole-file path has no smaller unit to send. Both halves are needed at the
 * end as well as the start, because a part that was never sent is still
 * missing and has to stay on the record beside whatever failed again.
 * @param parts - The recorded failed parts
 * @returns The stretches to transcribe again, and the parts left alone
 */
function partitionParts(parts: readonly PartFailure[]): {
	ranges: RecordingRange[];
	unsent: PartFailure[];
} {
	const ranges: RecordingRange[] = [];
	const unsent: PartFailure[] = [];
	for (const part of parts) {
		if (part.endSeconds === undefined) {
			unsent.push(part);
			continue;
		}
		ranges.push({
			startSeconds: part.startSeconds,
			endSeconds: part.endSeconds,
		});
	}
	return { ranges, unsent };
}
