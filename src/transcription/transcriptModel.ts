/**
 * Pure operations over the transcript data model: sorting, normalization,
 * chunk stitching (time offsetting + concatenation), and speaker
 * collection/renaming. No DOM, network, or I/O - all logic here is unit
 * tested directly.
 * @module transcription/transcriptModel
 */

import { normalizeWhitespace } from '../templates/markdownSafety';
import {
	OTHER_SEGMENT_LANGUAGE,
	type Transcript,
	type TranscriptSegment,
	type TranscriptWord,
} from './TranscriptTypes';

/**
 * Returns the distinct speaker labels across the segments, in the order
 * they first appear.
 * @param segments - Transcript segments
 */
export function collectSpeakers(
	segments: readonly TranscriptSegment[],
): string[] {
	const seen = new Set<string>();
	const order: string[] = [];
	for (const segment of segments) {
		if (segment.speaker && !seen.has(segment.speaker)) {
			seen.add(segment.speaker);
			order.push(segment.speaker);
		}
	}
	return order;
}

/** The timeline span of one speaker turn, in seconds. */
export interface SpeakerTurn {
	/** Offset the turn starts at. */
	start: number;
	/** Offset the turn ends at, never before the start. */
	end: number;
}

/** One turn, and whose it is. */
interface SpeakerRun {
	readonly speaker: string;
	readonly turn: SpeakerTurn;
}

/**
 * Longest pause inside a turn a voice is taken from, in seconds. A longer one
 * fills a clip with silence, and a shorter limit leaves turns too short to
 * hold a voice: on nine real meetings 2 recognized one person more than 1.
 */
const VOICE_PAUSE_MAX_SECONDS = 2;

/**
 * Splits a transcript into turns: each runs from the first segment of a
 * speaker through the last consecutive one still theirs. A segment without a
 * speaker ends the turn in progress, so two turns of one speaker never merge
 * across a gap.
 * @param segments - Transcript segments, in timeline order
 * @param maxPause - Longest silence between two segments of one turn, in
 * seconds; any, unless given
 * @returns The turns, in timeline order
 */
function speakerRuns(
	segments: readonly TranscriptSegment[],
	maxPause = Number.POSITIVE_INFINITY,
): SpeakerRun[] {
	const runs: SpeakerRun[] = [];
	let open: SpeakerRun | undefined;

	for (const segment of segments) {
		const { speaker } = segment;
		if (!speaker) {
			open = undefined;
			continue;
		}

		const start = Math.max(0, segment.start);
		const end = Math.max(start, segment.end);
		if (open?.speaker === speaker && start - open.turn.end <= maxPause) {
			open.turn.end = Math.max(open.turn.end, end);
			continue;
		}

		open = { speaker, turn: { start, end } };
		runs.push(open);
	}
	return runs;
}

/**
 * Returns, per speaker, the span of their first uninterrupted turn: from the
 * first segment they are attributed with through the last consecutive segment
 * still theirs. This is what the rename dialog plays to answer "who is Speaker
 * 2?" without uncovering the note behind it, so it deliberately spans the whole
 * opening turn rather than one segment - engines cut a single sentence into
 * several segments, and half a sentence identifies nobody.
 *
 * Segments are read in the order given (a built transcript is sorted by start),
 * and a segment without a speaker ends the run in progress, so a later turn by
 * the same speaker never merges into their first one across a gap.
 * @param segments - Transcript segments, in timeline order
 * @returns Each speaker's first turn, keyed by label
 */
export function collectFirstTurns(
	segments: readonly TranscriptSegment[],
): Map<string, SpeakerTurn> {
	const turns = new Map<string, SpeakerTurn>();
	for (const { speaker, turn } of speakerRuns(segments)) {
		// Later runs are left alone, so the recorded span stays the opening one
		if (!turns.has(speaker)) {
			turns.set(speaker, turn);
		}
	}
	return turns;
}

/**
 * Returns, per speaker, their longest uninterrupted turns, longest first:
 * where a voice is best heard, which is what recognizing it later needs. A
 * long pause ends such a turn, so that its length is the length of speech.
 * @param segments - Transcript segments, in timeline order
 * @param count - Turns to keep per speaker
 * @returns Each speaker's longest turns, keyed by label
 */
export function collectLongestTurns(
	segments: readonly TranscriptSegment[],
	count: number,
): Map<string, SpeakerTurn[]> {
	const turns = new Map<string, SpeakerTurn[]>();
	for (const { speaker, turn } of speakerRuns(
		segments,
		VOICE_PAUSE_MAX_SECONDS,
	)) {
		turns.set(speaker, [...(turns.get(speaker) ?? []), turn]);
	}

	for (const [speaker, all] of turns) {
		const longest = all
			.sort((a, b) => b.end - b.start - (a.end - a.start))
			.slice(0, count);
		turns.set(speaker, longest);
	}
	return turns;
}

/**
 * Returns a copy of the transcript with all speaker attribution removed:
 * every segment drops its `speaker` and the speaker list is emptied, while
 * word-level timings are kept intact. Applied when diarization is not in
 * effect so no output path - note Markdown, sidecar file, or JSON - ever
 * shows a label the user did not ask for. The no-speakers transcript is the
 * single source of truth, so every consumer stays consistent.
 * @param transcript - Source transcript
 */
export function stripSpeakers(transcript: Transcript): Transcript {
	return {
		...transcript,
		segments: transcript.segments.map((segment) => {
			// A copy without the speaker field, so every other field the
			// segment carries (word timings, its language) survives the strip.
			const stripped: TranscriptSegment = { ...segment };
			delete stripped.speaker;
			return stripped;
		}),
		speakers: [],
	};
}

/**
 * Returns a copy of the transcript with speaker labels renamed through the
 * given mapping: every segment whose speaker has a mapped name gets that
 * name, unmapped speakers keep their label, and the speaker list is
 * re-derived. Applied once on the canonical transcript so every output path
 * - note Markdown, sidecar file, or JSON - renders the same names.
 * @param transcript - Source transcript
 * @param names - Mapping from original label to display name
 */
export function renameSpeakers(
	transcript: Transcript,
	names: Record<string, string>,
): Transcript {
	if (Object.keys(names).length === 0) {
		return transcript;
	}
	const segments = transcript.segments.map((segment) => {
		const mapped = segment.speaker ? names[segment.speaker] : undefined;
		return mapped ? { ...segment, speaker: mapped } : segment;
	});
	return {
		...transcript,
		segments,
		speakers: collectSpeakers(segments),
	};
}

/**
 * Sorts segments by start time (stable for equal starts) and normalizes
 * each segment's text whitespace. Returns a new array.
 * @param segments - Transcript segments
 */
export function normalizeSegments(
	segments: readonly TranscriptSegment[],
): TranscriptSegment[] {
	return [...segments]
		.map((segment) => ({
			...segment,
			text: normalizeWhitespace(segment.text),
		}))
		.sort((a, b) => a.start - b.start);
}

/**
 * Shifts every timestamp in a segment (and its words) by a fixed number
 * of seconds. Used to stitch chunk transcripts back onto the original
 * timeline. Returns a new segment.
 * @param segment - Segment to offset
 * @param offsetSeconds - Seconds to add to every timestamp
 */
export function offsetSegment(
	segment: TranscriptSegment,
	offsetSeconds: number,
): TranscriptSegment {
	const words: TranscriptWord[] | undefined = segment.words?.map((word) => ({
		...word,
		start: word.start + offsetSeconds,
		end: word.end + offsetSeconds,
	}));
	return {
		...segment,
		start: segment.start + offsetSeconds,
		end: segment.end + offsetSeconds,
		...(words ? { words } : {}),
	};
}

/**
 * Builds a finished Transcript from segments, normalizing and sorting
 * them and deriving the speaker list. Metadata fields are passed through.
 * @param segments - Raw segments
 * @param meta - Optional provenance/metadata
 */
export function buildTranscript(
	segments: readonly TranscriptSegment[],
	meta: Partial<Omit<Transcript, 'segments' | 'speakers'>> = {},
): Transcript {
	const normalized = normalizeSegments(segments);
	return {
		...meta,
		segments: normalized,
		speakers: collectSpeakers(normalized),
	};
}

/**
 * Every language the segments name, in the order each first appears.
 * @param segments - Transcript segments
 * @returns The distinct segment languages, empty when none names one
 */
export function segmentLanguages(
	segments: readonly TranscriptSegment[],
): string[] {
	return [
		...new Set(
			segments.flatMap(({ language }) => (language ? [language] : [])),
		),
	];
}

/**
 * The language most of the text is in, when the segments name their own:
 * the one transcript-wide code that cleanup, chapters and file names read for
 * a recording that switches languages. Measured by characters rather than by
 * segments, because a run of short replies in one language would otherwise
 * outvote a long explanation in the other. Speech tagged as in none of the
 * expected languages names no code, so it never becomes the transcript's,
 * unless `includeOther` asks for it: one line of a transcript may well be
 * spoken entirely in such a language, and the segment rebuilt from it says so.
 * @param segments - Transcript segments
 * @param options - Whether {@link OTHER_SEGMENT_LANGUAGE} is counted too
 * @param options.includeOther - Count speech outside the expected languages
 * @returns The prevailing segment language, or undefined when none names one
 */
export function dominantSegmentLanguage(
	segments: readonly TranscriptSegment[],
	{ includeOther = false }: { includeOther?: boolean } = {},
): string | undefined {
	const characters = new Map<string, number>();
	for (const { language, text } of segments) {
		if (language && (includeOther || language !== OTHER_SEGMENT_LANGUAGE)) {
			characters.set(
				language,
				(characters.get(language) ?? 0) + text.length,
			);
		}
	}
	let dominant: string | undefined;
	let most = 0;
	for (const [language, count] of characters) {
		if (count > most) {
			dominant = language;
			most = count;
		}
	}
	return dominant;
}

/**
 * Stitches a series of per-chunk transcripts into one, offsetting each
 * chunk's timestamps by its start offset on the original timeline. The
 * detected language is the one most of the text is in when the segments name
 * their own, since the first part of a recording that switches languages
 * speaks for none of the rest; otherwise it and the model are taken from the
 * first chunk that provides them. Returns a fully built transcript.
 * @param chunks - Per-chunk results, each with its timeline start offset
 * @param meta - Optional provenance/metadata for the combined transcript
 */
export function stitchChunks(
	chunks: readonly { offsetSeconds: number; transcript: Transcript }[],
	meta: Partial<Omit<Transcript, 'segments' | 'speakers'>> = {},
): Transcript {
	const segments: TranscriptSegment[] = [];
	let language: string | undefined = meta.language;
	for (const { offsetSeconds, transcript } of chunks) {
		language ??= transcript.language;
		for (const segment of transcript.segments) {
			segments.push(offsetSegment(segment, offsetSeconds));
		}
	}
	return buildTranscript(segments, {
		...meta,
		language: dominantSegmentLanguage(segments) ?? language,
	});
}

/**
 * Joins all segment text into a single normalized paragraph string.
 * @param transcript - Source transcript
 */
export function plainText(transcript: Transcript): string {
	return normalizeWhitespace(
		transcript.segments.map((segment) => segment.text).join(' '),
	);
}
