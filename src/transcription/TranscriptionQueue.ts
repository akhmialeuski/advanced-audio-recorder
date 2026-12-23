/**
 * A queue of recordings to transcribe, kept on disk so it survives a restart.
 *
 * Transcribing a month of recordings meant opening each one and waiting, and
 * closing Obsidian halfway through lost everything that had not run yet. The
 * queue holds the list and each entry's state in the plugin folder, the same
 * way {@link SessionJournal} holds an interrupted recording: a serialized
 * chain of operations that never rejects, a coalesced write, a structural
 * guard on read, and a version so a later shape can be migrated.
 *
 * It lives beside the settings rather than in them: a queue is frequently
 * rewritten and entirely losable, and settings persistence carries backup and
 * recovery machinery that must not be triggered by either.
 * @module transcription/TranscriptionQueue
 */

import { debounce } from 'obsidian';
import type { App } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { isRecord } from '../utils/objects';

/** Queue file name inside the plugin folder. */
export const TRANSCRIPTION_QUEUE_FILE = 'transcription-queue.json';

/** On-disk format version, for future migrations. */
const QUEUE_VERSION = 1;

/** Debounce window for writing the queue file after a change. */
const SAVE_DEBOUNCE_MS = 500;

/**
 * What one queued recording is doing.
 *
 * Written to the queue file, so a value is renamed only with a migration. The
 * keys are declared in the order a run moves an entry through them, which
 * nothing reads: the only list of them is the membership check in
 * {@link isValidQueue}.
 */
export const QueueEntryState = {
	/** Queued and not started. */
	Waiting: 'waiting',
	/** Being transcribed right now. */
	Running: 'running',
	/** Transcribed. */
	Done: 'done',
	/** The run ended in an error, which the entry carries. */
	Failed: 'failed',
} as const;

/** The state of one queued recording (derived from {@link QueueEntryState}). */
export type QueueEntryState =
	(typeof QueueEntryState)[keyof typeof QueueEntryState];

/** One recording in the queue. */
export interface QueueEntry {
	/** Vault-relative path of the recording. */
	path: string;
	/** What it is doing. */
	state: QueueEntryState;
	/** What went wrong, for an entry that failed. */
	error?: string;
}

/** Shape of the queue file. */
export interface QueueFileShape {
	version: number;
	/** The entries, in the order they were queued. */
	entries: QueueEntry[];
	/** Whether the queue is paused; a paused queue starts nothing new. */
	paused: boolean;
}

/**
 * Whether a parsed value has the queue shape. A file that fails this is
 * discarded rather than migrated: a queue is losable, and re-queueing a
 * folder costs the user one action.
 * @param value - Parsed JSON value
 * @returns True for a structurally valid queue
 */
function isValidQueue(value: unknown): value is QueueFileShape {
	if (!isRecord(value)) {
		return false;
	}
	const candidate = value as Partial<QueueFileShape>;
	if (
		// Only the shape this version writes is read. A file stamped with a
		// later one is discarded rather than taken for this shape, which would
		// write it back stamped as this version and lose whatever the newer
		// one added; a migration for it hooks in here.
		candidate.version !== QUEUE_VERSION ||
		typeof candidate.paused !== 'boolean' ||
		!Array.isArray(candidate.entries)
	) {
		return false;
	}
	const states: readonly string[] = Object.values(QueueEntryState);
	return candidate.entries.every((entry: unknown) => {
		if (!isRecord(entry)) {
			return false;
		}
		const item = entry as Partial<QueueEntry>;
		return (
			typeof item.path === 'string' &&
			typeof item.state === 'string' &&
			states.includes(item.state)
		);
	});
}

/** A queue with nothing in it. */
function emptyQueue(): QueueFileShape {
	return { version: QUEUE_VERSION, entries: [], paused: false };
}

/**
 * The entries with each path kept once, the first occurrence winning so an
 * entry already carrying a state survives a path offered again.
 *
 * One path names one entry, and every operation on the queue depends on it:
 * {@link TranscriptionQueue.next} hands out the first entry still waiting
 * while {@link TranscriptionQueue.setState} moves the first entry with that
 * path, so a path present twice leaves a copy no state change can reach and a
 * drain that hands the same recording to a paid API for as long as it runs.
 * Applied at both doors into the queue, the one the plugin adds through and
 * the one a file on disk comes in through, so no caller has to remember it.
 * @param entries - Entries as offered
 * @returns The entries, one per path, in the order they were queued
 */
function uniqueByPath(entries: readonly QueueEntry[]): QueueEntry[] {
	const seen = new Set<string>();
	return entries.filter((entry) => {
		if (seen.has(entry.path)) {
			return false;
		}
		seen.add(entry.path);
		return true;
	});
}

/**
 * The recordings waiting to be transcribed, and what each is doing.
 */
export class TranscriptionQueue {
	/** In-memory state, loaded from disk on first use. */
	private state: QueueFileShape = emptyQueue();

	/** Whether the disk state has been read yet. */
	private loaded = false;

	/** Whether the plugin let go of the file, for whoever loads next. */
	private closed = false;

	/** The read in flight, so callers arriving during it share that one read. */
	private loading: Promise<void> | null = null;

	/** Serialized operation chain, which never rejects. */
	private chain: Promise<void> = Promise.resolve();

	/**
	 * The coalesced write. Several changes in a row cost one write, which is
	 * what keeps a queue that moves per recording from rewriting the file on
	 * every state change.
	 *
	 * resetTimer is off, so the wait is anchored on the first change of a
	 * burst rather than the last: a queue that keeps moving is still written
	 * every half second instead of postponing its write for as long as
	 * anything is happening. With it on, a drain that changes an entry more
	 * often than twice a second would never be written until it went quiet.
	 *
	 * The wait is a timer of its own rather than a sleep inside the write
	 * chain, so {@link TranscriptionQueue.flush} can call it off. Held in the
	 * chain it blocked everything behind it, including the flush that unload
	 * depends on.
	 */
	private readonly writeSoon = debounce(
		() => {
			void this.enqueue(() => this.write());
		},
		SAVE_DEBOUNCE_MS,
		false,
	);

	/** Changes made so far, and how many of them are on disk. */
	private changes = 0;
	private writtenChanges = 0;

	/** Told whenever the queue changes, so a view can redraw. */
	private readonly listeners = new Set<() => void>();

	/**
	 * @param queuePath - Vault-relative queue file path, or null when the
	 *   plugin folder is unknown, in which case the queue is memory-only
	 * @param app - The Obsidian App instance
	 */
	constructor(
		private readonly queuePath: string | null,
		private readonly app: App,
	) {}

	/**
	 * Reads the queue from disk, once.
	 *
	 * A caller arriving while the read is in flight waits for that same read
	 * rather than being told the queue is already loaded. Marking it loaded
	 * before the disk had answered let the second caller straight through to
	 * an empty queue, and the recordings it added were then overwritten by the
	 * file the first caller was still waiting for - a folder queued at startup
	 * silently vanishing.
	 */
	async load(): Promise<void> {
		if (this.loaded) {
			return;
		}
		this.loading ??= this.readFromDisk();
		await this.loading;
	}

	/**
	 * Reads the queue file into memory. A missing file is an empty queue; a
	 * file that is not a queue is discarded with a warning, because a queue is
	 * losable and re-queueing costs one action.
	 */
	private async readFromDisk(): Promise<void> {
		try {
			if (
				!this.queuePath ||
				!(await this.app.vault.adapter.exists(this.queuePath))
			) {
				return;
			}
			const parsed: unknown = JSON.parse(
				await this.app.vault.adapter.read(this.queuePath),
			);
			if (isValidQueue(parsed)) {
				this.state = {
					...parsed,
					entries: uniqueByPath(parsed.entries),
				};
				return;
			}
			console.warn(
				`${PLUGIN_LOG_PREFIX} The transcription queue file is not a queue this version reads; starting empty.`,
			);
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to read the transcription queue:`,
				error,
			);
		} finally {
			// Set here rather than on the way in, so "loaded" means the disk
			// has answered and not merely that someone asked.
			this.loaded = true;
			this.loading = null;
		}
	}

	/** A snapshot of the queue, safe to render. */
	entries(): QueueEntry[] {
		return this.state.entries.map((entry) => ({ ...entry }));
	}

	/** Whether the queue is paused. */
	isPaused(): boolean {
		return this.state.paused;
	}

	/** The next recording to transcribe, or null while there is none. */
	next(): QueueEntry | null {
		if (this.state.paused) {
			return null;
		}
		return (
			this.state.entries.find(
				(entry) => entry.state === QueueEntryState.Waiting,
			) ?? null
		);
	}

	/**
	 * How many recordings a run of this queue would still transcribe.
	 *
	 * What the queue costs is counted from these and not from every entry it
	 * holds: an entry that is done or failed has already had whatever it cost
	 * spent on it, and pricing the whole list tells the user a drained queue
	 * is about to charge them again for work that is finished.
	 * @returns Entries still waiting or in flight
	 */
	pendingCount(): number {
		return this.state.entries.filter(
			(entry) =>
				entry.state === QueueEntryState.Waiting ||
				entry.state === QueueEntryState.Running,
		).length;
	}

	/**
	 * Whether anything is left to do. What decides that a queue resumed after
	 * a restart still has work, and what a view asks before offering to run.
	 */
	hasWork(): boolean {
		return this.pendingCount() > 0;
	}

	/**
	 * Adds recordings to the queue, keeping one entry per path: a recording
	 * already queued is left as it is, and a path offered twice in the same
	 * call arrives once. Either way a second entry would transcribe the
	 * recording again and bill for it again.
	 * @param paths - Vault-relative recording paths
	 * @returns How many were added
	 */
	add(paths: readonly string[]): number {
		const before = this.state.entries.length;
		this.state.entries = uniqueByPath([
			...this.state.entries,
			...paths.map((path): QueueEntry => ({
				path,
				state: QueueEntryState.Waiting,
			})),
		]);
		this.changed();
		return this.state.entries.length - before;
	}

	/**
	 * Records what one entry is doing.
	 * @param path - Vault-relative recording path
	 * @param state - What it is doing now
	 * @param error - What went wrong, for an entry that failed
	 */
	setState(path: string, state: QueueEntryState, error?: string): void {
		const entry = this.state.entries.find((item) => item.path === path);
		if (!entry) {
			return;
		}
		entry.state = state;
		if (error) {
			entry.error = error;
		} else {
			delete entry.error;
		}
		this.changed();
	}

	/**
	 * Pauses or resumes the queue. A paused queue lets the recording already
	 * running finish and starts nothing after it.
	 * @param paused - Whether to pause
	 */
	setPaused(paused: boolean): void {
		this.state.paused = paused;
		this.changed();
	}

	/**
	 * Removes one entry. A recording already running is left alone: stopping
	 * it is the run's own business, and dropping the entry would lose the
	 * record of what it is doing.
	 * @param path - Vault-relative recording path
	 * @returns True when an entry was removed
	 */
	remove(path: string): boolean {
		const index = this.state.entries.findIndex(
			(entry) =>
				entry.path === path && entry.state !== QueueEntryState.Running,
		);
		if (index < 0) {
			return false;
		}
		this.state.entries.splice(index, 1);
		this.changed();
		return true;
	}

	/** Empties the queue, leaving anything currently running in place. */
	clear(): void {
		this.state.entries = this.state.entries.filter(
			(entry) => entry.state === QueueEntryState.Running,
		);
		this.changed();
	}

	/**
	 * Marks whatever was running as waiting again. Called on load: a run that
	 * was in flight when Obsidian closed did not finish, and leaving it as
	 * running would strand the queue behind an entry nothing will complete.
	 */
	requeueInterrupted(): void {
		let changed = false;
		for (const entry of this.state.entries) {
			if (entry.state === QueueEntryState.Running) {
				entry.state = QueueEntryState.Waiting;
				changed = true;
			}
		}
		if (changed) {
			this.changed();
		}
	}

	/**
	 * Subscribes to changes, so a view redraws when the queue moves.
	 * @param listener - Told after every change
	 * @returns Unsubscribes
	 */
	subscribe(listener: () => void): () => void {
		this.listeners.add(listener);
		return () => {
			this.listeners.delete(listener);
		};
	}

	/**
	 * Writes the queue a last time, for plugin unload, and writes nothing
	 * after it. A queue dialog left open can still change this queue, and by
	 * then another instance of the plugin may own the file.
	 */
	async close(): Promise<void> {
		this.closed = true;
		await this.flush();
	}

	/**
	 * Writes any pending change now.
	 *
	 * The debounce is cancelled rather than waited out. This call is the write
	 * that timer was going to make, and unload has no half-second to spare:
	 * the timer used to sit inside the same serialized chain, so a flush
	 * queued behind it and the last change a user made before quitting came
	 * back next session as if it had never happened.
	 */
	async flush(): Promise<void> {
		// Cancelled rather than run(): run() would write only when a change
		// is pending, and a flush writes whatever the queue holds either way.
		this.writeSoon.cancel();
		await this.enqueue(() => this.write());
	}

	/**
	 * Writes a pending change now, for the app closing.
	 * @returns Settles once it is written, or null when nothing is pending
	 */
	pendingFlush(): Promise<void> | null {
		return this.changes === this.writtenChanges ? null : this.flush();
	}

	/** Tells the listeners and schedules a write. */
	private changed(): void {
		for (const listener of this.listeners) {
			listener();
		}
		this.scheduleWrite();
	}

	/**
	 * Queues one coalesced write (see {@link TranscriptionQueue.writeSoon}),
	 * unless the queue is memory-only and there is nowhere to write it, or it
	 * was closed.
	 */
	private scheduleWrite(): void {
		if (!this.queuePath || this.closed) {
			return;
		}
		this.changes += 1;
		this.writeSoon();
	}

	/**
	 * Writes the queue, warning rather than throwing on failure. A queue the
	 * disk has not answered for yet is empty in memory only, so writing it
	 * would erase what a previous session left.
	 */
	private async write(): Promise<void> {
		if (!this.queuePath || !this.loaded) {
			return;
		}

		const upTo = this.changes;
		try {
			await this.app.vault.adapter.write(
				this.queuePath,
				JSON.stringify(this.state),
			);
			this.writtenChanges = upTo;
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to write the transcription queue:`,
				error,
			);
		}
	}

	/**
	 * Runs one task behind any in-flight one, so two writes never interleave.
	 * A failure is contained so the chain stays usable.
	 * @param task - The task to queue
	 * @returns Resolves when the task has run
	 */
	private enqueue(task: () => Promise<void>): Promise<void> {
		this.chain = this.chain.then(task).catch((error: unknown) => {
			console.warn(
				`${PLUGIN_LOG_PREFIX} A transcription queue write failed:`,
				error,
			);
		});
		return this.chain;
	}
}
