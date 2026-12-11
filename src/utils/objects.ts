/**
 * Small object-shape helpers shared across layers.
 * @module utils/objects
 */

/**
 * Narrows an unknown value to a plain (non-array) object record, so its
 * properties can be read without unchecked casts. Arrays are excluded: a
 * JSON array where an object was expected is malformed input, and a caller
 * that wants a list asks `Array.isArray` itself. The one narrowing for every
 * layer, so stored settings, HTTP errors and engine answers all read an
 * object the same way.
 * @param value - Value to test
 */
export function isRecord(value: unknown): value is Record<string, unknown> {
	return typeof value === 'object' && value !== null && !Array.isArray(value);
}
