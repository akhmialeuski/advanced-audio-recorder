/**
 * High-level entry point that runs the transcription pipeline and writes
 * its outputs (sidecar file and/or in-note Markdown) according to
 * settings. Shared by the command, the context menu, and the
 * transcribe-on-save hook.
 * @module transcription/runTranscription
 */

import type { App, TFile } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { TranscriptDestination } from './TranscriptTypes';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import type { SpeakerRecognizer } from './recognizedSpeakers';
import type {
	FileOutput,
	NoteOutput,
	NoteOutputTemplates,
	TranscriptProvenance,
} from '../sidecar/recordingSidecarModel';
import {
	TranscriptionService,
	type CancellationToken,
	type TranscribeRunCost,
	type TranscribeRunResult,
	type TranscriptionServiceDeps,
	type TranscriptionSidecarAccess,
} from './TranscriptionService';
import {
	insertTranscriptFileLink,
	insertTranscriptIntoNote,
	notifyTranscriptWritten,
	writeTranscriptFile,
} from './transcriptOutput';
import type { PartFailure } from './partFailure';
import { TemplateOutput } from './llmPostProcess';
import { writeTemplateNote } from './templateNoteOutput';
import { withTranscriptOverrides } from './templatePass';
import { transcriptMarkdownOptions } from './transcriptFormat';
import type { NoticeAction } from '../obsidian/actionNotice';
import type { TermsAction } from './termsOffer';

/**
 * The sidecar surface a transcribe-and-write run needs: the service's name
 * continuity plus registration of the outputs this run actually wrote (with
 * the exact paths and the render templates in effect). Implemented by
 * `RecordingSidecarStore`; structural so tests can stub it.
 */
export interface TranscriptOutputSidecar extends TranscriptionSidecarAccess {
	/** Records (or refreshes) a note this run inserted the transcript into. */
	recordNoteOutput(path: string, output: NoteOutput): Promise<void>;
	/** Records (or refreshes) a transcript file this run wrote. */
	recordFileOutput(path: string, output: FileOutput): Promise<void>;
	/** Records the provenance (language/engine/timestamp) of this run. */
	recordProvenance(
		path: string,
		provenance: TranscriptProvenance,
	): Promise<void>;
	/**
	 * Records what this run could not transcribe, so exactly those parts can
	 * be asked for again. An empty list clears the previous record.
	 */
	setFailedParts(path: string, parts: readonly PartFailure[]): Promise<void>;
}

/**
 * How the note's transcript lines were written: the settings, with what a
 * note template changed about them, through the same overrides the template
 * rendered with. Splitting or merging a line and filling in a part that
 * failed read the lines back, and write new ones, by this record.
 * @param settings - The run's settings
 * @param result - What the run produced
 */
function noteOutputTemplates(
	settings: AudioRecorderSettings,
	result: TranscribeRunResult,
): NoteOutputTemplates {
	return withTranscriptOverrides(
		transcriptMarkdownOptions(settings),
		result.noteTranscript?.overrides ?? {},
	);
}

/**
 * The record of the note a run inserted its transcript into, as the run
 * wrote it: the lines with what a note template changed about them, and the
 * heading the transcript stands under, which a template may write between
 * the heading the note is inserted under and the transcript.
 * @param settings - The run's settings
 * @param result - What the run produced
 * @param written - Where the note is, and when it was written
 */
function noteOutputRecord(
	settings: AudioRecorderSettings,
	result: TranscribeRunResult,
	written: Pick<NoteOutput, 'path' | 'writtenAt'>,
): NoteOutput {
	return {
		...written,
		templates: noteOutputTemplates(settings, result),
		heading: result.noteTranscript?.heading ?? settings.transcriptHeading,
	};
}

/**
 * Whether a transcript destination writes into the recording's note.
 * @param destination - The destination
 */
function writesIntoNote(destination: TranscriptDestination): boolean {
	return (
		destination === TranscriptDestination.Note ||
		destination === TranscriptDestination.Both
	);
}

/**
 * Writes the run's Markdown into a note: the recording's, or where the note
 * template that wrote it sends it, with its properties. What a template wrote
 * is a note whatever the transcript destination says: a destination that
 * keeps the transcript out of the recording's note sends it to a note of its
 * own, since the transcript file holds only the transcript and the parts the
 * calls were paid for would be lost.
 * @param app - Obsidian App
 * @param settings - The run's settings
 * @param file - The recording
 * @param notePath - The recording's note; '' when there is none
 * @param result - What the run produced
 * @returns The path of the note written, null when none was or could be
 */
async function writeNote(
	app: App,
	settings: AudioRecorderSettings,
	file: TFile,
	notePath: string,
	result: TranscribeRunResult,
): Promise<string | null> {
	const intoNote = writesIntoNote(settings.transcriptDestination);
	const markdown = result.translation
		? `${result.markdown}\n\n### ${result.translation.language}\n\n${result.translation.markdown}`
		: result.markdown;
	const template = result.noteTemplate;
	if (template) {
		return writeTemplateNote(app, {
			recording: file,
			notePath,
			markdown,
			heading: settings.transcriptHeading,
			templateName: template.name,
			properties: template.properties,
			output: intoNote
				? settings.llmTemplateOutput
				: TemplateOutput.Separate,
		});
	}
	if (!intoNote) {
		return null;
	}
	const inserted = await insertTranscriptIntoNote(
		app,
		notePath,
		markdown,
		settings.transcriptHeading,
		file,
	);
	return inserted ? notePath : null;
}

/**
 * Where the run's transcript came from, as the sidecar keeps it.
 * @param result - What the run produced
 * @param writtenAt - When its outputs were written, for a transcript that
 *   does not say when it was made
 */
function provenanceOf(
	result: TranscribeRunResult,
	writtenAt: string,
): TranscriptProvenance {
	const { language, model, createdAt } = result.transcript;
	return {
		...(language ? { language } : {}),
		...(model ? { model } : {}),
		createdAt: createdAt ?? writtenAt,
	};
}

/**
 * Records what the run could not transcribe. Written whatever the run
 * produced, and before the output records: an absent record has to mean
 * "nothing is missing", so a run that came back whole must clear what an
 * earlier one left behind. Best-effort, as every sidecar write of a run is.
 * @param sidecar - The recording's sidecar
 * @param file - The recording
 * @param result - What the run produced
 */
async function recordFailedParts(
	sidecar: TranscriptOutputSidecar,
	file: TFile,
	result: TranscribeRunResult,
): Promise<void> {
	try {
		await sidecar.setFailedParts(file.path, result.missingParts);
	} catch (error) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Failed to record the missing parts of ${file.path}:`,
			error,
		);
	}
}

/** Options for a full transcribe-and-write run. */
export interface TranscribeFileOptions {
	/** Source note path used to generate relative timecode links. */
	notePathForLinks: string;
	/** Progress callback. */
	onProgress?: ((fraction: number, label: string) => void) | undefined;
	/** Running-cost callback (cumulative, after each completed part). */
	onCost?: (cost: TranscribeRunCost) => void;
	/**
	 * Pre-read audio bytes, passed through to the service so a caller that
	 * already holds the file's bytes avoids a second full-file read.
	 */
	audioBytes?: ArrayBuffer | undefined;
	/** Cancellation token. */
	token?: CancellationToken | undefined;
	/**
	 * Recording sidecar store: lets the run re-apply stored speaker names and
	 * register the outputs it wrote. Without it, speaker names are neither
	 * re-applied nor renamable later, and no output record is kept.
	 */
	sidecar?: TranscriptOutputSidecar | undefined;
	/** Recognizes speakers by voice, when the settings ask for it. */
	recognizeSpeakers?: SpeakerRecognizer | undefined;
	/**
	 * Builds the button the final notice offers for the terms a note
	 * template's glossary collected; without it, no terms are offered.
	 */
	termsAction?: TermsAction | undefined;
}

/**
 * The button offering the run's new terms to its dictionary, or null when
 * there are none or nothing builds the button.
 * @param settings - The run's settings
 * @param result - What the run came to
 * @param action - Builds the button from the dictionary as it is now
 */
async function termsActionOf(
	settings: AudioRecorderSettings,
	result: TranscribeRunResult,
	action: TermsAction | undefined,
): Promise<NoticeAction | null> {
	const terms = result.noteTemplate?.terms ?? [];
	return action && terms.length > 0 ? action(settings, terms) : null;
}

/**
 * Transcribes a file and writes the configured outputs.
 * @param app - Obsidian App
 * @param getSettings - Returns current plugin settings
 * @param file - Audio file to transcribe
 * @param options - Run options
 * @param deps - Optional provider factories (injected in tests)
 * @returns The transcription result
 */
export async function transcribeFile(
	app: App,
	getSettings: () => AudioRecorderSettings,
	file: TFile,
	options: TranscribeFileOptions,
	deps: TranscriptionServiceDeps = {},
): Promise<TranscribeRunResult> {
	const settings = getSettings();
	const service = new TranscriptionService(app, getSettings, deps);

	const result = await service.run(file, {
		notePathForLinks: options.notePathForLinks,
		onProgress: options.onProgress,
		onCost: options.onCost,
		audioBytes: options.audioBytes,
		token: options.token,
		// One injection channel: the same store serves speaker-name
		// continuity inside the run and output registration below.
		sidecar: options.sidecar,
		recognizeSpeakers: options.recognizeSpeakers,
	});

	// The recording's note as the run left it: a note template's Templater
	// commands may have renamed or moved it.
	const recordingNote = result.notePath;
	const destination = settings.transcriptDestination;
	const wantsFile =
		destination === TranscriptDestination.File ||
		destination === TranscriptDestination.Both ||
		destination === TranscriptDestination.Link;
	const wantsNote = writesIntoNote(destination);
	const wantsLink = destination === TranscriptDestination.Link;

	let transcriptFile: TFile | null = null;
	if (wantsFile) {
		transcriptFile = await writeTranscriptFile(
			app,
			file,
			result.transcript,
			settings.transcriptFileFormat,
		);
	}
	// A translation is a second document with the same timings, so it takes
	// the same route as the original and is named by its language rather than
	// colliding with it. Written whenever a file is wanted, so the subtitle
	// formats come out translated with no further work.
	let translationFile: TFile | null = null;
	if (wantsFile && result.translation) {
		translationFile = await writeTranscriptFile(
			app,
			file,
			result.translation.transcript,
			settings.transcriptFileFormat,
			result.translation.language,
		);
	}
	// The note the transcript went into: the recording's, or the one a
	// template wrote apart, which every template run writes.
	const notePath = await writeNote(
		app,
		settings,
		file,
		recordingNote,
		result,
	);
	const inserted = notePath !== null;
	let linkInserted = false;
	if (wantsLink && transcriptFile) {
		linkInserted = await insertTranscriptFileLink(
			app,
			recordingNote,
			transcriptFile,
			settings.transcriptHeading,
			file,
		);
	}
	// Safety net: a completed (and, on a paid API, already-billed) transcript
	// must never be silently dropped. If in-note output was the only requested
	// destination but the insert failed (the note is gone or refused the write), write a
	// sidecar file instead of reporting a hollow success.
	let savedAsFallback = false;
	if (wantsNote && !inserted && transcriptFile === null) {
		transcriptFile = await writeTranscriptFile(
			app,
			file,
			result.transcript,
			settings.transcriptFileFormat,
		);
		savedAsFallback = true;
	}
	// Register what this run actually wrote in the recording's sidecar - the
	// exact file path (collision suffix included) and, for the note, the
	// render templates and heading of this run's settings snapshot - so a
	// later rename rewrites by recorded fact instead of guessing from current
	// settings, and any consumer can tell where the transcript lives. Every
	// run registers, diarized or not: absence of records must always mean "no
	// transcript", never "a transcript this feature ignored". Best-effort: a
	// sidecar failure never fails a completed (and possibly billed) run.
	if (options.sidecar) {
		await recordFailedParts(options.sidecar, file, result);
	}
	if (options.sidecar && (transcriptFile || inserted)) {
		try {
			const writtenAt = new Date().toISOString();
			if (transcriptFile) {
				await options.sidecar.recordFileOutput(file.path, {
					path: transcriptFile.path,
					format: settings.transcriptFileFormat,
					writtenAt,
				});
			}
			if (translationFile && result.translation) {
				await options.sidecar.recordFileOutput(file.path, {
					path: translationFile.path,
					format: settings.transcriptFileFormat,
					writtenAt,
					language: result.translation.language,
				});
			}
			if (inserted) {
				await options.sidecar.recordNoteOutput(
					file.path,
					noteOutputRecord(settings, result, {
						path: notePath ?? recordingNote,
						writtenAt,
					}),
				);
			}
			await options.sidecar.recordProvenance(
				file.path,
				provenanceOf(result, writtenAt),
			);
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to record transcript outputs for ${file.path}:`,
				error,
			);
		}
	}
	notifyTranscriptWritten(
		{
			inserted,
			filePath: transcriptFile?.path ?? null,
			noteRequested: wantsNote,
			savedAsFallback,
			linkRequested: wantsLink,
			linkInserted,
		},
		await termsActionOf(settings, result, options.termsAction),
	);
	return result;
}
