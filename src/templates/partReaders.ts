/**
 * Reading a model's answer for a part into the value its format writes.
 *
 * Reading is tolerant of what models predictably do instead of what was asked,
 * because repairing an answer is cheaper than asking again: a list sent as one
 * string of lines, items wrapped in objects, list markers left on. An item
 * that cannot be repaired is dropped on its own rather than taking the whole
 * list with it. Every text read here has its wiki links neutralized, so what a
 * model wrote never links a note.
 * @module templates/partReaders
 */

import { neutralizeWikilinks } from './markdownSafety';
import { isRecord } from '../utils/objects';

/** One item of a list of records, by field name. */
export type PartRecord = Readonly<Record<string, string>>;

/** How the items of a list of records are read. */
export interface RecordReading {
	/**
	 * Whether an item sent as plain text is divided at its first colon into
	 * the first two fields, as in a glossary line `term: meaning`.
	 */
	readonly splitsAtColon?: boolean;
	/**
	 * Whether a record is kept only with its main field, the first, which a
	 * field of another name may stand in for. A table has no main field: a
	 * row is kept when any of its columns has text, and a field that is not a
	 * column is not written into one. True when absent.
	 */
	readonly needsMain?: boolean;
}

/**
 * Text a model wrote, trimmed and with its links neutralized.
 * @param text - The text
 */
function clean(text: string): string {
	return neutralizeWikilinks(text.trim());
}

/**
 * The text of an answer that should be text: a string as it is, a number or a
 * true or false as it is written, a list of texts joined into paragraphs,
 * anything else nothing.
 * @param answer - What the model answered for the part
 */
export function answerText(answer: unknown): string {
	if (Array.isArray(answer)) {
		return answer
			.filter((item): item is string => typeof item === 'string')
			.map(clean)
			.filter((item) => item !== '')
			.join('\n\n');
	}

	return typeof answer === 'boolean'
		? String(answer)
		: clean(scalarText(answer));
}

/**
 * The leading list marker or checkbox a model put on each line of a text. A
 * marker counts only with a space after it, so the start of "2.5 hours" or of
 * "-3 degrees" is part of the item, not a marker. Every line is matched, not
 * only the first, and spaces are matched rather than any whitespace, so a
 * match never runs into the next line.
 */
const LIST_MARKERS =
	/^[ \t]*(?:(?:[-*+•]|\d+[.)])[ \t]+)?(?:\[[ xX]\][ \t]*)?/gm;

/**
 * Text with the list marker or checkbox taken off each of its lines. Every
 * place that takes markers off goes through here, so a text of several lines
 * never keeps the markers of its later lines.
 * @param text - Text a model wrote
 */
export function unmarked(text: string): string {
	return text.replace(LIST_MARKERS, '');
}

/**
 * The elements of an answer that should be a list: a list as it is, a string
 * split into its lines, anything else one element.
 * @param answer - What the model answered for the part
 */
function elements(answer: unknown): readonly unknown[] {
	if (Array.isArray(answer)) {
		return answer;
	}
	return typeof answer === 'string' ? answer.split('\n') : [answer];
}

/**
 * Text from one value: a string as it is, a number as its digits, anything
 * else nothing.
 * @param value - One value of the answer
 */
function scalarText(value: unknown): string {
	if (typeof value === 'string') {
		return value;
	}
	return typeof value === 'number' && Number.isFinite(value)
		? String(value)
		: '';
}

/**
 * Text from one field of a record: a list of texts reads as one per line.
 * Every line, of a list or of one string of lines, loses a list marker or checkbox a model left on it, because the
 * format writes its own and a field such as `- [ ] Send the deck` would
 * otherwise come out with two.
 * @param value - The field's value
 */
function fieldText(value: unknown): string {
	const texts = Array.isArray(value)
		? value.map(scalarText)
		: [scalarText(value)];
	return unmarked(texts.join('\n'))
		.split('\n')
		.filter((line) => line.trim() !== '')
		.join('\n');
}

/**
 * The text of one list item. An object reads as its first text field, which
 * is what a model that wrapped each item in `{ "text": ... }` meant.
 * @param item - One element of the answer
 */
function itemText(item: unknown): string {
	if (isRecord(item)) {
		return (
			Object.values(item).find(
				(value): value is string => typeof value === 'string',
			) ?? ''
		);
	}
	return scalarText(item);
}

/**
 * The items of an answer that should be a list of strings, with list markers
 * a model left on taken off.
 * @param answer - What the model answered for the part
 */
export function answerItems(answer: unknown): string[] {
	return elements(answer)
		.map((item) => clean(unmarked(itemText(item))))
		.filter((item) => item !== '');
}

/**
 * A field name as compared: case and anything but letters and digits ignored,
 * so `Due date`, `due_date` and `dueDate` are one field.
 * @param name - The name
 */
function fieldKey(name: string): string {
	return name.toLowerCase().replace(/[^\p{L}\p{N}]/gu, '');
}

/**
 * One record read from an item a model sent as plain text. Where the format
 * splits at a colon, `OKR: Objectives and key results` is the main field
 * before the first colon followed by a space and the second field after it;
 * otherwise the whole text is the main field.
 * @param item - The item
 * @param fields - The fields of a record, the main one first
 * @param splitsAtColon - Whether a colon divides the first two fields
 * @returns The record, or undefined when it has no text
 */
function textRecord(
	item: unknown,
	[main = '', second]: readonly string[],
	splitsAtColon: boolean,
): PartRecord | undefined {
	// Only a string is a record sent as text: a number in place of a task or
	// a quote is an item that cannot be repaired, and is dropped on its own.
	const text = typeof item === 'string' ? clean(unmarked(item)) : '';
	// A colon divides only with a space or the end after it, so a time such
	// as 10:30 in a decision stays whole.
	const colon = text.search(/:(?:\s|$)/);
	if (splitsAtColon && second !== undefined && colon > 0) {
		return {
			[main]: text.slice(0, colon).trim(),
			[second]: text.slice(colon + 1).trim(),
		};
	}
	return text === '' ? undefined : { [main]: text };
}

/**
 * One record of a list, with the fields asked for.
 * @param item - One element of the answer
 * @param fields - The fields of a record, the main one first
 * @param reading - How the item is read
 * @returns The record, or undefined when it has no main field
 */
function recordOf(
	item: unknown,
	fields: readonly string[],
	reading: RecordReading,
): PartRecord | undefined {
	const [main] = fields;
	if (main === undefined) {
		return undefined;
	}
	if (!isRecord(item)) {
		return textRecord(item, fields, reading.splitsAtColon ?? false);
	}
	return reading.needsMain === false
		? anyFieldRecord(item, fields)
		: objectRecord(item, fields, main);
}

/**
 * The fields asked for that an object has text in, matched by name.
 * @param item - The object
 * @param fields - The fields of a record
 */
function namedFields(item: object, fields: readonly string[]): FieldMatch {
	const byKey = new Map(
		Object.entries(item).map(([key, value]) => [fieldKey(key), value]),
	);
	const record = Object.fromEntries(
		fields
			.map((field) => [
				field,
				clean(fieldText(byKey.get(fieldKey(field)))),
			])
			.filter(([, value]) => value !== ''),
	) as Record<string, string>;
	return { byKey, record };
}

/** The fields of an object matched to the fields asked for. */
interface FieldMatch {
	/** Every field of the object, by its name as compared. */
	readonly byKey: ReadonlyMap<string, unknown>;
	/** The fields asked for that have text. */
	readonly record: Record<string, string>;
}

/**
 * One record read from an object that needs no main field, such as a table
 * row: kept when any field asked for has text.
 * @param item - The object
 * @param fields - The fields of a record
 * @returns The record, or undefined when no field has text
 */
function anyFieldRecord(
	item: object,
	fields: readonly string[],
): PartRecord | undefined {
	const { record } = namedFields(item, fields);
	return Object.keys(record).length > 0 ? record : undefined;
}

/**
 * One record read from an object, its fields matched by name.
 * @param item - The object
 * @param fields - The fields of a record, the main one first
 * @param main - The main field
 * @returns The record, or undefined when it has no main field
 */
function objectRecord(
	item: object,
	fields: readonly string[],
	main: string,
): PartRecord | undefined {
	const { byKey, record } = namedFields(item, fields);
	// A model that named the main field otherwise, `task` for `text`, meant
	// its first text field that is none of the others.
	const known = new Set(fields.map(fieldKey));
	record[main] ??= clean(
		fieldText(
			[...byKey].find(
				([key, value]) => !known.has(key) && typeof value === 'string',
			)?.[1],
		),
	);
	return record[main] === '' ? undefined : record;
}

/**
 * The records of an answer that should be a list of objects. An item given as
 * plain text is a record with only its main field, or, where the format splits
 * at a colon, with its first two; a field is matched by name whatever its case
 * or spelling; a record without its main field is dropped, unless the reading
 * needs none, as a table row does.
 * @param answer - What the model answered for the part
 * @param fields - The fields of a record, the main one first
 * @param reading - How the items are read: split at a colon, and whether a
 *   record needs its main field
 */
export function answerRecords(
	answer: unknown,
	fields: readonly string[],
	reading: RecordReading = {},
): PartRecord[] {
	return elements(answer)
		.map((item) => recordOf(item, fields, reading))
		.filter((record): record is PartRecord => record !== undefined);
}
