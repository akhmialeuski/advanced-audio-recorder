/**
 * SHA-256, by which content is recognized whatever it is called.
 * @module utils/sha256
 */

/**
 * SHA-256 of some bytes.
 * @param data - The bytes
 * @returns The hash in lowercase hexadecimal
 */
export async function sha256(data: BufferSource): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', data);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, '0'),
	).join('');
}

/**
 * SHA-256 of a value as JSON text. The text is made before this returns, so a
 * change of the value while the hash is computed does not count.
 * @param content - The value
 * @returns The hash in lowercase hexadecimal
 */
export function sha256OfJson(content: unknown): Promise<string> {
	return sha256(new TextEncoder().encode(JSON.stringify(content)));
}
