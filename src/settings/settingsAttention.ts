/**
 * What the settings, as they stand, would stop a run on.
 *
 * From 1.13.1 a page's entry can carry a status indicator beside the value it
 * reports, and the framework's rule for it is narrow: the indicator says only
 * that there is something on the page worth opening, while the explanation
 * stays on the page it leads to. What counts as something is the question this
 * module answers.
 *
 * It answers it in one place because the same state has to be reported by every
 * entry on the way in. A vault whose transcription engine has no key must say
 * so on Transcription, on Engines under it, and on that engine's own page: an
 * indicator on the first of them and nothing on the second sends the user down
 * a trail that goes cold one row in.
 *
 * Only states a run would fail on are reported. "This could be configured
 * further" would be on permanently, and an indicator that is always on says
 * nothing.
 * @module settings/settingsAttention
 */

import {
	accountKeyMissing,
	accountOf,
	engineOfTranscription,
	engineOfVendor,
	missingModelMessage,
	type EngineDescriptor,
} from '../providers/providers';
import {
	isRetired,
	selectedModelRetirement,
} from '../providers/modelRetirements';
import { LOCAL_WHISPER_SETUP_MESSAGE } from '../constants';
import { unavailableEngineRefusal } from '../transcription/providers/capabilities';
import {
	getOrderedTrackSources,
	isMultiTrackSessionEnabled,
	surplusSystemAudioTracks,
} from '../recording/AudioStreamHandler';
import {
	type AudioRecorderSettings,
	type LlmProviderId,
	type TranscriptionProviderId,
	quickNotesAvailable,
	quickNoteTranscriptionSettings,
} from './settingsSchema';
import { resolveQuickNotePrompt } from './profileResolution';
import { runsPostProcessing } from '../transcription/llmPostProcess';

/**
 * The indicator a page entry can carry. The one member is the framework's own
 * (`SettingDefinitionPage.status`), named here because the predicates below
 * are the only writers of it; a page with nothing to report gets null.
 */
export const PageStatus = {
	/** The value on the page needs the user's attention. */
	Warning: 'warning',
} as const;

/** A page entry's status: the indicator, or nothing. */
export type PageStatus = (typeof PageStatus)[keyof typeof PageStatus] | null;

/**
 * Why a run calling this engine would be refused, or null when none would be.
 *
 * The halves are the ones the factories refuse on, and the sentence is the one
 * they throw: an engine reached over an account needs that account's key and
 * one model id out of its catalogue, and the local engine needs both of its
 * paths - a binary with no model file is as unrunnable as no binary at all.
 * Saying it in the engine's own words is what lets a caller outside the
 * settings - the command line - answer with the reason instead of starting
 * something that cannot work.
 * @param settings - Live settings, read for this engine's fields
 * @param engine - The engine being asked about
 * @returns The refusal, or null where the engine is ready
 */
export function engineSetupReason(
	settings: AudioRecorderSettings,
	engine: EngineDescriptor,
): string | null {
	const account = accountOf(engine);
	if (!account) {
		return settings.localWhisperBinaryPath === '' ||
			settings.localWhisperModelPath === ''
			? LOCAL_WHISPER_SETUP_MESSAGE
			: null;
	}
	if (accountKeyMissing(account, settings)) {
		return account.missingKeyMessage;
	}
	return engine.models !== null && engine.models.model(settings) === ''
		? missingModelMessage(engine)
		: null;
}

/**
 * Whether an engine is missing part of what a run needs from it.
 * @param settings - Live settings, read for this engine's fields
 * @param engine - The engine being asked about
 * @returns Whether a run calling it now would be refused
 */
export function engineNeedsSetup(
	settings: AudioRecorderSettings,
	engine: EngineDescriptor,
): boolean {
	return engineSetupReason(settings, engine) !== null;
}

/**
 * Whether a run calling this engine now would fail: refused for what is not set
 * up, or sent to a model its vendor has shut down. A shutdown still ahead is
 * not one of them; the engine's page and the run announce it.
 * @param settings - Live settings, read for this engine's fields
 * @param engine - The engine being asked about
 */
function engineCannotRun(
	settings: AudioRecorderSettings,
	engine: EngineDescriptor,
): boolean {
	const retirement = selectedModelRetirement(settings, engine.id);
	return (
		engineNeedsSetup(settings, engine) ||
		(retirement !== undefined && isRetired(retirement))
	);
}

/**
 * The engines this vault actually calls, as its jobs stand.
 *
 * A job that is switched off calls nothing, and an engine nobody calls is not
 * misconfigured by holding no key - most vaults will never enter one for the
 * three services they do not use. So the question is asked per job, from the
 * same fields the runs read.
 * @param settings - Live settings, read for each job's switch and engine
 * @returns Each engine some enabled job would call, without repeats
 */
export function enginesInUse(
	settings: AudioRecorderSettings,
): EngineDescriptor[] {
	const called: EngineDescriptor[] = [];
	const speechJobs: Array<[boolean, TranscriptionProviderId]> = [
		[settings.transcriptionEnabled, settings.transcriptionProvider],
		[
			quickNotesAvailable(settings),
			settings.quickNoteTranscriptionProvider,
		],
	];
	for (const [enabled, providerId] of speechJobs) {
		const speech = enabled ? engineOfTranscription(providerId) : undefined;
		if (speech && !called.includes(speech)) {
			called.push(speech);
		}
	}
	const jobs: Array<[boolean, LlmProviderId]> = [
		[runsPostProcessing(settings), settings.llmProvider],
		[
			settings.transcriptionEnabled &&
				settings.transcriptionAdvancedEnabled,
			settings.advancedLlmProvider,
		],
		[
			settings.transcriptionAutoChaptersEnabled,
			settings.chaptersLlmProvider,
		],
		// A quick note calls its engine only when a profile rewrites it;
		// plain dictation is transcription alone.
		[
			quickNotesAvailable(settings) &&
				resolveQuickNotePrompt(settings) !== '',
			settings.quickNoteLlmProvider,
		],
	];
	for (const [enabled, vendorId] of jobs) {
		if (!enabled) {
			continue;
		}
		const engine = engineOfVendor(vendorId);
		if (engine && !called.includes(engine)) {
			called.push(engine);
		}
	}
	return called;
}

/**
 * The status of one engine's own page: set only for an engine some enabled job
 * calls, because an unused engine holding no key is a vault that never uses it
 * rather than one with something to fix.
 * @param settings - Live settings
 * @param engine - The engine whose page is being declared
 */
export function engineStatus(
	settings: AudioRecorderSettings,
	engine: EngineDescriptor,
): PageStatus {
	return enginesInUse(settings).includes(engine) &&
		engineCannotRun(settings, engine)
		? PageStatus.Warning
		: null;
}

/**
 * The status of the entries that lead to the engines: the Engines page, and the
 * Transcription page above it. Both report the same thing, because every engine
 * a job calls is configured under both of them, and an indicator that stops at
 * the first row is one the user cannot follow.
 * @param settings - Live settings
 */
export function enginesStatus(settings: AudioRecorderSettings): PageStatus {
	return enginesInUse(settings).some((engine) =>
		engineCannotRun(settings, engine),
	)
		? PageStatus.Warning
		: null;
}

/**
 * The status of the multi-track page: set where the capture is switched on and
 * no track has an input, which is a session that would open no microphone and
 * record nothing, or where more than one track asks for the system output,
 * which is a session the capture refuses outright.
 *
 * A track left unassigned below that is not reported. Capture asks
 * {@link getOrderedTrackSources} which tracks to open and it skips the empty
 * ones, so three configured tracks with two devices record two tracks - a
 * working session, and one an indicator would sit on permanently. The question
 * is asked through that same function rather than by walking the slots again,
 * so what the entry warns about cannot drift from what a recording does.
 * @param settings - Live settings
 */
export function multiTrackStatus(settings: AudioRecorderSettings): PageStatus {
	// The same two questions capture asks, in the same order: is this a
	// multi-track session at all - the switch, and a platform that has the
	// capture - and then which tracks it would open.
	if (!isMultiTrackSessionEnabled(settings)) {
		return null;
	}
	const tracks = getOrderedTrackSources(settings);
	// The second reason is asked through the same function the capture asks,
	// so the entry cannot warn about a session that would record, or stay
	// quiet in front of one that would be refused.
	return tracks.length === 0 || surplusSystemAudioTracks(tracks).length > 0
		? PageStatus.Warning
		: null;
}

/**
 * Why a transcription started now would be refused, or null when none would be.
 *
 * The three answers a run gives before it reaches an engine: the feature is
 * off, the engine cannot run on this device, or it is not configured. Asked by
 * the surfaces that start a transcription without a user in front of them, so
 * that a job which cannot work is refused with its reason rather than started.
 * @param settings - Live settings
 * @returns The refusal, or null where a transcription could run
 */
export function transcriptionRefusal(
	settings: AudioRecorderSettings,
): string | null {
	if (!settings.transcriptionEnabled) {
		return 'Transcription is switched off in settings.';
	}
	const unavailable = unavailableEngineRefusal(
		settings.transcriptionProvider,
	);
	if (unavailable) {
		return unavailable;
	}
	const engine = engineOfTranscription(settings.transcriptionProvider);
	if (!engine) {
		return 'The selected transcription engine is not one this plugin serves.';
	}
	return engineSetupReason(settings, engine);
}

/**
 * Why a quick note started now would be refused, or null when none would be.
 *
 * Asked before the microphone opens rather than after the dictation, because
 * a refusal found once the user has finished speaking throws away what they
 * said. A quick note transcribes with an engine of its own, so every reason a
 * transcription on that engine is refused is one here too, and a note that a
 * profile rewrites also needs the engine that profile calls.
 * @param settings - Live settings
 * @returns The refusal, or null where a quick note could run
 */
export function quickNoteRefusal(
	settings: AudioRecorderSettings,
): string | null {
	if (!settings.quickNotesEnabled) {
		return 'Quick notes are switched off in settings.';
	}
	const transcription = transcriptionRefusal(
		quickNoteTranscriptionSettings(settings),
	);
	if (transcription !== null || resolveQuickNotePrompt(settings) === '') {
		return transcription;
	}
	const engine = engineOfVendor(settings.quickNoteLlmProvider);
	if (!engine) {
		return 'The quick note rewrite engine is not one this plugin serves.';
	}
	return engineSetupReason(settings, engine);
}
