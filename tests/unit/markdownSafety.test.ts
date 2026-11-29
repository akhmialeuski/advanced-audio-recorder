/**
 * Unit tests for making text safe to write into a note: links shown as typed
 * and the width text takes on screen.
 * @module tests/unit/markdownSafety.test
 */

import {
	displayWidth,
	neutralizeWikilinks,
	restoreWikilinks,
} from 'src/templates/markdownSafety';

describe('displayWidth', () => {
	it.each([
		['Ben', 3],
		['李明', 4],
		['Ship 📅', 7],
		['é', 1],
		['❤️', 2],
		['', 0],
	])('measures %p as %p columns', (text, width) => {
		expect(displayWidth(text)).toBe(width);
	});
});

describe('wiki links', () => {
	it('escapes both brackets and restores them', () => {
		const escaped = neutralizeWikilinks('See ![[a.png]] and [[B]].');

		expect(escaped).toBe('See !\\[\\[a.png\\]\\] and \\[\\[B\\]\\].');
		expect(restoreWikilinks(escaped)).toBe('See ![[a.png]] and [[B]].');
	});
});
