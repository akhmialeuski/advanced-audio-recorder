/**
 * Tests the form of a preset: that every option of a run has one row, the
 * control each kind of option is edited with, and the values a dropdown
 * offers.
 * @module tests/unit/presetForm.test
 */

import {
	LAYOUT,
	PresetControl,
	presetControlOf,
	presetFieldGroups,
	type PresetField,
} from 'src/settings/presetForm';
import { currentRunOptions } from 'src/transcription/runOptions';
import { RUN_PARAMS } from 'src/transcription/runOptionTables';
import { mergeSettings } from 'src/settings/settingsSerialization';

const SETTINGS = mergeSettings({
	transcriptionEnabled: true,
	transcriptionProvider: 'gemini',
	geminiModel: 'gemini-x',
	geminiModels: ['gemini-x', 'gemini-y'],
	profiles: [
		{ id: 'd1', kind: 'dictionary', name: 'Legal', body: '' },
		{ id: 'c1', kind: 'llmCleanup', name: 'Lessons', body: '' },
	],
});

/** What the settings have for each option. */
const VALUES = Object.fromEntries(currentRunOptions(SETTINGS));

/** Every row of the form over given values, by its option. */
const fields = (
	values: Record<string, string> = VALUES,
): Map<string, PresetField> =>
	new Map(
		presetFieldGroups(SETTINGS, values).flatMap((group) =>
			group.fields.map((field): [string, PresetField] => [
				field.param,
				field,
			]),
		),
	);

/** One row of the form. */
const field = (param: string, values?: Record<string, string>): PresetField => {
	const found = fields(values).get(param);
	if (!found) {
		throw new Error(`No row for ${param}`);
	}
	return found;
};

// The defect this guards against is an option a run reads that the form does
// not offer, or offers twice: every option is checked, whatever is added.
describe('the layout of a preset form', () => {
	it('places every option of a run exactly once', () => {
		const placed = LAYOUT.flatMap((group) =>
			group.rows.map((row) => row.param),
		);

		expect([...placed].sort()).toEqual([...RUN_PARAMS].sort());
	});

	it('gives every option a control', () => {
		for (const param of RUN_PARAMS) {
			expect(Object.values(PresetControl)).toContain(
				presetControlOf(param),
			);
		}
		expect(presetControlOf('speed')).toBeUndefined();
	});

	it('groups the rows under the headings of the settings', () => {
		expect(
			presetFieldGroups(SETTINGS, VALUES).map((group) => group.heading),
		).toEqual([
			'Recognition',
			'Advanced',
			'Transcript output',
			'LLM post-processing',
			'Chapters',
		]);
	});
});

describe('the rows of a preset form', () => {
	it('hides the model of an engine there is none of, and names no shutdown', () => {
		const row = field('model', {
			...VALUES,
			engine: 'nonesuch',
			model: 'whisper-1',
		});

		expect(row.shown).toBe(false);
		expect(row.desc).not.toContain('OpenAI');
	});

	it('edits a switch with a toggle', () => {
		expect(field('diarize')).toMatchObject({
			name: 'Speaker diarization',
			control: 'toggle',
			shown: true,
		});
	});

	it('offers the values of a choice under their labels', () => {
		expect(field('task')).toMatchObject({
			control: 'dropdown',
			options: {
				cleanup: 'Clean up',
				summary: 'Summarize',
				custom: 'Custom',
				translate: 'Translate',
				template: 'Structure with a template',
			},
		});
	});

	it('edits the language and the lines of text as text', () => {
		expect(field('language')).toMatchObject({
			control: 'text',
			placeholder: 'auto',
		});
		expect(field('target')).toMatchObject({
			control: 'text',
			placeholder: 'English',
		});
	});

	it('bounds a number as the settings bound it', () => {
		expect(field('safeguard')).toMatchObject({
			control: 'number',
			min: 0.5,
			max: 1,
			step: 0.05,
		});
	});

	it('offers the profiles of the kind by name, with none first', () => {
		expect(field('dictionary').options).toEqual({
			none: 'None',
			Legal: 'Legal',
		});
		expect(Object.keys(field('cleanup').options)).toContain('Lessons');
		expect(Object.keys(field('cleanup').options)).not.toContain('Legal');
	});

	it('offers the models of the engine the preset names', () => {
		expect(field('model').options).toEqual(
			Object.fromEntries(SETTINGS.geminiModels.map((id) => [id, id])),
		);
		expect(Object.keys(field('model').options)).toEqual(
			expect.arrayContaining(['gemini-x', 'gemini-y']),
		);
	});

	it('shows a model the list no longer offers as what it is', () => {
		expect(
			field('model', { ...VALUES, model: 'gemini-old' }).options,
		).toMatchObject({ 'gemini-old': 'gemini-old (not in the list)' });
	});

	it('hides the model of an engine that has none to choose', () => {
		const { model: _model, ...rest } = VALUES;

		expect(
			field('model', { ...rest, engine: 'local-whisper' }),
		).toMatchObject({ shown: false, options: {} });
	});
});

describe('the model row of a preset', () => {
	const PLACED = 'One of the models listed for this engine under Engines.';

	it('adds that the vendor is shutting the model down', () => {
		const { desc } = field('model', {
			...VALUES,
			engine: 'whisper-api',
			model: 'whisper-1',
		});

		expect(desc).toMatch(/^One of the models listed.*whisper-1/);
	});

	it('says nothing more of a model that stays', () => {
		expect(field('model').desc).toBe(PLACED);
	});
});
