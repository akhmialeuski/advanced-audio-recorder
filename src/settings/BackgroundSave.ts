/**
 * Saves of the settings that nobody waits for: a switch flipped, text typed, a
 * choice a dialog remembers. Whoever started one has no way to say that it
 * failed, so this does.
 *
 * A disk that refuses one save refuses the next, and a text field saves at
 * every pause of the typing. The user is told once, and again only after a
 * save went through in between.
 * @module settings/BackgroundSave
 */

import { Notice } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { errorMessage } from '../errors';

/** Why nothing is written after a settings file that could not be read. */
export const SAVING_BLOCKED_NOTICE =
	'Settings were not loaded correctly; changes are not saved ' +
	'to protect your stored settings. Restart Obsidian.';

/**
 * Runs saves in the background and reports the ones that fail.
 */
export class BackgroundSave {
	/** Whether the user was told since a save last went through. */
	private told = false;

	/**
	 * @param save - Saves the settings; answers false when saving is blocked,
	 *   and rejects when the write failed
	 */
	constructor(private readonly save: () => Promise<boolean>) {}

	/**
	 * Saves the settings. Never rejects, so the caller can drop the promise,
	 * or wait for it to know that the save has ended.
	 */
	async run(): Promise<void> {
		try {
			if (!(await this.save())) {
				this.tellOnce(SAVING_BLOCKED_NOTICE);
			}
		} catch (error) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Saving the settings failed:`,
				error,
			);
			this.tellOnce(
				`Advanced Audio Recorder: the settings could not be saved: ${errorMessage(error)}. ` +
					'Your changes apply until Obsidian closes and are saved with the next change that can be.',
			);
		}
	}

	/**
	 * Notes that the settings reached the disk, by a background save or by one
	 * somebody waited for, so the next failure is news again.
	 */
	saved(): void {
		this.told = false;
	}

	private tellOnce(message: string): void {
		if (!this.told) {
			this.told = true;
			new Notice(message);
		}
	}
}
