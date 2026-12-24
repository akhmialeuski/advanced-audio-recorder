/**
 * Finding the JSON in a model's answer.
 *
 * A model asked for JSON alone still wraps it: in a code fence, after a
 * sentence such as "Here are the chapters:", or both. Every reader of a JSON
 * answer needs the same tolerance, so it lives here once.
 * @module transcription/llm/jsonAnswer
 */

import { isRecord } from '../../utils/objects';

/** The brackets a JSON value of one kind opens and closes with. */
const BRACKETS = {
	array: ['[', ']'],
	object: ['{', '}'],
} as const;

/** Which kind of JSON value an answer should hold. */
export type JsonAnswerKind = keyof typeof BRACKETS;

/**
 * The code fences of an answer, whatever their label. The
 * opening marks of one end their line and so do its closing ones: a JSON
 * string holds no raw line break, so a fence quoted inside a value never looks
 * like that.
 */
const FENCES = /```[\w+-]*[ \t]*\r?\n[\s\S]*?```[ \t]*$/gm;

/**
 * A text cut from its first opening bracket of a kind to its last closing one.
 * @param text - The text
 * @param kind - Whether an array or an object is expected
 * @returns The cut text, or null when the brackets are not there
 */
function bracketed(text: string, kind: JsonAnswerKind): string | null {
	const [open, close] = BRACKETS[kind];
	const start = text.indexOf(open);
	const end = text.lastIndexOf(close);
	if (start === -1 || end <= start) {
		return null;
	}
	return text.slice(start, end + 1);
}

/**
 * The JSON value of the kind asked for in a model's answer, parsed.
 * @param output - The model's answer
 * @param kind - Whether an array or an object is expected
 * @returns The value, or undefined when none of that kind could be read
 */
export function parseJsonAnswer(
	output: string,
	kind: 'object',
): Record<string, unknown> | undefined;
export function parseJsonAnswer(
	output: string,
	kind: 'array',
): unknown[] | undefined;
export function parseJsonAnswer(
	output: string,
	kind: JsonAnswerKind,
): Record<string, unknown> | unknown[] | undefined {
	// The fences are for an answer whose text around the JSON has brackets
	// too. Another block, such as a command, may stand before the JSON.
	const fenced = [...output.matchAll(FENCES)].map(([fence]) => fence);

	for (const candidate of [output, ...fenced]) {
		const parsed = parsedJson(bracketed(candidate, kind));
		if (kind === 'array' ? Array.isArray(parsed) : isRecord(parsed)) {
			return parsed as Record<string, unknown> | unknown[];
		}
	}

	return undefined;
}

/**
 * Parsed JSON text, or undefined for none or for text that does not parse.
 * @param text - The candidate text
 */
function parsedJson(text: string | null): unknown {
	if (text === null) {
		return undefined;
	}
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
}
