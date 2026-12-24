/**
 * The settings file: data.json in the plugin folder and the backup beside it.
 *
 * Everything that decides what those files say is here: reading them, telling
 * a missing file from an unreadable one, completing what was read into whole
 * settings, moving keys out of them, writing them, and refusing to write after
 * a read that failed. The plugin holds the settings and tells its subsystems
 * about them; it does not touch the files.
 * @module settings/SettingsFile
 */

import { Notice } from 'obsidian';
import type { App } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { ACCOUNTS, type AccountId } from '../providers/providers';
import { isJson } from '../utils/json';
import { delay } from '../utils/TimeUtils';
import {
	ApiKeyMigration,
	keychainDeviceId,
	resolveApiKeys,
} from './apiKeySecrets';
import type { AudioRecorderSettings } from './settingsSchema';
import { mergeSettingsAsync, serializeSettings } from './settingsSerialization';

/** Delay before retrying a failed settings read, in milliseconds. */
const SETTINGS_READ_RETRY_DELAY_MS = 250;

/** Settings file name used by Obsidian's loadData/saveData. */
const SETTINGS_DATA_FILE = 'data.json';

/** Backup file name for settings, stored next to data.json. */
const SETTINGS_BACKUP_FILE = 'data.json.bak';

/**
 * Result of reading the stored settings from disk.
 */
interface StoredSettingsReadResult {
	/**
	 * Stored settings, null when no settings exist on disk, or
	 * undefined when no readable settings source is available.
	 */
	data: Partial<AudioRecorderSettings> | null | undefined;
	/**
	 * True when data.json is missing and the settings were recovered
	 * from the backup file: the caller persists them so data.json is
	 * recreated and the backup stops being the only copy on disk.
	 */
	restoredFromBackup: boolean;
	/**
	 * True when a settings file exists on disk but could not be
	 * read: saving stays blocked so the possibly intact (and
	 * possibly newer) stored settings are never overwritten by
	 * values derived from this session's fallback.
	 */
	blockSaving: boolean;
}

/** What the settings file needs from the plugin that owns it. */
export interface SettingsFileDeps {
	readonly app: App;
	/** Vault path of a file in the plugin folder, null when it is unknown. */
	readonly resolvePath: (fileName: string) => string | null;
	/** Obsidian's reader of data.json. */
	readonly loadData: () => Promise<unknown>;
	/** Obsidian's writer of data.json. */
	readonly saveData: (data: unknown) => Promise<void>;
	/** The live settings, asked per use because a load replaces them. */
	readonly getSettings: () => AudioRecorderSettings;
	/** Puts loaded settings in the place of the live ones. */
	readonly setSettings: (settings: AudioRecorderSettings) => void;
	/** Whether the plugin was unloaded, so that nothing is written after it. */
	readonly isUnloaded: () => boolean;
}

/**
 * Reads and writes the stored settings.
 */
export class SettingsFile {
	/**
	 * True when data.json exists on disk but could not be read at load
	 * time. While set, {@link SettingsFile.write} refuses to write so the
	 * possibly intact file is never overwritten with defaults.
	 */
	private loadFailed = false;
	/**
	 * True once settings have been assigned at least once. Lets a
	 * failed reload keep the current in-memory settings instead of
	 * replacing them with defaults.
	 */
	private initialized = false;
	/**
	 * Moves plain-text API keys into Obsidian's keychain. Kept for the life of
	 * the plugin, because it remembers which secrets this instance wrote, and
	 * a later load in the same session must not take those as confirmed.
	 */
	private readonly keyMigration: ApiKeyMigration;
	/** Settles when the last load or write has, however it ended. */
	private lastJob: Promise<unknown> = Promise.resolve();

	/**
	 * @param deps - The plugin's side of the file
	 */
	constructor(private readonly deps: SettingsFileDeps) {
		this.keyMigration = new ApiKeyMigration(
			deps.app.secretStorage,
			keychainDeviceId(deps.app),
		);
	}

	/**
	 * Loads the settings from disk and hands them to the plugin.
	 * Distinguishes "data.json is missing" (first install, defaults are
	 * correct) from "data.json exists but could not be read" (transient
	 * file lock during a plugin update, truncated file): the latter
	 * keeps the session on the backup copy or defaults in memory and
	 * blocks saving, so the stored settings are never overwritten by
	 * the fallback. The two
	 * cases are told apart by an explicit adapter.exists() check, not
	 * by the loadData() return value: loadData() maps a missing file
	 * to null only when the failed read carries an ENOENT error code,
	 * and on some filesystems the read fails with a different code.
	 *
	 * A write asked for meanwhile waits, and then writes the settings that
	 * arrived. Written during the load, the settings being replaced would
	 * overwrite the file they are replaced from.
	 */
	load(): Promise<void> {
		return this.inTurn(() => this.readIntoPlugin());
	}

	/**
	 * Runs a load or a write once every one asked for before it has ended.
	 * Nothing inside a job may ask for a turn of its own, because it would wait
	 * for itself.
	 * @param job - The load or the write
	 * @returns What the job answers, or its failure
	 */
	private inTurn<T>(job: () => Promise<T>): Promise<T> {
		const turn = this.lastJob.then(job);
		this.lastJob = turn.catch(() => undefined);
		return turn;
	}

	/** Reads the stored settings and puts them in the place of the live ones. */
	private async readIntoPlugin(): Promise<void> {
		const { data, restoredFromBackup, blockSaving } =
			await this.readStoredSettings();
		if (this.deps.isUnloaded()) {
			// Another instance may own the files by now, and nobody is left to
			// read what a notice says about this one.
			this.abandonLoad();
			return;
		}

		if (blockSaving) {
			await this.adoptUnsavableSettings(data);
			return;
		}

		// Null, not an empty object, for a new install: see mergeSettings.
		const settings = await mergeSettingsAsync(data ?? null);
		// The merge asks the system for the default input device, which can wait
		// on a microphone prompt for as long as the user leaves it open.
		if (this.deps.isUnloaded()) {
			this.abandonLoad();
			return;
		}

		// Before the settings are live. Putting them in place writes typed
		// edits back, and a save started there, like a change in the keychain,
		// resolves the live keys: a plain-text key that is not in the keychain
		// yet would be emptied.
		const migration = this.keyMigration.migrate(settings);
		resolveApiKeys(settings, this.deps.app.secretStorage);

		this.loadFailed = false;
		this.deps.setSettings(settings);
		this.initialized = true;

		// After a refused write the backup may be the only whole copy on disk,
		// so it is not written over.
		if (!restoredFromBackup || (await this.recreateDataFile())) {
			await this.settleLoadedSettings(migration);
		}
	}

	/**
	 * Ends a load whose plugin was unloaded meanwhile. The live settings are
	 * still the ones the load was to replace, so a write waiting behind it is
	 * refused rather than let over the file that was just read.
	 */
	private abandonLoad(): void {
		this.loadFailed = true;
	}

	/**
	 * Completes a restore from the backup: recreates the missing data.json
	 * right away instead of leaving the backup as the only copy until the user
	 * happens to change a setting. The plugin's own save is not usable here:
	 * the first load runs before the subsystems that save reports to are built.
	 * @returns Whether data.json was written
	 */
	private async recreateDataFile(): Promise<boolean> {
		new Notice('Settings were restored from the backup file.');

		return this.tryWriteLoadedSettings(
			'The settings restored from the backup could not be written to data.json; the restore is retried on the next load:',
		);
	}

	/**
	 * Writes what loading the settings changed about them, then the backup.
	 *
	 * After the restore's own write rather than instead of it: a backup written
	 * by an earlier version holds the keys in plain text too, and the move is
	 * announced only by the write that records it.
	 * @param migration - What the move of the API keys changed
	 */
	private async settleLoadedSettings(
		migration: ReturnType<ApiKeyMigration['migrate']>,
	): Promise<void> {
		if (
			migration.changed &&
			!(await this.persistApiKeyMigration(migration.linked))
		) {
			// Whatever the refused write left of data.json, the backup may be
			// the only whole copy now.
			return;
		}

		await this.writeBackup();
	}

	/**
	 * Settles on what the session runs on when a settings file exists on disk
	 * and could not be read, with saving blocked and the user told why.
	 * @param data - The backup's settings, when it could be read
	 */
	private async adoptUnsavableSettings(
		data: StoredSettingsReadResult['data'],
	): Promise<void> {
		this.loadFailed = true;

		// A readable backup keeps the session usable on the
		// initial load; a failed reload keeps the current
		// in-memory settings (external change while the file is
		// locked). Saving stays blocked either way so the possibly
		// intact and possibly newer stored settings are never
		// overwritten by this session.
		const backupApplies =
			!this.initialized && data !== undefined && data !== null;

		new Notice(
			backupApplies
				? 'Advanced Audio Recorder: the settings file could not ' +
						'be read. Settings from the backup file are used ' +
						'for this session, and saving is disabled to ' +
						'protect the stored file. Restart Obsidian to ' +
						'recover.'
				: 'Advanced Audio Recorder: the settings file could not ' +
						'be read. Settings stored on disk are untouched, ' +
						'and saving is disabled to protect them. Restart ' +
						'Obsidian to recover.',
		);

		if (backupApplies) {
			this.deps.setSettings(await mergeSettingsAsync(data));
		} else if (!this.initialized) {
			this.deps.setSettings(await mergeSettingsAsync({}));
		}

		// Resolved but not migrated: a key moved into the keychain is only
		// out of data.json once data.json is written, and nothing may be
		// written this session.
		resolveApiKeys(this.deps.getSettings(), this.deps.app.secretStorage);
		this.initialized = true;
	}

	/**
	 * Writes data.json as part of loading the settings. A failed write is not a
	 * failed load: the settings are in memory and whatever was on disk still
	 * is, so the plugin comes up and the next load does the write again.
	 * @param failure - What the log says when the write fails
	 * @returns Whether data.json was written
	 */
	private async tryWriteLoadedSettings(failure: string): Promise<boolean> {
		try {
			await this.writeDataFile();
			return true;
		} catch (error) {
			console.warn(`${PLUGIN_LOG_PREFIX} ${failure}`, error);
			return false;
		}
	}

	/**
	 * Writes the live settings to data.json and proves that they are there.
	 *
	 * Every write of data.json goes through here. Obsidian catches a failed
	 * write itself and saveData() resolves all the same, on a full disk after
	 * truncating the file, so only the file read back shows what became of it.
	 * Called inside a turn (see {@link SettingsFile.inTurn}), because a second
	 * write landing between a write and its reading back would read as a
	 * failure of the first.
	 * @throws When data.json does not hold the settings afterwards
	 */
	private async writeDataFile(): Promise<void> {
		const settings = serializeSettings(this.deps.getSettings());
		// Taken before the write: the copy shares its profiles with the live
		// settings, which can change while the disk answers.
		const written = JSON.stringify(settings);
		await this.deps.saveData(settings);

		const stored = await this.tryLoadData();
		if (JSON.stringify(stored) !== written) {
			await this.removeCutOffDataFile();
			throw new Error(
				'data.json does not hold the settings written to it',
			);
		}
	}

	/**
	 * Removes a data.json that a failed write cut off. The next load takes a
	 * data.json that exists and cannot be read for a locked one, and blocks
	 * saving instead of restoring the backup. Only text that was read and is no
	 * JSON is removed, and only while the backup is whole: a locked file, and
	 * one that somebody else wrote meanwhile, such as sync, stay.
	 */
	private async removeCutOffDataFile(): Promise<void> {
		const path = this.deps.resolvePath(SETTINGS_DATA_FILE);
		if (!path || !(await this.readSettingsBackup())) {
			return;
		}

		const { adapter } = this.deps.app.vault;
		try {
			if (!isJson(await adapter.read(path))) {
				await adapter.remove(path);
			}
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} The unfinished data.json could not be removed:`,
				error,
			);
		}
	}

	/**
	 * Writes data.json right after a migration changed what it holds: the
	 * links of keys just moved into the keychain, or the removal of a
	 * plain-text copy a later start confirmed is no longer needed. The backup
	 * written after this follows it the same way.
	 *
	 * A failed write is not a failed load. The secrets are in the keychain and
	 * the settings in memory link them, while data.json still holds what it
	 * held; the next load finds the same keys, links the secrets that already
	 * hold them instead of creating new ones, and writes again. Nothing is
	 * announced until a write has succeeded, so the notice never claims a move
	 * that the file on disk does not show.
	 * @param linked - The accounts linked to a secret by this load
	 * @returns Whether data.json was written
	 */
	private async persistApiKeyMigration(
		linked: AccountId[],
	): Promise<boolean> {
		const written = await this.tryWriteLoadedSettings(
			"The API keys were copied to Obsidian's keychain, but data.json could not be written; the move is retried on the next load:",
		);
		if (!written || linked.length === 0) {
			return written;
		}

		const names = linked.map((id) => ACCOUNTS[id].keyFieldName);
		new Notice(
			`Advanced Audio Recorder: ${names.join(', ')} ${names.length === 1 ? 'was' : 'were'} copied into Obsidian's keychain (Settings > Keychain). ` +
				"The plain-text copy in the plugin's data.json is removed the next time Obsidian starts on this device and finds the key there. " +
				'Secrets are kept on each device, and on the desktop in each vault, and are not synced, so enter the key once on your other devices and vaults.',
			0,
		);
		return true;
	}

	/**
	 * Whether data.json exists on disk and could not be read. While it does,
	 * nothing may be written: the file can be intact, and newer than what this
	 * session runs on.
	 */
	get savingBlocked(): boolean {
		return this.loadFailed;
	}

	/**
	 * Writes the live settings to data.json, then to the backup.
	 *
	 * Waits for a load under way, and does nothing while saving is blocked,
	 * which that load may only now have found out. The refusal is held here, beside
	 * the reason for it, so no caller can overwrite the file by not asking;
	 * telling the user is left to the caller, which knows what was saved.
	 * @returns Whether data.json was written
	 * @throws When data.json does not hold the settings afterwards
	 */
	write(): Promise<boolean> {
		return this.inTurn(async () => {
			if (this.loadFailed) {
				return false;
			}

			await this.writeDataFile();
			// Only after a data.json known to be whole: until then the backup
			// can be the last good copy.
			await this.writeBackup();
			return true;
		});
	}

	/**
	 * Drops the plain-text copy of every key whose secret was deleted before
	 * its move was confirmed. Not while saving is blocked: nothing on disk can
	 * change then, and the copy stays until a session that can write.
	 * @returns Whether the settings changed and have to be written
	 */
	forgetDeletedKeyMoves(): boolean {
		return (
			!this.loadFailed &&
			this.keyMigration.forgetDeletedMoves(this.deps.getSettings())
		);
	}

	/**
	 * Reads settings from disk. loadData() reports a missing data.json
	 * as null only when the underlying read fails with an ENOENT error
	 * code; other filesystems surface a different code for the same
	 * condition and loadData() then returns undefined, exactly like a
	 * corrupt or locked file. The adapter's exists() check is therefore
	 * the only reliable discriminator between "file missing" and "file
	 * exists but could not be read". A failed read of an existing file
	 * is retried once, then the backup file is tried. The same
	 * missing-vs-unreadable distinction applies to the backup itself:
	 * when data.json is missing, the backup is the only copy of the
	 * settings, so a backup that exists but cannot be read blocks
	 * saving instead of being overwritten with defaults.
	 * @returns Read result: stored settings, null when no settings
	 * exist on disk, or undefined when stored settings could not be
	 * read; blockSaving is set whenever an existing settings file
	 * could not be read
	 */
	private async readStoredSettings(): Promise<StoredSettingsReadResult> {
		let data = await this.tryLoadData();
		if (data !== undefined && data !== null) {
			return { data, restoredFromBackup: false, blockSaving: false };
		}

		if (!(await this.pluginFileExists(SETTINGS_DATA_FILE))) {
			if (!(await this.pluginFileExists(SETTINGS_BACKUP_FILE))) {
				// First install: no settings anywhere, defaults apply
				// and saving stays enabled so data.json gets created
				// on the next change
				return {
					data: null,
					restoredFromBackup: false,
					blockSaving: false,
				};
			}

			// Missing data.json with a backup present: restore the
			// lost settings and have the caller persist them. An
			// unreadable backup is the only remaining copy of the
			// settings, so it blocks saving instead.
			const backup = await this.readSettingsBackup();
			return {
				data: backup,
				restoredFromBackup: backup !== undefined,
				blockSaving: backup === undefined,
			};
		}

		await delay(SETTINGS_READ_RETRY_DELAY_MS);
		data = await this.tryLoadData();
		if (data !== undefined && data !== null) {
			return { data, restoredFromBackup: false, blockSaving: false };
		}

		// data.json exists but is unreadable: a readable backup keeps
		// the session usable in memory, while saving stays blocked so
		// the possibly newer data.json is never overwritten with
		// backup-derived values
		return {
			data: await this.readSettingsBackup(),
			restoredFromBackup: false,
			blockSaving: true,
		};
	}

	/**
	 * Calls loadData() and maps a rejected read to undefined. The
	 * current Obsidian implementation never rejects (read and parse
	 * failures are caught internally and reported as undefined), but
	 * that behavior is undocumented; mapping a rejection to the
	 * failed-read result keeps the missing-vs-unreadable
	 * discrimination independent of Obsidian internals.
	 * @returns Stored settings, null for a missing file, or undefined
	 * when the read failed
	 */
	private async tryLoadData(): Promise<
		Partial<AudioRecorderSettings> | null | undefined
	> {
		try {
			return (await this.deps.loadData()) as
				Partial<AudioRecorderSettings> | null | undefined;
		} catch {
			return undefined;
		}
	}

	/**
	 * Checks whether a file in the plugin folder is present on disk.
	 * @param fileName - File name inside the plugin folder
	 * @returns True when the file exists, or when its existence cannot
	 * be determined: the protective assumption treats an unverifiable
	 * file as present so it is never overwritten while possibly intact
	 */
	private async pluginFileExists(fileName: string): Promise<boolean> {
		const filePath = this.deps.resolvePath(fileName);
		if (!filePath) {
			return false;
		}
		try {
			return await this.deps.app.vault.adapter.exists(filePath);
		} catch {
			return true;
		}
	}

	/**
	 * Reads and parses the settings backup file written on every
	 * successful load and save. User-facing messaging is left to the
	 * callers, which know whether the backup replaces a missing
	 * data.json or only carries the session over an unreadable one.
	 * @returns Parsed backup settings, or undefined when the backup is
	 * missing or unreadable
	 */
	private async readSettingsBackup(): Promise<
		Partial<AudioRecorderSettings> | undefined
	> {
		const backupPath = this.getSettingsBackupPath();
		if (!backupPath) {
			return undefined;
		}
		try {
			const raw = await this.deps.app.vault.adapter.read(backupPath);
			return JSON.parse(raw) as Partial<AudioRecorderSettings>;
		} catch {
			return undefined;
		}
	}

	/**
	 * Writes the current settings to the backup file next to data.json.
	 * Failures only log a warning: the backup is a best-effort recovery
	 * source and must not break loading or saving.
	 */
	private async writeBackup(): Promise<void> {
		const backupPath = this.getSettingsBackupPath();
		if (!backupPath) {
			return;
		}

		try {
			await this.deps.app.vault.adapter.write(
				backupPath,
				JSON.stringify(serializeSettings(this.deps.getSettings())),
			);
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to write settings backup:`,
				error,
			);
		}
	}

	/**
	 * Resolves the vault-relative path of the settings backup file.
	 * @returns Backup path, or null when the plugin directory is unknown
	 */
	private getSettingsBackupPath(): string | null {
		return this.deps.resolvePath(SETTINGS_BACKUP_FILE);
	}
}
