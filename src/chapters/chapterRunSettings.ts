/**
 * The choices one chapter generation is made with - the guidance profile, the
 * engine, and that engine's model - and how they become the stored defaults.
 *
 * A run starts from the default preset, as every run does, and the choices
 * made for it become the next defaults. The dialog and the command line
 * both go through here, which is what keeps "the run used this model" and
 * "the next run defaults to this model" one fact rather than two that a
 * second surface could let drift apart.
 * @module chapters/chapterRunSettings
 */

import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	ProfileKindId,
	profileIdNamed,
	selectedProfileId,
	setSelectedProfileId,
} from '../settings/profiles';
import { ensureSelectedInList } from '../settings/modelList';
import { vendorEngine } from '../providers/providers';
import { applyEngineSettings } from '../providers/engineSettings';
import {
	jobLlmVendor,
	LLM_VENDOR_IDS,
	LlmJobId,
} from '../transcription/llm/vendors';
import { isRefusal } from '../utils/refusal';

/** The job these choices configure. */
const CHAPTERS_JOB = LlmJobId.AutoChapters;

/**
 * Writes the choices a run changed into the live settings: the engine
 * chapters are generated with, that engine's model, and the guidance profile.
 *
 * A run starts from the default preset, so its copy holds the preset's
 * choices as well as the user's. Only what the user changed from where the
 * run started becomes the next default: a preset's engine is the preset's,
 * and written into the general settings it would outlive the preset.
 *
 * Each choice is judged on its own: the engine when it changed, and the
 * model when it differs from the model the start held for the run's engine.
 * Judged together, a run that changed only the model would also write the
 * engine it started on, which under a default preset is the preset's. And a
 * run that only switched to an engine the preset gave a model would write
 * that model. Only the run's engine gets a model, so an engine the dialog was
 * merely switched through keeps the id it had.
 * Where the run's engine serves one catalogue for both jobs, the model
 * committed here is the one transcription reads, which is what the engine row
 * says before the choice is made rather than after.
 * @param live - The plugin's settings, updated in place
 * @param start - The settings the run started from
 * @param run - The run's copy holding the choices
 */
export function commitChapterRunSettings(
	live: AudioRecorderSettings,
	start: AudioRecorderSettings,
	run: AudioRecorderSettings,
): void {
	if (run.chaptersLlmProvider !== start.chaptersLlmProvider) {
		live.chaptersLlmProvider = run.chaptersLlmProvider;
	}
	const vendor = jobLlmVendor(run, CHAPTERS_JOB);
	const model = vendor.settings.model(run);
	if (model !== vendor.settings.model(start)) {
		applyEngineSettings(live, vendorEngine(vendor.id).id, { model });
	}
	const profile = selectedProfileId(run, ProfileKindId.ChapterPrompt);
	if (profile !== selectedProfileId(start, ProfileKindId.ChapterPrompt)) {
		setSelectedProfileId(live, ProfileKindId.ChapterPrompt, profile);
	}
}

/** Choices typed for one run, each optional. */
export interface ChapterRunChoices {
	/** Guidance profile name, or `none` for the base prompt alone. */
	readonly profile?: string | null;
	/** Engine id. */
	readonly llm?: string | null;
	/** Model id of that engine. */
	readonly model?: string | null;
}

/**
 * Applies typed choices to a run's copy of the settings, checking each against
 * what the dialog would have offered: a profile of the chapter kind, an engine
 * that answers prompts, a model in that engine's list.
 * @param run - The run's copy, updated in place
 * @param choices - What was typed
 * @returns Null once applied, or the sentence naming what is not offered
 */
export function applyChapterRunChoices(
	run: AudioRecorderSettings,
	choices: ChapterRunChoices,
): string | null {
	if (choices.profile) {
		const picked = profileIdNamed(
			run.profiles,
			ProfileKindId.ChapterPrompt,
			choices.profile,
		);
		if (isRefusal(picked)) {
			return picked.refusal;
		}
		setSelectedProfileId(run, ProfileKindId.ChapterPrompt, picked.value);
	}
	if (choices.llm) {
		const llm = LLM_VENDOR_IDS.find((id) => id === choices.llm);
		if (!llm) {
			return `llm=${choices.llm} is not one of: ${LLM_VENDOR_IDS.join(', ')}.`;
		}
		run.chaptersLlmProvider = llm;
	}
	if (choices.model) {
		const vendor = jobLlmVendor(run, CHAPTERS_JOB);
		const models = ensureSelectedInList(
			vendor.settings.models(run),
			vendor.settings.model(run),
		);
		if (!models.includes(choices.model)) {
			return `model=${choices.model} is not in the ${vendor.label} model list: ${models.join(', ')}.`;
		}
		applyEngineSettings(run, vendorEngine(vendor.id).id, {
			model: choices.model,
		});
	}
	return null;
}
