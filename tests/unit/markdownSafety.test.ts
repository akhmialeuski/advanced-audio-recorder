/**
 * Unit tests for making text safe to write into a note: links shown as typed,
 * table cells kept whole and the width text takes on screen.
 * @module tests/unit/markdownSafety.test
 */

import {
	displayWidth,
	neutralizeWikilinks,
	quoteMarker,
	quoted,
	restoreWikilinks,
	tableCell,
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

describe('tableCell', () => {
	it.each([
		['a|b', 'a\\|b'],
		['a\\|b', 'a\\\\\\|b'],
		['C:\\notes', 'C:\\notes'],
		['\\[\\[Atlas\\]\\]', '\\[\\[Atlas\\]\\]'],
		['one\n\ntwo', 'one two'],
	])('writes %p as %p', (text, cell) => {
		expect(tableCell(text)).toBe(cell);
	});
});

describe('quotes', () => {
	it('writes every line inside the quote, a blank one as the bare marker', () => {
		expect(quoted('a\n\nb')).toBe('> a\n>\n> b');
		expect(quoted('a\n\nb', '> > ')).toBe('> > a\n> >\n> > b');
		expect(quoted('a\n\nb', '')).toBe('a\n\nb');
	});

	it('reads back the marker every line it wrote opens with', () => {
		for (const marker of ['> ', '> > ', '>']) {
			for (const line of quoted('row\n\nrow', marker).split('\n')) {
				expect(marker.startsWith(quoteMarker(line).trimEnd())).toBe(
					true,
				);
				expect(
					quoted(
						line.slice(quoteMarker(line).length),
						quoteMarker(line),
					),
				).toBe(line);
			}
		}
		expect(quoteMarker('  not quoted > here')).toBe('');
		expect(quoteMarker('')).toBe('');
	});
});
