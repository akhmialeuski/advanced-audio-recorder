/**
 * Unit tests for what each kind of part setting accepts.
 * @module tests/unit/partSettings.test
 */

import {
	type PartSetting,
	accepts,
	acceptedSettings,
} from 'src/templates/partSettings';

describe('accepts', () => {
	it.each([
		[{ name: 's', kind: 'text' }, 'x', true],
		[{ name: 's', kind: 'text' }, 1, false],
		[{ name: 's', kind: 'boolean' }, false, true],
		[{ name: 's', kind: 'boolean' }, 'false', false],
		[{ name: 's', kind: 'count' }, 3, true],
		[{ name: 's', kind: 'count' }, 0, false],
		[{ name: 's', kind: 'count' }, 2.5, false],
		[{ name: 's', kind: 'choice', values: ['a', 'b'] }, 'b', true],
		[{ name: 's', kind: 'choice', values: ['a', 'b'] }, 'c', false],
	] as const)('%p takes %p: %p', (setting, value, expected) => {
		expect(accepts(setting as PartSetting, value)).toBe(expected);
	});

	it('keeps only the settings a part takes, with values they accept', () => {
		expect(
			acceptedSettings(
				[
					{ name: 'max', kind: 'count' },
					{ name: 'folded', kind: 'boolean' },
				],
				{ max: 3, folded: 'true', other: 'x' },
			),
		).toEqual({ max: 3 });
	});
});
