/**
 * Tests that every row setting an option of a run says the same thing and is
 * disabled by the same rule in the settings and the Transcribe dialog, and
 * that a write moving a sentence rebuilds the settings tree. That no surface
 * words such a row by hand is a lint rule, local/no-hand-written-option-help.
 * @module tests/integration/runOptionHelp.test
 */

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
