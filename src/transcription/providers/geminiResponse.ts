/**
 * Pure mapping of a Gemini `generateContent` response into the plugin's
 * transcript segment model. Gemini is asked for structured JSON (segments with
 * a start, optional end, optional speaker, and text), which it returns as the
 * text of the response part; this module extracts and parses it, and the
 * single rewritten `text` a request with a rewrite instruction asks for
 * instead. Tolerant of
 * missing or malformed fields so a surprising response degrades to "best
 * available" rather than throwing.
 * @module transcription/providers/geminiResponse
 */

import type { TranscriptSegment } from '../TranscriptTypes';
import type { AudioClip } from './TranscriptionProvider';
import { dominantSegmentLanguage } from '../transcriptModel';
import { parseTimecode } from '../../utils/TimeUtils';
import { PLUGIN_LOG_PREFIX } from '../../constants';
import type { WhisperResult } from './whisperResponse';
import { geminiCandidateText, usageFromGemini } from './geminiShared';
import { isRecord } from '../../utils/objects';

/** Max characters of an unparseable candidate excerpt logged for diagnosis. */
const RESPONSE_EXCERPT_LENGTH = 200;

/**
 * Coerces a raw timecode value to seconds. Accepts the "MM:SS" string the
 * request asks for, as well as "HH:MM:SS" and bare seconds, delegating the
 * string case to the shared timecode parser, and a finite number, which is
 * already seconds. Returns `fallback` for anything else.
 * @param value - Raw timecode value
 * @param fallback - Returned when `value` cannot be parsed
 * @returns Seconds as a number
 */
export function timecodeToSeconds(value: unknown, fallback = 0): number {
	if (typeof value === 'number' && Number.isFinite(value)) {
		return value;
	}
	if (typeof value === 'string') {
		const seconds = parseTimecode(value);
		if (seconds !== null) {
			return seconds;
		}
	}
	return fallback;
}

/**
 * Maps a Gemini response to a WhisperResult.
 * @param body - Parsed JSON response body
 * @param diarize - Whether diarization was requested (gates speaker labels)
 */
export function mapGeminiResponse(
	body: unknown,
	diarize: boolean,
): WhisperResult {
	// Tokens are billed even when the candidate turns out empty or
	// unparseable, so usage is attached to every return path.
	const usage = usageFromGemini(body);
	const text = geminiCandidateText(body);
	if (text.trim() === '') {
		// A legitimately empty candidate (no content); nothing to warn about.
		return { segments: [], ...(usage ? { usage } : {}) };
	}
	let parsed: unknown;
	try {
		parsed = JSON.parse(text);
	} catch {
		// The provider's truncation/block guards have already passed, so a
		// non-JSON candidate here is genuinely unexpected (the schema forces
		// JSON). Surface it for diagnosis instead of silently dropping it.
		console.warn(
			`${PLUGIN_LOG_PREFIX} Gemini returned non-JSON transcript text; treating as empty:`,
			text.slice(0, RESPONSE_EXCERPT_LENGTH),
		);
		return { segments: [], ...(usage ? { usage } : {}) };
	}
	if (!isRecord(parsed) || !Array.isArray(parsed.segments)) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Gemini transcript JSON had no segments array; treating as empty.`,
		);
		return { segments: [], ...(usage ? { usage } : {}) };
	}
	const segments: TranscriptSegment[] = [];
	for (const entry of parsed.segments) {
		if (!isRecord(entry)) {
			continue;
		}
		const segText = typeof entry.text === 'string' ? entry.text.trim() : '';
		if (segText === '') {
			continue;
		}
		const start = timecodeToSeconds(entry.start);
		const end = timecodeToSeconds(entry.end, start);
		const speaker =
			diarize &&
			typeof entry.speaker === 'string' &&
			entry.speaker.trim() !== ''
				? entry.speaker.trim()
				: undefined;
		// Present only when the request named several languages, whose schema
		// asks every segment for the one it was spoken in.
		const segmentLanguage =
			typeof entry.language === 'string' ? entry.language.trim() : '';
		segments.push({
			start,
			end,
			text: segText,
			...(speaker ? { speaker } : {}),
			...(segmentLanguage ? { language: segmentLanguage } : {}),
		});
	}
	const language =
		dominantSegmentLanguage(segments) ??
		(typeof parsed.language === 'string' ? parsed.language : undefined);
	return { language, segments, ...(usage ? { usage } : {}) };
}

/**
 * Maps the response to a request that carried a rewrite instruction, whose
 * schema asks for one `text` field instead of segments.
 * @param body - Parsed JSON response body
 * @returns No segments, the rewritten text ('' when none came back), and usage
 */
export function mapGeminiRewrite(body: unknown): WhisperResult {
	const usage = usageFromGemini(body);
	const text = geminiCandidateText(body);
	let rewritten = '';
	if (text.trim() !== '') {
		try {
			const parsed: unknown = JSON.parse(text);
			if (isRecord(parsed) && typeof parsed.text === 'string') {
				rewritten = parsed.text.trim();
			}
		} catch {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Gemini returned non-JSON rewrite text; treating as empty:`,
				text.slice(0, RESPONSE_EXCERPT_LENGTH),
			);
		}
	}
	return { segments: [], rewritten, ...(usage ? { usage } : {}) };
}

/**
 * Re-counts a clipped request's lines from the start of the clip when the
 * model counted them from the start of the recording.
 *
 * Asked for a stretch of an uploaded recording, the model writes its
 * timecodes either way and does not say which: the same lesson came back as
 * 12:06 to 24:06 for one stretch and 0:00 to 2:00 for another. The two
 * readings put the middle line of the answer a whole clip start apart, so the
 * one whose expected middle is nearer is the one the model used. A clip that
 * opens the recording reads the same both ways.
 * @param segments - The lines as the model timed them
 * @param clip - The stretch of the recording that was asked for
 * @returns The lines timed from the start of the clip
 */
export function rebaseToClip(
	segments: TranscriptSegment[],
	clip: AudioClip,
): TranscriptSegment[] {
	const starts = segments
		.map((segment) => segment.start)
		.sort((a, b) => a - b);
	const median = starts[Math.floor(starts.length / 2)];
	if (clip.startSeconds <= 0 || median === undefined) {
		return segments;
	}
	const middle = (clip.endSeconds - clip.startSeconds) / 2;
	const fromClipStart = Math.abs(median - middle);
	const fromRecordingStart = Math.abs(median - clip.startSeconds - middle);
	if (fromRecordingStart >= fromClipStart) {
		return segments;
	}
	return segments.map((segment) => ({
		...segment,
		start: Math.max(0, segment.start - clip.startSeconds),
		end: Math.max(0, segment.end - clip.startSeconds),
	}));
}
