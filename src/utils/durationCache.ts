/**
 * Keeps the lengths of recordings that were read, one per version of a file.
 * Reading a length can mean ranged fetches of the container, so a surface
 * that draws the same recording again must not repeat it.
 * @module utils/durationCache
 */

import type { TFile } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';

/** Reads a recording's length in seconds, or null when it cannot. */
export type DurationReader = (file: TFile) => Promise<number | null>;

/** The length of one version of a file, as asked for. */
interface CachedDuration {
	readonly mtime: number;
	readonly seconds: Promise<number | null>;
}

/** The lengths asked for lately, by path. */
export class DurationCache {
	/** Oldest first, so the first key is the one to drop at the cap. */
	private readonly entries = new Map<string, CachedDuration>();

	/**
	 * @param reader - Reads a length the cache does not hold
	 * @param capacity - How many recordings to keep, at least one
	 */
	constructor(
		private readonly reader: DurationReader,
		private readonly capacity: number,
	) {}

	/**
	 * A recording's length, read once per version of the file.
	 * @param file - The recording
	 * @returns Its length in seconds, or null when it could not be read; the
	 *   promise never rejects
	 */
	read(file: TFile): Promise<number | null> {
		const { path } = file;
		const { mtime } = file.stat;
		const known = this.entries.get(path);
		if (known?.mtime === mtime) {
			return known.seconds;
		}

		const entry: CachedDuration = { mtime, seconds: this.ask(file) };
		this.entries.delete(path);
		this.entries.set(path, entry);
		this.dropOldest();

		void entry.seconds.then((seconds) => {
			// A failed read may be a passing one - a file synced in a moment
			// ago - so the next one to ask reads again.
			if (seconds === null && this.entries.get(path) === entry) {
				this.entries.delete(path);
			}
		});

		return entry.seconds;
	}

	/** Reads a length, a failure logged and answered as null. */
	private async ask(file: TFile): Promise<number | null> {
		try {
			return await this.reader(file);
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Could not read the length of ${file.path}:`,
				error,
			);
			return null;
		}
	}

	/** Drops the entry kept longest once there are too many. */
	private dropOldest(): void {
		if (this.entries.size > this.capacity) {
			for (const path of this.entries.keys()) {
				this.entries.delete(path);
				return;
			}
		}
	}
}
