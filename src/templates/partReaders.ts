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

/** One item of a list of records, by field name. */
export type PartRecord = Readonly<Record<string, string>>;

/**
 * Text a model wrote, trimmed and with its links neutralized.
 * @param text - The text
 */
function clean(text: string): string {
	return neutralizeWikilinks(text.trim());
}

/**
 * The text of an answer that should be text: a string as it is, a list joined
 * into paragraphs, anything else nothing.
 * @param answer - What the model answered for the part
 */
export function answerText(answer: unknown): string {
	if (typeof answer === 'string') {
		return clean(answer);
	}
	if (Array.isArray(answer)) {
		return answer
			.filter((item): item is string => typeof item === 'string')
			.map(clean)
			.filter((item) => item !== '')
			.join('\n\n');
	}
	return '';
}

/**
 * A leading list marker or checkbox a model put on a line of a list. A marker
 * counts only with whitespace after it, so the start of "2.5 hours" or of
 * "-3 degrees" is part of the item, not a marker.
 */
const LIST_MARKER = /^\s*(?:(?:[-*+•]|\d+[.)])\s+)?(?:\[[ xX]\]\s*)?/;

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
 * Every line loses a list marker or checkbox a model left on it, because the
 * format writes its own and a field such as `- [ ] Send the deck` would
 * otherwise come out with two.
 * @param value - The field's value
 */
function fieldText(value: unknown): string {
	const lines = Array.isArray(value)
		? value.map(scalarText)
		: [scalarText(value)];
	return lines
		.map((line) => line.replace(LIST_MARKER, ''))
		.filter(Boolean)
		.join('\n');
}

/**
 * The text of one list item. An object reads as its first text field, which
 * is what a model that wrapped each item in `{ "text": ... }` meant.
 * @param item - One element of the answer
 */
function itemText(item: unknown): string {
	if (typeof item === 'object' && item !== null && !Array.isArray(item)) {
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
		.map((item) => clean(itemText(item).replace(LIST_MARKER, '')))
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
	const text = clean(scalarText(item).replace(LIST_MARKER, ''));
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
 * @param splitsAtColon - Whether a colon divides the first two fields of an
 *   item sent as plain text
 * @returns The record, or undefined when it has no main field
 */
function recordOf(
	item: unknown,
	fields: readonly string[],
	splitsAtColon: boolean,
): PartRecord | undefined {
	const [main] = fields;
	if (main === undefined) {
		return undefined;
	}
	if (typeof item !== 'object' || item === null || Array.isArray(item)) {
		return textRecord(item, fields, splitsAtColon);
	}
	return objectRecord(item, fields, main);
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
 * or spelling; a record without its main field is dropped.
 * @param answer - What the model answered for the part
 * @param fields - The fields of a record, the main one first
 * @param splitsAtColon - Whether a colon divides the first two fields of an
 *   item sent as plain text, as in a glossary line `term: meaning`
 */
export function answerRecords(
	answer: unknown,
	fields: readonly string[],
	splitsAtColon = false,
): PartRecord[] {
	return elements(answer)
		.map((item) => recordOf(item, fields, splitsAtColon))
		.filter((record): record is PartRecord => record !== undefined);
}
