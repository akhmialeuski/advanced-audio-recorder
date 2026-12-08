/**
 * The options of a transcription run, declared.
 *
 * Each option a run can be stated with is one entry of a table here: the
 * dropdowns, the switches, the profile pickers, the lines of text, the numbers
 * and the models of the run's engines. An entry names its parameter, says what
 * it is for, and knows the setting it reads and writes. Everything that states
 * a run in words is built from these tables - the command line's parameters,
 * a preset's lines, the rows of a preset's form - so an option added here
 * reaches all of them, and none of them can offer what a run does not read.
 * @module transcription/runOptionTables
 */

import type { CliData } from 'obsidian';
import type {
	AudioRecorderSettings,
	LlmProviderId,
	TranscriptionProviderId,
} from '../settings/settingsSchema';
import { ProfileKindId } from '../settings/profiles';
import {
	LLM_PROVIDER_OPTIONS,
	LLM_TASK_OPTIONS,
	TASK_STYLE_OPTIONS,
	TEMPLATE_OUTPUT_OPTIONS,
	TRANSCRIPT_DESTINATION_OPTIONS,
	TRANSCRIPT_FILE_FORMAT_OPTIONS,
	TRANSCRIPTION_PROVIDER_OPTIONS,
	type LabeledOption,
} from '../settings/labels';
import { cliChoice } from '../obsidian/cliArgs';
import {
	engineOfTranscription,
	type EngineDescriptor,
	vendorEngine,
} from '../providers/providers';
import {
	MAX_ADVANCED_SECOND_PASS_MIN_RATIO,
	MIN_ADVANCED_SECOND_PASS_MIN_RATIO,
} from '../constants';
import { isRefusal, type Refusable } from '../utils/refusal';

/** The settings a dropdown of the dialog sets for one run. */
type ChoiceSetting =
	| 'transcriptionProvider'
	| 'transcriptDestination'
	| 'transcriptFileFormat'
	| 'llmPostProcessTask'
	| 'llmTemplateOutput'
	| 'llmTemplateTaskStyle'
	| 'llmProvider'
	| 'chaptersLlmProvider'
	| 'advancedLlmProvider';

/** A dropdown of the dialog, as a parameter. */
export interface ChoiceOption {
	readonly param: string;
	readonly values: readonly string[];
	/** Each value with the label a dropdown shows for it. */
	readonly options: readonly LabeledOption[];
	readonly description: string;
	/**
	 * Reads the parameter and, when it was given, sets the run to it.
	 * @returns The change to make, null when not given, or the refusal
	 */
	readonly read: (
		args: CliData,
	) => Refusable<((run: AudioRecorderSettings) => void) | null>;
	/** What the settings hold for it, as it would be typed. */
	readonly current: (settings: AudioRecorderSettings) => string;
}

/**
 * A dropdown of the dialog as a parameter, typed by the setting it sets, so
 * a value the command line accepts is one the setting can hold.
 * @param param - The parameter name
 * @param setting - The setting it sets for the run
 * @param options - The dropdown's options
 * @param description - One line for the help output
 */
function choice<K extends ChoiceSetting>(
	param: string,
	setting: K,
	options: readonly LabeledOption<AudioRecorderSettings[K]>[],
	description: string,
): ChoiceOption {
	const values = options.map((option) => option.value);
	return {
		param,
		values,
		options,
		description,
		current: (settings) => settings[setting],
		read: (args) => {
			const read = cliChoice(args, param, values);
			if (isRefusal(read)) {
				return read;
			}
			const { value } = read;
			return {
				value:
					value === null
						? null
						: (run: AudioRecorderSettings): void => {
								run[setting] = value;
							},
			};
		},
	};
}

/** A switch of the dialog, as a parameter. */
export interface SwitchOption {
	readonly param: string;
	readonly description: string;
	readonly apply: (run: AudioRecorderSettings, on: boolean) => void;
	/** Whether the settings have it on. */
	readonly current: (settings: AudioRecorderSettings) => boolean;
}

/** A profile picker of the dialog, as a parameter. */
export interface ProfileOption {
	readonly param: string;
	readonly kind: ProfileKindId;
	readonly description: string;
}

/** Parameter that names the language, or the languages, of the run. */
export const LANGUAGE_PARAM = 'language';

/** Parameter that names the engine of the run. */
export const ENGINE_PARAM = 'engine';

/** Parameter that names the engine post-processing calls. */
export const LLM_ENGINE_PARAM = 'llm';

/** Parameter that names the engine that divides a transcript into chapters. */
export const CHAPTERS_ENGINE_PARAM = 'chaptersllm';

/** Parameter that names the engine the context agents of a two-pass run call. */
export const AGENTS_ENGINE_PARAM = 'agentsllm';

/** The dialog's dropdowns. */
export const CHOICES: readonly ChoiceOption[] = [
	choice(
		ENGINE_PARAM,
		'transcriptionProvider',
		TRANSCRIPTION_PROVIDER_OPTIONS,
		'Transcription engine for this run.',
	),
	choice(
		'destination',
		'transcriptDestination',
		TRANSCRIPT_DESTINATION_OPTIONS,
		'Where the transcript goes.',
	),
	choice(
		'format',
		'transcriptFileFormat',
		TRANSCRIPT_FILE_FORMAT_OPTIONS,
		'Format of the transcript file.',
	),
	choice(
		'task',
		'llmPostProcessTask',
		LLM_TASK_OPTIONS,
		'LLM post-processing task.',
	),
	choice(
		'output',
		'llmTemplateOutput',
		TEMPLATE_OUTPUT_OPTIONS,
		"Where a note template's note goes.",
	),
	choice(
		'taskstyle',
		'llmTemplateTaskStyle',
		TASK_STYLE_OPTIONS,
		'How a tasks part of a note template writes who does it and by when.',
	),
	choice(
		LLM_ENGINE_PARAM,
		'llmProvider',
		LLM_PROVIDER_OPTIONS,
		'Engine that writes the post-processed transcript.',
	),
	choice(
		CHAPTERS_ENGINE_PARAM,
		'chaptersLlmProvider',
		LLM_PROVIDER_OPTIONS,
		'Engine that divides the transcript into chapters.',
	),
	choice(
		AGENTS_ENGINE_PARAM,
		'advancedLlmProvider',
		LLM_PROVIDER_OPTIONS,
		'Engine the context agents of a two-pass run call.',
	),
];

/** The dialog's switches. */
export const SWITCHES: readonly SwitchOption[] = [
	{
		param: 'diarize',
		description: 'Speaker diarization.',
		apply: (run, on) => {
			run.transcriptionDiarize = on;
		},
		current: (settings) => settings.transcriptionDiarize,
	},
	{
		param: 'toenglish',
		description: 'Translate the speech into English while transcribing.',
		apply: (run, on) => {
			run.transcriptionTranslateToEnglish = on;
		},
		current: (settings) => settings.transcriptionTranslateToEnglish,
	},
	{
		param: 'words',
		description: 'Word-level timestamps.',
		apply: (run, on) => {
			run.transcriptionWordTimestamps = on;
		},
		current: (settings) => settings.transcriptionWordTimestamps,
	},
	{
		param: 'advanced',
		description: 'Advanced settings: the dictionary and two-pass mode.',
		apply: (run, on) => {
			run.transcriptionAdvancedSettingsEnabled = on;
		},
		current: (settings) => settings.transcriptionAdvancedSettingsEnabled,
	},
	{
		param: 'twopass',
		description: 'Advanced two-pass transcription.',
		apply: (run, on) => {
			run.transcriptionAdvancedEnabled = on;
		},
		current: (settings) => settings.transcriptionAdvancedEnabled,
	},
	{
		param: 'timestamps',
		description: 'Timestamps in the transcript written into the note.',
		apply: (run, on) => {
			run.transcriptIncludeTimestamps = on;
		},
		current: (settings) => settings.transcriptIncludeTimestamps,
	},
	{
		param: 'links',
		description: 'Timestamps written as links that move the player.',
		apply: (run, on) => {
			run.transcriptTimestampLinks = on;
		},
		current: (settings) => settings.transcriptTimestampLinks,
	},
	{
		param: 'speakers',
		description: 'Speaker names in the transcript written into the note.',
		apply: (run, on) => {
			run.transcriptIncludeSpeakers = on;
		},
		current: (settings) => settings.transcriptIncludeSpeakers,
	},
	{
		param: 'merge',
		description: 'Consecutive turns of one speaker merged into one.',
		apply: (run, on) => {
			run.transcriptMergeConsecutiveSpeaker = on;
		},
		current: (settings) => settings.transcriptMergeConsecutiveSpeaker,
	},
	{
		param: 'postprocess',
		description: 'LLM post-processing.',
		apply: (run, on) => {
			run.llmPostProcessEnabled = on;
		},
		current: (settings) => settings.llmPostProcessEnabled,
	},
	{
		param: 'chapters',
		description: 'Generate chapters after transcribing.',
		apply: (run, on) => {
			run.transcriptionAutoChaptersOnTranscribe = on;
		},
		current: (settings) => settings.transcriptionAutoChaptersOnTranscribe,
	},
];

/** The dialog's profile pickers. */
export const PROFILES: readonly ProfileOption[] = [
	{
		param: 'participants',
		kind: ProfileKindId.Participants,
		description: 'Participant profile, by name, or none.',
	},
	{
		param: 'dictionary',
		kind: ProfileKindId.Dictionary,
		description: 'Dictionary profile, by name, or none.',
	},
	{
		param: 'guidance',
		kind: ProfileKindId.ChapterPrompt,
		description: 'Chapter guidance profile, by name, or none.',
	},
	{
		param: 'cleanup',
		kind: ProfileKindId.LlmCleanup,
		description: 'Cleanup prompt profile, by name, or none.',
	},
	{
		param: 'summary',
		kind: ProfileKindId.LlmSummary,
		description: 'Summary prompt profile, by name, or none.',
	},
	{
		param: 'translation',
		kind: ProfileKindId.LlmTranslate,
		description: 'Translation prompt profile, by name, or none.',
	},
	{
		param: 'instruction',
		kind: ProfileKindId.LlmCustom,
		description: 'Custom instruction profile, by name, or none.',
	},
	{
		param: 'template',
		kind: ProfileKindId.LlmTemplate,
		description: 'Note template profile, by name, or none.',
	},
];

/** Parameter that names the model of the run's engine. */
export const MODEL_PARAM = 'model';

/** A line of text the settings hold, as a parameter. It may be empty. */
export interface TextOption {
	readonly param: string;
	readonly description: string;
	/** What the field shows while it is empty. */
	readonly placeholder: string;
	readonly apply: (run: AudioRecorderSettings, text: string) => void;
	readonly current: (settings: AudioRecorderSettings) => string;
}

/** The lines of text a run may state. */
export const TEXTS: readonly TextOption[] = [
	{
		param: 'heading',
		description: 'Heading the transcript is inserted under in the note.',
		placeholder: '',
		apply: (run, text) => {
			run.transcriptHeading = text;
		},
		current: (settings) => settings.transcriptHeading,
	},
	{
		param: 'target',
		description: 'Language the translation task writes in.',
		placeholder: 'English',
		apply: (run, text) => {
			run.llmTranslateTargetLanguage = text;
		},
		current: (settings) => settings.llmTranslateTargetLanguage,
	},
];

/** A number the settings hold, as a parameter. */
export interface NumberOption {
	readonly param: string;
	readonly description: string;
	readonly min: number;
	readonly max: number;
	readonly apply: (run: AudioRecorderSettings, value: number) => void;
	readonly current: (settings: AudioRecorderSettings) => number;
}

/** The numbers a run may state. */
export const NUMBERS: readonly NumberOption[] = [
	{
		param: 'safeguard',
		description:
			'Smallest share of the first pass a two-pass second pass must keep.',
		min: MIN_ADVANCED_SECOND_PASS_MIN_RATIO,
		max: MAX_ADVANCED_SECOND_PASS_MIN_RATIO,
		apply: (run, value) => {
			run.advancedSecondPassMinRatio = value;
		},
		current: (settings) => settings.advancedSecondPassMinRatio,
	},
];

/**
 * The model of one of a run's engines, as a parameter. A model belongs to its
 * engine, and an engine keeps one choice whatever calls it, so two of these
 * that name the same engine name the same model.
 */
export interface ModelOption {
	readonly param: string;
	/** The parameter naming the engine this is the model of. */
	readonly engineParam: string;
	readonly description: string;
	/**
	 * The engine a value of {@link engineParam} names.
	 * @param id - The value, one of that parameter's
	 */
	readonly engine: (id: string) => EngineDescriptor | undefined;
}

/**
 * The engine a transcription id names.
 * @param id - A value of the engine parameter
 */
function transcriptionEngine(id: string): EngineDescriptor | undefined {
	return engineOfTranscription(id as TranscriptionProviderId);
}

/**
 * The engine a vendor id names.
 * @param id - A value of one of the LLM engine parameters
 */
function llmEngine(id: string): EngineDescriptor | undefined {
	return vendorEngine(id as LlmProviderId);
}

/** The models a run may state, in the order they are applied. */
export const MODELS: readonly ModelOption[] = [
	{
		param: MODEL_PARAM,
		engineParam: ENGINE_PARAM,
		description: 'Model of the engine the run transcribes with.',
		engine: transcriptionEngine,
	},
	{
		param: 'llmmodel',
		engineParam: LLM_ENGINE_PARAM,
		description: 'Model of the post-processing engine.',
		engine: llmEngine,
	},
	{
		param: 'chaptersmodel',
		engineParam: CHAPTERS_ENGINE_PARAM,
		description: 'Model of the chapters engine.',
		engine: llmEngine,
	},
	{
		param: 'agentsmodel',
		engineParam: AGENTS_ENGINE_PARAM,
		description: 'Model of the context agents engine.',
		engine: llmEngine,
	},
];

/**
 * The dropdown that names a model's engine.
 * @param option - The model parameter
 */
export function engineChoice(option: ModelOption): ChoiceOption {
	const found = CHOICES.find((item) => item.param === option.engineParam);
	if (!found) {
		throw new Error(`No engine parameter "${option.engineParam}"`);
	}
	return found;
}

/**
 * The engine a model parameter is the model of in a run: the one stated
 * beside it, or the one the settings name.
 * @param option - The model parameter
 * @param live - The settings, read for an engine the arguments leave out
 * @param args - The arguments of the run
 * @returns The engine's id and descriptor, or the refusal of a wrong id
 */
export function statedEngine(
	option: ModelOption,
	live: AudioRecorderSettings,
	args: CliData,
): Refusable<{ id: string; engine: EngineDescriptor | undefined }> {
	const choiceOf = engineChoice(option);
	const typed = cliChoice(args, option.engineParam, choiceOf.values);
	if (isRefusal(typed)) {
		return typed;
	}
	const id = typed.value ?? choiceOf.current(live);
	return { value: { id, engine: option.engine(id) } };
}

/** Every parameter a run can be stated with. */
export const RUN_PARAMS: readonly string[] = [
	LANGUAGE_PARAM,
	...MODELS.map((option) => option.param),
	...CHOICES.map((option) => option.param),
	...SWITCHES.map((option) => option.param),
	...TEXTS.map((option) => option.param),
	...NUMBERS.map((option) => option.param),
	...PROFILES.map((option) => option.param),
];

/** The parameters whose value may be stated empty. */
export const EMPTY_PARAMS: ReadonlySet<string> = new Set(
	TEXTS.map((option) => option.param),
);
