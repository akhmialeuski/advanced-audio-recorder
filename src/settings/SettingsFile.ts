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
import { sha256OfJson } from '../utils/sha256';
import { delay } from '../utils/TimeUtils';
import {
	ApiKeyMigration,
	keychainDeviceId,
	resolveApiKeys,
} from './apiKeySecrets';
import type { AudioRecorderSettings } from './settingsSchema';
import { FoundMark, SettingsMarks } from './settingsMarks';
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

/** What the user said about found settings. */
const FoundAnswer = {
	Open: 'open',
	Imported: 'imported',
	Declined: 'declined',
} as const;

/** Settings of a folder without data.json that may be somebody else's. */
interface FoundSettings {
	readonly settings: Partial<AudioRecorderSettings>;
	/** Whether they were read from the backup, which the next write replaces. */
	readonly fromBackup: boolean;
	answer: (typeof FoundAnswer)[keyof typeof FoundAnswer];
}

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

/** What there is to go by when a file cannot be read and nothing replaces it. */
const UNREADABLE: StoredSettingsReadResult = {
	data: undefined,
	restoredFromBackup: false,
	blockSaving: true,
};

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
	/** What this device knows about the files. */
	private readonly marks: SettingsMarks;
	/** The file Obsidian sets settings aside in. */
	private readonly setAsideFile: JsonBackup;
	/**
	 * Found settings and what the user said about them. Kept after the answer
	 * until data.json holds what was chosen.
	 */
	private found: FoundSettings | null = null;
	/** Settles when the last load or write has, however it ended. */
	private lastJob: Promise<unknown> = Promise.resolve();

	/**
	 * @param deps - The plugin's side of the file
	 */
	constructor(private readonly deps: SettingsFileDeps) {
		this.marks = new SettingsMarks(deps.app);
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
	 * Found settings the user has to be asked about, or null. While there are
	 * any, the session runs on the defaults and nothing is written, by the load
	 * or by a save, so a start that ends without an answer leaves the question
	 * to the next one.
	 */
	get setAsideSettings(): Partial<AudioRecorderSettings> | null {
		return this.questionOpen && this.found ? this.found.settings : null;
	}

	/** Whether the user has not answered about found settings yet. */
	private get questionOpen(): boolean {
		return this.found?.answer === FoundAnswer.Open;
	}

	/**
	 * Puts the found settings in the place of the defaults and writes them to
	 * data.json. Found settings that cannot be completed are turned down.
	 * @returns False when there was nothing left to import, because a load
	 *   found a data.json meanwhile
	 * @throws When the found settings cannot be completed
	 */
	importSetAside(): Promise<boolean> {
		return this.inTurn(async () => {
			const { found } = this;
			if (!found || !this.questionOpen) {
				return false;
			}

			found.answer = FoundAnswer.Imported;
			try {
				await this.adoptStoredSettings(found.settings, true);
				return true;
			} catch (error) {
				found.answer = FoundAnswer.Open;
				await this.turnDown(found);
				throw error;
			}
		});
	}

	/**
	 * Settles on the settings the session runs on, which the next write puts on
	 * disk. What was turned down stays in data.json.bak.
	 * @returns False when the found settings could not be kept there. The
	 *   question stays open then: nothing is written over them, and the next
	 *   start asks again
	 */
	declineSetAside(): Promise<boolean> {
		return this.inTurn(async () => {
			const { found } = this;
			return !found || !this.questionOpen || this.turnDown(found);
		});
	}

	/**
	 * Records a no, once the found settings are where the next write of the
	 * backup does not reach them.
	 * @param found - The found settings
	 * @returns Whether they are kept, without which the question stays open
	 */
	private async turnDown(found: FoundSettings): Promise<boolean> {
		if (!(await this.keepInSetAsideFile(found))) {
			return false;
		}

		found.answer = FoundAnswer.Declined;
		return true;
	}

	/**
	 * Copies found settings to data.json.bak, unless that is where they are.
	 * @param found - The found settings
	 * @returns Whether data.json.bak holds them
	 */
	private async keepInSetAsideFile(found: FoundSettings): Promise<boolean> {
		return (
			!found.fromBackup || (await this.setAsideFile.write(found.settings))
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
		if (this.questionOpen) {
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
	 * Completes a restore from the backup or an import: recreates the missing data.json
	 * right away instead of leaving the backup as the only copy until the user
	 * happens to change a setting. The plugin's own save is not usable here:
	 * the first load runs before the subsystems that save reports to are built.
	 * @returns Whether data.json was written
	 */
	private async recreateDataFile(): Promise<boolean> {
		if (this.found) {
			new Notice('The found settings were imported.');
			return this.tryWriteLoadedSettings(
				'The imported settings could not be written to data.json; the next load asks about them again:',
			);
		}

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
		if (this.marks.foundUnsettled) {
			this.marks.noteFound(FoundMark.Writing);
		}
		await this.deps.saveData(settings);

		const stored = await this.tryLoadData();
		if (JSON.stringify(stored) !== written) {
			await this.removeCutOffDataFile();
			throw new Error(
				'data.json does not hold the settings written to it',
			);
		}

		await this.settleFoundSettings();
	}

	/**
	 * Ends the matter of found settings once data.json holds what was chosen.
	 * Imported ones are in data.json now, so data.json.bak goes: it can hold
	 * API keys in plain text, which are moved out of the other two files only,
	 * and it would bring the question back if data.json were ever lost. One
	 * whose text was no settings object was not what was imported, and stays.
	 */
	private async settleFoundSettings(): Promise<void> {
		if (this.marks.foundUnsettled) {
			this.marks.noteFound(FoundMark.Unsettled);
		}

		const { found } = this;
		this.found = null;
		if (found?.answer !== FoundAnswer.Imported || found.fromBackup) {
			return;
		}

		try {
			await this.setAsideFile.remove();
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} The imported data.json.bak could not be removed:`,
				error,
			);
		}
	}

	/**
	 * Removes a data.json that a failed write cut off. The next load takes a
	 * data.json that exists and cannot be read for a locked one, and blocks
	 * saving instead of restoring the backup. Only text that was read and is no
	 * JSON is removed, and only while the backup is whole or while this device
	 * writes the answer about found settings, when there was no data.json to
	 * lose: a locked file, and one that somebody else wrote meanwhile, such as
	 * sync, stay.
	 */
	private async removeCutOffDataFile(): Promise<void> {
		const path = this.deps.resolvePath(SETTINGS_DATA_FILE);
		if (
			!path ||
			!(this.marks.writingFound || (await this.readSettingsBackup()))
		) {
			return;
		}

		const { adapter } = this.deps.app.vault;
		try {
			if (!isJson(await adapter.read(path))) {
				await adapter.remove(path);
			}
			if (this.marks.writingFound) {
				this.marks.noteFound(FoundMark.Unsettled);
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
	 *
	 * Writes nothing either while the user is asked about found settings: a
	 * data.json would settle the question, and the backup can be what is
	 * offered.
	 * @returns False while saving is blocked
	 * @throws When data.json does not hold the settings afterwards
	 */
	write(): Promise<boolean> {
		return this.inTurn(async () => {
			if (this.loadFailed) {
				return false;
			}
			if (this.questionOpen) {
				// The answer writes the live settings or replaces them.
				return true;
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
		const earlier = this.found;
		this.found = null;

		const data = await this.tryLoadData();
		const wasRead = data !== undefined && data !== null;
		if (!wasRead && !(await this.pluginFileExists(SETTINGS_DATA_FILE))) {
			return this.readWithoutDataFile(earlier);
		}

		if (earlier?.answer === FoundAnswer.Open) {
			// A data.json ends the question, also one that is only readable at
			// a later load, and is followed by a backup written over what the
			// question may have been about.
			await this.keepInSetAsideFile(earlier);
		}
		return wasRead
			? this.useDataFile(data)
			: this.readDataFileAgain(earlier);
	}

	/**
	 * Settles on what data.json holds.
	 * @param data - What data.json holds
	 * @returns The read result
	 */
	private async useDataFile(
		data: Partial<AudioRecorderSettings>,
	): Promise<StoredSettingsReadResult> {
		await this.adoptFormerBackup();
		return { data, restoredFromBackup: false, blockSaving: false };
	}

	/**
	 * Reads a data.json that is there and could not be read once more, and
	 * decides what stands in for it when that fails too.
	 * @param earlier - Found settings the load before this one left unsettled
	 * @returns The read result
	 */
	private async readDataFileAgain(
		earlier: FoundSettings | null,
	): Promise<StoredSettingsReadResult> {
		await delay(SETTINGS_READ_RETRY_DELAY_MS);
		const data = await this.tryLoadData();
		if (data !== undefined && data !== null) {
			return this.useDataFile(data);
		}

		await this.adoptFormerBackup();

		if (this.marks.foundUnsettled) {
			return this.readAfterCutOff(earlier);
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
	 * Decides what an unreadable data.json stands for while found settings are
	 * not settled. When this device was writing the answer, it is that write,
	 * cut off with the app, and is removed for the question to be asked again.
	 * Any other was written by somebody else or may be locked, so it stays and
	 * blocks saving, and nothing else in the folder can stand in for it.
	 * @param earlier - Found settings the load before this one left unsettled
	 * @returns The read result
	 */
	private async readAfterCutOff(
		earlier: FoundSettings | null,
	): Promise<StoredSettingsReadResult> {
		if (this.marks.writingFound) {
			await this.removeCutOffDataFile();
		}

		return (await this.pluginFileExists(SETTINGS_DATA_FILE))
			? UNREADABLE
			: this.readWithoutDataFile(earlier);
	}

	/**
	 * Decides what a folder without data.json stands for.
	 *
	 * With nothing beside it, a first install. With the backup this vault wrote
	 * on this device, a lost data.json, restored from it, whatever a
	 * data.json.bak that an earlier no left says. With any other backup, or
	 * with a data.json.bak, settings that may be somebody else's: Obsidian
	 * moves only data.json aside when it installs a plugin and leaves every
	 * other file, so a backup can come with the folder.
	 *
	 * A file that is there and cannot be read blocks saving, because either
	 * answer could cost the settings in it.
	 * @param earlier - Found settings the load before this one left unsettled
	 * @returns The read result, with the found settings kept in
	 *   {@link SettingsFile.found} when the user has to be asked
	 */
	private async readWithoutDataFile(
		earlier: FoundSettings | null,
	): Promise<StoredSettingsReadResult> {
		try {
			const backup = await this.readTwice(
				this.backup,
				SETTINGS_BACKUP_FILE,
			);
			if (await this.marks.isOwnBackup(backup)) {
				return {
					data: backup as Partial<AudioRecorderSettings>,
					restoredFromBackup: true,
					blockSaving: false,
				};
			}

			// A running session has its settings already, unless it still asks.
			if (!this.initialized || earlier) {
				this.found = this.findSettings(
					backup,
					await this.readTwice(this.setAsideFile, SET_ASIDE_FILE),
				);
			}

			return (await this.backupStandsAlone(backup))
				? UNREADABLE
				: {
						data: null,
						restoredFromBackup: false,
						blockSaving: false,
					};
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} A settings file cannot be read:`,
				error,
			);
			return UNREADABLE;
		}
	}

	/**
	 * Reads a file beside data.json, and once more after a wait when it is
	 * there and gave nothing: a virus scanner or a sync client can hold it, or
	 * be in the middle of writing it.
	 * @param file - The file
	 * @param fileName - Its name in the plugin folder
	 * @returns What it holds, or undefined when there is no file or its text is
	 *   no JSON
	 * @throws When it still cannot be read
	 */
	private async readTwice(
		file: JsonBackup,
		fileName: string,
	): Promise<unknown> {
		const content = await file.read();
		if (content !== undefined || !(await this.pluginFileExists(fileName))) {
			return content;
		}

		await delay(SETTINGS_READ_RETRY_DELAY_MS);
		return file.readUnlessLocked();
	}

	/**
	 * Whether a backup nobody vouches for is all there is to go by, although it
	 * cannot be offered: its text is damaged, or the session is running and
	 * asks nothing. It can be the only copy of the settings, such as one that
	 * another device wrote and that arrived before its data.json, so it is not
	 * written over.
	 * @param backup - What the backup holds
	 */
	private async backupStandsAlone(backup: unknown): Promise<boolean> {
		if (this.found) {
			return false;
		}
		return backup === undefined
			? this.pluginFileExists(SETTINGS_BACKUP_FILE)
			: this.initialized;
	}

	/**
	 * Picks the settings the user has to be asked about, and notes on this
	 * device that they are not settled.
	 *
	 * A data.json.bak comes first: it is the data.json an install found, and
	 * the backup beside it a copy that can be behind.
	 * @param backup - What a backup holds that this vault did not write
	 * @param setAside - What data.json.bak holds
	 * @returns The settings, or null when there are none to ask about
	 */
	private findSettings(
		backup: unknown,
		setAside: unknown,
	): FoundSettings | null {
		const fromBackup = !isRecord(setAside);
		const settings = fromBackup ? backup : setAside;
		if (!isRecord(settings)) {
			return null;
		}

		this.marks.noteFound(FoundMark.Unsettled);
		return { settings, fromBackup, answer: FoundAnswer.Open };
	}

	/**
	 * Moves the backup of a version up to 2.7.0 to its present name, once: a
	 * backup under that name ends it.
	 *
	 * Called only while data.json exists, which is what tells whose the
	 * data.json.bak is. The earlier versions wrote it beside a data.json, and
	 * Obsidian leaves none behind when it sets one aside. Not while found
	 * settings are unsettled, when the data.json is one written after that.
	 */
	private async adoptFormerBackup(): Promise<void> {
		const from = this.deps.resolvePath(SET_ASIDE_FILE);
		const to = this.deps.resolvePath(SETTINGS_BACKUP_FILE);
		if (
			!from ||
			!to ||
			this.marks.foundUnsettled ||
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

	/**
	 * Copies the current settings to the backup next to data.json, and notes on
	 * this device that the backup is this vault's own and nothing that was found
	 * is open any more. Neither holds when the copy was not written.
	 */
	private async writeBackup(): Promise<void> {
		const settings = serializeSettings(this.deps.getSettings());
		// Started together, so both take the settings as they are now: the live
		// ones share their profiles and can change while the disk answers.
		const [written, digest] = await Promise.all([
			this.backup.write(settings),
			sha256OfJson(settings),
		]);
		if (written) {
			this.marks.noteBackup(digest);
		}
	}
}
