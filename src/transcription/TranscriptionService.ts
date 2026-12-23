/**
 * Orchestrates transcription: read the audio, prepare provider-ready
 * payloads (either the original container untouched when the provider
 * accepts it and it fits the limit, or a decoded 16 kHz mono WAV split
 * into upload-sized chunks), transcribe each payload through the configured
 * provider, stitch the results back onto the original timeline, render
 * Markdown (with clickable timecode links), and optionally post-process
 * with an LLM. LLM post-processing is best-effort: a failure falls back to
 * the raw transcript rather than discarding the completed work. A dictation
 * for a quick note runs the same preparation and parts over audio held in
 * memory and comes back as plain text, rewritten by its profile when one is
 * selected.
 * @module transcription/TranscriptionService
 */

import {
	isEmptyTemplate,
	templateCameOutEmpty,
	templateNotRendered,
	templatePassCalls,
} from './templatePassSetup';
import { Notice } from 'obsidian';
import type { App, TFile } from 'obsidian';
import { NEVER_CANCELLED, type CancellationToken } from '../utils/cancellation';
import {
	BYTES_PER_MB,
	MS_PER_SECOND,
	PLUGIN_LOG_PREFIX,
	TRANSCRIBE_CHUNK_PROGRESS_CEILING,
	TRANSCRIBE_RETRY_BASE_DELAY_MS,
	TRANSCRIBE_RETRY_MAX_ATTEMPTS,
	TRANSCRIBE_RETRY_MAX_DELAY_MS,
} from '../constants';
import { HttpError } from './httpClient';
import { delay } from '../utils/TimeUtils';
import type { WhisperResult } from './providers/whisperResponse';
import type {
	AudioRecorderSettings,
	LlmProviderId,
	TranscriptionProviderId,
} from '../settings/settingsSchema';
import {
	advancedTwoPassEnabled,
	quickNoteTranscriptionSettings,
} from '../settings/settingsSchema';
import {
	audioContainerFromExtension,
	audioPrepOptions,
	prepareAudio,
	ownStartSeconds,
	type PreparedAudio,
	type PreparedPayload,
} from './audioPrep';
import type {
	AudioPayload,
	TranscribeOptions,
	TranscriptionProvider,
} from './providers/TranscriptionProvider';
import { billedUsageOf, TranscriptTruncatedError } from './transcriptionErrors';
import { formatTimecode } from '../utils/TimeUtils';
import {
	buildTranscript,
	collectFirstTurns,
	plainText,
	renameSpeakers,
	segmentLanguages,
	stitchChunks,
	stripSpeakers,
} from './transcriptModel';
import { emptyNameMap } from '../sidecar/recordingSidecarModel';
import type {
	ParticipantUpdate,
	SpeakerEntry,
	TranscriptSection,
} from '../sidecar/recordingSidecarModel';
import {
	formatTranscriptMarkdown,
	type TimecodeLinkBuilder,
	transcriptMarkdownOptions,
} from './transcriptFormat';
import { timecodeLinkBuilder } from '../obsidian/timecodeRefs';
import {
	buildPostProcessPrompt,
	LlmTask,
	postProcessFailureNotice,
	quickNoteFailureNotice,
	type TextLlmTask,
	writesTemplateNote,
} from './llmPostProcess';
import { TranscriptTranslator } from './llm/TranscriptTranslator';
import { describeDictionaryOmission } from './dictionaryBias';
import {
	billedRunFeatures,
	planDictionaryBias,
	type BilledRunFeatures,
} from './providers/engines';
import {
	advancedBiasUnsupportedReason,
	advancedTwoPassWillRun,
} from './advanced/advancedBias';
import {
	AdvancedTwoPassRunner,
	type PassResult,
	reportAdvancedSkip,
	type TranscribePass,
} from './advanced/AdvancedTwoPassRunner';
import {
	missingPartsWarning,
	type PartFailure,
	type RecordingRange,
} from './partFailure';
import {
	PROMPT_KIND_OF_TASK,
	resolveDictionaryTermList,
	resolveLlmPrompt,
	resolveQuickNotePrompt,
	resolveRunParticipants,
} from '../settings/profileResolution';
import {
	ProfileKindId,
	selectedProfile,
	selectedProfileId,
} from '../settings/profiles';
import { ProfileTextSource } from '../settings/ProfileTextSource';
import {
	type ProfileNotesRead,
	readProfileNotes,
} from '../settings/ProfileNoteStore';
import { createLlmProvider, createTranscriptionProvider } from './factories';
import { sameEngine, vendorMaxTokens } from '../providers/providers';
import { jobVendorId, LlmJobId } from './llm/vendors';
import {
	effectiveDiarize,
	effectiveLanguage,
	effectiveLanguages,
	effectiveSpeechTranslation,
	effectiveWordTimestamps,
	undeliveredDiarizationNotice,
} from './providers/capabilities';
import type { LlmProvider } from './llm/LlmProvider';
import { runLlmStep, type LlmCostSink } from './llm/llmStep';
import type {
	Transcript,
	TranscriptSegment,
	TranscriptionUsage,
} from './TranscriptTypes';
import {
	type PromptExpander,
	type RunFactsSource,
	promptExpander,
} from './runFacts';
import {
	type NoteRendering,
	type TemplateNote,
	type WrittenTranscript,
	TemplatePass,
	noteRendering,
	templatePartProfiles,
	withTemplateProfileNotes,
} from './templatePass';
import {
	runTemplateCommands,
	type TemplaterRunSettings,
} from './templaterStep';
import type { NoteProperties } from '../templates/partProperties';
import { TemplateRenderError } from '../templates/TemplateEngine';
import {
	costFromUsage,
	resolveEnginePricing,
	selectedEngineModel,
	sumUsage,
} from './costs';
import { errorMessage } from '../errors';
import { joinSeams } from './partSeams';
import { runBounded } from '../utils/workerPool';
import { probeDurationSeconds } from '../utils/AudioFileAnalyzer';
import {
	judgePartTimeline,
	timelineFaultMessage,
	trimToPart,
	type PartSpan,
} from './partTimeline';

// Cancellation belongs to every long job, not to transcription alone, so it
// lives in utils and is re-exported here for the callers that already reach
// for it through the service.
export { NEVER_CANCELLED, type CancellationToken };

/** Options for a transcription run. */
export interface TranscribeRunOptions {
	/** Source note path used to generate relative timecode links. */
	notePathForLinks: string;
	/** Progress callback: fraction 0..1 and a short stage label. */
	onProgress?: ((fraction: number, label: string) => void) | undefined;
	/**
	 * Running-cost callback, invoked after each completed part with the
	 * cumulative cost so far, so a long multi-part run can show spending
	 * live rather than only at the end.
	 */
	onCost?: ((cost: TranscribeRunCost) => void) | undefined;
	/**
	 * Pre-read audio bytes to transcribe. When the caller already holds the
	 * file's bytes - the dialog reads them to probe the duration for the cost
	 * estimate - passing them here avoids reading the whole file a second
	 * time. Omitted, the service reads the file itself.
	 *
	 * Handed over rather than lent: a recording the engine cannot read as it
	 * stands is decoded from this very buffer, and the browser's decoder leaves
	 * it detached, so the caller does not read it again after the run starts.
	 */
	audioBytes?: ArrayBuffer | undefined;
	/** Cancellation token. */
	token?: CancellationToken | undefined;
	/**
	 * Recording sidecar access for speaker-name continuity: stored names are
	 * re-applied to a fresh diarized transcript and the roster is refreshed.
	 * Absent, the run is stateless and its speakers keep the engine labels.
	 */
	sidecar?: TranscriptionSidecarAccess | undefined;
	/**
	 * Stretches of the recording to transcribe, when the run is asked for
	 * some of it rather than all of it. Every prepared part outside them is
	 * dropped, so a retry of the parts that failed sends exactly those and is
	 * billed for exactly those.
	 *
	 * Omitted for an ordinary run, which transcribes the whole recording.
	 */
	onlyRanges?: readonly RecordingRange[];
	/**
	 * Skips the LLM cleanup, custom, and translation pass.
	 *
	 * For a caller that wants the segments and throws the rendered document
	 * away, which is what a top-up of the parts that failed does. The pass
	 * rewrites `markdown` and builds `translation`, neither of which such a
	 * caller reads, so running it spends real money on a paid API for an
	 * answer nothing receives - and spends it on a partial transcript, whose
	 * cleanup would be wrong for the whole document anyway.
	 *
	 * Omitted for an ordinary run, which writes what the pass produces.
	 */
	skipPostProcessing?: boolean | undefined;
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
 * How much audio a run sends, which is what the engine bills it for.
 *
 * Measured from the parts themselves rather than from the stretches a
 * restricted run asked for, because the two are not the same thing: a part is
 * sent whole, so a plan that has since grown coarser - a larger chunk size, an
 * engine that takes the recording in one request - sends more than was asked
 * for and is charged for all of it. Sizing the estimate by the request instead
 * quoted a top-up at the minutes it wanted rather than the minutes it sent.
 *
 * Null as soon as one part carries no measured end, which is the whole-file
 * path: its duration is never measured, so the honest answer is that this run
 * does not know how much it sent, and the estimate that depends on it says it
 * could not be priced rather than naming a figure that is short.
 * @param payloads - The parts the run will send, after any restriction
 * @returns Their total length in seconds, or null when a part has no bounds
 */
export function sentSeconds(
	payloads: readonly PreparedPayload[],
): number | null {
	let total = 0;
	for (const payload of payloads) {
		if (payload.endSeconds === undefined) {
			return null;
		}
		total += Math.max(0, payload.endSeconds - payload.offsetSeconds);
	}
	return total;
}

/**
 * Cost summary of a (partial or finished) transcription run, computed
 * from what the provider actually reported billing for.
 */
export interface TranscribeRunCost {
	/** Engine that ran. */
	engineId: string;
	/**
	 * Cost in USD, or null when it could not be priced (no built-in rate
	 * for the model, or the provider reported no billable usage).
	 */
	usd: number | null;
	/** Summed usage every completed part reported. */
	usage: TranscriptionUsage;
}

/** Result of a transcription run. */
export interface TranscribeRunResult {
	transcript: Transcript;
	/** Rendered Markdown for insertion into a note. */
	markdown: string;
	/** Cost of the run, from provider-reported usage. */
	cost: TranscribeRunCost;
	/**
	 * The parts this run could not transcribe, with the bounds that let them
	 * be asked for again. Empty when the run came back whole.
	 */
	missingParts: PartFailure[];
	/**
	 * Seconds of audio this run sent, which is what it was billed for and
	 * what sizes the estimate when the provider reports no usage. Null when a
	 * part carried no measured bounds; see {@link sentSeconds}.
	 */
	sentSeconds: number | null;
	/**
	 * The translation, when the run was asked for one. Carried beside the
	 * transcript rather than in place of it: a translation is a second
	 * document with the same timings, and the original is what the recording
	 * actually says.
	 */
	translation?: TranscriptTranslation;
	/**
	 * What a note template changed about the transcript lines it wrote, over
	 * the settings; undefined when no template wrote the note.
	 */
	noteTranscript?: WrittenTranscript | undefined;
	/**
	 * The template that wrote the note and the properties its parts give it;
	 * undefined when no template did.
	 */
	noteTemplate?: AppliedNoteTemplate | undefined;
	/**
	 * The recording's note as the run ends, which a note template's Templater
	 * commands may have renamed or moved; '' for none.
	 */
	notePath: string;
}

/** What a note template a run applied adds to writing the note. */
export interface AppliedNoteTemplate {
	/** Name of the template, for the name of a note written apart. */
	readonly name: string;
	/** The properties its parts write to the note. */
	readonly properties: NoteProperties;
	/** The terms its glossary parts named, to offer to the dictionary. */
	readonly terms?: readonly string[] | undefined;
}

/**
 * The template a rewrite applied, as writing the note needs it.
 * @param note - What the rewrite came to
 * @returns Undefined when no template wrote it
 */
function appliedNoteTemplate(
	note: TemplateNote,
): AppliedNoteTemplate | undefined {
	return note.templateName === undefined
		? undefined
		: {
				name: note.templateName,
				properties: note.properties,
				terms: note.terms,
			};
}

/** A translated transcript and the Markdown rendered from it. */
export interface TranscriptTranslation {
	/** The translated transcript; same timings, same speakers. */
	transcript: Transcript;
	/** Rendered Markdown for insertion into a note. */
	markdown: string;
	/** The language it was translated into, used to name its file. */
	language: string;
}

/** Raised when a run is cancelled. */
export class TranscriptionCancelledError extends Error {
	constructor() {
		super('Transcription cancelled');
		this.name = 'TranscriptionCancelledError';
	}
}

/**
 * The narrow slice of the recording sidecar store the service needs: read the
 * stored transcript section (for previously assigned speaker names) and write
 * the refreshed roster back. Kept structural so tests can stub it without the
 * real store.
 */
export interface TranscriptionSidecarAccess {
	/** Returns the stored transcript section for a recording path. */
	getTranscript(path: string): Promise<TranscriptSection>;
	/**
	 * Replaces the speaker roster for a recording path and, in the same write,
	 * merges the run's participant roster into the recording's own.
	 */
	setSpeakers(
		path: string,
		entries: readonly SpeakerEntry[],
		participants?: ParticipantUpdate,
	): Promise<void>;
}

/**
 * Provider factories the service depends on. Injectable so tests can supply
 * deterministic providers; defaults build the real providers from settings.
 */
export interface TranscriptionServiceDeps {
	/**
	 * Where the run reports the estimated cost of each LLM call it makes (the
	 * post-processing pass and the advanced context agents). Absent, the run
	 * still works and simply accounts nothing.
	 */
	costSink?: LlmCostSink | undefined;
	/** Builds the transcription provider from settings. */
	createProvider?: (settings: AudioRecorderSettings) => TranscriptionProvider;
	/** Builds the LLM provider for the engine a job names. */
	createLlm?: (
		settings: AudioRecorderSettings,
		vendorId: LlmProviderId,
	) => LlmProvider;
	/**
	 * Reads how long a recording is without decoding it, or null when
	 * neither its container nor the browser could say. Asked only for an
	 * engine that plans its parts from the length instead of decoding.
	 */
	readDurationSeconds?: (file: TFile) => Promise<number | null>;
}

/**
 * What a transcription pass needs that does not change between the two passes
 * of a run: the parts, the engine, the cancellation, and where progress, cost
 * and discarded usage are reported.
 */
interface PassContext {
	readonly payloads: readonly PreparedPayload[];
	/**
	 * Where the recording's last part ends, in seconds, or undefined when the
	 * parts carry no measured end. Taken from the whole plan, because a top-up
	 * sends only some of its parts and the last of those need not end the
	 * recording.
	 */
	readonly recordingEndSeconds: number | undefined;
	readonly partCount: number;
	readonly provider: TranscriptionProvider;
	readonly token: CancellationToken;
	readonly discardedUsage: TranscriptionUsage[];
	readonly onProgress?:
		((fraction: number, label: string) => void) | undefined;
	readonly onCost?: ((cost: TranscribeRunCost) => void) | undefined;
	readonly runCost: () => TranscribeRunCost;
}

/** One pass over the parts: what it sends and where its outcome goes. */
interface PassRun {
	/** Provider options this pass sends. */
	readonly options: TranscribeOptions;
	/** Where this pass's transcribed parts accumulate (mutated). */
	readonly results: PassResult[];
	/** Where this pass's failures accumulate (mutated). */
	readonly failed: PartFailure[];
	/** How the stage is named while this pass runs. */
	readonly verb: string;
	/** The pass's progress so far, as a fraction of the run. */
	readonly progress: () => number;
}

/**
 * Everything a run's passes record against the parts it sends: what each pass
 * transcribed, what it lost, and the context both passes share, whose
 * `runCost` sums every billed request of the run.
 */
interface RunLedger {
	readonly context: PassContext;
	/** Parts the first pass transcribed, which are the fallback transcript. */
	readonly results: PassResult[];
	/** Parts the first pass could not transcribe. */
	readonly failedParts: PartFailure[];
	/**
	 * Billed results of the advanced second pass. Kept apart from the first
	 * pass's results but summed into the same run cost, since both passes are
	 * real - and on a paid API, billed - requests.
	 */
	readonly secondPassResults: PassResult[];
}

/** Audio held in memory, with no file in the vault behind it. */
export interface DictationAudio {
	/**
	 * The recorded container bytes, handed over to the run the way
	 * {@link TranscribeRunOptions.audioBytes} are.
	 */
	readonly bytes: ArrayBuffer;
	/** Container the bytes are in, as a file extension without the dot. */
	readonly extension: string;
}

/** What a dictation was charged for, with what prices it. */
export interface DictationCharge {
	/** Cost of the transcription, from provider-reported usage. */
	readonly cost: TranscribeRunCost;
	/** Seconds of audio sent; see {@link sentSeconds}. */
	readonly sentSeconds: number | null;
	/** The settings the run used, for pricing what it recorded. */
	readonly settings: AudioRecorderSettings;
}

/** Options for a dictation run. */
export interface DictateOptions {
	/** Progress callback: fraction 0..1 and a short stage label. */
	onProgress?: ((fraction: number, label: string) => void) | undefined;
	/**
	 * Told the charge so far as the run is billed, the last one being the
	 * whole of it, so a dictation that fails or is cancelled is counted too.
	 */
	onCharge?: ((charge: DictationCharge) => void) | undefined;
	/** Cancellation token. */
	token?: CancellationToken | undefined;
}

/** File name a dictation is uploaded under, before its extension. */
const DICTATION_FILE_STEM = 'quick-note';

/** One part of a run, and everywhere its outcome is recorded. */
interface PartRun {
	/** The active transcription provider. */
	readonly provider: TranscriptionProvider;
	/** The prepared part to transcribe. */
	readonly prepared: PreparedPayload;
	/** Per-request provider options (language, diarize, bias). */
	readonly providerOptions: TranscribeOptions;
	/** Cancellation for the run this part belongs to. */
	readonly token: CancellationToken;
	/** Human label for the part ('' for a single indivisible job). */
	readonly label: string;
	/**
	 * Where the recording's last part ends, in seconds, or undefined when the
	 * parts carry no measured end. Tells a part that ends the recording from
	 * one that ends mid-conversation.
	 */
	readonly recordingEndSeconds: number | undefined;
	/** Accumulates successful per-part transcripts (mutated). */
	readonly results: PassResult[];
	/** Accumulates recoverable per-part failures (mutated). */
	readonly failedParts: PartFailure[];
	/**
	 * Accumulates usage from billed-but-discarded truncated attempts, so their
	 * cost is counted even though their transcript is thrown away and retried
	 * (mutated).
	 */
	readonly discardedUsage: TranscriptionUsage[];
	/**
	 * Reports that the part is waiting before being sent again, so the dialog
	 * says the run is still working rather than sitting on a frozen line.
	 * @param waitMs - How long the run is about to wait
	 * @param label - The part that is waiting. Passed rather than captured,
	 *   because a subdivided piece carries its parent's callback and does not
	 *   share its label
	 */
	onRetryWait(waitMs: number, label: string): void;
}

/**
 * How long to wait before sending a part again, or null when it should not be
 * sent again at all.
 *
 * Retrying was designed around one situation - a model that truncated its own
 * answer, where the point is to send smaller input - and the far more common
 * class of failure had no place in it: the temporary refusals that come with
 * every paid endpoint. A rate limit is temporary by definition and clears in
 * seconds, and the plugin already told the user so while doing nothing about it
 * itself.
 *
 * What the provider asks for beats any guess, so `Retry-After` wins when it
 * arrives. A provider asking for longer than the run is willing to sit out is
 * telling the user to come back later rather than to wait, so the part is
 * reported missing instead of freezing the run on a dialog that says nothing is
 * happening.
 * @param error - What the attempt failed with
 * @param attempt - Which attempt just failed, counting from one
 * @returns The pause in milliseconds, or null to stop trying
 */
function retryWaitMs(error: unknown, attempt: number): number | null {
	if (attempt >= TRANSCRIBE_RETRY_MAX_ATTEMPTS) {
		return null;
	}
	if (!(error instanceof HttpError) || !error.retryable) {
		return null;
	}
	const advised = error.retryAfterMs;
	if (advised !== undefined) {
		return advised <= TRANSCRIBE_RETRY_MAX_DELAY_MS ? advised : null;
	}
	return Math.min(
		TRANSCRIBE_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1),
		TRANSCRIBE_RETRY_MAX_DELAY_MS,
	);
}

/**
 * The prompt of one post-processing task, with the run's facts filled in when
 * that task is the one that runs. The others are handed over as typed: the
 * request never sends them, so rendering one could only raise a notice about a
 * prompt the model never sees.
 * @param settings - The run's settings
 * @param task - The task whose prompt this is
 * @param expandPrompt - Fills the run's facts in
 */
function taskPrompt(
	settings: AudioRecorderSettings,
	task: LlmTask,
	expandPrompt: PromptExpander,
): string {
	const text = resolveLlmPrompt(settings, task);
	return task === settings.llmPostProcessTask ? expandPrompt(text) : text;
}

/**
 * Whether a buffer was transferred away, which leaves it empty for good.
 *
 * Read through the ES2024 `detached` property, typed here because the plugin
 * compiles against ES2022. A runtime without the property answers false, which
 * leaves the send to go ahead exactly as it did before the check existed.
 * @param buffer - The bytes about to be sent
 * @returns True when the buffer was detached
 */
function isDetached(buffer: ArrayBuffer): boolean {
	return (
		(buffer as ArrayBuffer & { readonly detached?: boolean }).detached ===
		true
	);
}

/**
 * Refuses to send audio that something has already used up.
 *
 * A part is sent more than once - again after a refusal the run waits out, and
 * again for the advanced second pass - and the browser's decoder empties any
 * buffer it is handed. Audio decoded inside a provider was exactly that: the
 * retry after a 503 found the bytes gone, and the run reported a decode
 * failure instead of the refusal it had been waiting out (issue #136).
 * Preparation now does every decode once, from bytes nothing reads again, so
 * this cannot happen on the shipping path; asked anyway because the failure
 * it stands guard over is a paid upload of nothing, or an error naming the
 * wrong cause, and both are far easier to fix when they say what they are.
 * @param payload - The part about to be sent
 * @param label - The part, as the run names it ('' for a single-part run)
 * @throws When the part's bytes were detached before the send
 */
function assertUnconsumed(payload: AudioPayload, label: string): void {
	if (isDetached(payload.data)) {
		throw new Error(
			`The audio for ${label || 'the recording'} was used up before it ` +
				'could be sent. This is a defect in the plugin; please report it.',
		);
	}
}

/**
 * The part as its answer is judged, or null when the answer is taken as it
 * is: the engine measures its timecodes on the audio, or the part's end was
 * never measured, as on the whole-file path.
 * @param part - The part being transcribed
 * @returns Its length and whether it ends the recording
 */
function estimatedSpan(part: PartRun): PartSpan | null {
	const { prepared, recordingEndSeconds } = part;
	if (
		!part.provider.capabilities.estimatesTimecodes ||
		prepared.endSeconds === undefined
	) {
		return null;
	}
	return {
		durationSeconds: prepared.endSeconds - prepared.offsetSeconds,
		isLast:
			recordingEndSeconds === undefined ||
			prepared.endSeconds >= recordingEndSeconds,
	};
}

/**
 * An answer with every line ending inside the part it was sent for. The line
 * the part's end cut off is kept, ending where the part ends.
 * @param result - The answer kept for the part
 * @param span - The part, when its timecodes are the model's estimate
 * @returns The answer, trimmed to the part when there is a span to trim to
 */
function fittedToPart<T extends { segments: TranscriptSegment[] }>(
	result: T,
	span: PartSpan | null,
): T {
	return span
		? {
				...result,
				segments: trimToPart(result.segments, span.durationSeconds),
			}
		: result;
}

/**
 * Tells the user when an endpoint they declared as diarizing answered a
 * diarized run without a single speaker label. That is the one sign the
 * declaration is wrong, so it is named rather than passed off as a transcript
 * without speakers. The rule itself lives with the capability it is about.
 * @param id - The run's transcription engine id
 * @param run - What the run asked for and the speakers it came back with
 */
function reportUndeliveredDiarization(
	id: TranscriptionProviderId,
	run: Parameters<typeof undeliveredDiarizationNotice>[1],
): void {
	const notice = undeliveredDiarizationNotice(id, run);
	if (notice) {
		new Notice(notice);
	}
}

/**
 * The payload a provider is lent for a part: its bytes, and what the plan
 * knows about the stretch they cover.
 * @param prepared - The planned part
 * @param data - Its bytes, materialized
 * @returns The payload
 */
function payloadOf(prepared: PreparedPayload, data: ArrayBuffer): AudioPayload {
	const { contentType, filename, offsetSeconds, endSeconds, clip } = prepared;
	return {
		data,
		contentType,
		filename,
		offsetSeconds,
		...(endSeconds === undefined
			? {}
			: { durationSeconds: endSeconds - offsetSeconds }),
		...(clip ? { clip } : {}),
	};
}

/**
 * Where a transcribed part sits among its neighbours: what the pass needs to
 * join it to the part before it.
 * @param prepared - The planned part
 * @returns Its lead-in and its end, each when the plan has one
 */
function placeOf(
	prepared: PreparedPayload,
): Pick<PassResult, 'leadInSeconds' | 'endSeconds'> {
	const { leadInSeconds, endSeconds } = prepared;
	return {
		...(leadInSeconds === undefined ? {} : { leadInSeconds }),
		...(endSeconds === undefined ? {} : { endSeconds }),
	};
}

/**
 * Binds a provider to the run it serves, so that an `await using` releases
 * what the provider kept for the run's parts when the run ends, however it
 * ended. A provider that keeps nothing has nothing to release.
 * @param provider - The run's provider
 * @returns The provider, released with the scope it is bound in
 */
function releasedWithRun(
	provider: TranscriptionProvider,
): { provider: TranscriptionProvider } & AsyncDisposable {
	return {
		provider,
		[Symbol.asyncDispose]: async () => {
			await provider.dispose?.();
		},
	};
}

/**
 * Runs the full transcription pipeline for an audio file.
 */
export class TranscriptionService {
	private readonly createProvider: (
		settings: AudioRecorderSettings,
	) => TranscriptionProvider;
	private readonly createLlm: (
		settings: AudioRecorderSettings,
		vendorId: LlmProviderId,
	) => LlmProvider;
	/** Where LLM spending is reported; undefined when nothing accounts it. */
	private readonly costSink: LlmCostSink | undefined;
	private readonly readDurationSeconds: (
		file: TFile,
	) => Promise<number | null>;

	constructor(
		private readonly app: App,
		private getSettings: () => AudioRecorderSettings,
		deps: TranscriptionServiceDeps = {},
	) {
		this.createProvider =
			deps.createProvider ?? createTranscriptionProvider;
		this.createLlm = deps.createLlm ?? createLlmProvider;
		this.costSink = deps.costSink;
		this.readDurationSeconds =
			deps.readDurationSeconds ??
			((file) => probeDurationSeconds(app, file));
	}

	/**
	 * Transcribes an audio file and returns the transcript and Markdown.
	 * @param file - Audio file to transcribe
	 * @param options - Run options
	 */
	async run(
		file: TFile,
		options: TranscribeRunOptions,
	): Promise<TranscribeRunResult> {
		// The glossary, the roster, and the prompt a profile keeps in a note are
		// read now, so the run applies the note as it stands when it starts.
		const { settings, unread } = await this.readRunProfiles();
		// Whatever the provider kept for the run's parts, such as a recording
		// uploaded once, goes with the run however it ended.
		await using lent = releasedWithRun(this.createProvider(settings));
		const provider = lent.provider;
		const token = options.token ?? NEVER_CANCELLED;
		// One gate for the whole run: a stale "on" left from a diarizing engine
		// is ignored and a non-diarizing engine never sends a field it would
		// silently drop. The same value decides both whether to request speaker
		// labels here and whether to strip any the provider returned (below), so
		// the request-time and output-time decisions can never diverge.
		const diarize = effectiveDiarize(
			settings.transcriptionProvider,
			settings.transcriptionDiarize,
			settings,
		);
		const { transcribeOptions, dictionaryTerms } = this.requestOptions(
			settings,
			token,
			{
				diarize,
				wordTimestamps: settings.transcriptionWordTimestamps,
				translateToEnglish: settings.transcriptionTranslateToEnglish,
			},
		);
		// One decision for whether the post-processing pass runs, read by the
		// pass below and by the warning about the prompt it would send.
		const postProcessing =
			settings.llmPostProcessEnabled && !options.skipPostProcessing;
		// The glossary, the roster, and the post-processing prompt of this run
		// may be read from notes, and a note that went missing or could not be
		// read leaves its profile on the text last read from it rather than on
		// nothing.
		const lostSourceNotice = this.lostRunNotesNotice(settings, unread, {
			dictionary: dictionaryTerms.length > 0,
			diarize,
			postProcessing,
		});
		if (lostSourceNotice) {
			new Notice(lostSourceNotice);
		}
		options.onProgress?.(0, 'Preparing audio...');
		const bytes =
			options.audioBytes ?? (await this.app.vault.readBinary(file));
		const prepared = await this.prepareParts(
			bytes,
			file.name,
			file.extension,
			settings,
			provider,
			transcribeOptions.diarize,
			await this.knownDurationSeconds(provider, file),
		);
		this.throwIfCancelled(token);

		const payloads = selectRanges(prepared.payloads, options.onlyRanges);
		const ledger = this.openLedger(
			settings,
			provider,
			prepared.payloads,
			payloads,
			token,
			{ onProgress: options.onProgress, onCost: options.onCost },
			billedRunFeatures(settings, {
				diarize,
				twoPass: advancedTwoPassWillRun(settings),
				dictionaryTerms,
			}),
		);
		const { failedParts, secondPassResults } = ledger;
		const runCost = ledger.context.runCost;
		// The advanced mode transcribes everything twice, so it splits the
		// chunk progress band between the passes; the normal path keeps the
		// whole band for its single pass. Two-pass needs both the advanced
		// settings master switch and its own toggle (the toggle lives under the
		// master), AND an engine that can carry a bias - a non-biasing engine
		// degrades to one plain pass. Decide it once here, capability-gated, so
		// the progress band is only split when the second pass will actually run
		// (otherwise the band's upper half would stay unfilled).
		const advancedRequested = advancedTwoPassEnabled(settings);
		const advancedUnsupportedReason = advancedRequested
			? advancedBiasUnsupportedReason(
					settings.transcriptionProvider,
					settings.deepgramModel,
				)
			: null;
		const willTwoPass =
			advancedRequested && advancedUnsupportedReason === null;
		const firstPassCeiling = willTwoPass
			? TRANSCRIBE_CHUNK_PROGRESS_CEILING / 2
			: TRANSCRIBE_CHUNK_PROGRESS_CEILING;
		// One pass function for both passes, bound to the one ledger, so the
		// first pass and the advanced second pass cannot drift apart in how
		// they label parts, salvage failures, or bill.
		const transcribePass: TranscribePass = (...args) =>
			this.transcribePass(ledger.context, ...args);

		await transcribePass(
			transcribeOptions,
			ledger.results,
			failedParts,
			0,
			firstPassCeiling,
			'Transcribing',
		);
		const stitched = this.stitchFirstPass(ledger, token, file.path);

		// Advanced two-pass mode: LLM agents mine the first pass's draft for
		// domain context, and the same audio is decoded again with that context
		// as a bias. The scenario answers with a value instead of reaching in
		// here, which is what makes its safety rule structural: `working` and
		// `missingParts` hold the first pass until an improved result replaces
		// them, so the mode can never lose a completed (and paid) transcription.
		let working = stitched;
		let missingParts = failedParts;
		if (advancedRequested) {
			const outcome = await new AdvancedTwoPassRunner({
				settings,
				baseline: stitched,
				baselineResults: ledger.results,
				transcribeOptions,
				engineId: provider.id,
				sourcePath: file.path,
				secondPassResults,
				progressBase: firstPassCeiling,
				progressSpan:
					TRANSCRIBE_CHUNK_PROGRESS_CEILING - firstPassCeiling,
				onProgress: options.onProgress,
				transcribePass,
				createLlm: this.createLlm,
				costSink: this.costSink,
				token,
				rethrowIfCancelled: (error, cancellation) => {
					this.rethrowIfCancelled(error, cancellation);
				},
				throwIfCancelled: (cancellation) => {
					this.throwIfCancelled(cancellation);
				},
				unsupportedReason: advancedUnsupportedReason,
			}).run();
			if (outcome.status === 'improved') {
				working = outcome.transcript;
				// An adopted pass is one that succeeded on every part, so it
				// clears whatever the first pass lost along with it.
				missingParts = [];
			} else {
				reportAdvancedSkip(outcome);
			}
		}

		// Without effective diarization there are no speakers; drop any the
		// provider returned so no output path (note Markdown, sidecar file, or
		// JSON) shows a label the user did not ask for. Doing it once here, on
		// the canonical transcript, keeps every consumer consistent rather than
		// gating each renderer separately.
		const canonical = diarize ? working : stripSpeakers(working);
		reportUndeliveredDiarization(settings.transcriptionProvider, {
			diarize,
			translated: transcribeOptions.translateToEnglish === true,
			speakers: canonical.speakers,
			segmentCount: canonical.segments.length,
		});
		// A diarized re-transcription re-applies the names the user assigned
		// earlier (stored in the recording's sidecar) and refreshes the stored
		// roster, so renamed speakers survive a re-run without user action.
		const transcript = diarize
			? await this.applyStoredSpeakerNames(
					options.sidecar ?? null,
					file.path,
					canonical,
					// The run's participant profile travels with the roster into
					// the recording's sidecar, so the rename dialog can suggest
					// this meeting's people without the user re-picking a profile.
					{
						names: resolveRunParticipants(settings),
						profileId: selectedProfileId(
							settings,
							ProfileKindId.Participants,
						),
					},
					!isRestrictedRun(options.onlyRanges),
				)
			: canonical;

		// A note template's Templater commands run before anything takes the
		// note's path or the template: they may rename or move the note, and
		// write parts whose prompts are read only now.
		const templated = await this.runTemplaterStep(
			{ settings, unread },
			options.notePathForLinks,
			postProcessing && writesTemplateNote(settings),
			token,
		);
		const { notePath } = templated;

		// Speaker labels are already stripped from the transcript when
		// diarization is not in effect (see run()), so these options can honor
		// the user's settings directly: includeSpeakers/mergeConsecutiveSpeaker
		// simply have nothing to act on when there are no speakers.
		const markdownOptions = transcriptMarkdownOptions(settings);
		// Each link reads where the note is when it is written: a move a
		// Templater command left running may finish while the model answers.
		const links: TimecodeLinkBuilder = (seconds, label) =>
			timecodeLinkBuilder(this.app, file, notePath())(seconds, label);
		// Hoisted so a translation renders through exactly the same options
		// and link builder as the original, and the two documents read alike.
		const render = (source: Transcript): string =>
			formatTranscriptMarkdown(source, markdownOptions, links);
		const raw = render(transcript);
		let markdown = raw;

		// Some parts failed but others succeeded: keep the good parts and warn,
		// rather than failing the whole run and discarding a transcript the
		// user already paid for.
		const missing = missingPartsWarning(missingParts);
		if (missing) {
			new Notice(missing.notice);
		}

		let translation: TranscriptTranslation | undefined;
		// What a note template changed about the transcript's lines.
		let noteTranscript: WrittenTranscript | undefined;
		// The template that wrote the note, and the properties it gives it.
		let noteTemplate: AppliedNoteTemplate | undefined;
		// The facts a prompt can name are the ones this run holds: the note
		// the result goes to, the recording, and the finished transcript.
		const factsSource = {
			app: this.app,
			settings: templated.settings,
			recording: file,
			// Read at each use: a rename a command left running may finish
			// while the model is asked.
			get notePath(): string {
				return notePath();
			},
			transcript,
		};
		const expandPrompt = promptExpander(factsSource);
		if (postProcessing) {
			this.throwIfCancelled(token);
			const translating =
				settings.llmPostProcessTask === LlmTask.Translate;
			options.onProgress?.(
				TRANSCRIBE_CHUNK_PROGRESS_CEILING,
				translating
					? 'Translating with LLM...'
					: 'Post-processing with LLM...',
			);
			// Post-processing is best-effort: a failure (bad key, network,
			// timeout) must not discard the completed transcript, so fall back
			// to the raw Markdown and tell the user the cleanup was skipped.
			try {
				if (translating) {
					// A translation is a second document, so it is added
					// rather than written over the transcript it came from.
					translation = await this.translate(
						settings,
						transcript,
						token,
						render,
						expandPrompt,
					);
				} else {
					const note = await this.rewrite(
						factsSource,
						markdown,
						token,
						expandPrompt,
						noteRendering(transcript, markdownOptions, links),
					);
					({ markdown, transcript: noteTranscript } = note);
					noteTemplate = appliedNoteTemplate(note);
				}
			} catch (error) {
				// The abort of the call in flight arrives as a transport
				// failure, so a Cancel pressed here is not the pass breaking:
				// reporting it as one told the user their own doing had gone
				// wrong and then saved the transcript they had cancelled.
				this.rethrowIfCancelled(error, token);
				console.warn(
					`${PLUGIN_LOG_PREFIX} LLM post-processing failed; keeping the raw transcript.`,
					error,
				);
				new Notice(
					postProcessFailureNotice(
						error,
						settings.llmPostProcessTask,
					),
				);
			}
		}

		// A body nothing replaced is rendered again, so its links are written
		// from where the note is now rather than where it was before the pass.
		if (markdown === raw) {
			markdown = render(transcript);
		}
		// Flag any gap last, so the callout survives an LLM cleanup/custom pass
		// that would otherwise replace the body and drop it.
		markdown = (missing?.callout ?? '') + markdown;

		options.onProgress?.(1, 'Done');
		return {
			transcript,
			markdown,
			cost: runCost(),
			missingParts,
			sentSeconds: sentSeconds(payloads),
			noteTranscript,
			noteTemplate,
			// Read last, once the model calls are done, so a rename still
			// running after Templater has had all that time to finish.
			notePath: notePath(),
			...(translation ? { translation } : {}),
		};
	}

	/**
	 * Transcribes dictated audio into the text a quick note inserts.
	 *
	 * The engine is the one quick notes pick, which need not be the one
	 * recordings are transcribed with. The parts a long dictation is split
	 * into, the retries, the dictionary and the cost accounting are the ones a
	 * recording run uses, and none of what a recording run adds for a document
	 * is: no speakers, no word timings, no advanced second pass, no Markdown
	 * and no transcript post-processing. A dictation is one person's text for
	 * the cursor, and the quick note profile is the only rewrite it gets: in
	 * the transcription request itself when the engine can rewrite there, and
	 * as a second request to the quick note LLM otherwise.
	 * @param audio - The dictated audio, held in memory
	 * @param options - Progress, cancellation, and where the charge is told
	 * @returns The text to insert
	 */
	async dictate(
		audio: DictationAudio,
		options: DictateOptions,
	): Promise<string> {
		const token = options.token ?? NEVER_CANCELLED;
		// A dictation cancelled while its clip was being read is refused before
		// it reads notes, raises notices, or decodes anything.
		this.throwIfCancelled(token);

		const { settings: read, unread } = await readProfileNotes(
			this.app,
			this.getSettings(),
		);

		// One snapshot for the whole run, and the one its charge names,
		// so the engine called, its limits and the price recorded for it all
		// name the quick note transcription engine.
		const settings = quickNoteTranscriptionSettings(read);
		const provider = this.createProvider(settings);

		// Plain text in the language it was spoken in: speakers, word timings
		// and the translation into English all shape a transcript document.
		const { transcribeOptions, dictionaryTerms } = this.requestOptions(
			settings,
			token,
			{
				diarize: false,
				wordTimestamps: false,
				translateToEnglish: false,
			},
		);

		const instruction = resolveQuickNotePrompt(settings);

		const lostSourceNotice = new ProfileTextSource(
			this.app.vault,
			unread,
		).lostNotesNotice(settings, [
			...(dictionaryTerms.length > 0
				? ([ProfileKindId.Dictionary] as const)
				: []),
			...(instruction ? ([ProfileKindId.QuickNote] as const) : []),
		]);

		if (lostSourceNotice) {
			new Notice(lostSourceNotice);
		}

		options.onProgress?.(0, 'Preparing audio...');
		const fileName = `${DICTATION_FILE_STEM}.${audio.extension}`;

		const prepared = await this.prepareParts(
			audio.bytes,
			fileName,
			audio.extension,
			settings,
			provider,
			false,
		);

		this.throwIfCancelled(token);

		// The rewrite rides in the transcription request when the engine can
		// hear and rewrite at once, when the rewrite is configured on that same
		// engine, so the model the settings name for it is the one that writes,
		// and when the dictation goes in one part, since a rewrite per part
		// would rewrite fragments of what was said.
		const rewriteInRequest =
			instruction !== '' &&
			provider.capabilities.rewritesInRequest &&
			sameEngine(
				settings.transcriptionProvider,
				jobVendorId(settings, LlmJobId.QuickNote),
			) &&
			prepared.payloads.length === 1;

		const chargeOf = (cost: TranscribeRunCost): DictationCharge => ({
			cost,
			sentSeconds: sentSeconds(prepared.payloads),
			settings,
		});

		const ledger = this.openLedger(
			settings,
			provider,
			prepared.payloads,
			prepared.payloads,
			token,
			{
				onProgress: options.onProgress,
				onCost: (cost) => options.onCharge?.(chargeOf(cost)),
			},
			// A dictation is one plain pass with no speakers, whatever the
			// transcription settings say about either.
			billedRunFeatures(settings, {
				diarize: false,
				twoPass: false,
				dictionaryTerms,
			}),
		);

		await this.transcribePass(
			ledger.context,
			rewriteInRequest
				? { ...transcribeOptions, rewrite: instruction }
				: transcribeOptions,
			ledger.results,
			ledger.failedParts,
			0,
			TRANSCRIBE_CHUNK_PROGRESS_CEILING,
			rewriteInRequest ? 'Transcribing and rewriting' : 'Transcribing',
		);

		const transcript = this.stitchFirstPass(ledger, token, fileName);
		const missing = missingPartsWarning(ledger.failedParts);
		if (missing) {
			new Notice(missing.notice);
		}

		const heard = plainText(transcript);

		// The last segment's end is how much speech the rewrite reads, which
		// is what sizes its estimate. A dictation that heard nothing has
		// nothing to rewrite and is not sent.
		const lastSegment = transcript.segments.at(-1);

		const text = rewriteInRequest
			? // Several texts only when a truncated answer was retried in
				// pieces, each rewritten on its own, kept in timeline order.
				ledger.results
					.map((part) => part.rewritten ?? '')
					.filter((part) => part !== '')
					.join('\n\n')
			: instruction !== '' && lastSegment !== undefined && heard !== ''
				? await this.rewriteDictation(settings, heard, instruction, {
						durationSeconds: lastSegment.end,
						token,
						onProgress: options.onProgress,
					})
				: heard;

		options.onProgress?.(1, 'Done');

		return text;
	}

	/**
	 * Rewrites dictated text with the quick note profile's instruction.
	 *
	 * Best-effort, like the post-processing pass of a recording: the dictation
	 * is already paid for and is what the user said, so a failed call keeps
	 * the text as heard and says so, rather than losing it. A cancel is not a
	 * failure and still ends the run.
	 * @param settings - The run's settings snapshot
	 * @param text - The text as it was recognized
	 * @param instruction - The profile's instruction, sent verbatim
	 * @param run - The dictation's length, cancellation, and progress
	 * @returns The rewritten text, or the text as heard when the call failed
	 */
	private async rewriteDictation(
		settings: AudioRecorderSettings,
		text: string,
		instruction: string,
		run: {
			durationSeconds: number;
			token: CancellationToken;
			onProgress: DictateOptions['onProgress'];
		},
	): Promise<string> {
		this.throwIfCancelled(run.token);
		run.onProgress?.(
			TRANSCRIBE_CHUNK_PROGRESS_CEILING,
			'Rewriting with LLM...',
		);

		try {
			const vendorId = jobVendorId(settings, LlmJobId.QuickNote);
			const output = await runLlmStep({
				step: LlmJobId.QuickNote,
				llm: this.createLlm(settings, vendorId),
				// A profile is a custom instruction over the dictation, sent
				// verbatim so the user controls every directive.
				prompt: buildPostProcessPrompt(text, {
					task: LlmTask.Custom,
					customInstruction: instruction,
				}),
				maxTokens: vendorMaxTokens(settings, vendorId),
				settings,
				durationSeconds: run.durationSeconds,
				costSink: this.costSink,
				signal: run.token.signal,
			});

			return output.trim() || text;
		} catch (error) {
			this.rethrowIfCancelled(error, run.token);
			console.warn(
				`${PLUGIN_LOG_PREFIX} Quick note rewrite failed; keeping the dictated text.`,
				error,
			);
			new Notice(quickNoteFailureNotice(error));
			return text;
		}
	}

	/**
	 * Translates the transcript into the configured language, rendering the
	 * result with the same Markdown options the original was rendered with so
	 * the two documents read alike.
	 * @param settings - The run's settings snapshot
	 * @param transcript - The transcript to translate
	 * @param token - Cancellation token for the run
	 * @param render - Renders a transcript the way this run renders them
	 * @param expandPrompt - Fills the run's facts into the translation prompt
	 * @returns The translated transcript and its Markdown
	 */
	private async translate(
		settings: AudioRecorderSettings,
		transcript: Transcript,
		token: CancellationToken,
		render: (source: Transcript) => string,
		expandPrompt: PromptExpander,
	): Promise<TranscriptTranslation> {
		const vendorId = jobVendorId(settings, LlmJobId.PostProcess);
		const { transcript: translated, language } =
			await new TranscriptTranslator({
				transcript,
				settings,
				llm: this.createLlm(settings, vendorId),
				maxTokens: vendorMaxTokens(settings, vendorId),
				costSink: this.costSink,
				signal: token.signal,
				expandPrompt,
			}).translate();
		return {
			transcript: translated,
			markdown: render(translated),
			language,
		};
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
	private requestOptions(
		settings: AudioRecorderSettings,
		token: CancellationToken,
		wanted: {
			diarize: boolean;
			wordTimestamps: boolean;
			translateToEnglish: boolean;
		},
	): { transcribeOptions: TranscribeOptions; dictionaryTerms: string[] } {
		const dictionaryTerms = resolveDictionaryTermList(settings);
		const dictionaryPlan = planDictionaryBias(
			settings.transcriptionProvider,
			selectedEngineModel(settings, settings.transcriptionProvider),
			dictionaryTerms,
		);
		const dictionaryNotice = describeDictionaryOmission(dictionaryPlan);
		if (dictionaryNotice) {
			// Tell the user which terms will not bias this run instead of
			// implying every configured term was applied.
			new Notice(dictionaryNotice);
		}
		return {
			dictionaryTerms,
			transcribeOptions: {
				// Gated like diarize: an engine that detects the language
				// itself never sees a hint it would have to refuse, and a code
				// stored while another engine was selected stops travelling.
				language: effectiveLanguage(
					settings.transcriptionProvider,
					settings.transcriptionLanguage,
				),
				languages: effectiveLanguages(
					settings.transcriptionProvider,
					settings.transcriptionLanguage,
				),
				diarize: wanted.diarize,
				// Gated like diarize: an engine that returns segment-level
				// timing only never sees a request it would drop, and a stored
				// "on" left from an engine that reads it stops travelling.
				wordTimestamps: effectiveWordTimestamps(
					settings.transcriptionProvider,
					wanted.wordTimestamps,
				),
				dictionary: dictionaryPlan.applied.length
					? dictionaryPlan.applied
					: undefined,
				// Gated like diarize: an engine with no translating operation
				// never sees a request it has nothing to answer with.
				translateToEnglish: effectiveSpeechTranslation(
					settings.transcriptionProvider,
					wanted.translateToEnglish,
				),
				// Releases the request in flight the moment the user cancels,
				// not at the next chunk boundary.
				signal: token.signal,
			},
		};
	}

	/**
	 * Opens the ledger a run's passes record into, priced once so every
	 * per-part update and the final result use the same rate for the same
	 * engine and model.
	 * @param settings - The run's settings snapshot
	 * @param provider - The engine every part is sent to
	 * @param plan - Every part the recording prepared to
	 * @param payloads - The parts of the plan the run sends
	 * @param token - Cancellation for the run
	 * @param report - Where progress and running cost are reported
	 * @param billed - What the run asks of the engine that its price depends on
	 * @returns An empty ledger over those parts
	 */
	private openLedger(
		settings: AudioRecorderSettings,
		provider: TranscriptionProvider,
		plan: readonly PreparedPayload[],
		payloads: readonly PreparedPayload[],
		token: CancellationToken,
		report: Pick<PassContext, 'onProgress' | 'onCost'>,
		billed: BilledRunFeatures,
	): RunLedger {
		const results: PassResult[] = [];
		const secondPassResults: PassResult[] = [];
		// Usage from requests that were billed but whose transcript was
		// discarded (a truncated Gemini part that gets subdivided and
		// retried): kept apart from `results` so it counts toward the cost
		// without being mistaken for a successful part in the failure check.
		const discardedUsage: TranscriptionUsage[] = [];
		const pricing = resolveEnginePricing(
			settings.transcriptionProvider,
			selectedEngineModel(settings, settings.transcriptionProvider),
			billed,
		);
		const runCost = (): TranscribeRunCost => {
			const usage = sumUsage([
				...results.map((entry) => entry.usage),
				...secondPassResults.map((entry) => entry.usage),
				...discardedUsage,
			]);
			return {
				engineId: settings.transcriptionProvider,
				usd: pricing ? costFromUsage(pricing, usage) : null,
				usage,
			};
		};
		return {
			context: {
				payloads,
				recordingEndSeconds: plan.at(-1)?.endSeconds,
				partCount: payloads.length,
				provider,
				token,
				discardedUsage,
				onProgress: report.onProgress,
				onCost: report.onCost,
				runCost,
			},
			results,
			failedParts: [],
			secondPassResults,
		};
	}

	/**
	 * Stitches the first pass back onto the recording's timeline, or refuses
	 * when there is nothing honest to return.
	 * @param ledger - What the first pass recorded
	 * @param token - Cancellation for the run
	 * @param sourcePath - What the transcript says it was made from
	 * @returns The stitched transcript
	 * @throws When every part failed, or when the run was cancelled
	 */
	private stitchFirstPass(
		ledger: RunLedger,
		token: CancellationToken,
		sourcePath: string,
	): Transcript {
		// Every part failed: there is no transcript to keep, so surface the
		// first failure (named like the per-part error) rather than writing
		// nothing and reporting a hollow success.
		if (ledger.results.length === 0) {
			const first = ledger.failedParts[0];
			throw new Error(
				first
					? `${first.message} (while transcribing ${first.label})`
					: 'Transcription produced no output.',
			);
		}
		// Honor a cancel pressed during the final (or only) request: requestUrl
		// cannot abort it, but a cancelled run must not silently write output.
		// Without this, single-request jobs (whole-file Deepgram, a sub-limit
		// Whisper upload, local whisper.cpp) would ignore Cancel and report
		// success, since the per-chunk check only fires before the next chunk.
		this.throwIfCancelled(token);
		return stitchChunks(ledger.results, {
			model: ledger.context.provider.id,
			createdAt: new Date().toISOString(),
			sourcePath,
		});
	}

	/**
	 * The recording's length, for an engine that plans its parts from it.
	 *
	 * Read only when it will be used: the engine cuts its parts out of the
	 * file it is sent once, and it reads the file's container as it stands.
	 * Any other run measures the recording by decoding it, or never needs its
	 * length at all. The read is the cheap one, the container's headers and
	 * then the browser, and never a decode. A read that fails leaves the
	 * length unknown, which sends the recording down the decode path.
	 * @param provider - The engine of the run
	 * @param file - The recording's file
	 * @returns The length in seconds, or undefined when it is not known
	 */
	private async knownDurationSeconds(
		provider: TranscriptionProvider,
		file: TFile,
	): Promise<number | undefined> {
		const { capabilities } = provider;
		if (
			!capabilities.clipsUploadedFile ||
			!capabilities.originalContainers.accepts(
				audioContainerFromExtension(file.extension),
			)
		) {
			return undefined;
		}
		try {
			return (await this.readDurationSeconds(file)) ?? undefined;
		} catch {
			return undefined;
		}
	}

	/**
	 * Plans the parts one run will send.
	 *
	 * The bytes come from the caller, which reads a recording from the vault
	 * or already holds them - the dialog reads the file to probe its duration
	 * for the cost estimate, and a dictation never had a file at all. They are
	 * the run's from here on: a decode takes them (see `prepareAudio`), and
	 * every send reads the parts preparation hands back, never these.
	 * @param bytes - The audio, in the container its extension names
	 * @param fileName - Name the audio is uploaded under
	 * @param extension - Container extension without the dot
	 * @param settings - Live settings, read for the chunk size
	 * @param provider - The engine, whose limits decide how the audio is split
	 * @param diarize - Whether this run asks for speaker labels
	 * @param knownDurationSeconds - The recording's length as its container
	 *   states it, when the engine plans its parts from it
	 * @returns The prepared payloads for the run
	 */
	private async prepareParts(
		bytes: ArrayBuffer,
		fileName: string,
		extension: string,
		settings: AudioRecorderSettings,
		provider: TranscriptionProvider,
		diarize: boolean,
		knownDurationSeconds?: number,
	): Promise<PreparedAudio> {
		const prepared = await prepareAudio(
			bytes,
			fileName,
			audioContainerFromExtension(extension),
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
					'differ between parts. Use Deepgram or split the recording for ' +
					'consistent speakers.',
			);
		}
		return prepared;
	}

	/**
	 * Transcribes every prepared part once with the given options, reporting
	 * progress inside [progressBase, progressBase + span).
	 *
	 * Both passes go through here, so their labels, their per-part salvage and
	 * their billing cannot diverge - which matters because the second pass is
	 * only ever adopted when it succeeded on every part.
	 * @param context - What does not change between the two passes
	 * @param passOptions - Provider options this pass sends
	 * @param passResults - Where this pass's transcribed parts accumulate
	 * @param passFailed - Where this pass's failures accumulate
	 * @param progressBase - Progress this pass starts from
	 * @param progressSpan - Progress this pass may consume
	 * @param verb - How the stage is named while this pass runs
	 */
	private async transcribePass(
		context: PassContext,
		passOptions: TranscribeOptions,
		passResults: PassResult[],
		passFailed: PartFailure[],
		progressBase: number,
		progressSpan: number,
		verb: string,
	): Promise<void> {
		const { partCount, provider } = context;
		// Progress counts the parts that are done, since with several in
		// flight the one that started last says nothing about how far the
		// pass has got.
		let done = 0;

		const pass: PassRun = {
			options: passOptions,
			results: passResults,
			failed: passFailed,
			verb,
			progress: () => progressBase + (done / partCount) * progressSpan,
		};

		// A part that failed unbilled is recorded and ends no run, so a part
		// having ended does not mean that anything was charged. A cost without
		// usage is estimated over all the audio, so none is reported before
		// something was answered or billed.
		const reportCost = (): void => {
			if (passResults.length > 0 || context.discardedUsage.length > 0) {
				context.onCost?.(context.runCost());
			}
		};

		await runBounded(
			partCount,
			provider.capabilities.maxParallelRequests,
			async (index) => {
				try {
					await this.sendPart(context, pass, index);
					done++;
				} finally {
					// Also when the run ends here: a failed run has no result
					// to carry what its answers were billed for.
					reportCost();
				}
			},
		);

		// Parts answered out of order go back in timeline order, and parts
		// sent with the end of the one before them are joined on it: their
		// speakers renamed to match and the shared stretch kept once.
		passResults.splice(0, passResults.length, ...joinSeams(passResults));
		// Failures arrive in the order their requests ended too, and the
		// warning names the parts and quotes the first of them.
		passFailed.sort((a, b) => a.startSeconds - b.startSeconds);
	}

	/**
	 * Transcribes the part at one position of a pass.
	 * @param context - What does not change between the two passes
	 * @param pass - The pass the part belongs to
	 * @param index - Zero-based position of the part
	 */
	private async sendPart(
		context: PassContext,
		pass: PassRun,
		index: number,
	): Promise<void> {
		const { partCount, token } = context;
		this.throwIfCancelled(token);
		const payload = context.payloads[index];
		if (!payload) {
			return;
		}
		const partLabel =
			partCount > 1 ? this.describePart(payload, index, partCount) : '';
		context.onProgress?.(
			pass.progress(),
			partLabel ? `${pass.verb} ${partLabel}...` : `${pass.verb}...`,
		);
		await this.transcribePart({
			provider: context.provider,
			prepared: payload,
			providerOptions: pass.options,
			token,
			label: partLabel,
			recordingEndSeconds: context.recordingEndSeconds,
			results: pass.results,
			failedParts: pass.failed,
			discardedUsage: context.discardedUsage,
			onRetryWait: (waitMs, label) => {
				// A pause is the run still working, and a progress line
				// that stopped moving reads as a hang. It says what is
				// happening and not why: the same pause covers a rate
				// limit and a provider fault, this line cannot tell them
				// apart, and naming one of them told a user waiting out a
				// 502 that they had been sending too many requests. Which
				// refusal it was reaches them in the error the run reports
				// if the attempts run out.
				context.onProgress?.(
					pass.progress(),
					`Retrying ${label || 'the audio'} in ${String(
						Math.ceil(waitMs / MS_PER_SECOND),
					)}s...`,
				);
			},
		});
	}

	/**
	 * Applies the speaker names stored in the recording's sidecar to a fresh
	 * diarized transcript and writes the refreshed roster back: labels that
	 * reappeared keep their assigned names, new labels join unnamed, and
	 * labels that vanished keep their stored entries for a future run. When
	 * the label composition changed against the stored roster, the user is
	 * warned - engines number speakers per run, so "Speaker 2" may not be the
	 * same person as last time. A stored name that collides with another
	 * label of this run is dropped (applying it would render two speakers
	 * identically and merge them beyond repair) and the user is told to
	 * re-check the names. The refreshed roster also carries each speaker's
	 * first-turn offsets, which is what lets the rename dialog play a sample of
	 * a speaker instead of asking the user to remember who they were, and the
	 * run's participant names, so the recording carries its own roster.
	 * Best-effort: any sidecar failure leaves the transcript untouched rather
	 * than failing a paid run.
	 * @param path - Vault path of the transcribed recording
	 * @param transcript - Fresh diarized transcript with original labels
	 * @param participants - The run's participant profile, recorded with the
	 *   roster
	 * @param wholeRecording - Whether this transcript covers the whole
	 *   recording. Only then is the roster refreshed from it: a restricted run
	 *   sees the speakers of the stretches it was asked for and nothing else,
	 *   so writing its list back dated every speaker's first turn to inside
	 *   that stretch, reordered the roster the rename dialog reads, and warned
	 *   that the labels had changed on a top-up that changed nothing. The names
	 *   are applied either way, which is what a restricted run wants the stored
	 *   roster for.
	 * @returns The transcript with stored names applied (or unchanged)
	 */
	private async applyStoredSpeakerNames(
		sidecar: TranscriptionSidecarAccess | null,
		path: string,
		transcript: Transcript,
		participants: ParticipantUpdate,
		wholeRecording: boolean,
	): Promise<Transcript> {
		if (!sidecar || transcript.speakers.length === 0) {
			return transcript;
		}
		try {
			const section = await sidecar.getTranscript(path);
			const runLabels = new Set(transcript.speakers);
			// A null-prototype map keeps hostile engine labels ("toString",
			// "__proto__") plain data keys instead of resolving to inherited
			// Object.prototype members.
			const storedNames = emptyNameMap();
			let droppedCollisions = false;
			for (const entry of section.speakers) {
				if (!entry.name) {
					continue;
				}
				// A stored name equal to a DIFFERENT label of this run would
				// render two speakers identically and merge them in every
				// output - the ambiguity no later rename can undo. Such a
				// name is neither applied nor carried into the refreshed
				// roster.
				if (runLabels.has(entry.name)) {
					droppedCollisions = true;
					continue;
				}
				storedNames[entry.label] = entry.name;
			}
			const renamed = renameSpeakers(transcript, storedNames);
			if (wholeRecording) {
				// Measured on the original-label transcript, so the offsets are
				// keyed by the same labels the roster stores.
				const firstTurns = collectFirstTurns(transcript.segments);
				await sidecar.setSpeakers(
					path,
					transcript.speakers.map((label) => {
						const name = storedNames[label];
						const turn = firstTurns.get(label);
						return {
							label,
							...(name ? { name } : {}),
							...(turn
								? { firstStart: turn.start, firstEnd: turn.end }
								: {}),
						};
					}),
					participants,
				);
			}
			if (droppedCollisions) {
				new Notice(
					"A stored speaker name matched another speaker's label " +
						'in this run and was not applied; check the assigned ' +
						'names.',
				);
			}
			const previousLabels = section.speakers.map((entry) => entry.label);
			if (
				wholeRecording &&
				previousLabels.length > 0 &&
				!sameLabelComposition(previousLabels, transcript.speakers)
			) {
				new Notice(
					'Speaker labels changed since the last transcription; ' +
						'check the assigned names.',
				);
			}
			return renamed;
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to apply stored speaker names for ${path}:`,
				error,
			);
			return transcript;
		}
	}

	/**
	 * Transcribes one prepared part, pushing its stitched result or, on failure,
	 * recording the failure so the surrounding parts are still kept. When a
	 * provider truncates the part because its output token budget was exhausted
	 * ({@link TranscriptTruncatedError}), the part is split into smaller pieces
	 * and each is transcribed in turn, recovering a dense stretch that overran
	 * the cap instead of losing it; only when the part is already at the minimum
	 * length (subdivision yields nothing) does it count as a failure. A part with
	 * an empty label is a single indivisible job and fails the whole run as
	 * before.
	 * @param part - The part to transcribe and everything it reports into
	 */
	private async transcribePart(part: PartRun): Promise<void> {
		const { prepared, token, label, results, failedParts, discardedUsage } =
			part;
		this.throwIfCancelled(token);

		// Materialize this payload's bytes only now, so a multi-chunk job never
		// holds more than one chunk's WAV in memory at a time.
		const payload = payloadOf(prepared, await prepared.createData());

		try {
			let chunkResult = await this.transcribeWithRetries(part, payload);
			const span = estimatedSpan(part);
			const firstFault =
				span && judgePartTimeline(chunkResult.segments, span);

			if (span && firstFault) {
				// The timecodes are the model's estimate and drift from one
				// request to the next, so the same part sent once more usually
				// comes back inside it. The rejected answer was billed all the
				// same, so its usage stays in the run's total.
				console.warn(
					`${PLUGIN_LOG_PREFIX} ${label || 'The audio'} came back ` +
						'with timecodes that do not fit the part; sending it again.',
				);
				if (chunkResult.usage) {
					discardedUsage.push(chunkResult.usage);
				}

				const rejected = chunkResult;
				let retryFailure: string | undefined;

				try {
					chunkResult = await this.transcribeWithRetries(
						part,
						payload,
					);
				} catch (error) {
					// A cancel ends the run. Any other failure leaves the first
					// answer, whose lines inside the part were billed and are
					// kept rather than lost with the part. That includes an
					// answer cut off at the output limit: splitting the part
					// would send it twice more for an answer already in hand,
					// so only the failed request's usage is counted. The first
					// answer's usage is already counted with the discarded
					// requests, so it is not carried again.
					this.rethrowIfCancelled(error, token);

					discardedUsage.push(...billedUsageOf(error));
					retryFailure = errorMessage(error);
					chunkResult = {
						segments: rejected.segments,
						language: rejected.language,
					};
				}

				const fault = judgePartTimeline(chunkResult.segments, span);
				if (fault) {
					// What fits the part is kept, and the part is recorded as
					// incomplete so the note says so and a top-up can ask for
					// it again.
					failedParts.push({
						label: label || this.partTimeLabel(prepared),
						message: timelineFaultMessage(
							fault,
							span,
							part.provider.label,
							retryFailure === undefined
								? { firstFault }
								: { retryFailure },
						),
						startSeconds: ownStartSeconds(prepared),
						endSeconds:
							prepared.offsetSeconds + span.durationSeconds,
					});
				}
			}

			chunkResult = fittedToPart(chunkResult, span);
			results.push({
				offsetSeconds: payload.offsetSeconds,
				...placeOf(prepared),
				transcript: buildTranscript(chunkResult.segments, {
					language: chunkResult.language,
				}),
				// Carried per part so the run's cost sums what the provider
				// actually reported billing for, across chunks and retries.
				...(chunkResult.usage ? { usage: chunkResult.usage } : {}),
				...(chunkResult.rewritten === undefined
					? {}
					: { rewritten: chunkResult.rewritten }),
			});
		} catch (error) {
			// A cancel aborts the whole run; never salvage past it. An abort
			// of the in-flight request surfaces as a transport error, so map
			// it back to the cancellation the user asked for.
			this.rethrowIfCancelled(error, token);

			// An answer cut short, refused or broken off was billed, so its
			// reported usage is counted before it is discarded; otherwise the
			// run total omits every such request.
			discardedUsage.push(...billedUsageOf(error));

			// The part overran the provider's output token budget. Retrying it as
			// smaller pieces keeps each piece's output under the cap, so a dense
			// stretch is recovered rather than discarded. Each retry is a real
			// (and, on a paid API, billed) request, so the subdivision is logged:
			// the recursion is bounded only by the MIN_SUBDIVIDE_SECONDS floor, so
			// a consistently dense part can fan out into several extra requests.
			if (error instanceof TranscriptTruncatedError) {
				const halves = prepared.subdivide?.() ?? [];
				if (halves.length > 0) {
					console.debug(
						`${PLUGIN_LOG_PREFIX} ${label || 'The audio'} overran ` +
							'the output token limit; retrying as ' +
							`${String(halves.length)} smaller pieces.`,
					);
					for (const half of halves) {
						await this.transcribePart({
							...part,
							prepared: half,
							label: this.partTimeLabel(half),
						});
					}
					return;
				}
				// At the minimum subdividable length a further split would cost
				// more requests than it saves, so stop here and let the part be
				// reported (or fail the run, for a single indivisible job).
				console.debug(
					`${PLUGIN_LOG_PREFIX} ${label || 'The audio'} still ` +
						'overran the output token limit at the minimum segment ' +
						'length; reporting it without subdividing further.',
				);
			}

			const detail = errorMessage(error);
			// A single indivisible job has nothing to keep, so fail as before. A
			// labelled part (one of several, or a subdivision) records the failure
			// and carries on: discarding a completed - and, on a paid API, already
			// billed - part because another part hit a provider limit would throw
			// away good work.
			if (!label) {
				throw error;
			}

			// The bounds come from the payload rather than the label: a
			// label is prose for the user, and asking for exactly this part
			// again needs the numbers the plan produced.
			failedParts.push({
				label,
				message: detail,
				startSeconds: ownStartSeconds(prepared),
				...(prepared.endSeconds === undefined
					? {}
					: { endSeconds: prepared.endSeconds }),
			});
		}
	}

	/**
	 * Sends one part, trying again while the refusal is a temporary one.
	 *
	 * The pause is interruptible, because a Cancel pressed while the run is
	 * waiting must end it there rather than after the wait it was already
	 * regretting.
	 * @param part - The part being transcribed
	 * @param payload - Its materialized bytes
	 * @returns What the provider answered
	 */
	private async transcribeWithRetries(
		part: PartRun,
		payload: AudioPayload,
	): Promise<WhisperResult> {
		for (let attempt = 1; ; attempt++) {
			assertUnconsumed(payload, part.label);
			try {
				return await part.provider.transcribe(
					payload,
					part.providerOptions,
				);
			} catch (error) {
				const waitMs = retryWaitMs(error, attempt);
				if (waitMs === null) {
					throw error;
				}
				// The refusal is only ever shown as a passing progress line,
				// and the error a run ends with is the last attempt's. Written
				// here so the cause that started the retries is on record even
				// when a later attempt fails differently - which is how a 503
				// once hid behind an unrelated decode error.
				console.warn(
					`${PLUGIN_LOG_PREFIX} ${part.label || 'The audio'} was ` +
						`refused on attempt ${String(attempt)}; sending it ` +
						`again in ${String(Math.ceil(waitMs / MS_PER_SECOND))}s.`,
					error,
				);
				part.onRetryWait(waitMs, part.label);
				try {
					await delay(waitMs, part.token.signal);
				} catch {
					// The only thing that ends the pause early is the cancel.
					throw new TranscriptionCancelledError();
				}
				this.throwIfCancelled(part.token);
			}
		}
	}

	/**
	 * Labels a subdivided part by its span on the timeline, e.g. "the
	 * 7:30-15:00 segment", so a salvage warning names which stretch is missing
	 * rather than an opaque part number that no longer maps to the split.
	 * @param part - The prepared sub-part
	 * @returns A human label for the part's time range
	 */
	private partTimeLabel(part: PreparedPayload): string {
		const ownStart = ownStartSeconds(part);
		const reference = part.endSeconds ?? ownStart;
		const start = formatTimecode(ownStart, reference);
		if (part.endSeconds === undefined) {
			return `the segment at ${start}`;
		}
		return `the ${start}-${formatTimecode(part.endSeconds, reference)} segment`;
	}

	/**
	 * Labels a top-level part for progress and salvage messages. A part whose
	 * span is known (the decode path stamps {@link PreparedPayload.endSeconds})
	 * is named by its timeline range, matching how a subdivided part is named so
	 * the incomplete-transcription warning never mixes a "part N of M" label with
	 * a timecode span. Only when the span was never measured (no endSeconds) does
	 * it fall back to the ordinal position.
	 * @param part - The prepared top-level part
	 * @param index - Zero-based position of the part
	 * @param count - Total number of top-level parts
	 * @returns A human label for the part
	 */
	private describePart(
		part: PreparedPayload,
		index: number,
		count: number,
	): string {
		if (part.endSeconds !== undefined) {
			return this.partTimeLabel(part);
		}
		return `part ${String(index + 1)} of ${String(count)}`;
	}

	/**
	 * Runs the configured LLM post-processing step and returns the new
	 * Markdown body (cleanup/custom replace the body; summary is prepended).
	 * @param settings - The run's settings, with any task but a note template,
	 *   which runs apart
	 * @param transcript - The transcript the pass reads
	 * @param markdown - The rendered body a cleanup or custom pass replaces
	 * @param token - Cancellation for the run, so a Cancel pressed here ends
	 *   the request instead of leaving it to its own timeout and the bill
	 * @param expandPrompt - Fills the run's facts into the selected prompt
	 */
	private async postProcess(
		settings: AudioRecorderSettings & { llmPostProcessTask: TextLlmTask },
		transcript: Transcript,
		markdown: string,
		token: CancellationToken,
		expandPrompt: PromptExpander,
	): Promise<string> {
		const task = settings.llmPostProcessTask;
		const vendorId = jobVendorId(settings, LlmJobId.PostProcess);
		const llm = this.createLlm(settings, vendorId);
		const promptOf = (task: LlmTask): string =>
			taskPrompt(settings, task, expandPrompt);
		const prompt = buildPostProcessPrompt(
			task === LlmTask.Summary ? plainText(transcript) : markdown,
			{
				task,
				language: transcript.language,
				segmentLanguages: segmentLanguages(transcript.segments),
				// A prompt may name facts of the run, filled in here so the
				// model is told which meeting, when, and with whom.
				cleanupPrompt: promptOf(LlmTask.Cleanup),
				summaryPrompt: promptOf(LlmTask.Summary),
				customInstruction: promptOf(LlmTask.Custom),
				// The user's Dictionary terms give the cleanup pass the canonical
				// spellings, so even a single-pass run corrects garbled names and
				// acronyms.
				glossary: resolveDictionaryTermList(settings),
			},
		);
		const output = await runLlmStep({
			step: LlmJobId.PostProcess,
			llm,
			prompt,
			maxTokens: vendorMaxTokens(settings, vendorId),
			settings,
			// The transcript is what the pass reads, so its extent sizes the
			// estimate exactly as the pre-run breakdown does.
			durationSeconds: transcript.segments.at(-1)?.end ?? null,
			costSink: this.costSink,
			signal: token.signal,
		});
		if (!output) {
			return markdown;
		}
		if (task === LlmTask.Summary) {
			return `### Summary\n\n${output}\n\n### Transcript\n\n${markdown}`;
		}
		return output;
	}

	/**
	 * Runs the post-processing task that rewrites the body: a note template,
	 * or a single prompt over the transcript.
	 * @param source - The facts of the run, with its settings and transcript
	 * @param markdown - The transcript as the note writes it
	 * @param token - Cancellation for the run
	 * @param expandPrompt - Fills the run's facts into the prompts
	 * @param rendering - How the transcript is written into a template
	 * @returns The new body, and what a template changed about the transcript
	 */
	private async rewrite(
		source: RunFactsSource & { readonly transcript: Transcript },
		markdown: string,
		token: CancellationToken,
		expandPrompt: PromptExpander,
		rendering: NoteRendering,
	): Promise<TemplateNote> {
		const { settings } = source;
		const task = settings.llmPostProcessTask;
		if (task === LlmTask.Template) {
			return this.applyNoteTemplate(
				source,
				markdown,
				token,
				expandPrompt,
				rendering,
			);
		}
		return {
			markdown: await this.postProcess(
				{ ...settings, llmPostProcessTask: task },
				source.transcript,
				markdown,
				token,
				expandPrompt,
			),
			transcript: { overrides: {} },
			properties: {},
		};
	}

	/**
	 * Builds the note from the selected note template, its parts filled by
	 * the model, with the transcript where the template writes it.
	 * @param source - The facts of the run, with its settings and transcript
	 * @param markdown - The transcript as the note writes it
	 * @param token - Cancellation for the run
	 * @param expandPrompt - Fills the run's facts into a profile a part names
	 * @param rendering - How the transcript is written into the template
	 * @returns The note, or the transcript unchanged when there is no
	 *   template or it cannot be rendered
	 */
	private async applyNoteTemplate(
		source: RunFactsSource,
		markdown: string,
		token: CancellationToken,
		expandPrompt: PromptExpander,
		rendering: NoteRendering,
	): Promise<TemplateNote> {
		const unchanged: TemplateNote = {
			markdown,
			transcript: { overrides: {} },
			properties: {},
		};
		const { settings } = source;
		const template = selectedProfile(settings, ProfileKindId.LlmTemplate);
		if (!template || isEmptyTemplate(template)) {
			// A template its Templater commands left with no text is selected
			// all the same, and the user is told which happened.
			new Notice(
				template
					? `${templateCameOutEmpty(template.name)}, so the transcript was saved as it is.`
					: 'No note template is selected, so the transcript was saved as it is.',
			);
			return unchanged;
		}
		try {
			return await new TemplatePass({
				template: template.body,
				templateName: template.name,
				source,
				transcriptMarkdown: markdown,
				expandPrompt,
				rendering,
				...templatePassCalls(settings, {
					createLlm: this.createLlm,
					costSink: this.costSink,
				}),
				signal: token.signal,
			}).run();
		} catch (error) {
			if (!(error instanceof TemplateRenderError)) {
				throw error;
			}
			new Notice(
				`${templateNotRendered(template.name, error)}, so the transcript was saved as it is.`,
			);
			return unchanged;
		}
	}

	/**
	 * What a run is told about the notes of the profiles it reads that are gone
	 * or could not be read. The run names only what it reads, by the gates that
	 * decide it reads it: terms resolved at all, speakers labelled, a pass that
	 * runs, and the prompt profiles the parts of a note template name.
	 * @param settings - The run's settings
	 * @param unread - Ids of the profiles whose note could not be read
	 * @param reads - Which of the run's profiles it reads
	 */
	private lostRunNotesNotice(
		settings: AudioRecorderSettings,
		unread: ReadonlySet<string>,
		reads: {
			dictionary: boolean;
			diarize: boolean;
			postProcessing: boolean;
		},
	): string | null {
		const kinds: ProfileKindId[] = [];
		if (reads.dictionary) {
			kinds.push(ProfileKindId.Dictionary);
		}
		if (reads.diarize) {
			kinds.push(ProfileKindId.Participants);
		}
		const source = new ProfileTextSource(this.app.vault, unread);
		if (!reads.postProcessing) {
			return source.lostNotesNotice(settings, kinds);
		}
		kinds.push(PROMPT_KIND_OF_TASK[settings.llmPostProcessTask]);
		return source.lostNotesNotice(
			settings,
			kinds,
			writesTemplateNote(settings) ? templatePartProfiles(settings) : [],
		);
	}

	/**
	 * The settings a run applies, with the note of every profile it may use
	 * read now: the selected ones, and for a note template the prompt
	 * profiles its parts name, which only the template itself says.
	 */
	private async readRunProfiles(): Promise<ProfileNotesRead> {
		const read = await readProfileNotes(this.app, this.getSettings());
		// Only a run that builds the note from the template reads the
		// profiles its parts name; the template stays selected for other tasks.
		return writesTemplateNote(read.settings)
			? withTemplateProfileNotes(this.app, read)
			: read;
	}

	/**
	 * Runs the Templater commands of the note template a run builds its note
	 * from, and names the prompt notes that only their output named and that
	 * could not be read; the run named the rest as it started.
	 * @param read - The run's settings, with the notes it read as it started
	 * @param notePath - The recording's note; '' for none
	 * @param templating - Whether the run builds its note from a template
	 * @param token - Cancellation for the run, checked once the commands ran,
	 *   since nothing after them would notice it before a template with no
	 *   model part is written
	 * @returns The settings to run on, and where the note is now
	 */
	private async runTemplaterStep(
		read: ProfileNotesRead,
		notePath: string,
		templating: boolean,
		token: CancellationToken,
	): Promise<TemplaterRunSettings> {
		if (!templating) {
			return { ...read, notePath: () => notePath, added: [] };
		}
		const run = await runTemplateCommands(this.app, read, notePath);
		this.throwIfCancelled(token);
		const lost = new ProfileTextSource(
			this.app.vault,
			run.unread,
		).lostNotesNotice(run.settings, [], run.added);
		if (lost) {
			new Notice(lost);
		}
		return run;
	}

	/**
	 * Throws if the run was cancelled.
	 */
	private throwIfCancelled(token: CancellationToken): void {
		if (token.isCancelled()) {
			throw new TranscriptionCancelledError();
		}
	}

	/**
	 * Re-raises the run's own cancellation when this failure is it.
	 *
	 * A cancel does not reach a catch in one shape. A step that checked the
	 * token between calls throws {@link TranscriptionCancelledError}; a
	 * request the abort reached first throws the transport's own failure; a
	 * spend refused before it started throws the platform's AbortError. Every
	 * step that has to tell a cancel from a genuine failure needs the same
	 * two questions asked in the same order, and each of them used to ask
	 * them for itself: the one that asked only the first read the user's own
	 * Cancel as a broken post-processing pass, told them the pass had failed,
	 * and saved the transcript they had just cancelled.
	 * @param error - What the step failed with
	 * @param token - Cancellation for the run the step belongs to
	 * @throws TranscriptionCancelledError when this failure is the cancel
	 */
	private rethrowIfCancelled(error: unknown, token: CancellationToken): void {
		if (error instanceof TranscriptionCancelledError) {
			throw error;
		}
		this.throwIfCancelled(token);
	}
}

/** Whether two label lists contain the same labels, order-insensitive. */
function sameLabelComposition(
	previous: readonly string[],
	current: readonly string[],
): boolean {
	if (previous.length !== current.length) {
		return false;
	}
	const set = new Set(previous);
	return current.every((label) => set.has(label));
}
