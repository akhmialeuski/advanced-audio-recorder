/**
 * Every setting of a part, shared or of a format, and of the transcript, is
 * judged the same way by the check of a template and by the run, so a value the check reports is one
 * the run never reads.
 * @module tests/integration/partSettings.test
 */

import { collectParts, partSettingsOf } from 'src/templates/noteTemplate';
import { checkNoteTemplate } from 'src/templates/noteTemplateCheck';
import { partFormats } from 'src/templates/partFormats';
import { type PartSetting, settingNeed } from 'src/templates/partSettings';
import { describeProblem } from 'src/templates/templateAnalysis';
import {
	TRANSCRIPT_SETTINGS,
	type TranscriptOverrides,
	transcriptHelper,
} from 'src/templates/transcriptPart';

/**
 * What {{transcript}} writes with some settings, and the overrides the run
 * renders its lines with.
 * @param hash - The settings
 */
function writtenTranscript(hash: Record<string, unknown>): {
	readonly text: unknown;
	readonly overrides: TranscriptOverrides | undefined;
} {
	let overrides: TranscriptOverrides | undefined;
	const helper = transcriptHelper((given) => {
		overrides = given;
		return 'Ben sends the deck.';
	});
	const text = helper({ hash });
	return { text, overrides };
}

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
		case 'textOrBoolean':
			return '5';
		case 'headingLevel':
			return '7';
	}
}

/**
 * The value {@link refused} writes, as a run receives it.
 * @param setting - The setting
 */
function refusedValue(setting: PartSetting): unknown {
	return JSON.parse(refused(setting)) as unknown;
}

/**
 * Every setting a part of each format takes, with that format: the shared
 * ones, the callout ones and the format's own, as the run reads them.
 */
const EVERY_SETTING: readonly (readonly [string, PartSetting])[] =
	partFormats().flatMap((format) =>
		partSettingsOf(format)
			.filter((setting) => setting.name !== 'format')
			.map((setting) => [format.id, setting] as const),
	);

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

describe('a transcript setting given a value it does not hold', () => {
	it.each(TRANSCRIPT_SETTINGS.map((setting) => [setting.name, setting]))(
		'%s is reported by the check and not read by the run',
		(name, setting) => {
			// The callout's own settings mean something only with a callout.
			const base: Record<string, unknown> =
				name === 'callout' ? {} : { callout: 'note' };
			const source = `{{transcript${name === 'callout' ? '' : ' callout="note"'} ${name}=${refused(setting)}}}`;

			const problems = checkNoteTemplate(
				`{{#part "p"}}x{{/part}}\n${source}`,
				() => true,
			).map(describeProblem);

			expect(problems).toContainEqual(
				expect.stringContaining(
					`{{transcript}} ${settingNeed(setting)}`,
				),
			);
			expect(
				writtenTranscript({ ...base, [name]: refusedValue(setting) }),
			).toEqual(writtenTranscript(base));
		},
	);
});
