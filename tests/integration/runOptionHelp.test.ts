/**
 * Tests that every row setting an option of a run says the same thing and is
 * disabled by the same rule, wherever it is drawn: the settings, the
 * Transcribe dialog, the chapter dialog and a preset's form.
 * @module tests/integration/runOptionHelp.test
 */

import { readFileSync, readdirSync } from 'fs';
import { join, relative } from 'path';
import {
	HELPED_PARAMS,
	optionHelp,
	optionUnsettable,
} from 'src/transcription/runOptionHelp';
import { RUN_PARAMS } from 'src/transcription/runOptionTables';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import {
	diarizationUnavailableNote,
	wordTimestampsNote,
} from 'src/transcription/providers/capabilities';

const ROOT = join(__dirname, '../..');

/**
 * The TypeScript files under a directory of the source tree.
 * @param dir - The directory, relative to the repository
 */
function sources(dir: string): string[] {
	return readdirSync(join(ROOT, dir), { withFileTypes: true }).flatMap(
		(entry) => {
			const path = join(dir, entry.name);
			if (entry.isDirectory()) {
				return sources(path);
			}
			return entry.name.endsWith('.ts') ? [path] : [];
		},
	);
}

/** The files that draw rows of a run's options. */
const SURFACES = [...sources('src/settings'), ...sources('src/ui')];

describe('the sentences of the options of a run', () => {
	it('are declared only for options a run has', () => {
		expect(
			HELPED_PARAMS.filter((param) => !RUN_PARAMS.includes(param)),
		).toEqual([]);
	});

	it('refuse an option that has none, rather than show nothing', () => {
		expect(() => optionHelp('nope', mergeSettings({}))).toThrow('"nope"');
	});

	it('say why speaker labels cannot be had, and the row cannot be set', () => {
		const settings = mergeSettings({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			transcriptionDiarize: true,
		});

		expect(optionHelp('diarize', settings)).toBe(
			diarizationUnavailableNote(
				TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			),
		);
		expect(optionUnsettable('diarize', settings)).toBe(true);
		expect(optionUnsettable('speakers', settings)).toBe(true);
		expect(optionUnsettable('merge', settings)).toBe(true);
	});

	it('follow the engine for word timing', () => {
		const settings = mergeSettings({ transcriptionProvider: 'deepgram' });

		expect(optionHelp('words', settings)).toBe(
			wordTimestampsNote('deepgram'),
		);
	});

	it('leave an option with no condition settable', () => {
		expect(optionUnsettable('heading', mergeSettings({}))).toBe(false);
	});
});

describe('every surface reads them', () => {
	// The settings, the dialog and the preset form once each wrote their own
	// sentence under an option's name, and they drifted: the dialog kept
	// saying the length safeguard "stays in settings" after a run could set
	// it. A row named for an option of a run takes its sentence from
	// optionHelp, or from a profile's text, never from a literal of its own.
	it('never gives a row named for an option a sentence of its own', () => {
		const literal =
			/name: (?:optionLabel|runOptionName)\([^)]*\),(?:\s*\/\/[^\n]*\n)*\s*(?:aliases:[^\n]*\n\s*)?desc:\s*['"`]/;
		const offenders = SURFACES.filter((file) =>
			literal.test(readFileSync(join(ROOT, file), 'utf-8')),
		).map((file) => relative(ROOT, join(ROOT, file)));

		expect(offenders).toEqual([]);
	});

	// A picker of profiles offers None under its kind's own label: the
	// chapter guidance picker of the dialog once said "None (base prompt)"
	// while the settings said "None".
	it('never labels None for a kind of profile by hand', () => {
		const handLabel = /label: ['"`]None\b/;
		const offenders = SURFACES.filter(
			(file) =>
				!file.endsWith('profileKinds.ts') &&
				handLabel.test(readFileSync(join(ROOT, file), 'utf-8')),
		);

		expect(offenders).toEqual([]);
	});
});
