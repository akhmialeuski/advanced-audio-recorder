/**
 * Pure mapping of a Deepgram pre-recorded `/v1/listen` response into the
 * plugin's transcript segment model. Prefers `results.utterances` (clean
 * per-turn segments with speakers); falls back to grouping
 * `alternatives[0].words` by speaker, then to the flat transcript.
 * Tolerant of missing or malformed fields so a surprising response
 * degrades to "best available" rather than throwing.
 * @module transcription/providers/deepgramResponse
 */

import type { TranscriptSegment, TranscriptionUsage } from '../TranscriptTypes';
import type { WhisperResult } from './whisperResponse';
import { billedSeconds, mapWords, num } from './responseUtils';
import { isRecord } from '../../utils/objects';

/** Where a word's text is: the punctuated form first, the bare one else. */
const WORD_TEXT_KEYS = ['punctuated_word', 'word'] as const;

/**
 * Reads the billed audio duration from Deepgram's `metadata.duration`
 * (seconds), which is nested where the other engines report it flat.
 * @param body - The parsed response body
 * @returns The usage, or undefined when the body carries no duration
 */
function deepgramUsage(
	body: Record<string, unknown>,
): TranscriptionUsage | undefined {
	return isRecord(body.metadata)
		? billedSeconds(body.metadata.duration)
		: undefined;
}

/** Formats a Deepgram speaker index (0-based) as a label, when present. */
function speakerLabel(value: unknown, diarize: boolean): string | undefined {
	if (!diarize || typeof value !== 'number' || !Number.isFinite(value)) {
		return undefined;
	}
	return `Speaker ${String(value + 1)}`;
}

/**
 * The language most words of an utterance or of a whole answer are in, which
 * Deepgram lists first when it was asked to expect several.
 * @param entry - An utterance, or the alternative holding the whole text
 */
function prevailingLanguage(
	entry: Record<string, unknown> | undefined,
): string | undefined {
	const first: unknown = Array.isArray(entry?.languages)
		? entry.languages[0]
		: undefined;
	return typeof first === 'string' && first !== '' ? first : undefined;
}

/** Builds a segment from a Deepgram utterance object. */
function utteranceSegment(
	entry: unknown,
	diarize: boolean,
): TranscriptSegment | null {
	if (!isRecord(entry)) {
		return null;
	}
	const text =
		typeof entry.transcript === 'string' ? entry.transcript.trim() : '';
	if (text === '') {
		return null;
	}

	const speaker = speakerLabel(entry.speaker, diarize);
	const words = mapWords(entry.words, WORD_TEXT_KEYS);
	const language = prevailingLanguage(entry);

	return {
		start: num(entry.start),
		end: num(entry.end, num(entry.start)),
		text,
		...(speaker ? { speaker } : {}),
		...(language ? { language } : {}),
		...(words ? { words } : {}),
	};
}

/**
 * Groups a flat word list into segments, starting a new segment whenever
 * the speaker changes (used only when no utterances are present).
 */
function groupWordsBySpeaker(
	value: unknown,
	diarize: boolean,
): TranscriptSegment[] {
	if (!Array.isArray(value)) {
		return [];
	}
	const segments: TranscriptSegment[] = [];
	let current: TranscriptSegment | null = null;
	let currentSpeaker: unknown;
	for (const entry of value) {
		if (!isRecord(entry)) {
			continue;
		}
		const text = entry.punctuated_word ?? entry.word;
		if (typeof text !== 'string' || text.trim() === '') {
			continue;
		}
		const speaker = speakerLabel(entry.speaker, diarize);
		const start = num(entry.start);
		const end = num(entry.end, start);
		if (!current || (diarize && entry.speaker !== currentSpeaker)) {
			current = {
				start,
				end,
				text: text.trim(),
				...(speaker ? { speaker } : {}),
			};
			currentSpeaker = entry.speaker;
			segments.push(current);
		} else {
			current.text += ` ${text.trim()}`;
			current.end = end;
		}
	}
	return segments;
}

/**
 * Maps a Deepgram response to a WhisperResult.
 * @param body - Parsed JSON response body
 * @param diarize - Whether diarization was requested (gates speaker labels)
 */
export function mapDeepgramResponse(
	body: unknown,
	diarize: boolean,
): WhisperResult {
	if (!isRecord(body) || !isRecord(body.results)) {
		return { segments: [] };
	}
	const results = body.results;
	const usage = deepgramUsage(body);

	const channels = results.channels;
	const channel0 =
		Array.isArray(channels) && isRecord(channels[0])
			? channels[0]
			: undefined;

	const alternatives = channel0?.alternatives;
	const alt =
		Array.isArray(alternatives) && isRecord(alternatives[0])
			? alternatives[0]
			: undefined;

	const language =
		channel0 && typeof channel0.detected_language === 'string'
			? channel0.detected_language
			: prevailingLanguage(alt);

	if (Array.isArray(results.utterances) && results.utterances.length > 0) {
		const segments: TranscriptSegment[] = [];
		for (const entry of results.utterances) {
			const segment = utteranceSegment(entry, diarize);
			if (segment) {
				segments.push(segment);
			}
		}
		if (segments.length > 0) {
			return { language, segments, ...(usage ? { usage } : {}) };
		}
	}

	if (alt) {
		// Without utterances, preserve speakers by grouping words when
		// diarizing; otherwise the smart-formatted flat transcript is best.
		if (diarize) {
			const grouped = groupWordsBySpeaker(alt.words, true);
			if (grouped.length > 0) {
				return {
					language,
					segments: grouped,
					...(usage ? { usage } : {}),
				};
			}
		}
		const text =
			typeof alt.transcript === 'string' ? alt.transcript.trim() : '';
		if (text !== '') {
			return {
				language,
				segments: [{ start: 0, end: 0, text }],
				...(usage ? { usage } : {}),
			};
		}
	}

	return { language, segments: [], ...(usage ? { usage } : {}) };
}
