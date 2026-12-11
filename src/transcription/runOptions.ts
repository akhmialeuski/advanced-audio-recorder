/**
 * What one transcription run may change, by name.
 *
 * The Transcribe dialog lets the user change the engine, the language, the
 * switches and the profiles for one run. The same choices are named here, each
 * with the values it takes, so that anything which states a run in words - a
 * command line, a saved preset - is read by one table and refused by one set
 * of messages. The arguments arrive in the shape Obsidian's command line gives
 * them, a record of name to text, which is also the simplest shape a saved
 * list of choices can take.
 * @module transcription/runOptions
 */

import type { CliData } from 'obsidian';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	NO_PROFILE_NAME,
	ProfileKindId,
	profileIdNamed,
	selectedProfile,
	selectedProfileId,
	setSelectedProfileId,
} from '../settings/profiles';
import { isPresetTemplateId } from '../settings/presetFile';
import {
	cliNumber,
	cliStatedText,
	cliSwitch,
	cliText,
	switchWord,
} from '../obsidian/cliArgs';
import { AUTO_LANGUAGE } from './providers/capabilities';
import { isRefusal, type Refusable } from '../utils/refusal';
import {
	CHOICES,
	LANGUAGE,
	LANGUAGE_PARAM,
	type ModelOption,
	MODELS,
	NUMBERS,
	PROFILES,
	SWITCHES,
	TEMPLATE_PARAM,
	TEXTS,
	type TextOption,
} from './runOptionTables';
import { engineChoice, statedEngine } from './engineModels';

/** A profile choice the run makes, kept as the default the way the dialog keeps it. */
export interface ProfilePick {
	/** Kind of the profile. */
	readonly kind: ProfileKindId;
	/** Id picked, '' for none. */
	readonly id: string;
}

/** A run's choices and the profile picks that outlive it. */
export interface TranscriptionRun {
	/**
	 * The settings with every typed choice applied on top: a reader, so the
	 * dialog reads the plugin's settings as they stand when it does, the way
	 * every other surface hands it them.
	 * @param live - The plugin's settings
	 */
	readonly apply: (live: AudioRecorderSettings) => AudioRecorderSettings;
	/** Profile picks, which the dialog stores as the next defaults. */
	readonly picks: readonly ProfilePick[];
}

/** One change to a run's copy of the settings. */
type Change = (run: AudioRecorderSettings) => void;

/** What one group of parameters read: its changes and its profile picks. */
interface Reading {
	readonly changes: readonly Change[];
	readonly picks: readonly ProfilePick[];
}

/** Reads one group of parameters, or refuses naming what was typed wrong. */
type Reader = (
	live: AudioRecorderSettings,
	args: CliData,
) => Refusable<Reading>;

/**
 * A reading that changes settings and picks no profile.
 * @param changes - The changes
 * @returns The reading
 */
function changesOnly(changes: readonly Change[]): Refusable<Reading> {
	return { value: { changes, picks: [] } };
}

/**
 * The change a line of text makes, once the option has taken it.
 * @param option - The option stated
 * @param text - What it was stated with
 * @returns The change, or the refusal saying what to type instead
 */
function textChange(option: TextOption, text: string): Refusable<Change> {
	const rejected = option.reject?.(text);
	return rejected === undefined
		? {
				value: (run) => {
					option.apply(run, text);
				},
			}
		: { refusal: `${option.param}=${text} is not accepted. ${rejected}` };
}

/**
 * Reads lines of text into their changes, each checked by its option.
 * @param stated - Each option with what was stated for it, null for nothing
 */
function readLines(
	stated: readonly [TextOption, string | null][],
): Refusable<Reading> {
	const changes: Change[] = [];
	for (const [option, text] of stated) {
		if (text === null) {
			continue;
		}
		const change = textChange(option, text);
		if (isRefusal(change)) {
			return change;
		}
		changes.push(change.value);
	}
	return changesOnly(changes);
}

/** Reads the language, which is never stated empty. */
const readLanguage: Reader = (_live, args) =>
	readLines([[LANGUAGE, cliText(args, LANGUAGE_PARAM)]]);

/**
 * Reads every option of a group, one at a time, into the changes they make.
 * The first refusal stops the reading, and an option not stated makes no
 * change. The one loop every group of single values shares, so a group read
 * differently from the others cannot creep in.
 * @param options - The options of the group
 * @param read - Reads one option: its change, null for none, or a refusal
 */
function readEach<O>(
	options: readonly O[],
	read: (option: O) => Refusable<Change | null>,
): Refusable<Reading> {
	const changes: Change[] = [];
	for (const option of options) {
		const change = read(option);
		if (isRefusal(change)) {
			return change;
		}
		if (change.value !== null) {
			changes.push(change.value);
		}
	}
	return changesOnly(changes);
}

/**
 * The change a value read for an option makes once the option applies it.
 * @param read - The value read, null when it was not stated, or a refusal
 * @param apply - How the option applies it to a run
 */
function applied<V>(
	read: Refusable<V | null>,
	apply: (run: AudioRecorderSettings, value: V) => void,
): Refusable<Change | null> {
	if (isRefusal(read)) {
		return read;
	}
	if (read.value === null) {
		return { value: null };
	}
	const { value } = read;
	return {
		value: (run) => {
			apply(run, value);
		},
	};
}

/** Reads the dropdowns. */
const readChoices: Reader = (_live, args) =>
	readEach(CHOICES, (option) => option.read(args));

/** Reads the switches. */
const readSwitches: Reader = (_live, args) =>
	readEach(SWITCHES, (option) =>
		applied(cliSwitch(args, option.param), (run, value) => {
			option.apply(run, value);
		}),
	);

/** Reads the profile pickers, each by the name of a profile of its kind. */
const readProfiles: Reader = (live, args) => {
	const changes: Change[] = [];
	const picks: ProfilePick[] = [];
	for (const option of PROFILES) {
		const name = cliText(args, option.param);
		if (name === null) {
			continue;
		}
		const picked = profileIdNamed(live.profiles, option.kind, name);
		if (isRefusal(picked)) {
			return picked;
		}
		const id = picked.value;
		picks.push({ kind: option.kind, id });
		changes.push((run) => {
			setSelectedProfileId(run, option.kind, id);
		});
	}
	return { value: { changes, picks } };
};

/** Reads the lines of text, each of which may be stated empty. */
const readTexts: Reader = (_live, args) =>
	readLines(
		TEXTS.map((option): [TextOption, string | null] => [
			option,
			cliStatedText(args, option.param),
		]),
	);

/** Reads the numbers, each within its bounds. */
const readNumbers: Reader = (_live, args) =>
	readEach(NUMBERS, (option) =>
		applied(cliNumber(args, option.param, option), (run, value) => {
			option.apply(run, value);
		}),
	);

/** A model stated for an engine, and the parameter that stated it. */
interface StatedModel {
	readonly param: string;
	readonly model: string;
}

/**
 * Reads one model parameter into the change that sets its engine's model.
 * An engine with no model to choose refuses it, since the value would go
 * nowhere, and so does a second parameter naming another model of an engine
 * the run already has a model for: an engine keeps one.
 * @param option - The model parameter
 * @param live - The settings, read for an engine the arguments leave out
 * @param args - The arguments of the run
 * @param stated - The model each engine was given so far, added to here
 * @returns The change, null when the parameter was not given, or the refusal
 */
function readModel(
	option: ModelOption,
	live: AudioRecorderSettings,
	args: CliData,
	stated: Map<string, StatedModel>,
): Refusable<Change | null> {
	const model = cliText(args, option.param);
	if (model === null) {
		return { value: null };
	}
	const named = statedEngine(option, live, args);
	if (isRefusal(named)) {
		return named;
	}
	const { id, engine } = named.value;
	const models = engine?.models;
	if (!engine || !models) {
		return {
			refusal: `${option.param}=${model} cannot be applied: the ${id} engine has no model to choose.`,
		};
	}
	const earlier = stated.get(engine.id);
	if (earlier && earlier.model !== model) {
		return {
			refusal: `${option.param}=${model} and ${earlier.param}=${earlier.model} name two models of the ${id} engine, which keeps one.`,
		};
	}
	stated.set(engine.id, { param: option.param, model });
	return {
		value: (run) => {
			models.setModel(run, model);
		},
	};
}

/**
 * Reads the models, each of which belongs to whichever engine the run ends
 * up on for its job: the one typed beside it, or the one the settings name.
 */
const readModels: Reader = (live, args) => {
	const stated = new Map<string, StatedModel>();
	return readEach(MODELS, (option) => readModel(option, live, args, stated));
};

/** The groups, in the order their changes are applied. */
const READERS: readonly Reader[] = [
	readLanguage,
	readModels,
	readChoices,
	readSwitches,
	readTexts,
	readNumbers,
	readProfiles,
];

/**
 * Reads what was typed into changes to a run's settings, the way the
 * dialog's controls change its own copy, checking each value first.
 * @param live - The plugin's settings, which name the profiles to pick from
 * @param args - The arguments as typed
 * @returns The run, or the refusal naming what was typed wrong
 */
export function transcriptionRun(
	live: AudioRecorderSettings,
	args: CliData,
): Refusable<TranscriptionRun> {
	const changes: Change[] = [];
	const picks: ProfilePick[] = [];
	for (const reader of READERS) {
		const read = reader(live, args);
		if (isRefusal(read)) {
			return read;
		}
		changes.push(...read.value.changes);
		picks.push(...read.value.picks);
	}
	return {
		value: {
			apply: (base) => {
				const run: AudioRecorderSettings = { ...base };
				for (const change of changes) {
					change(run);
				}
				return run;
			},
			picks,
		},
	};
}

/**
 * The model each of the settings' engines has, as the parameters that state
 * it. An engine with no model to choose, or with none picked, states none.
 * @param settings - The settings to state
 */
function currentModels(
	settings: AudioRecorderSettings,
): [param: string, value: string][] {
	return MODELS.flatMap((option): [string, string][] => {
		const id = engineChoice(option).current(settings);
		const model = option.engine(id)?.models?.model(settings) ?? '';
		return model.trim() === '' ? [] : [[option.param, model]];
	});
}

/**
 * Every option as the settings hold it, whether or not a run reads it back.
 * @param settings - The settings to state
 * @returns Each parameter with its value, in the order they are applied
 */
function heldRunOptions(
	settings: AudioRecorderSettings,
): [param: string, value: string][] {
	return [
		// The setting may be left empty to detect the language, and a line
		// with no value does not read back, so it is stated as the word that
		// means the same.
		[
			LANGUAGE_PARAM,
			settings.transcriptionLanguage.trim() || AUTO_LANGUAGE,
		],
		...CHOICES.map((option): [string, string] => [
			option.param,
			option.current(settings),
		]),
		...currentModels(settings),
		...SWITCHES.map((option): [string, string] => [
			option.param,
			switchWord(option.current(settings)),
		]),
		...TEXTS.map((option): [string, string] => [
			option.param,
			option.current(settings).trim(),
		]),
		...NUMBERS.map((option): [string, string] => [
			option.param,
			String(option.current(settings)),
		]),
		...PROFILES.map((option): [string, string] => [
			option.param,
			selectedProfile(settings, option.kind)?.name ?? NO_PROFILE_NAME,
		]),
	];
}

/**
 * States the settings as the parameters that would reproduce them: what
 * transcriptionRun reads back into the same run. Every parameter is stated,
 * so the text holds the whole run and leaves nothing to the settings it is
 * later read over; the prompt profile of every task is among them, so the
 * task can be changed for a run and still find its own.
 *
 * Only a value the run reads back is stated. The settings can hold one it
 * refuses - a language stored before its row checked it, or a data file
 * edited by hand - and a line stating it would make every text built from
 * here refuse to read, a preset completed on load among them. Such an
 * option stays with the settings, as it did before it was stated.
 * @param settings - The settings to state
 * @returns Each parameter with its value, in the order they are applied
 */
export function currentRunOptions(
	settings: AudioRecorderSettings,
): [param: string, value: string][] {
	const carried = carriedOptions(settings);
	return heldRunOptions(settings).filter(
		([param, value]) =>
			!carried.has(param) &&
			!isRefusal(transcriptionRun(settings, { [param]: value })),
	);
}

/**
 * The options a run has from a preset's template file rather than from any
 * profile a text can name: the note template the file carries is no stored
 * template, and a preset saved from the run would name one by its name, which
 * is the preset's, and find another or none.
 * @param settings - The settings of the run
 * @returns The parameters stated by none of the texts built from here
 */
function carriedOptions(settings: AudioRecorderSettings): ReadonlySet<string> {
	return isPresetTemplateId(
		selectedProfileId(settings, ProfileKindId.LlmTemplate),
	)
		? new Set([TEMPLATE_PARAM])
		: new Set();
}
