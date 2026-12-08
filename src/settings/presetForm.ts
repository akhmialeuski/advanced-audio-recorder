/**
 * A transcription preset as the form its page shows.
 *
 * A preset is a list of the options of a run, and the tables in
 * {@link module:transcription/runOptions} say what each option is: a switch, a
 * choice among values, a profile by name, a model of an engine, a line of
 * text, a number. This module turns those tables into the rows of a page - one
 * per option, under the heading its block of the settings has - so the form
 * offers exactly what a run reads, and an option added to a table is a row
 * here once it is given a place in {@link LAYOUT}.
 *
 * Nothing here draws a row or stores a value. A row is described, with the
 * value the preset has for it, and the settings tab binds it to the preset's
 * text.
 * @module settings/presetForm
 */

import type { AudioRecorderSettings } from './settingsSchema';
import { NO_PROFILE_NAME, profilesOfKind } from './profiles';
import { ADVANCED_SECOND_PASS_RATIO_STEP } from '../constants';
import {
	CHOICES,
	LANGUAGE_PARAM,
	MODELS,
	type ModelOption,
	NUMBERS,
	PROFILES,
	statedEngine,
	SWITCHES,
	TEXTS,
} from '../transcription/runOptions';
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
	/** A number's bounds and step. */
	readonly min: number;
	readonly max: number;
	readonly step: number;
	/**
	 * Whether the row is shown. False only for the model of an engine that
	 * has none to choose, where the preset states no model.
	 */
	readonly shown: boolean;
}

/** The rows under one heading. */
export interface PresetFieldGroup {
	readonly heading: string;
	readonly fields: readonly PresetField[];
}

/** Where an option stands in the form: its label and what it says. */
interface Placement {
	readonly param: string;
	readonly name: string;
	readonly desc?: string;
}

/** A heading and the options under it, in order. */
interface LayoutGroup {
	readonly heading: string;
	readonly rows: readonly Placement[];
}

/**
 * Every option of a run, placed. The headings and labels are those the same
 * settings carry on their own pages, so a preset reads as those pages do.
 */
export const LAYOUT: readonly LayoutGroup[] = [
	{
		heading: 'Recognition',
		rows: [
			{ param: 'engine', name: 'Engine' },
			{
				param: 'model',
				name: 'Model',
				desc: 'One of the models listed for this engine under Engines.',
			},
			{
				param: LANGUAGE_PARAM,
				name: 'Language',
				desc: 'auto to detect it, an ISO code such as en, or several codes separated by commas, such as pl, uk.',
			},
			{ param: 'toenglish', name: 'Translate speech to English' },
			{ param: 'diarize', name: 'Speaker diarization' },
			{ param: 'participants', name: 'Participant profile' },
			{ param: 'words', name: 'Word-level timestamps' },
		],
	},
	{
		heading: 'Advanced',
		rows: [
			{
				param: 'advanced',
				name: 'Advanced settings',
				desc: 'The dictionary and the two-pass mode apply only while this is on.',
			},
			{ param: 'dictionary', name: 'Dictionary' },
			{ param: 'twopass', name: 'Advanced two-pass transcription' },
			{ param: 'agentsllm', name: 'Context agents engine' },
			{ param: 'agentsmodel', name: 'Context agents model' },
			{ param: 'safeguard', name: 'Second-pass length safeguard' },
		],
	},
	{
		heading: 'Transcript output',
		rows: [
			{ param: 'destination', name: 'Destination' },
			{ param: 'format', name: 'File format' },
			{ param: 'heading', name: 'Note heading' },
			{ param: 'timestamps', name: 'Include timestamps' },
			{ param: 'links', name: 'Timestamps as player links' },
			{ param: 'speakers', name: 'Include speakers' },
			{ param: 'merge', name: 'Merge speaker turns' },
		],
	},
	{
		heading: 'LLM post-processing',
		rows: [
			{ param: 'postprocess', name: 'LLM post-processing' },
			{ param: 'llm', name: 'Post-processing engine' },
			{ param: 'llmmodel', name: 'Post-processing model' },
			{ param: 'task', name: 'Task' },
			{
				param: 'cleanup',
				name: 'Cleanup prompt profile',
				desc: 'Each task keeps its own profile, so the task can be changed for one run in the dialog.',
			},
			{ param: 'summary', name: 'Summary prompt profile' },
			{ param: 'translation', name: 'Translation prompt profile' },
			{ param: 'target', name: 'Translate into' },
			{ param: 'instruction', name: 'Custom instruction profile' },
			{
				param: 'template',
				name: 'Note template',
				desc: "Used when the note's own property, tag or folder names no template.",
			},
			{ param: 'output', name: 'Template output' },
			{ param: 'taskstyle', name: 'Task style' },
		],
	},
	{
		heading: 'Chapters',
		rows: [
			{
				param: 'chapters',
				name: 'Generate chapters after transcription',
				desc: 'Applies while Auto chapters is on in the settings.',
			},
			{ param: 'chaptersllm', name: 'Chapters engine' },
			{ param: 'chaptersmodel', name: 'Chapters model' },
			{ param: 'guidance', name: 'Chapter guidance profile' },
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
		[NO_PROFILE_NAME]: 'None',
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
	const text = TEXTS.find((option) => option.param === param);
	if (text || param === LANGUAGE_PARAM) {
		return {
			...BLANK,
			control: PresetControl.Text,
			placeholder: text?.placeholder ?? 'auto',
		};
	}
	const number = NUMBERS.find((option) => option.param === param);
	return number
		? {
				...BLANK,
				control: PresetControl.Number,
				min: number.min,
				max: number.max,
				step: ADVANCED_SECOND_PASS_RATIO_STEP,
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
			name: row.name,
			desc: row.desc ?? '',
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
