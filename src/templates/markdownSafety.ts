/**
 * Making text a model wrote safe to put into a note.
 *
 * What a model writes lands in the user's vault, where some characters mean
 * something. A `[[name]]` it wrote would link to a note nobody made and leave
 * a dangling link in the graph, a `|` would split a table cell, and a line
 * break would end a table row or a callout early. Each place a value is
 * written asks for the treatment it needs from here.
 * @module templates/markdownSafety
 */

/**
 * Neutralizes Obsidian wikilink and embed syntax in text written into a note,
 * a transcript line or what a model wrote. Left raw, a `[[...]]` or `![[...]]`
 * would render as an unintended link or embed and leave a dangling link in
 * the graph; escaping the brackets keeps the literal text without linking.
 * @param text - Text to write into a note
 */
export function neutralizeWikilinks(text: string): string {
	return text.replace(/\[\[/g, '\\[\\[').replace(/\]\]/g, '\\]\\]');
}

/**
 * Reverses {@link neutralizeWikilinks}: turns text read back from a rendered
 * note line into the text it was rendered from, so a segment rebuilt from the
 * note never carries the escaping twice.
 * @param text - Text as it appears in the note
 */
export function restoreWikilinks(text: string): string {
	return text.replace(/\\\[\\\[/g, '[[').replace(/\\\]\\\]/g, ']]');
}

/**
 * Collapses runs of whitespace, line breaks included, to single spaces and
 * trims the ends, so the text fits on one line.
 * @param text - Raw text
 */
export function normalizeWhitespace(text: string): string {
	return text.replace(/\s+/g, ' ').trim();
}

/**
 * Text for one table cell: on one line, with a pipe escaped so it does not
 * end the cell. Backslashes right before a pipe are doubled, or they would
 * escape the pipe's own escape. The others stay, since they may be escapes
 * already, as {@link neutralizeWikilinks} writes them.
 * @param text - Text to write into the cell
 */
export function tableCell(text: string): string {
	return normalizeWhitespace(text).replace(/(\\*)\|/g, '$1$1\\|');
}

/** The blockquote markers a line opens with, nested ones included. */
const QUOTE_MARKER = /^(?:[ \t]*>[ \t]?)*/;

/**
 * Text prefixed for the body of a callout or a quote, every line kept inside;
 * a blank line takes the marker alone. Text written into a quote that is
 * already there takes that quote's marker, from {@link quoteMarker}, so it
 * stays inside it; an empty marker leaves the text as it is.
 * @param text - The body, possibly of several lines
 * @param marker - The marker every line opens with
 */
export function quoted(text: string, marker = '> '): string {
	return text
		.split('\n')
		.map((line) =>
			line.trim() === '' ? marker.trimEnd() : `${marker}${line}`,
		)
		.join('\n');
}

/**
 * The blockquote markers a line opens with, as {@link quoted} writes them,
 * e.g. `> ` for a line of a callout; empty for a line outside a quote. Every
 * reader of a line that a quote may hold reads past this, and every writer
 * of lines beside it writes them with it, so a callout is never broken.
 * @param line - One line of a note
 */
export function quoteMarker(line: string): string {
	return QUOTE_MARKER.exec(line)?.[0] ?? '';
}

/**
 * Characters that take two columns in a monospaced font: Hangul Jamo, the CJK
 * blocks with their punctuation, kana and Hangul syllables, CJK compatibility
 * ideographs and forms, fullwidth forms, and the supplementary ideographs.
 */
const WIDE =
	/[\u1100-\u115F\u2E80-\u303E\u3041-\u33FF\u3400-\u4DBF\u4E00-\u9FFF\uA000-\uA4CF\uAC00-\uD7A3\uF900-\uFAFF\uFE30-\uFE4F\uFF00-\uFF60\uFFE0-\uFFE6\u{20000}-\u{3FFFD}]/u;

/**
 * An emoji shown as a picture: one that is by default, or one a variation
 * selector asks to be.
 */
const EMOJI = /\p{Emoji_Presentation}|\uFE0F/u;

/** Marks that take no column of their own: combining marks and joiners. */
const ZERO_WIDTH = /^(?:\p{M}|[\u200B-\u200F]|[\uFE00-\uFE0F])+$/u;

/**
 * The columns text takes in a monospaced font, as the editor shows it in
 * Source mode: a wide character or an emoji takes two, a combining mark none,
 * and a character a mark or joiner builds on counts once.
 * @param text - Text on one line
 */
export function displayWidth(text: string): number {
	let width = 0;
	for (const { segment } of new Intl.Segmenter().segment(text)) {
		width += segmentWidth(segment);
	}
	return width;
}

/**
 * The columns one grapheme takes.
 * @param grapheme - One user-perceived character
 */
function segmentWidth(grapheme: string): number {
	if (ZERO_WIDTH.test(grapheme)) {
		return 0;
	}
	return WIDE.test(grapheme) || EMOJI.test(grapheme) ? 2 : 1;
}
