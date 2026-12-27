/**
 * What makes a settings backup this vault's own.
 * @module tests/helpers/ownBackup
 */

import { createHash } from 'crypto';
import type { App } from 'obsidian';

/**
 * Leaves the mark an earlier start left when it wrote the backup.
 * @param app - The app whose local storage holds it
 * @param text - The text of the backup
 */
export function markOwnBackup(app: App, text: string): void {
	app.saveLocalStorage(
		'advanced-audio-recorder-settings-known',
		createHash('sha256').update(text).digest('hex'),
	);
}
