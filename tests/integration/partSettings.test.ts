/**
 * Every setting of a part, shared or of a format, is judged the same way by
 * the check of a template and by the run, so a value the check reports is one
 * the run never reads.
 * @module tests/integration/partSettings.test
 */

import { SHARED_PART_SETTINGS, collectParts } from 'src/templates/noteTemplate';
import { checkNoteTemplate } from 'src/templates/noteTemplateCheck';
import { partFormats } from 'src/templates/partFormats';
import { type PartSetting, settingNeed } from 'src/templates/partSettings';
import { describeProblem } from 'src/templates/templateAnalysis';

/**
 * A value written in a template that the setting refuses, as the setting's
 * hash argument: quoted where it needs no quotes, and the other way round.
 * @param setting - The setting
 */
function refused(setting: PartSetting): string {
	switch (setting.kind) {
		case 'text':
			return '5';
		case 'boolean':
			return '"true"';
		case 'count':
			return '"5"';
		case 'choice':
			return '"none-of-them"';
	}
}

/** Every setting of every format, with the format that takes it. */
const EVERY_SETTING: readonly (readonly [string, PartSetting])[] = [
	...SHARED_PART_SETTINGS.filter((setting) => setting.name !== 'format').map(
		(setting) => ['prose', setting] as const,
	),
	...partFormats().flatMap((format) =>
		format.options.map((setting) => [format.id, setting] as const),
	),
];

describe('a setting given a value it does not hold', () => {
	it.each(
		EVERY_SETTING.map(([format, setting]) => [
			setting.name,
			format,
			setting,
		]),
	)(
		'%s of %s is reported by the check and not read by the run',
		(_name, format, setting) => {
			const source = `{{#part "p" format="${format}" ${setting.name}=${refused(setting)}}}x{{/part}}`;

			const problems = checkNoteTemplate(source, () => true).map(
				describeProblem,
			);
			const [part] = collectParts(source, {});

			expect(problems).toContainEqual(
				expect.stringContaining(`Part "p" ${settingNeed(setting)}`),
			);
			expect(part?.options).not.toHaveProperty(setting.name);
		},
	);
});
