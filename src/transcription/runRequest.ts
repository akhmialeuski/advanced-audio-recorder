/**
 * What a transcription run sends to its engine: the options every request
 * carries and the parts the audio is cut into. A recording and a dictation
 * both plan their requests here.
 * @module transcription/runRequest
 */

import { Notice } from 'obsidian';
import { BYTES_PER_MB } from '../constants';
import { resolveDictionaryTermList } from '../settings/profileResolution';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import type { CancellationToken } from '../utils/cancellation';
import {
	audioContainerFromExtension,
	audioPrepOptions,
	ownStartSeconds,
	prepareAudio,
	type PreparedAudio,
	type PreparedPayload,
} from './audioPrep';
import { selectedEngineModel } from './costs';
import { describeDictionaryOmission } from './dictionaryBias';
import type { RecordingRange } from './partFailure';
import {
	effectiveLanguage,
	effectiveLanguages,
	effectiveSpeechTranslation,
	effectiveWordTimestamps,
} from './providers/capabilities';
import { planDictionaryBias } from './providers/engines';
import type {
	TranscribeOptions,
	TranscriptionProvider,
} from './providers/TranscriptionProvider';
import { announceRetirement } from './retirementNotice';

/** The audio of a run, in the container its extension names. */
export interface RunAudio {
	/** The recorded container bytes, which the run owns from here on. */
	readonly bytes: ArrayBuffer;
	/** Name the audio is uploaded under. */
	readonly fileName: string;
	/** Container extension without the dot. */
	readonly extension: string;
}

/**
 * Whether a run was asked for stretches of the recording rather than all of it.
 *
 * The single reading of the restriction, because two questions turn on it and
 * an answer they disagreed about is a defect either way: which parts are sent,
 * and whether what comes back describes the recording or only a piece of it. An
 * empty list is no restriction at all, the same as an absent one.
 * @param ranges - The stretches asked for, or undefined for all of it
 * @returns True when the run covers only part of the recording
 */
export function isRestrictedRun(
	ranges: readonly RecordingRange[] | undefined,
): ranges is readonly RecordingRange[] {
	return ranges !== undefined && ranges.length > 0;
}

/**
 * Keeps the prepared parts a restricted run asked for, or all of them when it
 * asked for the whole recording.
 *
 * A part is kept when it overlaps any requested stretch, which is what makes
 * the retry of a failed part send that part again: the plan is deterministic,
 * so the same recording prepares to the same boundaries and the part that
 * failed is the part that overlaps its own recorded bounds. A part with no
 * measured end is the whole-file path, which has nothing smaller to send and
 * is therefore kept for any request at all.
 * @param payloads - Everything the recording prepared to
 * @param ranges - The stretches asked for, or undefined for all of it
 * @returns The parts to transcribe, in order
 */
export function selectRanges(
	payloads: PreparedPayload[],
	ranges: readonly RecordingRange[] | undefined,
): PreparedPayload[] {
	if (!isRestrictedRun(ranges)) {
		return payloads;
	}
	return payloads.filter((payload) => {
		const end = payload.endSeconds;
		if (end === undefined) {
			return true;
		}
		return ranges.some(
			(range) =>
				ownStartSeconds(payload) < range.endSeconds &&
				end > range.startSeconds,
		);
	});
}

/**
 * The options every request of a run sends, and the dictionary terms they
 * were planned from.
 *
 * The dictionary is planned once per run: the selected profile's terms
 * (empty for None or a stale id) are dropped for an engine that cannot
 * bias, trimmed to the provider's cap, and bounded to a Whisper prompt's
 * token window, so a request never carries terms the provider would reject
 * or silently ignore. Whatever is dropped is told to the user here.
 * @param settings - The run's settings snapshot
 * @param token - Cancellation for the run, whose signal every request carries
 * @param wanted - What the run would like from the engine: speaker labels
 *   (already gated by the engine), word timings, and the speech translated
 *   into English. The last two are gated here.
 * @returns The request options and the resolved terms
 */
export function requestOptions(
	settings: AudioRecorderSettings,
	token: CancellationToken,
	wanted: {
		diarize: boolean;
		wordTimestamps: boolean;
		translateToEnglish: boolean;
	},
): { transcribeOptions: TranscribeOptions; dictionaryTerms: string[] } {
	const engineId = settings.transcriptionProvider;
	const spoken = settings.transcriptionLanguage;
	const model = selectedEngineModel(settings, engineId);

	const dictionaryTerms = resolveDictionaryTermList(settings);
	const dictionaryPlan = planDictionaryBias(engineId, model, dictionaryTerms);

	const dictionaryNotice = describeDictionaryOmission(dictionaryPlan);
	if (dictionaryNotice) {
		// Tell the user which terms will not bias this run instead of
		// implying every configured term was applied.
		new Notice(dictionaryNotice);
	}

	announceRetirement(settings, wanted.translateToEnglish);

	return {
		dictionaryTerms,
		transcribeOptions: {
			// Gated like diarize: an engine that detects the language
			// itself never sees a hint it would have to refuse, and a code
			// stored while another engine was selected stops travelling.
			language: effectiveLanguage(engineId, spoken),
			languages: effectiveLanguages(engineId, model, spoken),
			diarize: wanted.diarize,
			// Gated like diarize: an engine that returns segment-level
			// timing only never sees a request it would drop, and a stored
			// "on" left from an engine that reads it stops travelling.
			wordTimestamps: effectiveWordTimestamps(
				engineId,
				wanted.wordTimestamps,
			),
			dictionary: dictionaryPlan.applied.length
				? dictionaryPlan.applied
				: undefined,
			// Gated like diarize: an engine with no translating operation
			// never sees a request it has nothing to answer with.
			translateToEnglish: effectiveSpeechTranslation(
				engineId,
				wanted.translateToEnglish,
			),
			// Releases the request in flight the moment the user cancels,
			// not at the next chunk boundary.
			signal: token.signal,
		},
	};
}

/**
 * Plans the parts one run will send.
 *
 * The bytes come from the caller, which reads a recording from the vault
 * or already holds them - the dialog reads the file to probe its duration
 * for the cost estimate, and a dictation never had a file at all. They are
 * the run's from here on: a decode takes them (see `prepareAudio`), and
 * every send reads the parts preparation hands back, never these.
 * @param audio - The audio to prepare
 * @param settings - Live settings, read for the chunk size
 * @param provider - The engine, whose limits decide how the audio is split
 * @param diarize - Whether this run asks for speaker labels
 * @param knownDurationSeconds - The recording's length as its container
 *   states it, when the engine plans its parts from it
 * @returns The prepared payloads for the run
 */
export async function prepareParts(
	audio: RunAudio,
	settings: AudioRecorderSettings,
	provider: TranscriptionProvider,
	diarize: boolean,
	knownDurationSeconds?: number,
): Promise<PreparedAudio> {
	const prepared = await prepareAudio(
		audio.bytes,
		audio.fileName,
		audioContainerFromExtension(audio.extension),
		{
			...audioPrepOptions(
				provider.capabilities,
				provider.label,
				provider.requiresNetwork,
				Math.max(1, settings.transcriptionChunkMb) * BYTES_PER_MB,
				diarize,
			),
			knownDurationSeconds,
		},
	);

	if (prepared.diarizationSplitWarning) {
		// The recording was too long (or too large) for one request and had
		// to be split. Every engine numbers speakers per request, so labels
		// can differ between parts; tell the user rather than emitting
		// silently inconsistent speaker labels.
		new Notice(
			'Recording was split into parts for this engine; speaker labels may ' +
				'differ between parts. For consistent speakers, use an engine ' +
				'that takes a longer recording whole.',
		);
	}

	return prepared;
}
