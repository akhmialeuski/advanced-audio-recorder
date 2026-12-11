/**
 * Tests for isRecord, the one object narrowing every layer reads untrusted
 * data through: stored settings, HTTP error bodies, engine and model
 * answers. It once existed three times, and the copy the settings and the
 * HTTP client used let arrays through while the engine mappers' copy did
 * not.
 */

import { isRecord } from 'src/utils/objects';

describe('isRecord', () => {
	it.each([
		{ name: 'a plain object', value: { a: 1 } },
		{ name: 'an empty object', value: {} },
		{ name: 'an object with a null prototype', value: Object.create(null) },
	])('accepts $name', ({ value }) => {
		expect(isRecord(value)).toBe(true);
	});

	it.each([
		{ name: 'null', value: null },
		{ name: 'undefined', value: undefined },
		{ name: 'a string', value: 'hello' },
		{ name: 'a number', value: 1 },
		{ name: 'a boolean', value: true },
	])('rejects $name', ({ value }) => {
		expect(isRecord(value)).toBe(false);
	});

	// Arrays are objects to `typeof`, and every mapper indexes `[0]` only
	// after its own Array.isArray check. Letting an array through would make
	// `body.results.channels[0]` reachable on a body that is a list, and a
	// data.json whose settings are a list read as settings.
	it.each([
		{ name: 'an empty array', value: [] },
		{ name: 'a populated array', value: [{ a: 1 }] },
	])('rejects $name, which typeof calls an object', ({ value }) => {
		expect(isRecord(value)).toBe(false);
	});
});
