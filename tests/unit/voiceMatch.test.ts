/**
 * Tests for telling whose voice a vector is.
 * @module tests/unit/voiceMatch.test
 */

import {
	averageVoice,
	matchVoice,
	VOICE_MATCH_THRESHOLD,
	voiceSimilarity,
} from 'src/voices/voiceMatch';

/** A voice of length one, the given similarity away from [1, 0]. */
const voiceAt = (similarity: number): number[] => [
	similarity,
	Math.sqrt(1 - similarity * similarity),
];

describe('averageVoice', () => {
	it('gives every clip the same say, however long its vector is', () => {
		const average = averageVoice([
			[100, 0],
			[0, 1],
		]);

		expect(average[0]).toBeCloseTo(Math.SQRT1_2);
		expect(average[1]).toBeCloseTo(Math.SQRT1_2);
	});

	it('keeps a vector of zeros finite', () => {
		expect(averageVoice([[0, 0]])).toEqual([0, 0]);
	});

	it('is empty without vectors', () => {
		expect(averageVoice([])).toEqual([]);
	});
});

describe('voiceSimilarity', () => {
	it('is the cosine of two voices', () => {
		expect(voiceSimilarity([1, 0], voiceAt(0.8))).toBeCloseTo(0.8);
	});

	it('is 0 for vectors of different models', () => {
		expect(voiceSimilarity([1, 0], [1, 0, 0])).toBe(0);
	});
});

describe('matchVoice', () => {
	const near = { name: 'Alex', vectors: [voiceAt(0.7)] };
	const nearer = { name: 'Maria', vectors: [voiceAt(0.9)] };

	it.each([
		['last', [near, nearer]],
		['first', [nearer, near]],
	])('picks the closest person when they come %s', (_where, known) => {
		expect(matchVoice([1, 0], known)?.name).toBe('Maria');
	});

	it('compares with all recordings of a person together', () => {
		const match = matchVoice(
			[1, 0],
			[
				{
					name: 'Alex',
					vectors: [
						[0.6, 0.8],
						[0.6, -0.8],
					],
				},
			],
		);

		expect(match?.similarity).toBeCloseTo(1);
	});

	it('recognizes nobody just under the threshold', () => {
		const stranger = voiceAt(VOICE_MATCH_THRESHOLD - 0.01);

		expect(
			matchVoice([1, 0], [{ name: 'Alex', vectors: [stranger] }]),
		).toBeNull();
	});
});
