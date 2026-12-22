/**
 * Tests for the similarity ratio two names or lines are matched on.
 * @module tests/unit/similarity.test
 */

import { similarity } from 'src/utils/similarity';

describe('similarity', () => {
	it.each([
		{ name: 'two empty strings', a: '', b: '', expected: 1 },
		{ name: 'equal strings', a: 'Obsidian', b: 'Obsidian', expected: 1 },
		{ name: 'a change of case', a: 'OBSIDIAN', b: 'obsidian', expected: 1 },
		{ name: 'one empty string', a: '', b: 'abcd', expected: 0 },
		{ name: 'nothing in common', a: 'abcd', b: 'wxyz', expected: 0 },
		{ name: 'a changed character', a: 'abcd', b: 'abxd', expected: 0.75 },
		{ name: 'an added character', a: 'abc', b: 'abcd', expected: 0.75 },
		{
			name: 'a character added first',
			a: 'bcd',
			b: 'abcd',
			expected: 0.75,
		},
		{ name: 'two swapped characters', a: 'abcd', b: 'abdc', expected: 0.5 },
		// The textbook pair: two changed characters and one added.
		{ name: 'several edits', a: 'kitten', b: 'sitting', expected: 4 / 7 },
	])('is $expected for $name, either way round', ({ a, b, expected }) => {
		expect(similarity(a, b)).toBeCloseTo(expected, 10);
		expect(similarity(b, a)).toBeCloseTo(expected, 10);
	});
});
