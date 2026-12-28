/**
 * The forms a part of a note template can take.
 *
 * A format is a contract with three halves that live in one record, because
 * the halves drifting apart is the defect the record exists to prevent: how
 * the result is described to the model, how the model's answer is read and
 * repaired ({@link module:templates/partReaders}), and how Markdown is built
 * from it ({@link module:templates/partRenderers}). The model returns data,
 * never Markdown, so a table, a checklist or a list cannot come back broken:
 * the plugin writes them.
 * @module templates/partFormats
 */

import {
	type PartRecord,
	answerItems,
	answerRecords,
	answerText,
} from './partReaders';
import {
	type PartShape,
	TERM_LAYOUTS,
	TaskStyle,
	limited,
	listOf,
	renderCallout,
	renderDecisions,
	renderOutline,
	renderQuotes,
	renderTable,
	renderTasks,
	renderTerms,
	tableColumns,
} from './partRenderers';
import { normalizeWhitespace } from './markdownSafety';
import {
	type AnswerSchema,
	objectOf,
	TEXT,
	TEXT_LIST,
} from '../transcription/llm/answerSchema';

import {
	type PartSetting,
	booleanSetting,
	choiceSetting,
	textSetting,
} from './partSettings';
import { PROPERTY_KIND_IDS, type PropertyKindId } from './propertyValues';

export type { PartShape } from './partRenderers';

/** The value a format reads an answer into: text, or a list. */
export type PartValue = string | readonly unknown[];

/** One format of a part. */
export interface PartFormat {
	/** Name a template writes in `format="..."`. */
	readonly id: string;
	/** What the value is, told to the model in the prompt. */
	readonly contract: (shape: PartShape) => string;
	/** The same value as a schema, for a vendor that can enforce one. */
	readonly schema: (shape: PartShape) => AnswerSchema;
	/** What the format is for, for the list of formats. */
	readonly description: string;
	/**
	 * Share of a call's output this format runs to against the transcript it
	 * reads, for the estimate before a run.
	 */
	readonly outputRatio: number;
	/**
	 * Settings besides the shared ones this format takes, with what each
	 * holds. The check reports a value one does not accept, and the run reads
	 * only the values it accepts ({@link module:templates/partSettings}).
	 */
	readonly options: readonly PartSetting[];
	/**
	 * The types a property can take the format's result as. A property is read
	 * from the Markdown the format writes, so a format whose lines are not
	 * items of a list, such as a table, gives text only.
	 * @param options - The part's settings
	 */
	readonly propertyKinds: (
		options: Readonly<Record<string, unknown>>,
	) => readonly PropertyKindId[];
	/**
	 * What is wrong with the settings of a part in this format beyond what
	 * each holds, checked as the template is typed.
	 * @param options - The part's settings
	 * @returns A sentence per problem, after the part's name
	 */
	readonly check?: (options: Readonly<Record<string, unknown>>) => string[];
	/**
	 * Reads the model's answer for the part into the format's value, repairing
	 * what can be repaired. Answers an empty value for nothing usable.
	 */
	readonly read: (answer: unknown, shape: PartShape) => PartValue;
	/** Builds the part's Markdown from its value. Empty for an empty value. */
	readonly render: (value: PartValue, shape: PartShape) => string;
}

/** The format a part takes when it names none. */
export const DEFAULT_PART_FORMAT = 'prose';

/** The format that writes its paragraphs in a callout of its own. */
export const CALLOUT_FORMAT = 'callout';

/** The format of a glossary, whose terms a run can offer to the dictionary. */
export const TERMS_FORMAT = 'terms';

/**
 * A value as text, '' for a list.
 * @param value - The value
 */
function asText(value: PartValue): string {
	return typeof value === 'string' ? value : '';
}

/**
 * A value as a list of strings, none for text.
 * @param value - The value
 */
function asItems(value: PartValue): readonly string[] {
	return Array.isArray(value) ? (value as readonly string[]) : [];
}

/**
 * A value as a list of records, none for text.
 * @param value - The value
 */
function asRecords(value: PartValue): readonly PartRecord[] {
	return Array.isArray(value) ? (value as readonly PartRecord[]) : [];
}

/** The two descriptions of a value, which are only ever written together. */
type ValueDescription = Pick<PartFormat, 'contract' | 'schema'>;

/** A field of a record: its name, what it holds, and its schema unless text. */
type RecordField = readonly [name: string, what: string, schema?: AnswerSchema];

/** Paragraphs of Markdown as one text. */
const PARAGRAPHS: ValueDescription = {
	contract: () => 'a string of Markdown paragraphs',
	schema: () => TEXT,
};

/**
 * A list of texts.
 * @param what - What each text is
 */
function textsOf(what: string): ValueDescription {
	return {
		contract: () => `an array of strings, ${what}`,
		schema: () => TEXT_LIST,
	};
}

/**
 * A list of objects.
 * @param fieldsOf - The fields of each, as the part's settings make them
 */
function recordsOf(
	fieldsOf: (shape: PartShape) => readonly RecordField[],
): ValueDescription {
	return {
		contract: (shape) =>
			`an array of objects, one per item, with ${fieldsOf(shape)
				.map(([name, what]) => `"${name}" (${what})`)
				.join(', ')}`,
		schema: (shape) => ({
			type: 'array',
			items: objectOf(
				fieldsOf(shape).map(([name, , schema = TEXT]) => [
					name,
					schema,
				]),
			),
		}),
	};
}

/** A format that reads a list of records and writes it one way. */
function recordFormat(
	spec: Omit<PartFormat, 'read' | 'render' | keyof ValueDescription> & {
		readonly fields: readonly RecordField[];
		/**
		 * Whether an item sent as plain text is divided at its first colon
		 * into the first two fields, as `term: meaning`.
		 */
		readonly splitsAtColon?: boolean;
		readonly write: (
			records: readonly PartRecord[],
			shape: PartShape,
		) => string;
	},
): PartFormat {
	const names = spec.fields.map(([name]) => name);
	const { fields, write, splitsAtColon = false, ...rest } = spec;
	return {
		...rest,
		...recordsOf(() => fields),
		read: (answer) => answerRecords(answer, names, { splitsAtColon }),
		render: (value, shape) => write(asRecords(value), shape),
	};
}

/** The types of a result that is the model's own text. */
const anyKind = (): readonly PropertyKindId[] => PROPERTY_KIND_IDS;

/** The types of a result written as one list item per line. */
const listKinds = (): readonly PropertyKindId[] => ['text', 'list'];

/** The types of a result only its whole Markdown makes sense of. */
const textOnly = (): readonly PropertyKindId[] => ['text'];

/** Paragraphs of text, the format a part takes when it names none. */
const PROSE: PartFormat = {
	id: 'prose',
	...PARAGRAPHS,
	description: 'Paragraphs of text.',
	outputRatio: 0.15,
	options: [],
	propertyKinds: anyKind,
	read: answerText,
	render: asText,
};

/** Every format, in the order the list of formats shows them. */
const FORMATS: readonly PartFormat[] = [
	PROSE,
	{
		id: 'bullets',
		...textsOf('one per point, without list markers'),
		description: 'A bulleted list.',
		outputRatio: 0.08,
		options: [],
		propertyKinds: listKinds,
		read: answerItems,
		render: (value, shape) => listOf(asItems(value), shape, () => '-'),
	},
	{
		id: 'numbered',
		...textsOf('one per step, in order, without numbers'),
		description: 'A numbered list, for steps in order.',
		outputRatio: 0.08,
		options: [],
		propertyKinds: listKinds,
		read: answerItems,
		render: (value, shape) =>
			listOf(asItems(value), shape, (index) => `${String(index + 1)}.`),
	},
	recordFormat({
		id: 'tasks',
		fields: [
			['text', 'what is to be done, starting with a verb'],
			['owner', 'who does it, as named in the transcript, or ""'],
			[
				'due',
				'the date it is due as YYYY-MM-DD, or "" when none was said',
			],
		],
		description:
			'A checklist of action items with owner and due date; style="dataview" writes them as Dataview fields, style="tasks" as the Tasks plugin reads them.',
		outputRatio: 0.06,
		options: [choiceSetting('style', Object.values(TaskStyle))],
		propertyKinds: listKinds,
		write: renderTasks,
	}),
	recordFormat({
		id: 'decisions',
		fields: [
			['decision', 'what was decided'],
			['reason', 'why, when the transcript says, or ""'],
		],
		description: 'Decisions, each with its reason.',
		outputRatio: 0.05,
		options: [],
		propertyKinds: listKinds,
		splitsAtColon: true,
		write: renderDecisions,
	}),
	recordFormat({
		id: TERMS_FORMAT,
		fields: [
			['term', 'a name, term or acronym used in the recording'],
			['definition', 'what it means there, in one sentence'],
		],
		description:
			'A glossary of the terms used, each with its meaning; layout="table" writes it as a table.',
		outputRatio: 0.05,
		options: [choiceSetting('layout', TERM_LAYOUTS)],
		propertyKinds: ({ layout }) =>
			layout === 'table' ? textOnly() : listKinds(),
		splitsAtColon: true,
		write: renderTerms,
	}),
	recordFormat({
		id: 'outline',
		fields: [
			['title', 'a topic, in a few words'],
			[
				'points',
				'an array of strings, the points made about it',
				TEXT_LIST,
			],
		],
		description: 'The topics discussed, each with its points.',
		outputRatio: 0.1,
		options: [],
		propertyKinds: textOnly,
		write: renderOutline,
	}),
	recordFormat({
		id: 'quotes',
		fields: [
			['quote', 'the words exactly as said'],
			['speaker', 'who said them, or ""'],
			['time', 'when, as the [m:ss] timestamp of the line, or ""'],
		],
		description:
			'Quotes as said, each with who said it and a link to the moment.',
		outputRatio: 0.05,
		options: [],
		propertyKinds: textOnly,
		write: renderQuotes,
	}),
	{
		id: 'table',
		...recordsOf((shape) =>
			tableColumns(shape).map((column) => [column, 'a short text']),
		),
		description: 'A table with the columns columns="A, B, C" names.',
		outputRatio: 0.08,
		options: [textSetting('columns')],
		propertyKinds: textOnly,
		// A setting given as an expression is present with no value: it is
		// left to the run, which knows what it holds.
		check: (options) =>
			!('columns' in options) ||
			(options['columns'] !== undefined &&
				tableColumns({ options }).length === 0)
				? ['needs its columns, e.g. columns="Owner, Task, Due".']
				: [],
		read: (answer, shape) =>
			answerRecords(answer, tableColumns(shape), { needsMain: false }),
		render: (value, shape) => renderTable(asRecords(value), shape),
	},
	{
		id: CALLOUT_FORMAT,
		...PARAGRAPHS,
		description:
			'Paragraphs in a callout; type="tip" picks its kind, title="..." its title, folded=true folds it.',
		outputRatio: 0.15,
		options: [
			textSetting('type'),
			textSetting('title'),
			booleanSetting('folded'),
		],
		propertyKinds: textOnly,
		read: answerText,
		render: (value, shape) => renderCallout(asText(value), shape),
	},
];

/**
 * Whether the model answers a part with one text rather than with a list,
 * which the format writes itself.
 * @param format - The part's format
 * @param shape - The part's settings
 */
export function answersWithText(format: PartFormat, shape: PartShape): boolean {
	return format.schema(shape) === TEXT;
}

/**
 * The format a template names, or undefined for a name no format has.
 * @param id - The name from `format="..."`
 */
export function partFormat(id: string): PartFormat | undefined {
	return FORMATS.find((format) => format.id === id);
}

/**
 * The format a part is written in: the one it names, or prose for a name no
 * format has, which the check of the template has already reported.
 * @param id - The name from `format="..."`
 */
export function formatOf(id: string): PartFormat {
	return partFormat(id) ?? PROSE;
}

/** Every format, in the order the list of formats shows them. */
export function partFormats(): readonly PartFormat[] {
	return FORMATS;
}

/**
 * The terms a glossary part's answer names, as the note writes them: read
 * with the part's settings, cut at its `max` as the note is, and each on
 * one line.
 * @param format - The part's format
 * @param answer - What the model answered for the part
 * @param shape - The part's settings
 * @returns The terms; none for a part in another format
 */
export function answerTerms(
	format: string,
	answer: unknown,
	shape: PartShape,
): string[] {
	if (format !== TERMS_FORMAT || answer === undefined || answer === null) {
		return [];
	}
	const records = asRecords(formatOf(format).read(answer, shape));
	return limited(records, shape)
		.map((record) => normalizeWhitespace(record.term ?? ''))
		.filter(Boolean);
}
