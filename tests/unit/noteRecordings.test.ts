/**
 * Tests for finding the notes that link recordings. The other direction, the
 * recordings of a note, is covered with the resolver that reads it.
 */

import { App } from 'obsidian';
import { notesLinking } from 'src/obsidian/noteRecordings';
import { seedFiles } from '../helpers/recordingsBase';

/** The notes linking the recordings asked about, by path. */
function createSut(
	links: Record<string, Record<string, number>>,
	recordings: string[],
): Record<string, string[]> {
	const app = new App();
	seedFiles(app, ['b.md', 'a.md', 'c.md', 'Board.canvas']);
	app.metadataCache.resolvedLinks = links;
	const found = notesLinking(app, new Set(recordings));
	return Object.fromEntries(
		[...found].map(([path, notes]) => [
			path,
			notes.map((note) => note.path),
		]),
	);
}

describe('notesLinking', () => {
	it('lists the notes of each recording asked about, in path order', () => {
		const found = createSut(
			{
				'b.md': { 'x.webm': 2, 'y.webm': 1 },
				'a.md': { 'x.webm': 1, 'z.webm': 1 },
				'c.md': { 'z.webm': 1 },
			},
			['x.webm', 'y.webm', 'unlinked.webm'],
		);

		expect(found).toEqual({
			'x.webm': ['a.md', 'b.md'],
			'y.webm': ['b.md'],
		});
	});

	it.each(['Board.canvas', 'gone.md'])('skips %s', (source) => {
		const found = createSut({ [source]: { 'x.webm': 1 } }, ['x.webm']);

		expect(found).toEqual({});
	});
});
