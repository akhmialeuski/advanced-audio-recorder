/**
 * The Markdown each format of a part writes from its value.
 *
 * The plugin writes the Markdown, never the model, so the syntax that breaks
 * when one character is off, a checkbox, a table row, a callout line, comes
 * out the same way every time.
 * @module templates/partRenderers
 */

import {
	displayWidth,
	normalizeWhitespace,
	quoted,
	tableCell,
} from './markdownSafety';
import type { PartRecord } from './partReaders';
import { formatTimecode, parseTimecode } from '../utils/TimeUtils';

/**
 * The styles a checklist of tasks is written in: plain text, Dataview inline
 * fields, or the due date the Tasks plugin reads.
 */
export const TaskStyle = {
	Plain: 'plain',
	Dataview: 'dataview',
	Tasks: 'tasks',
} as const;
export type TaskStyle = (typeof TaskStyle)[keyof typeof TaskStyle];

/**
 * Whether a value is one of the task styles.
 * @param value - The value
 */
export function isTaskStyle(value: unknown): value is TaskStyle {
	return (Object.values(TaskStyle) as unknown[]).includes(value);
}

/** What a part's settings say about how its result is shaped. */
export interface PartShape {
	/** Most items a list keeps; undefined for no limit. */
	readonly max?: number | undefined;
	/** Every other setting of the part, by name, as the template gave it. */
	readonly options: Readonly<Record<string, unknown>>;
	/**
	 * A link to a moment of the recording, labelled with its timecode. Absent
	 * where no link can be written, and a moment is then its timecode alone.
	 */
	readonly links?: ((seconds: number) => string) | undefined;
	/**
	 * The task style of the plugin's settings, which a tasks part writes in
	 * unless its own `style` says otherwise. Plain when absent.
	 */
	readonly taskStyle?: TaskStyle | undefined;
}

/**
 * The first `max` items of a list. The prompt asks for no more than that, but
 * the cut here is what guarantees it.
 * @param items - The list
 * @param shape - The part's settings
 */
export function limited<T>(
	items: readonly T[],
	shape: PartShape,
): readonly T[] {
	return shape.max === undefined ? items : items.slice(0, shape.max);
}

/**
 * A setting given as text, or the fallback.
 * @param shape - The part's settings
 * @param name - The setting
 * @param fallback - What it is when not given
 */
export function textOption(
	shape: PartShape,
	name: string,
	fallback: string,
): string {
	const value = shape.options[name];
	return typeof value === 'string' && value.trim() !== ''
		? value.trim()
		: fallback;
}

/**
 * The columns a table part names in `columns="A, B"`.
 * @param shape - The part's settings
 */
export function tableColumns(shape: PartShape): string[] {
	return textOption(shape, 'columns', '')
		.split(',')
		.map((column) => column.trim())
		.filter((column) => column !== '');
}

/**
 * A list, one item per line, with the marker each item gets.
 * @param items - The items
 * @param shape - The part's settings
 * @param marker - The marker of the item at an index
 */
export function listOf(
	items: readonly string[],
	shape: PartShape,
	marker: (index: number) => string,
): string {
	return limited(items, shape)
		.map((item, index) => `${marker(index)} ${normalizeWhitespace(item)}`)
		.join('\n');
}

/** A calendar date as Dataview and Tasks read it. */
const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;

/** The fields of one task, cleaned for one line. */
interface TaskFields {
	readonly text: string;
	readonly owner: string;
	readonly due: string;
}

/**
 * What a plain task writes after its text: who and by when, in brackets.
 * @param task - The task's fields
 */
function plainTaskDetail({ owner, due }: TaskFields): string[] {
	const detail = [owner, due && `due ${due}`].filter(Boolean);
	return detail.length > 0 ? [`(${detail.join(', ')})`] : [];
}

/** How each style writes what follows a task's text. */
const TASK_STYLES: Readonly<Record<TaskStyle, (task: TaskFields) => string[]>> =
	{
		plain: plainTaskDetail,
		dataview: ({ owner, due }) => [
			...(owner ? [`[owner:: ${owner}]`] : []),
			...(due ? [`[due:: ${due}]`] : []),
		],
		tasks: ({ owner, due }) => [
			...(owner ? [`(${owner})`] : []),
			...(due ? [`📅 ${due}`] : []),
		],
	};

/**
 * The fields of one task, each on one line, and a due date only when it is a
 * calendar date the style can read.
 * @param task - The task as read
 */
function taskFields(task: PartRecord): TaskFields {
	const due = task['due'] ?? '';
	return {
		text: normalizeWhitespace(task['text'] ?? ''),
		owner: normalizeWhitespace(task['owner'] ?? ''),
		due: ISO_DATE.test(due) ? due : '',
	};
}

/**
 * One task, in the style a template asks for: plain text, Dataview inline
 * fields, or the Tasks plugin's due date.
 * @param task - The task's fields
 * @param style - `plain`, `dataview` or `tasks`
 */
function taskLine(task: PartRecord, style: string): string {
	const fields = taskFields(task);
	const extra = (isTaskStyle(style) ? TASK_STYLES[style] : plainTaskDetail)(
		fields,
	);
	return [`- [ ] ${fields.text}`, ...extra].join(' ');
}

/**
 * A checklist of tasks.
 * @param tasks - The tasks
 * @param shape - The part's settings
 */
export function renderTasks(
	tasks: readonly PartRecord[],
	shape: PartShape,
): string {
	const style = textOption(
		shape,
		'style',
		shape.taskStyle ?? TaskStyle.Plain,
	);
	return limited(tasks, shape)
		.map((task) => taskLine(task, style))
		.join('\n');
}

/**
 * A list of items, each a bold lead with what follows it after a colon, as
 * decisions with their reasons and terms with their definitions are written.
 * @param records - The items
 * @param shape - The part's settings
 * @param lead - The field written in bold
 * @param detail - The field after it
 */
export function renderLeads(
	records: readonly PartRecord[],
	shape: PartShape,
	lead: string,
	detail: string,
): string {
	return limited(records, shape)
		.map((record) => {
			const head = normalizeWhitespace(record[lead] ?? '');
			const rest = record[detail]
				? normalizeWhitespace(record[detail])
				: '';
			return rest ? `- **${head}**: ${rest}` : `- **${head}**`;
		})
		.join('\n');
}

/**
 * Topics with the points under each, as a nested list.
 * @param records - The topics, each with its points as lines
 * @param shape - The part's settings
 */
export function renderOutline(
	records: readonly PartRecord[],
	shape: PartShape,
): string {
	return limited(records, shape)
		.map((record) => {
			const points = (record['points'] ?? '')
				.split('\n')
				.map((point) => normalizeWhitespace(point))
				.filter((point) => point !== '')
				.map((point) => `\t- ${point}`);
			return [
				`- **${normalizeWhitespace(record['title'] ?? '')}**`,
				...points,
			].join('\n');
		})
		.join('\n');
}

/**
 * The moment a quote was said, as a link where one can be written.
 * @param time - Seconds or a timecode, as the model gave it
 * @param shape - The part's settings
 */
function momentOf(time: string | undefined, shape: PartShape): string {
	// A model copies the timestamp as the transcript shows it, in brackets.
	const bare = time?.trim().replace(/^\[(.*)\]$/, '$1');
	const seconds =
		bare === undefined
			? null
			: /^\d+(?:\.\d+)?$/.test(bare)
				? Number(bare)
				: parseTimecode(bare);
	if (seconds === null) {
		return '';
	}
	return shape.links ? shape.links(seconds) : formatTimecode(seconds);
}

/**
 * Quotes, each in a quote block with who said it and when.
 * @param records - The quotes
 * @param shape - The part's settings
 */
export function renderQuotes(
	records: readonly PartRecord[],
	shape: PartShape,
): string {
	return limited(records, shape)
		.map((record) => {
			const source = [
				record['speaker'] ? normalizeWhitespace(record['speaker']) : '',
				momentOf(record['time'], shape),
			].filter(Boolean);
			const text = quoted(normalizeWhitespace(record['quote'] ?? ''));
			return source.length > 0
				? `${text}\n> - ${source.join(', ')}`
				: text;
		})
		.join('\n\n');
}

/**
 * A cell padded with spaces to a display width.
 * @param cell - The cell's text
 * @param width - The width of its column
 */
function padded(cell: string, width: number): string {
	return cell + ' '.repeat(Math.max(0, width - displayWidth(cell)));
}

/**
 * A table with the columns the part names, one row per record.
 * @param records - The rows, by column name
 * @param shape - The part's settings
 */
export function renderTable(
	records: readonly PartRecord[],
	shape: PartShape,
): string {
	const columns = tableColumns(shape);
	const rows = limited(records, shape);
	if (columns.length === 0 || rows.length === 0) {
		return '';
	}
	const cells = [
		columns.map(tableCell),
		...rows.map((row) =>
			columns.map((column) => tableCell(row[column] ?? '')),
		),
	];
	// Each column as wide as its widest cell, measured as it shows on
	// screen, so the table reads aligned in Source mode too.
	const widths = columns.map((_, index) =>
		Math.max(3, ...cells.map((row) => displayWidth(row[index] ?? ''))),
	);
	const line = (row: readonly string[]): string =>
		`| ${row
			.map((cell, index) => padded(cell, widths[index] ?? 0))
			.join(' | ')} |`;
	const [header = [], ...body] = cells;
	return [
		line(header),
		line(widths.map((width) => '-'.repeat(width))),
		...body.map(line),
	].join('\n');
}

/**
 * Text in a callout of the type, title and folding the part asks for.
 * @param text - The body
 * @param shape - The part's settings
 */
export function renderCallout(text: string, shape: PartShape): string {
	if (text === '') {
		return '';
	}
	const type = textOption(shape, 'type', 'note')
		.toLowerCase()
		.replace(/[^a-z-]/g, '');
	const folded = shape.options['folded'];
	const fold = folded === true ? '-' : folded === false ? '+' : '';
	const title = normalizeWhitespace(textOption(shape, 'title', ''));
	const head = `> [!${type || 'note'}]${fold}${title ? ` ${title}` : ''}`;
	return `${head}\n${quoted(text)}`;
}

/** The shapes a list of decisions is written in. */
export const DECISION_LAYOUTS = ['list', 'callout'] as const;

/** The shapes a glossary is written in. */
export const TERM_LAYOUTS = ['list', 'table'] as const;

/**
 * Decisions with their reasons: a list, or with `layout="callout"` the same
 * list in a success callout, so the decisions stand out from the notes.
 * @param records - The decisions
 * @param shape - The part's settings
 */
export function renderDecisions(
	records: readonly PartRecord[],
	shape: PartShape,
): string {
	const list = renderLeads(records, shape, 'decision', 'reason');
	return shape.options['layout'] === 'callout'
		? renderCallout(list, { ...shape, options: { type: 'success' } })
		: list;
}

/**
 * A glossary: a list of definitions, or with `layout="table"` a table of
 * terms and definitions.
 * @param records - The terms
 * @param shape - The part's settings
 */
export function renderTerms(
	records: readonly PartRecord[],
	shape: PartShape,
): string {
	if (shape.options['layout'] !== 'table') {
		return renderLeads(records, shape, 'term', 'definition');
	}
	return renderTable(
		records.map((record) => ({
			Term: record['term'] ?? '',
			Definition: record['definition'] ?? '',
		})),
		{ ...shape, options: { columns: 'Term, Definition' } },
	);
}
