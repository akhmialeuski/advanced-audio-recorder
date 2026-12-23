/**
 * The values the rows of a preset's form read and write.
 *
 * A preset keeps its options as text, and its page shows a row per option
 * ({@link module:settings/presetForm}). A row's control speaks in the value of
 * its kind - a switch in true and false, a number field in a number - and the
 * text speaks in words, so this module stands between the two: it reads an
 * option out of the text as the control wants it, and writes what the control
 * produced back as the text states it.
 * @module settings/presetControls
 */

import type { AudioRecorderSettings } from './settingsSchema';
import { type Profile, ProfileKindId } from './profiles';
import { profileKind } from './profileKinds';
import {
	joinSentences,
	modelShutdownNotice,
	PresetControl,
	presetControlOf,
	presetFieldGroups,
	type PresetFieldGroup,
} from './presetForm';
import { parseOptionControlKey } from './sections/controlKeys';
import {
	LANGUAGE_PARAM,
	TEMPLATE_PARAM,
} from '../transcription/runOptionTables';
import { cliSwitch, switchWord } from '../obsidian/cliArgs';
import {
	presetOptionValues,
	setPresetOption,
} from '../transcription/presetEdit';
import {
	presetArgs,
	presetRun,
	presetTemplateOptions,
	withPresetTemplate,
} from '../transcription/runPreset';
import { currentRunOptions } from '../transcription/runOptions';
import { ProfileTextChoice } from './ProfileTextSource';
import { AUTO_LANGUAGE } from '../transcription/providers/capabilities';
import { isRefusal } from '../utils/refusal';
import { isTemplateFile } from './presetFile';

/** Control key namespace of the rows of a preset's form. */
const PRESET_OPTION_KEY = profileKind(ProfileKindId.RunPreset).optionKey;

/**
 * The option of a preset a control key addresses.
 * @param key - The control key
 * @returns The option and the preset's id, or undefined for any other key
 */
export function presetOptionOf(
	key: string,
): { param: string; id: string } | undefined {
	return parseOptionControlKey(key, PRESET_OPTION_KEY);
}

/**
 * Why a preset's text does not read as a run over the settings.
 * @param settings - The plugin's settings
 * @param body - The preset's text
 * @returns The reason, or '' when it reads
 */
export function presetProblem(
	settings: AudioRecorderSettings,
	body: string,
): string {
	const run = presetRun(settings, body);
	return isRefusal(run) ? run.refusal : '';
}

/**
 * A preset's form, when it has one to show: its options read as a run. One
 * typed in the settings is edited in its rows; one kept as a template file
 * shows them as the file sets them, to be edited in the file; one read from a
 * note of options is edited in the note, and one that does not read is
 * mended as text.
 * @param settings - The plugin's settings
 * @param preset - The preset, or undefined when it is gone
 * @param choiceOf - Where its page is set to take its options from
 * @returns The rows, grouped, or none
 */
export function presetForm(
	settings: AudioRecorderSettings,
	preset: Profile | undefined,
	choiceOf: (preset: Profile) => ProfileTextChoice,
): PresetFieldGroup[] {
	if (!preset || presetProblem(settings, preset.body) !== '') {
		return [];
	}
	if (isTemplateFile(preset)) {
		return templateFileForm(settings, preset);
	}
	// A page set to a note, or to a template file not picked yet, shows the
	// file's row and no form: the options it holds stay in force until one
	// is picked, and are not the file's to show.
	return choiceOf(preset) === ProfileTextChoice.Typed
		? presetFieldGroups(settings, presetOptionValues(settings, preset.body))
		: [];
}

/** What a row of a template file's form says of an option the file sets. */
export const SET_BY_FILE = 'Set by the template file.';

/** What a row of a template file's form says of an option it leaves out. */
export const LEFT_BY_FILE = 'Not in the file: follows the general settings.';

/**
 * What a row of a template file's form says of an option its note template
 * decides: the run structures its transcript with the file's text.
 */
export const SET_BY_TEMPLATE = "Set by the file's note template.";

/**
 * The form of a preset kept as a template file: every row shows what a run
 * of the preset has, and none is edited here, since the file is the
 * preset. Each row says whether the file sets its option or leaves it to the
 * settings. A file with a note template has no row for the template it would
 * otherwise name: its own text is the template.
 * @param settings - The plugin's settings
 * @param preset - The preset
 */
function templateFileForm(
	settings: AudioRecorderSettings,
	preset: Profile,
): PresetFieldGroup[] {
	const stated = presetArgs(preset.body);
	const inFile = new Set(isRefusal(stated) ? [] : Object.keys(stated.value));
	const byTemplate = new Set(presetTemplateOptions(preset));
	const run = presetRun(settings, preset.body);

	const values = Object.fromEntries(
		currentRunOptions(
			withPresetTemplate(
				isRefusal(run) ? settings : run.value.apply(settings),
				preset,
			),
		),
	);

	return presetFieldGroups(settings, values).map((group) => ({
		heading: group.heading,
		fields: group.fields.map((field) => ({
			...field,
			desc: joinSentences(
				fileRowDesc(field.param, inFile, byTemplate),
				modelShutdownNotice(settings, field.param, values),
			),
			// The template it would name is the file's own text, which no
			// row can show.
			shown:
				field.shown &&
				!(
					field.param === TEMPLATE_PARAM &&
					byTemplate.has(field.param)
				),
			readOnly: true,
		})),
	}));
}

/**
 * What a row of a template file's form says of its option.
 * @param param - The option
 * @param inFile - The options the file states
 * @param byTemplate - The options its note template decides
 */
function fileRowDesc(
	param: string,
	inFile: ReadonlySet<string>,
	byTemplate: ReadonlySet<string>,
): string {
	if (byTemplate.has(param)) {
		return SET_BY_TEMPLATE;
	}
	return inFile.has(param) ? SET_BY_FILE : LEFT_BY_FILE;
}

/**
 * Whether a preset has a switch on, read as a run reads it, so a switch
 * written in any of the words a run takes shows as the run would have it.
 * @param values - What the preset has for each option
 * @param param - The switch
 */
function switchedOn(
	values: Readonly<Record<string, string>>,
	param: string,
): boolean {
	const read = cliSwitch(values, param);
	return !isRefusal(read) && read.value === true;
}

/**
 * Reads one option of a preset as its row's control shows it.
 * @param settings - The plugin's settings
 * @param body - The preset's text
 * @param param - The option
 * @returns True or false for a switch, a number for a number, else the text
 */
export function readPresetControl(
	settings: AudioRecorderSettings,
	body: string,
	param: string,
): unknown {
	const values = presetOptionValues(settings, body);
	const value = values[param] ?? '';
	switch (presetControlOf(param)) {
		case PresetControl.Toggle:
			return switchedOn(values, param);
		case PresetControl.Number:
			return Number(value);
		default:
			return value;
	}
}

/**
 * What a row's control produced, as the preset's text states it.
 * @param param - The option
 * @param control - How its row is edited
 * @param value - What the control produced
 */
function statedValue(
	param: string,
	control: PresetControl | undefined,
	value: unknown,
): string {
	if (control === PresetControl.Toggle) {
		return switchWord(value === true);
	}
	const text = String(value).trim();
	// A language left empty detects it, which the text states as a word: a
	// line with no value would leave the option to the settings.
	return param === LANGUAGE_PARAM && text === '' ? AUTO_LANGUAGE : text;
}

/**
 * Writes what a row's control produced into its preset.
 * @param settings - The plugin's settings
 * @param preset - The preset the row belongs to; its text is replaced
 * @param param - The option
 * @param value - What the control produced
 * @returns Whether the row is typed into, so its write to disk can wait for
 *   the typing to stop
 */
export function writePresetControl(
	settings: AudioRecorderSettings,
	preset: Profile,
	param: string,
	value: unknown,
): boolean {
	if (isTemplateFile(preset)) {
		// Its options are the file's, read into it on every change of the
		// file: written here, they would be gone at the next read.
		return false;
	}
	const control = presetControlOf(param);
	preset.body = setPresetOption(
		settings,
		preset.body,
		param,
		statedValue(param, control, value),
	);
	return control === PresetControl.Text;
}
