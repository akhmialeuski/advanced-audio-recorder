/**
 * What this device knows about the settings files beside what they say.
 *
 * The files of the plugin folder cannot say whose they are: whoever made the
 * vault chose them. Obsidian's local storage belongs to one vault on one device
 * and does not travel with the vault, so what has to be trusted is kept there.
 * @module settings/settingsMarks
 */

import type { App } from 'obsidian';
import { isRecord } from '../utils/objects';
import { sha256OfJson } from '../utils/sha256';

/**
 * Key of the SHA-256 of the backup this vault wrote last on this device. Local
 * storage outlives the plugin folder, so it names the content and not just that
 * there was a backup once.
 */
const BACKUP_KNOWN_KEY = 'advanced-audio-recorder-settings-known';

/**
 * Key of a {@link FoundMark}, there while settings were found and the files do
 * not hold what was chosen yet. The app can end before they do.
 */
const FOUND_UNSETTLED_KEY = 'advanced-audio-recorder-settings-found';

/** How far the matter of found settings is. */
export const FoundMark = {
	/** Nothing was written, so a data.json that is there is somebody else's. */
	Unsettled: 'unsettled',
	/**
	 * This device is writing data.json. When the app ends meanwhile, the file
	 * is cut off, which looks like one that is locked.
	 */
	Writing: 'writing',
} as const;

/** Reads and writes the marks of the settings files. */
export class SettingsMarks {
	/**
	 * @param app - The app whose local storage holds them
	 */
	constructor(private readonly app: App) {}

	/**
	 * Whether found settings are not settled, in this session or since one that
	 * ended before the files held what was chosen. There is no data.json to lose
	 * then, and neither the backup nor data.json.bak may be used without a
	 * question.
	 */
	get foundUnsettled(): boolean {
		return this.app.loadLocalStorage(FOUND_UNSETTLED_KEY) !== null;
	}

	/** Whether a data.json that is cut off is one this device was writing. */
	get writingFound(): boolean {
		return (
			this.app.loadLocalStorage(FOUND_UNSETTLED_KEY) === FoundMark.Writing
		);
	}

	/**
	 * Notes how far the matter of found settings is.
	 * @param mark - How far it is
	 */
	noteFound(mark: (typeof FoundMark)[keyof typeof FoundMark]): void {
		this.app.saveLocalStorage(FOUND_UNSETTLED_KEY, mark);
	}

	/**
	 * Notes that the backup was written, which also settles found settings.
	 * @param digest - The SHA-256 of what it holds
	 */
	noteBackup(digest: string): void {
		this.app.saveLocalStorage(BACKUP_KNOWN_KEY, digest);
		this.app.saveLocalStorage(FOUND_UNSETTLED_KEY, null);
	}

	/**
	 * Tells whether the backup is the one this vault wrote last on this device.
	 * @param backup - What the backup holds, when there is one
	 * @returns False also when there is no backup
	 */
	async isOwnBackup(backup: unknown): Promise<boolean> {
		return (
			isRecord(backup) &&
			this.app.loadLocalStorage(BACKUP_KNOWN_KEY) ===
				(await sha256OfJson(backup))
		);
	}
}
