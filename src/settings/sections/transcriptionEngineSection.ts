/**
 * The provider fields no declarative control type covers: the local
 * whisper.cpp file paths.
 * @module settings/sections/transcriptionEngineSection
 */

import {
	LOCAL_WHISPER_MODEL_NAMES,
	LOCAL_WHISPER_MODELS_DOC_URL,
	TRANSCRIPTION_PROVIDER_IDS,
} from '../../constants';
import { addText, type SettingsSectionContext } from '../settingControls';
import { isProviderAvailableOnPlatform } from '../../transcription/providers/capabilities';

/** Local whisper.cpp engine fields (binary path, model path, extra args). */
export function renderLocalWhisperSettings(ctx: SettingsSectionContext): void {
	// A stored local-whisper selection synced to a platform that cannot
	// run it (mobile) keeps its fields visible but blocked, so the user
	// sees why transcription will not run instead of editable settings
	// that quietly do nothing.
	const unavailable = !isProviderAvailableOnPlatform(
		TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
	);
	const unavailableHint = unavailable
		? ' Local whisper.cpp is not available on this device; pick a cloud engine to transcribe here.'
		: '';

	addText(ctx, {
		name: 'whisper.cpp binary path',
		desc: `Absolute path to the whisper.cpp executable.${unavailableHint}`,
		get: () => ctx.settings.localWhisperBinaryPath,
		set: (v) => (ctx.settings.localWhisperBinaryPath = v),
		disabled: unavailable,
	});

	addText(ctx, {
		name: 'Model path',
		desc: `Absolute path to a GGML model file (.bin). Download one of: ${LOCAL_WHISPER_MODEL_NAMES.join(', ')} (names ending in .en are English-only).`,
		helpLink: {
			label: 'Download whisper.cpp models',
			url: LOCAL_WHISPER_MODELS_DOC_URL,
		},
		get: () => ctx.settings.localWhisperModelPath,
		set: (v) => (ctx.settings.localWhisperModelPath = v),
		disabled: unavailable,
	});

	addText(ctx, {
		name: 'Extra arguments',
		desc: 'Optional extra CLI arguments, space-separated.',
		get: () => ctx.settings.localWhisperExtraArgs,
		set: (v) => (ctx.settings.localWhisperExtraArgs = v),
		disabled: unavailable,
	});
}
