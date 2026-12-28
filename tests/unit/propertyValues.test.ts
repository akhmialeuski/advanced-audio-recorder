/**
 * Unit tests for the types a part of a note template can write a property as.
 * @module tests/unit/propertyValues.test
 */

import {
	PROPERTY_KIND_IDS,
	propertyRequest,
	propertyValue,
	type PropertyKindId,
	type PropertyValue,
} from 'src/templates/propertyValues';

describe('propertyValue', () => {
	it.each<[PropertyKindId, string, PropertyValue]>([
		['text', '42', '42'],
		['number', '42', 42],
		['number', '-3.5', -3.5],
		['checkbox', 'true', true],
		['checkbox', 'No', false],
		['list', 'Anna, Ben', ['Anna', 'Ben']],
		['list', '[[Smith, Anna]], Ben', ['[[Smith, Anna]]', 'Ben']],
		['list', '- Ship Friday, not Monday', ['Ship Friday, not Monday']],
		['list', '1. One\n2. Two', ['One', 'Two']],
		['list', '- [ ] Call Ben\n- [x] Pay', ['Call Ben', 'Pay']],
		['list', 'One, first\nTwo', ['One, first', 'Two']],
		['list', '• Anna\n• Ben', ['Anna', 'Ben']],
		['list', '• Ship Friday, not Monday', ['Ship Friday, not Monday']],
		['date', '2026-12-27', '2026-12-27'],
		['date', '2026-12-27T14:05:00Z', '2026-12-27'],
		['datetime', '2026-12-27T14:05', '2026-12-27T14:05'],
		['datetime', '2026-12-27 14:05:30', '2026-12-27T14:05'],
	])('writes a %s from %j', (kind, text, value) => {
		expect(propertyValue(text, kind)).toEqual(value);
	});

	it.each<[PropertyKindId, string]>([
		['number', 'about 42'],
		['number', '1,200'],
		['checkbox', 'perhaps'],
		['list', ', ,'],
		['date', 'next Friday'],
		['date', '2026-02-30'],
		['datetime', '2026-12-27'],
		['datetime', '2026-12-27T25:00'],
	])('keeps the text when it is no %s: %j', (kind, text) => {
		expect(propertyValue(text, kind)).toBe(text);
	});

	it('is text when the part names no type', () => {
		expect(propertyValue('42')).toBe('42');
	});
});

describe('propertyRequest', () => {
	it('tells the model the form of every type but text', () => {
		const silent = PROPERTY_KIND_IDS.filter(
			(kind) => propertyRequest(kind) === '',
		);

		expect(silent).toEqual(['text']);
		expect(propertyRequest(undefined)).toBe('');
	});
});
