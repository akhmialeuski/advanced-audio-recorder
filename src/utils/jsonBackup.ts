/**
 * The copy kept beside a JSON file of the plugin folder.
 *
 * One rule for every file kept this way: the file is written first and the
 * copy, with the same content, after it. A write cut short by a crash or a
 * full disk therefore damages one of the two and never both, and a reader that
 * finds the file missing or damaged falls back to the copy. What a missing or
 * an unreadable file means stays with the file's owner.
 * @module utils/jsonBackup
 */

import type { App } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';

/** What the copy's name adds to the name of its file. */
export const BACKUP_SUFFIX = '.bak';

/**
 * Reads and writes one backup copy.
 */
export class JsonBackup {
	/**
	 * @param app - The Obsidian App instance
	 * @param subject - What the file holds, for the log
	 * @param resolvePath - Vault path of the copy, null while the plugin
	 *   folder is unknown and there is nowhere to keep one
	 */
	constructor(
		private readonly app: App,
		private readonly subject: string,
		private readonly resolvePath: () => string | null,
	) {}

	/**
	 * Reads and parses the copy.
	 * @returns The parsed content, or undefined when the copy is missing or
	 * unreadable
	 */
	async read(): Promise<unknown> {
		try {
			return await this.readUnlessLocked();
		} catch {
			return undefined;
		}
	}

	/**
	 * Reads and parses the copy, for a caller that must not take a file it
	 * cannot get at for one that is missing or damaged.
	 * @returns The parsed content, or undefined when there is no file or its
	 *   text is no JSON
	 * @throws When the file is there and cannot be read
	 */
	async readUnlessLocked(): Promise<unknown> {
		const path = this.resolvePath();
		if (!path || !(await this.app.vault.adapter.exists(path))) {
			return undefined;
		}

		const text = await this.app.vault.adapter.read(path);
		try {
			return JSON.parse(text) as unknown;
		} catch {
			return undefined;
		}
	}

	/**
	 * Writes the copy, once its file is written. A failure is only logged: the
	 * file itself is on disk, and the copy must not fail the save it follows.
	 * @param content - What the file was just written with
	 * @returns Whether the copy was written, for a caller that goes by it
	 */
	async write(content: unknown): Promise<boolean> {
		const path = this.resolvePath();
		if (!path) {
			return false;
		}

		try {
			await this.app.vault.adapter.write(path, JSON.stringify(content));
			return true;
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to write ${this.subject} backup:`,
				error,
			);
			return false;
		}
	}

	/**
	 * Removes the copy, before its file is removed: a copy that outlived the
	 * file would bring back what the removal ended. Rejects when it stays.
	 */
	async remove(): Promise<void> {
		const path = this.resolvePath();
		if (path && (await this.app.vault.adapter.exists(path))) {
			await this.app.vault.adapter.remove(path);
		}
	}
}
