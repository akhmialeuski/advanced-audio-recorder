/**
 * The characters of the documentation: a page edited by a tool that splits
 * UTF-8 by bytes rather than by characters comes out with replacement
 * characters where a minus sign, an ellipsis or a Cyrillic letter stood, so
 * no page may hold one.
 * @module tests/unit/docsEncoding.test
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';

/** The documentation folder. */
const DOCS = join(__dirname, '..', '..', 'docs');

/** The character a decoder writes for bytes that are not valid UTF-8. */
const REPLACEMENT = '�';

/** Every Markdown page of the documentation, with its lines. */
const PAGES = readdirSync(DOCS, { recursive: true, encoding: 'utf8' })
	.filter((file) => file.endsWith('.md'))
	.map((file) => ({
		file,
		lines: readFileSync(join(DOCS, file), 'utf8').split('\n'),
	}));

describe('the documentation pages', () => {
	it('are found', () => {
		expect(PAGES.length).toBeGreaterThan(20);
	});

	it.each(PAGES.map((page) => [page.file, page]))(
		'%s holds no replacement character',
		(_file, { lines }) => {
			expect(
				lines.flatMap((line, index) =>
					line.includes(REPLACEMENT) ? [index + 1] : [],
				),
			).toEqual([]);
		},
	);
});
