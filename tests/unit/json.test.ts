/**
 * Unit tests for the questions about JSON text.
 * @module tests/unit/json.test
 */

import { isJson } from 'src/utils/json';

describe('isJson', () => {
	it.each([
		['{"version":1}', true],
		['null', true],
		['', false],
		['{"version":1', false],
	])('answers for %j', (text, expected) => {
		expect(isJson(text)).toBe(expected);
	});
});
