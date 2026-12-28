/**
 * Settings type surface and default values for the Audio Recorder plugin.
 * @module settings/settingsSchema
 */

import { TaskStyle } from '../templates/partRenderers';
import {
	ACTION_ITEMS_PROFILE,
	SHIPPED_TEMPLATES,
} from '../templates/shippedTemplates';
import { ConversionLinkAction, OutputMode } from '../types';
import {
	FORMAT_WEBM,
	DEFAULT_SAMPLE_RATE,
	DEFAULT_BITRATE,
	DEFAULT_SPLIT_CHUNK_MINUTES,
	DEFAULT_FILE_NAME_TEMPLATE,
	DEFAULT_SPLIT_PART_SUFFIX,
	DEFAULT_TRANSCRIBE_CHUNK_MB,
	DEFAULT_OPENAI_BASE_URL,
	DEFAULT_WHISPER_API_MODEL,
	WHISPER_API_MODEL_SUGGESTIONS,
	DEFAULT_DEEPGRAM_BASE_URL,
	DEFAULT_DEEPGRAM_MODEL,
	DEEPGRAM_MODEL_SUGGESTIONS,
	DEFAULT_GEMINI_BASE_URL,
	DEFAULT_GEMINI_MODEL,
	GEMINI_MODEL_SUGGESTIONS,
	DEFAULT_MISTRAL_BASE_URL,
	DEFAULT_DEEPSEEK_BASE_URL,
	DEFAULT_VOXTRAL_MODEL,
	VOXTRAL_MODEL_SUGGESTIONS,
	ASSEMBLYAI_MODEL_SUGGESTIONS,
	DEFAULT_ASSEMBLYAI_BASE_URL,
	DEFAULT_ASSEMBLYAI_MODEL,
	DEFAULT_LOCAL_WHISPER_TIMEOUT_MINUTES,
	DEFAULT_TRANSCRIPTION_TIMEOUT_MINUTES,
	TRANSCRIPTION_PROVIDER_IDS,
	LLM_PROVIDER_IDS,
	MODEL_SEED_GENERATION,
	DEFAULT_ANTHROPIC_BASE_URL,
	DEFAULT_LLM_OPENAI_MODEL,
	DEFAULT_LLM_ANTHROPIC_MODEL,
	DEFAULT_LLM_MAX_TOKENS,
	DEFAULT_LLM_DEEPSEEK_MAX_TOKENS,
	LLM_OPENAI_MODEL_SUGGESTIONS,
	LLM_ANTHROPIC_MODEL_SUGGESTIONS,
	DEFAULT_LLM_MISTRAL_MODEL,
	LLM_MISTRAL_MODEL_SUGGESTIONS,
	DEFAULT_LLM_DEEPSEEK_MODEL,
	LLM_DEEPSEEK_MODEL_SUGGESTIONS,
	DEFAULT_LLM_CLEANUP_PROMPT,
	DEFAULT_LLM_SUMMARY_PROMPT,
	DEFAULT_LLM_CUSTOM_INSTRUCTION,
	DEFAULT_CHAPTER_PROMPT,
	DEFAULT_CHAPTER_PROMPT_PROFILE_ID,
	DEFAULT_LLM_CLEANUP_PROFILE_ID,
	DEFAULT_LLM_SUMMARY_PROFILE_ID,
	DEFAULT_LLM_CUSTOM_PROFILE_ID,
	DEFAULT_PROFILE_NAME,
	LANGUAGE_LESSON_CLEANUP_PROFILE_ID,
	LANGUAGE_LESSON_CLEANUP_PROFILE_NAME,
	LANGUAGE_LESSON_CLEANUP_PROMPT,
	LANGUAGE_LESSON_PRESET_BODY,
	LANGUAGE_LESSON_PRESET_ID,
	DEFAULT_CLEANUP_HIGHPASS_HZ,
	DEFAULT_CLEANUP_GATE_THRESHOLD_DB,
	DEFAULT_CLEANUP_LEVELING_MAKEUP_DB,
	DEFAULT_ADVANCED_SECOND_PASS_MIN_RATIO,
	PLAYER_SKIP_SECONDS,
} from '../constants';
import {
	TranscriptDestination,
	TranscriptFileFormat,
} from '../transcription/TranscriptTypes';
import { LlmTask, TemplateOutput } from '../transcription/llmPostProcess';
import { noSelectedProfiles, ProfileKindId } from './profiles';
import type { Profile, SelectedProfileIds } from './profiles';
import { ChannelMode } from '../audio/downmix';
import { PcmSampleFormat } from '../audio/pcm';
import { PlatformKind } from '../platform/platformKind';

export type { OutputMode } from '../types';

/** What to do with the converted file link in notes. */
export { ConversionLinkAction } from '../types';

/**
 * How one track's capture is filtered by the browser.
 *
 * Stored in data.json, so a value is renamed only with a migration. The keys
 * are declared in the order the dropdown offers them, which is the order
 * `Object.values` hands them back in.
 */
export const TrackProcessingMode = {
	/**
	 * Follows the three session-wide toggles, which is what every track did
	 * before this existed.
	 */
	Global: 'global',
	/** All three filters on, the profile a microphone in a room wants. */
	Voice: 'voice',
	/**
	 * All three filters off, the profile a loopback input, a line input or an
	 * already-processed headset wants: echo cancellation on a loopback input
	 * suppresses the far end of a call, because to the filter it looks like
	 * this machine's own speaker output coming back.
	 */
	Raw: 'raw',
} as const;

/** One processing profile (derived from {@link TrackProcessingMode}). */
export type TrackProcessingMode =
	(typeof TrackProcessingMode)[keyof typeof TrackProcessingMode];

/**
 * Coerces an untrusted value (a settings file loaded from disk, a hand edit)
 * to a processing mode, falling back to the one that changes nothing.
 * @param value - Candidate value
 */
export function normalizeTrackProcessingMode(
	value: unknown,
): TrackProcessingMode {
	// Matched rather than asserted, so the narrowing comes from the list
	// itself and no cast can outlive a mode being renamed.
	return (
		Object.values(TrackProcessingMode).find((mode) => mode === value) ??
		TrackProcessingMode.Global
	);
}

/**
 * Where one track's audio comes from.
 *
 * Stored in data.json, so a value is renamed only with a migration. The keys
 * are declared in the order the dropdown offers them, which is the order
 * `Object.values` hands them back in.
 */
export const TrackSourceKind = {
	/**
	 * An enumerated microphone or line input, which is what every track was
	 * before this existed.
	 */
	InputDevice: 'input-device',
	/**
	 * This machine's own output, granted by the host rather than opened from
	 * the device list, so such a track carries no device id and is never
	 * checked against one.
	 */
	SystemAudio: 'system-audio',
} as const;

/** One source kind (derived from {@link TrackSourceKind}). */
export type TrackSourceKind =
	(typeof TrackSourceKind)[keyof typeof TrackSourceKind];

/**
 * Coerces an untrusted value to a source kind, falling back to the input
 * device every stored track was before the choice existed.
 * @param value - Candidate value
 */
export function normalizeTrackSourceKind(value: unknown): TrackSourceKind {
	return (
		Object.values(TrackSourceKind).find((kind) => kind === value) ??
		TrackSourceKind.InputDevice
	);
}

/**
 * Where the mobile recording banner rests: an edge of the screen and a third
 * of its width. Dragging the banner snaps it to the nearest of these, so a
 * position is a name rather than pixels and survives a rotation, a resized
 * window and a vault synced to a screen of another size.
 *
 * Stored in data.json, so a value is renamed only with a migration. The keys
 * are declared in the order the dropdown offers them.
 */
export const RecordingBannerAnchor = {
	TopLeft: 'top-left',
	/** Below the view header, where the banner sat before it could be moved. */
	TopCenter: 'top-center',
	TopRight: 'top-right',
	BottomLeft: 'bottom-left',
	BottomCenter: 'bottom-center',
	BottomRight: 'bottom-right',
} as const;

/** One banner anchor (derived from {@link RecordingBannerAnchor}). */
export type RecordingBannerAnchor =
	(typeof RecordingBannerAnchor)[keyof typeof RecordingBannerAnchor];

/**
 * Coerces an untrusted value to a banner anchor, falling back to the place the
 * banner had before it could be moved.
 * @param value - Candidate value
 */
export function normalizeRecordingBannerAnchor(
	value: unknown,
): RecordingBannerAnchor {
	return (
		Object.values(RecordingBannerAnchor).find(
			(anchor) => anchor === value,
		) ?? RecordingBannerAnchor.TopCenter
	);
}

/**
 * Track audio sources mapping (track number -> device ID).
 */
export interface AudioSource {
	/** Selected device ID for the track. */
	deviceId: string;
	/**
	 * Channel layout for this track's capture: keep the device layout
	 * or reduce to mono (mix or one picked channel). Bound to the
	 * track's device because it describes that device's own channels;
	 * the settings UI disables the selection for known-mono devices.
	 */
	channelMode: ChannelMode;
	/**
	 * Level adjustment applied to this track when the session's tracks are
	 * mixed into one file, in decibels. A laptop microphone beside an
	 * interface is many decibels quieter, and the correction belongs to the
	 * track rather than to the recording it ends up in. Absent in every
	 * settings file written before the mixer could place a track.
	 */
	gainDb?: number;
	/**
	 * Where this track sits in the mixed file, from -1 (left) to 1 (right).
	 * A non-zero position takes the mix to stereo whatever the tracks
	 * themselves are: two mono microphones one to each side is what it is for.
	 * Absent in every settings file written before the mixer could place a
	 * track.
	 */
	pan?: number;
	/**
	 * Browser input processing for this track's capture. Bound to the track
	 * for the reason its channel layout is: a loopback input needs none of
	 * it and the microphone beside it needs all of it, and one session
	 * carries both. Absent in every settings file written before the choice
	 * existed, which reads as `global` and so as the previous behaviour.
	 */
	processing?: TrackProcessingMode;
	/**
	 * What this track captures from. Absent in every settings file written
	 * before the system output could be recorded, which reads as the
	 * enumerated input device every track was then.
	 */
	kind?: TrackSourceKind;
}

/**
 * Track audio sources mapping (track number -> audio source).
 */
export type TrackAudioSources = Map<number, AudioSource>;

/**
 * Track audio sources as accepted from storage: the current object
 * form, or the bare device-id string older versions persisted. The
 * channel mode and the mix placement may be missing or invalid in
 * hand-edited data; the deserializer normalizes them.
 */
export type TrackAudioSourcesRecord = Record<
	number,
	| string
	| {
			deviceId?: unknown;
			channelMode?: unknown;
			gainDb?: unknown;
			pan?: unknown;
			processing?: unknown;
			kind?: unknown;
	  }
>;

/**
 * An API key moved into Obsidian's keychain whose secret no later start of
 * the device that wrote it has found there yet (see settings/apiKeySecrets).
 */
export interface UnconfirmedApiKeySecret {
	/** ID of the secret the key was written under. */
	readonly id: string;
	/**
	 * The key itself, kept in data.json until the move is confirmed, so a
	 * keychain write lost on the way to disk costs no key. Held here rather
	 * than in the account's key field, which another device resolves from
	 * its own keychain and would write back in place of this copy.
	 */
	readonly key: string;
	/**
	 * The device that wrote the secret. The keychain is per device, so only
	 * a start of that device proves the write reached its disk.
	 */
	readonly device: string;
}

/**
 * Settings bound to the hardware of one platform. Device ids are
 * randomized per install and never match across devices, and the channel
 * layout describes the selected device's own inputs - syncing them
 * between a desktop and a phone through data.json would break recording
 * on both. Each platform therefore keeps its own branch under
 * {@link AudioRecorderSettings.perPlatform}; the flat fields of the same
 * name on {@link AudioRecorderSettings} hold the *active* platform's
 * values at runtime and are written back to that platform's branch when
 * settings are persisted.
 */
export interface PlatformScopedSettings {
	/** Selected audio device ID */
	audioDeviceId: string;
	/** Channel layout for single-track recordings */
	recordingChannels: ChannelMode;
	/** Audio source mapping for each track */
	trackAudioSources: TrackAudioSources;
}

/** One platform-scoped settings branch per platform. */
export type PlatformScopedSettingsMap = Record<
	PlatformKind,
	PlatformScopedSettings
>;

/**
 * A platform-scoped branch as accepted from storage: every field
 * optional and possibly hand-edited; the deserializer normalizes it.
 */
export interface PlatformScopedSettingsInput {
	audioDeviceId?: unknown;
	recordingChannels?: unknown;
	trackAudioSources?: TrackAudioSources | TrackAudioSourcesRecord | undefined;
}

/** A platform-scoped branch as persisted to disk. */
export interface SerializedPlatformScopedSettings {
	audioDeviceId: string;
	recordingChannels: ChannelMode;
	trackAudioSources: Record<number, SerializedAudioSource>;
}

/**
 * Creates a fresh default platform-scoped branch. A factory (not a
 * constant) because each branch owns a mutable Map.
 * @returns Default platform-scoped settings
 */
export function createPlatformScopedDefaults(): PlatformScopedSettings {
	return {
		audioDeviceId: '',
		recordingChannels: ChannelMode.Source,
		trackAudioSources: new Map(),
	};
}

/**
 * Creates a fresh default per-platform settings map.
 * @returns Default branches for every platform
 */
function createPerPlatformDefaults(): PlatformScopedSettingsMap {
	return {
		[PlatformKind.Desktop]: createPlatformScopedDefaults(),
		[PlatformKind.Mobile]: createPlatformScopedDefaults(),
	};
}

/**
 * Plugin settings interface.
 */
export interface AudioRecorderSettings {
	/** Audio recording format (e.g., 'webm', 'ogg') */
	recordingFormat: string;
	/** Folder path to save recordings */
	saveFolder: string;
	/** Save recordings next to the currently active note */
	saveNearActiveFile: boolean;
	/** Optional subfolder (relative to active file directory) */
	activeFileSubfolder: string;
	/** Prefix for recorded file names, the `{{prefix}}` template variable */
	filePrefix: string;
	/** Template the recorded file names are rendered from */
	fileNameTemplate: string;
	/** Hotkey for start/stop recording */
	startStopHotkey: string;
	/** Hotkey for pause */
	pauseHotkey: string;
	/** Hotkey for resume */
	resumeHotkey: string;
	/**
	 * Selected audio device ID of the *active* platform (see
	 * {@link PlatformScopedSettings}); persisted under `perPlatform`.
	 */
	audioDeviceId: string;
	/** Audio sample rate in Hz */
	sampleRate: number;
	/**
	 * Channel layout for single-track recordings: keep the device
	 * layout or reduce to mono by mixing or picking one input channel.
	 * The left/right picks target audio interfaces whose two mono
	 * inputs appear as one stereo device. Multi-track sessions ignore
	 * this - each track carries its own mode in trackAudioSources.
	 * Holds the *active* platform's value; persisted under `perPlatform`.
	 */
	recordingChannels: ChannelMode;
	/**
	 * How one sample is stored in a WAV recorded as raw PCM.
	 *
	 * Sixteen bits is enough for speech at a level set carefully in advance,
	 * which is the one thing a meeting does not allow: twenty-four bits leave
	 * room under a quiet speaker, and thirty-two floating point keep a sample
	 * that went past full scale instead of flattening it, so an overloaded
	 * take is recovered by normalizing the file. It reaches only the raw PCM
	 * capture path; a WAV produced by a conversion, and every compressed
	 * format, carry the width their encoder writes.
	 */
	recordingBitDepth: PcmSampleFormat;
	/** Audio bitrate in bps */
	bitrate: number;
	/**
	 * Record this computer's own output beside the microphone, without
	 * configuring a track for it.
	 *
	 * A session started this way captures two tracks - the single-track
	 * microphone as it always was, and the system output granted by the host -
	 * and mixes them into one file. It is the whole configuration of that
	 * second track: the pairing chooses what the advanced page would have been
	 * used to choose, so a call can be recorded with its remote participants by
	 * turning one switch on.
	 *
	 * Ignored while {@link enableMultiTrack} is on, because a per-track
	 * configuration already says what every track records and one session can
	 * capture the system output only once. That is the way round to reach for
	 * when the pairing's answers are not the wanted ones.
	 */
	includeSystemAudio: boolean;
	/** Enable multi-track recording */
	enableMultiTrack: boolean;
	/** Maximum number of tracks */
	maxTracks: number;
	/**
	 * Whether the mixer brings the tracks to a common level before summing
	 * them. Off by default: it is a judgement about the recording rather
	 * than a property of it, and a session mixed twice has to come out the
	 * same both times.
	 */
	mixAlignTrackLevels: boolean;
	/** Output mode for multi-track recordings */
	outputMode: OutputMode;
	/** Use source names for track file names */
	useSourceNamesForTracks: boolean;
	/**
	 * Audio source mapping for each track of the *active* platform
	 * (shares its Map with the platform's `perPlatform` branch);
	 * persisted under `perPlatform`.
	 */
	trackAudioSources: TrackAudioSources;
	/**
	 * Platform-scoped settings branches. The active platform's branch is
	 * mirrored into the flat fields above; the other platform's branch is
	 * carried through load/save untouched, so a synced data.json never
	 * mixes device configuration between platforms.
	 */
	perPlatform: PlatformScopedSettingsMap;
	/** Enable debug logging */
	debug: boolean;
	/** Show what changed the first time a new version of the plugin runs */
	showReleaseNotes: boolean;
	/**
	 * The version whose release notes have already been announced.
	 *
	 * Empty means nothing has been announced yet, which is what both a fresh
	 * install and a `data.json` written before this field existed look like.
	 * Neither is an update, so both record the running version without showing
	 * anything: the alternative would greet a first-time user with the whole
	 * history, and hand everyone upgrading into the first version that has this
	 * dialog every release note the bundle carries.
	 */
	lastReleaseNotesVersion: string;
	/** Insert recording link at the note and cursor position where recording started */
	insertAtOriginalPosition: boolean;
	/** Delete original file after successful format conversion */
	deleteSourceAfterConversion: boolean;
	/** What to do with converted file links in notes */
	conversionLinkAction: ConversionLinkAction;
	/** Automatically split recordings into parts of fixed duration */
	autoSplitEnabled: boolean;
	/** Duration of one split part in minutes */
	splitChunkMinutes: number;
	/** Filename suffix for split parts (e.g. 'part' -> '-part1', '-part2') */
	splitPartSuffix: string;
	/** Delete the source file after a successful manual split */
	deleteSourceAfterSplit: boolean;
	/** Replace the built-in audio embed with the enhanced player */
	enhancedPlayerEnabled: boolean;
	/** Draw the waveform window behind the seek bar */
	playerShowWaveform: boolean;
	/** Show the markers and chapters window below the player */
	playerEnableMarkers: boolean;
	/** Seconds the player's skip-forward and skip-back move by */
	playerSkipSeconds: number;
	/** Enable the transcription feature */
	transcriptionEnabled: boolean;
	/** Automatically transcribe a recording after it is saved */
	transcribeOnSave: boolean;
	/**
	 * Show API cost estimates and the running session cost counter in the
	 * transcribe dialog (built-in approximate rates; cloud engines only).
	 */
	transcriptionShowCostEstimates: boolean;
	/** Transcription engine, one of TRANSCRIPTION_PROVIDER_IDS */
	transcriptionProvider: TranscriptionProviderId;
	/** Language hint ('auto' to detect) */
	transcriptionLanguage: string;
	/** Request speaker diarization when the provider supports it */
	transcriptionDiarize: boolean;
	/**
	 * Ask the engine to translate the speech into English as it transcribes,
	 * where the engine has an operation for it. Independent of the LLM
	 * translation task: this one happens during recognition and only ever
	 * writes English.
	 */
	transcriptionTranslateToEnglish: boolean;
	/** Request word-level timestamps when supported */
	transcriptionWordTimestamps: boolean;
	/**
	 * Master switch for the advanced transcription settings: the dictionary
	 * term biasing and the two-pass mode below it. Off by default, and while
	 * off a run transcribes in a single plain pass with no term biasing at all.
	 * Turning it on reveals the dictionary profiles and the two-pass toggle.
	 */
	transcriptionAdvancedSettingsEnabled: boolean;
	/**
	 * Advanced two-pass transcription: the recording is transcribed twice,
	 * with LLM agents mining the first draft for the meeting's names, jargon,
	 * and English acronyms and biasing the second pass's decoding toward them,
	 * reusing the selected dictionary terms as candidates. Roughly doubles the
	 * engine cost and adds several LLM calls per file, so it is off by default
	 * and lives under the advanced settings master switch.
	 */
	transcriptionAdvancedEnabled: boolean;
	/**
	 * Length safeguard for the advanced mode: the biased second pass is kept
	 * only when its plain text is at least this fraction of the first
	 * pass's; shorter output means content was lost, so the run reverts to
	 * the baseline transcript.
	 */
	advancedSecondPassMinRatio: number;
	/** Whether the "Rename speakers" action and command are offered. */
	transcriptionSpeakerRenameEnabled: boolean;
	/**
	 * Whether speakers named once are recognized by voice in later
	 * recordings. Off by default: a voice vector is biometric data.
	 */
	speakerVoiceMemoryEnabled: boolean;
	/**
	 * Whether a transcription recognizes the remembered voices itself and
	 * writes the names, instead of leaving them to "Rename speakers".
	 */
	speakerVoicesOnTranscribe: boolean;
	/**
	 * Whether the "Generate chapters from transcript" action and command
	 * are offered (LLM-derived chapters written to the player's markers).
	 */
	transcriptionAutoChaptersEnabled: boolean;
	/** Automatically generate chapters after each transcription run. */
	transcriptionAutoChaptersOnTranscribe: boolean;
	/**
	 * Whether quick notes are offered: a ribbon button and a command that
	 * dictate into the note at the cursor. Off by default, and while off the
	 * button is hidden and the command is not offered.
	 */
	quickNotesEnabled: boolean;
	/**
	 * Engine a dictated quick note is transcribed with. Its own choice rather
	 * than the recordings' engine, so a vault can dictate through one service
	 * and transcribe its meetings with another.
	 */
	quickNoteTranscriptionProvider: TranscriptionProviderId;
	/** Upload size limit per chunk, in megabytes (Whisper API) */
	transcriptionChunkMb: number;
	/** Per-request transcription timeout, in minutes (a hung request fails after this) */
	transcriptionTimeoutMinutes: number;
	/**
	 * Time limit for one local whisper.cpp run, in minutes. Bounds the child
	 * process rather than a request: the local engine makes no HTTP call, and a
	 * run on this machine's CPU takes a different order of time from a cloud
	 * one, so it gets a limit of its own.
	 */
	localWhisperTimeoutMinutes: number;
	/**
	 * Keys a migration wrote into Obsidian's keychain that no later start of
	 * the writing device has found there yet, by account id. Each entry
	 * carries the key, so a keychain write lost on the way to disk loses no
	 * key (see settings/apiKeySecrets).
	 */
	unconfirmedApiKeySecrets: Readonly<Record<string, UnconfirmedApiKeySecret>>;
	/** Whisper API base URL (OpenAI-compatible) */
	whisperApiBaseUrl: string;
	/**
	 * Whisper API key. Shared with the OpenAI LLM provider as the OpenAI vendor
	 * key. A runtime value: it is resolved from Obsidian's keychain through
	 * {@link AudioRecorderSettings.whisperApiKeySecret} and written to disk only
	 * while no secret is linked (see settings/apiKeySecrets).
	 */
	whisperApiKey: string;
	/**
	 * ID of the keychain secret holding the OpenAI key, or '' when none is
	 * linked. The ID is what data.json stores and syncs; the value stays in
	 * the keychain of each device.
	 */
	whisperApiKeySecret: string;
	/** Whisper API model id (the selected one) */
	whisperApiModel: string;
	/** Known Whisper API model ids offered in the picker (user-editable) */
	whisperApiModels: string[];
	/**
	 * Whether the endpoint behind the Whisper API base URL returns speaker
	 * labels. Declared by the user, because the engine cannot know: OpenAI's
	 * `whisper-1` never does, while a self-hosted OpenAI-compatible server may.
	 * On, the engine offers speaker diarization and a diarized run sends
	 * `diarize=true`.
	 */
	whisperApiEndpointDiarizes: boolean;
	/** Deepgram API base URL */
	deepgramBaseUrl: string;
	/** Deepgram API key (runtime value, resolved from the keychain) */
	deepgramApiKey: string;
	/** ID of the keychain secret holding the Deepgram key, or '' */
	deepgramApiKeySecret: string;
	/** Deepgram model id (the selected one) */
	deepgramModel: string;
	/** Known Deepgram model ids offered in the picker (user-editable) */
	deepgramModels: string[];
	/** Gemini API base URL */
	geminiBaseUrl: string;
	/**
	 * Gemini API key. Shared between Gemini transcription and the Gemini LLM
	 * provider. Runtime value, resolved from the keychain.
	 */
	geminiApiKey: string;
	/** ID of the keychain secret holding the Gemini key, or '' */
	geminiApiKeySecret: string;
	/** Gemini model id (the selected one) */
	geminiModel: string;
	/** Known Gemini model ids offered in the picker (user-editable) */
	geminiModels: string[];
	/**
	 * Mistral endpoint and key. One account serves two catalogues: the Voxtral
	 * speech models and the Mistral chat models, so the pair is entered once
	 * and read by both.
	 */
	mistralBaseUrl: string;
	mistralApiKey: string;
	/** ID of the keychain secret holding the Mistral key, or '' */
	mistralApiKeySecret: string;
	/** DeepSeek endpoint and key, read by its one chat catalogue. */
	deepSeekBaseUrl: string;
	deepSeekApiKey: string;
	/** ID of the keychain secret holding the DeepSeek key, or '' */
	deepSeekApiKeySecret: string;
	/** Voxtral transcription model id (the selected one) */
	voxtralModel: string;
	/** Known Voxtral model ids offered in the picker (user-editable) */
	voxtralModels: string[];
	/** AssemblyAI endpoint and key, read by its one speech catalogue. */
	assemblyAiBaseUrl: string;
	assemblyAiApiKey: string;
	/** ID of the keychain secret holding the AssemblyAI key, or '' */
	assemblyAiApiKeySecret: string;
	/** AssemblyAI transcription model id (the selected one) */
	assemblyAiModel: string;
	/** Known AssemblyAI model ids offered in the picker (user-editable) */
	assemblyAiModels: string[];
	/** Path to the local whisper.cpp binary */
	localWhisperBinaryPath: string;
	/** Path to the local whisper model file */
	localWhisperModelPath: string;
	/** Extra CLI arguments for the local whisper binary (space-separated) */
	localWhisperExtraArgs: string;
	/** Where to write the transcript */
	transcriptDestination: TranscriptDestination;
	/** File format when writing a transcript file */
	transcriptFileFormat: TranscriptFileFormat;
	/** Include timestamps in the in-note transcript */
	transcriptIncludeTimestamps: boolean;
	/** Render timestamps as clickable player links */
	transcriptTimestampLinks: boolean;
	/** Include speaker labels in the in-note transcript */
	transcriptIncludeSpeakers: boolean;
	/** Merge consecutive same-speaker segments onto one line */
	transcriptMergeConsecutiveSpeaker: boolean;
	/** Template for the timestamp fragment ({time}) */
	transcriptTimestampFormat: string;
	/** Template for the speaker fragment ({speaker}) */
	transcriptSpeakerFormat: string;
	/** Line arrangement template ({timestamp}/{speaker}/{text}) */
	transcriptLineFormat: string;
	/** Heading inserted above the in-note transcript (empty for none) */
	transcriptHeading: string;
	/**
	 * Every named profile the user keeps, of every kind: glossaries, rosters,
	 * chapter guidance, and the post-processing prompts. One list rather than
	 * one per kind, so a kind is a description rather than a settings field,
	 * and the entries carry the kind they belong to.
	 */
	profiles: Profile[];
	/**
	 * Ids of the profiles shipped after this plugin's first release that this
	 * configuration has already been given (see {@link shippedProfiles}). A
	 * shipped profile is added once, so one the user deleted stays deleted.
	 */
	shippedProfileIds: string[];
	/**
	 * The profile each kind applies, by kind; '' means none. An id naming a
	 * profile that was removed reads as none, so nothing has to be cleaned up
	 * here when a profile is deleted.
	 */
	selectedProfileIds: SelectedProfileIds;
	/** Enable LLM post-processing of the transcript */
	llmPostProcessEnabled: boolean;
	/** LLM post-processing task */
	llmPostProcessTask: LlmTask;
	/** Where the note a template writes goes: the recording's note or one of its own. */
	llmTemplateOutput: TemplateOutput;
	/**
	 * Language the translation task translates into. Empty means English,
	 * which is what a plain "translate this" is usually taken to mean and
	 * what the speech-translation endpoint does.
	 */
	llmTranslateTargetLanguage: string;
	/**
	 * How a tasks part of a note template writes who and by when, unless the
	 * part names its own style: plain text, Dataview fields, or the Tasks
	 * plugin's due date. Plain by default, since the plugin cannot read which
	 * syntax the Tasks plugin is set to.
	 */
	llmTemplateTaskStyle: TaskStyle;
	/** Engine that runs the post-processing pass */
	llmProvider: LlmProviderId;
	/** Engine that divides a transcript into chapters */
	chaptersLlmProvider: LlmProviderId;
	/** Engine the two-pass context agents call */
	advancedLlmProvider: LlmProviderId;
	/** Engine that rewrites a dictated quick note with its profile */
	quickNoteLlmProvider: LlmProviderId;
	/**
	 * Anthropic endpoint and key. Every provider keeps its endpoint and its key
	 * in fields of its own, and a provider that both transcribes and answers
	 * prompts (OpenAI, Gemini) is reached through the one pair it already has;
	 * Anthropic only answers prompts, so this is where its pair lives.
	 */
	anthropicBaseUrl: string;
	anthropicApiKey: string;
	/** ID of the keychain secret holding the Anthropic key, or '' */
	anthropicApiKeySecret: string;
	/** Selected OpenAI LLM model id */
	llmOpenAiModel: string;
	/** Known OpenAI LLM model ids offered in the picker (user-editable) */
	llmOpenAiModels: string[];
	/** Selected Anthropic LLM model id */
	llmAnthropicModel: string;
	/** Known Anthropic LLM model ids offered in the picker (user-editable) */
	llmAnthropicModels: string[];
	/** Selected Mistral LLM model id */
	llmMistralModel: string;
	/** Known Mistral LLM model ids offered in the picker (user-editable) */
	llmMistralModels: string[];
	/** Selected DeepSeek LLM model id */
	llmDeepSeekModel: string;
	/** Known DeepSeek LLM model ids offered in the picker (user-editable) */
	llmDeepSeekModels: string[];
	/**
	 * Longest answer each engine is allowed to write. A ceiling belongs to the
	 * engine that has to honour it, not to one of the jobs that calls it, so
	 * every engine that writes keeps its own.
	 */
	llmOpenAiMaxTokens: number;
	llmAnthropicMaxTokens: number;
	geminiMaxTokens: number;
	llmMistralMaxTokens: number;
	llmDeepSeekMaxTokens: number;
	/**
	 * Generation of the shipped model catalogues the saved lists were last
	 * topped up from. A list is the user's to edit, so new ids are merged in
	 * once per generation rather than on every load.
	 */
	modelSeedGeneration: number;
	/** Apply browser noise suppression to the input */
	inputNoiseSuppression: boolean;
	/** Apply browser echo cancellation to the input */
	inputEchoCancellation: boolean;
	/** Apply browser automatic gain control to the input */
	inputAutoGainControl: boolean;
	/** Show a live input-level meter while recording */
	showInputLevelMeter: boolean;
	/**
	 * After saving a recording, check whether it is a stereo file with
	 * one silent channel (a single mic through a dual-input interface)
	 * and offer to convert it to mono.
	 */
	detectSilentChannelOnSave: boolean;
	/** Show live elapsed time and file size while recording */
	showRecordingStats: boolean;
	/** Show a prominent recording banner on mobile */
	mobileRecordingBanner: boolean;
	/** Where the mobile recording banner rests, set by dragging it */
	mobileRecordingBannerPosition: RecordingBannerAnchor;
	/** Default: enable the high-pass (low-rumble removal) stage */
	cleanupHighPassEnabled: boolean;
	/** High-pass filter cutoff in Hz */
	cleanupHighPassHz: number;
	/** Enable the noise gate */
	cleanupNoiseGateEnabled: boolean;
	/** Noise-gate threshold in dBFS */
	cleanupNoiseGateThresholdDb: number;
	/** Enable loudness leveling (compression) */
	cleanupLevelingEnabled: boolean;
	/** Makeup gain in dB applied after leveling */
	cleanupLevelingMakeupDb: number;
}

/**
 * Settings keys holding a primitive.
 *
 * These are the keys a value comparison answers for, and the ones a registry
 * names when it says where a single field lives. A list or a Map compares by
 * reference, so a key naming one cannot be asked whether it still holds what
 * this version ships - the answer would be "no" for a config that never touched
 * it. Saying so in the type keeps that question from being asked.
 */
export type PrimitiveSettingKey = {
	[K in keyof AudioRecorderSettings]: AudioRecorderSettings[K] extends
		string | number | boolean
		? K
		: never;
}[keyof AudioRecorderSettings];

/** Transcription engine identifier, derived from {@link TRANSCRIPTION_PROVIDER_IDS}. */
export type TranscriptionProviderId =
	(typeof TRANSCRIPTION_PROVIDER_IDS)[keyof typeof TRANSCRIPTION_PROVIDER_IDS];

/** LLM post-processing provider identifier (derived from {@link LLM_PROVIDER_IDS}). */
export type LlmProviderId =
	(typeof LLM_PROVIDER_IDS)[keyof typeof LLM_PROVIDER_IDS];

/**
 * A dictionary profile as the pre-unification schema stored it: its body lived
 * in a field named after its kind.
 */
export interface LegacyDictionaryProfile {
	id: string;
	name: string;
	terms: string;
}

/** A chapter guidance profile as the pre-unification schema stored it. */
export interface LegacyChapterPromptProfile {
	id: string;
	name: string;
	prompt: string;
}

/**
 * A participant profile as the pre-unification schema stored it: the roster
 * was kept parsed, where a unified profile keeps the text the user edits.
 */
export interface LegacySpeakerProfile {
	id: string;
	name: string;
	participants: string[];
}

/**
 * Fields the plugin no longer stores but still reads once when loading a
 * data.json written by an older version, so the value migrates onto its
 * replacement instead of being silently dropped. Declared here rather than
 * reached for through a `Record<string, unknown>` cast at each migration, so
 * the set of fields a load still understands is one list a reader can check
 * against - and removing one becomes a compile error at its migration.
 */
export interface LegacyAudioRecorderSettings {
	/**
	 * Pre-vendor-split single LLM key, moved onto the selected vendor's own key
	 * field (OpenAI reuses the Whisper key, Gemini its transcription key).
	 */
	llmApiKey?: string;
	/**
	 * Pre-unification profile lists, one stored field per kind, each with its
	 * own body field name. They merge into the single `profiles` list, keeping
	 * their ids so a selection and a recording's stored roster still resolve.
	 */
	transcriptionDictionaryProfiles?: LegacyDictionaryProfile[];
	transcriptionDictionaryProfileId?: string;
	transcriptionChapterPromptProfiles?: LegacyChapterPromptProfile[];
	transcriptionChapterPromptProfileId?: string;
	transcriptionSpeakerProfiles?: LegacySpeakerProfile[];
	transcriptionSpeakerProfileId?: string;
	/**
	 * Pre-profile single post-processing prompts, one editable text per task.
	 * Each moves into a "Default" profile of its kind, which is then selected,
	 * so a user's edited prompt keeps running after the upgrade.
	 */
	llmCleanupPrompt?: string;
	llmSummaryPrompt?: string;
	llmCustomInstruction?: string;
	/** Pre-vendor-split single LLM model, moved onto the vendor's model. */
	llmModel?: string;
	/** Pre-profile single dictionary text, moved into a "General" profile. */
	transcriptionDictionary?: string;
	/**
	 * Pre-registry single LLM endpoint, held for whichever vendor was selected
	 * and rewritten on every vendor change. Moved onto the endpoint of the
	 * provider that vendor belongs to, which is the one both its transcription
	 * and its post-processing now read.
	 */
	llmBaseUrl?: string;
	/**
	 * Pre-registry Gemini chat model and catalogue. Gemini serves one family of
	 * ids for transcription and for prompts alike, so the two lists were the
	 * same list twice; they merge into the engine's own catalogue.
	 */
	llmGeminiModel?: string;
	llmGeminiModels?: string[];
	/**
	 * Pre-registry single answer ceiling, held for whichever engine was
	 * selected. Copied onto every engine that writes, so a job keeps the bound
	 * it had whichever engine it now calls.
	 */
	llmMaxTokens?: number;
}

/**
 * Partial settings as accepted from storage or callers; track sources may
 * arrive as a Map or as the serialized record form, and the per-platform
 * branches may be missing entirely (legacy flat data.json) or partial.
 */
export interface AudioRecorderSettingsInput
	extends
		Partial<
			Omit<
				AudioRecorderSettings,
				'trackAudioSources' | 'perPlatform' | 'selectedProfileIds'
			>
		>,
		LegacyAudioRecorderSettings {
	trackAudioSources?: TrackAudioSources | TrackAudioSourcesRecord;
	perPlatform?: Partial<Record<PlatformKind, PlatformScopedSettingsInput>>;
	/**
	 * Stored selections, which need not name every kind: a config written
	 * before a kind existed carries no entry for it, and the load fills in the
	 * kinds it left out.
	 */
	selectedProfileIds?: Partial<SelectedProfileIds>;
}

/**
 * One track source as persisted to disk. Older versions stored a bare
 * device-id string; the deserializer accepts both shapes.
 */
export interface SerializedAudioSource {
	deviceId: string;
	channelMode: ChannelMode;
	gainDb: number;
	pan: number;
	processing: TrackProcessingMode;
	kind: TrackSourceKind;
}

/**
 * Settings shape as persisted to disk. Platform-scoped values live only
 * under `perPlatform` (their flat legacy counterparts are dropped so the
 * platforms can never clobber each other through a synced data.json);
 * track sources are flattened to records.
 */
export interface SerializedAudioRecorderSettings extends Omit<
	AudioRecorderSettings,
	'trackAudioSources' | 'audioDeviceId' | 'recordingChannels' | 'perPlatform'
> {
	perPlatform: Record<PlatformKind, SerializedPlatformScopedSettings>;
}

/**
 * The profiles a fresh install starts with: the built-in chapter guidance and
 * one prompt per post-processing task. They are seeded rather than left empty
 * because a task with no profile falls back to the built-in prompt anyway, and
 * a seeded profile is the copy the user can actually edit.
 * @returns The seeded profiles, in the order their catalogues show them
 */
function seededProfiles(): Profile[] {
	return [
		{
			id: DEFAULT_CHAPTER_PROMPT_PROFILE_ID,
			kind: ProfileKindId.ChapterPrompt,
			name: DEFAULT_PROFILE_NAME,
			body: DEFAULT_CHAPTER_PROMPT,
		},
		{
			id: DEFAULT_LLM_CLEANUP_PROFILE_ID,
			kind: ProfileKindId.LlmCleanup,
			name: DEFAULT_PROFILE_NAME,
			body: DEFAULT_LLM_CLEANUP_PROMPT,
		},
		{
			id: DEFAULT_LLM_SUMMARY_PROFILE_ID,
			kind: ProfileKindId.LlmSummary,
			name: DEFAULT_PROFILE_NAME,
			body: DEFAULT_LLM_SUMMARY_PROMPT,
		},
		{
			id: DEFAULT_LLM_CUSTOM_PROFILE_ID,
			kind: ProfileKindId.LlmCustom,
			name: DEFAULT_PROFILE_NAME,
			body: DEFAULT_LLM_CUSTOM_INSTRUCTION,
		},
		...shippedProfiles(),
	];
}

/**
 * The profiles a release added after the first one: a fresh install starts
 * with them, and an existing one is given each of them once when it loads.
 * None of them is put in use, so adding one never changes what a run does.
 * @returns The shipped profiles, in the order their catalogues show them
 */
export function shippedProfiles(): Profile[] {
	return [
		{
			id: LANGUAGE_LESSON_CLEANUP_PROFILE_ID,
			kind: ProfileKindId.LlmCleanup,
			name: LANGUAGE_LESSON_CLEANUP_PROFILE_NAME,
			body: LANGUAGE_LESSON_CLEANUP_PROMPT,
		},
		{
			id: LANGUAGE_LESSON_PRESET_ID,
			kind: ProfileKindId.RunPreset,
			name: LANGUAGE_LESSON_CLEANUP_PROFILE_NAME,
			body: LANGUAGE_LESSON_PRESET_BODY,
		},
		{ ...ACTION_ITEMS_PROFILE, kind: ProfileKindId.LlmCustom },
		...SHIPPED_TEMPLATES.map((template) => ({
			...template,
			kind: ProfileKindId.LlmTemplate,
		})),
	];
}

/**
 * Default plugin settings.
 */
export const DEFAULT_SETTINGS: AudioRecorderSettings = {
	recordingFormat: FORMAT_WEBM,
	saveFolder: '',
	saveNearActiveFile: false,
	activeFileSubfolder: '',
	filePrefix: 'recording',
	fileNameTemplate: DEFAULT_FILE_NAME_TEMPLATE,
	startStopHotkey: '',
	pauseHotkey: '',
	resumeHotkey: '',
	audioDeviceId: '',
	sampleRate: DEFAULT_SAMPLE_RATE,
	recordingChannels: ChannelMode.Source,
	recordingBitDepth: PcmSampleFormat.Int16,
	bitrate: DEFAULT_BITRATE,
	includeSystemAudio: false,
	enableMultiTrack: false,
	maxTracks: 2,
	mixAlignTrackLevels: false,
	outputMode: OutputMode.Single,
	useSourceNamesForTracks: true,
	trackAudioSources: new Map(),
	perPlatform: createPerPlatformDefaults(),
	debug: false,
	showReleaseNotes: true,
	lastReleaseNotesVersion: '',
	insertAtOriginalPosition: false,
	deleteSourceAfterConversion: false,
	conversionLinkAction: ConversionLinkAction.Replace,
	autoSplitEnabled: false,
	splitChunkMinutes: DEFAULT_SPLIT_CHUNK_MINUTES,
	splitPartSuffix: DEFAULT_SPLIT_PART_SUFFIX,
	deleteSourceAfterSplit: false,
	enhancedPlayerEnabled: true,
	playerShowWaveform: true,
	playerEnableMarkers: true,
	playerSkipSeconds: PLAYER_SKIP_SECONDS,
	transcriptionEnabled: false,
	transcribeOnSave: false,
	transcriptionShowCostEstimates: true,
	// For a new install only: a stored file that names no engine means the
	// Whisper API (see LEGACY_TRANSCRIPTION_PROVIDER in settingsSerialization).
	transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
	transcriptionLanguage: 'auto',
	transcriptionTranslateToEnglish: false,
	transcriptionDiarize: false,
	transcriptionWordTimestamps: false,
	transcriptionAdvancedSettingsEnabled: false,
	transcriptionAdvancedEnabled: false,
	advancedSecondPassMinRatio: DEFAULT_ADVANCED_SECOND_PASS_MIN_RATIO,
	transcriptionSpeakerRenameEnabled: false,
	speakerVoiceMemoryEnabled: false,
	speakerVoicesOnTranscribe: false,
	transcriptionAutoChaptersEnabled: false,
	transcriptionAutoChaptersOnTranscribe: false,
	quickNotesEnabled: false,
	quickNoteTranscriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
	transcriptionChunkMb: DEFAULT_TRANSCRIBE_CHUNK_MB,
	transcriptionTimeoutMinutes: DEFAULT_TRANSCRIPTION_TIMEOUT_MINUTES,
	unconfirmedApiKeySecrets: {},
	whisperApiBaseUrl: DEFAULT_OPENAI_BASE_URL,
	whisperApiKey: '',
	whisperApiKeySecret: '',
	whisperApiModel: DEFAULT_WHISPER_API_MODEL,
	whisperApiModels: [...WHISPER_API_MODEL_SUGGESTIONS],
	whisperApiEndpointDiarizes: false,
	deepgramBaseUrl: DEFAULT_DEEPGRAM_BASE_URL,
	deepgramApiKey: '',
	deepgramApiKeySecret: '',
	deepgramModel: DEFAULT_DEEPGRAM_MODEL,
	deepgramModels: [...DEEPGRAM_MODEL_SUGGESTIONS],
	geminiBaseUrl: DEFAULT_GEMINI_BASE_URL,
	geminiApiKey: '',
	geminiApiKeySecret: '',
	geminiModel: DEFAULT_GEMINI_MODEL,
	geminiModels: [...GEMINI_MODEL_SUGGESTIONS],
	mistralBaseUrl: DEFAULT_MISTRAL_BASE_URL,
	mistralApiKey: '',
	mistralApiKeySecret: '',
	deepSeekBaseUrl: DEFAULT_DEEPSEEK_BASE_URL,
	deepSeekApiKey: '',
	deepSeekApiKeySecret: '',
	voxtralModel: DEFAULT_VOXTRAL_MODEL,
	voxtralModels: [...VOXTRAL_MODEL_SUGGESTIONS],
	assemblyAiBaseUrl: DEFAULT_ASSEMBLYAI_BASE_URL,
	assemblyAiApiKey: '',
	assemblyAiApiKeySecret: '',
	assemblyAiModel: DEFAULT_ASSEMBLYAI_MODEL,
	assemblyAiModels: [...ASSEMBLYAI_MODEL_SUGGESTIONS],
	localWhisperBinaryPath: '',
	localWhisperModelPath: '',
	localWhisperExtraArgs: '',
	localWhisperTimeoutMinutes: DEFAULT_LOCAL_WHISPER_TIMEOUT_MINUTES,
	transcriptDestination: TranscriptDestination.Note,
	transcriptFileFormat: TranscriptFileFormat.Json,
	transcriptIncludeTimestamps: true,
	transcriptTimestampLinks: true,
	transcriptIncludeSpeakers: true,
	transcriptMergeConsecutiveSpeaker: true,
	transcriptTimestampFormat: '{time}',
	transcriptSpeakerFormat: '**{speaker}**',
	transcriptLineFormat: '{timestamp} {speaker} {text}',
	transcriptHeading: '## Transcript',
	llmPostProcessEnabled: false,
	llmPostProcessTask: LlmTask.Cleanup,
	llmTemplateOutput: TemplateOutput.Note,
	llmTranslateTargetLanguage: '',
	llmTemplateTaskStyle: TaskStyle.Plain,
	profiles: seededProfiles(),
	shippedProfileIds: shippedProfiles().map((profile) => profile.id),
	selectedProfileIds: {
		...noSelectedProfiles(),
		[ProfileKindId.ChapterPrompt]: DEFAULT_CHAPTER_PROMPT_PROFILE_ID,
		[ProfileKindId.LlmCleanup]: DEFAULT_LLM_CLEANUP_PROFILE_ID,
		[ProfileKindId.LlmSummary]: DEFAULT_LLM_SUMMARY_PROFILE_ID,
		[ProfileKindId.LlmCustom]: DEFAULT_LLM_CUSTOM_PROFILE_ID,
	},
	llmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
	chaptersLlmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
	advancedLlmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
	quickNoteLlmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
	anthropicBaseUrl: DEFAULT_ANTHROPIC_BASE_URL,
	anthropicApiKey: '',
	anthropicApiKeySecret: '',
	llmOpenAiModel: DEFAULT_LLM_OPENAI_MODEL,
	llmOpenAiModels: [...LLM_OPENAI_MODEL_SUGGESTIONS],
	llmAnthropicModel: DEFAULT_LLM_ANTHROPIC_MODEL,
	llmAnthropicModels: [...LLM_ANTHROPIC_MODEL_SUGGESTIONS],
	llmMistralModel: DEFAULT_LLM_MISTRAL_MODEL,
	llmMistralModels: [...LLM_MISTRAL_MODEL_SUGGESTIONS],
	llmDeepSeekModel: DEFAULT_LLM_DEEPSEEK_MODEL,
	llmDeepSeekModels: [...LLM_DEEPSEEK_MODEL_SUGGESTIONS],
	llmOpenAiMaxTokens: DEFAULT_LLM_MAX_TOKENS,
	llmAnthropicMaxTokens: DEFAULT_LLM_MAX_TOKENS,
	geminiMaxTokens: DEFAULT_LLM_MAX_TOKENS,
	llmMistralMaxTokens: DEFAULT_LLM_MAX_TOKENS,
	llmDeepSeekMaxTokens: DEFAULT_LLM_DEEPSEEK_MAX_TOKENS,
	modelSeedGeneration: MODEL_SEED_GENERATION,
	inputNoiseSuppression: true,
	inputEchoCancellation: true,
	inputAutoGainControl: true,
	showInputLevelMeter: true,
	detectSilentChannelOnSave: true,
	showRecordingStats: true,
	mobileRecordingBanner: true,
	mobileRecordingBannerPosition: RecordingBannerAnchor.TopCenter,
	cleanupHighPassEnabled: true,
	cleanupHighPassHz: DEFAULT_CLEANUP_HIGHPASS_HZ,
	cleanupNoiseGateEnabled: false,
	cleanupNoiseGateThresholdDb: DEFAULT_CLEANUP_GATE_THRESHOLD_DB,
	cleanupLevelingEnabled: false,
	cleanupLevelingMakeupDb: DEFAULT_CLEANUP_LEVELING_MAKEUP_DB,
};

/**
 * Whether a run performs the advanced two-pass transcription: both the advanced
 * settings master switch and the two-pass toggle beneath it are on. The single
 * predicate every surface reads - the run itself, the settings-tab field
 * gating, and the cost estimate - so the "master gates the toggle" rule lives
 * in one place instead of being re-derived at each call site.
 * @param settings - The active settings
 * @returns True when the biased second pass runs
 */
export function advancedTwoPassEnabled(
	settings: Pick<
		AudioRecorderSettings,
		'transcriptionAdvancedSettingsEnabled' | 'transcriptionAdvancedEnabled'
	>,
): boolean {
	return (
		settings.transcriptionAdvancedSettingsEnabled &&
		settings.transcriptionAdvancedEnabled
	);
}

/**
 * Whether a run names the speakers it recognizes by voice. The toggle counts
 * only while the two it stands under are on, as its row shows only then.
 * @param settings - The run's settings
 * @returns True when the speakers are listened to after the transcription
 */
export function recognizesSpeakersOnTranscribe(
	settings: Pick<
		AudioRecorderSettings,
		| 'transcriptionSpeakerRenameEnabled'
		| 'speakerVoiceMemoryEnabled'
		| 'speakerVoicesOnTranscribe'
	>,
): boolean {
	return (
		settings.transcriptionSpeakerRenameEnabled &&
		settings.speakerVoiceMemoryEnabled &&
		settings.speakerVoicesOnTranscribe
	);
}

/**
 * Whether a run generates auto chapters right after transcribing: the feature
 * is enabled and its run-after toggle is on. The single predicate the run and
 * the cost estimate share, so the extra LLM call is priced wherever it fires.
 * @param settings - The active settings
 * @returns True when chapters are generated after the transcription
 */
export function autoChaptersAfterTranscribe(
	settings: Pick<
		AudioRecorderSettings,
		| 'transcriptionAutoChaptersEnabled'
		| 'transcriptionAutoChaptersOnTranscribe'
	>,
): boolean {
	return (
		settings.transcriptionAutoChaptersEnabled &&
		settings.transcriptionAutoChaptersOnTranscribe
	);
}

/**
 * Whether quick notes are on offer: the feature is switched on and there is
 * transcription to dictate through. The one predicate the ribbon button, the
 * command, the settings block, and the engine check read, so the feature
 * cannot be visible in one place and switched off in another.
 * @param settings - The active settings
 * @returns True when a quick note can be dictated
 */
export function quickNotesAvailable(
	settings: Pick<
		AudioRecorderSettings,
		'transcriptionEnabled' | 'quickNotesEnabled'
	>,
): boolean {
	return settings.transcriptionEnabled && settings.quickNotesEnabled;
}

/**
 * The settings a dictation is transcribed with: the vault's own, with the
 * transcription engine replaced by the one quick notes pick.
 *
 * Everything downstream that depends on the engine reads
 * `transcriptionProvider`: the provider factory, the language and dictionary
 * gates, the part limits, and the price of the run. Replacing it once on the
 * snapshot moves all of them together, where teaching each a second field
 * would let one of them keep reading the recordings' engine.
 * @param settings - The vault's settings
 * @returns A copy that transcribes with the quick note transcription engine
 */
export function quickNoteTranscriptionSettings(
	settings: AudioRecorderSettings,
): AudioRecorderSettings {
	return {
		...settings,
		transcriptionProvider: settings.quickNoteTranscriptionProvider,
	};
}
