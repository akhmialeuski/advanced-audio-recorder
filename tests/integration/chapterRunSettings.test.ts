/**
 * Tests for the choices one chapter generation is made with: what a typed
 * profile, engine and model become in the run's settings, what is refused,
 * and how the run's choices become the stored defaults.
 * @module tests/integration/chapterRunSettings.test
 */

import {
	applyChapterRunChoices,
	commitChapterRunSettings,
} from 'src/chapters/chapterRunSettings';
import { LLM_PROVIDER_IDS } from 'src/constants';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { jobLlmVendor, LlmJobId } from 'src/transcription/llm/vendors';
import {
	createProfile,
	ProfileKindId,
	selectedProfileId,
} from 'src/settings/profiles';

/** Settings with one chapter profile, as a fresh vault plus a lecture one. */
function createSut(): ReturnType<typeof mergeSettings> {
	const settings = mergeSettings({});
	settings.profiles = [
		...settings.profiles,
		createProfile(ProfileKindId.ChapterPrompt, 'Lecture'),
	];
	return settings;
}

/** The model the chapter job runs on. */
const chapterModel = (settings: ReturnType<typeof mergeSettings>): string =>
	jobLlmVendor(settings, LlmJobId.AutoChapters).settings.model(settings);

/** The chapter fields a preset sets in these tests. */
const PRESET_FIELDS = [
	'chaptersLlmProvider',
	'llmAnthropicModel',
	'llmMistralModel',
] as const;

/**
 * The given chapter fields of some settings.
 * @param settings - The settings
 * @param fields - The fields to read
 */
const pick = (
	settings: ReturnType<typeof mergeSettings>,
	fields: readonly (typeof PRESET_FIELDS)[number][],
): Record<string, string> =>
	Object.fromEntries(fields.map((field) => [field, settings[field]]));

/**
 * The model at a place in an engine's list.
 * @param settings - The settings whose lists are read
 * @param engine - The engine
 * @param at - The place in its list
 */
function modelOf(
	settings: ReturnType<typeof mergeSettings>,
	engine: string,
	at: number,
): string {
	const probe = { ...settings };
	applyChapterRunChoices(probe, { llm: engine });
	return jobLlmVendor(probe, LlmJobId.AutoChapters).settings.models(probe)[
		at
	] as string;
}

/**
 * Where a run starts under a default preset that runs chapters on Anthropic
 * and gives Anthropic and Mistral models of its own.
 * @param general - The general settings
 */
function presetStart(
	general: ReturnType<typeof mergeSettings>,
): ReturnType<typeof mergeSettings> {
	const start = { ...general };
	for (const engine of [
		LLM_PROVIDER_IDS.MISTRAL,
		LLM_PROVIDER_IDS.ANTHROPIC,
	]) {
		applyChapterRunChoices(start, {
			llm: engine,
			model: modelOf(start, engine, 1),
		});
	}
	return start;
}

describe('applying typed choices to a run', () => {
	it('picks the profile by its name, whatever the case', () => {
		const run = createSut();

		expect(applyChapterRunChoices(run, { profile: 'LECTURE' })).toBeNull();

		expect(selectedProfileId(run, ProfileKindId.ChapterPrompt)).toBe(
			run.profiles.find(
				(profile) =>
					profile.kind === ProfileKindId.ChapterPrompt &&
					profile.name === 'Lecture',
			)?.id,
		);
	});

	it('picks no profile with none', () => {
		const run = createSut();

		applyChapterRunChoices(run, { profile: 'none' });

		expect(selectedProfileId(run, ProfileKindId.ChapterPrompt)).toBe('');
	});

	it('switches the engine', () => {
		const run = createSut();

		expect(
			applyChapterRunChoices(run, { llm: LLM_PROVIDER_IDS.ANTHROPIC }),
		).toBeNull();

		expect(run.chaptersLlmProvider).toBe(LLM_PROVIDER_IDS.ANTHROPIC);
	});

	it('switches the model within the engine it switched to', () => {
		const run = createSut();
		const switched = createSut();
		applyChapterRunChoices(switched, { llm: LLM_PROVIDER_IDS.ANTHROPIC });
		const model = jobLlmVendor(
			switched,
			LlmJobId.AutoChapters,
		).settings.models(switched)[1] as string;

		expect(
			applyChapterRunChoices(run, {
				llm: LLM_PROVIDER_IDS.ANTHROPIC,
				model,
			}),
		).toBeNull();

		expect(chapterModel(run)).toBe(model);
	});

	it('changes nothing with nothing typed', () => {
		const run = createSut();
		const before = JSON.stringify(run);

		applyChapterRunChoices(run, {});

		expect(JSON.stringify(run)).toBe(before);
	});

	it.each([
		{
			name: 'a profile nobody made',
			choices: { profile: 'Podcast' },
			refusal:
				/^No profile named "Podcast"\. The ones to choose from: none, /,
		},
		{
			name: 'an engine that answers no prompts',
			choices: { llm: 'whisper' },
			refusal: /^llm=whisper is not one of: openai-compatible, /,
		},
		{
			name: 'a model the engine does not list',
			choices: { model: 'no-such-model' },
			refusal: /^model=no-such-model is not in the .* model list: /,
		},
	])('refuses $name', ({ choices, refusal }) => {
		expect(applyChapterRunChoices(createSut(), choices)).toMatch(refusal);
	});
});

describe('making a run the default', () => {
	it('writes the engine, its model and the profile into the settings', () => {
		const live = createSut();
		const run = createSut();
		applyChapterRunChoices(run, {
			llm: LLM_PROVIDER_IDS.ANTHROPIC,
			profile: 'none',
		});

		commitChapterRunSettings(live, createSut(), run);

		expect(live.chaptersLlmProvider).toBe(LLM_PROVIDER_IDS.ANTHROPIC);
		expect(chapterModel(live)).toBe(chapterModel(run));
		expect(selectedProfileId(live, ProfileKindId.ChapterPrompt)).toBe('');
	});

	// A run starts from the default preset, so its copy holds the preset's
	// choices too. Those are the preset's, and the general settings keep
	// their own: only what was changed for the run becomes the default.
	it('keeps what the run started from out of the settings, and writes only what changed', () => {
		const live = createSut();
		const general = { ...live };
		const start = { ...live };
		applyChapterRunChoices(start, { llm: LLM_PROVIDER_IDS.ANTHROPIC });
		const run = { ...start };
		applyChapterRunChoices(run, { profile: 'lecture' });

		commitChapterRunSettings(live, start, run);

		expect(live.chaptersLlmProvider).toBe(general.chaptersLlmProvider);
		expect(chapterModel(live)).toBe(chapterModel(general));
		expect(selectedProfileId(live, ProfileKindId.ChapterPrompt)).toBe(
			selectedProfileId(run, ProfileKindId.ChapterPrompt),
		);
	});

	// Under a default preset the run starts on the preset's engine with the
	// preset's models. Each choice the run changed is committed on its own,
	// and nothing the run kept from the preset reaches the general settings.
	it.each([
		{
			name: 'only the model',
			choices: { model: 2 },
			written: { llmAnthropicModel: 2 },
		},
		{
			name: 'only the engine, to one the preset gave a model',
			choices: { llm: LLM_PROVIDER_IDS.MISTRAL },
			written: { chaptersLlmProvider: LLM_PROVIDER_IDS.MISTRAL },
		},
		{
			name: 'the engine and its model',
			choices: { llm: LLM_PROVIDER_IDS.MISTRAL, model: 2 },
			written: {
				chaptersLlmProvider: LLM_PROVIDER_IDS.MISTRAL,
				llmMistralModel: 2,
			},
		},
		{ name: 'nothing', choices: {}, written: {} },
	])(
		'commits $name and keeps the rest of the preset out',
		({ choices, written }) => {
			const live = createSut();
			// A third model, apart from the default and the preset's own.
			live.llmMistralModels = [
				...live.llmMistralModels,
				'mistral-of-the-user',
			];

			const start = presetStart(live);
			const run = { ...start };
			const engine = choices.llm ?? start.chaptersLlmProvider;
			applyChapterRunChoices(run, {
				llm: engine,
				...(choices.model === undefined
					? {}
					: { model: modelOf(run, engine, choices.model) }),
			});

			const expected: Record<string, string> = Object.fromEntries(
				Object.entries(written).map(([field, value]) => [
					field,
					typeof value === 'number'
						? modelOf(run, engine, value)
						: value,
				]),
			);

			const general = { ...live };

			commitChapterRunSettings(live, start, run);

			expect(pick(live, PRESET_FIELDS)).toEqual({
				...pick(general, PRESET_FIELDS),
				...expected,
			});
		},
	);
});
