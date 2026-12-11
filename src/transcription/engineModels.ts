/**
 * Which engine a job's model belongs to in a run, and which other jobs share
 * that engine. An engine keeps one model, and two places keep that rule: the
 * preset form, which writes the model of every job on an engine when one
 * changes, and a preset laid under typed arguments, which drops the models a
 * typed engine or model overrides. Both read the engines here, so they cannot
 * disagree on whose model a line is.
 * @module transcription/engineModels
 */

import type { CliData } from 'obsidian';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { isRefusal } from '../utils/refusal';
import { MODELS, type ModelOption, statedEngine } from './runOptionTables';

/**
 * The id of the engine a model parameter belongs to in a run, '' when the
 * arguments name an engine there is none of. The one reading of "whose model
 * is this" that the preset form and a preset laid under typed arguments both
 * keep "an engine keeps one model" by.
 * @param option - The model parameter
 * @param live - The settings, read for an engine the arguments leave out
 * @param args - The arguments of the run
 */
export function modelEngineId(
	option: ModelOption,
	live: AudioRecorderSettings,
	args: CliData,
): string {
	const named = statedEngine(option, live, args);
	return isRefusal(named) ? '' : (named.value.engine?.id ?? '');
}

/**
 * The model parameters other than one that belong to the same engine in a
 * run: the jobs that must state the same model, since an engine keeps one.
 * @param option - The model parameter
 * @param live - The settings, read for an engine the arguments leave out
 * @param args - The arguments of the run
 */
export function modelsSharingEngine(
	option: ModelOption,
	live: AudioRecorderSettings,
	args: CliData,
): ModelOption[] {
	const engineId = modelEngineId(option, live, args);
	return MODELS.filter(
		(other) =>
			other !== option && modelEngineId(other, live, args) === engineId,
	);
}
