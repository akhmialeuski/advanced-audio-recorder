/**
 * The rows that say a vendor is shutting down what the settings pick.
 *
 * One row per declared retirement, shown by a predicate rather than built only
 * when it applies: the framework asks predicates again after every change, so
 * the row comes and goes as the model or the base URL is edited, without the
 * tree being read again.
 * @module settings/sections/retirementRows
 */

import {
	engineOfTranscription,
	type EngineId,
} from '../../providers/providers';
import {
	type Retirement,
	retirementMessage,
	retirementOf,
	RETIREMENTS,
	selectedModelRetirement,
} from '../../providers/modelRetirements';
import type { AudioRecorderSettings } from '../settingsSchema';
import type { SettingGroupItem } from 'obsidian';

/**
 * The row of one retirement.
 * @param retirement - The declared retirement
 * @param visible - Whether it concerns what the settings pick
 */
function retirementRow(
	retirement: Retirement,
	visible: () => boolean,
): SettingGroupItem {
	return {
		name: `Shutdown notice: ${retirement.name}`,
		desc: retirementMessage(retirement),
		visible,
	};
}

/**
 * The notices for the model an engine is set to, for its own page.
 * @param settings - Live settings, read for the model and the endpoint
 * @param engine - The engine whose page this is
 */
export function modelRetirementRows(
	settings: AudioRecorderSettings,
	engine: EngineId,
): SettingGroupItem[] {
	return RETIREMENTS.filter(
		(retirement) =>
			retirement.engine === engine && 'model' in retirement.retires,
	).map((retirement) =>
		retirementRow(
			retirement,
			() => selectedModelRetirement(settings, engine) === retirement,
		),
	);
}

/**
 * The notices for translating speech with the engine recordings use, for the
 * place that switches it on.
 * @param settings - Live settings, read for the engine and its endpoint
 * @param translating - Whether the translation is on and shown
 */
export function translationRetirementRows(
	settings: AudioRecorderSettings,
	translating: () => boolean,
): SettingGroupItem[] {
	const current = (): Retirement | undefined => {
		const engine = engineOfTranscription(settings.transcriptionProvider);
		// Asked with no model: the operation goes whichever one is picked, and
		// the model's own notice stands on the engine's page.
		return engine && translating()
			? retirementOf(settings, {
					engine: engine.id,
					model: '',
					translatesSpeech: true,
				})
			: undefined;
	};
	return RETIREMENTS.filter(
		(retirement) => 'operation' in retirement.retires,
	).map((retirement) =>
		retirementRow(retirement, () => current() === retirement),
	);
}
