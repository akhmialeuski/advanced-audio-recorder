/**
 * A transcription preset as the form its page shows.
 *
 * A preset is a list of the options of a run, and the tables in
 * {@link module:transcription/runOptionTables} say what each option is: a
 * switch, a choice among values, a profile by name, a model of an engine, a
 * line of text, a number, and what every row of it is called. This module
 * turns those tables into the rows of a page - one per option, under the
 * heading its block of the settings has - so the form offers exactly what a
 * run reads, under the names the settings and the dialog give the same
 * options, and an option added to a table is a row here once it is given a
 * place in {@link LAYOUT}.
 *
 * Nothing here draws a row or stores a value. A row is described, with the
 * value the preset has for it, and the settings tab binds it to the preset's
 * text.
 * @module settings/presetForm
 */

import type { AudioRecorderSettings } from './settingsSchema';
import { NO_PROFILE_NAME, profilesOfKind } from './profiles';
import { profileKind } from './profileKinds';
import {
	CHOICES,
	LANGUAGE,
	LANGUAGE_PARAM,
	MODELS,
	type ModelOption,
	NUMBERS,
	optionLabel,
	POSTPROCESS_PARAM,
	PROFILES,
	SWITCHES,
	TASK_PARAM,
	TEMPLATE_PARAM,
	TEXTS,
} from '../transcription/runOptionTables';
import { retirementMessage, retirementOf } from '../providers/modelRetirements';
import { statedEngine } from '../transcription/engineModels';
import { isRefusal } from '../utils/refusal';

/** How a row of the form is edited. */
export const PresetControl = {
	Toggle: 'toggle',
	Dropdown: 'dropdown',
	Text: 'text',
	Number: 'number',
} as const;

/** One way a row is edited (derived from {@link PresetControl}). */
export type PresetControl = (typeof PresetControl)[keyof typeof PresetControl];

/** One option of a preset, as a row. */
export interface PresetField {
	/** The parameter the row reads and writes. */
	readonly param: string;
	/** The row's label. */
	readonly name: string;
	/** What the row says under its label. */
	readonly desc: string;
	readonly control: PresetControl;
	/** A dropdown's values with their labels, in the order offered. */
	readonly options: Readonly<Record<string, string>>;
	/** What a text field shows while empty. */
	readonly placeholder: string;
	/**
	 * What to type instead of a text the option does not take, or undefined
	 * when it takes it. Absent for a row that takes anything it can show.
	 */
	readonly validate?: (value: string) => string | undefined;
	/** A number's bounds and step. */
	readonly min: number;
	readonly max: number;
	readonly step: number;
	/**
	 * Whether the row is shown. False only for the model of an engine that
	 * has none to choose, where the preset states no model.
	 */
	readonly shown: boolean;
	/**
	 * Whether the row only shows its value: the preset's options are kept in
	 * a template file, and edited there.
	 */
	readonly readOnly?: boolean;
}

/** The rows under one heading. */
export interface PresetFieldGroup {
	readonly heading: string;
	readonly fields: readonly PresetField[];
}

/**
 * Where an option stands in the form, and what its row says beyond its name.
 * The name is the option's own, read where the option is declared.
 */
interface Placement {
	readonly param: string;
	readonly desc?: string;
}

/** A heading and the options under it, in order. */
interface LayoutGroup {
	readonly heading: string;
	readonly rows: readonly Placement[];
}

/**
 * Every option of a run, placed. The headings are those the same settings
 * carry on their own pages, so a preset reads as those pages do.
 */
export const LAYOUT: readonly LayoutGroup[] = [
	{
		heading: 'Recognition',
		rows: [
			{ param: 'engine' },
			{
				param: 'model',
				desc: 'One of the models listed for this engine under Engines.',
			},
			{ param: LANGUAGE_PARAM },
			{ param: 'toenglish' },
			{ param: 'diarize' },
			{ param: 'participants' },
			{ param: 'words' },
		],
	},
	{
		heading: 'Advanced',
		rows: [
			{
				param: 'advanced',
				desc: 'The dictionary and the two-pass mode apply only while this is on.',
			},
			{ param: 'dictionary' },
			{ param: 'twopass' },
			{ param: 'agentsllm' },
			{ param: 'agentsmodel' },
			{ param: 'safeguard' },
		],
	},
	{
		heading: 'Transcript output',
		rows: [
			{ param: 'destination' },
			{ param: 'format' },
			{ param: 'heading' },
			{ param: 'timestamps' },
			{ param: 'links' },
			{ param: 'speakers' },
			{ param: 'merge' },
		],
	},
	{
		heading: 'LLM post-processing',
		rows: [
			{ param: POSTPROCESS_PARAM },
			{ param: 'llm' },
			{ param: 'llmmodel' },
			{ param: TASK_PARAM },
			{
				param: 'cleanup',
				desc: 'Each task keeps its own profile, so the task can be changed for one run in the dialog.',
			},
			{ param: 'summary' },
			{ param: 'translation' },
			{ param: 'target' },
			{ param: 'instruction' },
			{
				param: TEMPLATE_PARAM,
				desc: "Used when the note's own property, tag or folder names no template.",
			},
			{ param: 'output' },
			{ param: 'taskstyle' },
		],
	},
	{
		heading: 'Chapters',
		rows: [
			{
				param: 'chapters',
				desc: 'Applies while Auto chapters is on in the settings.',
			},
			{ param: 'chaptersllm' },
			{ param: 'chaptersmodel' },
			{ param: 'guidance' },
		],
	},
];

/** What a field has when its kind of control does not use a property. */
const BLANK = {
	options: {},
	placeholder: '',
	min: 0,
	max: 0,
	step: 0,
	shown: true,
} as const;

/** The part of a field its option decides; the placement gives the rest. */
type FieldShape = Omit<PresetField, 'param' | 'name' | 'desc'>;

/**
 * A dropdown's options with the value in use among them, so a value the list
 * no longer offers is shown as what it is rather than as another one.
 * @param options - The values offered, with their labels
 * @param value - The value the preset has
 * @param missing - What follows a value the list does not offer
 */
function withValue(
	options: Readonly<Record<string, string>>,
	value: string,
	missing: string,
): Record<string, string> {
	return value === '' || value in options
		? { ...options }
		: { ...options, [value]: `${value} (${missing})` };
}

/**
 * The models a preset can pick for one job: those of the engine it names.
 * @param settings - The plugin's settings, which hold each engine's list
 * @param option - The model parameter
 * @param values - What the preset has for each option
 */
function modelShape(
	settings: AudioRecorderSettings,
	option: ModelOption,
	values: Readonly<Record<string, string>>,
): FieldShape {
	const named = statedEngine(option, settings, values);
	const models = isRefusal(named) ? null : named.value.engine?.models;
	if (!models) {
		return { ...BLANK, control: PresetControl.Dropdown, shown: false };
	}
	const listed = Object.fromEntries(
		models.models(settings).map((id) => [id, id]),
	);
	return {
		...BLANK,
		control: PresetControl.Dropdown,
		options: withValue(
			listed,
			values[option.param] ?? '',
			'not in the list',
		),
	};
}

/**
 * What a row says, from the sentences that apply to it.
 * @param sentences - The sentences, empty or undefined where one does not
 */
export function joinSentences(...sentences: (string | undefined)[]): string {
	return sentences.filter(Boolean).join(' ');
}

/**
 * When the vendor shuts down the model a row names and what to pick instead,
 * or '' for a model that stays and for any other row.
 * @param settings - The plugin's settings
 * @param param - The row's option
 * @param values - What the preset has for each option
 */
export function modelShutdownNotice(
	settings: AudioRecorderSettings,
	param: string,
	values: Readonly<Record<string, string>>,
): string {
	const option = MODELS.find((model) => model.param === param);
	const named = option ? statedEngine(option, settings, values) : undefined;
	const engine = !named || isRefusal(named) ? undefined : named.value.engine;

	const retirement =
		engine &&
		retirementOf(settings, {
			engine: engine.id,
			model: values[param] ?? '',
			translatesSpeech: false,
		});

	return retirement ? retirementMessage(retirement) : '';
}

/**
 * The profiles a preset can name for one kind, by name, with none first.
 * @param settings - The plugin's settings, which hold the profiles
 * @param param - The profile parameter
 * @param values - What the preset has for each option
 */
function profileShape(
	settings: AudioRecorderSettings,
	param: string,
	values: Readonly<Record<string, string>>,
): FieldShape | undefined {
	const option = PROFILES.find((item) => item.param === param);
	if (!option) {
		return undefined;
	}
	const names = profilesOfKind(settings.profiles, option.kind).map(
		(profile) => profile.name,
	);
	const listed = {
		[NO_PROFILE_NAME]: profileKind(option.kind).noneLabel,
		...Object.fromEntries(names.map((name) => [name, name])),
	};
	return {
		...BLANK,
		control: PresetControl.Dropdown,
		options: withValue(listed, values[param] ?? '', 'no such profile'),
	};
}

/**
 * The shape of an option that is a switch, a choice, a line of text or a
 * number, read from the table that declares it.
 * @param param - The parameter
 */
function plainShape(param: string): FieldShape | undefined {
	if (SWITCHES.some((option) => option.param === param)) {
		return { ...BLANK, control: PresetControl.Toggle };
	}
	const choice = CHOICES.find((option) => option.param === param);
	if (choice) {
		return {
			...BLANK,
			control: PresetControl.Dropdown,
			options: Object.fromEntries(
				choice.options.map((option) => [option.value, option.label]),
			),
		};
	}
	const text = [LANGUAGE, ...TEXTS].find((option) => option.param === param);
	if (text) {
		return {
			...BLANK,
			control: PresetControl.Text,
			placeholder: text.placeholder,
			...(text.reject ? { validate: text.reject } : {}),
		};
	}
	const number = NUMBERS.find((option) => option.param === param);
	return number
		? {
				...BLANK,
				control: PresetControl.Number,
				min: number.min,
				max: number.max,
				step: number.step,
			}
		: undefined;
}

/**
 * The shape of one option's row.
 * @param settings - The plugin's settings
 * @param param - The parameter
 * @param values - What the preset has for each option
 */
function fieldShape(
	settings: AudioRecorderSettings,
	param: string,
	values: Readonly<Record<string, string>>,
): FieldShape {
	const model = MODELS.find((option) => option.param === param);
	const shape = model
		? modelShape(settings, model, values)
		: (profileShape(settings, param, values) ?? plainShape(param));
	if (!shape) {
		throw new Error(`No option of a run is called "${param}"`);
	}
	return shape;
}

/**
 * The name of every row that sets an option of a run. A profile picker is
 * named for its kind of profile; any other option declares its own.
 * @param param - The option's parameter
 * @throws When no option of a run is called that, which is a typo in the code
 */
export function runOptionName(param: string): string {
	const picker = PROFILES.find((option) => option.param === param);
	return picker ? profileKind(picker.kind).selectionName : optionLabel(param);
}

/**
 * The form of a preset: every option of a run as a row, grouped as the
 * settings group them.
 * @param settings - The plugin's settings, which hold the profiles and the
 *   models a row offers
 * @param values - What the preset has for each option
 * @returns The groups, in the order the page shows them
 */
export function presetFieldGroups(
	settings: AudioRecorderSettings,
	values: Readonly<Record<string, string>>,
): PresetFieldGroup[] {
	return LAYOUT.map((group) => ({
		heading: group.heading,
		fields: group.rows.map((row) => ({
			param: row.param,
			name: runOptionName(row.param),
			desc: joinSentences(
				row.desc,
				modelShutdownNotice(settings, row.param, values),
			),
			...fieldShape(settings, row.param, values),
		})),
	}));
}

/**
 * The control of one option, for reading and writing its value.
 * @param param - The parameter
 * @returns How its row is edited, or undefined for no option of a run
 */
export function presetControlOf(param: string): PresetControl | undefined {
	if (MODELS.some((option) => option.param === param)) {
		return PresetControl.Dropdown;
	}
	if (PROFILES.some((option) => option.param === param)) {
		return PresetControl.Dropdown;
	}
	return plainShape(param)?.control;
}
