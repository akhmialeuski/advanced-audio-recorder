/**
 * What the vendors are shutting down, and what a user of it is told.
 *
 * A vendor retires a model on a date it publishes months ahead, and a run on it
 * fails from then on. Every such date is one row of {@link RETIREMENTS}: the
 * settings that pick a model, the presets that name one and the runs that send
 * one all read it here, so the next retirement is one more row.
 *
 * A row is about a vendor's own endpoint, never about the model's name alone:
 * `whisper-1` ends at OpenAI, while the same engine pointed at Groq or at a
 * server of the user's own keeps working and has nothing to be warned about.
 * @module providers/modelRetirements
 */

import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	accountOf,
	ENGINE_IDS,
	ENGINES,
	type EngineId,
	EngineLabel,
	reachesVendorEndpoint,
} from './providers';

/** The operations of an engine a vendor can retire apart from its models. */
export const RetiredOperation = {
	/** Writing speech down in English (`/audio/translations`). */
	SpeechTranslation: 'speech-translation',
} as const;

/** One retired operation (derived from {@link RetiredOperation}). */
export type RetiredOperation =
	(typeof RetiredOperation)[keyof typeof RetiredOperation];

/** One thing a vendor shuts down. */
export interface Retirement {
	/** The engine that calls it. */
	readonly engine: EngineId;
	/** The vendor, as the message names it. */
	readonly vendor: string;
	/** The model id, or the operation where a whole endpoint goes. */
	readonly retires:
		{ readonly model: string } | { readonly operation: RetiredOperation };
	/** What the message calls it. */
	readonly name: string;
	/** The last day it is announced to work, as YYYY-MM-DD. */
	readonly date: string;
	/** What to use instead, as the end of "Use ...". */
	readonly instead: string;
}

/** What a user of either Voxtral Mini Transcribe 2 id moves to. */
const VOXTRAL_SUCCESSOR =
	'voxtral-mini-transcribe-latest (Voxtral Mini Transcribe 3, a public preview) or another transcription engine';

/**
 * Every announced retirement of something the plugin calls. Dates are the
 * vendors' own, read on December 22, 2026:
 * https://developers.openai.com/api/docs/deprecations and
 * https://docs.mistral.ai/models/overview.
 *
 * OpenAI names `gpt-transcribe` as the successor of `whisper-1`, which is not
 * repeated here: it documents no segment timestamps, and a transcript is
 * assembled from those.
 */
export const RETIREMENTS: readonly Retirement[] = [
	{
		engine: ENGINE_IDS.WHISPER_API,
		vendor: EngineLabel.OpenAi,
		retires: { model: 'whisper-1' },
		name: 'whisper-1',
		date: '2027-02-26',
		instead:
			'another transcription engine, such as Deepgram, or a Whisper model on another host, such as Groq',
	},
	{
		engine: ENGINE_IDS.WHISPER_API,
		vendor: EngineLabel.OpenAi,
		retires: { operation: RetiredOperation.SpeechTranslation },
		name: 'speech translation',
		date: '2027-02-26',
		instead:
			'the Translate task of LLM post-processing, or a Whisper host that serves /audio/translations',
	},
	// One model under its alias and its dated id.
	...['voxtral-mini-latest', 'voxtral-mini-2602'].map(
		(model): Retirement => ({
			engine: ENGINE_IDS.VOXTRAL,
			vendor: EngineLabel.Mistral,
			retires: { model },
			name: model,
			date: '2027-04-30',
			instead: VOXTRAL_SUCCESSOR,
		}),
	),
];

/** What a run, or a preset describing one, asks of an engine. */
export interface EngineUse {
	readonly engine: EngineId;
	readonly model: string;
	/** Whether speech is written down in English by the engine itself. */
	readonly translatesSpeech: boolean;
}

/**
 * Whether a retirement is about what an engine is used for.
 * @param retirement - The declared retirement
 * @param use - What is asked of the engine
 */
function concerns(retirement: Retirement, use: EngineUse): boolean {
	if (retirement.engine !== use.engine) {
		return false;
	}
	return 'model' in retirement.retires
		? retirement.retires.model === use.model.trim().toLowerCase()
		: use.translatesSpeech;
}

/**
 * The retirement that ends this use of an engine, or undefined when none does.
 * One at most: a model that goes takes its translations with it, so the model
 * is declared first and is the one named.
 * @param settings - Plugin settings, read for where the engine is reached
 * @param use - What is asked of the engine
 */
export function retirementOf(
	settings: AudioRecorderSettings,
	use: EngineUse,
): Retirement | undefined {
	const account = accountOf(ENGINES[use.engine]);
	if (!account || !reachesVendorEndpoint(account, settings)) {
		return undefined;
	}
	return RETIREMENTS.find((retirement) => concerns(retirement, use));
}

/**
 * The retirement of the model an engine is set to, or undefined.
 * @param settings - Plugin settings
 * @param engine - The engine being asked about
 */
export function selectedModelRetirement(
	settings: AudioRecorderSettings,
	engine: EngineId,
): Retirement | undefined {
	return retirementOf(settings, {
		engine,
		model: ENGINES[engine].models?.model(settings) ?? '',
		translatesSpeech: false,
	});
}

/**
 * Whether a retirement has happened: its day is over where the user is.
 * @param retirement - The declared retirement
 * @param now - The current time
 */
export function isRetired(retirement: Retirement, now = new Date()): boolean {
	// 24:00 is the end of that day, and a time with no zone is local.
	return now >= new Date(`${retirement.date}T24:00:00`);
}

/**
 * What a user of something retired, or about to be, is told.
 * @param retirement - The declared retirement
 * @param now - The current time
 */
export function retirementMessage(
	retirement: Retirement,
	now = new Date(),
): string {
	const { vendor, name, instead } = retirement;
	// Formatted in UTC because a bare date parses as midnight UTC, which is
	// the evening before in the Americas.
	const date = new Date(retirement.date).toLocaleDateString('en-US', {
		dateStyle: 'long',
		timeZone: 'UTC',
	});
	return isRetired(retirement, now)
		? `${vendor} shut down ${name} on ${date}, so it no longer works. Use ${instead}.`
		: `${vendor} shuts down ${name} on ${date}. Before then, switch to ${instead}.`;
}
