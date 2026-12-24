/**
 * What a run says when its engine, as the settings reach it, calls something
 * the vendor has shut down or is about to.
 * @module transcription/retirementNotice
 */

import { Notice } from 'obsidian';
import { retirementMessage, retirementOf } from '../providers/modelRetirements';
import { engineOfTranscription } from '../providers/providers';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { effectiveSpeechTranslation } from './providers/capabilities';

/**
 * The retirement a run with these settings meets, as the user is told it.
 * @param settings - The run's settings
 * @param translateToEnglish - Whether the run asks for the speech in English;
 *   a dictation never does, whatever the settings say
 * @returns The message, or null when nothing the run calls is retired
 */
export function transcriptionRetirementNotice(
	settings: AudioRecorderSettings,
	translateToEnglish = settings.transcriptionTranslateToEnglish,
): string | null {
	const engine = engineOfTranscription(settings.transcriptionProvider);
	if (!engine) {
		return null;
	}

	const retirement = retirementOf(settings, {
		engine: engine.id,
		model: engine.models?.model(settings) ?? '',
		translatesSpeech: effectiveSpeechTranslation(
			settings.transcriptionProvider,
			translateToEnglish,
		),
	});

	return retirement ? retirementMessage(retirement) : null;
}

/**
 * Tells the user at a run that something it calls is retired or about to be.
 * @param settings - The run's settings
 * @param translateToEnglish - Whether the run asks for the speech in English
 */
export function announceRetirement(
	settings: AudioRecorderSettings,
	translateToEnglish: boolean,
): void {
	const notice = transcriptionRetirementNotice(settings, translateToEnglish);
	if (notice) {
		new Notice(notice);
	}
}
