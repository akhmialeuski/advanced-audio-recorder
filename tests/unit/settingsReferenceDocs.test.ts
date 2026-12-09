/**
 * The shape of the settings reference: every table of settings states what a
 * setting does, what it takes, and what it starts as, so a block added to the
 * page cannot leave out the values a reader looks a setting up for.
 * @module tests/unit/settingsReferenceDocs.test
 */

import { readFileSync } from 'fs';
import { join } from 'path';

/** The page that describes every setting. */
const PAGE = readFileSync(
	join(__dirname, '..', '..', 'docs', 'settings-reference.md'),
	'utf8',
);

/** The columns every table of settings carries, in order. */
const COLUMNS = ['What it does', 'Options / range', 'Default'];

/**
 * The header row of every table of settings on the page, with the line it is
 * on, as the cells it names.
 */
const headers = PAGE.split('\n').flatMap((line, index) =>
	/^\| (Setting|Control) +\|/.test(line)
		? [
				{
					line: index + 1,
					cells: line
						.split('|')
						.slice(1, -1)
						.map((cell) => cell.trim()),
				},
			]
		: [],
);

describe('the settings reference', () => {
	it('has tables of settings to check', () => {
		expect(headers.length).toBeGreaterThan(20);
	});

	it.each(headers)(
		'states the values and the default in the table on line $line',
		({ cells }) => {
			expect(cells.slice(1)).toEqual(COLUMNS);
		},
	);
});
