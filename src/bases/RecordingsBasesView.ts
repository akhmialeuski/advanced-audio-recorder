/**
 * The recordings view of Obsidian Bases: a table of the recordings a base
 * holds, with what the plugin knows about each.
 *
 * Bases answers which files, in which order and in which groups, from the
 * base's own filters, sort and grouping. It gives an audio file as an entry
 * like any other: its file properties are there, and note properties are not,
 * because the file has no frontmatter. So the view draws the entries as they
 * come, with the properties the user picked in Bases, and adds the columns no
 * property holds: the length, and what the sidecar stores.
 *
 * Only drawn rows are read, and only so many are drawn at a time, so a base
 * over thousands of recordings opens as fast as one over a page of them. The
 * price is that the added columns are not Bases properties: Bases cannot sort
 * or filter by them.
 * @module bases/RecordingsBasesView
 */

import { BasesView, Keymap, Menu } from 'obsidian';
import type {
	BasesEntry,
	BasesEntryGroup,
	BasesPropertyId,
	QueryController,
	TFile,
} from 'obsidian';
import { PLUGIN_LOG_PREFIX, RECORDINGS_BASES_VIEW_TYPE } from '../constants';
import type { RecordingSidecarStore } from '../sidecar/RecordingSidecarStore';
import { notesLinking } from '../obsidian/noteRecordings';
import { createIconButton } from '../ui/iconButton';
import { isAudioFile } from '../utils/audioFile';
import { formatTimecode } from '../utils/TimeUtils';
import type { DurationReader } from '../utils/durationCache';
import { runBounded } from '../utils/workerPool';
import {
	storedDetails,
	UNREADABLE_DETAILS,
	type StoredDetails,
} from './recordingsRow';

/** How many rows are drawn at first, and added by each "Show more". */
const ROWS_PER_PAGE = 100;

/** How many sidecars, and how many lengths, are read at the same time. */
const SIDECAR_READS = 8;
const LENGTH_READS = 3;

/** The property the first column stands for. */
const NAME_PROPERTY: BasesPropertyId = 'file.name';

/** The properties shown while the user has picked none in Bases. */
const DEFAULT_PROPERTIES: readonly BasesPropertyId[] = ['file.ctime'];

/** The heading over the entries without a value, as Bases words it. */
const NO_GROUP_VALUE = 'None';

/** The source the row menu raises file-menu with. */
const ROW_MENU_SOURCE = 'audio-recorder-recordings-view';

/** The columns the plugin adds after the ones of Bases, in order. */
const PLUGIN_COLUMNS = [
	{ key: 'length', title: 'Duration' },
	{ key: 'transcript', title: 'Transcript' },
	{ key: 'speakers', title: 'Speakers' },
	{ key: 'marks', title: 'Markers' },
	{ key: 'note', title: 'Linked note' },
] as const;

/** One column the plugin adds (derived from {@link PLUGIN_COLUMNS}). */
type PluginColumn = (typeof PLUGIN_COLUMNS)[number]['key'];

/** The controls of a row, by which the focus is found again after a redraw. */
type RowControl = 'open' | 'menu' | 'note';

/** What the view needs from the plugin. */
export interface RecordingsViewHost {
	/** The stored data of the recordings. */
	readonly sidecar: Pick<
		RecordingSidecarStore,
		| 'getFailedParts'
		| 'getMarkers'
		| 'getTranscript'
		| 'isSidecarCorrupt'
		| 'onChange'
	>;
	/** Reads a recording's length; expected to remember it. */
	readonly readDuration: DurationReader;
}

/** What was read about a recording, kept while its row is drawn. */
interface RowDetails {
	stored?: StoredDetails;
	/** Null once reading failed, absent until it ended. */
	seconds?: number | null;
	/** The modification time of the file `seconds` was read from. */
	secondsAt?: number;
}

/** A drawn row. */
interface Row {
	/** Replaced when a file comes back at the same path. */
	file: TFile;
	readonly controls: Map<RowControl, HTMLElement>;
	readonly cells: Record<PluginColumn, HTMLElement>;
	readonly details: RowDetails;
	/** The paths of the notes its cell shows now, joined, '' for none. */
	notesKey: string;
}

/** A group of Bases with only its recordings, as many as are drawn. */
interface DrawnGroup {
	readonly group: BasesEntryGroup;
	readonly entries: readonly BasesEntry[];
}

/** One open recordings view. Bases builds it and tells it of new data. */
export class RecordingsBasesView extends BasesView {
	override readonly type = RECORDINGS_BASES_VIEW_TYPE;

	private readonly root: HTMLElement;
	private rows = new Map<string, Row>();
	/** The notes linking each drawn recording. */
	private links = new Map<string, TFile[]>();
	private limit = ROWS_PER_PAGE;
	/** What was drawn last, so an update that changes none of it redraws nothing. */
	private shownKey = '';
	/** Bumped per read of the rows, so an earlier one stops. */
	private generation = 0;
	/** Set once the view, or the plugin behind it, is gone. */
	private released = false;

	/**
	 * @param controller - The query of the base
	 * @param parent - Where Bases wants the view, under its toolbar
	 * @param host - What the view needs from the plugin
	 */
	constructor(
		controller: QueryController,
		parent: HTMLElement,
		private readonly host: RecordingsViewHost,
	) {
		super(controller);
		this.root = parent.createDiv({ cls: 'aar-recordings-view' });
	}

	override onload(): void {
		this.register(
			this.host.sidecar.onChange((path) => {
				const row = this.rows.get(path);
				if (row) {
					void this.readStored(row);
				}
			}),
		);

		// Bases reports what its own query depends on, and a link a note gains
		// to a recording is not part of it.
		this.registerEvent(
			this.app.metadataCache.on('resolved', () => {
				this.refreshLinks();
			}),
		);

		this.registerDomEvent(this.root, 'click', (event) => {
			this.onClick(event);
		});
		this.registerDomEvent(this.root, 'auxclick', (event) => {
			// The middle button, which opens a new tab as it does elsewhere.
			if (event.button === 1) {
				this.onClick(event);
			}
		});

		this.registerDomEvent(this.root, 'contextmenu', (event) => {
			const row = this.rowAt(event);
			if (row) {
				event.preventDefault();
				this.menuFor(row.file).showAtMouseEvent(event);
			}
		});
	}

	override onunload(): void {
		this.released = true;
		this.generation++;
		this.rows.clear();
		this.root.empty();
	}

	/**
	 * Takes the view out of an open base when the plugin is unloaded. Bases
	 * forgets the view type then and leaves the open views alone, so one left
	 * as it was would go on reading through a plugin that is gone.
	 */
	release(): void {
		this.unload();
		this.root.createDiv({
			cls: 'pane-empty',
			text: 'The plugin that lists the recordings was turned off. Open this base again once it is on.',
		});
	}

	/** Called by Bases with a new result, and with a changed view config. */
	override onDataUpdated(): void {
		if (!this.released) {
			this.refresh();
		}
	}

	/** Draws what changed, then reads what the rows show. */
	private refresh(): void {
		const groups = this.data.groupedData.map((group) => ({
			group,
			entries: group.entries.filter(({ file }) => isAudioFile(file)),
		}));
		const total = groups.reduce(
			(sum, { entries }) => sum + entries.length,
			0,
		);

		const drawn = firstEntries(groups, this.limit);
		const columns = this.columns();
		const key = this.keyOf(drawn, columns, total);

		if (key === this.shownKey) {
			// The same rows over entries built anew: a file that was replaced
			// at its path is another file object.
			for (const { file } of drawn.flatMap(({ entries }) => entries)) {
				const row = this.rows.get(file.path);
				if (row) {
					row.file = file;
				}
			}
		} else {
			this.shownKey = key;
			this.draw(drawn, columns, total);
		}

		this.refreshLinks();
		void this.readRows();
	}

	/** The properties drawn after the name, as the user picked them in Bases. */
	private columns(): readonly BasesPropertyId[] {
		const picked = this.config.getOrder();
		return picked.length === 0
			? DEFAULT_PROPERTIES
			: picked.filter((property) => property !== NAME_PROPERTY);
	}

	/** Everything a drawing depends on, as one string. */
	private keyOf(
		groups: readonly DrawnGroup[],
		columns: readonly BasesPropertyId[],
		total: number,
	): string {
		return JSON.stringify([
			total,
			this.config.name,
			[NAME_PROPERTY, ...columns].map((property) => [
				property,
				this.config.getDisplayName(property),
			]),
			groups.map(({ group, entries }) => [
				group.key === undefined
					? null
					: [group.hasKey(), String(group.key)],
				entries.map((entry) => [
					entry.file.path,
					...columns.map((property) =>
						String(entry.getValue(property) ?? ''),
					),
				]),
			]),
		]);
	}

	/**
	 * Draws the table in place of the one before it. Built apart and swapped
	 * in at once, so the scroll position Bases keeps is not lost to a moment
	 * with nothing drawn.
	 */
	private draw(
		groups: readonly DrawnGroup[],
		columns: readonly BasesPropertyId[],
		total: number,
	): void {
		const focus = this.focusedControl();
		const before = this.rows;
		this.rows = new Map();

		if (total === 0) {
			this.root.empty();
			this.root.createDiv({
				cls: 'pane-empty',
				text: 'No recordings in this base. This view lists audio files only, so check the filters.',
			});
			return;
		}

		const table = createEl('table', {
			cls: 'aar-recordings-table',
			attr: { 'aria-label': this.config.name },
		});
		this.drawHeader(table, columns);

		for (const { group, entries } of groups) {
			const body = table.createEl('tbody');
			if (group.key !== undefined) {
				this.drawGroupHeading(body, group, columns.length);
			}
			for (const entry of entries) {
				this.drawRow(body, entry, columns, before.get(entry.file.path));
			}
		}

		this.root.replaceChildren(table);
		this.drawShowMore(total);

		if (focus) {
			this.rows.get(focus.path)?.controls.get(focus.control)?.focus();
		}
	}

	/** The column titles: Bases' own names for its properties, then the plugin's. */
	private drawHeader(
		table: HTMLElement,
		columns: readonly BasesPropertyId[],
	): void {
		const header = table.createEl('thead').createEl('tr');
		for (const title of [
			...[NAME_PROPERTY, ...columns].map((property) =>
				this.config.getDisplayName(property),
			),
			...PLUGIN_COLUMNS.map((column) => column.title),
		]) {
			header.createEl('th', { text: title, attr: { scope: 'col' } });
		}
	}

	/**
	 * The value a group shares, over the whole width. A grouped base puts the
	 * entries without a value into a group too, whose key is the null value.
	 */
	private drawGroupHeading(
		body: HTMLElement,
		group: BasesEntryGroup,
		properties: number,
	): void {
		const heading = body.createEl('tr').createEl('th', {
			cls: 'aar-recordings-group',
			attr: {
				scope: 'rowgroup',
				colspan: String(1 + properties + PLUGIN_COLUMNS.length),
			},
		});

		if (group.hasKey()) {
			group.key?.renderTo(heading, this.app.renderContext);
		} else {
			heading.setText(NO_GROUP_VALUE);
		}
	}

	/**
	 * One recording. What was read for its row before the redraw is shown at
	 * once, so an update does not blank the columns until they are read again.
	 */
	private drawRow(
		body: HTMLElement,
		entry: BasesEntry,
		columns: readonly BasesPropertyId[],
		before: Row | undefined,
	): void {
		const { file } = entry;
		const line = body.createEl('tr', { attr: { 'data-path': file.path } });
		const name = line
			.createEl('th', { attr: { scope: 'row' } })
			.createDiv({ cls: 'aar-recordings-name' });
		const open = linkButton(name, 'open', file.name);

		// Beside the name rather than in a column at the end: it is the way to
		// the menu without a right-click, on a phone too, where the end of the
		// table is scrolled out of sight.
		const menu = createIconButton(name, {
			icon: 'more-vertical',
			label: `Actions for ${file.name}`,
			cls: 'aar-recordings-menu',
		});
		menu.dataset.control = 'menu';

		for (const property of columns) {
			// Made whether or not there is a value, to keep the columns.
			const value = line.createEl('td');
			entry.getValue(property)?.renderTo(value, this.app.renderContext);
		}

		const cell = (column: PluginColumn): HTMLElement =>
			line.createEl('td', { attr: { 'data-column': column } });
		const row: Row = {
			file,
			controls: new Map([
				['open', open],
				['menu', menu],
			]),
			cells: {
				length: cell('length'),
				transcript: cell('transcript'),
				speakers: cell('speakers'),
				marks: cell('marks'),
				note: cell('note'),
			},
			details: before?.details ?? {},
			notesKey: '',
		};

		this.rows.set(file.path, row);
		this.paint(row);
	}

	/** The button that draws the next rows, while there are more. */
	private drawShowMore(total: number): void {
		const left = total - this.rows.size;
		if (left <= 0) {
			return;
		}

		const more = this.root.createEl('button', {
			cls: 'aar-recordings-more',
			text: `Show more (${String(left)} left)`,
			attr: { type: 'button' },
		});

		more.addEventListener('click', () => {
			this.showMore();
		});
	}

	/** Writes what is known about a recording into its cells. */
	private paint(row: Row): void {
		const { stored, seconds } = row.details;

		if (seconds !== undefined) {
			row.cells.length.setText(
				seconds === null ? 'unknown' : formatTimecode(seconds),
			);
		}

		if (stored) {
			row.cells.transcript.setText(stored.transcript);
			row.cells.speakers.setText(stored.speakers);
			row.cells.marks.setText(stored.marks);
		}

		this.paintNote(row);
	}

	/**
	 * Links the note the recording belongs to: the one its transcript was
	 * written into last, or else the first one that links it. Others are
	 * counted, and named in the tooltip.
	 */
	private paintNote(row: Row): void {
		const notes = this.notesOf(row);
		const [first, ...others] = notes;
		const key = notes.map((note) => note.path).join('\n');

		if (key === row.notesKey) {
			return;
		}

		row.notesKey = key;
		row.cells.note.empty();
		row.controls.delete('note');

		if (!first) {
			return;
		}

		const link = linkButton(row.cells.note, 'note', first.basename);
		link.dataset.note = first.path;
		row.controls.set('note', link);

		if (others.length > 0) {
			row.cells.note.createSpan({
				cls: 'aar-recordings-other-notes',
				text: `+${String(others.length)}`,
				attr: {
					'aria-label': others.map((note) => note.path).join(', '),
				},
			});
		}
	}

	/** The notes of a recording: its transcript's first, each once. */
	private notesOf(row: Row): TFile[] {
		const notes = new Map<string, TFile>();
		for (const path of row.details.stored?.transcriptNotes ?? []) {
			const note = this.app.vault.getFileByPath(path);
			if (note) {
				notes.set(path, note);
			}
		}
		for (const note of this.links.get(row.file.path) ?? []) {
			notes.set(note.path, note);
		}
		return [...notes.values()];
	}

	/** Finds the notes linking the drawn recordings again. */
	private refreshLinks(): void {
		this.links = notesLinking(this.app, new Set(this.rows.keys()));
		for (const row of this.rows.values()) {
			this.paintNote(row);
		}
	}

	/**
	 * Reads what the drawn rows show, the sidecars first: they are small, and
	 * a length can take a fetch of the recording. So a length is read once per
	 * version of the file, also when nobody could read it: Bases sends an
	 * update for every file of the vault that is saved.
	 */
	private async readRows(): Promise<void> {
		const generation = ++this.generation;
		const rows = [...this.rows.values()];

		const readEach = (
			atOnce: number,
			read: (row: Row) => Promise<void>,
		): Promise<void> =>
			runBounded(rows, atOnce, async (row) => {
				if (generation === this.generation) {
					await read(row);
				}
			});

		await readEach(SIDECAR_READS, (row) => this.readStored(row));
		await readEach(LENGTH_READS, async (row) => {
			const { mtime } = row.file.stat;
			if (row.details.secondsAt !== mtime) {
				row.details.seconds = await this.host.readDuration(row.file);
				row.details.secondsAt = mtime;
			}

			// Also when the length is known: a read begun before a redraw has
			// painted the cells that were there then.
			this.paint(row);
		});
	}

	/** Reads what a recording's sidecar holds and shows it. Never throws. */
	private async readStored(row: Row): Promise<void> {
		const { sidecar } = this.host;
		const { path } = row.file;

		try {
			// One read first: it caches the document, so the ones after it are
			// answered from memory instead of reading the file again.
			const markers = await sidecar.getMarkers(path);
			row.details.stored = sidecar.isSidecarCorrupt(path)
				? UNREADABLE_DETAILS
				: storedDetails({
						markers,
						transcript: await sidecar.getTranscript(path),
						failedParts: await sidecar.getFailedParts(path),
					});
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Could not read the stored data of ${path}:`,
				error,
			);
			row.details.stored = UNREADABLE_DETAILS;
		}

		this.paint(row);
	}

	/** Runs what was clicked in a row: one of its buttons, or the row itself. */
	private onClick(event: MouseEvent): void {
		const target = event.target as HTMLElement;
		const row = this.rowAt(event);
		const button = target.closest<HTMLElement>('[data-control]');

		if (row && button?.dataset.control === 'menu') {
			const { left, bottom } = button.getBoundingClientRect();
			this.menuFor(row.file).showAtPosition(
				{ x: left, y: bottom },
				button.ownerDocument,
			);
		} else if (row && (button || !target.closest('a, button, input'))) {
			this.openFrom(event, row, button?.dataset.note);
		}
	}

	/** Opens a row's recording, or the note its button names. */
	private openFrom(event: MouseEvent, row: Row, note?: string): void {
		const file =
			note === undefined ? row.file : this.app.vault.getFileByPath(note);
		if (file) {
			void this.app.workspace
				.getLeaf(Keymap.isModEvent(event))
				.openFile(file);
		}
	}

	/** Draws the next rows and hands the focus to the first of them. */
	private showMore(): void {
		const drawn = this.rows.size;
		this.limit = drawn + ROWS_PER_PAGE;
		this.refresh();
		[...this.rows.values()][drawn]?.controls.get('open')?.focus();
	}

	/**
	 * The row an event happened in, unless something in it has answered the
	 * event. Bases draws a link to a file as a span, whose own handlers open
	 * the file and its menu before the event gets here.
	 */
	private rowAt(event: Event): Row | undefined {
		if (event.defaultPrevented) {
			return undefined;
		}

		const line = (event.target as HTMLElement).closest<HTMLElement>(
			'[data-path]',
		);
		return this.rows.get(line?.dataset.path ?? '');
	}

	/**
	 * The menu of a recording, raised as the file menu it is: the plugin's own
	 * handler puts the file actions in, and Obsidian and other plugins theirs.
	 */
	private menuFor(file: TFile): Menu {
		const menu = new Menu();
		this.app.workspace.trigger('file-menu', menu, file, ROW_MENU_SOURCE);
		return menu;
	}

	/** Which control of which row has the focus, before a redraw removes it. */
	private focusedControl(): { path: string; control: RowControl } | null {
		const active = this.root.ownerDocument.activeElement;
		for (const [path, { controls }] of this.rows) {
			for (const [control, element] of controls) {
				if (element === active) {
					return { path, control };
				}
			}
		}
		return null;
	}
}

/**
 * The first entries of the groups, up to a limit over all of them, without
 * the groups that are left with none.
 * @param groups - The groups in order
 * @param limit - How many entries to keep
 */
function firstEntries(
	groups: readonly DrawnGroup[],
	limit: number,
): DrawnGroup[] {
	let left = limit;
	const first: DrawnGroup[] = [];
	for (const { group, entries } of groups) {
		const kept = entries.slice(0, left);
		left -= kept.length;
		if (kept.length > 0) {
			first.push({ group, entries: kept });
		}
	}
	return first;
}

/**
 * A button that opens a file and reads as a link. A native button, as the
 * read-only marker rows of the player are, so the platform makes it focusable
 * and activates it from Enter and Space.
 */
function linkButton(
	parent: HTMLElement,
	control: RowControl,
	text: string,
): HTMLElement {
	const button = parent.createEl('button', {
		cls: 'aar-recordings-link',
		text,
		attr: { type: 'button' },
	});
	button.dataset.control = control;
	return button;
}
