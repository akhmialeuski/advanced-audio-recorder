/**
 * Unit tests for what the list of template variables tells a user about the
 * helpers of a note template. The list shows each helper's description as
 * the settings it takes, and the descriptions are written by hand beside the
 * settings the run and the check read. The callout settings once reached
 * every part while the part's description still ended at `separate`, so the
 * list documented them for `{{transcript}}` only. Each description is checked
 * here against the settings its helper takes, and the part's against the
 * formats there are.
 * @module tests/unit/templateHelperDescriptions.test
 */

import { PROFILE_KINDS } from 'src/settings/profileKinds';
import { PART_HELPER, partSettingsOf } from 'src/templates/noteTemplate';
import { partFormats } from 'src/templates/partFormats';
import {
	TRANSCRIPT_HELPER,
	TRANSCRIPT_SETTINGS,
} from 'src/templates/transcriptPart';

/** The helpers of the dialect that has the part block. */
const HELPERS =
	PROFILE_KINDS.map((kind) => kind.template?.helpers() ?? []).find(
		(helpers) => helpers.some((helper) => helper.name === PART_HELPER),
	) ?? [];

/**
 * What a helper's description says, as the list of variables shows it.
 * @param name - The helper's name
 */
function described(name: string): string {
	return HELPERS.find((helper) => helper.name === name)?.description ?? '';
}

/**
 * The settings a description leaves out. A name inside parentheses lists a
 * value, such as the callout format, so it does not count as the setting.
 * @param description - The description
 * @param settings - The names of the settings the helper takes
 */
function leftOut(description: string, settings: readonly string[]): string[] {
	const text = description.replace(/\([^)]*\)/g, '');
	return settings.filter((name) => !new RegExp(`\\b${name}\\b`).test(text));
}

describe('the descriptions of the note template helpers', () => {
	// A part of a format with no settings of its own takes every setting a
	// part can take but those of a format.
	it.each([
		[PART_HELPER, partSettingsOf(undefined)],
		[TRANSCRIPT_HELPER, TRANSCRIPT_SETTINGS],
	])('%s names every setting it takes', (name, settings) => {
		expect(
			leftOut(
				described(name),
				settings.map((setting) => setting.name),
			),
		).toEqual([]);
	});

	it(`${PART_HELPER} names every format`, () => {
		const description = described(PART_HELPER);

		expect(
			partFormats()
				.map((format) => format.id)
				.filter((id) => !description.includes(id)),
		).toEqual([]);
	});
});
