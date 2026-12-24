/**
 * Serialized per-track write queue for the recording pipeline.
 * Owns the pendingWrite promise chain of each RecordingTarget and the
 * buffer-flush operations it serializes. Chain failures are contained:
 * a rejected link would otherwise skip every later queued task (audio
 * chunks silently dropped) and surface as unhandled rejections in the
 * fire-and-forget recorder callbacks.
 * @module recording/TrackWriteQueue
 */

import { Notice } from 'obsidian';
import type { App } from 'obsidian';
import type {
	RecorderStream,
	RecordingSessionConfig,
	RecordingTarget,
} from '../types';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { PLUGIN_LOG_PREFIX, SEGMENT_FLUSH_INTERVAL_MS } from '../constants';
import { concatArrayBuffers } from '../utils/buffers';
import { movedPath, movePaths } from '../utils/paths';
import {
	ensureFolderExists,
	getBaseSaveDirectory,
	resolveUniquePathInDirectory,
} from '../audio/RecordingFileManager';
import { segmentFileName } from './segmentFiles';
import { SessionJournal } from './SessionJournal';

/**
 * Follows a rename in every path a track keeps: the segments of each of its
 * recorder streams and the files already saved.
 * @param target - The track
 * @param oldPath - Path of the renamed file or folder before the rename
 * @param newPath - Path after it
 */
export function moveTargetPaths(
	target: RecordingTarget,
	oldPath: string,
	newPath: string,
): void {
	const streams = [...target.unsavedStreams, target];
	for (const paths of [
		...streams.map(({ segmentPaths }) => segmentPaths),
		target.partPaths,
	]) {
		movePaths(paths, oldPath, newPath);
	}
}

/**
 * Serializes buffer and flush operations per recording target and
 * writes buffered audio to vault segment files.
 */
export class TrackWriteQueue {
	/** Session configuration set by beginSession. */
	private session: RecordingSessionConfig | null = null;
	/** Whether a buffered-write failure Notice is currently shown. */
	private writeFailureNotified = false;
	/**
	 * The folder the session's segments go to, fixed at its start. With "save
	 * near the active note" the folder follows the note in front, and a flush
	 * every half minute would create a recording folder beside every note
	 * read during a long meeting.
	 */
	private segmentDirectory = '';
	/** The segments being written now, which no track lists yet. */
	private readonly writing = new Set<{ path: string }>();
	/** When the session began, on the monotonic clock. */
	private sessionBeganAt = 0;
	/** When each track's buffer last went to disk, or was last tried. */
	private readonly flushedAt = new WeakMap<RecordingTarget, number>();

	/**
	 * Creates a new TrackWriteQueue.
	 * @param app - The Obsidian App instance
	 * @param settings - Plugin settings (live reference)
	 * @param journal - Crash-recovery journal tracking segment files
	 */
	constructor(
		private readonly app: App,
		private settings: AudioRecorderSettings,
		private readonly journal: SessionJournal = new SessionJournal(
			null,
			app,
		),
	) {}

	/**
	 * Updates the live settings reference.
	 * @param settings - New settings
	 */
	updateSettings(settings: AudioRecorderSettings): void {
		this.settings = settings;
	}

	/**
	 * Starts a new recording session: stores the session snapshot and
	 * re-arms the write-failure Notice.
	 * @param session - Session configuration snapshot
	 */
	beginSession(session: RecordingSessionConfig): void {
		this.session = session;
		this.writeFailureNotified = false;
		this.segmentDirectory = getBaseSaveDirectory(this.settings, this.app);
		this.sessionBeganAt = performance.now();
	}

	/**
	 * Follows a rename of the folder the segments go to, or of one above it,
	 * so the next segment joins those already written.
	 * @param oldPath - Path of the renamed file or folder before the rename
	 * @param newPath - Path after it
	 */
	followRename(oldPath: string, newPath: string): void {
		this.segmentDirectory = movedPath(
			this.segmentDirectory,
			oldPath,
			newPath,
		);

		for (const segment of this.writing) {
			segment.path = movedPath(segment.path, oldPath, newPath);
		}
	}

	/**
	 * Returns the active session configuration.
	 * @throws Error when called outside a recording session
	 */
	private requireSession(): RecordingSessionConfig {
		if (!this.session) {
			throw new Error('No active recording session');
		}
		return this.session;
	}

	/**
	 * Appends a task to the target's serialized write chain, containing
	 * failures so one failed flush can never poison the chain. A failed
	 * flush keeps its data buffered, so containment loses no audio -
	 * the flush is retried on the next chunk over the threshold and at
	 * finalization.
	 * @param target - Recording target whose chain to append to
	 * @param task - Buffer or flush operation to serialize
	 * @returns Promise resolving when the task settled (never rejects)
	 */
	enqueue(target: RecordingTarget, task: () => Promise<void>): Promise<void> {
		const link = target.pendingWrite.then(task).catch((error: unknown) => {
			this.reportWriteFailure(error);
		});
		target.pendingWrite = link;
		return link;
	}

	/**
	 * Runs a task in the target's write chain for a caller that has to know
	 * how it went. The chain itself carries on after a failure, as with
	 * {@link TrackWriteQueue.enqueue}. A flush made outside the chain could
	 * meet a queued one, and both would write the same buffered audio.
	 * @param target - Recording target whose chain to append to
	 * @param task - Operation to serialize
	 * @returns What the task answered, or its rejection
	 */
	runInChain<T>(target: RecordingTarget, task: () => Promise<T>): Promise<T> {
		const result = target.pendingWrite.then(task);
		target.pendingWrite = result.then(
			() => undefined,
			() => undefined,
		);
		return result;
	}

	/**
	 * Queues a flush of every track whose buffered audio is due on disk: it
	 * waited {@link SEGMENT_FLUSH_INTERVAL_MS}, or the capture is paused and
	 * nothing more will join it. A track with nothing buffered is passed over.
	 *
	 * Called as chunks arrive rather than from a timer, because Chromium slows
	 * the timers of a hidden window down to one a minute. Every track is
	 * looked at each time, so one whose device went away is written out while
	 * the others still record.
	 * @param targets - The session's tracks
	 * @param paused - Whether the capture is paused
	 * @param endedOnly - Whether only streams that have ended may be written,
	 *   because a file cut from a running one would not play on its own
	 */
	flushDue(
		targets: readonly RecordingTarget[],
		paused: boolean,
		endedOnly: boolean,
	): void {
		for (const target of targets) {
			if (this.isFlushDue(target, paused, endedOnly)) {
				void this.enqueue(target, () =>
					endedOnly
						? this.flushStreams(target, target.unsavedStreams)
						: this.flushBuffers(target),
				);
			}
		}
	}

	/** Whether a track holds audio that should be on disk by now. */
	private isFlushDue(
		target: RecordingTarget,
		paused: boolean,
		endedOnly: boolean,
	): boolean {
		const running = endedOnly
			? []
			: [target.bufferedChunks, target.pcmBuffers];
		const ended = target.unsavedStreams.map(
			({ bufferedChunks }) => bufferedChunks,
		);
		if ([...running, ...ended].every((buffer) => buffer.length === 0)) {
			return false;
		}

		const since = this.flushedAt.get(target) ?? this.sessionBeganAt;
		return paused || performance.now() - since >= SEGMENT_FLUSH_INTERVAL_MS;
	}

	/**
	 * Writes out whatever a track holds, on either capture path. Runs inside
	 * the track's write chain.
	 * @param target - Recording target to flush
	 */
	async flushBuffers(target: RecordingTarget): Promise<void> {
		await this.flushChunkBuffer(target);
		await this.flushPcmBuffer(target);
	}

	/**
	 * Waits until every queued write of the given targets has settled.
	 * Never rejects: chain links contain their own failures.
	 * @param targets - Recording targets to drain
	 */
	async drain(targets: RecordingTarget[]): Promise<void> {
		await Promise.all(targets.map((target) => target.pendingWrite));
	}

	/**
	 * Reports a failed buffered write once per failure streak: once the
	 * buffer is over the flush threshold every following chunk retries
	 * the flush, and a Notice per retry would flood the UI. The notice
	 * re-arms after the next successful flush and at session start.
	 * @param error - The write failure
	 */
	private reportWriteFailure(error: unknown): void {
		console.error(
			`${PLUGIN_LOG_PREFIX} Failed to write buffered audio; data stays buffered for retry:`,
			error,
		);
		if (this.writeFailureNotified) {
			return;
		}
		this.writeFailureNotified = true;
		new Notice(
			'Failed to write recording data to disk. Audio stays buffered and writing is retried while the recording continues.',
		);
	}

	/**
	 * Flushes buffered MediaRecorder chunks of a target to raw `.tmp`
	 * segment files in the recorder container, one per recorder stream. The
	 * chunks a finished part could not write go first, so the journal lists
	 * the segments in capture order. Segments are byte
	 * fragments of one continuous recorder stream; the finalization
	 * paths concatenate them back into a whole container before any
	 * conversion, so a flush is valid at any point of the stream. On
	 * platforms whose flushes must produce standalone files instead
	 * (mobile, no recovery journal), the rotation controller stops the
	 * recorders before calling this, so the flushed segment is a
	 * complete container that finalization immediately converts and
	 * removes. Journaling is a no-op where no journal session is active.
	 * @param target - Recording target to flush
	 */
	async flushChunkBuffer(target: RecordingTarget): Promise<void> {
		await this.flushStreams(target, [...target.unsavedStreams, target]);
	}

	/**
	 * Writes out the recorder streams that hold chunks, in the order given.
	 * @param target - Recording target the streams belong to
	 * @param streams - The streams, oldest first
	 */
	private async flushStreams(
		target: RecordingTarget,
		streams: readonly RecorderStream[],
	): Promise<void> {
		for (const stream of streams) {
			if (stream.bufferedChunks.length > 0) {
				await this.flushStream(target, stream);
			}
		}
	}

	/**
	 * Writes the buffered chunks of one recorder stream to a segment file.
	 * @param target - Recording target the stream belongs to
	 * @param stream - The stream, with chunks buffered
	 */
	private async flushStream(
		target: RecordingTarget,
		stream: RecorderStream,
	): Promise<void> {
		const session = this.requireSession();
		const combined = new Blob(stream.bufferedChunks, {
			type: session.recorderMimeType,
		});

		await this.writeSegment(target, stream, session.recorderFormat, () =>
			combined.arrayBuffer(),
		);
		stream.bufferedChunks = [];
		stream.bufferedBytes = 0;
	}

	/**
	 * Flushes buffered raw PCM data of a target to a `.tmp` segment
	 * file, merging the buffered chunks in capture order.
	 * @param target - Recording target to flush
	 */
	async flushPcmBuffer(target: RecordingTarget): Promise<void> {
		if (target.pcmBuffers.length === 0) {
			return;
		}
		await this.writeSegment(target, target, null, () =>
			Promise.resolve(concatArrayBuffers(target.pcmBuffers).buffer),
		);
		target.pcmBuffers = [];
		target.pcmBufferedBytes = 0;
	}

	/**
	 * Writes one segment file of a target and journals it. The buffer it was
	 * made from is the caller's to drop, once this has resolved.
	 *
	 * A new file each time rather than an append to one: a write that is cut
	 * short damages only itself, a segment is journaled only once it is whole,
	 * and a sync client uploads each piece once instead of the whole recording
	 * at every flush.
	 * @param target - Recording target the audio belongs to
	 * @param stream - The recorder stream it is a piece of
	 * @param container - Container of the recorder stream, null for raw PCM
	 * @param read - Reads the bytes to write
	 */
	private async writeSegment(
		target: RecordingTarget,
		stream: RecorderStream,
		container: string | null,
		read: () => Promise<ArrayBuffer>,
	): Promise<void> {
		const session = this.requireSession();

		// Counted from the attempt, so a disk that refuses is asked again
		// after the interval and not at every chunk
		this.flushedAt.set(target, performance.now());

		await ensureFolderExists(this.segmentDirectory, this.app);
		const segmentPath = await resolveUniquePathInDirectory(
			this.segmentDirectory,
			segmentFileName(
				target,
				stream,
				session,
				this.journal.device,
				container,
			),
			this.app,
		);

		const bytes = await read();
		const segment = { path: segmentPath };
		this.writing.add(segment);

		try {
			// Temporary segment: a plain adapter write skips
			// createBinary's synchronous vault-index update and event
			// dispatch on the hot recording path (the watcher
			// reconciles the file later); final files use createBinary
			await this.app.vault.adapter.writeBinary(segmentPath, bytes);
		} catch (error) {
			await this.dropPartialSegment(segment.path);
			throw error;
		} finally {
			this.writing.delete(segment);
		}

		stream.segmentIndex += 1;
		stream.segmentPaths.push(segment.path);
		this.journal.addSegment(
			session.sessionId,
			target.fileBaseName,
			segment.path,
		);

		// A successful flush ends the failure streak: re-arm the Notice
		this.writeFailureNotified = false;
	}

	/**
	 * Removes what a failed segment write may have left. Its audio is still
	 * buffered and goes out again under another name, so a piece left behind
	 * would be heard twice in a recovery.
	 * @param path - Path the write failed on
	 */
	private async dropPartialSegment(path: string): Promise<void> {
		try {
			if (await this.app.vault.adapter.exists(path)) {
				await this.app.vault.adapter.remove(path);
			}
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to remove a partly written segment:`,
				path,
				error,
			);
		}
	}
}
