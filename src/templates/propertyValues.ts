/**
 * What a part's result becomes in a property of the note, for the type its
 * `as` setting names.
 *
 * Obsidian tells the type of a property from the value in the note unless the
 * user set one, so writing a number, a list or a date as itself is all a type
 * takes. Registering one with the app is left alone on purpose: a plugin's
 * type beats the user's own and locks it, in every note of the vault.
 * @module templates/propertyValues
 */

import { answerItems, unmarked } from './partReaders';

/** A value of a property, as the note's frontmatter holds it. */
export type PropertyValue = string | number | boolean | readonly string[];

/** One type a part can write a property as. */
interface PropertyKind {
	/** What the model is told, so its answer can be read as the type. */
	readonly request: string;
	/** Reads the result; undefined for one that is not of the type. */
	readonly read: (text: string) => PropertyValue | undefined;
}

/** A whole or decimal number and nothing beside it. */
const NUMBER = /^[+-]?\d+(\.\d+)?$/;

/** A date with an optional time, whose seconds and zone are let go. */
const DATE_TIME =
	/^(\d{4}-\d{2}-\d{2})(?:[T ](\d{2}:\d{2})(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2})?)?$/;

/** A comma between items, not one inside the brackets of a link. */
const ITEM_COMMA = /,(?![^[\]]*\])/;

/** The words a checkbox is read from. */
const CHECKBOX: ReadonlyMap<string, boolean> = new Map([
	['true', true],
	['yes', true],
	['false', false],
	['no', false],
]);

/**
 * The date and the time of a text that is a real moment.
 * @param text - The result
 */
function dateAndTime(
	text: string,
): { readonly date: string; readonly time: string | undefined } | undefined {
	const [, date, time] = DATE_TIME.exec(text) ?? [];
	if (date === undefined) {
		return undefined;
	}

	// Read back rather than only parsed: 30 February parses as 2 March.
	const written = `${date}T${time ?? '00:00'}`;
	const moment = new Date(`${written}Z`);
	return !Number.isNaN(moment.getTime()) &&
		moment.toISOString().startsWith(written)
		? { date, time }
		: undefined;
}

/**
 * The items of a list: a line each, or what commas divide when the text is a
 * single line that is no list item itself.
 * @param text - The result
 */
function items(text: string): readonly string[] | undefined {
	const bare = unmarked(text);
	const isList = text.includes('\n') || bare !== text;
	const parts = isList ? bare.split('\n') : text.split(ITEM_COMMA);

	const found = parts.map((part) => part.trim()).filter(Boolean);
	return found.length > 0 ? found : undefined;
}

/** The types by the word a template names them with. */
const PROPERTY_KINDS = {
	text: { request: '', read: (text) => text },
	number: {
		request:
			'Answer with the number alone, in digits, with a dot for decimals and no separator between thousands.',
		read: (text) => (NUMBER.test(text) ? Number(text) : undefined),
	},
	checkbox: {
		request: 'Answer with true or false alone, in English.',
		read: (text) => CHECKBOX.get(text.toLowerCase()),
	},
	list: {
		// The marker tells the only item of a list from items divided by commas
		request: 'Put each item on a line of its own, starting with "- ".',
		read: items,
	},
	date: {
		request: 'Answer with the date alone, as YYYY-MM-DD.',
		read: (text) => dateAndTime(text)?.date,
	},
	datetime: {
		request: 'Answer with the date and time alone, as YYYY-MM-DDTHH:mm.',
		read: (text) => {
			const moment = dateAndTime(text);
			return moment?.time === undefined
				? undefined
				: `${moment.date}T${moment.time}`;
		},
	},
} as const satisfies Record<string, PropertyKind>;

/** A type a part can write its property as. */
export type PropertyKindId = keyof typeof PROPERTY_KINDS;

/** Every type, in the order the guide lists them. */
export const PROPERTY_KIND_IDS = Object.keys(
	PROPERTY_KINDS,
) as readonly PropertyKindId[];

/**
 * A result as a property of a type holds it. A result that is not of the type
 * stays the text it was, so nothing a model answered is lost.
 * @param text - The part's result, trimmed
 * @param kind - The type; text when the part names none
 */
export function propertyValue(
	text: string,
	kind: PropertyKindId = 'text',
): PropertyValue {
	return PROPERTY_KINDS[kind].read(text) ?? text;
}

/**
 * Whether a property is written as something other than plain text, so the
 * result it is read from has to stand bare, without a callout around it.
 * @param kind - The type; undefined for a part that names none
 */
export function isTyped(kind: unknown): boolean {
	return kind !== undefined && kind !== 'text';
}

/**
 * A model's answer as the text a type is read from. A list answered as an
 * array gets the markers it was asked for, so that its only item is not taken
 * for items divided by commas.
 * @param answer - What the model answered for a part that asks for text
 * @param kind - The type; undefined for a part that names none
 */
export function propertyAnswer(
	answer: unknown,
	kind: PropertyKindId | undefined,
): unknown {
	return kind === 'list' && Array.isArray(answer)
		? answerItems(answer)
				.map((item) => `- ${item}`)
				.join('\n')
		: answer;
}

/**
 * What the model is told about a part whose result has to be of a type.
 * @param kind - The type; undefined for a part that names none
 * @returns The sentence, '' when there is nothing to tell
 */
export function propertyRequest(kind: PropertyKindId | undefined): string {
	return kind === undefined ? '' : PROPERTY_KINDS[kind].request;
}
