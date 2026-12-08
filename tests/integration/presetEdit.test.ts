/**
 * Tests the edits a preset's form makes one option at a time: the model that
 * follows its engine, the model two jobs on one engine share, the presets
 * that follow a profile renamed or deleted, the completing of stored presets,
 * and the one line a preset is listed with.
 * @module tests/integration/presetEdit.test
 */

import {
	changedRunOptions,
	completeStoredPresets,
	followProfileInPresets,
	presetDigest,
	presetOptionValues,
	setPresetOption,
	withPresetOptions,
} from 'src/transcription/presetEdit';
import {
	presetArgs,
	presetBodyOf,
	presetRun,
} from 'src/transcription/runPreset';
import { RUN_PARAMS } from 'src/transcription/runOptionTables';
import { cliSwitch } from 'src/obsidian/cliArgs';

/** Spellings a run reads a switch on with, in any case. */
const ON_SPELLINGS = ['on', 'On', 'yes', 'TRUE', '1'];

/** Spellings a run reads a switch off with, in any case. */
const OFF_SPELLINGS = ['off', 'No', 'false', '0'];
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { Profile } from 'src/settings/profiles';
import { valueOrThrow } from 'src/utils/refusal';

/** Everyday settings: Deepgram, with each engine's model named. */
const EVERYDAY = mergeSettings({
	transcriptionEnabled: true,
	transcriptionProvider: 'deepgram',
	deepgramModel: 'nova-x',
	geminiModel: 'gemini-x',
	llmProvider: 'anthropic',
	llmAnthropicModel: 'claude-x',
	chaptersLlmProvider: 'anthropic',
	advancedLlmProvider: 'mistral',
	llmMistralModel: 'mistral-x',
});

/** What a preset's text states, read. */
const stated = (body: string): Record<string, string> =>
	valueOrThrow(presetArgs(body));

describe('presetOptionValues', () => {
	it('answers what the text states, and the settings for what it leaves out', () => {
		const values = presetOptionValues(
			EVERYDAY,
			'engine: gemini\nwords: on',
		);

		expect(values).toMatchObject({
			engine: 'gemini',
			model: 'gemini-x',
			words: 'on',
			diarize: 'off',
			llm: 'anthropic',
		});
		expect(Object.keys(values).sort()).toEqual([...RUN_PARAMS].sort());
	});

	it('answers the settings for text that does not read', () => {
		expect(presetOptionValues(EVERYDAY, 'speed: fast').engine).toBe(
			'deepgram',
		);
	});
});

describe('setPresetOption', () => {
	const FULL = presetBodyOf(EVERYDAY);

	it('sets a plain option and nothing else', () => {
		const body = setPresetOption(EVERYDAY, FULL, 'words', 'on');

		expect(stated(body)).toEqual({ ...stated(FULL), words: 'on' });
	});

	// A model belongs to its engine: left behind, the model of the old engine
	// would be handed to the new one.
	it('gives a job whose engine changed the model the settings have for the new engine', () => {
		const body = setPresetOption(EVERYDAY, FULL, 'engine', 'gemini');

		expect(stated(body)).toMatchObject({
			engine: 'gemini',
			model: 'gemini-x',
		});
	});

	it('gives it the model another job of the preset already states for that engine', () => {
		const onOther = setPresetOption(EVERYDAY, FULL, 'llmmodel', 'claude-y');

		const body = setPresetOption(
			EVERYDAY,
			onOther,
			'agentsllm',
			'anthropic',
		);

		expect(stated(body).agentsmodel).toBe('claude-y');
	});

	it('states no model for an engine that has none to choose', () => {
		const body = setPresetOption(EVERYDAY, FULL, 'engine', 'local-whisper');

		expect(stated(body).model).toBeUndefined();
		expect(presetRun(EVERYDAY, body)).toEqual({
			value: expect.anything(),
		});
	});

	// An engine keeps one model, so two lines naming two would not read.
	it('changes the model of every job on the same engine together', () => {
		const body = setPresetOption(EVERYDAY, FULL, 'llmmodel', 'claude-y');

		expect(stated(body)).toMatchObject({
			llmmodel: 'claude-y',
			chaptersmodel: 'claude-y',
			agentsmodel: 'mistral-x',
		});
		expect(presetRun(EVERYDAY, body)).toEqual({
			value: expect.anything(),
		});
	});

	it('leaves text that does not read as it is but for the option set', () => {
		expect(
			setPresetOption(EVERYDAY, 'speed: fast', 'engine', 'gemini'),
		).toBe('speed: fast\nengine: gemini');
		expect(setPresetOption(EVERYDAY, 'speed: fast', 'model', 'x')).toBe(
			'speed: fast\nmodel: x',
		);
	});

	// Every engine a preset can name must leave a preset that still reads.
	it.each(['engine', 'llm', 'chaptersllm', 'agentsllm'])(
		'leaves a preset that reads whichever engine %s is set to',
		(param) => {
			const values =
				param === 'engine'
					? ['whisper-api', 'deepgram', 'gemini', 'local-whisper']
					: [
							'openai-compatible',
							'anthropic',
							'gemini',
							'mistral',
							'deepseek',
						];

			for (const value of values) {
				const body = setPresetOption(EVERYDAY, FULL, param, value);

				expect(presetRun(EVERYDAY, body)).toEqual({
					value: expect.anything(),
				});
			}
		},
	);
});

describe('withPresetOptions and changedRunOptions', () => {
	it('names the options two runs differ in, as the second has them', () => {
		const after = {
			...EVERYDAY,
			transcriptionLanguage: 'de',
			transcriptionDiarize: true,
		};

		expect(changedRunOptions(EVERYDAY, after)).toEqual([
			['language', 'de'],
			['diarize', 'on'],
		]);
		expect(changedRunOptions(EVERYDAY, { ...EVERYDAY })).toEqual([]);
	});

	it('lays the changes of a run over a preset, engine before model', () => {
		const after = {
			...EVERYDAY,
			transcriptionProvider: 'gemini' as const,
			geminiModel: 'gemini-y',
		};

		const body = withPresetOptions(
			EVERYDAY,
			presetBodyOf(EVERYDAY),
			changedRunOptions(EVERYDAY, after),
		);

		expect(stated(body)).toEqual(stated(presetBodyOf(after)));
	});
});

/** A preset kept in the settings. */
const preset = (id: string, body: string, sourcePath?: string): Profile => ({
	id,
	kind: 'runPreset',
	name: id,
	body,
	...(sourcePath === undefined ? {} : { sourcePath }),
});

// A preset names a profile by its name. Renamed or deleted under it, the
// profile left every preset naming it unable to run.
describe('followProfileInPresets', () => {
	it('renames the profile in every preset naming it, whatever the case', () => {
		const profiles = [
			preset('a', 'engine: gemini\ncleanup: language LESSON'),
			preset('b', 'cleanup: Other'),
		];

		followProfileInPresets(
			profiles,
			'llmCleanup',
			'Language lesson',
			'Lessons',
		);

		expect(profiles.map((profile) => profile.body)).toEqual([
			'engine: gemini\ncleanup: Lessons',
			'cleanup: Other',
		]);
	});

	it('names none where the profile was deleted', () => {
		const profiles = [preset('a', 'dictionary: Legal\ncleanup: Legal')];

		followProfileInPresets(profiles, 'dictionary', 'Legal', null);

		expect(profiles[0]?.body).toBe('dictionary: none\ncleanup: Legal');
	});

	it('leaves a preset read from a note, and one that does not read, as they are', () => {
		const profiles = [
			preset('a', 'cleanup: Legal', 'Presets/a.md'),
			preset('b', 'speed: fast\ncleanup: Legal'),
			{ ...preset('c', 'cleanup: Legal'), kind: 'llmCustom' as const },
		];

		followProfileInPresets(profiles, 'llmCleanup', 'Legal', 'Law');

		expect(profiles.map((profile) => profile.body)).toEqual([
			'cleanup: Legal',
			'speed: fast\ncleanup: Legal',
			'cleanup: Legal',
		]);
	});

	it('leaves a renamed preset able to run', () => {
		const settings = mergeSettings({
			...EVERYDAY,
			profiles: [
				{ id: 'p', kind: 'llmCleanup', name: 'Legal', body: '' },
				preset('a', 'cleanup: Legal'),
			],
		});
		const renamed = settings.profiles.find((profile) => profile.id === 'p');

		followProfileInPresets(settings.profiles, 'llmCleanup', 'Legal', 'Law');
		if (renamed) {
			renamed.name = 'Law';
		}

		const body = settings.profiles.find((p) => p.id === 'a')?.body ?? '';
		expect(
			valueOrThrow(presetRun(settings, body)).apply(settings)
				.selectedProfileIds.llmCleanup,
		).toBe('p');
	});
});

describe('completeStoredPresets', () => {
	it('completes the presets kept in the settings and says that it did', () => {
		const settings = {
			...EVERYDAY,
			profiles: [
				preset('a', 'engine: gemini'),
				preset('noted', 'engine: gemini', 'Presets/a.md'),
				preset('broken', 'speed: fast'),
			],
		};
		const before = settings.profiles[0];

		expect(completeStoredPresets(settings)).toBe(true);

		const [a, noted, broken] = settings.profiles;
		expect(Object.keys(stated(a?.body ?? '')).sort()).toEqual(
			[...RUN_PARAMS].sort(),
		);
		expect(noted?.body).toBe('engine: gemini');
		expect(broken?.body).toBe('speed: fast');
		// The stored profile is replaced, not edited, since a list of
		// profiles may be the one the defaults hold.
		expect(before?.body).toBe('engine: gemini');
		expect(completeStoredPresets(settings)).toBe(false);
	});
});

describe('presetDigest', () => {
	it('names the engine, the language, speakers, the task with its profile, and chapters', () => {
		expect(
			presetDigest(
				'engine: gemini\nlanguage: pl, uk\ndiarize: on\npostprocess: on\ntask: cleanup\ncleanup: Language lesson\nchapters: on',
			),
		).toBe(
			'Google Gemini · pl, uk · speakers · Clean up: Language lesson · chapters',
		);
	});

	it('names the task alone when it has no profile, and says when nothing post-processes', () => {
		expect(
			presetDigest('postprocess: on\ntask: summary\nsummary: none'),
		).toBe('Summarize');
		expect(presetDigest('postprocess: on')).toBe('post-processing');
		expect(presetDigest('postprocess: off\ndiarize: off')).toBe(
			'no post-processing',
		);
	});

	it('answers an empty line for a preset that states none of it, and null for text that does not read', () => {
		expect(presetDigest('words: on')).toBe('');
		expect(presetDigest('speed: fast')).toBeNull();
	});

	// The digest compared each switch with the word on, while the run reads
	// it through cliSwitch: a preset saying yes ran with post-processing and
	// was listed as having none.
	it.each(ON_SPELLINGS)(
		'reads switches stated %s as the run does',
		(word) => {
			const body = `diarize: ${word}\npostprocess: ${word}\nchapters: ${word}`;

			expect(cliSwitch({ diarize: word }, 'diarize')).toEqual({
				value: true,
			});
			expect(presetDigest(body)).toBe(
				'speakers · post-processing · chapters',
			);
		},
	);

	it.each(OFF_SPELLINGS)(
		'reads switches stated %s as the run does',
		(word) => {
			const body = `diarize: ${word}\npostprocess: ${word}\nchapters: ${word}`;

			expect(cliSwitch({ diarize: word }, 'diarize')).toEqual({
				value: false,
			});
			expect(presetDigest(body)).toBe('no post-processing');
		},
	);
});
