/**
 * Keeps the names a user gave to speakers across transcriptions of the same
 * recording: read from its sidecar, applied to the fresh labels, and stored
 * back with the roster the run came back with. Names recognized by voice join
 * them where the user gave none.
 * @module transcription/storedSpeakerNames
 */

import { Notice } from 'obsidian';
import { PLUGIN_LOG_PREFIX, VOICE_CLIPS_PER_SPEAKER } from '../constants';
import { emptyNameMap } from '../sidecar/recordingSidecarModel';
import type {
	ParticipantUpdate,
	SpeakerEntry,
	TranscriptSection,
} from '../sidecar/recordingSidecarModel';
import {
	collectFirstTurns,
	collectLongestTurns,
	renameSpeakers,
} from './transcriptModel';
import type { Transcript } from './TranscriptTypes';

/**
 * The narrow slice of the recording sidecar store the service needs: read the
 * stored transcript section (for previously assigned speaker names) and write
 * the refreshed roster back. Kept structural so tests can stub it without the
 * real store.
 */
export interface TranscriptionSidecarAccess {
	/** Returns the stored transcript section for a recording path. */
	getTranscript(path: string): Promise<TranscriptSection>;
	/**
	 * Replaces the speaker roster for a recording path and, in the same write,
	 * merges the run's participant roster into the recording's own.
	 */
	setSpeakers(
		path: string,
		entries: readonly SpeakerEntry[],
		participants?: ParticipantUpdate,
	): Promise<void>;
}

/**
 * What a run writes to the recording's stored roster, beside its speakers.
 */
export interface RosterRefresh {
	/** The run's participant profile, recorded with the roster. */
	readonly participants: ParticipantUpdate;
	/**
	 * Whether the transcript covers the whole recording. Only then is the
	 * roster refreshed from it: a restricted run sees the speakers of the
	 * stretches it was asked for and nothing else, so writing its list back
	 * dated every speaker's first turn to inside that stretch, reordered the
	 * roster the rename dialog reads, and warned that the labels had changed
	 * on a top-up that changed nothing. The names are applied either way,
	 * which is what a restricted run wants the stored roster for.
	 */
	readonly wholeRecording: boolean;
	/**
	 * Who the speakers without a stored name were recognized as by voice, the
	 * surest first; null when the run did not listen to them.
	 */
	readonly recognized?: ReadonlyMap<string, string> | null;
}

/** Names by speaker label, on a prototype-less object. */
type NameMap = ReturnType<typeof emptyNameMap>;

/**
 * The stored names this run may apply.
 * @param stored - The stored roster
 * @param labels - The labels of this run
 * @returns The names by label, and whether one was dropped for matching
 *   another speaker's label
 */
function applicableNames(
	stored: readonly SpeakerEntry[],
	labels: readonly string[],
): { names: NameMap; droppedCollisions: boolean } {
	const runLabels = new Set(labels);
	// A null-prototype map keeps hostile engine labels ("toString",
	// "__proto__") plain data keys instead of resolving to inherited
	// Object.prototype members.
	const names = emptyNameMap();
	let droppedCollisions = false;

	for (const entry of stored) {
		if (!entry.name) {
			continue;
		}
		// A stored name equal to a DIFFERENT label of this run would render
		// two speakers identically and merge them in every output - the
		// ambiguity no later rename can undo. Such a name is neither applied
		// nor carried into the refreshed roster.
		if (runLabels.has(entry.name)) {
			droppedCollisions = true;
			continue;
		}
		names[entry.label] = entry.name;
	}

	return { names, droppedCollisions };
}

/**
 * Adds the names recognized by voice to the stored ones. A stored name stays,
 * and a person gets one speaker: a second one under the same name would merge
 * two speakers in every output, which no later rename can undo, on nothing but
 * a likeness. That one keeps its label, for the user to decide.
 * @param names - The stored names by label, added to
 * @param recognized - The recognized ones, the surest first
 * @param labels - The labels of this run, which are no names either
 * @returns The names added
 */
function addRecognized(
	names: NameMap,
	recognized: ReadonlyMap<string, string>,
	labels: readonly string[],
): string[] {
	const taken = new Set([...labels, ...Object.values(names)]);
	const added: string[] = [];

	for (const [label, name] of recognized) {
		if (names[label] === undefined && !taken.has(name)) {
			names[label] = name;
			taken.add(name);
			added.push(name);
		}
	}

	return added;
}

/** Tells whom a run named by voice, so a wrong name does not go unseen. */
function tellRecognized(path: string, added: readonly string[]): void {
	const recording = path.slice(path.lastIndexOf('/') + 1);
	new Notice(
		added.length === 0
			? `No speaker of ${recording} was recognized by voice.`
			: `Recognized by voice in ${recording}: ${added.join(', ')}. ` +
					'Correct a wrong name with "Rename speakers".',
	);
}

/**
 * The speakers of a transcript and where they talk, without names.
 * @param transcript - The transcript with its original labels, so the
 *   first-turn offsets are keyed by the same labels the roster stores
 */
export function freshRoster(transcript: Transcript): SpeakerEntry[] {
	const firstTurns = collectFirstTurns(transcript.segments);
	const longestTurns = collectLongestTurns(
		transcript.segments,
		VOICE_CLIPS_PER_SPEAKER,
	);

	return transcript.speakers.map((label) => {
		const turn = firstTurns.get(label);
		const longest = longestTurns.get(label);

		return {
			label,
			...(turn && longest
				? {
						firstStart: turn.start,
						firstEnd: turn.end,
						longestTurns: longest,
					}
				: {}),
		};
	});
}

/**
 * The roster a whole-recording run stores.
 * @param transcript - The transcript with its original labels
 * @param names - The names that apply, by label
 */
function namedRoster(transcript: Transcript, names: NameMap): SpeakerEntry[] {
	return freshRoster(transcript).map((entry) => {
		const name = names[entry.label];
		return name ? { ...entry, name } : entry;
	});
}

/**
 * Tells the user to check the stored names where this run gave cause to.
 * @param droppedCollisions - Whether a name matched another speaker's label
 * @param changedLabels - Whether the run came back with other labels
 */
function tellDoubtfulNames(
	droppedCollisions: boolean,
	changedLabels: boolean,
): void {
	if (droppedCollisions) {
		new Notice(
			"A stored speaker name matched another speaker's label " +
				'in this run and was not applied; check the assigned ' +
				'names.',
		);
	}
	if (changedLabels) {
		new Notice(
			'Speaker labels changed since the last transcription; ' +
				'check the assigned names.',
		);
	}
}

/**
 * Whether a run came back with other labels than the roster stored,
 * order-insensitive. A first run has nothing stored to differ from.
 */
function labelsChanged(
	previous: readonly SpeakerEntry[],
	current: readonly string[],
): boolean {
	if (previous.length === 0) {
		return false;
	}
	const set = new Set(previous.map((entry) => entry.label));
	return (
		previous.length !== current.length ||
		!current.every((label) => set.has(label))
	);
}

/**
 * Applies the speaker names stored in the recording's sidecar to a fresh
 * diarized transcript and writes the refreshed roster back: labels that
 * reappeared keep their assigned names, new labels join unnamed, and
 * labels that vanished keep their stored entries for a future run. When
 * the label composition changed against the stored roster, the user is
 * warned - engines number speakers per run, so "Speaker 2" may not be the
 * same person as last time. A stored name that collides with another
 * label of this run is dropped (applying it would render two speakers
 * identically and merge them beyond repair) and the user is told to
 * re-check the names. The refreshed roster also carries each speaker's
 * first-turn offsets, which is what lets the rename dialog play a sample of
 * a speaker instead of asking the user to remember who they were, and the
 * run's participant names, so the recording carries its own roster.
 * Best-effort: any sidecar failure leaves the transcript untouched rather
 * than failing a paid run.
 * @param sidecar - The recording's stored roster; null for a stateless run
 * @param path - Vault path of the transcribed recording
 * @param transcript - Fresh diarized transcript with original labels
 * @param run - What the roster is refreshed from
 * @returns The transcript with stored names applied (or unchanged)
 */
export async function applyStoredSpeakerNames(
	sidecar: TranscriptionSidecarAccess | null,
	path: string,
	transcript: Transcript,
	run: RosterRefresh,
): Promise<Transcript> {
	if (!sidecar || transcript.speakers.length === 0) {
		return transcript;
	}
	try {
		const { speakers: stored } = await sidecar.getTranscript(path);
		const { names, droppedCollisions } = applicableNames(
			stored,
			transcript.speakers,
		);
		const added = run.recognized
			? addRecognized(names, run.recognized, transcript.speakers)
			: null;
		const renamed = renameSpeakers(transcript, names);

		if (run.wholeRecording) {
			await sidecar.setSpeakers(
				path,
				namedRoster(transcript, names),
				run.participants,
			);
		}

		if (added) {
			tellRecognized(path, added);
		}

		tellDoubtfulNames(
			droppedCollisions,
			run.wholeRecording && labelsChanged(stored, transcript.speakers),
		);

		return renamed;
	} catch (error) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Failed to apply stored speaker names for ${path}:`,
			error,
		);
		return transcript;
	}
}
