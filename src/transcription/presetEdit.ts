/**
 * Edits to a transcription preset made one option at a time.
 *
 * A preset is text, and its page in the settings shows that text as a form: a
 * row per option, each reading its line and writing it back. What a row cannot
 * do alone is keep the lines true to one another. A model belongs to its
 * engine, so a change of engine takes the model that engine has; an engine
 * keeps one model whichever job calls it, so a model changed for one job is
 * changed for every job on that engine; and a profile is named by its name, so
 * a profile renamed or deleted is renamed or dropped in every preset naming
 * it. Those three rules live here, over the reading and the writing of lines
 * that {@link module:transcription/runPreset} owns.
 * @module transcription/presetEdit
 */

import type { CliData } from 'obsidian';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	NO_PROFILE_NAME,
	type Profile,
	ProfileKindId,
} from '../settings/profiles';
import { PROMPT_KIND_OF_TASK } from '../settings/profileResolution';
import {
	LLM_TASK_LABELS,
	TRANSCRIPTION_PROVIDER_LABELS,
} from '../settings/labels';
import type { LlmTask } from './llmPostProcess';
import { isRefusal } from '../utils/refusal';
import { cliSwitch } from '../obsidian/cliArgs';
import { currentRunOptions } from './runOptions';
import {
	MODELS,
	type ModelOption,
	POSTPROCESS_PARAM,
	PROFILES,
	statedEngine,
} from './runOptionTables';
import {
	completePresetBody,
	presetArgs,
	presetRun,
	withPresetOption,
} from './runPreset';

/**
 * What a preset has for each option: what its text states, and for an option
 * the text leaves out, what the run it makes over the settings has. Text that
 * does not read as a preset answers with the settings' own.
 * @param live - The plugin's settings
 * @param body - The preset's text
 * @returns Each parameter with its value
 */
export function presetOptionValues(
	live: AudioRecorderSettings,
	body: string,
): Record<string, string> {
	const run = presetRun(live, body);
	const settings = isRefusal(run) ? live : run.value.apply(live);
	return Object.fromEntries(currentRunOptions(settings));
}

/**
 * The id of the engine a model parameter belongs to in a preset; '' for an
 * engine there is none of.
 * @param live - The plugin's settings, for an engine the preset leaves out
 * @param option - The model parameter
 * @param args - What the preset states
 */
function engineIdIn(
	live: AudioRecorderSettings,
	option: ModelOption,
	args: CliData,
): string {
	const named = statedEngine(option, live, args);
	return isRefusal(named) ? '' : (named.value.engine?.id ?? '');
}

/**
 * The model an engine newly named for a job takes: the one another job of the
 * preset already states for that engine, else the one the settings have for
 * it; null for an engine with no model to choose or none picked.
 * @param live - The plugin's settings
 * @param option - The model parameter of the job
 * @param args - What the preset states, the new engine included
 */
function modelOfNewEngine(
	live: AudioRecorderSettings,
	option: ModelOption,
	args: CliData,
): string | null {
	const named = statedEngine(option, live, args);
	const engine = isRefusal(named) ? undefined : named.value.engine;
	if (!engine?.models) {
		return null;
	}
	const sharing = MODELS.find(
		(other) =>
			other !== option &&
			args[other.param] !== undefined &&
			engineIdIn(live, other, args) === engine.id,
	);
	const model = sharing
		? (args[sharing.param] ?? '')
		: engine.models.model(live);
	return model.trim() === '' ? null : model;
}

/**
 * A preset's text after its engine for one job changed: the job's model line
 * now names a model of the new engine.
 * @param live - The plugin's settings
 * @param body - The preset's text, the new engine written
 * @param option - The model parameter of the job
 */
function withEngineModel(
	live: AudioRecorderSettings,
	body: string,
	option: ModelOption,
): string {
	const args = presetArgs(body);
	if (isRefusal(args)) {
		return body;
	}
	const { [option.param]: _old, ...rest } = args.value;
	return withPresetOption(
		body,
		option.param,
		modelOfNewEngine(live, option, rest),
	);
}

/**
 * A preset's text after one job's model changed: every other job on the same
 * engine states the same model.
 * @param live - The plugin's settings
 * @param body - The preset's text, the new model written
 * @param option - The model parameter that changed
 * @param model - The model it was given
 */
function withSharedModel(
	live: AudioRecorderSettings,
	body: string,
	option: ModelOption,
	model: string,
): string {
	const args = presetArgs(body);
	if (isRefusal(args)) {
		return body;
	}
	const engineId = engineIdIn(live, option, args.value);
	return MODELS.filter(
		(other) =>
			other !== option &&
			engineIdIn(live, other, args.value) === engineId,
	).reduce((text, other) => withPresetOption(text, other.param, model), body);
}

/**
 * A preset's text with one option set, and the lines that depend on it kept
 * true: the model of a job whose engine changed, and the model of every job
 * sharing an engine whose model changed.
 * @param live - The plugin's settings
 * @param body - The preset's text
 * @param param - The parameter to set
 * @param value - Its value
 * @returns The text to store
 */
export function setPresetOption(
	live: AudioRecorderSettings,
	body: string,
	param: string,
	value: string,
): string {
	const written = withPresetOption(body, param, value);
	const ofEngine = MODELS.find((option) => option.engineParam === param);
	if (ofEngine) {
		return withEngineModel(live, written, ofEngine);
	}
	const ofModel = MODELS.find((option) => option.param === param);
	return ofModel ? withSharedModel(live, written, ofModel, value) : written;
}

/**
 * A preset's text with several options set, each as {@link setPresetOption}
 * sets it.
 * @param live - The plugin's settings
 * @param body - The preset's text
 * @param changes - Each parameter with its new value, in order
 * @returns The text to store
 */
export function withPresetOptions(
	live: AudioRecorderSettings,
	body: string,
	changes: readonly (readonly [param: string, value: string])[],
): string {
	return changes.reduce(
		(text, [param, value]) => setPresetOption(live, text, param, value),
		body,
	);
}

/**
 * The options two runs differ in, as the second has them.
 * @param before - The settings of the first run
 * @param after - The settings of the second
 * @returns Each parameter whose value differs, with the second run's value
 */
export function changedRunOptions(
	before: AudioRecorderSettings,
	after: AudioRecorderSettings,
): [param: string, value: string][] {
	const was = new Map(currentRunOptions(before));
	return currentRunOptions(after).filter(
		([param, value]) => was.get(param) !== value,
	);
}

/**
 * Whether a preset keeps its text in the settings, where an edit can follow
 * a profile. One read from a note is the note's to edit.
 * @param profile - Any profile
 */
function isStoredPreset(profile: Profile): boolean {
	return (
		profile.kind === ProfileKindId.RunPreset &&
		profile.sourcePath === undefined
	);
}

/**
 * Keeps every preset naming a profile true to it after the profile was
 * renamed or deleted: the line that named it names it as it is called now, or
 * names none. A preset names a profile by its name, so without this a rename
 * or a delete would leave every preset using the profile unable to run.
 * @param profiles - Every stored profile; the presets among them are edited
 * @param kind - Kind of the profile that changed
 * @param oldName - The name it had
 * @param newName - The name it has now, or null when it was deleted
 */
export function followProfileInPresets(
	profiles: readonly Profile[],
	kind: ProfileKindId,
	oldName: string,
	newName: string | null,
): void {
	const params = PROFILES.filter((option) => option.kind === kind).map(
		(option) => option.param,
	);
	const wanted = oldName.trim().toLowerCase();
	for (const preset of profiles.filter(isStoredPreset)) {
		const args = presetArgs(preset.body);
		if (isRefusal(args)) {
			continue;
		}
		for (const param of params) {
			if (args.value[param]?.trim().toLowerCase() === wanted) {
				preset.body = withPresetOption(
					preset.body,
					param,
					newName ?? NO_PROFILE_NAME,
				);
			}
		}
	}
}

/**
 * Completes every preset kept in the settings, so each states its whole run.
 * A preset written before an option existed, or by hand, leaves options to
 * the settings; completed, it keeps the run it makes today whatever the
 * settings become.
 * @param live - The plugin's settings; the presets among its profiles are
 *   edited
 * @returns Whether any preset changed
 */
export function completeStoredPresets(live: AudioRecorderSettings): boolean {
	let changed = false;
	live.profiles = live.profiles.map((profile) => {
		const body = isStoredPreset(profile)
			? completePresetBody(live, profile.body)
			: profile.body;
		if (body === profile.body) {
			return profile;
		}
		changed = true;
		return { ...profile, body };
	});
	return changed;
}

/** What separates the parts of a preset's digest. */
const DIGEST_SEPARATOR = ' · ';

/**
 * A label for a stated value, or the value itself when no label knows it.
 * @param labels - Labels by value
 * @param value - The value stated
 */
function labelOf(
	labels: Readonly<Record<string, string>>,
	value: string,
): string {
	return labels[value] ?? value;
}

/**
 * Whether a preset states a switch, and how, read as a run reads it.
 * @param args - What the preset states
 * @param param - The switch
 * @returns True or false, or null when it is not stated or not a switch word
 */
function switchStated(args: CliData, param: string): boolean | null {
	const read = cliSwitch(args, param);
	return isRefusal(read) ? null : read.value;
}

/**
 * The prompt profile a preset names for a task, or the word for none.
 * @param args - What the preset states
 * @param task - The task
 */
function taskProfile(args: CliData, task: string): string {
	const kind = PROMPT_KIND_OF_TASK[task as LlmTask] as
		ProfileKindId | undefined;
	const param = PROFILES.find((option) => option.kind === kind)?.param;
	return (param === undefined ? undefined : args[param]) ?? NO_PROFILE_NAME;
}

/**
 * What a preset says about post-processing: the task and the prompt profile
 * the task uses, or that there is none.
 * @param args - What the preset states
 */
function postProcessDigest(args: CliData): string[] {
	const postprocess = switchStated(args, POSTPROCESS_PARAM);
	if (postprocess === null) {
		return [];
	}
	if (!postprocess) {
		return ['no post-processing'];
	}
	const task = args.task ?? '';
	const label =
		task === '' ? 'post-processing' : labelOf(LLM_TASK_LABELS, task);
	const profile = taskProfile(args, task);
	return [profile === NO_PROFILE_NAME ? label : `${label}: ${profile}`];
}

/**
 * A preset in one line, for the list of presets: the engine, the language,
 * whether speakers are told apart, what post-processing does and whether
 * chapters follow. Only what the text states is named.
 * @param body - The preset's text
 * @returns The line, '' for a preset that states none of it, or null when
 *   the text does not read as a preset
 */
export function presetDigest(body: string): string | null {
	const read = presetArgs(body);
	if (isRefusal(read)) {
		return null;
	}
	const args = read.value;
	return [
		...(args.engine === undefined
			? []
			: [labelOf(TRANSCRIPTION_PROVIDER_LABELS, args.engine)]),
		...(args.language === undefined ? [] : [args.language]),
		...(switchStated(args, 'diarize') === true ? ['speakers'] : []),
		...postProcessDigest(args),
		...(switchStated(args, 'chapters') === true ? ['chapters'] : []),
	].join(DIGEST_SEPARATOR);
}
