/**
 * Crash-recovery journal for recording sessions. Tracks the files an
 * active recording has already put on disk in a JSON file next to the
 * plugin's data.json, so a session interrupted by a crash,
 * power loss, or plugin unload can be recovered (or its leftovers
 * cleaned up) on the next launch. All operations are best-effort and
 * never throw into the recording hot path; mutations are serialized
 * and writes are coalesced.
 * @module recording/SessionJournal
 */

import type { App } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import type { PcmSampleFormat } from '../audio/pcm';
import { BACKUP_SUFFIX, JsonBackup } from '../utils/jsonBackup';
import { isRecord } from '../utils/objects';
import { movePaths } from '../utils/paths';
import { deviceTag } from './segmentFiles';

/** Journal file name inside the plugin folder. */
export const JOURNAL_FILE_NAME = 'recording-journal.json';

/** Current journal schema version. */
export const JOURNAL_VERSION = 1;

/**
 * Journal entry for a single recording track.
 */
export interface JournalTrack {
	/** Base name snapshotted at session start; unique per track. */
	fileBaseName: string;
	/** True for the desktop PCM/WAV capture path. */
	isPcm: boolean;
	/** Channel count of the PCM data (PCM tracks). */
	pcmChannels: number;
	/** Sample rate of the PCM data in Hz (PCM tracks). */
	pcmSampleRate: number;
	/**
	 * How one sample of the PCM data is stored (PCM tracks).
	 *
	 * Absent in journals written before the width became a choice, where it
	 * was always sixteen bits, which is what a recovery reads such a journal
	 * as. Adding it deliberately did not bump JOURNAL_VERSION, by the
	 * precedent captureMode set: an older plugin ignores fields it does not
	 * know, while a bump would make it skip the whole journal and lose the
	 * recovery itself.
	 */
	pcmFormat?: PcmSampleFormat;
	/**
	 * Level and stereo position this track was to be given in a merged file.
	 * Absent on a session that writes one file per track, and on every
	 * journal written before the mixer could place a track.
	 *
	 * {@link module:recording/RecoveryService} reads them when it merges the
	 * recovered tracks. They are journaled because they cannot be recovered
	 * later - the settings they came from may have changed by the next
	 * launch, and the placement of a crashed session is only knowable from
	 * the session itself.
	 *
	 * Adding them deliberately did not bump JOURNAL_VERSION, by the
	 * precedent captureMode set: an older plugin ignores fields it does not
	 * know, while a bump would make it skip the whole journal and lose the
	 * recovery itself.
	 */
	gainDb?: number;
	/** Stereo position for the merged file; see {@link JournalTrack.gainDb}. */
	pan?: number;
	/** Live .tmp segment files (vault-relative), in capture order. */
	segmentPaths: string[];
	/**
	 * Finalized part files (vault-relative), in creation order. On the
	 * 'stream' capture mode they are auto-split deliverables recovery
	 * only reports; on 'rotation' they are the recording itself.
	 */
	partPaths: string[];
	/**
	 * True when the first MediaRecorder segment (which carries the
	 * container header) was lost: the remaining data is not playable
	 * and the track is discard-only. Set by the recovery prune.
	 */
	headerLost?: boolean;
}

/**
 * Journal entry for one recording session.
 */
export interface JournalSession {
	/** Session id; the recording timestamp string. */
	sessionId: string;
	/** Epoch milliseconds of the recording start. */
	startedAt: number;
	/**
	 * Tag of the device that recorded it. The plugin folder can be synced, and
	 * a session found here may be one another device is recording right now.
	 * Absent in journals written before the field existed, which are read as
	 * this device's own.
	 */
	device?: string;
	/**
	 * True for a session no journal entry named, put together from its
	 * segment files. What it was to be saved as is not known, and a stop may
	 * already have saved it and failed to remove the files.
	 */
	orphaned?: boolean;
	/**
	 * How the audio of this session reached disk. 'stream' is the
	 * journaled pipeline whose flushes write raw mid-stream segments;
	 * its part files are auto-split deliverables recovery never touches.
	 * 'rotation' is the pipeline whose every flush is a full part
	 * rotation, where the part files together ARE the interrupted
	 * recording, so recovery offers them and a discard removes them.
	 * Absent in journals written before the field existed, which were
	 * all of the first kind.
	 *
	 * Adding it deliberately did not bump JOURNAL_VERSION. The cost is
	 * that a downgraded plugin prunes a rotation session to nothing and
	 * never offers its parts, which stay on disk unclaimed. The bump
	 * would cost more: the version guard makes an older plugin skip the
	 * whole journal, losing recovery of the far commoner stream session
	 * as well.
	 */
	captureMode?: 'stream' | 'rotation';
	/**
	 * Active recorded milliseconds already finalized into part files.
	 * Written at every part rotation, so an interrupted session can be
	 * offered with its length. Absent until the first part lands, and on
	 * the PCM path, which splits by exact byte count and keeps no active
	 * clock per part.
	 */
	recordedMs?: number;
	/** Output format snapshotted at session start. */
	outputFormat: string;
	/** Container format of the MediaRecorder segments. */
	recorderFormat: string;
	/** Encoder bitrate snapshotted at session start. */
	bitrate: number;
	/**
	 * Base name, without extension, of the file a normal stop would merge
	 * the tracks into, rendered at the start from the same name context.
	 * Present only on a session that merges its tracks, which is what tells
	 * a recovery to merge them too. Absent on a session writing one file
	 * per track, and on every journal written before recovery could merge,
	 * which is then recovered one file per track as before.
	 *
	 * Adding it deliberately did not bump JOURNAL_VERSION, by the precedent
	 * captureMode set.
	 */
	mergedFileBaseName?: string;
	/**
	 * How many tracks the merged file is made of, journaled because a track
	 * that never flushed a segment is pruned from the session before a
	 * recovery sees it. A recovery holding fewer tracks than this would merge
	 * a file with a voice missing, so it leaves the tracks unmerged.
	 */
	mergedTrackCount?: number;
	/**
	 * Whether the merge brings the tracks to a common level first, snapshotted
	 * with {@link JournalSession.mergedFileBaseName} because the setting it
	 * came from may have changed by the next launch.
	 */
	alignTrackLevels?: boolean;
	/** Tracks of the session. */
	tracks: JournalTrack[];
}

/**
 * On-disk journal file shape.
 */
export interface JournalFile {
	/** Schema version (JOURNAL_VERSION). */
	version: number;
	/**
	 * Sessions with possibly live temporary files. An array: a new
	 * recording started before the user decided on a crashed session
	 * appends instead of clobbering the undecided entry.
	 */
	sessions: JournalSession[];
}

/**
 * Checks that a parsed value has the journal file shape.
 * @param value - Parsed JSON value
 * @returns True for a structurally valid journal
 */
function isValidJournal(value: unknown): value is JournalFile {
	if (!isRecord(value)) {
		return false;
	}

	if (typeof value.version !== 'number') {
		return false;
	}

	if (!Array.isArray(value.sessions)) {
		return false;
	}

	// What a session of a newer version looks like is not known here, and its
	// journal must not pass for a damaged one, which is removed.
	if (value.version > JOURNAL_VERSION) {
		return true;
	}

	return value.sessions.every((session: unknown) => {
		if (!isRecord(session)) {
			return false;
		}
		return (
			typeof session.sessionId === 'string' &&
			Array.isArray(session.tracks) &&
			session.tracks.every(isValidTrack)
		);
	});
}

/**
 * Checks what every reader of a track relies on. A track without its lists
 * would fail the recovery check on every launch instead of counting as damage
 * the backup can answer for.
 * @param track - Parsed JSON value
 * @returns True for a structurally valid track
 */
function isValidTrack(track: unknown): boolean {
	return (
		isRecord(track) &&
		typeof track.fileBaseName === 'string' &&
		Array.isArray(track.segmentPaths) &&
		Array.isArray(track.partPaths)
	);
}

/**
 * Result of reading the journal from disk.
 */
export interface JournalReadResult {
	/** Parsed journal, or null when missing or not usable. */
	data: JournalFile | null;
	/**
	 * True when the file exists but its content is not a journal, and the
	 * backup does not hold one either.
	 */
	corrupt: boolean;
	/**
	 * True when the file could not be read at all, which says nothing about
	 * what it lists.
	 */
	unreadable?: boolean;
}

/** An empty journal, for a session to be added to. */
function emptyJournal(): JournalFile {
	return { version: JOURNAL_VERSION, sessions: [] };
}

/**
 * Best-effort journal of active recording sessions.
 */
export class SessionJournal {
	/** In-memory journal state, lazily loaded from disk. */
	private state: JournalFile | null = null;
	/**
	 * Sessions this plugin instance still writes to: the one capturing and
	 * every one still saving. A set, because a stop hands its session to the
	 * save queue and the next recording opens its own while that one is
	 * written.
	 */
	private readonly openSessionIds = new Set<string>();
	/** Serialized operation chain (never rejected). */
	private opChain: Promise<void> = Promise.resolve();
	/** Operations queued on the chain or running. */
	private pendingOperations = 0;
	/** Whether the in-memory state has unwritten changes. */
	private dirty = false;
	/** Whether a coalesced write is already queued on the chain. */
	private writeScheduled = false;
	/** The copy a damaged journal is read from instead. */
	private readonly backup: JsonBackup;
	/** Where that copy lives, or null when the plugin folder is unknown. */
	private readonly backupPath: string | null;
	/** Tag of this device, in its journal entries and segment names. */
	readonly device: string;

	/**
	 * Creates a new SessionJournal.
	 * @param journalPath - Vault-relative journal file path, or null
	 * when the plugin folder is unknown (all operations no-op)
	 * @param app - The Obsidian App instance
	 * @param deviceId - The token naming this device
	 */
	constructor(
		private readonly journalPath: string | null,
		private readonly app: App,
		deviceId = '',
	) {
		this.device = deviceTag(deviceId);
		this.backupPath =
			journalPath === null ? null : `${journalPath}${BACKUP_SUFFIX}`;
		this.backup = new JsonBackup(
			app,
			'recording journal',
			() => this.backupPath,
		);
	}

	/**
	 * Reads the journal from disk, bypassing the in-memory state. Used by the
	 * startup recovery check. A journal that is missing or damaged is answered
	 * for by its backup, which is at most one write older.
	 * @returns Parsed journal; corrupt is set when the file exists but
	 * neither it nor the backup parses into a valid journal. A transient
	 * read failure of either reports neither data nor corruption, so both
	 * survive for the next launch.
	 */
	async readJournal(): Promise<JournalReadResult> {
		const main = await this.readFile(this.journalPath);
		if (main.data || main.unreadable) {
			return main;
		}

		const backup = await this.readFile(this.backupPath);
		return backup.data || backup.unreadable ? backup : main;
	}

	/**
	 * Reads the journal or its backup, and nothing but that one file.
	 * @param path - The file, or null when the plugin folder is unknown
	 * @returns What the file itself says
	 */
	private async readFile(path: string | null): Promise<JournalReadResult> {
		if (!path) {
			return { data: null, corrupt: false };
		}

		let raw: string;
		try {
			if (!(await this.app.vault.adapter.exists(path))) {
				return { data: null, corrupt: false };
			}
			raw = await this.app.vault.adapter.read(path);
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to read the recording journal ${path}:`,
				error,
			);
			return { data: null, corrupt: false, unreadable: true };
		}

		try {
			const parsed: unknown = JSON.parse(raw);
			if (!isValidJournal(parsed)) {
				return { data: null, corrupt: true };
			}
			return { data: parsed, corrupt: false };
		} catch {
			return { data: null, corrupt: true };
		}
	}

	/**
	 * Removes the journal file and its backup from disk and resets the
	 * in-memory state. Used by the recovery check for corrupt journals.
	 */
	async discardJournalFile(): Promise<void> {
		if (!this.journalPath) {
			return;
		}
		try {
			await this.removeFiles(this.journalPath);
			this.state = null;
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to remove the recording journal:`,
				error,
			);
		}
	}

	/**
	 * Removes the backup and then the journal. A failure in between leaves the
	 * journal, whose entries the next launch prunes by what is on disk.
	 * @param path - The journal file
	 */
	private async removeFiles(path: string): Promise<void> {
		await this.backup.remove();
		if (await this.app.vault.adapter.exists(path)) {
			await this.app.vault.adapter.remove(path);
		}
	}

	/**
	 * Registers a new open recording session.
	 * @param session - Session entry to journal
	 */
	startSession(session: JournalSession): void {
		this.openSessionIds.add(session.sessionId);
		this.mutate((state) => {
			state.sessions.push({ ...session, device: this.device });
		});
	}

	/**
	 * Whether this plugin instance is still recording or saving a session.
	 * @param sessionId - The session asked about
	 */
	isOpen(sessionId: string): boolean {
		return this.openSessionIds.has(sessionId);
	}

	/**
	 * Records a flushed temporary segment file of an open session.
	 * @param sessionId - The session the segment belongs to
	 * @param fileBaseName - Track identifier (RecordingTarget base name)
	 * @param segmentPath - Vault-relative segment file path
	 */
	addSegment(
		sessionId: string,
		fileBaseName: string,
		segmentPath: string,
	): void {
		this.mutateOpenSession(sessionId, (session) => {
			const track = session.tracks.find(
				(entry) => entry.fileBaseName === fileBaseName,
			);
			track?.segmentPaths.push(segmentPath);
		});
	}

	/**
	 * Records a finalized part file of an open session, together with the
	 * recorded length that is now safely on disk.
	 * @param sessionId - The session the part belongs to
	 * @param fileBaseName - Track identifier (RecordingTarget base name)
	 * @param partPath - Vault-relative part file path
	 * @param recordedMs - Active milliseconds finalized so far, where the
	 *   caller keeps that clock; omitted on the PCM path, which splits by
	 *   byte count and never folds an active span at a part boundary
	 */
	addPart(
		sessionId: string,
		fileBaseName: string,
		partPath: string,
		recordedMs?: number,
	): void {
		this.mutateOpenSession(sessionId, (session) => {
			const track = session.tracks.find(
				(entry) => entry.fileBaseName === fileBaseName,
			);
			track?.partPaths.push(partPath);
			if (recordedMs !== undefined) {
				session.recordedMs = recordedMs;
			}
		});
	}

	/**
	 * Follows a rename in the files of the open sessions, so a recovery finds
	 * them where they are. A rename that moved none of them writes nothing.
	 * @param oldPath - Path of the renamed file or folder before the rename
	 * @param newPath - Path after it
	 */
	followRename(oldPath: string, newPath: string): void {
		this.mutate((state) => {
			const lists = state.sessions
				.filter(({ sessionId }) => this.openSessionIds.has(sessionId))
				.flatMap(({ tracks }) => tracks)
				.flatMap(({ segmentPaths, partPaths }) => [
					segmentPaths,
					partPaths,
				]);

			return (
				lists.filter((paths) => movePaths(paths, oldPath, newPath))
					.length > 0
			);
		});
	}

	/**
	 * Removes consumed segment files from an open session, across all of
	 * its tracks.
	 * @param sessionId - The session the segments belonged to
	 * @param segmentPaths - Segment paths that were deleted from disk
	 */
	removeSegments(sessionId: string, segmentPaths: string[]): void {
		if (segmentPaths.length === 0) {
			return;
		}
		const removed = new Set(segmentPaths);
		this.mutateOpenSession(sessionId, (session) => {
			for (const track of session.tracks) {
				track.segmentPaths = track.segmentPaths.filter(
					(path) => !removed.has(path),
				);
			}
		});
	}

	/**
	 * Ends an open session, removing it from the journal. The journal file
	 * disappears once no sessions remain. A session that is not open here
	 * is left alone, so a release of a start that failed before journaling
	 * cannot strike an entry another launch left behind.
	 * @param sessionId - The session that is over
	 */
	endSession(sessionId: string): void {
		if (!this.openSessionIds.delete(sessionId)) {
			return;
		}
		this.mutate((state) => {
			state.sessions = state.sessions.filter(
				(session) => session.sessionId !== sessionId,
			);
		});
	}

	/**
	 * Replaces the sessions this instance does not hold open. Used by the
	 * recovery flow to persist pruned, recovered, or discarded sessions;
	 * a session recording or saving meanwhile is kept.
	 * @param sessions - Remaining sessions that are not open here
	 */
	async replaceSessions(sessions: JournalSession[]): Promise<void> {
		this.mutate((state) => {
			const open = state.sessions.filter((session) =>
				this.openSessionIds.has(session.sessionId),
			);
			state.sessions = [
				...sessions.filter(
					(session) => !this.openSessionIds.has(session.sessionId),
				),
				...open,
			];
		});
		await this.flush();
	}

	/**
	 * Stores what recovery left of one session, or drops the session when it
	 * left nothing. The other sessions stay as this instance knows them: read
	 * from disk again, a read that fails would leave them out of the write.
	 * @param session - The answered session, with the tracks it still has
	 */
	async settleSession(session: JournalSession): Promise<void> {
		this.mutate((state) => {
			state.sessions = state.sessions.filter(
				(entry) => entry.sessionId !== session.sessionId,
			);

			if (session.tracks.length > 0) {
				state.sessions.push(session);
			}
		});
		await this.flush();
	}

	/**
	 * Writes out what is not on disk yet, for the app closing.
	 * @returns Settles once it is written, or null when nothing is pending
	 */
	pendingFlush(): Promise<void> | null {
		return this.dirty || this.pendingOperations > 0 ? this.flush() : null;
	}

	/**
	 * Waits until every queued journal operation (including the
	 * coalesced write) has settled. A write that failed earlier is made once
	 * more.
	 */
	async flush(): Promise<void> {
		if (this.dirty) {
			this.scheduleWrite();
		}
		// Operations enqueue follow-up writes while running, so the
		// chain may grow while it is being awaited
		let tail: Promise<void>;
		do {
			tail = this.opChain;
			await tail;
		} while (tail !== this.opChain);
	}

	/**
	 * Enqueues a state mutation followed by a coalesced write.
	 * @param change - Mutation applied to the loaded journal state; one that
	 *   answers false changed nothing, and nothing is written
	 */
	private mutate(change: (state: JournalFile) => boolean | void): void {
		if (!this.journalPath) {
			return;
		}
		this.enqueue(async () => {
			await this.ensureLoaded();
			if (!this.state) {
				return;
			}

			if (change(this.state) === false) {
				return;
			}

			this.dirty = true;
			this.scheduleWrite();
		});
	}

	/**
	 * Enqueues a mutation of one open session. A write addressed to a session
	 * that is not open is dropped, so a late write of a finished session
	 * cannot reach an entry recovery owns.
	 * @param sessionId - The session to change
	 * @param change - Mutation applied to that session's entry
	 */
	private mutateOpenSession(
		sessionId: string,
		change: (session: JournalSession) => void,
	): void {
		if (!this.openSessionIds.has(sessionId)) {
			return;
		}
		this.mutate((state) => {
			const session = state.sessions.find(
				(entry) => entry.sessionId === sessionId,
			);
			if (session) {
				change(session);
			}
		});
	}

	/**
	 * Appends an operation to the serialized chain, containing its
	 * failure: the journal is best-effort and must never break the
	 * recording pipeline.
	 * @param operation - Operation to serialize
	 */
	private enqueue(operation: () => Promise<void>): void {
		this.pendingOperations += 1;
		this.opChain = this.opChain
			.then(operation)
			.catch((error: unknown) => {
				console.warn(
					`${PLUGIN_LOG_PREFIX} Recording journal operation failed:`,
					error,
				);
			})
			.then(() => {
				this.pendingOperations -= 1;
			});
	}

	/**
	 * Queues exactly one coalesced write behind the already-queued
	 * mutations: consecutive synchronous mutations share a single
	 * write instead of rewriting the file per call.
	 */
	private scheduleWrite(): void {
		if (this.writeScheduled) {
			return;
		}
		this.writeScheduled = true;
		this.enqueue(async () => {
			this.writeScheduled = false;
			await this.persist();
		});
	}

	/**
	 * Loads the journal into memory once, from the backup when the file
	 * cannot answer. Only when neither can does it start empty: for mutations
	 * the recording being made matters more than unreadable history.
	 */
	private async ensureLoaded(): Promise<void> {
		if (this.state || !this.journalPath) {
			return;
		}

		const main = await this.readFile(this.journalPath);
		if (main.data) {
			this.state = main.data;
			return;
		}

		const { data: backup } = await this.readFile(this.backupPath);
		if (main.corrupt && !backup) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} The recording journal is damaged and has no usable backup; starting empty`,
			);
		}

		this.state = backup ?? emptyJournal();
	}

	/**
	 * Writes the in-memory state to disk, then to the backup. An empty
	 * journal removes both (falling back to writing an empty journal when the
	 * removal fails, so a stale journal never triggers a bogus recovery).
	 */
	private async persist(): Promise<void> {
		if (!this.journalPath || !this.state || !this.dirty) {
			return;
		}

		this.dirty = false;
		const path = this.journalPath;

		if (this.state.sessions.length === 0) {
			try {
				await this.removeFiles(path);
				return;
			} catch (removeError) {
				console.warn(
					`${PLUGIN_LOG_PREFIX} Failed to remove the empty recording journal:`,
					removeError,
				);
				// Fall through to writing the empty journal instead
			}
		}

		try {
			await this.app.vault.adapter.write(
				path,
				JSON.stringify(this.state),
			);
		} catch (error) {
			// Still owed to the disk: the next change or flush makes it
			this.dirty = true;
			throw error;
		}

		await this.backup.write(this.state);
	}
}
