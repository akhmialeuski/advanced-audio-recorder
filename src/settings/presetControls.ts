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
	PresetControl,
	presetControlOf,
	presetFieldGroups,
	type PresetFieldGroup,
} from './presetForm';
import { parseOptionControlKey } from './sections/controlKeys';
import { LANGUAGE_PARAM } from '../transcription/runOptionTables';
import { cliSwitch, switchWord } from '../obsidian/cliArgs';
import {
	presetOptionValues,
	setPresetOption,
} from '../transcription/presetEdit';
import { presetRun } from '../transcription/runPreset';
import { AUTO_LANGUAGE } from '../transcription/providers/capabilities';
import { isRefusal } from '../utils/refusal';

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
 * A preset's form, when it has one to show: its text is kept in the settings
 * and reads as a run. One read from a note is edited in the note, and one
 * that does not read is mended as text.
 * @param settings - The plugin's settings
 * @param preset - The preset, or undefined when it is gone
 * @param readsNote - Whether its page is set to a note
 * @returns The rows, grouped, or none
 */
export function presetForm(
	settings: AudioRecorderSettings,
	preset: Profile | undefined,
	readsNote: boolean,
): PresetFieldGroup[] {
	if (!preset || readsNote || presetProblem(settings, preset.body) !== '') {
		return [];
	}
	return presetFieldGroups(
		settings,
		presetOptionValues(settings, preset.body),
	);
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
	const control = presetControlOf(param);
	preset.body = setPresetOption(
		settings,
		preset.body,
		param,
		statedValue(param, control, value),
	);
	return control === PresetControl.Text;
}
