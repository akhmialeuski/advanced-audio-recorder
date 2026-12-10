/**
 * Tests a transcription preset: its text read into the choices of a run, the
 * words a wrong line is refused in, the settings it leaves alone, and the text
 * that saves a run's choices so that reading it back makes the same run.
 * @module tests/integration/runPreset.test
 */

import {
	argsWithPreset,
	presetArgs,
	completePresetBody,
	presetBodyOf,
	presetRun,
	runWithPreset,
	settingsWithDefaultPreset,
	withPresetOption,
} from 'src/transcription/runPreset';
import {
	currentRunOptions,
	transcriptionRun,
} from 'src/transcription/runOptions';
import { LANGUAGE, RUN_PARAMS, TEXTS } from 'src/transcription/runOptionTables';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { LANGUAGE_LESSON_CLEANUP_PROFILE_ID } from 'src/constants';
import { valueOrThrow } from 'src/utils/refusal';

/** Everyday settings: Deepgram, one language, no post-processing. */
const EVERYDAY = mergeSettings({
	transcriptionEnabled: true,
	transcriptionProvider: 'deepgram',
	transcriptionLanguage: 'auto',
	transcriptionDiarize: false,
	llmPostProcessEnabled: false,
});

/** A lesson, as a user would write it into a preset. */
const LESSON = [
	'# Polish with a Ukrainian-speaking tutor',
	'engine: gemini',
	'Model: gemini-4-hydrogen',
	'language: pl, uk',
	'',
	'diarize: on',
	'postprocess: on',
	'task: cleanup',
	'cleanup: Language lesson',
].join('\n');

describe('presetArgs', () => {
	it('reads one option per line, skipping remarks and blank lines', () => {
		expect(presetArgs(LESSON)).toEqual({
			value: {
				engine: 'gemini',
				model: 'gemini-4-hydrogen',
				language: 'pl, uk',
				diarize: 'on',
				postprocess: 'on',
				task: 'cleanup',
				cleanup: 'Language lesson',
			},
		});
	});

	it('keeps a colon that belongs to the value', () => {
		expect(presetArgs('participants: Team: Warsaw')).toEqual({
			value: { participants: 'Team: Warsaw' },
		});
	});

	it.each(['speed: fast', 'engine', 'language:'])(
		'refuses the line "%s", naming the options a run has',
		(line) => {
			expect(presetArgs(`engine: gemini\n${line}`)).toEqual({
				refusal: expect.stringMatching(
					/is not an option of a run\..*language.*engine.*cleanup/,
				),
			});
		},
	);

	it('reads an empty preset as one that changes nothing', () => {
		expect(presetArgs('\n  \n')).toEqual({ value: {} });
	});
});

describe('presetRun', () => {
	it('lays the preset over the settings, leaving the rest as it was', () => {
		const run = valueOrThrow(presetRun(EVERYDAY, LESSON)).apply(EVERYDAY);

		expect(run).toMatchObject({
			transcriptionProvider: 'gemini',
			geminiModel: 'gemini-4-hydrogen',
			transcriptionLanguage: 'pl, uk',
			transcriptionDiarize: true,
			llmPostProcessEnabled: true,
			llmPostProcessTask: 'cleanup',
			deepgramModel: EVERYDAY.deepgramModel,
			transcriptDestination: EVERYDAY.transcriptDestination,
		});
		expect(run.selectedProfileIds.llmCleanup).toBe(
			LANGUAGE_LESSON_CLEANUP_PROFILE_ID,
		);
	});

	it('does not touch the settings it was read against', () => {
		valueOrThrow(presetRun(EVERYDAY, LESSON)).apply(EVERYDAY);

		expect(EVERYDAY.transcriptionProvider).toBe('deepgram');
	});

	it('refuses a value an option cannot take, in the words of the command line', () => {
		expect(presetRun(EVERYDAY, 'engine: whisperx')).toEqual({
			refusal: expect.stringContaining('engine=whisperx is not one of'),
		});
	});

	it('refuses text that is no preset before reading any option', () => {
		expect(presetRun(EVERYDAY, 'speed: fast')).toEqual({
			refusal: expect.stringContaining('is not an option of a run'),
		});
	});

	// The settings row refused a language it could not use, while a preset
	// and the command line took any text and sent it to the engine.
	it.each([LANGUAGE, ...TEXTS].filter((option) => option.reject))(
		'refuses a $param the settings row refuses',
		(option) => {
			for (const typed of ['polish', 'pl uk']) {
				expect(option.reject?.(typed)).toEqual(expect.any(String));
				expect(
					presetRun(EVERYDAY, `${option.param}: ${typed}`),
				).toEqual({
					refusal: `${option.param}=${typed} is not accepted. ${String(option.reject?.(typed))}`,
				});
				expect(
					transcriptionRun(EVERYDAY, { [option.param]: typed }),
				).toEqual({ refusal: expect.stringContaining(typed) });
			}
			expect(presetRun(EVERYDAY, `${option.param}: pl, uk`)).toEqual({
				value: expect.anything(),
			});
		},
	);

	it('refuses a profile that no longer exists by the name the preset gives', () => {
		expect(presetRun(EVERYDAY, 'cleanup: Lectures')).toEqual({
			refusal: expect.stringContaining('No profile named "Lectures"'),
		});
	});
});

describe('argsWithPreset', () => {
	const withLesson = {
		...EVERYDAY,
		profiles: [
			...EVERYDAY.profiles,
			{
				id: 'preset-lesson',
				kind: 'runPreset' as const,
				name: 'Lesson',
				body: 'language: pl, uk\ndiarize: on',
			},
			{
				id: 'preset-broken',
				kind: 'runPreset' as const,
				name: 'Broken',
				body: 'speed: fast',
			},
		],
	};

	it('answers what was typed when no preset is named', () => {
		const args = { language: 'de' };

		expect(argsWithPreset(withLesson, args)).toEqual({ value: args });
	});

	it('puts what was typed over what the preset states', () => {
		expect(
			argsWithPreset(withLesson, { preset: 'lesson', language: 'de' }),
		).toEqual({
			value: { preset: 'lesson', language: 'de', diarize: 'on' },
		});
	});

	it('reads none as no preset at all', () => {
		expect(argsWithPreset(withLesson, { preset: 'none' })).toEqual({
			value: { preset: 'none' },
		});
	});

	it('refuses a preset whose text does not read', () => {
		expect(argsWithPreset(withLesson, { preset: 'broken' })).toEqual({
			refusal: expect.stringContaining('is not an option of a run'),
		});
	});

	it('refuses a preset nobody saved', () => {
		expect(runWithPreset(withLesson, { preset: 'Lectures' })).toEqual({
			refusal: expect.stringContaining('No profile named "Lectures"'),
		});
	});
});

describe('presetBodyOf', () => {
	it('states the engine, its model, the language and the switches of a run', () => {
		const lesson = valueOrThrow(presetRun(EVERYDAY, LESSON)).apply(
			EVERYDAY,
		);

		expect(presetBodyOf(lesson).split('\n')).toEqual(
			expect.arrayContaining([
				'language: pl, uk',
				'engine: gemini',
				'model: gemini-4-hydrogen',
				'diarize: on',
				'postprocess: on',
				'task: cleanup',
				'cleanup: Language lesson',
				'participants: none',
			]),
		);
	});

	// A preset holds the whole run, so the task can be changed for one run in
	// the dialog and still find the profile the preset keeps for it.
	it('names the prompt profile of every task, not only of the one in use', () => {
		const body = presetBodyOf(EVERYDAY);

		for (const param of [
			'cleanup',
			'summary',
			'translation',
			'instruction',
			'template',
		]) {
			expect(body).toMatch(new RegExp(`^${param}: `, 'm'));
		}
	});

	it('states every option of a run, so nothing is left to the settings', () => {
		const stated = valueOrThrow(presetArgs(presetBodyOf(EVERYDAY)));

		expect(Object.keys(stated).sort()).toEqual([...RUN_PARAMS].sort());
	});

	it('names the note template of a run that builds the note from one, and reads it back', () => {
		const daily = mergeSettings({
			...EVERYDAY,
			llmPostProcessEnabled: true,
			llmPostProcessTask: 'template',
			profiles: [
				{
					id: 'daily',
					kind: 'llmTemplate',
					name: 'Daily sync',
					body: '',
				},
				{ id: 'other', kind: 'llmTemplate', name: 'Retro', body: '' },
			],
			selectedProfileIds: { llmTemplate: 'daily' },
		});
		const body = presetBodyOf(daily);
		const retro = mergeSettings({
			...daily,
			selectedProfileIds: { llmTemplate: 'other' },
		});

		const again = valueOrThrow(presetRun(retro, body)).apply(retro);

		expect(body.split('\n')).toContain('template: Daily sync');
		expect(again.selectedProfileIds.llmTemplate).toBe('daily');
	});

	// The dialog sets where a template's note goes for one run, and the
	// save button stores the run as the dialog shows it.
	it('keeps where a note template writes its note, and reads it back', () => {
		const apart = mergeSettings({
			...EVERYDAY,
			llmPostProcessEnabled: true,
			llmPostProcessTask: 'template',
			llmTemplateOutput: 'separate',
		});
		const body = presetBodyOf(apart);

		const again = valueOrThrow(presetRun(EVERYDAY, body)).apply(EVERYDAY);

		expect(body.split('\n')).toContain('output: separate');
		expect(again.llmTemplateOutput).toBe('separate');
	});

	it('leaves out the model of an engine that has none to choose', () => {
		const local = {
			...EVERYDAY,
			transcriptionProvider: 'local-whisper' as const,
		};

		expect(presetBodyOf(local)).not.toMatch(/^model: /m);
	});

	it('saves a run that reading it back over other settings makes again', () => {
		const lesson = valueOrThrow(presetRun(EVERYDAY, LESSON)).apply(
			EVERYDAY,
		);

		const again = valueOrThrow(
			presetRun(EVERYDAY, presetBodyOf(lesson)),
		).apply(EVERYDAY);

		expect(again).toEqual(lesson);
	});
});

// The Language setting may be left empty to detect the language, and a
// preset saved then has to read back like any other.
describe('a preset saved with the language setting left empty', () => {
	it('states the language as auto and reads back', () => {
		const body = presetBodyOf({ ...EVERYDAY, transcriptionLanguage: '' });

		expect(body.split('\n')).toContain('language: auto');
		expect(valueOrThrow(presetArgs(body)).language).toBe('auto');
	});
});

// A model belongs to its engine, so a run that names another engine beside
// the preset must not hand that engine the preset's model.
describe('a saved preset named beside an engine on the command line', () => {
	const onGemini = mergeSettings({
		transcriptionEnabled: true,
		transcriptionProvider: 'gemini',
		geminiModel: 'gemini-4-hydrogen',
	});
	const withSaved = {
		...EVERYDAY,
		profiles: [
			...EVERYDAY.profiles,
			{
				id: 'preset-saved',
				kind: 'runPreset' as const,
				name: 'Saved',
				body: presetBodyOf(onGemini),
			},
		],
	};

	it('leaves its model behind when the engine typed is another one', () => {
		const run = valueOrThrow(
			runWithPreset(withSaved, { preset: 'Saved', engine: 'deepgram' }),
		).apply(withSaved);

		expect(run.transcriptionProvider).toBe('deepgram');
		expect(run.deepgramModel).toBe(EVERYDAY.deepgramModel);
	});

	it('keeps its model when the engine typed is its own', () => {
		const run = valueOrThrow(
			runWithPreset(withSaved, { preset: 'Saved', engine: 'Gemini' }),
		).apply({ ...withSaved, geminiModel: 'gemini-3.8-flash' });

		expect(run.geminiModel).toBe('gemini-4-hydrogen');
	});

	it('takes the model typed beside another engine', () => {
		const run = valueOrThrow(
			runWithPreset(withSaved, {
				preset: 'Saved',
				engine: 'deepgram',
				model: 'nova-2',
			}),
		).apply(withSaved);

		expect(run.deepgramModel).toBe('nova-2');
	});
});

/** Settings that differ from the defaults in every option a run has. */
const UNUSUAL = mergeSettings({
	transcriptionEnabled: true,
	transcriptionProvider: 'gemini',
	geminiModel: 'gemini-4-hydrogen',
	transcriptionLanguage: 'pl, uk',
	transcriptionTranslateToEnglish: true,
	transcriptionDiarize: true,
	transcriptionWordTimestamps: true,
	transcriptionAdvancedSettingsEnabled: true,
	transcriptionAdvancedEnabled: true,
	advancedSecondPassMinRatio: 0.85,
	advancedLlmProvider: 'anthropic',
	transcriptDestination: 'both',
	transcriptFileFormat: 'srt',
	transcriptHeading: '',
	transcriptIncludeTimestamps: false,
	transcriptTimestampLinks: false,
	transcriptIncludeSpeakers: false,
	transcriptMergeConsecutiveSpeaker: false,
	llmPostProcessEnabled: true,
	llmProvider: 'mistral',
	llmPostProcessTask: 'translate',
	llmTranslateTargetLanguage: 'Polish',
	llmTemplateOutput: 'separate',
	llmTemplateTaskStyle: 'tasks',
	transcriptionAutoChaptersOnTranscribe: true,
	chaptersLlmProvider: 'deepseek',
});

// The class of defect this guards against is an option a run reads that a
// preset does not carry: every option is checked, not the ones known today.
describe('a preset saved from settings unlike the defaults in every option', () => {
	const PLAIN = mergeSettings({ transcriptionEnabled: true });

	it('differs from the defaults in every option, so none is checked by accident', () => {
		const plain = new Map(currentRunOptions(PLAIN));
		// A profile is named by its name, and the two settings hold the same
		// profiles, so those are told apart by the tests of the pickers.
		const same = currentRunOptions(UNUSUAL)
			.filter(([param, value]) => plain.get(param) === value)
			.map(([param]) => param);

		expect(same).toEqual([
			'participants',
			'dictionary',
			'guidance',
			'cleanup',
			'summary',
			'translation',
			'instruction',
			'template',
		]);
	});

	it('makes the same run when read back over the defaults', () => {
		const again = valueOrThrow(
			presetRun(PLAIN, presetBodyOf(UNUSUAL)),
		).apply(PLAIN);

		expect(currentRunOptions(again)).toEqual(currentRunOptions(UNUSUAL));
	});

	it('keeps a line of text that is empty, rather than leaving it to the settings', () => {
		const body = presetBodyOf(UNUSUAL);

		expect(body.split('\n')).toContain('heading:');
		expect(valueOrThrow(presetRun(PLAIN, body)).apply(PLAIN)).toMatchObject(
			{ transcriptHeading: '' },
		);
	});
});

describe('the models of a run', () => {
	it('sets the model of the engine each job calls', () => {
		const run = valueOrThrow(
			presetRun(
				EVERYDAY,
				[
					'llm: anthropic',
					'llmmodel: claude-a',
					'chaptersllm: mistral',
					'chaptersmodel: mistral-b',
					'agentsllm: deepseek',
					'agentsmodel: deepseek-c',
				].join('\n'),
			),
		).apply(EVERYDAY);

		expect(run).toMatchObject({
			llmProvider: 'anthropic',
			llmAnthropicModel: 'claude-a',
			chaptersLlmProvider: 'mistral',
			llmMistralModel: 'mistral-b',
			advancedLlmProvider: 'deepseek',
			llmDeepSeekModel: 'deepseek-c',
		});
	});

	it('takes one model for two jobs on the same engine', () => {
		const run = valueOrThrow(
			presetRun(
				EVERYDAY,
				'llm: anthropic\nllmmodel: claude-a\nchaptersllm: anthropic\nchaptersmodel: claude-a',
			),
		).apply(EVERYDAY);

		expect(run.llmAnthropicModel).toBe('claude-a');
	});

	it('refuses two models for one engine, which keeps one', () => {
		expect(
			presetRun(
				EVERYDAY,
				'llm: anthropic\nllmmodel: claude-a\nchaptersllm: anthropic\nchaptersmodel: claude-b',
			),
		).toEqual({
			refusal:
				'chaptersmodel=claude-b and llmmodel=claude-a name two models of the anthropic engine, which keeps one.',
		});
	});

	it('refuses a number outside its bounds', () => {
		expect(presetRun(EVERYDAY, 'safeguard: 2')).toEqual({
			refusal: expect.stringContaining('safeguard=2'),
		});
	});

	it('lets a model typed for an engine replace the one a preset states for it under another job', () => {
		const withShared = {
			...EVERYDAY,
			profiles: [
				...EVERYDAY.profiles,
				{
					id: 'preset-shared',
					kind: 'runPreset' as const,
					name: 'Shared',
					body: 'engine: gemini\nmodel: gemini-a\nllm: gemini\nllmmodel: gemini-a',
				},
			],
		};

		const run = valueOrThrow(
			runWithPreset(withShared, { preset: 'Shared', model: 'gemini-b' }),
		).apply(withShared);

		expect(run.geminiModel).toBe('gemini-b');
	});
});

describe('withPresetOption', () => {
	it('rewrites the line that stated the option, keeping remarks and order', () => {
		expect(withPresetOption(LESSON, 'language', 'de').split('\n')).toEqual(
			LESSON.replace('language: pl, uk', 'language: de').split('\n'),
		);
	});

	it('adds a line for an option the text did not state', () => {
		expect(withPresetOption('engine: gemini', 'words', 'on')).toBe(
			'engine: gemini\nwords: on',
		);
	});

	it('starts an empty text with the option', () => {
		expect(withPresetOption('', 'words', 'on')).toBe('words: on');
	});

	it('leaves one line for an option stated twice', () => {
		expect(
			withPresetOption(
				'words: on\nengine: gemini\nwords: off',
				'words',
				'on',
			),
		).toBe('words: on\nengine: gemini');
	});

	it('drops the line of an option stated no longer', () => {
		expect(
			withPresetOption('engine: gemini\nmodel: gemini-a', 'model', null),
		).toBe('engine: gemini');
	});

	it('writes an empty value as a line that reads back as empty', () => {
		const body = withPresetOption('', 'heading', '');

		expect(body).toBe('heading:');
		expect(presetArgs(body)).toEqual({ value: { heading: '' } });
	});
});

// The settings can hold a value a run refuses: stored before its row
// checked it, or edited in the data file. Every text built from the settings
// leaves such an option to them, so the text still reads.
describe.each([
	{ param: 'language', held: { transcriptionLanguage: 'Polish' } },
	{ param: 'safeguard', held: { advancedSecondPassMinRatio: 99 } },
	{
		param: 'destination',
		held: { transcriptDestination: 'nowhere' as never },
	},
])('settings holding a $param a run refuses', ({ param, held }) => {
	const settings = { ...EVERYDAY, ...held };

	it('state the rest of the run, and a preset of them reads', () => {
		const body = presetBodyOf(settings);

		expect(presetArgs(body)).not.toHaveProperty(`value.${param}`);
		expect(presetRun(settings, body)).toEqual({ value: expect.anything() });
	});

	it('leave a stored preset reading once it is completed', () => {
		const body = completePresetBody(settings, 'engine: gemini');

		expect(body.split('\n')).toContain('engine: gemini');
		expect(presetArgs(body)).not.toHaveProperty(`value.${param}`);
		expect(presetRun(settings, body)).toEqual({ value: expect.anything() });
	});
});

// A preset stored before an option existed left that option to the settings.
// Completed, it makes the same run, and goes on making it when they change.
describe('completePresetBody', () => {
	it('makes the same run as before over the settings it was completed over', () => {
		const before = valueOrThrow(presetRun(EVERYDAY, LESSON)).apply(
			EVERYDAY,
		);

		const completed = completePresetBody(EVERYDAY, LESSON);

		expect(
			currentRunOptions(
				valueOrThrow(presetRun(EVERYDAY, completed)).apply(EVERYDAY),
			),
		).toEqual(currentRunOptions(before));
	});

	it('states every option, keeping the lines and remarks it had', () => {
		const completed = completePresetBody(EVERYDAY, LESSON);

		expect(completed.startsWith(LESSON)).toBe(true);
		expect(Object.keys(valueOrThrow(presetArgs(completed))).sort()).toEqual(
			[...RUN_PARAMS].sort(),
		);
	});

	it('no longer follows the settings in what it used to leave out', () => {
		const completed = completePresetBody(EVERYDAY, LESSON);
		const later = { ...EVERYDAY, transcriptionWordTimestamps: true };

		expect(
			valueOrThrow(presetRun(later, completed)).apply(later)
				.transcriptionWordTimestamps,
		).toBe(false);
		// The text as it was written follows them, which is what completing
		// it ends.
		expect(
			valueOrThrow(presetRun(later, LESSON)).apply(later)
				.transcriptionWordTimestamps,
		).toBe(true);
	});

	it('takes the model of the engine the preset names, not of the one the settings do', () => {
		const completed = completePresetBody(EVERYDAY, 'engine: gemini');

		expect(valueOrThrow(presetArgs(completed)).model).toBe(
			EVERYDAY.geminiModel,
		);
	});

	it('changes nothing in a preset that is complete', () => {
		const completed = completePresetBody(EVERYDAY, LESSON);

		expect(completePresetBody(EVERYDAY, completed)).toBe(completed);
	});

	it('leaves text that does not read for the user to mend', () => {
		expect(completePresetBody(EVERYDAY, 'speed: fast')).toBe('speed: fast');
		expect(completePresetBody(EVERYDAY, 'cleanup: Lectures')).toBe(
			'cleanup: Lectures',
		);
	});
});

describe('the default preset of a run that offers no pick', () => {
	/**
	 * Everyday settings with a default preset.
	 * @param body - The default preset's text
	 */
	function withDefault(body: string): typeof EVERYDAY {
		return {
			...EVERYDAY,
			profiles: [
				...EVERYDAY.profiles,
				{
					id: 'preset-lesson',
					kind: 'runPreset' as const,
					name: 'Lesson',
					body,
				},
				{
					id: 'preset-lecture',
					kind: 'runPreset' as const,
					name: 'Lecture',
					body: 'language: de',
				},
			],
			selectedProfileIds: {
				...EVERYDAY.selectedProfileIds,
				runPreset: 'preset-lesson',
			},
		};
	}
	const lesson = withDefault('language: pl, uk\ndiarize: on');
	const broken = withDefault('speed: fast');

	it('starts a command line run that names no preset from the default one', () => {
		const run = valueOrThrow(runWithPreset(lesson, {})).apply(lesson);

		expect([run.transcriptionLanguage, run.transcriptionDiarize]).toEqual([
			'pl, uk',
			true,
		]);
	});

	it('lets what was typed win over the default preset', () => {
		const run = valueOrThrow(runWithPreset(lesson, { language: 'de' }));

		expect(run.apply(lesson).transcriptionLanguage).toBe('de');
		expect(run.apply(lesson).transcriptionDiarize).toBe(true);
	});

	it('runs on the general settings for preset=none', () => {
		const run = valueOrThrow(runWithPreset(lesson, { preset: 'none' }));

		expect(run.apply(lesson).transcriptionLanguage).toBe('auto');
		expect(run.presetProblem).toBeNull();
	});

	it('starts from another preset when one is named', () => {
		const run = valueOrThrow(runWithPreset(lesson, { preset: 'lecture' }));

		expect(run.apply(lesson).transcriptionLanguage).toBe('de');
		expect(run.apply(lesson).transcriptionDiarize).toBe(false);
	});

	it('leaves out a default preset that does not read, and says why', () => {
		const run = valueOrThrow(runWithPreset(broken, {}));

		expect(run.apply(broken).transcriptionLanguage).toBe('auto');
		expect(run.presetProblem).toContain(
			'The default preset "Lesson" was not applied',
		);
		expect(run.presetProblem).toContain('is not an option of a run');
	});

	// A preset that does not read is one presetRun refuses: a line that is
	// no option, and a line whose value its option refuses. Both must be
	// left out alike by every run that starts from the default preset.
	it.each([
		['a line that is no option', 'speed: fast'],
		['a value its option refuses', 'diarize: maybe'],
		['a profile nobody saved', 'cleanup: Lectures'],
	])(
		'leaves out a default preset with %s in every run, in the same words',
		(_case, body) => {
			const settings = withDefault(body);

			const run = valueOrThrow(runWithPreset(settings, {}));
			const { problem } = settingsWithDefaultPreset(settings);

			expect(run.apply(settings).transcriptionLanguage).toBe('auto');
			expect(run.presetProblem).toContain(
				'The default preset "Lesson" was not applied',
			);
			expect(problem).toBe(run.presetProblem);
		},
	);

	it('still refuses a named preset that does not read', () => {
		expect(runWithPreset(broken, { preset: 'lesson' })).toEqual({
			refusal: expect.stringContaining('is not an option of a run'),
		});
	});

	it('makes the run the dialog opens on, for the queue and the structuring', () => {
		const { settings, problem } = settingsWithDefaultPreset(lesson);
		const typed = valueOrThrow(runWithPreset(lesson, {})).apply(lesson);

		expect(problem).toBeNull();
		expect(currentRunOptions(settings)).toEqual(currentRunOptions(typed));
	});

	it('runs the queue and the structuring on the general settings when the default preset does not read', () => {
		const { settings, problem } = settingsWithDefaultPreset(broken);

		expect(settings.transcriptionLanguage).toBe('auto');
		expect(problem).toContain(
			'The default preset "Lesson" was not applied',
		);
	});

	it('leaves the settings as they are when no preset is the default', () => {
		expect(settingsWithDefaultPreset(EVERYDAY)).toEqual({
			settings: { ...EVERYDAY, selectedProfileIds: expect.anything() },
			problem: null,
		});
	});
});
