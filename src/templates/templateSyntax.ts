/**
 * The text-level side of the template notation: what is accepted besides
 * Handlebars itself, and where in the text a problem is.
 *
 * Templates are Handlebars, as they are in obsidian-citation-extended. A user
 * coming from Obsidian's core Templates plugin writes `{{date:YYYY-MM-DD}}`,
 * which Handlebars cannot parse as a call with a format, so that one form is
 * rewritten into the Handlebars call it means before anything else reads the
 * text. The rewrite keeps every line where it was, so a problem found in the
 * rewritten text is reported on the line the user typed it on.
 * @module templates/templateSyntax
 */

/** Where in a template something is: a 1-based line and column. */
export interface TemplateLocation {
	readonly line: number;
	readonly column: number;
}

/**
 * `{{date:FORMAT}}` or `{{time:FORMAT}}`, the core Templates notation. The
 * format runs to the closing braces and cannot hold a brace or a line break,
 * exactly as in the core plugin.
 */
const CORE_DATE_CALL = /\{\{\s*(date|time)\s*:\s*([^{}\n]*?)\s*\}\}/g;

/**
 * Rewrites the core Templates date and time calls into Handlebars calls, so
 * `{{date:dddd}}` reads as `{{date format="dddd"}}`. Everything else is left
 * byte for byte.
 * @param source - The template as the user wrote it
 * @returns The template Handlebars parses
 */
export function normalizeCoreSyntax(source: string): string {
	return source.replace(
		CORE_DATE_CALL,
		(_match, name: string, format: string) =>
			`{{${name} format="${format.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"}}`,
	);
}

/** What Handlebars attaches to the errors it throws while parsing. */
interface HandlebarsErrorFields {
	readonly lineNumber?: unknown;
	readonly column?: unknown;
}

/** Where Handlebars' lexer stood, as jison records it: 1-based line, 0-based column. */
export interface LexerLocation {
	readonly first_line?: unknown;
	readonly first_column?: unknown;
}

/**
 * Where the lexer of a Handlebars environment stopped. Read right after a
 * parse fails, it names the token the grammar could not take.
 * @param handlebars - The Handlebars environment that parsed
 */
export function lexerLocationOf(handlebars: object): LexerLocation | undefined {
	const parser = (
		handlebars as { Parser?: { lexer?: { yylloc?: LexerLocation } } }
	).Parser;
	return parser?.lexer?.yylloc;
}

/**
 * Where a Handlebars parse error points.
 *
 * Handlebars reports a location in one of two ways. A mismatched block carries
 * `lineNumber` and a 0-based `column` on the error. A grammar error carries
 * neither: its message names the line and draws a caret, but under an excerpt
 * of the last 20 characters of the input with the line breaks removed, so the
 * column is read from where the lexer stopped instead.
 * @param error - What Handlebars threw
 * @param lexer - Where the lexer stood when the parse failed
 * @returns The location, or undefined when the error names none
 */
export function parseErrorLocation(
	error: unknown,
	lexer?: LexerLocation,
): TemplateLocation | undefined {
	const fields = (error ?? {}) as HandlebarsErrorFields;
	if (typeof fields.lineNumber === 'number') {
		const column = typeof fields.column === 'number' ? fields.column : 0;
		return { line: fields.lineNumber, column: column + 1 };
	}
	const line = /Parse error on line (\d+):/.exec(
		error instanceof Error ? error.message : String(error),
	);
	if (!line?.[1]) {
		return undefined;
	}
	return lexerPlace(lexer) ?? { line: Number(line[1]), column: 1 };
}

/**
 * The 1-based place of the token the lexer stopped on.
 * @param lexer - Where the lexer stood, if known
 */
function lexerPlace(lexer?: LexerLocation): TemplateLocation | undefined {
	if (
		typeof lexer?.first_line !== 'number' ||
		typeof lexer.first_column !== 'number'
	) {
		return undefined;
	}
	return { line: lexer.first_line, column: lexer.first_column + 1 };
}

/**
 * The first line of a Handlebars error, without the location Handlebars
 * prefixes or appends, so a message and its location are shown separately.
 * @param error - What Handlebars threw
 */
export function parseErrorMessage(error: unknown): string {
	const message = error instanceof Error ? error.message : String(error);
	const expecting = /\n(Expecting [^\n]*)/.exec(message);
	if (expecting?.[1]) {
		return expecting[1];
	}
	const first = message.split('\n')[0] ?? message;
	return first.replace(/ - \d+:\d+$/, '');
}

/**
 * The offset in a text of a 1-based line and 0-based column, as Handlebars
 * numbers the locations of its nodes.
 * @param source - The text the location points into
 * @param line - 1-based line
 * @param column - 0-based column
 */
export function offsetOf(source: string, line: number, column: number): number {
	let offset = 0;
	for (let current = 1; current < line; current += 1) {
		const next = source.indexOf('\n', offset);
		if (next < 0) {
			return source.length;
		}
		offset = next + 1;
	}
	return offset + column;
}
