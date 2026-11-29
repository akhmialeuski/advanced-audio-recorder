/**
 * Finding the JSON in a model's answer.
 *
 * A model asked for JSON alone still wraps it: in a code fence, after a
 * sentence such as "Here are the chapters:", or both. Every reader of a JSON
 * answer needs the same tolerance, so it lives here once.
 * @module transcription/llm/jsonAnswer
 */

/** The brackets a JSON value of one kind opens and closes with. */
const BRACKETS = {
	array: ['[', ']'],
	object: ['{', '}'],
} as const;

/** Which kind of JSON value an answer should hold. */
export type JsonAnswerKind = keyof typeof BRACKETS;

/** A code fence a model wrapped its answer in, and what it holds. */
const FENCE = /```(?:json)?\s*([\s\S]*?)```/;

/**
 * The JSON text in a model's answer: the inside of a code fence when there is
 * one, cut from the first opening bracket of the kind asked for to the last
 * closing one, which also drops prose before and after it.
 * @param output - The model's answer
 * @param kind - Whether an array or an object is expected
 * @returns Candidate JSON text, or null when the brackets are not there
 */
export function extractJsonText(
	output: string,
	kind: JsonAnswerKind,
): string | null {
	return bracketed(FENCE.exec(output)?.[1] ?? output, kind);
}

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
	// The first fence may sit inside a string value - a summary holding a code
	// block - and cut the JSON short, so the whole answer is tried after it.
	const fenced = FENCE.exec(output)?.[1];
	const candidates = fenced === undefined ? [output] : [fenced, output];
	for (const candidate of candidates) {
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

/**
 * Whether a parsed value is a JSON object.
 * @param value - The value
 */
function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
