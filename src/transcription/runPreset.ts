/**
 * A transcription preset: the choices of one run, saved under a name.
 *
 * A lesson recorded twice a week wants Gemini, two languages, speaker labels
 * and its own cleanup profile, while every other recording wants the engine
 * and the language the settings hold. Setting those four things by hand
 * before each lesson, and back after it, is what a preset replaces.
 *
 * A preset holds no settings of its own shape. Its text is the parameters the
 * transcribe command takes, one to a line, and it is read by the table that
 * reads the command line, so a choice means the same wherever it is written
 * and a wrong value is refused in the same words:
 *
 *     engine: gemini
 *     language: pl, uk
 *     diarize: on
 *     cleanup: Language lesson
 *
 * A preset made by the plugin states every parameter, so picking it sets the
 * whole run and nothing of it follows the settings. Text written by hand may
 * still leave a parameter out, which then stays as the settings have it; the
 * presets kept in the settings are completed when they load (see
 * {@link completePresetBody}), and one read from a note is the note's own.
 * @module transcription/runPreset
 */

import type { CliData } from 'obsidian';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	findProfile,
	type Profile,
	profileIdNamed,
	ProfileKindId,
	profilesOfKind,
	selectedProfile,
	selectedProfileId,
	setSelectedProfileId,
} from '../settings/profiles';
import {
	isPresetTemplateId,
	presetTemplateProfile,
	templateFileProblem,
} from '../settings/presetFile';
import { LlmTask } from './llmPostProcess';
import { cliText } from '../obsidian/cliArgs';
import { isRefusal, type Refusable } from '../utils/refusal';
import {
	currentRunOptions,
	transcriptionRun,
	type TranscriptionRun,
} from './runOptions';
import {
	EMPTY_PARAMS,
	MODELS,
	POSTPROCESS_PARAM,
	PROFILES,
	RUN_PARAMS,
	statedEngine,
	TASK_PARAM,
	TEMPLATE_PARAM,
} from './runOptionTables';

/** What separates a parameter from its value on a line. */
const SEPARATOR = ':';

/** What opens a line that is a remark and no parameter. */
const REMARK = '#';

/** One line of a preset's text, read. */
type PresetLine =
	| { readonly kind: 'blank' }
	| {
			readonly kind: 'option';
			readonly param: string;
			readonly value: string;
	  }
	| { readonly kind: 'wrong' };

/**
 * Reads one line of a preset's text.
 * @param raw - The line as written
 * @returns The option it states, a blank for an empty line or a remark, or
 *   wrong for a line that states no option of a run
 */
function presetLine(raw: string): PresetLine {
	const line = raw.trim();
	if (line === '' || line.startsWith(REMARK)) {
		return { kind: 'blank' };
	}
	const at = line.indexOf(SEPARATOR);
	if (at < 0) {
		return { kind: 'wrong' };
	}
	const param = line.slice(0, at).trim().toLowerCase();
	const value = line.slice(at + 1).trim();
	const stated = value !== '' || EMPTY_PARAMS.has(param);
	return RUN_PARAMS.includes(param) && stated
		? { kind: 'option', param, value }
		: { kind: 'wrong' };
}

/**
 * Reads a preset's text into the arguments a command line would carry.
 * @param body - The preset's text
 * @returns Each parameter with its value, or the refusal naming the line
 *   that is no parameter of a run
 */
export function presetArgs(body: string): Refusable<CliData> {
	const args: CliData = {};
	for (const raw of body.split('\n')) {
		const line = presetLine(raw);
		if (line.kind === 'wrong') {
			// A template file reports what is wrong with it in a line of its
			// own, which says more than that the line is no option.
			return {
				refusal:
					templateFileProblem(raw) ??
					`"${raw.trim()}" is not an option of a run. Write one per line as name: value, with one of: ${RUN_PARAMS.join(', ')}.`,
			};
		}
		if (line.kind === 'option') {
			args[line.param] = line.value;
		}
	}
	return { value: args };
}

/**
 * One option written as a line of a preset.
 * @param param - The parameter
 * @param value - Its value
 */
function optionLine(param: string, value: string): string {
	return `${param}${SEPARATOR} ${value}`.trimEnd();
}

/**
 * A preset's text with one option set, in the line that stated it or in a
 * new last line, and with any other line stating it dropped. Remarks and the
 * order of the other lines are kept.
 * @param body - The preset's text
 * @param param - The parameter to set
 * @param value - Its value, or null to state it no longer
 * @returns The text with the option set
 */
export function withPresetOption(
	body: string,
	param: string,
	value: string | null,
): string {
	const lines: string[] = [];
	let written = value === null;
	for (const raw of body.split('\n')) {
		const line = presetLine(raw);
		if (line.kind !== 'option' || line.param !== param) {
			lines.push(raw);
		} else if (!written && value !== null) {
			lines.push(optionLine(param, value));
			written = true;
		}
	}
	if (!written && value !== null) {
		lines.push(optionLine(param, value));
	}
	return lines.join('\n').replace(/^\n+/, '');
}

/**
 * The run a preset makes over the settings.
 * @param live - The plugin's settings, which name the profiles to pick from
 * @param body - The preset's text
 * @returns The run, or the refusal naming what the preset states wrong
 */
export function presetRun(
	live: AudioRecorderSettings,
	body: string,
): Refusable<TranscriptionRun> {
	const args = presetArgs(body);
	return isRefusal(args) ? args : transcriptionRun(live, args.value);
}

/**
 * The text of a preset that reproduces the given settings.
 * @param settings - The settings of the run to save
 * @returns The preset's text, one parameter to a line
 */
export function presetBodyOf(settings: AudioRecorderSettings): string {
	return currentRunOptions(settings)
		.map(([param, value]) => optionLine(param, value))
		.join('\n');
}

/**
 * A preset's text with every option it left out stated as the run it makes
 * over the settings has it. The run is the same before and after; what
 * changes is that it no longer follows the settings. Text that does not read
 * as a preset is returned as it is, for the user to mend.
 * @param live - The plugin's settings
 * @param body - The preset's text
 * @returns The completed text
 */
export function completePresetBody(
	live: AudioRecorderSettings,
	body: string,
): string {
	const args = presetArgs(body);
	const run = isRefusal(args) ? args : transcriptionRun(live, args.value);
	if (isRefusal(args) || isRefusal(run)) {
		return body;
	}
	const missing = currentRunOptions(run.value.apply(live)).filter(
		([param]) => args.value[param] === undefined,
	);
	return missing.reduce(
		(text, [param, value]) => withPresetOption(text, param, value),
		body,
	);
}

/** The options a template file's note template decides for a run. */
const TEMPLATE_OPTIONS = [POSTPROCESS_PARAM, TASK_PARAM, TEMPLATE_PARAM];

/**
 * The options of a run a preset's template file decides with its note
 * template: post-processing on, the task to apply a template, and the file's
 * text as that template. An option the file itself states, or one typed for
 * the run, is decided there instead, as an option stated beside a preset
 * always wins over it, so a file whose properties say `task: summary`
 * summarizes. None for a preset that carries no template.
 * @param preset - The preset
 * @param typed - The options typed for the run, if any
 * @returns The parameters its template decides
 */
export function presetTemplateOptions(
	preset: Profile,
	typed: CliData = {},
): string[] {
	if (!presetTemplateProfile(preset)) {
		return [];
	}
	const stated = presetArgs(preset.body);
	const own = isRefusal(stated) ? {} : stated.value;
	return TEMPLATE_OPTIONS.filter(
		(param) =>
			cliText(typed, param) === null && cliText(own, param) === null,
	);
}

/**
 * Settings with the note template a preset's template file carries laid over
 * them, for the options it decides ({@link presetTemplateOptions}). A preset
 * that carries no template leaves the settings as they are.
 * @param settings - The settings the preset's options were laid over
 * @param preset - The preset
 * @param typed - The options typed for the run, if any
 * @returns The settings to run on
 */
export function withPresetTemplate(
	settings: AudioRecorderSettings,
	preset: Profile,
	typed: CliData = {},
): AudioRecorderSettings {
	const template = presetTemplateProfile(preset);
	if (!template) {
		return settings;
	}
	const decided = new Set(presetTemplateOptions(preset, typed));
	const next: AudioRecorderSettings = {
		...settings,
		profiles: [
			...settings.profiles.filter(
				(profile) => profile.id !== template.id,
			),
			template,
		],
		selectedProfileIds: { ...settings.selectedProfileIds },
	};
	if (decided.has(POSTPROCESS_PARAM)) {
		next.llmPostProcessEnabled = true;
	}
	if (decided.has(TASK_PARAM)) {
		next.llmPostProcessTask = LlmTask.Template;
	}
	if (decided.has(TEMPLATE_PARAM)) {
		setSelectedProfileId(next, ProfileKindId.LlmTemplate, template.id);
	}
	return next;
}

/**
 * Whether a run structures its transcript with the note template a preset's
 * template file carries: post-processing on, the template task, and the
 * file's text as the run's template. What the file, the run and the settings
 * stated is all settled in the run's settings, so they are read alone.
 * @param run - The settings of the run
 */
export function structuresWithPresetFile(run: AudioRecorderSettings): boolean {
	return (
		run.llmPostProcessEnabled &&
		run.llmPostProcessTask === LlmTask.Template &&
		isPresetTemplateId(selectedProfileId(run, ProfileKindId.LlmTemplate))
	);
}

/** Settings with a preset laid over them, and why it could not be. */
export interface PresetOutcome {
	/** The settings a run starts from, with the preset marked as picked. */
	readonly settings: AudioRecorderSettings;
	/**
	 * Why the preset was not applied, in which case {@link settings} are the
	 * plugin's own. Null when it was applied, or when none was picked.
	 */
	readonly problem: string | null;
}

/**
 * The settings a run starts from once a preset is picked: the plugin's own
 * with the preset's options over them. A preset that no longer exists, or
 * the empty id, picks none.
 * @param live - The plugin's settings
 * @param presetId - Id of the preset picked, '' for none
 * @returns The settings and, when the preset could not be read, why
 */
export function settingsWithPreset(
	live: AudioRecorderSettings,
	presetId: string,
): PresetOutcome {
	const preset = profilesOfKind(live.profiles, ProfileKindId.RunPreset).find(
		(profile) => profile.id === presetId,
	);
	const outcome = presetOutcome(live, preset);
	setSelectedProfileId(
		outcome.settings,
		ProfileKindId.RunPreset,
		preset?.id ?? '',
	);
	return outcome;
}

/**
 * The settings with a preset's options and its template file's note template
 * over them, or the settings alone, with why, when its options do not read.
 * @param live - The plugin's settings
 * @param preset - The preset, undefined for none
 */
function presetOutcome(
	live: AudioRecorderSettings,
	preset: Profile | undefined,
): PresetOutcome {
	const run = preset ? presetRun(live, preset.body) : null;
	if (!preset || !run || isRefusal(run)) {
		return {
			settings: { ...live },
			problem: run && isRefusal(run) ? run.refusal : null,
		};
	}
	return {
		settings: withPresetTemplate(run.value.apply(live), preset),
		problem: null,
	};
}

/** Parameter that names the preset a command-line run starts from. */
export const PRESET_PARAM = 'preset';

/**
 * The engine a model parameter belongs to in a list of arguments, by id; ''
 * when the arguments name an engine there is none of.
 * @param live - The plugin's settings, which name an engine left unstated
 * @param param - The model parameter
 * @param args - The arguments
 */
function engineIdOf(
	live: AudioRecorderSettings,
	param: string,
	args: CliData,
): string {
	const option = MODELS.find((model) => model.param === param);
	const named = option ? statedEngine(option, live, args) : null;
	return named && !isRefusal(named) ? (named.value.engine?.id ?? '') : '';
}

/**
 * What a preset states that still holds beside the typed arguments. A model
 * belongs to its engine, so a model of the preset is left out when another
 * engine is typed for its job - that engine then takes the model typed with
 * it, or keeps the one the settings have for it - and when a model is typed
 * for the same engine under another job's parameter, since an engine keeps
 * one model.
 * @param live - The plugin's settings, which name the engine a preset that
 *   states none runs on
 * @param stated - What the preset states
 * @param args - The arguments as typed
 * @returns The preset's arguments to lay the typed ones over
 */
function heldBeside(
	live: AudioRecorderSettings,
	stated: CliData,
	args: CliData,
): CliData {
	const merged = { ...stated, ...args };
	const typedEngines = new Set(
		MODELS.filter((model) => cliText(args, model.param) !== null).map(
			(model) => engineIdOf(live, model.param, merged),
		),
	);
	const dropped = new Set(
		MODELS.map((model) => model.param).filter((param) => {
			const before = engineIdOf(live, param, stated);
			const after = engineIdOf(live, param, merged);
			return before !== after || typedEngines.has(after);
		}),
	);
	return Object.fromEntries(
		Object.entries(stated).filter(([param]) => !dropped.has(param)),
	);
}

/**
 * The arguments of a run with its preset's options beneath them: what was
 * typed wins over what the preset states, as a row changed in the dialog
 * wins over the preset picked there (see {@link heldBeside} for the model).
 * @param live - The plugin's settings, which name the engines a preset
 *   leaves out
 * @param preset - The preset the run starts from, undefined for none
 * @param args - The arguments as typed
 * @returns The arguments to read the run from, or the refusal naming what
 *   the preset states wrong
 */
function presetBeneath(
	live: AudioRecorderSettings,
	preset: Profile | undefined,
	args: CliData,
): Refusable<CliData> {
	if (preset === undefined) {
		return { value: args };
	}
	const stated = presetArgs(preset.body);
	return isRefusal(stated)
		? stated
		: { value: { ...heldBeside(live, stated.value, args), ...args } };
}

/** The preset a run starts from, and whether it was named for it. */
interface StartingPreset {
	/** The preset, undefined for none. */
	readonly preset: Profile | undefined;
	/**
	 * Whether the arguments named it. The default preset is not named: a run
	 * starts from it as the dialog opens on it.
	 */
	readonly named: boolean;
	/**
	 * Why the default preset was left out, or null. Set only when the run
	 * named no preset and the default one does not read.
	 */
	readonly problem: string | null;
}

/**
 * The default preset, when it reads as a run over the settings, and why it
 * was left out when it does not. One test for every run that starts from it
 * - the dialog's, the command line's, the queue's, a top-up's and a
 * structuring - so a default preset none of them can apply is left out by
 * all of them alike, never refused by one and skipped by another.
 * @param live - The plugin's settings, which hold the presets
 * @returns The preset, undefined for none or one left out, and why
 */
function readableDefaultPreset(live: AudioRecorderSettings): {
	readonly preset: Profile | undefined;
	readonly problem: string | null;
} {
	const preset = selectedProfile(live, ProfileKindId.RunPreset);
	const run = preset ? presetRun(live, preset.body) : null;
	return preset && run && isRefusal(run)
		? {
				preset: undefined,
				problem: defaultPresetLeftOut(preset, run.refusal),
			}
		: { preset, problem: null };
}

/**
 * The preset a command line starts from: the one it names, none for
 * `preset=none`, and the default preset when it names none, as the dialog
 * opens on the default preset.
 * @param live - The plugin's settings, which hold the presets
 * @param args - The arguments as typed
 * @returns The preset, or the refusal naming a preset that does not exist
 */
function startingPreset(
	live: AudioRecorderSettings,
	args: CliData,
): Refusable<StartingPreset> {
	const name = cliText(args, PRESET_PARAM);
	if (name === null) {
		return { value: { ...readableDefaultPreset(live), named: false } };
	}
	const picked = profileIdNamed(live.profiles, ProfileKindId.RunPreset, name);
	return isRefusal(picked)
		? picked
		: {
				value: {
					preset: findProfile(live.profiles, picked.value),
					named: true,
					problem: null,
				},
			};
}

/**
 * The arguments of a run with the options of the preset it starts from
 * beneath them: the one named, else the default preset.
 * @param live - The plugin's settings, which hold the presets
 * @param args - The arguments as typed
 * @returns The arguments to read the run from, or the refusal naming a
 *   preset that does not exist or does not read
 */
export function argsWithPreset(
	live: AudioRecorderSettings,
	args: CliData,
): Refusable<CliData> {
	const start = startingPreset(live, args);
	return isRefusal(start)
		? start
		: presetBeneath(live, start.value.preset, args);
}

/** A command line's run, with why its default preset was left out. */
export interface PresetRun extends TranscriptionRun {
	/**
	 * Why the default preset could not be applied, in which case the run
	 * starts from the settings, as the dialog's does; null when it was
	 * applied, or when the run named its preset or there is none.
	 */
	readonly presetProblem: string | null;
}

/**
 * The run a command line states, preset included: the one named, else the
 * default preset, as the dialog opens on it. A named preset that does not
 * read refuses the run; a default one that does not read is left out and
 * said why, as the dialog runs on the settings and shows why.
 *
 * A profile the preset names serves this run and is kept as no default: a
 * preset holds the choices of one kind of recording, and a profile it left
 * behind would apply to the next ordinary run. A profile typed on the command
 * line is kept, as one picked in the dialog is.
 * @param live - The plugin's settings
 * @param args - The arguments as typed
 * @returns The run, or the refusal naming what was typed wrong
 */
export function runWithPreset(
	live: AudioRecorderSettings,
	args: CliData,
): Refusable<PresetRun> {
	const start = startingPreset(live, args);
	if (isRefusal(start)) {
		return start;
	}
	const { preset, problem: presetProblem } = start.value;
	const stated = presetBeneath(live, preset, args);
	if (isRefusal(stated)) {
		return stated;
	}
	const run = transcriptionRun(live, stated.value);
	if (isRefusal(run)) {
		return run;
	}
	const typed = new Set(
		PROFILES.filter((option) => cliText(args, option.param) !== null).map(
			(option) => option.kind,
		),
	);
	return {
		value: {
			apply: (settings) => {
				const applied = run.value.apply(settings);
				return preset
					? withPresetTemplate(applied, preset, args)
					: applied;
			},
			picks: run.value.picks.filter((pick) => typed.has(pick.kind)),
			presetProblem,
		},
	};
}

/**
 * What a run that starts from no dialog says of a default preset it could
 * not apply. The dialog shows the reason on its Preset row, beside the
 * preset's name; elsewhere the sentence names the preset itself.
 * @param preset - The default preset
 * @param problem - Why it could not be applied
 */
function defaultPresetLeftOut(preset: Profile, problem: string): string {
	return `The default preset "${preset.name}" was not applied, so the run used the general settings: ${problem}`;
}

/**
 * An answer with the sentence saying why the default preset was left out in
 * front of it, as every command that starts a run answers: a script reads
 * no notice.
 * @param problem - Why the default preset was left out, or null
 * @param answer - What the command did
 */
export function withPresetProblem(
	problem: string | null,
	answer: string,
): string {
	return problem === null ? answer : `${problem} ${answer}`;
}

/**
 * The settings a run that offers no choice of preset starts from: the
 * plugin's own with the default preset over them, as the dialog opens on it.
 * The queue and the structuring of a transcript run on these.
 * @param live - The plugin's settings
 * @returns The settings and, when the default preset could not be applied,
 *   a sentence naming it and saying why
 */
export function settingsWithDefaultPreset(
	live: AudioRecorderSettings,
): PresetOutcome {
	const { preset, problem } = readableDefaultPreset(live);
	return {
		settings: settingsWithPreset(live, preset?.id ?? '').settings,
		problem,
	};
}

/**
 * Answers a command that offers no choice of preset, on the default preset:
 * the settings are read once and every answer the command gives, a refusal
 * included, says why the default preset was left out. A refusal is often
 * the reason itself: the general engine it falls back to has no key.
 * @param live - The plugin's settings
 * @param answer - The command, on the settings it runs on
 * @returns The command's answer
 */
export async function answerOnDefaultPreset(
	live: AudioRecorderSettings,
	answer: (settings: AudioRecorderSettings) => Promise<string>,
): Promise<string> {
	const { settings, problem } = settingsWithDefaultPreset(live);
	return withPresetProblem(problem, await answer(settings));
}
