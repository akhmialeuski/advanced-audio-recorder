/**
 * Keeps the names a user gave to speakers across transcriptions of the same
 * recording: read from its sidecar, applied to the fresh labels, and stored
 * back with the roster the run came back with. Names recognized by voice join
 * them where the user gave none.
 * @module transcription/storedSpeakerNames
 */

import { Notice } from 'obsidian';
import { PLUGIN_LOG_PREFIX, VOICE_CLIPS_PER_SPEAKER } from '../constants';
import {
	emptyNameMap,
	withSpeakerName,
} from '../sidecar/recordingSidecarModel';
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
import { fileNameOf } from '../utils/paths';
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
	 * Who the speakers the user has not named were recognized as by voice, the
	 * surest first; null when the run did not listen to them.
	 */
	readonly recognized?: ReadonlyMap<string, string> | null;
}

/** Names by speaker label, on a prototype-less object. */
type NameMap = ReturnType<typeof emptyNameMap>;

/**
 * The roster without the names nobody confirmed: those of an earlier voice
 * match, which a new listening replaces.
 * @param stored - The stored roster
 */
export function confirmedOnly(stored: readonly SpeakerEntry[]): SpeakerEntry[] {
	return stored.filter(({ recognized }) => !recognized);
}

/**
 * The stored names this run may apply.
 * @param stored - The stored roster
 * @param labels - The labels of this run
 * @returns The names by label, and whether one was dropped for matching
 *   another speaker's label
 */
export function applicableNames(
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

/** What became of the speakers a run recognized by voice. */
interface RecognizedNames {
	/** Who was recognized, by label; one may be labelled that way already. */
	readonly added: ReadonlyMap<string, string>;
	/** Who each speaker left without a name sounds like, by label. */
	readonly heldBack: ReadonlyMap<string, string>;
}

/**
 * Adds the names recognized by voice to the stored ones. A stored name stays,
 * and a person gets one speaker: a second one under the same name would merge
 * two speakers in every output, which no later rename can undo, on nothing but
 * a likeness. That one keeps its label, for the user to decide. A name stored
 * for a label this run did not return is free: nobody here has it.
 * @param names - The stored names by label, added to
 * @param recognized - The recognized ones, the surest first
 * @param labels - The labels of this run, which are no names either
 * @param stored - The stored roster, which keeps the labels of earlier runs
 */
function addRecognized(
	names: NameMap,
	recognized: ReadonlyMap<string, string>,
	labels: readonly string[],
	stored: readonly SpeakerEntry[],
): RecognizedNames {
	const taken = new Set([
		...labels,
		// No name may equal a label the roster holds, or Rename speakers could
		// not tell the two apart
		...stored.map(({ label }) => label),
		...labels.flatMap((label) => names[label] ?? []),
	]);
	const added = new Map<string, string>();
	const heldBack = new Map<string, string>();

	for (const [label, name] of recognized) {
		if (names[label] !== undefined) {
			continue;
		}

		// The engine labelled the speaker by name, and the voice agrees
		if (name === label) {
			added.set(label, name);
			continue;
		}
		if (taken.has(name)) {
			heldBack.set(label, name);
			continue;
		}

		names[label] = name;
		taken.add(name);
		added.set(label, name);
	}

	return { added, heldBack };
}

/**
 * Tells whom a run recognized by voice, so a wrong name does not go unseen,
 * and who may be the same person under a second label.
 * @param path - Vault path of the recording
 * @param outcome - What became of the names recognized
 */
function tellRecognized(
	path: string,
	{ added, heldBack }: RecognizedNames,
): void {
	const recording = fileNameOf(path);
	if (added.size + heldBack.size === 0) {
		new Notice(`No speaker of ${recording} was recognized by voice.`);
	}

	if (added.size > 0) {
		new Notice(
			`Recognized by voice in ${recording}: ` +
				`${[...added.values()].join(', ')}. ` +
				'Correct a wrong name with "Rename speakers".',
		);
	}

	heldBack.forEach((name, label) => {
		new Notice(
			`${label} in ${recording} also sounds like ${name} and kept its ` +
				'label. Merge them with "Rename speakers" if it is one person.',
		);
	});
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
 * @param guessed - The labels whose name is a voice match nobody confirmed
 */
function namedRoster(
	transcript: Transcript,
	names: NameMap,
	guessed: ReadonlySet<string>,
): SpeakerEntry[] {
	return freshRoster(transcript).map((entry) => {
		const name = names[entry.label];
		if (!name) {
			return entry;
		}
		return guessed.has(entry.label)
			? { ...entry, name, recognized: true }
			: { ...entry, name };
	});
}

/**
 * The stored speakers this run did not return whose name it gave to another
 * one, or whose guessed name it returned as a label, without that name. Kept on both, it would merge the two once an engine
 * returns both labels, and no rename could tell them apart.
 * @param stored - The stored roster
 * @param labels - The labels of this run
 * @param added - The names recognized in this run, by label
 */
function namesMovedAway(
	stored: readonly SpeakerEntry[],
	labels: readonly string[],
	added: ReadonlyMap<string, string>,
): SpeakerEntry[] {
	const [returned, moved] = [new Set(labels), new Set(added.values())];
	return stored
		.filter(
			({ label, name, recognized }) =>
				name !== undefined &&
				!returned.has(label) &&
				(moved.has(name) || (recognized && returned.has(name))),
		)
		.map((entry) => withSpeakerName(entry, ''));
}

/**
 * Settles what each speaker of this run is called. A listening replaces the
 * names of an earlier one, and leaves those the user gave.
 * @param stored - The stored roster
 * @param labels - The labels of this run
 * @param recognized - Whom the run recognized, null when it did not listen
 */
function settledNames(
	stored: readonly SpeakerEntry[],
	labels: readonly string[],
	recognized: ReadonlyMap<string, string> | null | undefined,
): ReturnType<typeof applicableNames> & { outcome: RecognizedNames | null } {
	if (!recognized) {
		return { ...applicableNames(stored, labels), outcome: null };
	}

	const given = applicableNames(confirmedOnly(stored), labels);
	return {
		...given,
		outcome: addRecognized(given.names, recognized, labels, stored),
	};
}

/**
 * What a whole-recording run writes over the stored roster.
 * @param stored - The stored roster
 * @param transcript - The transcript with its original labels
 * @param names - The names that apply, by label
 * @param outcome - The names recognized, null when nobody was listened to
 */
function refreshedRoster(
	stored: readonly SpeakerEntry[],
	transcript: Transcript,
	names: NameMap,
	outcome: RecognizedNames | null,
): SpeakerEntry[] {
	const added = outcome?.added ?? new Map<string, string>();
	const guessed = outcome
		? [...added.keys()]
		: stored.flatMap(({ label, recognized }) =>
				recognized ? [label] : [],
			);

	return [
		...namedRoster(transcript, names, new Set(guessed)),
		...namesMovedAway(stored, transcript.speakers, added),
	];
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
		const { speakers: labels } = transcript;
		const { names, droppedCollisions, outcome } = settledNames(
			stored,
			labels,
			run.recognized,
		);

		if (run.wholeRecording) {
			await sidecar.setSpeakers(
				path,
				refreshedRoster(stored, transcript, names, outcome),
				run.participants,
			);
		}

		if (outcome) {
			tellRecognized(path, outcome);
		}
		tellDoubtfulNames(
			droppedCollisions,
			run.wholeRecording && labelsChanged(stored, labels),
		);

		return renameSpeakers(transcript, names);
	} catch (error) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Failed to apply stored speaker names for ${path}:`,
			error,
		);
		return transcript;
	}
}
