/**
 * Tests that every row setting an option of a run says the same thing and is
 * disabled by the same rule in the settings and the Transcribe dialog, that
 * no surface under settings or ui words such a row or a None label by hand,
 * and that a write moving a sentence rebuilds the settings tree.
 * @module tests/integration/runOptionHelp.test
 */

import { readFileSync } from 'fs';
import { typeScriptFiles } from '../helpers/sourceFiles';
import { join, relative } from 'path';
import {
	HELPED_PARAMS,
	optionHelp,
	optionUnsettable,
} from 'src/transcription/runOptionHelp';
import { RUN_PARAMS } from 'src/transcription/runOptionTables';
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { CONTROL_WRITE_EFFECTS } from 'src/settings/controlValues';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import {
	diarizationUnavailableNote,
	wordTimestampsNote,
} from 'src/transcription/providers/capabilities';

const ROOT = join(__dirname, '../..');

/** The files that draw rows of a run's options. */
const SURFACES = ['src/settings', 'src/ui'].flatMap((dir) =>
	typeScriptFiles(join(ROOT, dir)),
);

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
		// As a desc property, or as the argument after the label of a row
		// helper such as engineChoiceRow.
		const literals = [
			/name: (?:optionLabel|runOptionName)\([^)]*\),(?:\s*\/\/[^\n]*\n)*\s*(?:aliases:[^\n]*\n\s*)?desc:\s*['"`]/,
			/(?:optionLabel|runOptionName)\([^)]*\),\s*['"`]/,
		];
		const offenders = SURFACES.filter((file) => {
			const text = readFileSync(file, 'utf-8');
			return literals.some((literal) => literal.test(text));
		}).map((file) => relative(ROOT, file));

		expect(offenders).toEqual([]);
	});

	// A picker of profiles offers None under its kind's own label: the
	// chapter guidance picker of the dialog once said "None (base prompt)"
	// while the settings said "None".
	it('never labels None for a kind of profile by hand', () => {
		// As a label property, or as the text of a dropdown's first option.
		const handLabel = /(?:label:|addOption\(\s*''\s*,)\s*['"`]None\b/;
		const offenders = SURFACES.filter(
			(file) =>
				!file.endsWith('profileKinds.ts') &&
				handLabel.test(readFileSync(file, 'utf-8')),
		);

		expect(offenders).toEqual([]);
	});
});

// A row's sentence is a string the settings tab reads once per build of its
// tree, so a write that changes a sentence must rebuild the tree: Include
// speakers kept saying that nothing produces labels after diarization was
// switched on. Every setting whose value moves a sentence is found here by
// moving it, rather than listed by hand.
describe('a write that changes a sentence', () => {
	it('rebuilds the settings tree', () => {
		const sentences = (settings: AudioRecorderSettings): string[] =>
			HELPED_PARAMS.map((param) => optionHelp(param, settings));
		const bases = Object.values(TRANSCRIPTION_PROVIDER_IDS).flatMap(
			(provider) =>
				[true, false].map((diarize) =>
					mergeSettings({
						transcriptionProvider: provider,
						transcriptionDiarize: diarize,
					}),
				),
		);
		const moving = new Set<string>();
		for (const base of bases) {
			const before = sentences(base).join('\n');
			for (const [key, value] of Object.entries(base)) {
				const moved: unknown[] =
					typeof value === 'boolean'
						? [!value]
						: key === 'transcriptionProvider'
							? Object.values(TRANSCRIPTION_PROVIDER_IDS)
							: [];
				for (const next of moved) {
					const after = sentences({ ...base, [key]: next });
					if (after.join('\n') !== before) {
						moving.add(key);
					}
				}
			}
		}

		expect(moving.size).toBeGreaterThan(0);
		expect(
			[...moving].filter(
				(key) => !CONTROL_WRITE_EFFECTS[key]?.reshapesTree,
			),
		).toEqual([]);
	});
});
