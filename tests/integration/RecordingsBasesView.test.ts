/**
 * Tests for the recordings view of Bases: which rows and columns it draws,
 * what it adds from the sidecar and the vault's links, how it follows
 * changes, what a row opens, and that it lets go when it is closed.
 */

import { App } from 'obsidian';
import type { Menu, QueryController, TAbstractFile, TFile } from 'obsidian';
import {
	RecordingsBasesView,
	type RecordingsViewHost,
} from 'src/bases/RecordingsBasesView';
import { emptyTranscriptSection } from 'src/sidecar/recordingSidecarModel';
import { RecordingSidecarStore } from 'src/sidecar/RecordingSidecarStore';
import { at, defined } from '../helpers/assertions';
import { deferred, drainPromises } from '../helpers/async';
import { allEls, control, el, maybeEl, textOf, textsOf } from '../helpers/dom';
import { internalsOf, partial } from '../helpers/doubles';
import { asMockApp, asMockMenu } from '../helpers/obsidianMock';
import { openBase, seedFiles, type OpenBase } from '../helpers/recordingsBase';
import { RECORDINGS_BASE } from '../helpers/selectors';

const A = 'Recordings/a.webm';
const B = 'Recordings/b.webm';

/** A marker of a kind, as the store keeps it. */
const marker = (
	kind: 'bookmark' | 'chapter',
): Parameters<RecordingSidecarStore['setMarkers']>[1][number] => ({
	id: kind,
	time: 1,
	label: kind,
	kind,
	note: '',
});

let open: OpenBase | null = null;

/** An open base over files of the vault, shown ungrouped unless told. */
async function createSut(
	options: {
		files?: readonly string[];
		links?: Record<string, Record<string, number>>;
		readDuration?: jest.Mock;
		sidecar?: Partial<RecordingsViewHost['sidecar']>;
		/** Leaves the first update to the test. */
		unshown?: boolean;
	} = {},
): Promise<
	OpenBase & { app: App; store: RecordingSidecarStore; durations: jest.Mock }
> {
	const files = options.files ?? [A, B];
	const app = new App();
	seedFiles(app, [...files, 'Note.md', 'Other.md']);
	app.metadataCache.resolvedLinks = options.links ?? {};
	const store = new RecordingSidecarStore(app);

	const durations = options.readDuration ?? jest.fn().mockResolvedValue(75);

	const host: RecordingsViewHost = {
		sidecar: options.sidecar
			? partial<RecordingsViewHost['sidecar']>({
					onChange: () => () => undefined,
					isSidecarCorrupt: () => false,
					...options.sidecar,
				})
			: store,
		readDuration: durations,
	};

	open = openBase(
		app,
		(controller, parent) =>
			new RecordingsBasesView(
				internalsOf<QueryController>(controller),
				parent,
				host,
			),
	);

	if (!options.unshown) {
		await open.update({ groups: [{ paths: files }] });
	}
	return { ...open, app, store, durations };
}

/** The text of a plugin column of a recording's row. */
const cell = (sut: OpenBase, path: string, column: string): string =>
	textOf(sut.el, RECORDINGS_BASE.cell(path, column));

/** The names of the rows drawn, in order. */
const names = (sut: OpenBase): string[] =>
	textsOf(sut.el, RECORDINGS_BASE.open);

afterEach(() => {
	open?.close();
	open = null;
});

describe('drawing the recordings of a base', () => {
	it('draws the audio files in the order Bases gives, and no other file', async () => {
		const sut = await createSut({ unshown: true });

		await sut.update({ groups: [{ paths: [B, 'Note.md', A] }] });

		expect(names(sut)).toEqual(['b.webm', 'a.webm']);
	});

	it.each([
		{ name: 'none of Bases while all are hidden', order: [], picked: [] },
		{
			name: 'the ones picked in Bases',
			order: ['file.folder', 'file.name'] as const,
			picked: ['file.folder'],
		},
	])('heads the columns with $name', async ({ order, picked }) => {
		const sut = await createSut({ unshown: true });

		await sut.update({ groups: [{ paths: [A] }], order: [...order] });

		expect(textsOf(sut.el, RECORDINGS_BASE.columnTitle)).toEqual([
			'Name',
			...picked,
			'Duration',
			'Transcript',
			'Speakers',
			'Markers',
			'Linked note',
		]);
	});

	it('leaves the cell of a property an audio file has not empty', async () => {
		const sut = await createSut({ unshown: true });

		await sut.update({ groups: [{ paths: [A] }], order: ['note.topic'] });

		expect(textOf(sut.el, RECORDINGS_BASE.property)).toBe('');
	});

	it('heads each group with its value', async () => {
		const sut = await createSut({ unshown: true });

		await sut.update({
			groups: [
				{ key: 'webm', paths: [A] },
				{ key: 'md', paths: ['Note.md'] },
				{ key: null, paths: [B] },
			],
		});

		expect(textsOf(sut.el, RECORDINGS_BASE.group)).toEqual([
			'webm',
			'None',
		]);
		expect(names(sut)).toEqual(['a.webm', 'b.webm']);
	});

	it('draws the heading once the same rows are grouped', async () => {
		const sut = await createSut({ files: [A] });
		expect(textsOf(sut.el, RECORDINGS_BASE.group)).toEqual([]);

		await sut.update({ groups: [{ key: null, paths: [A] }] });

		expect(textsOf(sut.el, RECORDINGS_BASE.group)).toEqual(['None']);
	});

	it('says why a base without recordings shows nothing', async () => {
		const sut = await createSut({ files: [] });

		expect(textOf(sut.el, RECORDINGS_BASE.empty)).toContain(
			'No recordings in this base.',
		);
	});
});

describe('what a row adds to the properties of the file', () => {
	it('shows the length and what the sidecar holds', async () => {
		const sut = await createSut({ unshown: true });
		await sut.store.setMarkers(A, [marker('chapter'), marker('bookmark')]);
		await sut.store.setSpeakers(A, [{ label: 'Speaker 1', name: 'Ann' }]);

		await sut.update({ groups: [{ paths: [A] }] });

		expect(cell(sut, A, 'length')).toBe('1:15');
		expect(cell(sut, A, 'transcript')).toBe('No');
		expect(cell(sut, A, 'speakers')).toBe('Ann');
		expect(cell(sut, A, 'marks')).toBe('1 chapter, 1 bookmark');
	});

	it('shows a length nobody could read as unknown', async () => {
		const sut = await createSut({
			readDuration: jest.fn().mockResolvedValue(null),
		});

		expect(cell(sut, A, 'length')).toBe('unknown');
	});

	it('asks for such a length again only once the file has changed', async () => {
		const readDuration = jest.fn().mockResolvedValue(null);
		const sut = await createSut({ files: [A], readDuration });

		await sut.update({ groups: [{ paths: [A] }] });
		expect(readDuration).toHaveBeenCalledTimes(1);

		const file = defined(sut.app.vault.getFileByPath(A), A);
		file.stat = { ...file.stat, mtime: file.stat.mtime + 1 };
		readDuration.mockResolvedValue(75);
		await sut.update({ groups: [{ paths: [A] }] });

		expect(cell(sut, A, 'length')).toBe('1:15');
	});

	it.each([
		{
			name: 'is corrupt',
			sidecar: {
				getMarkers: jest.fn().mockResolvedValue([]),
				isSidecarCorrupt: () => true,
			},
		},
		{
			name: 'cannot be read',
			sidecar: {
				getMarkers: jest.fn().mockRejectedValue(new Error('EIO')),
			},
		},
	])('says so when the sidecar $name', async ({ sidecar }) => {
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);

		const sut = await createSut({ sidecar });

		expect(cell(sut, A, 'transcript')).toBe('Stored data unreadable');
		expect(cell(sut, A, 'length')).toBe('1:15');
	});

	it('links the note of the transcript before the notes that link it', async () => {
		const sut = await createSut({
			links: { 'Note.md': { [A]: 1 }, 'Other.md': { [A]: 1 } },
			sidecar: {
				getMarkers: jest.fn().mockResolvedValue([]),
				getFailedParts: jest.fn().mockResolvedValue(null),
				getTranscript: jest.fn().mockResolvedValue({
					...emptyTranscriptSection(),
					noteOutputs: [
						{ path: 'Other.md', writtenAt: '2026-01-02' },
						{ path: 'Gone.md', writtenAt: '2026-01-01' },
					],
				}),
			},
		});

		expect(cell(sut, A, 'note')).toBe('Other+1');
		expect(maybeEl(sut.el, '[aria-label="Note.md"]')).not.toBeNull();
	});
});

describe('a base with many recordings', () => {
	const files = Array.from(
		{ length: 130 },
		(_value, index) => `Recordings/${String(index)}.webm`,
	);

	it('draws and reads only the first of them', async () => {
		const sut = await createSut({ files });

		expect(names(sut)).toHaveLength(100);
		expect(sut.durations).toHaveBeenCalledTimes(100);
	});

	it('draws the rest when asked, and puts the focus on the first new row', async () => {
		const sut = await createSut({ files });

		el(sut.el, RECORDINGS_BASE.more).click();

		expect(names(sut)).toHaveLength(130);
		expect(document.activeElement?.textContent).toBe('100.webm');
		expect(maybeEl(sut.el, RECORDINGS_BASE.more)).toBeNull();
	});
});

describe('following changes', () => {
	it('shows a change of the sidecar in the row it belongs to', async () => {
		const sut = await createSut();

		await sut.store.setMarkers(A, [marker('chapter')]);
		await drainPromises();

		expect(cell(sut, A, 'marks')).toBe('1 chapter');
		expect(cell(sut, B, 'marks')).toBe('');
	});

	it('shows a note that has come to link a recording', async () => {
		const sut = await createSut();

		sut.app.metadataCache.resolvedLinks = { 'Note.md': { [A]: 1 } };
		asMockApp(sut.app).metadataCache.trigger('resolved');

		expect(cell(sut, A, 'note')).toBe('Note');
	});

	it('drops the note once it no longer links the recording', async () => {
		const sut = await createSut({ links: { 'Note.md': { [A]: 1 } } });

		sut.app.metadataCache.resolvedLinks = {};
		asMockApp(sut.app).metadataCache.trigger('resolved');

		expect(cell(sut, A, 'note')).toBe('');
	});

	it('keeps the rows as they are when an update changes none of them', async () => {
		const sut = await createSut();
		const row = el(sut.el, RECORDINGS_BASE.row(A));

		await sut.update({ groups: [{ paths: [A, B] }] });

		expect(el(sut.el, RECORDINGS_BASE.row(A))).toBe(row);
	});

	it('keeps the focus and what was read over a redraw', async () => {
		const sut = await createSut();
		control(sut.el, 'Actions for a.webm').focus();
		const focus = jest.spyOn(HTMLElement.prototype, 'focus');

		const update = sut.update({ groups: [{ paths: [B, A] }] });

		expect(document.activeElement).toBe(
			control(sut.el, 'Actions for a.webm'),
		);
		// The list stays where the user scrolled it.
		expect(focus.mock.calls).toEqual([[{ preventScroll: true }]]);
		expect(cell(sut, A, 'length')).toBe('1:15');
		await update;
	});

	it('shows a length that was read while the table was redrawn', async () => {
		const files = [A, B, 'c.webm', 'd.webm', 'e.webm', 'f.webm'];
		const reads = new Map(
			files.map((path) => [path, deferred<number | null>()]),
		);
		const sut = await createSut({
			files,
			readDuration: jest.fn(
				(file: TFile) => defined(reads.get(file.path)).promise,
			),
		});

		const update = sut.update({
			groups: [{ paths: [...files].reverse() }],
		});
		await drainPromises();
		for (const read of reads.values()) {
			read.resolve(75);
		}
		await update;
		await drainPromises();

		expect(files.map((path) => cell(sut, path, 'length'))).toEqual(
			files.map(() => '1:15'),
		);
	});

	it('leaves the rest of a reading to the update that came after it', async () => {
		const first = deferred<number | null>();
		const readDuration = jest.fn().mockReturnValue(first.promise);
		const files = [A, B, 'c.webm', 'd.webm', 'e.webm'];
		const sut = await createSut({ files, readDuration });
		readDuration.mockClear().mockResolvedValue(75);

		await sut.update({ groups: [{ paths: [A] }] });
		first.resolve(1);
		await drainPromises();

		expect(readDuration).toHaveBeenCalledTimes(1);
	});
});

describe('opening from a row', () => {
	it.each([
		{ name: 'the name', selector: RECORDINGS_BASE.open, opened: A },
		{
			name: 'the row beside it',
			selector: RECORDINGS_BASE.cell(A, 'length'),
			opened: A,
		},
		{
			name: 'the linked note',
			selector: RECORDINGS_BASE.note,
			opened: 'Note.md',
		},
	])('opens $opened from $name', async ({ selector, opened }) => {
		const sut = await createSut({ links: { 'Note.md': { [A]: 1 } } });

		el(sut.el, selector).click();

		expect(sut.app.workspace.getLeaf).toHaveBeenCalledWith(false);
		expect(asMockApp(sut.app).workspace.leaf.openFile).toHaveBeenCalledWith(
			sut.app.vault.getFileByPath(opened),
		);
	});

	it.each([
		{ name: 'a click with Ctrl', type: 'click', init: { ctrlKey: true } },
		{ name: 'the middle button', type: 'auxclick', init: { button: 1 } },
	])('opens a new tab from $name', async ({ type, init }) => {
		const sut = await createSut();

		el(sut.el, RECORDINGS_BASE.open).dispatchEvent(
			new MouseEvent(type, { bubbles: true, ...init }),
		);

		expect(sut.app.workspace.getLeaf).toHaveBeenCalledWith('tab');
	});

	it.each([
		{
			name: 'a right click',
			type: 'auxclick',
			selector: RECORDINGS_BASE.open,
		},
		{
			name: 'a click on a column title',
			type: 'click',
			selector: RECORDINGS_BASE.columnTitle,
		},
	])('opens nothing from $name', async ({ type, selector }) => {
		const sut = await createSut();

		el(sut.el, selector).dispatchEvent(
			new MouseEvent(type, { bubbles: true, button: 2 }),
		);

		expect(sut.app.workspace.getLeaf).not.toHaveBeenCalled();
	});

	it('opens nothing for a linked note that is gone', async () => {
		const sut = await createSut({ links: { 'Note.md': { [A]: 1 } } });
		jest.mocked(sut.app.vault.getFileByPath).mockReturnValue(null);

		el(sut.el, RECORDINGS_BASE.note).click();

		expect(sut.app.workspace.getLeaf).not.toHaveBeenCalled();
	});

	it('leaves a web link Bases drew in a cell to itself', async () => {
		const sut = await createSut();
		const link = el(sut.el, RECORDINGS_BASE.property).createEl('a');

		link.click();

		expect(sut.app.workspace.getLeaf).not.toHaveBeenCalled();
	});

	it.each(['click', 'contextmenu'])(
		'leaves the %s on a link to a file in a cell to Bases',
		async (type) => {
			const sut = await createSut();
			const onMenu = jest.fn();
			sut.app.workspace.on('file-menu', onMenu);

			// Bases draws it as a span and handles both events on it
			const link = el(sut.el, RECORDINGS_BASE.property).createSpan(
				'internal-link',
			);
			link.addEventListener(type, (event) => {
				event.preventDefault();
			});
			link.dispatchEvent(
				new MouseEvent(type, { bubbles: true, cancelable: true }),
			);

			expect(sut.app.workspace.getLeaf).not.toHaveBeenCalled();
			expect(onMenu).not.toHaveBeenCalled();
		},
	);
});

describe('the menu of a row', () => {
	it.each([
		{
			name: 'a right click',
			raise: (sut: OpenBase): unknown =>
				el(sut.el, RECORDINGS_BASE.row(B)).dispatchEvent(
					new MouseEvent('contextmenu', { bubbles: true }),
				),
		},
		{
			name: 'its button',
			raise: (sut: OpenBase): void => {
				control(sut.el, 'Actions for b.webm').click();
			},
		},
	])('is the file menu of the recording, from $name', async ({ raise }) => {
		const sut = await createSut();
		const onMenu = jest.fn((menu: Menu, _file: TAbstractFile) => {
			menu.addItem((item) => item.setTitle('Audio file info'));
		});
		sut.app.workspace.on('file-menu', onMenu);

		raise(sut);

		const [menu, file] = at(onMenu.mock.calls, 0);
		expect(file).toBe(sut.app.vault.getFileByPath(B));
		expect(asMockMenu(menu).shown).toBe(true);
	});

	it('is not raised beside the rows', async () => {
		const sut = await createSut();
		const onMenu = jest.fn();
		sut.app.workspace.on('file-menu', onMenu);

		el(sut.el, RECORDINGS_BASE.columnTitle).dispatchEvent(
			new MouseEvent('contextmenu', { bubbles: true }),
		);

		expect(onMenu).not.toHaveBeenCalled();
	});
});

describe('closing the view', () => {
	it('stops listening and reading', async () => {
		const sut = await createSut();
		const { metadataCache } = asMockApp(sut.app);

		sut.close();
		await sut.store.setMarkers(A, [marker('chapter')]);

		expect(metadataCache.countHandlers()).toBe(0);
		expect(allEls(sut.el, 'tr')).toEqual([]);
	});

	it('says why it is empty once the plugin is gone, and draws no more', async () => {
		const sut = await createSut();

		sut.view.release();
		await sut.update({ groups: [{ paths: [A] }] });

		expect(textOf(sut.el, RECORDINGS_BASE.empty)).toContain(
			'was turned off',
		);
		expect(names(sut)).toEqual([]);
	});
});
