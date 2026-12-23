/**
 * Questions about JSON text.
 * @module utils/json
 */

/**
 * Whether a text is whole JSON, which a file cut off by a failed write is not.
 * @param text - What was read
 * @returns True when the text parses
 */
export function isJson(text: string): boolean {
	try {
		JSON.parse(text);
		return true;
	} catch {
		return false;
	}
}
