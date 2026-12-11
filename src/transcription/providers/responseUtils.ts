/**
 * Small defensive helpers shared by the provider response mappers for
 * parsing untrusted JSON. Centralized so a fix to the narrowing (e.g.
 * excluding arrays) applies to every mapper instead of drifting per file.
 * @module transcription/providers/responseUtils
 */

import { isRecord } from '../../utils/objects';
import type { TranscriptionUsage, TranscriptWord } from '../TranscriptTypes';

/**
 * Coerces an unknown value to a finite number, or returns the fallback.
 * @param value - Value to coerce
 * @param fallback - Value returned when `value` is not a finite number
 */
export function num(value: unknown, fallback = 0): number {
	return typeof value === 'number' && Number.isFinite(value)
		? value
		: fallback;
}

/**
 * Reads the billed audio duration a response carries, in seconds, so the
 * run's actual cost can be computed. One rule for every engine that reports
 * a duration: a finite number that is not negative.
 * @param value - The field the engine reports its billed duration in
 * @returns The usage, or undefined when the field carries no duration
 */
export function billedSeconds(value: unknown): TranscriptionUsage | undefined {
	if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
		return undefined;
	}
	return { audioSeconds: value };
}

/**
 * Maps the word list of a segment, the same way for every engine that sends
 * one: an entry with no text is skipped, the text is trimmed, a missing end
 * is taken from the word's own start (so the interval degenerates instead of
 * pointing backwards, as a zero would), and an empty list is no list. What
 * differs per engine is only where the text is and the unit of the times.
 * @param value - The `words` field as the response holds it
 * @param textKeys - The fields the text may be in, the first one present
 *   winning (Deepgram's punctuated word before its bare one)
 * @param unitsPerSecond - How many units of the times make a second: 1 for
 *   seconds, 1000 for milliseconds
 * @returns The words in seconds, or undefined when there are none
 */
export function mapWords(
	value: unknown,
	textKeys: readonly string[],
	unitsPerSecond = 1,
): TranscriptWord[] | undefined {
	if (!Array.isArray(value)) {
		return undefined;
	}
	const words: TranscriptWord[] = [];
	for (const entry of value) {
		if (!isRecord(entry)) {
			continue;
		}
		const text = textKeys
			.map((key) => entry[key])
			.find((field) => field !== undefined && field !== null);
		if (typeof text !== 'string') {
			continue;
		}
		const start = num(entry.start);
		words.push({
			text: text.trim(),
			start: start / unitsPerSecond,
			end: num(entry.end, start) / unitsPerSecond,
		});
	}
	return words.length > 0 ? words : undefined;
}
