/**
 * Where a speaker talks, as the sidecar's roster stores it: the first turn,
 * which the rename dialog plays, and the longest ones, which speaker memory
 * listens to.
 * @module sidecar/storedSpeakerTurns
 */

import type { SpeakerTurn } from '../transcription/transcriptModel';
import { isRecord } from '../utils/objects';

/** The turns of one roster entry. */
export interface StoredSpeakerTurns {
	/**
	 * Start of this speaker's first uninterrupted turn, in seconds. Absent on
	 * a roster written before offsets were stored, which is why the dialog
	 * treats its preview as unavailable rather than starting from zero.
	 */
	firstStart?: number;
	/** End of that first turn, in seconds; absent when only the start is known. */
	firstEnd?: number;
	/**
	 * This speaker's longest turns, longest first: where speaker memory
	 * listens to the voice. Absent on a roster written before it was stored,
	 * whose first turn is listened to instead. Empty once an edit gave all of
	 * them to somebody else, so that nothing is listened to.
	 */
	longestTurns?: SpeakerTurn[];
}

/**
 * Finds where a speaker is listened to: their longest turns, or the first one
 * on a roster written before those were stored.
 * @param turns - The turns of the speaker's roster entry
 * @returns The turns, none when nothing with an end is stored
 */
export function listenedTurns({
	firstStart,
	firstEnd,
	longestTurns,
}: StoredSpeakerTurns): readonly SpeakerTurn[] {
	if (longestTurns) {
		return longestTurns;
	}

	return firstStart === undefined || firstEnd === undefined
		? []
		: [{ start: firstStart, end: firstEnd }];
}

/** Reads a finite, non-negative number, or null when the value is neither. */
export function offsetSeconds(value: unknown): number | null {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0
		? value
		: null;
}

/**
 * Reads the stored turns of a speaker, leaving out what is not a span.
 * @param value - The stored list
 * @returns The turns, or null for a list that holds none of what it should
 */
function parseTurns(value: unknown): SpeakerTurn[] | null {
	if (!Array.isArray(value)) {
		return null;
	}
	const turns = value.flatMap((turn: unknown) => {
		const start = isRecord(turn) ? offsetSeconds(turn.start) : null;
		const end = isRecord(turn) ? offsetSeconds(turn.end) : null;
		return start !== null && end !== null && end > start
			? [{ start, end }]
			: [];
	});
	return turns.length > 0 || value.length === 0 ? turns : null;
}

/**
 * Reads where a speaker talks. The first-turn offsets are kept only when they
 * describe a real forward span: an end without a start locates nothing, and
 * one before the start is not a span, while the start alone still starts a
 * preview.
 * @param entry - The stored roster entry
 */
export function parseSpeakerTurns(
	entry: Record<string, unknown>,
): StoredSpeakerTurns {
	const firstStart = offsetSeconds(entry.firstStart);
	const firstEnd = offsetSeconds(entry.firstEnd);
	const longestTurns = parseTurns(entry.longestTurns);

	return {
		...(firstStart === null ? {} : { firstStart }),
		...(firstStart !== null && firstEnd !== null && firstEnd >= firstStart
			? { firstEnd }
			: {}),
		...(longestTurns ? { longestTurns } : {}),
	};
}
