/**
 * Tests the values the rows of a preset's form read and write: a switch as
 * true and false, a number as a number, text as text, and the preset whose
 * form is shown at all.
 * @module tests/unit/presetControls.test
 */

import {
	presetForm,
	presetOptionOf,
	presetProblem,
	readPresetControl,
	writePresetControl,
} from 'src/settings/presetControls';
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { Profile } from 'src/settings/profiles';
import { SWITCHES } from 'src/transcription/runOptionTables';

/** Spellings a run reads a switch on with, in any case. */
const ON_SPELLINGS = ['on', 'On', 'yes', 'TRUE', '1'];

/** Spellings a run reads a switch off with, in any case. */
const OFF_SPELLINGS = ['off', 'No', 'false', '0'];

const SETTINGS = mergeSettings({
	transcriptionEnabled: true,
	transcriptionProvider: 'deepgram',
	geminiModel: 'gemini-x',
});

/** A preset kept in the settings. */
const preset = (body: string): Profile => ({
	id: 'p',
	kind: 'runPreset',
	name: 'Lesson',
	body,
});

describe('presetOptionOf', () => {
	it('reads the option and the preset out of a row key', () => {
		expect(presetOptionOf('profile.runPreset.option.words#p')).toEqual({
			param: 'words',
			id: 'p',
		});
	});

	it.each([
		'profile.runPreset.body#p',
		'profile.dictionary.option.words#p',
		'transcriptionDiarize',
	])('answers nothing for the key %s', (key) => {
		expect(presetOptionOf(key)).toBeUndefined();
	});
});

describe('readPresetControl', () => {
	const BODY = 'diarize: on\nsafeguard: 0.8\nlanguage: pl, uk';

	it('reads a switch as true or false', () => {
		expect(readPresetControl(SETTINGS, BODY, 'diarize')).toBe(true);
		expect(readPresetControl(SETTINGS, BODY, 'words')).toBe(false);
	});

	it('reads a number as a number, and text as text', () => {
		expect(readPresetControl(SETTINGS, BODY, 'safeguard')).toBe(0.8);
		expect(readPresetControl(SETTINGS, BODY, 'language')).toBe('pl, uk');
		expect(readPresetControl(SETTINGS, BODY, 'engine')).toBe('deepgram');
	});

	it('reads an option nothing is known of as empty', () => {
		expect(readPresetControl(SETTINGS, BODY, 'speed')).toBe('');
	});

	// The form compared a switch with the word on, while a run reads yes,
	// true and 1 as on too: a preset typed that way ran with the switch on
	// and showed it off.
	it.each(SWITCHES.map((option) => option.param))(
		'reads %s as a run reads it, in every word a run takes',
		(param) => {
			for (const word of ON_SPELLINGS) {
				expect(
					readPresetControl(SETTINGS, `${param}: ${word}`, param),
				).toBe(true);
			}
			for (const word of OFF_SPELLINGS) {
				expect(
					readPresetControl(SETTINGS, `${param}: ${word}`, param),
				).toBe(false);
			}
		},
	);
});

describe('writePresetControl', () => {
	it('states a switch as on or off, and says the row is not typed into', () => {
		const lesson = preset('diarize: off');

		expect(writePresetControl(SETTINGS, lesson, 'diarize', true)).toBe(
			false,
		);
		expect(lesson.body).toBe('diarize: on');

		writePresetControl(SETTINGS, lesson, 'diarize', false);

		expect(lesson.body).toBe('diarize: off');
	});

	it('states typed text trimmed, and says the row is typed into', () => {
		const lesson = preset('');

		expect(
			writePresetControl(SETTINGS, lesson, 'language', ' pl, uk '),
		).toBe(true);
		expect(lesson.body).toBe('language: pl, uk');
	});

	// A line with no value would leave the language to the settings.
	it('states a language left empty as auto', () => {
		const lesson = preset('language: pl');

		writePresetControl(SETTINGS, lesson, 'language', '  ');

		expect(lesson.body).toBe('language: auto');
	});

	it('keeps a line of text that may be empty as empty', () => {
		const lesson = preset('heading: Transcript');

		writePresetControl(SETTINGS, lesson, 'heading', '');

		expect(lesson.body).toBe('heading:');
	});

	it('states a number as written, and a choice as its value', () => {
		const lesson = preset('');

		expect(writePresetControl(SETTINGS, lesson, 'safeguard', 0.75)).toBe(
			false,
		);
		writePresetControl(SETTINGS, lesson, 'engine', 'gemini');

		expect(lesson.body).toBe(
			'safeguard: 0.75\nengine: gemini\nmodel: gemini-x',
		);
	});
});

describe('presetForm and presetProblem', () => {
	it('shows the form of a preset kept in the settings whose text reads', () => {
		expect(presetProblem(SETTINGS, 'engine: gemini')).toBe('');
		expect(
			presetForm(SETTINGS, preset('engine: gemini'), false).length,
		).toBeGreaterThan(0);
	});

	it('shows no form for a preset that is gone, or read from a note', () => {
		expect(presetForm(SETTINGS, undefined, false)).toEqual([]);
		expect(presetForm(SETTINGS, preset('engine: gemini'), true)).toEqual(
			[],
		);
	});

	it('shows no form for text that does not read, and says why', () => {
		expect(presetForm(SETTINGS, preset('speed: fast'), false)).toEqual([]);
		expect(presetProblem(SETTINGS, 'speed: fast')).toContain(
			'is not an option of a run',
		);
	});
});
