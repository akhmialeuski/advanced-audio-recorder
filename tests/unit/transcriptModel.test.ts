/**
 * Tests for the pure transcript data-model operations.
 */

import {
	buildTranscript,
	collectFirstTurns,
	collectLongestTurns,
	collectSpeakers,
	dominantSegmentLanguage,
	normalizeSegments,
	offsetSegment,
	plainText,
	renameSpeakers,
	segmentLanguages,
	stitchChunks,
	stripSpeakers,
} from 'src/transcription/transcriptModel';
import { normalizeWhitespace } from 'src/templates/markdownSafety';
import { at } from '../helpers/assertions';
import type {
	Transcript,
	TranscriptSegment,
} from 'src/transcription/TranscriptTypes';

function seg(
	start: number,
	end: number,
	text: string,
	speaker?: string,
): TranscriptSegment {
	return { start, end, text, ...(speaker ? { speaker } : {}) };
}

describe('normalizeWhitespace', () => {
	it('collapses runs of whitespace and trims', () => {
		expect(normalizeWhitespace('  a   b\n c \t')).toBe('a b c');
	});
});

describe('collectSpeakers', () => {
	it('returns distinct speakers in first-seen order', () => {
		const segments = [
			seg(0, 1, 'a', 'B'),
			seg(1, 2, 'b', 'A'),
			seg(2, 3, 'c', 'B'),
		];
		expect(collectSpeakers(segments)).toEqual(['B', 'A']);
	});
});

describe('collectLongestTurns', () => {
	it('keeps the longest turns of each speaker, longest first', () => {
		const turns = collectLongestTurns(
			[
				seg(0, 2, 'a', 'A'),
				seg(2, 3, 'b', 'B'),
				seg(3, 6, 'c', 'A'),
				seg(6, 9, 'd', 'A'),
				seg(9, 10, 'music'),
				seg(10, 14, 'e', 'A'),
			],
			2,
		);

		expect(turns).toEqual(
			new Map([
				[
					'A',
					[
						{ start: 3, end: 9 },
						{ start: 10, end: 14 },
					],
				],
				['B', [{ start: 2, end: 3 }]],
			]),
		);
	});

	it('ends a turn at a long pause, so that silence does not make it long', () => {
		const turns = collectLongestTurns(
			[
				seg(0, 19, 'a', 'A'),
				seg(20, 21, 'after a breath', 'A'),
				seg(30, 31.5, 'b', 'A'),
				seg(92, 94, 'c', 'A'),
				seg(99, 115, 'd', 'A'),
				seg(120, 121, 'e', 'A'),
				seg(160, 161, 'f', 'A'),
			],
			3,
		);

		expect(turns.get('A')).toEqual([
			{ start: 0, end: 21 },
			{ start: 99, end: 115 },
			{ start: 92, end: 94 },
		]);
	});
});

describe('renameSpeakers', () => {
	it('leaves a segment nobody is attributed with as it is', () => {
		const transcript = buildTranscript([
			seg(0, 1, 'a', 'A'),
			seg(1, 2, 'music'),
		]);

		const renamed = renameSpeakers(transcript, { A: 'Alex' });

		expect(renamed.segments).toEqual([
			seg(0, 1, 'a', 'Alex'),
			seg(1, 2, 'music'),
		]);
	});
});

describe('collectFirstTurns', () => {
	it('spans the whole opening turn, not just its first segment', () => {
		// Engines cut one sentence into several segments; half a sentence
		// identifies nobody, so the run is followed to its end.
		const turns = collectFirstTurns([
			seg(0, 2, 'a', 'A'),
			seg(2, 5, 'b', 'A'),
			seg(5, 7, 'c', 'B'),
		]);
		expect(turns.get('A')).toEqual({ start: 0, end: 5 });
		expect(turns.get('B')).toEqual({ start: 5, end: 7 });
	});

	it('keeps the FIRST turn when a speaker returns later', () => {
		const turns = collectFirstTurns([
			seg(0, 2, 'a', 'A'),
			seg(2, 4, 'b', 'B'),
			seg(4, 30, 'c', 'A'),
		]);
		expect(turns.get('A')).toEqual({ start: 0, end: 2 });
	});

	it('does not merge a later turn into the first across a gap', () => {
		const turns = collectFirstTurns([
			seg(0, 2, 'a', 'A'),
			seg(2, 4, 'b', 'B'),
			seg(4, 6, 'c', 'A'),
			seg(6, 8, 'd', 'A'),
		]);
		expect(turns.get('A')).toEqual({ start: 0, end: 2 });
		expect(turns.get('B')).toEqual({ start: 2, end: 4 });
	});

	it('ends a run at a segment with no speaker', () => {
		const turns = collectFirstTurns([
			seg(0, 2, 'a', 'A'),
			seg(2, 3, 'music'),
			seg(3, 9, 'b', 'A'),
		]);
		expect(turns.get('A')).toEqual({ start: 0, end: 2 });
	});

	it('ignores segments without a speaker entirely', () => {
		expect(collectFirstTurns([seg(0, 1, 'a'), seg(1, 2, 'b')]).size).toBe(
			0,
		);
	});

	it('clamps a negative start and an end before its start', () => {
		const turns = collectFirstTurns([
			seg(-5, 1, 'a', 'A'),
			seg(9, 3, 'b', 'B'),
		]);
		expect(turns.get('A')).toEqual({ start: 0, end: 1 });
		expect(turns.get('B')).toEqual({ start: 9, end: 9 });
	});

	it('returns an empty map for no segments', () => {
		expect(collectFirstTurns([]).size).toBe(0);
	});

	it('keeps hostile speaker labels as plain keys', () => {
		// A Map cannot resolve to an Object.prototype member, which is exactly
		// why the turns are keyed in one rather than in a plain object.
		const turns = collectFirstTurns([
			seg(0, 1, 'a', '__proto__'),
			seg(1, 2, 'b', 'toString'),
		]);
		expect(turns.get('__proto__')).toEqual({ start: 0, end: 1 });
		expect(turns.get('toString')).toEqual({ start: 1, end: 2 });
	});
});

describe('stripSpeakers', () => {
	it('removes every segment speaker and empties the speaker list', () => {
		const transcript = buildTranscript([
			seg(0, 1, 'a', 'A'),
			seg(1, 2, 'b', 'B'),
		]);
		expect(transcript.speakers).toEqual(['A', 'B']);

		const stripped = stripSpeakers(transcript);
		expect(stripped.speakers).toEqual([]);
		expect(stripped.segments.every((s) => s.speaker === undefined)).toBe(
			true,
		);
	});

	it('keeps the language a segment was spoken in', () => {
		// The strip once rebuilt each segment from a list of fields, and a
		// run without diarization lost every per-segment language with it.
		const stripped = stripSpeakers(
			buildTranscript([
				{ ...seg(0, 1, 'Добрий день.', 'A'), language: 'uk' },
			]),
		);
		expect(at(stripped.segments, 0)).toEqual({
			start: 0,
			end: 1,
			text: 'Добрий день.',
			language: 'uk',
		});
	});

	it('preserves word-level timings and other metadata', () => {
		const transcript: Transcript = {
			language: 'en',
			model: 'fake',
			speakers: ['A'],
			segments: [
				{
					start: 0,
					end: 1,
					text: 'hi',
					speaker: 'A',
					words: [{ start: 0, end: 1, text: 'hi' }],
				},
			],
		};

		const stripped = stripSpeakers(transcript);
		expect(stripped.language).toBe('en');
		expect(stripped.model).toBe('fake');
		expect(at(stripped.segments, 0).words).toEqual([
			{ start: 0, end: 1, text: 'hi' },
		]);
		expect(at(stripped.segments, 0).speaker).toBeUndefined();
	});

	it('does not mutate the source transcript', () => {
		const transcript = buildTranscript([seg(0, 1, 'a', 'A')]);
		stripSpeakers(transcript);
		expect(transcript.speakers).toEqual(['A']);
		expect(at(transcript.segments, 0).speaker).toBe('A');
	});
});

describe('normalizeSegments', () => {
	it('sorts by start and normalizes text', () => {
		const segments = [seg(2, 3, ' x '), seg(0, 1, 'y  z')];
		const result = normalizeSegments(segments);
		expect(result.map((s) => s.text)).toEqual(['y z', 'x']);
	});
});

describe('offsetSegment', () => {
	it('shifts segment and word timestamps', () => {
		const segment: TranscriptSegment = {
			start: 1,
			end: 2,
			text: 'hi',
			words: [{ start: 1, end: 1.5, text: 'hi' }],
		};
		const shifted = offsetSegment(segment, 10);
		expect(shifted.start).toBe(11);
		expect(shifted.end).toBe(12);
		expect(shifted.words?.[0]).toEqual({
			start: 11,
			end: 11.5,
			text: 'hi',
		});
	});
});

describe('buildTranscript', () => {
	it('normalizes, sorts, and derives speakers', () => {
		const transcript = buildTranscript(
			[seg(5, 6, 'b', 'S2'), seg(0, 1, 'a', 'S1')],
			{ model: 'm' },
		);
		expect(transcript.segments.map((s) => s.text)).toEqual(['a', 'b']);
		expect(transcript.speakers).toEqual(['S1', 'S2']);
		expect(transcript.model).toBe('m');
	});
});

describe('stitchChunks', () => {
	it('offsets each chunk and concatenates in order', () => {
		const chunkA: Transcript = buildTranscript([seg(0, 1, 'one')], {
			language: 'en',
		});
		const chunkB: Transcript = buildTranscript([seg(0, 1, 'two')]);
		const combined = stitchChunks([
			{ offsetSeconds: 0, transcript: chunkA },
			{ offsetSeconds: 60, transcript: chunkB },
		]);
		expect(combined.segments.map((s) => s.start)).toEqual([0, 60]);
		expect(combined.segments.map((s) => s.text)).toEqual(['one', 'two']);
		expect(combined.language).toBe('en');
	});

	it('names the language most of the text is in when segments carry their own', () => {
		// The first part of a lesson opens in Ukrainian and the rest is
		// Polish: the first part's language would speak for neither.
		const opening = buildTranscript(
			[{ ...seg(0, 5, 'Добрий день, як справи?'), language: 'uk' }],
			{ language: 'uk' },
		);
		const rest = buildTranscript(
			[
				{ ...seg(0, 4, 'Jestem młodym Białorusinem.'), language: 'pl' },
				{
					...seg(4, 9, 'Mieszkam i pracuję w Warszawie.'),
					language: 'pl',
				},
			],
			{ language: 'pl' },
		);
		const combined = stitchChunks([
			{ offsetSeconds: 0, transcript: opening },
			{ offsetSeconds: 900, transcript: rest },
		]);
		expect(combined.language).toBe('pl');
		expect(combined.segments.map((s) => s.language)).toEqual([
			'uk',
			'pl',
			'pl',
		]);
	});
});

describe('segmentLanguages', () => {
	it('lists each language once, in the order it first appears', () => {
		expect(
			segmentLanguages([
				{ ...seg(0, 1, 'Добрий день.'), language: 'uk' },
				seg(1, 2, 'Mhm.'),
				{ ...seg(2, 3, 'Dzień dobry.'), language: 'pl' },
				{ ...seg(3, 4, 'Так.'), language: 'uk' },
			]),
		).toEqual(['uk', 'pl']);
	});
});

describe('dominantSegmentLanguage', () => {
	it('weighs languages by characters, not by segment count', () => {
		const segments: TranscriptSegment[] = [
			{ ...seg(0, 1, 'Tak.'), language: 'pl' },
			{ ...seg(1, 2, 'Tak.'), language: 'pl' },
			{
				...seg(
					2,
					9,
					'Це письмо, окремо граматика, і її треба тренувати.',
				),
				language: 'uk',
			},
		];
		expect(dominantSegmentLanguage(segments)).toBe('uk');
		// The order the languages appear in does not decide it either.
		expect(dominantSegmentLanguage([...segments].reverse())).toBe('uk');
	});

	it('names no language when no segment carries one', () => {
		expect(dominantSegmentLanguage([seg(0, 1, 'hello')])).toBeUndefined();
	});

	/** A short Polish reply and a long Belarusian aside tagged as neither. */
	const WITH_ASIDE: TranscriptSegment[] = [
		{ ...seg(0, 1, 'Tak.'), language: 'pl' },
		{
			...seg(1, 9, 'Гэта доўгае тлумачэнне па-беларуску.'),
			language: 'other',
		},
	];

	it('never names speech outside the expected languages', () => {
		// The aside still leaves the transcript a code the readers can use.
		expect(dominantSegmentLanguage(WITH_ASIDE)).toBe('pl');
	});

	it('names speech outside the expected languages when asked to count it', () => {
		// One line spoken mostly in a third language is that language's line.
		expect(
			dominantSegmentLanguage(WITH_ASIDE, { includeOther: true }),
		).toBe('other');
	});
});

describe('plainText', () => {
	it('joins all segment text into one normalized string', () => {
		const transcript = buildTranscript([seg(0, 1, 'a'), seg(1, 2, 'b')]);
		expect(plainText(transcript)).toBe('a b');
	});
});
