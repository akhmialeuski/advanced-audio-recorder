/**
 * The options of a transcription run, declared.
 *
 * Each option a run can be stated with is one entry of a table here: the
 * dropdowns, the switches, the profile pickers, the lines of text, the numbers
 * and the models of the run's engines. An entry names its parameter, gives the
 * label every row of it carries, says what it is for, and knows the setting it
 * reads and writes. Everything that states a run is built from these tables -
 * the command line's parameters, a preset's lines, the rows of a preset's
 * form, the rows of the settings and of the dialog that set the same thing -
 * so an option added here reaches all of them, none of them can offer what a
 * run does not read, and no two of them can call one option two names.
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
import { AUTO_LANGUAGE, languageRejection } from './providers/capabilities';

/** What every option of a run declares, whatever its kind. */
export interface RunOption {
	/** The parameter it is stated with on the command line and in a preset. */
	readonly param: string;
	/** The name of every row that sets it: settings, dialog, preset form. */
	readonly label: string;
	/** One line for the help output. */
	readonly description: string;
}

/** An option of a run that is one setting of the plugin's. */
export interface SettingOption extends RunOption {
	/** The setting a run's value goes into. */
	readonly setting: keyof AudioRecorderSettings;
}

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
export interface ChoiceOption extends SettingOption {
	readonly values: readonly string[];
	/** Each value with the label a dropdown shows for it. */
	readonly options: readonly LabeledOption[];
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
 * @param option - The parameter, its label and its line of help
 * @param setting - The setting it sets for the run
 * @param options - The dropdown's options
 */
function choice<K extends ChoiceSetting>(
	option: RunOption,
	setting: K,
	options: readonly LabeledOption<AudioRecorderSettings[K]>[],
): ChoiceOption {
	const { param } = option;
	const values = options.map((item) => item.value);
	return {
		...option,
		setting,
		values,
		options,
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

/** The settings a switch of the dialog sets for one run. */
type SwitchSetting = {
	[K in keyof AudioRecorderSettings]: AudioRecorderSettings[K] extends boolean
		? K
		: never;
}[keyof AudioRecorderSettings];

/** A switch of the dialog, as a parameter. */
export interface SwitchOption extends SettingOption {
	readonly apply: (run: AudioRecorderSettings, on: boolean) => void;
	/** Whether the settings have it on. */
	readonly current: (settings: AudioRecorderSettings) => boolean;
}

/**
 * A switch of the dialog as a parameter, typed by the setting it sets.
 * @param option - The parameter, its label and its line of help
 * @param setting - The setting it sets for the run
 */
function toggle(option: RunOption, setting: SwitchSetting): SwitchOption {
	return {
		...option,
		setting,
		apply: (run, on) => {
			run[setting] = on;
		},
		current: (settings) => settings[setting],
	};
}

/**
 * A profile picker of the dialog, as a parameter. Its label is not declared
 * here: a picker is named for its kind of profile, wherever it is drawn.
 */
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

/** Parameter that switches LLM post-processing on or off. */
export const POSTPROCESS_PARAM = 'postprocess';

/** Parameter of the switch that tells speakers apart. */
export const DIARIZE_PARAM = 'diarize';

/** Parameter of the switch that generates chapters after the run. */
export const CHAPTERS_PARAM = 'chapters';

/** Parameter that names the post-processing task. */
export const TASK_PARAM = 'task';

/** Parameter that names the note template of a run, by its profile's name. */
export const TEMPLATE_PARAM = 'template';

/** The dialog's dropdowns. */
export const CHOICES: readonly ChoiceOption[] = [
	choice(
		{
			param: ENGINE_PARAM,
			label: 'Transcription engine',
			description: 'Transcription engine for this run.',
		},
		'transcriptionProvider',
		TRANSCRIPTION_PROVIDER_OPTIONS,
	),
	choice(
		{
			param: 'destination',
			label: 'Destination',
			description: 'Where the transcript goes.',
		},
		'transcriptDestination',
		TRANSCRIPT_DESTINATION_OPTIONS,
	),
	choice(
		{
			param: 'format',
			label: 'File format',
			description: 'Format of the transcript file.',
		},
		'transcriptFileFormat',
		TRANSCRIPT_FILE_FORMAT_OPTIONS,
	),
	choice(
		{
			param: TASK_PARAM,
			label: 'Post-processing task',
			description: 'LLM post-processing task.',
		},
		'llmPostProcessTask',
		LLM_TASK_OPTIONS,
	),
	choice(
		{
			param: 'output',
			label: 'Template output',
			description: "Where a note template's note goes.",
		},
		'llmTemplateOutput',
		TEMPLATE_OUTPUT_OPTIONS,
	),
	choice(
		{
			param: 'taskstyle',
			label: 'Task style',
			description:
				'How a tasks part of a note template writes who does it and by when.',
		},
		'llmTemplateTaskStyle',
		TASK_STYLE_OPTIONS,
	),
	choice(
		{
			param: LLM_ENGINE_PARAM,
			label: 'Post-processing engine',
			description: 'Engine that writes the post-processed transcript.',
		},
		'llmProvider',
		LLM_PROVIDER_OPTIONS,
	),
	choice(
		{
			param: CHAPTERS_ENGINE_PARAM,
			label: 'Chapters engine',
			description: 'Engine that divides the transcript into chapters.',
		},
		'chaptersLlmProvider',
		LLM_PROVIDER_OPTIONS,
	),
	choice(
		{
			param: AGENTS_ENGINE_PARAM,
			label: 'Context agents engine',
			description: 'Engine the context agents of a two-pass run call.',
		},
		'advancedLlmProvider',
		LLM_PROVIDER_OPTIONS,
	),
];

/** The dialog's switches. */
export const SWITCHES: readonly SwitchOption[] = [
	toggle(
		{
			param: DIARIZE_PARAM,
			label: 'Speaker diarization',
			description: 'Speaker diarization.',
		},
		'transcriptionDiarize',
	),
	toggle(
		{
			param: 'toenglish',
			label: 'Translate speech to English',
			description:
				'Translate the speech into English while transcribing.',
		},
		'transcriptionTranslateToEnglish',
	),
	toggle(
		{
			param: 'words',
			label: 'Word-level timestamps',
			description: 'Word-level timestamps.',
		},
		'transcriptionWordTimestamps',
	),
	toggle(
		{
			param: 'advanced',
			label: 'Advanced settings',
			description: 'Advanced settings: the dictionary and two-pass mode.',
		},
		'transcriptionAdvancedSettingsEnabled',
	),
	toggle(
		{
			param: 'twopass',
			label: 'Advanced two-pass transcription',
			description: 'Advanced two-pass transcription.',
		},
		'transcriptionAdvancedEnabled',
	),
	toggle(
		{
			param: 'timestamps',
			label: 'Include timestamps',
			description: 'Timestamps in the transcript written into the note.',
		},
		'transcriptIncludeTimestamps',
	),
	toggle(
		{
			param: 'links',
			label: 'Timestamps as player links',
			description: 'Timestamps written as links that move the player.',
		},
		'transcriptTimestampLinks',
	),
	toggle(
		{
			param: 'speakers',
			label: 'Include speakers',
			description:
				'Speaker names in the transcript written into the note.',
		},
		'transcriptIncludeSpeakers',
	),
	toggle(
		{
			param: 'merge',
			label: 'Merge speaker turns',
			description: 'Consecutive turns of one speaker merged into one.',
		},
		'transcriptMergeConsecutiveSpeaker',
	),
	toggle(
		{
			param: POSTPROCESS_PARAM,
			label: 'LLM post-processing',
			description: 'LLM post-processing.',
		},
		'llmPostProcessEnabled',
	),
	toggle(
		{
			param: CHAPTERS_PARAM,
			label: 'Generate chapters after transcription',
			description: 'Generate chapters after transcribing.',
		},
		'transcriptionAutoChaptersOnTranscribe',
	),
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
		param: TEMPLATE_PARAM,
		kind: ProfileKindId.LlmTemplate,
		description: 'Note template profile, by name, or none.',
	},
];

/** Parameter that names the model of the run's engine. */
export const MODEL_PARAM = 'model';

/** The settings a line of text sets for one run. */
type TextSetting =
	| 'transcriptionLanguage'
	| 'transcriptHeading'
	| 'llmTranslateTargetLanguage';

/** A line of text the settings hold, as a parameter. */
export interface TextOption extends SettingOption {
	/** What the field shows while it is empty. */
	readonly placeholder: string;
	/**
	 * What to type instead of a value the option does not take, or undefined
	 * when it takes it. Absent for an option that takes any text.
	 */
	readonly reject?: (text: string) => string | undefined;
	readonly apply: (run: AudioRecorderSettings, text: string) => void;
	readonly current: (settings: AudioRecorderSettings) => string;
}

/**
 * A line of text as a parameter, typed by the setting it sets.
 * @param option - The parameter, its label, its help and what it takes
 * @param setting - The setting it sets for the run
 */
function textOption(
	option: Omit<TextOption, 'setting' | 'apply' | 'current'>,
	setting: TextSetting,
): TextOption {
	return {
		...option,
		setting,
		apply: (run, text) => {
			run[setting] = text;
		},
		current: (settings) => settings[setting],
	};
}

/** The language, or the languages, of the run. Never stated empty. */
export const LANGUAGE: TextOption = textOption(
	{
		param: LANGUAGE_PARAM,
		label: 'Language',
		description: 'Language of the recording, or auto.',
		placeholder: AUTO_LANGUAGE,
		reject: languageRejection,
	},
	'transcriptionLanguage',
);

/** The lines of text a run may state, each of them possibly empty. */
export const TEXTS: readonly TextOption[] = [
	textOption(
		{
			param: 'heading',
			label: 'Note heading',
			description:
				'Heading the transcript is inserted under in the note.',
			placeholder: '',
		},
		'transcriptHeading',
	),
	textOption(
		{
			param: 'target',
			label: 'Translate into',
			description: 'Language the translation task writes in.',
			placeholder: 'English',
		},
		'llmTranslateTargetLanguage',
	),
];

/** A number the settings hold, as a parameter. */
export interface NumberOption extends SettingOption {
	readonly min: number;
	readonly max: number;
	readonly apply: (run: AudioRecorderSettings, value: number) => void;
	readonly current: (settings: AudioRecorderSettings) => number;
}

/** The numbers a run may state. */
export const NUMBERS: readonly NumberOption[] = [
	{
		param: 'safeguard',
		label: 'Second-pass length safeguard',
		description:
			'Smallest share of the first pass a two-pass second pass must keep.',
		setting: 'advancedSecondPassMinRatio',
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
export interface ModelOption extends RunOption {
	/** The parameter naming the engine this is the model of. */
	readonly engineParam: string;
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
		label: 'Transcription model',
		engineParam: ENGINE_PARAM,
		description: 'Model of the engine the run transcribes with.',
		engine: transcriptionEngine,
	},
	{
		param: 'llmmodel',
		label: 'Post-processing model',
		engineParam: LLM_ENGINE_PARAM,
		description: 'Model of the post-processing engine.',
		engine: llmEngine,
	},
	{
		param: 'chaptersmodel',
		label: 'Chapters model',
		engineParam: CHAPTERS_ENGINE_PARAM,
		description: 'Model of the chapters engine.',
		engine: llmEngine,
	},
	{
		param: 'agentsmodel',
		label: 'Context agents model',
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

/** Every option of a run that declares its own label: all but the profiles. */
export const LABELED_OPTIONS: readonly RunOption[] = [
	LANGUAGE,
	...MODELS,
	...CHOICES,
	...SWITCHES,
	...TEXTS,
	...NUMBERS,
];

/**
 * The label of an option that declares one.
 * @param param - The option's parameter
 * @returns Its label, or undefined for a profile picker or no option at all
 */
export function declaredLabel(param: string): string | undefined {
	return LABELED_OPTIONS.find((option) => option.param === param)?.label;
}

/**
 * The label of an option, for a row that sets it.
 * @param param - The option's parameter, one that declares a label
 * @throws When no such option declares a label, which is a typo in the code
 */
export function optionLabel(param: string): string {
	const label = declaredLabel(param);
	if (label === undefined) {
		throw new Error(`No option of a run labelled "${param}"`);
	}
	return label;
}

/** Every parameter a run can be stated with, in the order the help lists them. */
export const RUN_PARAMS: readonly string[] = [
	...LABELED_OPTIONS,
	...PROFILES,
].map((option) => option.param);

/** The parameters whose value may be stated empty. */
export const EMPTY_PARAMS: ReadonlySet<string> = new Set(
	TEXTS.map((option) => option.param),
);
