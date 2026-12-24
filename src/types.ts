/**
 * Shared types and enums for the Audio Recorder plugin.
 * @module types
 */

import type { PcmSampleFormat } from './audio/pcm';

/**
 * How a session's tracks become files.
 *
 * Stored in data.json, so a value is renamed only with a migration. The keys
 * are declared in the order the dropdown offers them, which is the order
 * `Object.values` hands them back in.
 */
export const OutputMode = {
	/** Every track of the session summed into one combined file. */
	Single: 'single',
	/** One file written per track of the session. */
	Multiple: 'multiple',
} as const;

/** One output mode (derived from {@link OutputMode}). */
export type OutputMode = (typeof OutputMode)[keyof typeof OutputMode];

/**
 * Recording status states.
 */
export const RecordingStatus = {
	Idle: 'idle',
	Recording: 'recording',
	Paused: 'paused',
	/**
	 * Capture ended without the user asking for it: the input device went
	 * away mid-session. A state of its own because it is the one ending the
	 * user did not initiate, and every surface that shows what the recorder
	 * is doing has to say so rather than showing an ordinary save.
	 *
	 * The capture holds it from the instant the input went until the session
	 * is handed to the save queue, and that save then reports it instead of
	 * {@link RecordingStatus.Saving} for as long as it runs. The reason is the
	 * only thing separating it from a stop somebody pressed, and shown only at
	 * the start it survived in nothing but a Notice already dismissed.
	 */
	Interrupted: 'interrupted',
	Saving: 'saving',
} as const;

/** A recording lifecycle state (derived from {@link RecordingStatus}). */
export type RecordingStatus =
	(typeof RecordingStatus)[keyof typeof RecordingStatus];

/**
 * Progress information during the save phase.
 */
export type SaveProgress = {
	percent: number;
	description: string;
};

/**
 * Callbacks for recording control buttons in the status bar.
 */
export type RecordingControls = {
	onPauseResume: () => void;
	onStop: () => void;
	isPaused: boolean;
	/** Drops a marker/chapter at the current position; absent when markers
	 * are disabled, so the button is hidden. */
	onAddMarker?: (() => void) | undefined;
};

/**
 * Captured insertion context at recording start.
 */
export interface InsertionContext {
	/** Path of the note that was active when recording started. */
	filePath: string;
	/**
	 * Cursor line number at recording start, or null when the note was in
	 * Reading view, which has no cursor: the links then go to its end.
	 */
	line: number | null;
}

/**
 * Result of finalizing a recording: the vault paths of the audio files
 * written, and the note the audio links were inserted into (null when no
 * note received them). The post-save hook uses `notePath` so an automatic
 * transcription targets the same note the recording embed landed in, instead
 * of whatever file happens to be active when the async job runs.
 */
export interface RecordingSaveResult {
	/** Vault paths of the audio files that were written. */
	audioPaths: string[];
	/** Note the audio links were inserted into, or null when none was. */
	notePath: string | null;
	/** Written files grouped per track in part order, so recording-time
	 * markers can be resolved to the right file. Absent only when a caller
	 * (e.g. a test mock) does not provide it. */
	trackFiles?: TrackFileGroup[];
	/** Active recording duration in seconds, excluding paused intervals.
	 * Runtime recording results always include it; optional for compatibility
	 * with recovery paths and external/test callers. */
	durationSeconds?: number;
}

/**
 * One track's final files in part order: a single file for a plain track,
 * the ordered part files for an auto-split track, or the one merged file for
 * a single-output multi-track session. All tracks of a session share one
 * audio timeline, so a marker at a given part/offset applies to each track's
 * file at the same index.
 */
export interface TrackFileGroup {
	/** Index of the track in the session's target order. */
	trackIndex: number;
	/** This track's files, ordered: [...parts, residual]. */
	files: string[];
}

/**
 * Where one track is placed when a session's tracks are combined into one
 * file. Fixed at the session's start, alongside the devices and the channel
 * modes: a settings edit half way through a two-hour recording must not
 * split the session's own mix between two answers.
 */
export interface TrackMix {
	/** Level applied to the track at the mix, in decibels. */
	gainDb: number;
	/** Where the track sits, from -1 (left) to 1 (right). */
	pan: number;
}

/**
 * Immutable snapshot of the session-scoped recording configuration,
 * taken at recording start. The per-track part and finalization paths
 * read these values repeatedly during the session; without the
 * snapshot, a settings change mid-recording could switch formats
 * between parts or reroute the finalization topology (outputMode
 * decides whether a multi-track session merges, and the auto-split
 * decision already depended on it at start).
 */
export interface RecordingSessionConfig {
	/**
	 * The session's id in the crash-recovery journal: its start timestamp.
	 * Every journal write of the session is addressed by it, because a session
	 * still saving and the next one capturing are open in the journal at once.
	 */
	sessionId: string;
	/**
	 * Chunk-buffer size that forces a part rotation, or null where a
	 * plain buffer flush may write raw mid-stream segments instead.
	 * A mid-stream segment carries no container header, so it only means
	 * anything together with its siblings and the journal that lists
	 * them. Where the operating system may kill the app without warning
	 * (mobile), each flush has to leave a file that plays on its own,
	 * which requires stopping and restarting the recorders: a rotation.
	 * The platform capability midStreamSegmentFlush decides which of the
	 * two a session gets.
	 */
	chunkRotationBytes: number | null;
	/** Whether the session captures raw PCM for WAV output (desktop). */
	isWavPcm: boolean;
	/**
	 * How one captured sample is stored on the raw PCM path, fixed at the
	 * session's start like everything else here: the worklet writes it, the
	 * segments hold it, and the WAV header declares it, so a settings edit
	 * half way through a recording must not leave the file describing one
	 * representation and holding another.
	 */
	pcmFormat: PcmSampleFormat;
	/** Container format produced by the MediaRecorders. */
	recorderFormat: string;
	/**
	 * The MIME type the MediaRecorders are constructed with: the one this
	 * platform agreed to record, which is not always `audio/<recorderFormat>`.
	 * An M4A file is an MP4 container, and the recorder only accepts it as
	 * `audio/mp4`; rebuilding the type from the format name refused to start.
	 *
	 * It is therefore also the type of the bytes those recorders produce, so
	 * every segment and every concatenated blob of them is tagged from here.
	 * Rebuilding it per call site was two answers to one question, and the
	 * segments of an M4A session came out labelled `audio/m4a`.
	 */
	recorderMimeType: string;
	/** Output format of the final files. */
	outputFormat: string;
	/** Output mode: 'single' merges multi-track sessions at stop. */
	outputMode: OutputMode;
	/** Encoder bitrate in bits per second. */
	bitrate: number;
	/** Whether auto-split is active for the session. */
	splitEnabled: boolean;
	/** Auto-split part duration in minutes. */
	partMinutes: number;
	/** Auto-split part name suffix. */
	partSuffix: string;
	/**
	 * Where each track sits in a merged file, aligned with the acquired
	 * streams. Empty on a session that writes one file per track, which
	 * keeps every track exactly as it was captured.
	 */
	trackMix: readonly TrackMix[];
	/** What the file name template is filled from, fixed at the start. */
	fileName: RecordingNameContext;
	/** Whether the merge brings the tracks to a common level first. */
	alignTrackLevels: boolean;
}

/**
 * The values a session's file names are rendered from. They are read once at
 * the start, so a settings edit or a note switch during a long recording
 * cannot give the tracks and the merged file different names.
 */
export interface RecordingNameContext {
	/** The template saved in the settings when the session started. */
	readonly template: string;
	/** The File prefix setting, the `{{prefix}}` variable. */
	readonly prefix: string;
	/** Name of the note the recording started in, empty when there is none. */
	readonly noteName: string;
	/** When the session started, in epoch milliseconds. */
	readonly startedAt: number;
}

/**
 * What one recorder stream has handed over and no file holds yet. Its header
 * comes once, at its start, so two streams never go into one file.
 */
export interface RecorderStream {
	/** Chunks not written to a segment yet. */
	bufferedChunks: Blob[];
	bufferedBytes: number;
	/** Number of the last segment written. */
	segmentIndex: number;
	/** Segment files in capture order. */
	segmentPaths: string[];
}

/** The stream of a part that has ended and is not saved yet. */
export interface FinishedStream extends RecorderStream {
	/** Session active time when the part ended, in milliseconds. */
	readonly endedAtMs: number;
}

/**
 * State for a single recording track (audio source). The stream of its own
 * fields is the one being recorded now.
 */
export type RecordingTarget = RecorderStream & {
	fileBaseName: string;
	sourceName: string;
	/**
	 * Finished parts still to be saved, oldest first. Emptied at every part
	 * boundary, unless a write or an encode fails: the part then waits here for
	 * the next boundary or the stop.
	 */
	unsavedStreams: FinishedStream[];
	pendingWrite: Promise<void>;
	pcmBuffers: ArrayBuffer[];
	pcmBufferedBytes: number;
	pcmChannels: number;
	pcmSampleRate: number;
	/**
	 * How one sample of this track's PCM is stored. Kept beside the channel
	 * count and the rate because the three together are what the WAV header
	 * written for this track has to state, and what a recovery reading its
	 * segments back off disk has to be told.
	 */
	pcmFormat: PcmSampleFormat;
	/** Number of auto-split parts already finalized for this track. */
	partIndex: number;
	/**
	 * The files saved of this track, in order of creation: its auto-split
	 * parts and, at the end of its save, the rest. A rename is followed here,
	 * so the paths are read from this list and never kept as a copy.
	 */
	partPaths: string[];
	/** Bytes of PCM data accumulated toward the current auto-split part. */
	partPcmBytes: number;
	/**
	 * Bytes of PCM data destined for the WAV file being written now.
	 *
	 * Separate from {@link partPcmBytes}, which only exists while auto-split
	 * runs: this counter is what the container ceiling applies to, and the
	 * ceiling applies to every WAV whether or not the session splits. With
	 * auto-split on it tracks the current part, with it off the whole session.
	 */
	filePcmBytes: number;
	/**
	 * Whether the user has already been warned that this file is approaching
	 * the WAV size ceiling. Held per target so the warning is shown once per
	 * file rather than once per chunk over the threshold.
	 */
	wavCeilingWarned: boolean;
};

/**
 * What happens to the note link after a conversion or split produces a new
 * file.
 *
 * Stored in data.json, so a value is renamed only with a migration. The
 * dropdown order is the one `CONVERSION_LINK_ACTION_LABELS` in settings/labels
 * declares, which the keys here repeat.
 */
export const ConversionLinkAction = {
	/** Leave the original link alone; only the file is written. */
	None: 'none',
	/** Point the original link at the new file. */
	Replace: 'replace',
	/** Keep the original link and insert the new one after it. */
	After: 'after',
} as const;

/** One link action (derived from {@link ConversionLinkAction}). */
export type ConversionLinkAction =
	(typeof ConversionLinkAction)[keyof typeof ConversionLinkAction];
