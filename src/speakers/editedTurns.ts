/**
 * Where the speakers of a recording are listened to once lines of its
 * transcript were split or merged. Such an edit gives speech to somebody else,
 * and a voice taken from the old turns would be a mix of two people under one
 * name, so the turns follow the edit. No DOM or I/O; unit tested directly.
 * @module speakers/editedTurns
 */

import { VOICE_CLIPS_PER_SPEAKER } from '../constants';
import type { SpeakerEntry } from '../sidecar/recordingSidecarModel';
import {
	collectLongestTurns,
	type SpeakerTurn,
} from '../transcription/transcriptModel';
import type {
	Transcript,
	TranscriptSegment,
} from '../transcription/TranscriptTypes';

/** The name the transcript shows a speaker under. */
const shownName = ({ label, name }: SpeakerEntry): string => name ?? label;

/** The turns a speaker is listened to in, before the edit. */
function storedTurns(entry: SpeakerEntry): readonly SpeakerTurn[] {
	if (entry.longestTurns) {
		return entry.longestTurns;
	}
	return entry.firstStart === undefined || entry.firstEnd === undefined
		? []
		: [{ start: entry.firstStart, end: entry.firstEnd }];
}

/** Cuts a stretch out of a turn, leaving what is before and after it. */
function without(turn: SpeakerTurn, cut: SpeakerTurn): SpeakerTurn[] {
	if (cut.end <= turn.start || cut.start >= turn.end) {
		return [turn];
	}
	return [
		{ start: turn.start, end: cut.start },
		{ start: cut.end, end: turn.end },
	].filter(({ start, end }) => end > start);
}

/**
 * Cuts out of a speaker's turns what the edit gave to somebody else.
 * @returns What is left, longest first, or null when nothing was theirs
 */
function turnsLeft(
	entry: SpeakerEntry,
	pieces: readonly TranscriptSegment[],
): SpeakerTurn[] | null {
	const stored = storedTurns(entry);
	const given = pieces.filter(({ speaker }) => speaker !== shownName(entry));
	const left = given.reduce<readonly SpeakerTurn[]>(
		(turns, piece) => turns.flatMap((turn) => without(turn, piece)),
		stored,
	);

	const untouched =
		left.length === stored.length &&
		left.every((turn, index) => turn === stored[index]);
	return untouched
		? null
		: [...left].sort((a, b) => b.end - b.start - (a.end - a.start));
}

/**
 * Works out where the speakers are listened to after an edit. The edited
 * transcript tells, for every speaker it shows under a name of their own. Two
 * labels under one name cannot be told apart in it, and without a JSON
 * transcript there is nothing to read: then the stretches that went to
 * somebody else are cut out of the turns stored so far.
 * @param speakers - The recording's roster
 * @param pieces - The segments the edited lines became
 * @param transcript - The transcript after the edit, null without a JSON one
 * @returns The new turns by label, without the speakers who keep theirs
 */
export function longestTurnsAfterEdit(
	speakers: readonly SpeakerEntry[],
	pieces: readonly TranscriptSegment[],
	transcript: Transcript | null,
): Map<string, SpeakerTurn[]> {
	const collected = collectLongestTurns(
		transcript?.segments ?? [],
		VOICE_CLIPS_PER_SPEAKER,
	);
	const shown = speakers.map(shownName);

	const result = new Map<string, SpeakerTurn[]>();
	for (const entry of speakers) {
		const name = shownName(entry);
		const shared = shown.filter((other) => other === name).length > 1;
		const turns =
			(shared ? undefined : collected.get(name)) ??
			turnsLeft(entry, pieces);
		if (turns) {
			result.set(entry.label, turns);
		}
	}
	return result;
}
