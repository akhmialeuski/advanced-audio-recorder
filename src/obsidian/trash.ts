/**
 * The one way the plugin sends a file to the trash.
 *
 * `FileManager.trashFile` reports a refused delete in two ways: it can reject,
 * and since Obsidian 1.15.1 it also resolves to `false` when the file could
 * not be moved to the system trash. A caller that only awaits it goes on as if
 * the file were gone, removes the links to it and says "Deleted". Here both
 * become a throw, so a line after the call can rely on the file being gone.
 * @module obsidian/trash
 */

import type { App, TFile } from 'obsidian';

/**
 * The app answered that a file it was asked to trash is still in the vault.
 * It has told the user so itself, in a notice, by the time this is thrown.
 */
export class FileNotTrashedError extends Error {
	/** @param path - Vault path of the file that stayed */
	constructor(public readonly path: string) {
		super(
			`${path} could not be moved to the trash and is still in the vault.`,
		);
		this.name = 'FileNotTrashedError';
	}
}

/**
 * Sends a file where the user's "Deleted files" preference says.
 * @param app - The Obsidian App instance
 * @param file - The file to trash
 * @throws FileNotTrashedError when the app answered that the file stayed, and
 *   whatever the app rejected with otherwise
 */
export async function moveToTrash(app: App, file: TFile): Promise<void> {
	// Compared with false, because the apps before 1.15.1 that the plugin
	// still supports answer undefined for a file they did trash.
	if ((await app.fileManager.trashFile(file)) === false) {
		throw new FileNotTrashedError(file.path);
	}
}
