/**
 * Tests for the narrowing helpers every provider response mapper parses
 * untrusted JSON through.
 *
 * They are shared by every mapper on purpose, so a change to how a number or
 * a billed duration is read lands in one place. The object narrowing they
 * use is utils/objects isRecord, tested beside it.
 */

import {
	billedSeconds,
	mapWords,
	num,
} from 'src/transcription/providers/responseUtils';

describe('num', () => {
	it.each([
		{ name: 'a positive number', value: 1.5, expected: 1.5 },
		{ name: 'zero', value: 0, expected: 0 },
		{ name: 'a negative number', value: -2, expected: -2 },
	])('returns $name unchanged', ({ value, expected }) => {
		expect(num(value)).toBe(expected);
	});

	it.each([
		{ name: 'undefined', value: undefined },
		{ name: 'null', value: null },
		{ name: 'a numeric string', value: '1.5' },
		{ name: 'NaN', value: Number.NaN },
		{ name: 'Infinity', value: Number.POSITIVE_INFINITY },
		{ name: '-Infinity', value: Number.NEGATIVE_INFINITY },
	])('falls back to zero for $name', ({ value }) => {
		expect(num(value)).toBe(0);
	});

	it('uses the caller-supplied fallback instead of zero', () => {
		expect(num('not a number', 7)).toBe(7);
	});

	// The fallback is what makes `end: num(entry.end, num(entry.start))`
	// collapse a segment onto its own start rather than onto the timeline's.
	it('prefers a usable value over the fallback', () => {
		expect(num(3, 7)).toBe(3);
	});
});

describe('billedSeconds', () => {
	// Zero is a real answer: an engine that billed nothing said so, and the
	// run's cost must read it rather than fall back to an estimate.
	it.each([
		{ name: 'a duration', value: 12.5 },
		{ name: 'zero', value: 0 },
	])('reads $name as the billed audio', ({ value }) => {
		expect(billedSeconds(value)).toEqual({ audioSeconds: value });
	});

	it.each([
		{ name: 'a missing field', value: undefined },
		{ name: 'a numeric string', value: '12' },
		{ name: 'a negative number', value: -1 },
		{ name: 'NaN', value: Number.NaN },
		{ name: 'Infinity', value: Number.POSITIVE_INFINITY },
	])('reports no usage for $name', ({ value }) => {
		expect(billedSeconds(value)).toBeUndefined();
	});
});

describe('mapWords', () => {
	it('reads the first text field present, trimmed', () => {
		expect(
			mapWords(
				[
					{
						punctuated_word: ' Hello, ',
						word: 'hello',
						start: 1,
						end: 2,
					},
					{ word: 'there', start: 2, end: 3 },
				],
				['punctuated_word', 'word'],
			),
		).toEqual([
			{ text: 'Hello,', start: 1, end: 2 },
			{ text: 'there', start: 2, end: 3 },
		]);
	});

	it('takes a missing end from the start, never from zero', () => {
		expect(mapWords([{ word: 'a', start: 4 }], ['word'])).toEqual([
			{ text: 'a', start: 4, end: 4 },
		]);
	});

	it('converts times kept in milliseconds', () => {
		expect(
			mapWords([{ text: 'a', start: 950, end: 1500 }], ['text'], 1000),
		).toEqual([{ text: 'a', start: 0.95, end: 1.5 }]);
	});

	it('skips entries with no text and answers undefined for none', () => {
		expect(
			mapWords(
				[null, { start: 1 }, { word: 7, text: 'x' }, []],
				['word', 'text'],
			),
		).toBeUndefined();
		expect(mapWords('words', ['word'])).toBeUndefined();
	});
});
