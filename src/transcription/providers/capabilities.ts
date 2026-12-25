/**
 * Static, config-independent capability descriptors for each transcription
 * engine, plus a lookup by engine id. Kept separate from the provider classes
 * so the UI can decide which options to offer (notably speaker diarization)
 * without constructing a provider - construction validates and requires API
 * keys the per-run dialog may not have yet. The provider classes reference
 * these same constants, so capabilities stay a single source of truth.
 * @module transcription/providers/capabilities
 */

import {
	ASSEMBLYAI_MAX_REQUEST_BYTES,
	ASSEMBLYAI_MAX_REQUEST_SECONDS,
	DEEPGRAM_MAX_REQUEST_BYTES,
	GEMINI_AUDIO_MIME_TYPES,
	GEMINI_MAX_REQUEST_BYTES,
	GEMINI_MAX_WHOLE_FILE_SECONDS,
	GEMINI_PARALLEL_REQUESTS,
	PART_LEAD_IN_SECONDS,
	TRANSCRIPTION_PROVIDER_IDS,
	VOXTRAL_AUDIO_EXTENSIONS,
	VOXTRAL_3_MAX_REQUEST_SECONDS,
	VOXTRAL_MAX_REQUEST_BYTES,
	VOXTRAL_MAX_REQUEST_SECONDS,
	WHISPER_API_MAX_REQUEST_BYTES,
} from '../../constants';
import { isLocalTranscriptionSupported } from '../../platform/capabilities';
import type { TranscriptionProviderId } from '../../settings/settingsSchema';
import {
	ENGINE_ORDER,
	ENGINES,
	engineOfTranscription,
} from '../../providers/providers';
import type { AudioRecorderSettings } from '../../settings/settingsSchema';
import {
	AdvancedBiasChannel,
	type ContainerSupport,
	DiarizationSupport,
	DurationCapCheck,
	LanguageListSupport,
	type ProviderCapabilities,
	WordTimestampSupport,
} from './TranscriptionProvider';
import { assemblyAiSwitchesBetween } from './assemblyAiLanguages';
import {
	deepgramCoversLanguages,
	deepgramReadsLanguageList,
} from './deepgramLanguages';
import { languageCount } from './languageCodes';

/**
 * An engine that reads any common audio container, so nothing is decoded
 * unless the file is too large or too long for one request.
 */
const ANY_CONTAINER: ContainerSupport = { accepts: () => true };

/**
 * An engine that reads only the 16 kHz mono WAV the service decodes to, so
 * every recording is decoded whatever container it arrived in.
 */
const DECODED_WAV_ONLY: ContainerSupport = { accepts: () => false };

/**
 * Gemini's File API, asked by MIME type - the unit Google documents the list
 * in. It covers every container this plugin records in: the default `webm`
 * and the `mp4`/`m4a` it can record instead. Anything else is decoded to WAV
 * before upload.
 */
const GEMINI_CONTAINERS: ContainerSupport = {
	accepts: ({ contentType }) => GEMINI_AUDIO_MIME_TYPES.has(contentType),
	acceptedNames: 'webm, mp4, m4a, mp3, aac, ogg, flac, aiff or wav',
};

/**
 * Voxtral's endpoint, asked by extension - the unit Mistral publishes its list
 * in. A MIME gate could not tell the `m4a` the endpoint reads from the `mp4` it
 * does not, because the format registry gives both `audio/mp4`, and `mp4` is
 * what iOS falls back to recording in.
 */
const VOXTRAL_CONTAINERS: ContainerSupport = {
	accepts: ({ extension }) => VOXTRAL_AUDIO_EXTENSIONS.has(extension),
	acceptedNames: 'mp3, m4a, ogg, flac or wav',
};

/**
 * OpenAI-compatible Whisper API. Whether it diarizes is the endpoint's answer
 * rather than the engine's: OpenAI's `whisper-1` returns no speaker labels,
 * while a self-hosted compatible server may, so diarization is offered once the
 * user declares that their endpoint returns them.
 */
export const WHISPER_API_CAPABILITIES: ProviderCapabilities = {
	maxRequestBytes: WHISPER_API_MAX_REQUEST_BYTES,
	maxRequestSeconds: Number.POSITIVE_INFINITY,
	durationCapCheck: DurationCapCheck.ProvenByBytes,
	originalContainers: ANY_CONTAINER,
	diarization: DiarizationSupport.Declared,
	// OpenAI Whisper accepts a `prompt` that seeds recognition with spellings.
	supportsDictionary: true,
	// The one engine that reads the request: it adds the `word` granularity.
	wordTimestamps: WordTimestampSupport.Requested,
	biasChannel: AdvancedBiasChannel.Prompt,
	// The endpoint has an /audio/translations operation taking the same
	// fields as transcription and answering in the same shape.
	supportsSpeechTranslation: true,
	readsLanguageHint: true,
	languageList: () => LanguageListSupport.None,
	rewritesInRequest: false,
	estimatesTimecodes: false,
	clipsUploadedFile: false,
	maxParallelRequests: 1,
	partLeadInSeconds: 0,
};

/** Deepgram pre-recorded API: diarizes a whole request with stable labels. */
export const DEEPGRAM_CAPABILITIES: ProviderCapabilities = {
	maxRequestBytes: DEEPGRAM_MAX_REQUEST_BYTES,
	maxRequestSeconds: Number.POSITIVE_INFINITY,
	durationCapCheck: DurationCapCheck.ProvenByBytes,
	originalContainers: ANY_CONTAINER,
	diarization: DiarizationSupport.Native,
	// Deepgram biases via keyterm (nova-3) or keywords (nova-2 and older).
	supportsDictionary: true,
	// Every Deepgram response carries its words, asked for or not, and the
	// mapping keeps them; there is nothing to request and nothing to turn off.
	wordTimestamps: WordTimestampSupport.Always,
	biasChannel: AdvancedBiasChannel.Keyterm,
	supportsSpeechTranslation: false,
	readsLanguageHint: true,
	languageList: (model) =>
		deepgramReadsLanguageList(model)
			? LanguageListSupport.AllOrFirst
			: LanguageListSupport.None,
	coversLanguages: deepgramCoversLanguages,
	rewritesInRequest: false,
	estimatesTimecodes: false,
	clipsUploadedFile: false,
	maxParallelRequests: 1,
	partLeadInSeconds: 0,
};

/** Local whisper.cpp: no upload limit, needs decoded WAV, no diarization. */
export const LOCAL_WHISPER_CAPABILITIES: ProviderCapabilities = {
	maxRequestBytes: Number.POSITIVE_INFINITY,
	maxRequestSeconds: Number.POSITIVE_INFINITY,
	durationCapCheck: DurationCapCheck.ProvenByBytes,
	originalContainers: DECODED_WAV_ONLY,
	diarization: DiarizationSupport.None,
	// whisper.cpp accepts an initial prompt via the --prompt CLI flag.
	supportsDictionary: true,
	// The -oj output carries segment offsets and nothing finer.
	wordTimestamps: WordTimestampSupport.None,
	biasChannel: AdvancedBiasChannel.Prompt,
	supportsSpeechTranslation: false,
	readsLanguageHint: true,
	languageList: () => LanguageListSupport.None,
	rewritesInRequest: false,
	estimatesTimecodes: false,
	clipsUploadedFile: false,
	maxParallelRequests: 1,
	partLeadInSeconds: 0,
};

/**
 * Google Gemini: a multimodal model that hears the audio and writes the
 * transcript as its answer. Reads the containers its File API lists as they
 * stand, and a recording in any other is decoded to WAV by the service first.
 * Bounded by a per-request duration cap: a recording longer than
 * {@link GEMINI_MAX_WHOLE_FILE_SECONDS} is uploaded once and asked for in
 * parts, several at a time, so one request never outlasts the timeout or
 * truncates its output. Each later part carries the end of the part before
 * it, which is what the speakers are matched across parts on, what shows a
 * drift of the earlier part's timecodes, and what holds the sentence the seam
 * cut.
 */
export const GEMINI_CAPABILITIES: ProviderCapabilities = {
	maxRequestBytes: GEMINI_MAX_REQUEST_BYTES,
	maxRequestSeconds: GEMINI_MAX_WHOLE_FILE_SECONDS,
	// The cap is about how much one request answers reliably, so a file that
	// cannot prove itself short is measured rather than sent on trust.
	durationCapCheck: DurationCapCheck.ProvenByBytes,
	originalContainers: GEMINI_CONTAINERS,
	diarization: DiarizationSupport.Native,
	// Gemini biases via the instruction text sent alongside the audio.
	supportsDictionary: true,
	// The transcript comes back as timed segments; the model is not asked for,
	// and does not return, a timing per word.
	wordTimestamps: WordTimestampSupport.None,
	biasChannel: AdvancedBiasChannel.Prompt,
	supportsSpeechTranslation: false,
	readsLanguageHint: true,
	// The instruction names every configured language and the response schema
	// asks each segment for its own, so a recording that switches language
	// comes back with each part written in the language it was spoken in.
	languageList: () => LanguageListSupport.PerSegment,
	// A Gemini model is a prompt-following model that reads the audio itself,
	// so the instruction a rewrite would send separately rides in this request.
	rewritesInRequest: true,
	// The start and end of every segment are fields of the JSON the model
	// writes (see transcriptSchema in GeminiProvider), estimated rather than
	// measured, and on long parts they drift past the audio that was sent.
	estimatesTimecodes: true,
	// A file uploaded once is asked for by time span (`Part.audioMetadata`),
	// billed for the span alone, so parts cost no decode and no second upload.
	clipsUploadedFile: true,
	maxParallelRequests: GEMINI_PARALLEL_REQUESTS,
	// The model numbers speakers per request, and names them when it hears a
	// name, so neighbouring parts share a stretch to be matched on.
	partLeadInSeconds: PART_LEAD_IN_SECONDS,
};

/**
 * Mistral Voxtral Transcribe 2, the default model: one request carries about
 * three hours of audio, so a recording is sent whole and speaker numbering
 * stays consistent. Transcribe 3 takes less, see {@link VOXTRAL_3_CAPABILITIES}.
 *
 * The three-hour cap is the endpoint's own, and it is not proven through the
 * byte size of a container the endpoint reads. That proof reads bytes rather
 * than seconds, so three hours would only clear files under about 10.8 MB and
 * would decode every longer recording into a 16 kHz mono WAV several times its
 * size - which is exactly the whole-file upload this engine is chosen for. So
 * such a file is sent whole and the endpoint holds it to the cap. A recording
 * that is decoded anyway (a container the endpoint does not read, notably
 * `webm`) has its length measured exactly and is split at three hours.
 * Leaving that one to the endpoint was not enough: the byte ceiling alone
 * holds about nine hours of this WAV, so hours of audio were uploaded only to
 * be declined on arrival.
 */
export const VOXTRAL_CAPABILITIES: ProviderCapabilities = {
	maxRequestBytes: VOXTRAL_MAX_REQUEST_BYTES,
	maxRequestSeconds: VOXTRAL_MAX_REQUEST_SECONDS,
	durationCapCheck: DurationCapCheck.LeftToEndpoint,
	originalContainers: VOXTRAL_CONTAINERS,
	diarization: DiarizationSupport.Native,
	// Voxtral biases through context_bias, a flat list of terms bounded by an
	// entry count, which is the keyterm shape rather than the prompt one.
	supportsDictionary: true,
	// Declined because the engine has no shape that carries words and sentences
	// at once, not because it lacks per-word timing. Two live runs against
	// api.mistral.ai settled it, and neither answer is in the published docs.
	//
	// Asking for both levels fails outright. The endpoint concatenates the two
	// form fields of that name into one value and refuses it:
	//
	//     422 {"type":"enum","loc":["timestamp_granularities",0],
	//          "msg":"Input should be 'segment' or 'word'","input":"segmentword"}
	//
	// The bytes leaving here were a well-formed multipart carrying two separate
	// parts, and Mistral's own generated client serialises the array the same
	// way, so this is the endpoint's own parsing of repeated fields.
	//
	// Asking for `word` alone succeeds, and that is the answer that decides it:
	// the words come back as `segments`, one segment per word, in the very array
	// the sentences would have occupied. An 11-second sample answered with one
	// segment of 100 characters at the segment level and 18 segments of one word
	// each at the word level, every segment carrying the same
	// {start, end, text, speaker_id, type} and no `words` field anywhere. So the
	// word level replaces the segmentation rather than annotating it, and taking
	// it would cost the transcript its sentences, its timecode links and its
	// chapters. Both levels would need two requests, which on this engine means
	// uploading a multi-hour recording twice.
	wordTimestamps: WordTimestampSupport.None,
	biasChannel: AdvancedBiasChannel.Keyterm,
	// There is no translations operation, so English-only output cannot be
	// asked for.
	supportsSpeechTranslation: false,
	// timestamp_granularities is documented as incompatible with language, and
	// the granularity is always sent, so the engine detects the language itself.
	readsLanguageHint: false,
	languageList: () => LanguageListSupport.None,
	rewritesInRequest: false,
	estimatesTimecodes: false,
	clipsUploadedFile: false,
	maxParallelRequests: 1,
	partLeadInSeconds: 0,
};

/**
 * Mistral Voxtral Transcribe 3 and 3.1, sent an hour of audio in one request.
 *
 * A request past its context window fails the whole run, so here the length is
 * proven before anything is sent, by the size of the file or by the length its
 * container states. A longer recording is split, and each later part carries
 * the end of the one before it for its speakers to be matched on.
 */
export const VOXTRAL_3_CAPABILITIES: ProviderCapabilities = {
	...VOXTRAL_CAPABILITIES,
	maxRequestSeconds: VOXTRAL_3_MAX_REQUEST_SECONDS,
	durationCapCheck: DurationCapCheck.ProvenByBytes,
	partLeadInSeconds: PART_LEAD_IN_SECONDS,
};

/**
 * AssemblyAI pre-recorded transcription: the recording is uploaded, a job is
 * queued for it and its status is read until it completes, so one job covers
 * up to ten hours and speaker numbering stays consistent across all of it.
 *
 * The ten-hour cap is left to the endpoint for a recording sent in its own
 * container, for the reason given on {@link VOXTRAL_CAPABILITIES}: proving it
 * through the byte size would decode nearly every recording first.
 */
export const ASSEMBLYAI_CAPABILITIES: ProviderCapabilities = {
	maxRequestBytes: ASSEMBLYAI_MAX_REQUEST_BYTES,
	maxRequestSeconds: ASSEMBLYAI_MAX_REQUEST_SECONDS,
	durationCapCheck: DurationCapCheck.LeftToEndpoint,
	originalContainers: ANY_CONTAINER,
	// `speaker_labels` on the job, answered as a `speaker` on every sentence.
	diarization: DiarizationSupport.Native,
	// `keyterms_prompt`, a flat list of words and phrases.
	supportsDictionary: true,
	// Every sentence of the answer carries its words, asked for or not. From
	// AssemblyAI's generated client (`assemblyai` 4.43.4, openapi.generated):
	//
	//     export type TranscriptSentence = {
	//         end: number; speaker: string | null; start: number;
	//         text: string; words: TranscriptWord[];
	//     };
	wordTimestamps: WordTimestampSupport.Always,
	biasChannel: AdvancedBiasChannel.Keyterm,
	// A translation exists only as a separate speech-understanding step with
	// its own billing, which is not the operation this capability names.
	supportsSpeechTranslation: false,
	readsLanguageHint: true,
	// `language_codes`, or the languages detection should expect.
	languageList: () => LanguageListSupport.WhereCovered,
	coversLanguages: assemblyAiSwitchesBetween,
	rewritesInRequest: false,
	// Start and end are measured on the audio, in milliseconds.
	estimatesTimecodes: false,
	clipsUploadedFile: false,
	maxParallelRequests: 1,
	partLeadInSeconds: 0,
};

/** Capabilities for every engine, keyed by its settings id. */
export const TRANSCRIPTION_PROVIDER_CAPABILITIES: Record<
	TranscriptionProviderId,
	ProviderCapabilities
> = {
	[TRANSCRIPTION_PROVIDER_IDS.WHISPER_API]: WHISPER_API_CAPABILITIES,
	[TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER]: LOCAL_WHISPER_CAPABILITIES,
	[TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM]: DEEPGRAM_CAPABILITIES,
	[TRANSCRIPTION_PROVIDER_IDS.GEMINI]: GEMINI_CAPABILITIES,
	[TRANSCRIPTION_PROVIDER_IDS.VOXTRAL]: VOXTRAL_CAPABILITIES,
	[TRANSCRIPTION_PROVIDER_IDS.ASSEMBLYAI]: ASSEMBLYAI_CAPABILITIES,
};

/**
 * Whether the engine produces speaker labels. The UI uses this to enable or
 * disable the diarization toggle for the selected engine. An engine whose
 * endpoint may or may not diarize answers with what the user declared about
 * that endpoint on the engine's own page.
 * @param id - Selected transcription engine id
 * @param settings - Settings holding the user's declaration about the endpoint
 * @returns True when the engine can diarize
 */
export function providerSupportsDiarization(
	id: TranscriptionProviderId,
	settings: AudioRecorderSettings,
): boolean {
	switch (TRANSCRIPTION_PROVIDER_CAPABILITIES[id].diarization) {
		case DiarizationSupport.Native:
			return true;
		case DiarizationSupport.Declared:
			return (
				engineOfTranscription(id)?.endpointDiarization?.get(
					settings,
				) === true
			);
		default:
			return false;
	}
}

/**
 * What the diarization row says on an engine that cannot diarize right now.
 * Kept beside the capability rather than at each surface, so the settings tab
 * and the per-run dialog cannot describe the same engine differently - and so
 * an engine waiting on the user's declaration points at where it is made
 * instead of at another engine.
 * @param id - Selected transcription engine id
 * @returns The sentence for the diarization row's description
 */
export function diarizationUnavailableNote(
	id: TranscriptionProviderId,
): string {
	if (
		TRANSCRIPTION_PROVIDER_CAPABILITIES[id].diarization ===
		DiarizationSupport.Declared
	) {
		return 'Off until you declare that your endpoint returns speaker labels: OpenAI\'s own Whisper does not, a self-hosted server may. Turn on "Endpoint returns speaker labels" on this engine\'s page under Settings > Engines.';
	}
	return `Not supported by the selected engine. Use ${diarizingEngineNames()} for speaker labels.`;
}

/**
 * The engines that label speakers whatever the settings say, as a sentence
 * lists them. Read from the capabilities, so an engine that learns to diarize
 * is named without anyone remembering this sentence.
 */
function diarizingEngineNames(): string {
	const names = ENGINE_ORDER.map((id) => ENGINES[id])
		.filter(
			({ transcriptionId }) =>
				transcriptionId !== null &&
				TRANSCRIPTION_PROVIDER_CAPABILITIES[transcriptionId]
					.diarization === DiarizationSupport.Native,
		)
		.map(({ label }) => label);
	return new Intl.ListFormat('en', { type: 'disjunction' }).format(names);
}

/**
 * The diarization actually requested for a run: the user's preference AND the
 * engine's capability. The single place this AND-gate lives, so the settings
 * tab, the per-run dialog, and the service never diverge - a stored "on" left
 * from a diarizing engine is ignored for an engine that cannot diarize.
 * @param id - Selected transcription engine id
 * @param requested - The user's diarization preference
 * @param settings - Settings holding the user's declaration about the endpoint
 * @returns Whether speaker labels should be requested
 */
export function effectiveDiarize(
	id: TranscriptionProviderId,
	requested: boolean,
	settings: AudioRecorderSettings,
): boolean {
	return requested && providerSupportsDiarization(id, settings);
}

/**
 * What to tell the user when a run asked an endpoint they declared as
 * diarizing for speaker labels and got none back.
 *
 * Only a declared endpoint is held to this. A vendor's own diarizer labels
 * even a one-person recording with a single speaker, and a self-hosted server
 * that diarizes does the same, so a diarized answer carrying no label at all
 * says the server ignored the request rather than that one person spoke. The
 * declaration is the user's, so the user is the one told, rather than the run
 * failing over a transcript that is otherwise fine. A run that translated the
 * speech is exempt: the translating operation takes no diarization field. So
 * is a run that came back with no segment at all, a silent recording, since
 * there was nothing to label.
 * @param id - The run's transcription engine id
 * @param run - Whether the run asked for speaker labels and translated the
 *   speech, and the speaker labels and the number of segments its transcript
 *   came back with
 * @returns The notice, or null when there is nothing to report
 */
export function undeliveredDiarizationNotice(
	id: TranscriptionProviderId,
	run: {
		diarize: boolean;
		translated: boolean;
		speakers: readonly string[];
		segmentCount: number;
	},
): string | null {
	if (
		TRANSCRIPTION_PROVIDER_CAPABILITIES[id].diarization !==
			DiarizationSupport.Declared ||
		!run.diarize ||
		run.translated ||
		run.segmentCount === 0 ||
		run.speakers.length > 0
	) {
		return null;
	}
	return (
		'The endpoint returned no speaker labels, so the transcript has none. ' +
		'If this endpoint cannot diarize, turn off "Endpoint returns speaker labels" on the engine\'s page under Settings > Engines.'
	);
}

/**
 * Whether the engine has an operation that translates speech into English
 * while transcribing it.
 * @param id - Selected transcription engine id
 * @returns Whether the engine can be asked to translate the speech
 */
export function providerSupportsSpeechTranslation(
	id: TranscriptionProviderId,
): boolean {
	return TRANSCRIPTION_PROVIDER_CAPABILITIES[id].supportsSpeechTranslation;
}

/**
 * The speech translation actually requested for a run: the user's preference
 * AND the engine's capability, gated in one place exactly as
 * {@link effectiveDiarize} is, so a stored "on" left from Whisper stops
 * travelling the moment another engine is chosen.
 * @param id - Selected transcription engine id
 * @param requested - The user's speech-translation preference
 * @returns Whether the translating operation should be used
 */
export function effectiveSpeechTranslation(
	id: TranscriptionProviderId,
	requested: boolean,
): boolean {
	return requested && providerSupportsSpeechTranslation(id);
}

/**
 * What the engine does with a request for per-word timing.
 * @param id - Selected transcription engine id
 * @returns The engine's answer to the request
 */
export function providerWordTimestamps(
	id: TranscriptionProviderId,
): WordTimestampSupport {
	return TRANSCRIPTION_PROVIDER_CAPABILITIES[id].wordTimestamps;
}

/**
 * Whether the user's choice makes any difference on this engine. False both
 * for an engine that returns per-word timing regardless and for one that never
 * returns it: in either case the switch is offered disabled, because the
 * outcome is the engine's to decide and not the user's.
 * @param id - Selected transcription engine id
 * @returns True when the switch actually steers the request
 */
export function wordTimestampsSelectable(id: TranscriptionProviderId): boolean {
	return providerWordTimestamps(id) === WordTimestampSupport.Requested;
}

/**
 * Whether this run's output will carry per-word timing: the user's preference
 * where the engine reads it, the engine's own answer where it does not. The
 * single place that AND-gate lives, so the settings tab, the per-run dialog,
 * and the request the service builds cannot disagree - and a stored "on" left
 * from Whisper API never reaches an engine that would drop it.
 * @param id - Selected transcription engine id
 * @param requested - The user's word-timestamp preference
 * @returns Whether the transcript will carry per-word timing
 */
export function effectiveWordTimestamps(
	id: TranscriptionProviderId,
	requested: boolean,
): boolean {
	const support = providerWordTimestamps(id);
	return (
		support === WordTimestampSupport.Always ||
		(support === WordTimestampSupport.Requested && requested)
	);
}

/**
 * What to tell the user about per-word timing on this engine. Kept beside the
 * capability rather than at each surface, so the settings tab and the per-run
 * dialog cannot describe the same engine differently.
 * @param id - Selected transcription engine id
 * @returns The sentence for the switch's description
 */
export function wordTimestampsNote(id: TranscriptionProviderId): string {
	switch (providerWordTimestamps(id)) {
		case WordTimestampSupport.Requested:
			return 'Request per-word timing. Recorded in JSON file output only.';
		case WordTimestampSupport.Always:
			return 'This engine returns per-word timing on every run, so there is nothing to turn on. Recorded in JSON file output only.';
		default:
			return 'This engine returns segment-level timing only, so the JSON file output carries segment times and no words.';
	}
}

/**
 * Whether the engine reads the configured language hint at all.
 * @param id - Selected transcription engine id
 * @returns True when a language code reaches the request
 */
export function providerReadsLanguageHint(
	id: TranscriptionProviderId,
): boolean {
	return TRANSCRIPTION_PROVIDER_CAPABILITIES[id].readsLanguageHint;
}

/** Separator between the codes of a language field naming several languages. */
const LANGUAGE_LIST_SEPARATOR = ',';

/** The language field's value that asks the engine to detect the language. */
export const AUTO_LANGUAGE = 'auto';

/**
 * Accepted shape of the language field: empty, "auto", one ISO code, or
 * several separated by commas for a recording that switches language.
 */
const LANGUAGE_CODE_PATTERN =
	/^(auto|[a-z]{2,3}(-[a-z0-9]{2,8})?(\s*,\s*[a-z]{2,3}(-[a-z0-9]{2,8})?)*)?$/i;

/**
 * The language field's rule for what it accepts, wherever a language is
 * stated: the settings row, a preset, the dialog and the command line.
 * @param value - The language as typed
 * @returns What to type instead, or undefined when it is accepted
 */
export function languageRejection(value: string): string | undefined {
	return LANGUAGE_CODE_PATTERN.test(value.trim())
		? undefined
		: `Use "${AUTO_LANGUAGE}", an ISO code such as en, or several codes separated by commas, such as pl, uk.`;
}

/**
 * What the engine does with a list of languages on a model.
 * @param id - Selected transcription engine id
 * @param model - The model selected for that engine
 */
export function languageListSupport(
	id: TranscriptionProviderId,
	model: string,
): LanguageListSupport {
	return TRANSCRIPTION_PROVIDER_CAPABILITIES[id].languageList(model);
}

/**
 * The language field's own rule, wherever that field is read: the codes it
 * names, in the order typed. An empty value and "auto" both mean "let the
 * service decide", so both name none, and a field naming several codes
 * separated by commas describes a recording that switches between them.
 *
 * The comparison is case-insensitive because the field's validator is: its
 * pattern carries the `i` flag, so `Auto` and `AUTO` are accepted and stored
 * exactly as typed. Matching only the lowercase spelling passed `Auto` on as
 * though it were an ISO code, which no service resolves. A code typed twice,
 * in any case, counts once, so `pl, PL` stays a single-language request.
 * @param language - The configured language field, as the field stores it
 * @returns The codes, empty when the field asks for detection
 */
export function configuredLanguages(language: string): string[] {
	const codes = new Map<string, string>();
	for (const typed of language.split(LANGUAGE_LIST_SEPARATOR)) {
		const code = typed.trim();
		const key = code.toLowerCase();
		if (code !== '' && key !== AUTO_LANGUAGE && !codes.has(key)) {
			codes.set(key, code);
		}
	}
	return [...codes.values()];
}

/**
 * The one code a reader that takes a single language is given: the first the
 * field names.
 *
 * Shared with auto-chapter generation, which needs the same answer about the
 * same field for a different reason - it names the language to the LLM rather
 * than to a transcription engine - so the rule lives once here instead of in
 * a copy per reader that can drift out of step.
 * @param language - The configured language field, as the field stores it
 * @returns The code, or undefined when the field asks for detection
 */
export function configuredLanguageHint(language: string): string | undefined {
	return configuredLanguages(language)[0];
}

/**
 * The language hint actually sent for a run: the user's code AND the engine's
 * capability, gated in one place exactly as {@link effectiveDiarize} is. A code
 * stored while a hint-reading engine was selected stops travelling the moment
 * an engine that detects the language itself is chosen, so the request the
 * service builds and the note the row shows cannot disagree.
 * @param id - Selected transcription engine id
 * @param language - The configured language code
 * @returns The code to send, or undefined when none should be
 */
export function effectiveLanguage(
	id: TranscriptionProviderId,
	language: string,
): string | undefined {
	return providerReadsLanguageHint(id)
		? configuredLanguageHint(language)
		: undefined;
}

/**
 * Every language a run tells the engine the recording switches between: the
 * configured codes when they name more than one language and the engine reads
 * this list, so a single language, in whatever regions, keeps the request and
 * the price of one, and so does a list the model would lose a language of.
 * @param id - Selected transcription engine id
 * @param model - The model selected for that engine
 * @param language - The configured language field
 * @returns The codes to send, or undefined when no list should be
 */
export function effectiveLanguages(
	id: TranscriptionProviderId,
	model: string,
	language: string,
): string[] | undefined {
	const codes = configuredLanguages(language);
	const readsList =
		languageListSupport(id, model) === LanguageListSupport.WhereCovered ||
		switchesBetweenLanguages(id, model, codes);

	return languageCount(codes) > 1 && readsList ? codes : undefined;
}

/**
 * Whether a run writes each of its languages as spoken. An engine that does
 * not settles on one of them for the whole recording.
 * @param id - Selected transcription engine id
 * @param model - The model selected for that engine
 * @param languages - The languages of the recording
 */
export function switchesBetweenLanguages(
	id: TranscriptionProviderId,
	model: string,
	languages: readonly string[],
): boolean {
	const { coversLanguages } = TRANSCRIPTION_PROVIDER_CAPABILITIES[id];

	return (
		coversLanguages?.(model, languages) ??
		languageListSupport(id, model) === LanguageListSupport.PerSegment
	);
}

/** What the language row says of a list, by what the engine does with it. */
const LANGUAGE_LIST_NOTES: Readonly<Record<LanguageListSupport, string>> = {
	[LanguageListSupport.None]:
		'This engine takes one language on the selected model, so of several codes separated by commas only the first is sent.',
	[LanguageListSupport.PerSegment]:
		'For a recording that switches languages, list them separated by commas (e.g. pl, uk), and each segment is written in its own language.',
	[LanguageListSupport.AllOrFirst]:
		'For a recording that switches languages, list them separated by commas (e.g. pl, uk), and each segment is written in its own language. When the model cannot switch between all of them, only the first is sent.',
	[LanguageListSupport.WhereCovered]:
		'For a recording that switches languages, list them separated by commas (e.g. en, es). The model writes each as spoken when it covers all of them, and otherwise settles on one language, looking for the listed ones first.',
};

/**
 * What to tell the user about the language hint on this engine. Kept beside the
 * capability rather than at each surface, so the settings tab and the per-run
 * dialog cannot describe the same engine differently.
 *
 * The row stays editable on an engine that reads nothing here, unlike the
 * diarization and translation rows it otherwise resembles. Those two are the
 * only readers of their own settings, so greying them out strands no value;
 * this field has a second reader that no engine gates - auto chapters fall
 * back to it through {@link configuredLanguageHint} whenever the transcript
 * carries no detected language - and a disabled row was the only way to set
 * that fallback, so it left the value unreachable. The sentence carries the
 * distinction instead.
 * @param id - Selected transcription engine id
 * @param model - The model selected for that engine
 * @returns The sentence for the language row's description
 */
export function languageNote(
	id: TranscriptionProviderId,
	model: string,
): string {
	if (!providerReadsLanguageHint(id)) {
		return 'This engine detects the spoken language itself, because it cannot be asked for timed segments and a language at the same time, so a code here does not reach its request. Auto chapters still read it when the transcript carries no detected language.';
	}
	return `ISO code (e.g. en, ru, es). Leave empty, or write "auto", to detect it. ${LANGUAGE_LIST_NOTES[languageListSupport(id, model)]}`;
}

/**
 * The representation of generated biasing context this engine reads. The
 * single source of truth shared by the context pipeline (which builds only
 * what the channel needs) and the second pass's bias routing.
 * @param id - Selected transcription engine id
 * @returns The channel the engine biases through
 */
export function providerBiasChannel(
	id: TranscriptionProviderId,
): AdvancedBiasChannel {
	return TRANSCRIPTION_PROVIDER_CAPABILITIES[id].biasChannel;
}

/**
 * Whether the engine can bias recognition toward a custom dictionary. The UI
 * uses this to enable or disable the dictionary field for the selected engine.
 * @param id - Selected transcription engine id
 * @returns True when the engine accepts biasing terms
 */
export function providerSupportsDictionary(
	id: TranscriptionProviderId,
): boolean {
	return TRANSCRIPTION_PROVIDER_CAPABILITIES[id].supportsDictionary;
}

/**
 * The provider-level dictionary gate: the user's terms AND the engine's
 * capability. Terms stored while a biasing engine was selected are dropped for
 * an engine that cannot bias at all, instead of being sent and silently
 * ignored. This is only the coarse per-engine gate; the per-model Deepgram
 * rules and the provider request limits live in {@link planDictionaryBias},
 * which calls this first. The service runs every dictionary through that plan,
 * so the terms it sends and the terms it warns about never diverge.
 * @param id - Selected transcription engine id
 * @param terms - The user's parsed dictionary terms
 * @returns The terms to send, empty when the engine cannot bias
 */
export function effectiveDictionary(
	id: TranscriptionProviderId,
	terms: string[],
): string[] {
	return providerSupportsDictionary(id) ? terms : [];
}

/**
 * Whether the engine can run at all on this platform. Cloud engines work
 * everywhere; local whisper.cpp shells out to a binary through Node,
 * which only the desktop app provides. The UI uses this to block the
 * engine option (and its configuration) on platforms that cannot run it,
 * without knowing which platform it is on.
 * @param id - Transcription engine id
 * @returns True when the engine is usable on this platform
 */
export function isProviderAvailableOnPlatform(
	id: TranscriptionProviderId,
): boolean {
	if (id === TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER) {
		return isLocalTranscriptionSupported();
	}
	return true;
}

/**
 * Why a run on the engine is refused on this platform, or null when it can
 * run here. One sentence for every place that refuses such a run before it
 * starts, because each sends the user to the same setting to fix it.
 * @param id - Transcription engine id
 * @returns The refusal, or null when the engine runs here
 */
export function unavailableEngineRefusal(
	id: TranscriptionProviderId,
): string | null {
	return isProviderAvailableOnPlatform(id)
		? null
		: 'The selected transcription engine is not available on this device. Pick a cloud engine in settings.';
}
