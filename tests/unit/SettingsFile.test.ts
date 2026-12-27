/**
 * Tests for the settings file: what is read from data.json and its backup,
 * and when neither may be written.
 * @module tests/unit/SettingsFile.test
 */

import { App } from 'obsidian';
import { SettingsFile } from 'src/settings/SettingsFile';
import {
	DEFAULT_SETTINGS,
	type AudioRecorderSettings,
} from 'src/settings/settingsSchema';
import { createDataFile } from '../helpers/pluginHarness';
import { noticeMessages } from '../mocks/obsidian';

const DATA_PATH = 'plugin/data.json';
const BACKUP_PATH = 'plugin/settings.backup.json';
/** Where Obsidian sets settings aside, and earlier versions kept the backup. */
const FORMER_BACKUP_PATH = 'plugin/data.json.bak';
const BACKUP_KNOWN_KEY = 'advanced-audio-recorder-settings-known';
const RETRY_DELAY_MS = 250;

interface Sut {
	file: SettingsFile;
	/** The settings the plugin holds, as the file last set them. */
	live: () => AudioRecorderSettings;
	loadData: jest.Mock;
	saveData: jest.Mock;
	/** Reads a file of the plugin folder as text; the backup by default. */
	readText: jest.Mock;
	writeBackup: jest.Mock;
	/** Files removed from the plugin folder. */
	remove: jest.Mock;
	rename: jest.Mock;
	/** Loads, stepping over the wait before a second read. */
	load: () => Promise<void>;
	unload: () => void;
}

/**
 * A settings file over a plugin folder.
 * @param options - What each read of data.json answers, in turn, the last
 *   answer repeating until something is written; which files exist; what the
 *   backup holds
 */
function createSut(options: {
	reads: unknown[];
	existing?: string[];
	backup?: string;
}): Sut {
	const app = new App();
	// This vault has saved its settings on this device before.
	app.saveLocalStorage(BACKUP_KNOWN_KEY, true);
	const reads = [...options.reads];
	const { loadData, saveData } = createDataFile(reads.pop());
	for (const answer of reads) {
		loadData.mockResolvedValueOnce(answer);
	}

	const readText = jest.fn(() =>
		options.backup === undefined
			? Promise.reject(new Error('EBUSY'))
			: Promise.resolve(options.backup),
	);
	const writeBackup = jest.fn().mockResolvedValue(undefined);
	const remove = jest.fn().mockResolvedValue(undefined);
	const rename = jest.fn().mockResolvedValue(undefined);

	app.vault.adapter.exists = (path: string): Promise<boolean> =>
		Promise.resolve((options.existing ?? []).includes(path));
	app.vault.adapter.read = readText;
	app.vault.adapter.write = writeBackup;
	app.vault.adapter.remove = remove;
	app.vault.adapter.rename = rename;

	let settings: AudioRecorderSettings | undefined;
	let unloaded = false;

	const file = new SettingsFile({
		app,
		resolvePath: (fileName) => `plugin/${fileName}`,
		loadData,
		saveData,
		getSettings: () => settings as AudioRecorderSettings,
		setSettings: (loaded) => {
			settings = loaded;
		},
		isUnloaded: () => unloaded,
	});

	return {
		file,
		live: () => settings as AudioRecorderSettings,
		loadData,
		saveData,
		readText,
		writeBackup,
		remove,
		rename,
		load: async (): Promise<void> => {
			const loading = file.load();
			await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS);
			await loading;
		},
		unload: (): void => {
			unloaded = true;
		},
	};
}

describe('SettingsFile', () => {
	beforeEach(() => {
		jest.useFakeTimers();
	});

	describe('loading', () => {
		it('completes what data.json holds with the defaults', async () => {
			const sut = createSut({ reads: [{ filePrefix: 'meeting' }] });

			await sut.load();

			expect(sut.live()).toMatchObject({
				filePrefix: 'meeting',
				recordingFormat: DEFAULT_SETTINGS.recordingFormat,
			});
		});

		it('refreshes the backup and leaves data.json alone after a read', async () => {
			const sut = createSut({ reads: [{ filePrefix: 'meeting' }] });

			await sut.load();

			expect(sut.writeBackup).toHaveBeenCalledWith(
				BACKUP_PATH,
				expect.stringContaining('"filePrefix":"meeting"'),
			);
			expect(sut.saveData).not.toHaveBeenCalled();
		});

		it('starts a first install on the defaults, free to save', async () => {
			const sut = createSut({ reads: [null] });

			await sut.load();

			expect(sut.live().filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
			expect(sut.file.savingBlocked).toBe(false);
		});

		it('writes data.json again from the backup when it is missing', async () => {
			const sut = createSut({
				reads: [null],
				existing: [BACKUP_PATH],
				backup: '{"filePrefix":"kept"}',
			});

			await sut.load();

			expect(sut.saveData).toHaveBeenCalledWith(
				expect.objectContaining({ filePrefix: 'kept' }),
			);
		});

		it('leaves the only backup alone when data.json cannot be written again', async () => {
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const sut = createSut({
				reads: [null],
				existing: [BACKUP_PATH],
				backup: '{"filePrefix":"kept"}',
			});
			sut.saveData.mockRejectedValue(new Error('ENOSPC'));

			await sut.load();

			expect(sut.live().filePrefix).toBe('kept');
			expect(sut.writeBackup).not.toHaveBeenCalled();
		});

		it('removes the unfinished data.json a refused restore left', async () => {
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const existing = [BACKUP_PATH];
			const sut = createSut({
				reads: [null],
				existing,
				backup: '{"filePrefix":"kept"}',
			});

			// A full disk, the way Obsidian reports one: not at all. The file
			// is there afterwards, cut off.
			sut.readText.mockImplementation((path: string) =>
				Promise.resolve(
					path === DATA_PATH ? '{"fileP' : '{"filePrefix":"kept"}',
				),
			);
			sut.saveData.mockImplementation(() => {
				existing.push(DATA_PATH);
				sut.loadData.mockResolvedValue(undefined);
				return Promise.resolve();
			});

			await sut.load();

			expect(sut.remove.mock.calls).toEqual([[DATA_PATH]]);
			expect(sut.writeBackup).not.toHaveBeenCalled();
		});

		it('reads an existing file a second time before giving it up', async () => {
			const sut = createSut({
				reads: [undefined, { filePrefix: 'late' }],
				existing: [DATA_PATH],
			});

			await sut.load();

			expect(sut.live().filePrefix).toBe('late');
			expect(sut.file.savingBlocked).toBe(false);
		});

		it('reads the backup of an earlier version under its new name', async () => {
			const existing = [DATA_PATH, FORMER_BACKUP_PATH];
			const sut = createSut({
				reads: [undefined],
				existing,
				backup: '{"filePrefix":"kept"}',
			});
			sut.rename.mockImplementation((_from: string, to: string) => {
				existing.push(to);
				return Promise.resolve();
			});

			await sut.load();

			expect(sut.rename.mock.calls).toEqual([
				[FORMER_BACKUP_PATH, BACKUP_PATH],
			]);
			expect(sut.readText).toHaveBeenCalledWith(BACKUP_PATH);
			expect(sut.live().filePrefix).toBe('kept');
		});

		it('still loads when the backup of an earlier version cannot be moved', async () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation();
			const sut = createSut({
				reads: [{ filePrefix: 'meeting' }],
				existing: [DATA_PATH, FORMER_BACKUP_PATH],
			});
			const refused = new Error('EROFS');
			sut.rename.mockRejectedValue(refused);

			await sut.load();

			expect(sut.live().filePrefix).toBe('meeting');
			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining('could not be renamed'),
				refused,
			);
		});

		it('drops the question once a load finds a data.json', async () => {
			const sut = createSut({
				reads: [null, { filePrefix: 'synced' }],
				existing: [FORMER_BACKUP_PATH],
				backup: '{"filePrefix":"found"}',
			});
			await sut.load();
			await sut.load();

			await sut.file.importSetAside();
			await sut.file.declineSetAside();

			expect(sut.file.setAsideSettings).toBeNull();
			expect(sut.live().filePrefix).toBe('synced');
		});

		it('sets nothing for a plugin unloaded during the read', async () => {
			const sut = createSut({ reads: [{ filePrefix: 'meeting' }] });
			const loading = sut.file.load();
			sut.unload();

			await loading;

			expect(sut.live()).toBeUndefined();
			expect(sut.writeBackup).not.toHaveBeenCalled();
		});
	});

	describe('an existing file that cannot be read', () => {
		it.each([
			{
				name: 'the backup when it reads',
				backup: '{"filePrefix":"kept"}',
				prefix: 'kept',
			},
			{
				name: 'the defaults when the backup is not JSON',
				backup: '{ truncated',
				prefix: DEFAULT_SETTINGS.filePrefix,
			},
			{
				name: 'the defaults when the backup cannot be read',
				backup: undefined,
				prefix: DEFAULT_SETTINGS.filePrefix,
			},
		])(
			'runs the session on $name, with saving blocked',
			async ({ backup, prefix }) => {
				const sut = createSut({
					reads: [undefined],
					existing: [DATA_PATH, BACKUP_PATH],
					...(backup === undefined ? {} : { backup }),
				});

				await sut.load();

				expect(sut.live().filePrefix).toBe(prefix);
				expect(sut.file.savingBlocked).toBe(true);
				expect(noticeMessages()).toEqual([
					expect.stringContaining('Restart Obsidian to recover'),
				]);
			},
		);

		it('is not written over, and neither is its backup', async () => {
			const sut = createSut({
				reads: [undefined],
				existing: [DATA_PATH],
			});
			await sut.load();

			await expect(sut.file.write()).resolves.toBe(false);

			expect(sut.saveData).not.toHaveBeenCalled();
			expect(sut.writeBackup).not.toHaveBeenCalled();
		});

		it('leaves the settings of a running session in place on a reload', async () => {
			const sut = createSut({
				reads: [{ filePrefix: 'running' }, undefined],
				existing: [DATA_PATH],
				backup: '{"filePrefix":"older"}',
			});
			await sut.load();
			const running = sut.live();

			await sut.load();

			expect(sut.live()).toBe(running);
			expect(sut.file.savingBlocked).toBe(true);
		});

		it('can be written again after a reload that reads it', async () => {
			const sut = createSut({
				reads: [undefined, undefined, { filePrefix: 'back' }],
				existing: [DATA_PATH],
			});
			await sut.load();

			await sut.load();

			await expect(sut.file.write()).resolves.toBe(true);
			expect(sut.saveData).toHaveBeenCalledWith(
				expect.objectContaining({ filePrefix: 'back' }),
			);
		});
	});

	describe('writing', () => {
		it('writes data.json before the backup', async () => {
			const sut = createSut({ reads: [null] });
			await sut.load();
			sut.writeBackup.mockClear();

			await sut.file.write();

			expect(sut.saveData.mock.invocationCallOrder[0]).toBeLessThan(
				sut.writeBackup.mock.invocationCallOrder[0] ?? 0,
			);
		});

		it('keeps the last good backup when data.json is refused', async () => {
			const sut = createSut({ reads: [null] });
			await sut.load();
			sut.writeBackup.mockClear();
			sut.saveData.mockRejectedValue(new Error('ENOSPC'));

			await expect(sut.file.write()).rejects.toThrow('ENOSPC');

			expect(sut.writeBackup).not.toHaveBeenCalled();
		});

		it('rejects a write that Obsidian swallowed the failure of', async () => {
			const sut = createSut({ reads: [null] });
			await sut.load();
			sut.writeBackup.mockClear();
			sut.saveData.mockImplementation(() => {
				sut.loadData.mockResolvedValue(undefined);
				return Promise.resolve();
			});

			await expect(sut.file.write()).rejects.toThrow(
				'data.json does not hold the settings',
			);

			expect(sut.writeBackup).not.toHaveBeenCalled();
		});

		it('reads each write back before the next one starts', async () => {
			const sut = createSut({ reads: [null] });
			await sut.load();

			const first = sut.file.write();
			sut.live().filePrefix = 'second';

			await expect(
				Promise.all([first, sut.file.write()]),
			).resolves.toEqual([true, true]);
		});
	});
});
