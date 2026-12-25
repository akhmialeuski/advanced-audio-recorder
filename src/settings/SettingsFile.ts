/**
 * The settings file: data.json in the plugin folder and the backup beside it.
 *
 * A third file can be there. Obsidian 1.15.1 and later rename a data.json they
 * find where a plugin is being installed to data.json.bak, because it can come
 * from somebody else's vault. The plugin kept its own backup under that name
 * once, and must never again take the one for the other: settings Obsidian set
 * aside are only used after the user said so.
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
import { JsonBackup } from '../utils/jsonBackup';
import { isRecord } from '../utils/objects';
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
const SETTINGS_BACKUP_FILE = 'settings.backup.json';

/**
 * Where Obsidian puts a data.json it finds while installing the plugin, and
 * where versions up to 2.7.0 kept the backup.
 */
const SET_ASIDE_FILE = 'data.json.bak';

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
	/** The copy written on every successful load and save. */
	private readonly backup: JsonBackup;
	/** The file Obsidian sets settings aside in. */
	private readonly setAsideFile: JsonBackup;
	/** Found settings that wait for the user's word, see {@link SettingsFile.setAsideSettings}. */
	private setAside: Partial<AudioRecorderSettings> | null = null;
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
		this.backup = new JsonBackup(deps.app, 'settings', () =>
			deps.resolvePath(SETTINGS_BACKUP_FILE),
		);
		this.setAsideFile = new JsonBackup(deps.app, 'set-aside settings', () =>
			deps.resolvePath(SET_ASIDE_FILE),
		);
	}

	/**
	 * Settings that were in the plugin folder before the plugin was installed,
	 * or null. While there are any, the session runs on the defaults and the
	 * load has written nothing, so a start that ends without an answer leaves
	 * the question to the next one.
	 */
	get setAsideSettings(): Partial<AudioRecorderSettings> | null {
		return this.setAside;
	}

	/**
	 * Puts the settings that were set aside in the place of the defaults and
	 * writes them to data.json. Does nothing once a load found a data.json.
	 */
	importSetAside(): Promise<void> {
		return this.inTurn(async () => {
			const found = this.setAside;
			if (found) {
				this.setAside = null;
				await this.adoptStoredSettings(found, true);
			}
		});
	}

	/**
	 * Settles on the settings the session runs on. What was turned down stays
	 * in data.json.bak, also when it was read from the backup, which the next
	 * write replaces.
	 * @returns Resolves once the live settings may be written
	 */
	declineSetAside(): Promise<void> {
		return this.inTurn(async () => {
			const found = this.setAside;
			if (found) {
				this.setAside = null;
				await this.setAsideFile.write(found);
			}
		});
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
		await this.adoptStoredSettings(data ?? null, restoredFromBackup);
	}

	/**
	 * Completes stored settings, puts them in the place of the live ones and
	 * writes what that changed.
	 * @param data - The stored settings, null when there are none
	 * @param restoredFromBackup - Whether data.json is missing and has to be
	 *   written from them
	 */
	private async adoptStoredSettings(
		data: Partial<AudioRecorderSettings> | null,
		restoredFromBackup: boolean,
	): Promise<void> {
		const settings = await mergeSettingsAsync(data);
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

		// Not a word on disk before the user answered: a data.json or a backup
		// of the defaults would settle the question.
		if (this.setAside) {
			return;
		}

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
	 * JSON is removed, and only while the backup is whole or while settings
	 * that were set aside wait for an answer, when there was no data.json to
	 * lose: a locked file, and one that somebody else wrote meanwhile, such as
	 * sync, stay.
	 */
	private async removeCutOffDataFile(): Promise<void> {
		const path = this.deps.resolvePath(SETTINGS_DATA_FILE);
		if (!path || !(this.setAside ?? (await this.readSettingsBackup()))) {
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
		// Whatever is in the folder now decides, not what an earlier load saw.
		const settled = this.initialized && this.setAside === null;
		this.setAside = null;

		let data = await this.tryLoadData();
		if (data !== undefined && data !== null) {
			await this.adoptFormerBackup();
			return { data, restoredFromBackup: false, blockSaving: false };
		}

		if (!(await this.pluginFileExists(SETTINGS_DATA_FILE))) {
			return this.readWithoutDataFile(settled);
		}

		await this.adoptFormerBackup();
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
	 * Decides what a folder without data.json stands for.
	 *
	 * With nothing beside it, a first install. With the backup alone, a lost
	 * data.json, restored from it. With a data.json.bak, an install into a
	 * folder that held settings: Obsidian moved them there and left every other
	 * file, so a backup beside them came with the same folder and is not
	 * trusted either.
	 *
	 * The backup is the newer of the two whenever both are there, so it is what
	 * the user is offered. A backup that cannot be read may be the only copy of
	 * the settings, so it blocks saving.
	 * @param settled - Whether the settings of this session are already known
	 *   to be the user's, so that the backup is one this session wrote
	 * @returns The read result, with the found settings kept in
	 *   {@link SettingsFile.setAside} when the user has to be asked
	 */
	private async readWithoutDataFile(
		settled: boolean,
	): Promise<StoredSettingsReadResult> {
		const hasBackup = await this.pluginFileExists(SETTINGS_BACKUP_FILE);
		const backup = hasBackup ? await this.readSettingsBackup() : undefined;
		if (hasBackup && backup === undefined) {
			return {
				data: undefined,
				restoredFromBackup: false,
				blockSaving: true,
			};
		}

		if (!settled) {
			this.setAside = await this.findSetAside(backup);
		}
		if (this.setAside || backup === undefined) {
			return {
				data: null,
				restoredFromBackup: false,
				blockSaving: false,
			};
		}
		return { data: backup, restoredFromBackup: true, blockSaving: false };
	}

	/**
	 * Finds the settings the user has to be asked about.
	 * @param backup - What the backup holds, when there is one
	 * @returns The settings, or null when Obsidian set nothing usable aside
	 */
	private async findSetAside(
		backup: Partial<AudioRecorderSettings> | undefined,
	): Promise<Partial<AudioRecorderSettings> | null> {
		if (!(await this.pluginFileExists(SET_ASIDE_FILE))) {
			return null;
		}

		const content = backup ?? (await this.setAsideFile.read());
		return isRecord(content) ? content : null;
	}

	/**
	 * Moves the backup of a version up to 2.7.0 to its present name, once: a
	 * backup under that name ends it.
	 *
	 * Called only while data.json exists, which is what tells whose the
	 * data.json.bak is. The earlier versions wrote it beside a data.json, and
	 * Obsidian leaves none behind when it sets one aside. A plugin installed
	 * that way has a backup of its own by the time it has a data.json.
	 */
	private async adoptFormerBackup(): Promise<void> {
		const from = this.deps.resolvePath(SET_ASIDE_FILE);
		const to = this.deps.resolvePath(SETTINGS_BACKUP_FILE);
		if (
			!from ||
			!to ||
			(await this.pluginFileExists(SETTINGS_BACKUP_FILE)) ||
			!(await this.pluginFileExists(SET_ASIDE_FILE))
		) {
			return;
		}

		try {
			await this.deps.app.vault.adapter.rename(from, to);
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} The settings backup could not be renamed; the next load tries again:`,
				error,
			);
		}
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
	 * Reads the settings backup. User-facing messaging is left to the
	 * callers, which know whether the backup replaces a missing
	 * data.json or only carries the session over an unreadable one.
	 * @returns Parsed backup settings, or undefined when the backup is
	 * missing or unreadable
	 */
	private async readSettingsBackup(): Promise<
		Partial<AudioRecorderSettings> | undefined
	> {
		return (await this.backup.read()) as
			Partial<AudioRecorderSettings> | undefined;
	}

	/** Copies the current settings to the backup next to data.json. */
	private async writeBackup(): Promise<void> {
		await this.backup.write(serializeSettings(this.deps.getSettings()));
	}
}
