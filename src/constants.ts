/**
 * Constants for the Audio Recorder plugin.
 * @module constants
 */

/**
 * Prefix for all plugin logs.
 */
export const PLUGIN_LOG_PREFIX = '[AudioRecorder]';

/**
 * Public documentation home. Points at the `docs/` folder on GitHub, whose
 * `index.md` renders automatically as the folder landing page, so the in-app
 * settings link opens the full guides without the user hunting through the
 * repository.
 */
export const DOCS_URL =
	'https://github.com/akhmialeuski/advanced-audio-recorder/tree/master/docs';

export const FORMAT_WAV = 'wav';
export const FORMAT_WEBM = 'webm';
export const FORMAT_OGG = 'ogg';
export const FORMAT_MP3 = 'mp3';
export const FORMAT_MP4 = 'mp4';
export const FORMAT_M4A = 'm4a';
export const FORMAT_AAC = 'aac';
export const FORMAT_FLAC = 'flac';

export const AUDIO_EXTENSIONS = [
	FORMAT_WAV,
	FORMAT_WEBM,
	FORMAT_OGG,
	FORMAT_MP3,
	FORMAT_MP4,
	FORMAT_M4A,
	FORMAT_AAC,
	FORMAT_FLAC,
];

/** Interval between MediaRecorder data chunks in milliseconds. */
export const CHUNK_TIMESLICE_MS = 5000;

/**
 * Maximum time to wait for a MediaRecorder stop event in milliseconds.
 * If the audio subsystem dies mid-stop the event never fires; without
 * the timeout the stop sequence would hang forever with the status bar
 * stuck on "Saving".
 */
export const RECORDER_STOP_TIMEOUT_MS = 5000;

/**
 * Maximum time to wait for the PCM capture worklet to acknowledge a
 * flush request in milliseconds. If the audio subsystem dies the
 * `flushed` reply never arrives; without the timeout stop() would hang
 * before releasing the AudioContext and the worklet blob URL.
 */
export const PCM_FLUSH_TIMEOUT_MS = 5000;

/**
 * Floor for how long the encoding worker may go without saying anything, in
 * milliseconds. A worker wedged inside its demux loop answers neither a result
 * nor an error, so without a deadline the save it was doing waits forever.
 * Every progress message it sends starts this over, so the budget bounds
 * silence rather than the conversion, and a large payload raises the floor
 * through {@link ENCODING_WORKER_BYTES_PER_MS}.
 */
export const ENCODING_WORKER_MIN_TIMEOUT_MS = 2 * 60_000;

/**
 * Assumed conversion throughput, in bytes per millisecond (~200 KB/s), used to
 * raise the encoding worker's silence budget with the size of what it was
 * handed. Deliberately far below what a healthy transcode manages, because the
 * cost of guessing low is a hang detected late and the cost of guessing high is
 * a conversion abandoned while it was working.
 */
export const ENCODING_WORKER_BYTES_PER_MS = 200;

/**
 * Ceiling on the encoding worker's silence budget, in milliseconds (20
 * minutes). A multi-gigabyte input would otherwise scale the budget past any
 * useful bound, which is the hang this deadline exists to catch.
 */
export const ENCODING_WORKER_MAX_TIMEOUT_MS = 20 * 60_000;

/** Bytes in one megabyte (binary), for size settings expressed in MB. */
export const BYTES_PER_MB = 1024 * 1024;

/**
 * Size at which a mobile recording ends one part file and starts the next.
 * It limits what is encoded from memory when a part is saved, not how much
 * audio waits for the disk: {@link SEGMENT_FLUSH_INTERVAL_MS} does that. A
 * smaller value cuts a long recording into more files.
 */
export const MOBILE_PART_LIMIT_BYTES = 50 * 1024 * 1024;

/**
 * Upper bound on the encoded file size decode-heavy features (waveform,
 * cleanup, split) will load on mobile. The mobile WebView gets a far
 * smaller memory budget than the desktop renderer before the OS kills
 * the app outright, so the desktop ceiling
 * ({@link WAVEFORM_MAX_DECODE_BYTES}) is unusable there.
 */
export const MOBILE_MAX_DECODE_BYTES = 256 * 1024 * 1024;

/**
 * Mobile counterpart of {@link MAX_AUDIO_CLEANUP_DECODED_SAMPLES}: caps the
 * decoded working set (frames x channels) of the on-demand cleanup. At 4
 * bytes per decoded sample plus the 16-bit WAV output this keeps the peak
 * allocation near ~400 MB, inside a phone WebView's budget.
 */
export const MOBILE_MAX_CLEANUP_DECODED_SAMPLES = 64 * 1024 * 1024;

/**
 * Mobile counterpart of {@link MAX_AUDIO_CLEANUP_SECONDS}. The cleanup DSP
 * runs on the main thread of a WebView that the OS may terminate when it
 * stays busy too long, so mobile gets a shorter duration ceiling.
 */
export const MOBILE_MAX_AUDIO_CLEANUP_SECONDS = 45 * 60;

/** PCM buffer flush threshold for WAV desktop recordings. */
export const PCM_FLUSH_THRESHOLD_BYTES = 50 * 1024 * 1024;

/**
 * Size at which buffered MediaRecorder chunks go to disk without waiting for
 * the interval, where the parts of a recording have no size limit.
 */
export const CHUNK_FLUSH_THRESHOLD_BYTES = 50 * 1024 * 1024;

/**
 * Longest time captured audio waits in memory before it goes to a segment
 * file. It bounds what a crash loses, where the byte thresholds above only
 * bound memory. Every flush writes a new small file and never the earlier audio
 * again, so the cost per flush does not grow with the recording: 30 seconds
 * are 2.6 MB of 44.1 kHz mono WAV, and an hour is 120 files a track.
 */
export const SEGMENT_FLUSH_INTERVAL_MS = 30_000;

/**
 * Longest that one piece of pending work may hold Obsidian open when it
 * closes, in ms. Above the waits for a recorder that never reports its stop,
 * so audio is given up only when the disk does not answer either.
 */
export const QUIT_TASK_TIMEOUT_MS = 15_000;

/** Common MIME type prefix for audio formats. */
export const MIME_TYPE_AUDIO_PREFIX = 'audio/';

/**
 * Container every path that decodes audio before sending it produces: 16 kHz
 * mono WAV. Built from {@link FORMAT_WAV} rather than spelled out, because the
 * type declared for those bytes, the extension they are renamed to, and the
 * entries that say an endpoint takes them all have to agree, and a second
 * spelling is where they stop agreeing. The format keys are already the
 * extensions a recording is written under, so the registry key is that one
 * spelling and no separate extension constant is needed.
 */
export const WAV_MIME = `${MIME_TYPE_AUDIO_PREFIX}${FORMAT_WAV}`;

/** Default audio sample rate in Hz. */
export const DEFAULT_SAMPLE_RATE = 44100;

/**
 * A channel whose RMS is at or below this level (dBFS) is treated as
 * silent by the post-recording lopsided-stereo check. -60 dBFS is deep
 * below usable speech, so a channel this quiet carries no real content.
 */
export const SILENT_CHANNEL_FLOOR_DB = -60;

/**
 * Minimum gap, in dB, between the loud and quiet channels of a stereo
 * recording before the quiet one is reported as silent. Keeps a merely
 * off-center mix (both channels present) from triggering the prompt.
 */
export const SILENT_CHANNEL_MIN_GAP_DB = 40;

/**
 * Minimum peak-window level that counts as real audio on the channel we
 * propose to keep. This prevents a nearly empty recording with tiny device
 * noise just above the silence floor from producing a conversion prompt.
 */
export const SILENT_CHANNEL_MIN_AUDIO_DB = -45;

/**
 * Window length used by silent-channel analysis. Peak window RMS is used
 * instead of whole-file RMS so a short but real sound on one channel is not
 * diluted by minutes of silence and incorrectly discarded.
 */
export const SILENT_CHANNEL_ANALYSIS_WINDOW_SECONDS = 0.25;

/**
 * Maximum recording duration, in seconds, that the post-save
 * silent-channel check will decode. A full decode is the only way to
 * read per-channel levels; capping it keeps a long session from paying
 * that cost on every save. Longer files are skipped silently.
 */
export const SILENT_CHANNEL_MAX_DECODE_SECONDS = 20 * 60;

/** Default encoder bitrate in bits per second. */
export const DEFAULT_BITRATE = 128000;

/** Seconds in one minute. */
export const SECONDS_PER_MINUTE = 60;

/** Seconds in one hour. */
export const SECONDS_PER_HOUR = 3600;

/** Milliseconds in one minute. */
export const MS_PER_MINUTE = 60_000;

/** Milliseconds in one second. */
export const MS_PER_SECOND = 1000;

/** Default duration of one split part in minutes. */
export const DEFAULT_SPLIT_CHUNK_MINUTES = 15;

/** Quietest a track may be turned down at the mix, in decibels. */
export const MIN_TRACK_GAIN_DB = -24;

/** Loudest a track may be turned up at the mix, in decibels. */
export const MAX_TRACK_GAIN_DB = 24;

/** Minimum allowed split part duration in minutes. */
export const MIN_SPLIT_CHUNK_MINUTES = 1;

/** Maximum allowed split part duration in minutes. */
export const MAX_SPLIT_CHUNK_MINUTES = 180;

/**
 * Default file name template. It spells out the name every recording carried
 * before names became a template, so an upgrade renames nothing.
 */
export const DEFAULT_FILE_NAME_TEMPLATE = '{{prefix}}-{{source}}-{{timestamp}}';

/** Source name the merged file of a multi-track session is named after. */
export const MERGED_FILE_SOURCE_NAME = 'multitrack';

/** Default filename suffix for split parts (e.g. "-part1", "-part2"). */
export const DEFAULT_SPLIT_PART_SUFFIX = 'part';

/**
 * Allowed characters for the split part suffix. The suffix ends up in
 * file names and in link-matching regular expressions, so it must stay
 * free of path separators and regex metacharacters.
 */
export const SPLIT_PART_SUFFIX_PATTERN = /^[A-Za-z0-9_-]+$/;

/** User-facing description of the split part suffix character rule. */
export const SPLIT_PART_SUFFIX_RULE_TEXT =
	'Part suffix may contain only letters, digits, hyphens, and underscores.';

// Enhanced audio player
// The player's elements are fixed (not user-configurable); these are the
// values it always renders with.

/** Waveform height in pixels. */
export const PLAYER_WAVEFORM_HEIGHT = 48;

/**
 * Seconds skipped by the player's skip-forward/back buttons, by default.
 *
 * The value is a setting now: five seconds suits picking apart speech, thirty
 * suits sitting through a lecture, and which one is right is a property of the
 * recording rather than of the plugin. This stays as the default and as the
 * value every surface falls back to before settings are resolved.
 */
export const PLAYER_SKIP_SECONDS = 10;

/** Fewest seconds a skip may be set to. */
export const MIN_PLAYER_SKIP_SECONDS = 1;

/** Most seconds a skip may be set to. */
export const MAX_PLAYER_SKIP_SECONDS = 120;

/**
 * How long one queued recording is assumed to be when the queue prices a
 * folder, in seconds. The dialog shows an order of magnitude, not an invoice:
 * reading every recording in a folder to measure it would cost more than the
 * estimate is worth, and the session counter reports what each run actually
 * cost as it finishes.
 */
export const QUEUE_ASSUMED_RECORDING_SECONDS = 600;

/**
 * Offset below which a recording counts as unstarted, so nothing is
 * remembered. Resuming a few seconds in saves the listener nothing and would
 * write a sidecar file for a recording that was merely opened.
 */
export const PLAYBACK_MEMORY_MIN_SECONDS = 15;

/**
 * Distance from the end within which a recording counts as heard. The last
 * seconds of a recording are not a place to resume from, and treating them as
 * finished is what clears the stored position (and, with nothing else in it,
 * the sidecar file).
 */
export const PLAYBACK_MEMORY_TAIL_SECONDS = 15;

/**
 * Step of the player volume sliders, shared by the embedded control row and
 * the status-bar playback controls so both offer the same granularity.
 */
export const PLAYER_VOLUME_SLIDER_STEP = 0.05;

/**
 * Obsidian icon names for the shared player transport, used by both the
 * embedded control row and the status-bar playback controls so the two
 * surfaces stay visually consistent and no icon name is duplicated inline.
 */
export const PLAYER_ICONS = {
	play: 'play',
	pause: 'pause',
	stop: 'square',
	skipBack: 'rewind',
	skipForward: 'fast-forward',
	volume: 'volume-2',
	muted: 'volume-x',
	loop: 'repeat',
	addBookmark: 'bookmark-plus',
	addChapter: 'list-plus',
	previousChapter: 'chevron-first',
	nextChapter: 'chevron-last',
	chapterLoop: 'repeat-1',
	/** Live cleanup of the playing audio. */
	voiceBoost: 'mic-vocal',
	searchMarkers: 'search',
	speed: 'gauge',
	copyLink: 'link',
} as const;

/** Playback rate applied to new players. */
export const PLAYER_PLAYBACK_RATE = 1;

/**
 * Fixed waveform resolution decoded and cached per file, independent of the
 * rendered width. The display downsamples this to the current width, so
 * resizing or switching view modes never triggers a re-decode.
 */
export const WAVEFORM_CACHE_BUCKETS = 1024;

/**
 * Grace period before a shared audio element is released after its last
 * player unloads. A view-mode switch unloads the old player and creates the
 * new one within a frame or two, so this keeps the same audio element (and
 * its playback) alive across the switch instead of stopping and restarting.
 */
export const SHARED_AUDIO_GRACE_MS = 500;

/** Selectable playback-rate presets shown in the player and settings. */
export const PLAYER_PLAYBACK_RATE_PRESETS = [
	0.5, 0.75, 1, 1.25, 1.5, 1.75, 2, 2.5, 3,
];

/** Number of waveform bars drawn per 100 pixels of player width. */
export const PLAYER_WAVEFORM_BARS_PER_100PX = 50;

/**
 * Fallback color for the played portion of the waveform, used only when
 * the theme CSS variable `--aar-waveform-played` is unavailable.
 */
export const PLAYER_WAVEFORM_FALLBACK_PLAYED = '#7c6fda';

/**
 * Fallback color for the unplayed portion of the waveform, used only when
 * the theme CSS variable `--aar-waveform-unplayed` is unavailable.
 */
export const PLAYER_WAVEFORM_FALLBACK_UNPLAYED = '#b3b3b3';

/** Loop state applied to a newly created shared audio element. */
export const PLAYER_LOOP = false;

/** Seconds the seek area moves per arrow-key press. */
export const PLAYER_SEEK_KEYBOARD_STEP_SECONDS = 5;

/**
 * Animation frames to retry drawing the waveform while the seek area still
 * reports a zero width (layout has not settled yet).
 */
export const PLAYER_WAVEFORM_REDRAW_RETRIES = 10;

/**
 * Fallback seek-area width in pixels used to size the waveform before the
 * real layout width is known.
 */
export const PLAYER_WAVEFORM_FALLBACK_WIDTH_PX = 600;

/** Maximum number of distinct waveforms retained in the bounded peak cache. */
export const WAVEFORM_CACHE_MAX_ENTRIES = 64;

/**
 * Number of high-resolution buckets computed per progressive chunk before
 * yielding control back to the event loop, so peak extraction for a large
 * file never blocks the main thread in a single long synchronous pass.
 */
export const WAVEFORM_PROGRESSIVE_CHUNK_BUCKETS = 16;

/**
 * Sample rate (Hz) the waveform decoder resamples to. The waveform only needs
 * an amplitude envelope, so decoding through a low-rate OfflineAudioContext
 * keeps a long recording's decoded PCM small instead of allocating the full
 * native-rate buffer (which can reach hundreds of MB for an hour of stereo).
 * 8 kHz is the safe minimum and ample for peak extraction.
 */
export const WAVEFORM_DECODE_SAMPLE_RATE = 8000;

/**
 * Upper bound on the encoded file size the waveform will decode. Decoding holds
 * the whole encoded file in memory, and decodeAudioData can transiently
 * allocate several times that before the low-rate resample, so a pathological
 * multi-gigabyte file would risk an out-of-memory spike for a cosmetic
 * waveform. Realistic recordings (including hour-long uncompressed WAV) stay
 * well under this ceiling; only pathological files fall back to the plain
 * (still seekable) bar. This is a safety valve, not the old per-size skip:
 * everything below it is still drawn progressively.
 */
export const WAVEFORM_MAX_DECODE_BYTES = 1024 * 1024 * 1024;

/**
 * Distance (px) from the viewport at which a player decodes its waveform.
 * The waveform is decoded lazily through an IntersectionObserver so a long
 * note with many recordings does not decode every embed up front; this margin
 * starts the decode just before the player scrolls into view.
 */
export const PLAYER_WAVEFORM_PREFETCH_MARGIN_PX = 200;

// Transcription

/**
 * Transcription engine ids. The single source for the string values used as
 * the provider `id`, the settings discriminator, and the keys of the engine
 * label and capability maps, so the literals are never hand-typed across the
 * codebase. {@link TranscriptionProviderId} is derived from these values.
 */
export const TRANSCRIPTION_PROVIDER_IDS = {
	WHISPER_API: 'whisper-api',
	LOCAL_WHISPER: 'local-whisper',
	DEEPGRAM: 'deepgram',
	GEMINI: 'gemini',
	VOXTRAL: 'voxtral',
	ASSEMBLYAI: 'assemblyai',
} as const;

/**
 * Sample rate, in Hz, that audio is resampled to before transcription.
 * 16 kHz mono is the input Whisper-family models are trained on and
 * keeps uploads small.
 */
export const TRANSCRIBE_SAMPLE_RATE = 16000;

/** Bytes per second of 16 kHz mono 16-bit PCM (the chunk upload rate). */
export const TRANSCRIBE_BYTES_PER_SEC = TRANSCRIBE_SAMPLE_RATE * 2;

/**
 * Conservative lower bound on real-world audio bitrate, in bytes per second
 * (~8 kbps), used only as a cheap proof that a small file is short enough to
 * send to a duration-capped provider whole without decoding it to measure its
 * true length. Set well below any practical speech codec so a file that passes
 * the proof (bytes <= cap * this) genuinely cannot exceed the duration cap;
 * larger files fall through to the decode path, which measures exactly.
 */
export const MIN_AUDIO_BYTES_PER_SEC = 1000;

/**
 * Default upload size limit per request, in megabytes, for the Whisper
 * API. OpenAI's limit is 25 MB; chunks are sized to stay under it.
 */
export const DEFAULT_TRANSCRIBE_CHUNK_MB = 24;

/**
 * Default endpoint of the OpenAI account. One account is one endpoint whatever
 * the engines behind it are asked to do, so the Whisper API and the OpenAI chat
 * models are reached through this one value rather than through a copy each.
 */
export const DEFAULT_OPENAI_BASE_URL = 'https://api.openai.com/v1';

/** Default Whisper API model id. */
export const DEFAULT_WHISPER_API_MODEL = 'whisper-1';

/**
 * Generation of the shipped model catalogues. Raised whenever a seed list
 * gains ids worth offering, which tops up the saved lists once: a list stays
 * the user's to edit, so an id deleted after that stays deleted.
 */
export const MODEL_SEED_GENERATION = 7;

/**
 * Seed model ids for the OpenAI-compatible Whisper API. They populate the
 * model picker on first run and can be extended with custom ids in settings.
 * All return `verbose_json` with segment timestamps, which the provider
 * relies on: `whisper-1` is OpenAI's; the `*-v3*` ids are served by Groq and
 * other compatible hosts. Groq shut `distil-whisper-large-v3-en` down on
 * August 23, 2025, so it is no longer seeded.
 *
 * OpenAI's other transcription models are omitted because none is documented
 * to return segment timestamps: the speech-to-text guide still names
 * `whisper-1` as the model to use for them, the `gpt-4o-transcribe` family
 * returns no `verbose_json`, and neither does `gpt-transcribe` (July 2026) by
 * the API reference, while `gpt-live-transcribe` is realtime only. OpenAI
 * shuts `whisper-1` down (see `RETIREMENTS` in providers/modelRetirements),
 * and after that this engine serves the other hosts.
 */
export const WHISPER_API_MODEL_SUGGESTIONS = [
	'whisper-1',
	'whisper-large-v3',
	'whisper-large-v3-turbo',
];

/** Where to find the model list for the configured Whisper API host. */
export const WHISPER_API_MODELS_DOC_URL =
	'https://developers.openai.com/api/docs/guides/speech-to-text';

/**
 * Hard per-request upload ceiling for the OpenAI Whisper API, in bytes
 * (25 MB). Files at or under this are uploaded in their original
 * container; larger recordings are decoded and split into WAV chunks that
 * stay under the limit.
 */
export const WHISPER_API_MAX_REQUEST_BYTES = 25 * 1024 * 1024;

/** Default Deepgram pre-recorded API base URL. */
export const DEFAULT_DEEPGRAM_BASE_URL = 'https://api.deepgram.com/v1';

/** Default Deepgram model id. */
export const DEFAULT_DEEPGRAM_MODEL = 'nova-3';

/**
 * Seed Deepgram speech-to-text model ids for the pre-recorded API. They
 * populate the model picker on first run and can be extended with custom ids
 * in settings. Grouped by family: Nova-3 with its medical and pharma
 * (September 2026, English only) variants, Nova-2 and its named variants,
 * Nova, Enhanced (`enhanced`, `enhanced-meeting`, `enhanced-phonecall`,
 * `enhanced-finance`), Base, and the hosted Whisper sizes. The real-time
 * Flux family (`flux-general-en`, `flux-general-multi`) is omitted - as of
 * December 2026 (v1.5) it is still served only on the streaming `/v2/listen`
 * endpoint, not by the pre-recorded API this plugin uses. See
 * {@link DEEPGRAM_MODELS_DOC_URL} for the authoritative, current list.
 */
export const DEEPGRAM_MODEL_SUGGESTIONS = [
	'nova-3',
	'nova-3-general',
	'nova-3-medical',
	'nova-3-pharma',
	'nova-2',
	'nova-2-general',
	'nova-2-meeting',
	'nova-2-phonecall',
	'nova-2-voicemail',
	'nova-2-finance',
	'nova-2-conversationalai',
	'nova-2-video',
	'nova-2-medical',
	'nova-2-drivethru',
	'nova-2-automotive',
	'nova-2-atc',
	'nova',
	'nova-general',
	'nova-phonecall',
	'enhanced',
	'enhanced-general',
	'enhanced-meeting',
	'enhanced-phonecall',
	'enhanced-finance',
	'base',
	'base-general',
	'base-meeting',
	'base-phonecall',
	'base-voicemail',
	'base-finance',
	'base-conversationalai',
	'base-video',
	'whisper',
	'whisper-tiny',
	'whisper-base',
	'whisper-small',
	'whisper-medium',
	'whisper-large',
];

/** Authoritative, current list of Deepgram speech-to-text models. */
export const DEEPGRAM_MODELS_DOC_URL =
	'https://developers.deepgram.com/docs/model';

/**
 * Hard per-request upload ceiling for Deepgram pre-recorded audio, in
 * bytes (2 GB). Deepgram diarizes a whole request with consistent speaker
 * numbering, so files under this are sent in one piece instead of chunked.
 */
export const DEEPGRAM_MAX_REQUEST_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * Diarizer a diarized Deepgram request asks for, through `diarize_model`.
 *
 * The boolean `diarize=true` is deprecated and always routes to the v1
 * diarizer, while batch requests have a v2 one. The official client (Deepgram
 * SDK 5.20.0, `ListenV1RequestUrl`) declares `diarize_model` as
 * `'latest' | 'v1' | 'v2'` and says `latest` is currently v2 for batch, and the
 * endpoint rejects a request that sets both parameters. `latest` follows
 * Deepgram's own recommendation for new integrations, so a newer GA diarizer
 * reaches users without a plugin release. The response shape is unchanged: a
 * speaker index on every word and utterance.
 * See https://developers.deepgram.com/docs/diarization
 */
export const DEEPGRAM_DIARIZE_MODEL = 'latest';

/**
 * Default AssemblyAI API base URL, the US region. The EU region is served from
 * `https://api.eu.assemblyai.com`. The version segment is part of each path
 * rather than of this value, because that is how AssemblyAI's own generated
 * client (`assemblyai` 4.43.4) addresses `/v2/upload` and `/v2/transcript`.
 */
export const DEFAULT_ASSEMBLYAI_BASE_URL = 'https://api.assemblyai.com';

/** Default AssemblyAI pre-recorded speech model id. */
export const DEFAULT_ASSEMBLYAI_MODEL = 'assemblyai-stt-3-7';

/**
 * Seed AssemblyAI model ids for the model picker on first run; the list is
 * user-editable. As of November 2026 these are the two pre-recorded models
 * the `speech_models` field is documented with: the flagship, and the
 * multilingual model it falls back to for a language it does not cover.
 * `universal-3-5-pro` and `universal-3-pro` are deprecated and route to the
 * flagship once retired, so neither is seeded. See
 * {@link ASSEMBLYAI_MODELS_DOC_URL} for the authoritative, current list.
 */
export const ASSEMBLYAI_MODEL_SUGGESTIONS = [
	'assemblyai-stt-3-7',
	'universal-2',
];

/** Where the current AssemblyAI pre-recorded models are listed. */
export const ASSEMBLYAI_MODELS_DOC_URL =
	'https://www.assemblyai.com/docs/pre-recorded-audio/select-the-speech-model';

/**
 * Hard per-request upload ceiling for AssemblyAI, in bytes: 2.2 GB, the size
 * its FAQ documents for a local file sent to `/v2/upload`.
 * See https://www.assemblyai.com/docs/faq/what-are-the-limits-on-file-size-and-duration
 */
export const ASSEMBLYAI_MAX_REQUEST_BYTES = 2.2 * 1024 * 1024 * 1024;

/**
 * Longest recording AssemblyAI transcribes in one job, in seconds: ten hours,
 * from the same FAQ. A recording sent in its own container is left to the
 * endpoint to hold to it, for the reason given on `VOXTRAL_CAPABILITIES`.
 */
export const ASSEMBLYAI_MAX_REQUEST_SECONDS = 10 * 60 * 60;

/**
 * How long to wait between two reads of an AssemblyAI job's status, in
 * milliseconds. The interval AssemblyAI's own client polls at.
 */
export const ASSEMBLYAI_POLL_INTERVAL_MS = 3000;

/**
 * Default Mistral API base URL. One account serves both jobs: the Voxtral
 * speech models behind `/audio/transcriptions` and the Mistral chat models
 * behind `/chat/completions`, which is why the version segment is part of the
 * value rather than of each path.
 */
export const DEFAULT_MISTRAL_BASE_URL = 'https://api.mistral.ai/v1';

/** Default Mistral Voxtral transcription model id. */
export const DEFAULT_VOXTRAL_MODEL = 'voxtral-mini-latest';

/**
 * Seed Voxtral model ids for the model picker on first run; the list is
 * user-editable. Only the batch transcription catalogue is seeded: the
 * realtime model takes a streaming connection and refuses `diarize`, so it
 * belongs to live transcription rather than to this engine.
 *
 * `voxtral-mini-transcribe-latest` is Mistral's alias of Voxtral Mini
 * Transcribe 3, served by the same endpoint with the same segments. It is
 * offered but not the default while Mistral's model card marks it Public
 * Preview, as of December 23, 2026. Transcribe 3.1 (December 21, 2026) is a
 * preview too and no alias names it yet, so its two batch models are seeded by
 * version. Small Transcribe 3 is left out: 3.1 costs the same and is newer.
 * `voxtral-mini-latest` names
 * Transcribe 2, which retires on April 30, 2027 (see `RETIREMENTS` in
 * providers/modelRetirements), so the default has to move to a GA successor
 * before that date. See {@link VOXTRAL_MODELS_DOC_URL} for the current list.
 */
export const VOXTRAL_MODEL_SUGGESTIONS = [
	'voxtral-mini-latest',
	'voxtral-mini-transcribe-latest',
	'voxtral-mini-transcribe-3-1',
	'voxtral-small-transcribe-3-1',
];

/** Authoritative, current list of Mistral audio models. */
export const VOXTRAL_MODELS_DOC_URL =
	'https://docs.mistral.ai/studio/audio/speech-to-text';

/**
 * Hard per-request upload ceiling for Voxtral, in bytes (1 GB, the size the
 * Mistral audio guide documents per audio file). Voxtral Transcribe 2 takes
 * about three hours in one request with consistent speaker numbering, so a
 * recording under this is sent in one piece instead of chunked.
 *
 * Mistral's general "Known limitations" page still says 500 MB and 60 minutes.
 * That page describes the endpoint before Voxtral Transcribe 2, which is the
 * default model of this engine and whose own page states three hours per request, so
 * the smaller pair is read as the stale one rather than as a second limit.
 * Worth re-checking against a live key: being wrong here costs a full upload
 * before the endpoint refuses it.
 */
export const VOXTRAL_MAX_REQUEST_BYTES = 1024 * 1024 * 1024;

/**
 * Hard per-request duration ceiling for Voxtral Transcribe 2, in seconds: three hours, the
 * length the Voxtral Transcribe 2 announcement documents for one request.
 *
 * Held two ways, by `VOXTRAL_CAPABILITIES`. A container the endpoint reads is
 * sent whole and the endpoint enforces this itself, because proving it through
 * a byte proxy ({@link MIN_AUDIO_BYTES_PER_SEC}) would clear only files under
 * about 10.8 MB and send every longer recording down the decode path, which is
 * the whole-file upload this engine is chosen for. A recording that is decoded
 * anyway has its exact length, and is split at this ceiling before anything is
 * uploaded rather than after several hundred megabytes the endpoint declines.
 */
export const VOXTRAL_MAX_REQUEST_SECONDS = 3 * 60 * 60;

/**
 * Per-request duration ceiling for Voxtral Transcribe 3 and 3.1, in seconds: one
 * hour, the length the announcement of 3 gives for the Mini model
 * (https://mistral.ai/news/voxtral-transcribe-3-tech-deep-dive/).
 *
 * Audio and `context_bias` share one context window of 65,536 tokens, and a
 * request over it is refused whole
 * (https://docs.mistral.ai/studio/audio/specs-and-limits/limits). At the 12.5
 * tokens per second of audio Mistral gives, that is about 87 minutes, so the
 * three hours of {@link VOXTRAL_MAX_REQUEST_SECONDS} cannot be asked of it.
 *
 * For 3.1 the hour is the plugin's own caution. The same page, read on
 * December 24, 2026, also lets an offline recording run past an hour, up to the
 * file size limit, and the release note of 3.1 lists long audio
 * (https://docs.mistral.ai/resources/release-notes/2026-12-21-voxtral-3-1-audio-family).
 * That disagrees with the window above 87 minutes, and no live request has
 * settled it. If a two-hour file on a 3.1 model succeeds, 3.1 needs a ceiling
 * of its own.
 */
export const VOXTRAL_3_MAX_REQUEST_SECONDS = 60 * 60;

/**
 * Floor for the Voxtral transcription request timeout, in milliseconds.
 *
 * The same reason Gemini has one ({@link GEMINI_GENERATE_MIN_TIMEOUT_MS}) and a
 * stronger one: the size-scaled budget funds the transfer, so whatever is left
 * for the engine to think is the floor underneath it, and this is the engine
 * that sends a whole recording of up to {@link VOXTRAL_MAX_REQUEST_SECONDS} in
 * a single request. On the bare {@link TRANSCRIBE_REQUEST_TIMEOUT_MS} floor a
 * three-hour mp3 - uploaded untouched, so its byte count says nothing about its
 * length - was given three and a half minutes in total and a healthy request
 * was aborted while the endpoint was still transcribing. The user's request
 * timeout still caps this, so the floor only stops the deadline falling below
 * it.
 */
export const VOXTRAL_TRANSCRIBE_MIN_TIMEOUT_MS = 20 * 60_000;

/**
 * File extensions the Voxtral transcription endpoint reads directly. Any other
 * container, notably the `webm` this plugin records by default, is decoded to
 * 16 kHz mono WAV before upload.
 *
 * Extensions rather than MIME types, because that is the unit Mistral publishes
 * the list in and a MIME set cannot express it. This plugin's format registry
 * maps both `m4a` and `mp4` onto one `audio/mp4`, and `mp4` is absent from
 * Mistral's list while being the container iOS falls back to recording in, so a
 * MIME gate sent every mobile recording untouched as a container the endpoint
 * never claimed to read. Mistral's own client derives a part's container from
 * its filename, so the name is what the endpoint is told either way.
 *
 * Taken from the Voxtral Transcribe 2 announcement, which is the model this
 * engine runs and which lists exactly these five alongside the 1 GB ceiling
 * above. Mistral's older "Known limitations" page lists a different five,
 * dropping m4a and adding webm. Worth settling with one request against a live
 * key, because webm is what this plugin records by default: if the endpoint does
 * read it, every default recording stops paying a full decode and the WAV
 * expansion that goes with it.
 */
export const VOXTRAL_AUDIO_EXTENSIONS: ReadonlySet<string> = new Set([
	FORMAT_MP3,
	FORMAT_WAV,
	FORMAT_M4A,
	FORMAT_FLAC,
	FORMAT_OGG,
]);

/**
 * Default Gemini API base URL. The provider appends `/v1beta/...` for model
 * and file operations and `/upload/v1beta/files` for the File API upload, so
 * this value carries no version segment.
 */
export const DEFAULT_GEMINI_BASE_URL =
	'https://generativelanguage.googleapis.com';

/**
 * Default Gemini transcription model id. Moved from `gemini-4-hydrogen` to
 * `gemini-helium` (GA December 18, 2026), which Google names as its successor
 * at the same $1.50 / $7.50: the everyday model of the current generation,
 * accepts audio, and takes the `low` thinking level every Gemini request sends.
 */
export const DEFAULT_GEMINI_MODEL = 'gemini-helium';

/**
 * Seed Gemini model ids for the model picker on first run; the list is
 * user-editable. Every seed is GA and accepts audio. `gemini-helium` leads as
 * the everyday pick, `gemini-3.5-flash-lite` follows as the cheap one, and
 * `gemini-4-neon` (November 18, 2026) and `gemini-4-carbon` (November 10, 2026,
 * the strongest reasoning model) close the list for those who want more.
 *
 * Left out as of December 2026, each for a reason a request would meet:
 * `gemini-4-hydrogen`, `gemini-3.8-flash` and `gemini-3.6-flash` (Google
 * directs all three to Helium, and the Flash pair costs the same from January
 * 1, 2027), `gemini-4-argon` (closed to new projects and routed to Carbon since
 * December 15, 2026), `gemini-3.5-flash` and `gemini-3.7-flash` (deprecated,
 * redirected to a newer Flash), `gemini-2.0-flash` (shut down June 1, 2026),
 * the 2.5 generation (closed to new projects since September 18, 2026, so a
 * fresh key is refused, with 2.5 Pro and 2.5 Flash redirected to 3.8 Flash and
 * 3.5 Flash-Lite since December 1, 2026), `gemini-3.1-pro-preview` (preview),
 * the Live and TTS models (live dialog and speech synthesis, not file
 * transcription), and `gemini-transcribe-1` with its predecessor
 * `gemini-3.5-transcribe`, the dedicated speech-to-text models, which this
 * engine's prompt-driven request was not written for. Ids a user saved stay
 * theirs. See {@link GEMINI_MODELS_DOC_URL} for the authoritative, current list.
 */
export const GEMINI_MODEL_SUGGESTIONS = [
	'gemini-helium',
	'gemini-3.5-flash-lite',
	'gemini-4-neon',
	'gemini-4-carbon',
];

/** Authoritative, current list of Gemini models. */
export const GEMINI_MODELS_DOC_URL =
	'https://ai.google.dev/gemini-api/docs/models';

/**
 * Hard per-request ceiling for Gemini, in bytes (2 GB - the File API limit).
 * Gemini transcribes a whole file in one request with consistent speaker
 * labels, so files under this are sent in one piece instead of chunked.
 */
export const GEMINI_MAX_REQUEST_BYTES = 2 * 1024 * 1024 * 1024;

/**
 * Largest audio, in bytes, sent inline in the `generateContent` body instead
 * of through the File API. Google caps an inline request at 20 MB in total,
 * and base64 grows the bytes by a third, so 14 MB of audio encodes to about
 * 18.7 MB and leaves room for the instruction and the response schema.
 * See https://ai.google.dev/gemini-api/docs/audio
 */
export const GEMINI_INLINE_MAX_BYTES = 14 * 1024 * 1024;

/**
 * Container MIME types Gemini reads as they stand, from the list in Google's
 * audio guide (https://ai.google.dev/gemini-api/docs/audio). `audio/mp4` is
 * the type this plugin gives both `m4a` and `mp4`: a 59-minute `mp4` and a
 * 24-minute `m4a` lesson were uploaded and transcribed as they were on
 * November 26, 2026, where decoding them to WAV first had turned 43 MB into
 * 114 MB of upload. `audio/webm` is the container this plugin records in by
 * default, and the WebM a live recorder writes states no length and has no
 * seek index. Gemini cut an 8:34 stretch out of such a 24-minute file on
 * November 27, 2026, placing a known phrase within a second of where it is
 * spoken, so it is sent as it stands too. Any other container is decoded to
 * 16 kHz mono WAV before upload.
 */
export const GEMINI_AUDIO_MIME_TYPES: ReadonlySet<string> = new Set([
	WAV_MIME,
	`${MIME_TYPE_AUDIO_PREFIX}mpeg`,
	`${MIME_TYPE_AUDIO_PREFIX}aac`,
	`${MIME_TYPE_AUDIO_PREFIX}ogg`,
	`${MIME_TYPE_AUDIO_PREFIX}flac`,
	`${MIME_TYPE_AUDIO_PREFIX}aiff`,
	`${MIME_TYPE_AUDIO_PREFIX}mp4`,
	`${MIME_TYPE_AUDIO_PREFIX}webm`,
]);

/** Header carrying the Gemini API key on every request. */
export const GEMINI_API_KEY_HEADER = 'x-goog-api-key';

/** Interval between Gemini File API status polls, in milliseconds. */
export const GEMINI_FILE_POLL_INTERVAL_MS = 1500;

/**
 * Floor for the time to wait for an uploaded Gemini file to leave the
 * PROCESSING state, in milliseconds. Small files are usually ready within
 * this; larger uploads scale up from here (see {@link GEMINI_FILE_MAX_WAIT_MS}).
 */
export const GEMINI_FILE_MIN_WAIT_MS = 2 * 60_000;

/**
 * Ceiling for the processing wait, in milliseconds. A near-2 GB upload can
 * take several minutes to become ACTIVE, so the wait scales with size up to
 * this cap rather than aborting a healthy large file at the floor.
 */
export const GEMINI_FILE_MAX_WAIT_MS = 20 * 60_000;

/**
 * Bytes of upload per millisecond added to {@link GEMINI_FILE_MIN_WAIT_MS} when
 * scaling the processing wait with file size. Deliberately conservative so a
 * large file is not aborted prematurely; the wait is still capped at
 * {@link GEMINI_FILE_MAX_WAIT_MS}.
 */
export const GEMINI_FILE_WAIT_BYTES_PER_MS = 2048;

/**
 * Thinking budget that turns Gemini's chain-of-thought off. Transcription and
 * transcript post-processing are deterministic and gain nothing from thinking,
 * while thinking tokens otherwise consume the output-token budget and can
 * truncate or empty the result. Flash-family models accept 0; Gemini 2.5 Pro
 * cannot disable thinking, see {@link GEMINI_PRO_MIN_THINKING_BUDGET}.
 */
export const GEMINI_THINKING_BUDGET_OFF = 0;

/**
 * Minimum thinking budget for Gemini 2.5 Pro, which cannot disable thinking and
 * rejects a budget of 0. Applied so a Pro selection still caps thinking at the
 * floor instead of letting the dynamic budget consume the output budget.
 */
export const GEMINI_PRO_MIN_THINKING_BUDGET = 128;

/**
 * Reasoning level sent to Gemini 3 and later, which replaced the token
 * budget with a named level (`minimal`, `low`, `medium`, `high`).
 *
 * `low` rather than `minimal`, although transcription and post-processing need
 * no reasoning at all: `minimal` is not offered by every model of the
 * generation, and a level a model does not take is a 400 before anything is
 * transcribed, on the model the plugin ships as its default. `low` is accepted
 * across the generation and is the practical floor for a deterministic task.
 * See {@link GEMINI_MODELS_DOC_URL} for what each model accepts.
 */
export const GEMINI_LOW_THINKING_LEVEL = 'low';

/**
 * Floor for the Gemini transcription `generateContent` timeout, in
 * milliseconds. Inference time scales with audio duration, which the upload
 * byte size underestimates for compressed accepted containers (mp3, aac, ogg,
 * flac); this floor keeps a long compressed recording from timing out while
 * Gemini is still transcribing. The size-scaled upload budget still applies
 * above it (capped at {@link TRANSCRIBE_MAX_REQUEST_TIMEOUT_MS}).
 */
export const GEMINI_GENERATE_MIN_TIMEOUT_MS = 10 * 60_000;

/**
 * Longest recording, in seconds, that Gemini transcribes in a single
 * `generateContent` request. Beyond this the recording is asked for in parts
 * that are stitched back onto the timeline: one request for a long meeting
 * would otherwise outlast the request timeout and risk MAX_TOKENS truncation,
 * since both inference time and the output transcript grow with audio
 * duration. Ten minutes rather than the fifteen it was while parts were sent
 * one after another: parts now go out {@link GEMINI_PARALLEL_REQUESTS} at a
 * time, so a shorter part costs no wall time, answers in about 40 s on
 * `gemini-4-hydrogen` (measured at 45-55 s for twelve minutes), and loses
 * less when one answer has to be asked for again.
 */
export const GEMINI_MAX_WHOLE_FILE_SECONDS = 10 * 60;

/**
 * How many parts of one recording are asked of Gemini at the same time. An
 * hour-long lesson is six parts, so four leaves it two rounds of requests
 * instead of six in a row. A key whose plan allows fewer requests a minute
 * answers the extra ones with 429 and a `Retry-After`, which the run already
 * waits out part by part.
 */
export const GEMINI_PARALLEL_REQUESTS = 4;

/**
 * Output tokens a transcription request may spend per second of the audio it
 * covers. `gemini-4-hydrogen` wrote 13 answer tokens and 8 thinking tokens
 * per second of a two-speaker lesson, and `gemini-3.8-flash` 17 with no
 * thinking, so 60 leaves room for speech three times as dense. Without a
 * limit a model that starts repeating one word runs to the model's own
 * ceiling: one such answer was billed 65 520 tokens for an unusable JSON.
 */
export const GEMINI_OUTPUT_TOKENS_PER_SECOND = 60;

/**
 * Floor of the per-request output limit, so a part of a few seconds still has
 * room for the thinking the model does before its first line.
 */
export const GEMINI_MIN_OUTPUT_TOKENS = 4096;

/**
 * Seconds of the previous part that a later part of a recording is sent
 * with, whether or not the run labels speakers. The model numbers speakers
 * per request, so the same stretch heard by two neighbouring requests is what
 * lets the run tell that one request's "Speaker 2" is the other's "Olga". The
 * lead-in is read for that, for how far the earlier part's timecodes drifted,
 * and for the sentence the cut fell in, and its other lines are dropped.
 */
export const PART_LEAD_IN_SECONDS = 30;

/**
 * Smallest half an adaptive subdivision may produce when a part overruns a
 * provider's output token limit. Output token count is not predictable from
 * audio duration (a dense, diarized stretch yields far more text than a sparse
 * one), so a part that truncates is retried as halves; this floor stops the
 * recursion once the pieces are short enough that a further split would cost
 * more requests than it saves, after which the part is reported as failed and
 * the surrounding parts are still kept.
 */
export const MIN_SUBDIVIDE_SECONDS = 60;

// Advanced two-pass transcription (LLM-driven context biasing)

/**
 * Default second-pass length safeguard for advanced two-pass transcription:
 * the second (context-biased) pass is kept only when its plain text is at
 * least this fraction of the first pass's length. A biased decode that came
 * back much shorter almost certainly dropped content (the over-correction
 * failure mode), so the run falls back to the baseline transcript.
 */
export const DEFAULT_ADVANCED_SECOND_PASS_MIN_RATIO = 0.8;

/** Smallest configurable second-pass length safeguard ratio. */
export const MIN_ADVANCED_SECOND_PASS_MIN_RATIO = 0.5;

/** Largest configurable second-pass length safeguard ratio. */
export const MAX_ADVANCED_SECOND_PASS_MIN_RATIO = 1;

/** Step of the second-pass length safeguard ratio input. */
export const ADVANCED_SECOND_PASS_RATIO_STEP = 0.05;

/**
 * LLM post-processing provider ids. The single source for the string values
 * used as the provider `id`, the settings discriminator, and the keys of the
 * provider label map, so the literals are never hand-typed across the codebase.
 * {@link LlmProviderId} is derived from these values. Mirrors
 * {@link TRANSCRIPTION_PROVIDER_IDS}.
 */
export const LLM_PROVIDER_IDS = {
	OPENAI_COMPATIBLE: 'openai-compatible',
	ANTHROPIC: 'anthropic',
	GEMINI: 'gemini',
	MISTRAL: 'mistral',
	DEEPSEEK: 'deepseek',
} as const;

/**
 * Default OpenAI-compatible chat model for LLM post-processing. As of December
 * 2026 OpenAI's model selection guide starts a general API workflow on
 * `gpt-6.2-sol`, but names `gpt-6.1-terra` for concise summaries and focused
 * fixes, which is what this job is, at $1 / $5, half of Sol. Sol and Astra stay
 * in the seed list for harder prompts.
 */
export const DEFAULT_LLM_OPENAI_MODEL = 'gpt-6.1-terra';

/** Default endpoint of the Anthropic account. */
export const DEFAULT_ANTHROPIC_BASE_URL = 'https://api.anthropic.com/v1';

/** Anthropic API version header value. */
export const ANTHROPIC_API_VERSION = '2023-06-01';

/**
 * Reasoning effort sent to Claude with every request.
 *
 * The same reason Gemini gets {@link GEMINI_LOW_THINKING_LEVEL}: cleanup,
 * summaries, chapter titles and the context agents are deterministic tasks that
 * gain nothing from reasoning, while Claude Opus 5.6 and Fable cannot turn
 * thinking off at all and spend it out of the same `max_tokens` the answer
 * needs. `low` is the floor every model with the control accepts; a model
 * without it refuses the field, and the provider then drops it.
 */
export const ANTHROPIC_LOW_EFFORT = 'low';

/**
 * Default Anthropic model for transcript post-processing. Moved from
 * `claude-opus-5-5` to `claude-opus-5-6` (December 2026), the provider's
 * recommended model for most workloads at the same $4 / $20. It cannot turn
 * thinking off, which is why every request asks for {@link ANTHROPIC_LOW_EFFORT};
 * `claude-fable-5-2` above it is priced for the most demanding work rather than
 * everyday cleanup.
 */
export const DEFAULT_LLM_ANTHROPIC_MODEL = 'claude-opus-5-6';

/**
 * Default Mistral chat model for transcript post-processing. Moved from
 * `mistral-medium-latest`, whose Medium 3.5 is deprecated and retires April 30,
 * 2027, to the alias of Mistral Large 4 (GA November 5, 2026), the replacement
 * Mistral names for it. At $0.70 / $2.10 it is also less than half the price.
 */
export const DEFAULT_LLM_MISTRAL_MODEL = 'mistral-large-latest';

/**
 * Default endpoint of the DeepSeek account. The vendor serves the OpenAI Chat
 * Completions wire format at the bare host, so `/chat/completions` is appended
 * to it directly, with no `/v1` segment. The plugin has no client for the speech
 * endpoint the vendor also sells, so this account backs a chat catalogue only.
 */
export const DEFAULT_DEEPSEEK_BASE_URL = 'https://api.deepseek.com';

/**
 * Default DeepSeek chat model for transcript post-processing. The Flash tier
 * is the vendor's everyday model and costs a fraction of the Pro tier, which is
 * more than enough for punctuation, cleanup and a summary.
 */
export const DEFAULT_LLM_DEEPSEEK_MODEL = 'deepseek-flash';

/** Minimum configurable transcription chunk size in megabytes. */
export const MIN_TRANSCRIBE_CHUNK_MB = 1;

/**
 * Maximum configurable transcription chunk size in megabytes. Capped at
 * 24 to stay under OpenAI's 25 MB per-request limit.
 */
export const MAX_TRANSCRIBE_CHUNK_MB = 24;

/** Default maximum output tokens for LLM post-processing. */
export const DEFAULT_LLM_MAX_TOKENS = 4096;

/**
 * Default maximum output tokens for DeepSeek. Its models reason before they
 * answer, by default, and the reasoning counts against the same limit: one
 * cleanup on `deepseek-flash` spent 17 552 of 50 000 tokens on it. The value
 * is the one DeepSeek itself applies in thinking mode when no limit is sent
 * (https://api-docs.deepseek.com/api/create-chat-completion, read on
 * November 27, 2026: "the default is 8K in non-thinking mode, 64K in thinking
 * mode"), within its documented range of 1 to 393 216.
 */
export const DEFAULT_LLM_DEEPSEEK_MAX_TOKENS = 64_000;

/** Minimum configurable LLM output token budget. */
export const MIN_LLM_MAX_TOKENS = 512;

/**
 * Highest output token budget the field accepts: a guard against a typo, not a
 * claim about any service.
 *
 * How long an answer may be is the model's own limit, it moves with every model
 * release, and it differs between models of one provider - Claude's synchronous
 * Messages API allows 128k output tokens on a 1M-context model and less on the
 * others, and the catalogue a user edits can name any of them. A number here
 * pretending to be that limit is a number that goes stale and refuses a budget
 * the service would have honoured, which is what a 32000 ceiling did. So this
 * sits above every synchronous limit a provider currently offers and leaves the
 * real answer to the endpoint, which refuses an over-large budget naming its own
 * maximum - the only source that is right by construction.
 */
export const MAX_LLM_MAX_TOKENS = 200000;

/**
 * Granularity of the LLM output token budget: one token.
 *
 * A declared step is the value space of the setting, not a convenience for the
 * stepper arrows: the settings framework offers exactly `min + n * step` and
 * refuses everything between. A token budget is meaningful at every integer,
 * and the numbers a user reaches for come from a model's own documentation
 * (8000, 32000, 128000), so anything coarser would refuse most of them - a
 * 512-token grid excluded the ceiling itself.
 */
export const LLM_MAX_TOKENS_STEP = 1;

/**
 * Seed OpenAI chat model ids for the LLM model picker on first run; the list
 * is user-editable. The four models OpenAI's catalog shows as of December 2026:
 * `gpt-6.1-terra` (October 2026) is the everyday pick, `gpt-6.2-sol` (November
 * 2026) the step above it, `gpt-6.3-astra` (December 2026) the flagship for the
 * hardest prompts, and `gpt-6-luna` the cheapest for high volume. The Cyber
 * models are left out as security-specialised, and the earlier Sol and Astra
 * versions because these supersede them.
 * The GPT-5.6 family no longer leads the catalog, though it is not deprecated
 * and ids a user saved keep working. See {@link OPENAI_MODELS_DOC_URL} for the
 * current list.
 */
export const LLM_OPENAI_MODEL_SUGGESTIONS = [
	'gpt-6.1-terra',
	'gpt-6.2-sol',
	'gpt-6.3-astra',
	'gpt-6-luna',
];

/**
 * Seed Anthropic model ids for the LLM model picker on first run; the list is
 * user-editable. `claude-opus-5-6` and `claude-sonnet-5-6` (December 2026)
 * replace their 5.5 versions at the same price, and Haiku 5.5 is still the
 * current Haiku; `claude-fable-5-2` is the most capable current model but is priced
 * above the Opus tier, so it is listed after the everyday picks. It replaces
 * `claude-fable-5-1`, which costs more ($10 / $50 against $8 / $40) and stays
 * served for lists that saved it. The Mythos models are left out because only
 * verified organisations can call them. See
 * {@link ANTHROPIC_MODELS_DOC_URL} for the current list.
 */
export const LLM_ANTHROPIC_MODEL_SUGGESTIONS = [
	'claude-opus-5-6',
	'claude-sonnet-5-6',
	'claude-haiku-5-5',
	'claude-fable-5-2',
];

/**
 * Seed Mistral chat model ids for the LLM model picker on first run; the list
 * is user-editable. The `-latest` aliases track the current generation of each
 * tier, so a catalog refresh at the vendor reaches the user without a plugin
 * release: Large 4 and Small 4 as of December 2026. `mistral-5-flash` and
 * `mistral-5-nano` (December 17, 2026) have no such alias. They are offered but
 * not the default while Mistral keeps them in Public Preview.
 * `mistral-medium-latest` is left out because Medium 3.5 is deprecated with no
 * Medium after it. See {@link MISTRAL_MODELS_DOC_URL} for the current list.
 */
export const LLM_MISTRAL_MODEL_SUGGESTIONS = [
	'mistral-large-latest',
	'mistral-small-latest',
	'mistral-5-flash',
	'mistral-5-nano',
];

/**
 * Seed DeepSeek chat model ids for the LLM model picker on first run; the list
 * is user-editable. `deepseek-flash` (DeepSeek-V4.1-Flash) is the everyday
 * pick and `deepseek-v4-pro` the dearer one for harder prompts. The retired
 * `deepseek-chat` and `deepseek-reasoner` (July 24, 2026) and
 * `deepseek-v4-flash` (September 10, 2026, now routed to `deepseek-flash`) are
 * left out. See
 * {@link DEEPSEEK_MODELS_DOC_URL} for the current list.
 */
export const LLM_DEEPSEEK_MODEL_SUGGESTIONS = [
	'deepseek-flash',
	'deepseek-v4-pro',
];

/** Where to find the OpenAI model catalog. */
export const OPENAI_MODELS_DOC_URL =
	'https://developers.openai.com/api/docs/models';

/** Where to find the Anthropic (Claude) model catalog. */
export const ANTHROPIC_MODELS_DOC_URL =
	'https://platform.claude.com/docs/en/about-claude/models/overview';

/** Where to find the Mistral chat model catalog. */
export const MISTRAL_MODELS_DOC_URL =
	'https://docs.mistral.ai/getting-started/models/models_overview';

/** Where to find the DeepSeek model catalog and its rates. */
export const DEEPSEEK_MODELS_DOC_URL =
	'https://api-docs.deepseek.com/quick_start/pricing';

/**
 * Default editable system prompt for the cleanup task. The language clause is
 * appended automatically at request time (see {@link cleanupLanguageClause}),
 * so this base text carries no language directive.
 */
export const DEFAULT_LLM_CLEANUP_PROMPT =
	'You are an expert transcription editor. You are given a raw, ' +
	'machine-generated transcript. Correct punctuation, capitalization, ' +
	'and obvious speech-to-text errors; insert sensible paragraph breaks; ' +
	'and remove filler artifacts only when they add no meaning. Do NOT ' +
	'summarize, translate, paraphrase, add, or omit content - preserve ' +
	"the speaker's exact wording and meaning. Preserve any speaker labels " +
	'and timestamps exactly as they appear, keeping each on its original ' +
	'line. Return only the corrected transcript with no preamble.';

/**
 * Share of a model's output ceiling one translation chunk may fill.
 *
 * A translation is about as long as what it translates, so the answer has to
 * fit alongside the question: half the ceiling would leave nothing for a
 * language that spells the same meaning longer, and the whole of it would
 * truncate every chunk. Two fifths leaves room for both.
 */
export const TRANSLATION_CHUNK_TOKEN_SHARE = 0.4;

/**
 * Default editable system prompt for the translation task. The target
 * language is appended at request time, so this base text names none.
 *
 * The numbering rule is what makes the translation line up with the
 * recording: the pass runs over the transcript's segments, one numbered line
 * each, and the answer is mapped back onto them by that number. A model that
 * merges or drops a line breaks the timecodes, which is the one thing a
 * translated subtitle file cannot survive.
 */
export const DEFAULT_LLM_TRANSLATE_PROMPT =
	'You are an expert translator. You are given a machine-generated ' +
	'transcript, one line per spoken segment, in the form ' +
	'number|speaker|text. Translate the text field of every line ' +
	'faithfully, keeping the register and meaning of the original; do NOT ' +
	'summarize, merge, split, reorder, or omit lines. Return exactly one ' +
	'line per input line, in the same order and the same form, with the ' +
	'number and the speaker label copied over unchanged and only the text ' +
	'translated. Add no timestamps and no commentary, and return only the ' +
	'lines with no preamble.';

/**
 * Default editable system prompt for the summary task. The language clause is
 * appended automatically at request time (see {@link summaryLanguageClause}),
 * so this base text carries no language directive.
 */
export const DEFAULT_LLM_SUMMARY_PROMPT =
	'You are an expert analyst. Summarize the following transcript into a ' +
	'concise set of key points and any action items, as Markdown bullet ' +
	'lists under short headings. Be faithful to the content and do not ' +
	'invent details. Return only the summary with no preamble.';

/**
 * Default editable instruction for the custom task. Unlike cleanup and
 * summary, the custom instruction is sent verbatim with no language clause, so
 * the user controls every directive including language.
 */
export const DEFAULT_LLM_CUSTOM_INSTRUCTION =
	'Rewrite the following transcript as clean, well-structured Markdown ' +
	'notes. Preserve the original language and meaning, and return only the ' +
	'result with no preamble.';

/**
 * Fixed id of the built-in chapter guidance profile seeded on first run. It is
 * a stable literal (not a random uuid) so the default selection in
 * DEFAULT_SETTINGS is deterministic and the profile stays identifiable after a
 * settings reload.
 */
export const DEFAULT_CHAPTER_PROMPT_PROFILE_ID = 'default';

/**
 * Fixed ids of the built-in post-processing prompt profiles seeded on first
 * run, one per task. Stable literals for the same reason the chapter one is:
 * the selection in DEFAULT_SETTINGS names them, and an upgrade that moves a
 * user's edited prompt into its profile has to find the profile again.
 */
export const DEFAULT_LLM_CLEANUP_PROFILE_ID = 'default-llm-cleanup';
export const DEFAULT_LLM_SUMMARY_PROFILE_ID = 'default-llm-summary';
export const DEFAULT_LLM_CUSTOM_PROFILE_ID = 'default-llm-custom';

/**
 * Id of the cleanup profile for language lessons, shipped beside the default
 * one. A stable literal like the defaults' ids, because the migration that
 * hands it to an install which predates it finds it by this id.
 */
export const LANGUAGE_LESSON_CLEANUP_PROFILE_ID =
	'shipped-llm-cleanup-language-lesson';

/** Name the shipped language lesson cleanup profile carries. */
export const LANGUAGE_LESSON_CLEANUP_PROFILE_NAME = 'Language lesson';

/**
 * Id of the transcription preset for language lessons, shipped with the
 * cleanup profile it names. A stable literal for the same reason.
 */
export const LANGUAGE_LESSON_PRESET_ID = 'shipped-run-preset-language-lesson';

/**
 * What the shipped language lesson preset sets: the one engine that reads a
 * list of languages, speaker labels to tell the tutor from the student, and
 * the cleanup profile written for lessons. It names no language, which is the
 * lesson's own: the options it leaves out are stated as the settings have
 * them when it is first loaded, and the user sets the language on its page.
 */
export const LANGUAGE_LESSON_PRESET_BODY = [
	'engine: gemini',
	'diarize: on',
	'postprocess: on',
	'task: cleanup',
	`cleanup: ${LANGUAGE_LESSON_CLEANUP_PROFILE_NAME}`,
].join('\n');

/**
 * Cleanup instruction for a recorded language lesson, where a student and a
 * tutor switch between the language being learned and one they share. It
 * names no language: which ones a lesson holds is the transcript's to say, and
 * the clause appended for a transcript that switches language names them.
 * Built from a profile written for a Polish lesson with a Ukrainian tutor, with
 * the language pair taken out.
 */
export const LANGUAGE_LESSON_CLEANUP_PROMPT = [
	'You are an expert multilingual transcription editor. The transcript is a recording of a language lesson: a student learning a language talks with a tutor, and both switch between the language being learned and a language they share, between sentences or inside one sentence.',
	'',
	'Languages',
	"- Keep every phrase in the language it was spoken in, written in that language's own script and spelling.",
	"- Never translate, and never respell a phrase of one language in another language's orthography.",
	'- A word of one language quoted inside a sentence in the other stays as it was spoken.',
	'',
	'Corrections',
	'- Correct punctuation, capitalization, and clear speech-recognition errors.',
	'- Do not rebuild a phrase from what a fluent speaker would probably have said, and never add words that were not spoken. When a passage cannot be corrected with confidence, leave it as it is.',
	'',
	"The student's mistakes",
	"- The student's mistakes are the record of the lesson. Keep their grammar, word choice, endings, and word order exactly as spoken, together with hesitations, self-corrections, and unfinished attempts.",
	"- When the tutor corrects the student, keep both the student's version and the tutor's correction.",
	'- Keep dictation, repeated words, and spelled-out letters as they were said.',
	'',
	'Structure',
	'- Keep every timestamp, audio link, and speaker label exactly as it appears, each line in its place and in its order.',
	'- Do not merge, split, reorder, or omit lines, and add no headings, summaries, notes, language tags, or comments.',
	'',
	'Return only the cleaned transcript, with no preamble and no code fence.',
].join('\n');

/**
 * Name every seeded profile carries. A profile the plugin created rather than
 * the user reads as the default one at a glance, and a user who edits it keeps
 * the name unless they rename it.
 */
export const DEFAULT_PROFILE_NAME = 'Default';

/**
 * Default chapter-splitting guidance, seeded as the first (selected) chapter
 * prompt profile and freely editable. It steers HOW the recording is divided;
 * the strict JSON response contract and the timecode rules live in the fixed
 * base prompt (see {@link buildChapterPrompt}) and are never user-editable, so
 * a customized or added profile cannot break response parsing.
 */
export const DEFAULT_CHAPTER_PROMPT =
	'Divide the recording at the major topic shifts so each chapter covers ' +
	'one coherent subject. Avoid splitting a single discussion across ' +
	'chapters, keep chapter lengths reasonably balanced, and title each ' +
	'chapter with the concrete subject discussed rather than a generic label.';

/**
 * Floor timeout, in milliseconds, for a transcription HTTP request.
 * Obsidian's requestUrl exposes no abort signal, so the helper races the
 * request against a deadline to bound a hung endpoint (e.g. a misconfigured
 * local Ollama/whisper server) instead of stalling forever. Whole-file
 * uploads scale above this floor with their payload size; see
 * TRANSCRIBE_UPLOAD_BYTES_PER_MS and TRANSCRIBE_MAX_REQUEST_TIMEOUT_MS.
 */
export const TRANSCRIBE_REQUEST_TIMEOUT_MS = 120_000;

/**
 * Hard ceiling on a single transcription request timeout, in milliseconds
 * (30 minutes). A whole-file upload (e.g. a multi-hundred-MB Deepgram
 * request) scales its timeout with payload size up to this bound, so a
 * large but healthy upload is never aborted prematurely. Used as the
 * fallback ceiling when no per-request cap is supplied; the user-facing cap
 * comes from {@link DEFAULT_TRANSCRIPTION_TIMEOUT_MINUTES} via settings.
 */
export const TRANSCRIBE_MAX_REQUEST_TIMEOUT_MS = 30 * 60_000;

/**
 * Default per-request transcription timeout, in minutes. A single network
 * request (one part of a multi-part job, or a whole-file upload) that runs
 * longer than this is aborted and reported, so a hung endpoint or a stalled
 * upload fails the part instead of stalling the whole run indefinitely. The
 * size-scaled timeout still applies underneath; this value caps it. The
 * default matches the Gemini generate floor so it is generous enough for a
 * healthy long request yet bounds a genuine hang.
 */
export const DEFAULT_TRANSCRIPTION_TIMEOUT_MINUTES = 10;

/** Smallest configurable per-request transcription timeout, in minutes. */
export const MIN_TRANSCRIPTION_TIMEOUT_MINUTES = 1;

/** Largest configurable per-request transcription timeout, in minutes. */
export const MAX_TRANSCRIPTION_TIMEOUT_MINUTES = 60;

/**
 * Assumed sustained upload throughput, in bytes per millisecond (~1 MB/s),
 * used to scale a request timeout with its payload size. Deliberately
 * conservative so a slow connection still gets enough time to finish.
 */
export const TRANSCRIBE_UPLOAD_BYTES_PER_MS = 1024;

/**
 * Timeout, in milliseconds, for an LLM post-processing request (5 minutes).
 * Longer than the transcription floor because a capable model cleaning or
 * summarizing a long transcript can legitimately take minutes; a shorter
 * deadline would discard completed (and billed) work as a false timeout.
 */
export const LLM_REQUEST_TIMEOUT_MS = 5 * 60_000;

/**
 * How many times a request, an audio part or an LLM step, is sent before its
 * failure stands, counting the first attempt. Three covers the temporary refusals that
 * actually happen - a burst over a free-tier rate limit, a provider fault that
 * clears in seconds - without turning a persistent one into a long, paid
 * sequence of requests that fail the same way.
 */
export const TRANSCRIBE_RETRY_MAX_ATTEMPTS = 3;

/**
 * Pause before the second attempt at a request, in milliseconds; each further
 * attempt doubles it. Only used when the provider named no pause of its own, which is the better answer whenever it arrives.
 */
export const TRANSCRIBE_RETRY_BASE_DELAY_MS = 2000;

/**
 * Longest pause the run will sit out before another attempt, in milliseconds.
 * A provider asking for longer is telling the user to come back later rather
 * than to wait, so the failure stands instead of freezing the run on a dialog that says nothing is happening.
 */
export const TRANSCRIBE_RETRY_MAX_DELAY_MS = 60_000;

/**
 * Longest the calls of one job wait between them all, in milliseconds: what a
 * single call can wait at most, so a job of many calls that meets one outage
 * costs the user no more time than a job of one.
 */
export const TRANSCRIBE_RETRY_MAX_TOTAL_WAIT_MS =
	(TRANSCRIBE_RETRY_MAX_ATTEMPTS - 1) * TRANSCRIBE_RETRY_MAX_DELAY_MS;

/**
 * Default time limit for one local whisper.cpp run, in minutes.
 *
 * Separate from {@link DEFAULT_TRANSCRIPTION_TIMEOUT_MINUTES}, which is sized
 * for a network request: a cloud engine answers in seconds to minutes because
 * the inference runs on somebody else's accelerator, while whisper.cpp runs on
 * this machine's CPU and a large model can take longer than the recording
 * itself. Two hours leaves a long meeting room to finish on a slow machine and
 * still ends a process that has genuinely hung.
 */
export const DEFAULT_LOCAL_WHISPER_TIMEOUT_MINUTES = 120;

/** Smallest configurable local whisper.cpp run limit, in minutes. */
export const MIN_LOCAL_WHISPER_TIMEOUT_MINUTES = 1;

/** Largest configurable local whisper.cpp run limit, in minutes (12 hours). */
export const MAX_LOCAL_WHISPER_TIMEOUT_MINUTES = 720;

/**
 * Maximum bytes buffered from the local whisper.cpp child process's stdout
 * and stderr (64 MB). whisper.cpp prints the full transcript to stdout, so
 * Node's 1 MB default would kill the process on a long recording; a
 * generous ceiling lets long offline transcriptions complete.
 */
export const LOCAL_WHISPER_MAX_BUFFER_BYTES = 64 * 1024 * 1024;

/**
 * GGML model names available for whisper.cpp, shown in settings so the user
 * knows which model files to download. Names ending in `.en` are
 * English-only; the rest are multilingual. The plugin points at a model
 * file path, so these are guidance rather than selectable ids.
 */
export const LOCAL_WHISPER_MODEL_NAMES = [
	'tiny',
	'tiny.en',
	'base',
	'base.en',
	'small',
	'small.en',
	'medium',
	'medium.en',
	'large-v3',
	'large-v3-turbo',
];

/**
 * What a run says when the local engine is called with a path missing. It
 * needs both - a binary to run and a model file to run it over - so one
 * sentence covers either half, and the settings and the run refuse on the
 * same words rather than on two descriptions of the same state.
 */
export const LOCAL_WHISPER_SETUP_MESSAGE =
	'Set the local whisper.cpp binary and model paths in settings.';

/** Where to download whisper.cpp GGML model files. */
export const LOCAL_WHISPER_MODELS_DOC_URL =
	'https://huggingface.co/ggerganov/whisper.cpp';

/**
 * Upper bound of the progress fraction reserved for chunk transcription.
 * The remaining 0.95..1 band covers LLM post-processing and finalization,
 * so the bar never jumps backwards when post-processing starts.
 */
export const TRANSCRIBE_CHUNK_PROGRESS_CEILING = 0.95;

// Audio cleanup (on-demand DSP)

/** Default high-pass filter cutoff in Hz (removes low rumble). */
export const DEFAULT_CLEANUP_HIGHPASS_HZ = 80;

/** Minimum configurable high-pass cutoff in Hz. */
export const MIN_CLEANUP_HIGHPASS_HZ = 20;

/** Maximum configurable high-pass cutoff in Hz. */
export const MAX_CLEANUP_HIGHPASS_HZ = 300;

/** Default noise-gate threshold in dBFS. */
export const DEFAULT_CLEANUP_GATE_THRESHOLD_DB = -50;

/** Minimum configurable noise-gate threshold in dBFS. */
export const MIN_CLEANUP_GATE_THRESHOLD_DB = -80;

/** Maximum configurable noise-gate threshold in dBFS. */
export const MAX_CLEANUP_GATE_THRESHOLD_DB = -20;

/** Default makeup gain in dB applied after leveling compression. */
export const DEFAULT_CLEANUP_LEVELING_MAKEUP_DB = 6;

/** Minimum configurable leveling makeup gain in dB. */
export const MIN_CLEANUP_LEVELING_MAKEUP_DB = 0;

/** Maximum configurable leveling makeup gain in dB. */
export const MAX_CLEANUP_LEVELING_MAKEUP_DB = 24;

/**
 * Slider step (Hz) for the high-pass cutoff, shared by the cleanup
 * dialog and the settings tab so the two surfaces cannot drift apart.
 */
export const CLEANUP_HIGHPASS_STEP_HZ = 5;

/** Slider step (dBFS) for the noise-gate threshold in the cleanup UI. */
export const CLEANUP_GATE_STEP_DB = 1;

/** Slider step (dB) for the leveling makeup gain in the cleanup UI. */
export const CLEANUP_LEVELING_STEP_DB = 1;

/**
 * Upper bound, in bytes, on the encoded size of a file the on-demand
 * audio cleanup will read and decode. Checked before decoding so a
 * pathologically large file is rejected up front instead of allocating
 * the whole decoded buffer (and a larger Float32 working copy) in the
 * renderer. Bound to the player's decode ceiling so the two stay in
 * lockstep.
 */
export const MAX_AUDIO_CLEANUP_BYTES = WAVEFORM_MAX_DECODE_BYTES;

/**
 * Upper bound, in seconds, on the duration of a file the on-demand audio
 * cleanup will process. The noise gate and WAV encoding run as a single
 * synchronous pass on the main thread, so a very long file would freeze
 * the UI; above this the action asks the user to split the file first.
 */
export const MAX_AUDIO_CLEANUP_SECONDS = 2 * 60 * 60;

/**
 * Upper bound on the total decoded sample count (frames x channels) the
 * on-demand cleanup will process. Where {@link MAX_AUDIO_CLEANUP_BYTES}
 * bounds the on-disk size, this bounds the decoded working set. Cleanup now
 * processes the signal in time segments (see {@link CLEANUP_SEGMENT_SECONDS}),
 * so the gate and the OfflineAudioContext only ever hold one segment at a
 * time; the lasting full-size allocations are just the decoded buffer (4
 * bytes/sample) and the interleaved 16-bit WAV output (2 bytes/sample). At
 * this cap that peak stays near ~1.6 GB regardless of how many DSP stages run,
 * which lets a ~45-minute stereo recording be cleaned up in memory without the
 * old "split into parts first" detour. A heavily compressed file can be small
 * on disk yet decode to a multi-gigabyte buffer the byte guard alone would not
 * catch, so the count is checked right after decoding, before the Float32
 * channels are materialized, refusing an oversized file with a clear message
 * instead of an out-of-memory error.
 */
export const MAX_AUDIO_CLEANUP_DECODED_SAMPLES = 256 * 1024 * 1024;

/**
 * Length, in seconds, of one cleanup processing segment. The signal is gated
 * and rendered one segment at a time so peak memory does not scale with the
 * recording length. Long enough that the per-segment OfflineAudioContext setup
 * cost is negligible, short enough that one segment's working set stays small.
 */
export const CLEANUP_SEGMENT_SECONDS = 120;

/**
 * Warm-up overlap, in seconds, prepended to each cleanup segment (except the
 * first) and then discarded. The high-pass filter, compressor, and gate are
 * stateful; processing a short lead-in lets their envelopes settle to the same
 * place they would reach in a single continuous pass, so segment boundaries
 * leave no audible click or level jump. Comfortably longer than the
 * compressor's release time, so the dynamics fully re-converge before the kept
 * region begins.
 */
export const CLEANUP_WARMUP_SECONDS = 3;

/**
 * Level-tracking window, in seconds, of the noise gate. The offline pass
 * measures the signal over this window, and the live chain reads its analyser
 * on the same cadence, so a gate tuned in the cleanup dialog responds at the
 * pace it was tuned at when it runs during playback.
 */
export const CLEANUP_GATE_WINDOW_SECONDS = 0.02;

/**
 * Hysteresis, in dB, of the noise gate: the level has to fall this far below
 * the threshold before the gate closes, so it cannot chatter on and off around
 * it. Shared by the offline gate and the live chain, which is what keeps the
 * two from gating differently on the same recording.
 */
export const CLEANUP_GATE_HYSTERESIS_DB = 6;

/** Gate open ramp time constant, in milliseconds (fast, to avoid clipping onsets). */
export const CLEANUP_GATE_ATTACK_MS = 5;

/** Gate close ramp time constant, in milliseconds (slower, to avoid clicks). */
export const CLEANUP_GATE_RELEASE_MS = 80;

/**
 * Threshold, in dBFS, of the fixed speech-leveling compressor curve. Fixed
 * rather than configurable: only the makeup gain is a setting, and the live
 * chain has to compress exactly as the offline pass does.
 */
export const CLEANUP_LEVELING_THRESHOLD_DB = -24;

/** Knee width, in dB, of the fixed speech-leveling compressor curve. */
export const CLEANUP_LEVELING_KNEE_DB = 30;

/** Compression ratio of the fixed speech-leveling compressor curve. */
export const CLEANUP_LEVELING_RATIO = 12;

/** Attack time, in seconds, of the fixed speech-leveling compressor curve. */
export const CLEANUP_LEVELING_ATTACK_SECONDS = 0.003;

/** Release time, in seconds, of the fixed speech-leveling compressor curve. */
export const CLEANUP_LEVELING_RELEASE_SECONDS = 0.25;

// Actions

/** Menu section identifier grouping all plugin context-menu items. */
export const AAR_MENU_SECTION = 'aar';

/**
 * Command ids for every palette-registered action. The transcribe id
 * predates the action registry and is kept verbatim so user-assigned
 * hotkeys survive.
 */
export const COMMAND_IDS = {
	startStopRecording: 'start-stop-recording',
	startStopQuickNote: 'start-stop-quick-note',
	pauseResumeRecording: 'pause-resume-recording',
	addRecordingMarker: 'add-recording-marker',
	addRecordingBookmark: 'add-recording-bookmark',
	addRecordingChapter: 'add-recording-chapter',
	selectAudioInputDevice: 'select-audio-input-device',
	audioFileInfo: 'audio-file-info',
	convertAudioFormat: 'convert-audio-format',
	splitAudio: 'split-audio-into-parts',
	cleanupAudio: 'clean-up-audio',
	transcribeAudio: 'transcribe-active-audio',
	renameSpeakers: 'rename-transcript-speakers',
	splitTranscriptSelection: 'split-transcript-selection-to-speaker',
	mergeTranscriptLines: 'merge-transcript-lines',
	generateChapters: 'generate-chapters-from-transcript',
	structureTranscript: 'structure-transcript-with-template',
	deleteRecording: 'delete-recording',
	deleteRecordingAndLink: 'delete-recording-and-link',
	copyTimestampLink: 'copy-timestamp-link',
	transcribeFolder: 'transcribe-folder',
	togglePlayback: 'toggle-playback',
	stopPlayback: 'stop-playback',
	skipPlaybackBack: 'skip-playback-back',
	skipPlaybackForward: 'skip-playback-forward',
	togglePlaybackMute: 'toggle-playback-mute',
	increasePlaybackSpeed: 'increase-playback-speed',
	decreasePlaybackSpeed: 'decrease-playback-speed',
	previousChapter: 'go-to-previous-chapter',
	nextChapter: 'go-to-next-chapter',
	toggleChapterLoop: 'toggle-chapter-loop',
	searchMarkers: 'search-markers',
	retryFailedParts: 'retry-failed-transcription-parts',
	openTranscriptionQueue: 'open-transcription-queue',
	openRecordingPanel: 'open-recording-panel',
	openRecordingsBase: 'open-recordings-base',
	exportChapters: 'export-chapters-and-markers',
	addPlaybackBookmark: 'add-playback-bookmark',
	addPlaybackChapter: 'add-playback-chapter',
	showReleaseNotes: 'show-release-notes',
} as const;

/** View type the recording panel is registered under. */
export const RECORDING_PANEL_VIEW_TYPE = 'advanced-audio-recorder-panel';

/**
 * The type of the recordings view in Obsidian Bases. Written into every base
 * that uses the view, so a new value would break the bases users have.
 */
export const RECORDINGS_BASES_VIEW_TYPE = 'advanced-audio-recorder-recordings';

/**
 * Local-storage key recording that the recording panel was placed in the
 * sidebar on this device, so a panel the user closed is not put back.
 */
export const RECORDING_PANEL_PLACED_KEY =
	'advanced-audio-recorder-panel-placed';

/**
 * Clips speaker memory takes of each speaker, one from each of their longest
 * turns. More of them did not recognize more voices, and each costs about a
 * second of computing.
 */
export const VOICE_CLIPS_PER_SPEAKER = 3;
