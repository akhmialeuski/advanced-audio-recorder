/**
 * Tests for the plugin entry point: settings load/save resilience.
 * @module tests/unit/main.test
 */

import { App, Notice } from 'obsidian';
import { markOwnBackup } from '../helpers/ownBackup';
import { deferred, drainPromises } from '../helpers/async';
import { at, defined } from '../helpers/assertions';
import AudioRecorderPlugin from 'src/main';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import { RecordingStatus } from 'src/types';
import type { SaveProgress } from 'src/types';
import type { PlaybackControlsState } from 'src/player/playbackControls';
import type { TranscriptionModalOptions } from 'src/ui/TranscriptionModal';
import type { PluginManifest, TFile } from 'obsidian';
import { createFile, fakeVaultFiles } from '../helpers/createApp';
import { allEls, el, textOf } from '../helpers/dom';
import { MODAL } from '../helpers/selectors';
import { internalsOf, partial } from '../helpers/doubles';
import { openSettingTab } from '../helpers/declarativeSettings';
import { useDesktopPlatform } from '../helpers/platform';
import { rowInput, rowTextarea, settingRow } from '../helpers/settingRows';
import {
	asMockPlugin,
	asMockVault,
	startPlugin,
} from '../helpers/obsidianMock';
import { SHIPPED_PROFILES_GIVEN } from '../helpers/settingsFixtures';
import { modalInstances, noticeMessages } from '../mocks/obsidian';
import { ReleaseNotesModal } from 'src/ui/ReleaseNotesModal';
import { ActionTargetModal } from 'src/ui/ActionTargetModal';
import { makePlaybackState } from '../helpers/playbackHarness';
import { createDataFile } from '../helpers/pluginHarness';
import { COMMAND_IDS, TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { RecordingManager } from 'src/recording/RecordingManager';
import { EnhancedPlayerRegistrar } from 'src/player/EnhancedPlayerRegistrar';
import { detectSilentChannel } from 'src/recording/silentChannelDetector';
import { RecoveryModal } from 'src/ui/RecoveryModal';
import { collectRecoverableSessions } from 'src/recording/RecoveryService';
import { updateStatusBar } from 'src/ui/StatusBar';
import { ConversionModal } from 'src/ui/ConversionModal';
import type { JournalSession } from 'src/recording/SessionJournal';
import { QueueCoordinator } from 'src/transcription/QueueCoordinator';
import {
	QueueRunner,
	type QueueRunnerDeps,
} from 'src/transcription/QueueRunner';
import type { RecordingTranscriptionRequest } from 'src/transcription/RecordingTranscriber';
import { ContextMenu } from 'src/actions/ContextMenu';
import type { ActionServices } from 'src/actions/core/actionServices';
import type { TFolder } from 'obsidian';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { createProfile, ProfileKindId } from 'src/settings/profiles';
import type { AudioRecorderSettingTab } from 'src/settings/SettingsTab';

/**
 * The catalogue the announcement tests run against, named here rather than
 * read from the module.
 *
 * Reading the real one would tie these tests to which releases are currently
 * bundled, and that catalogue drops its oldest entries as new ones arrive. The
 * pruning would then break a test about the plugin's lifecycle, several files
 * away from its cause. Which versions the shipped catalogue holds is asserted
 * where it belongs, in tests/unit/releaseNotes.test.ts.
 *
 * The fixture lives inside the factory because jest hoists the call above every
 * declaration in this file, and src/main.ts reads the module as it is imported.
 */
jest.mock('src/release/releaseNotes', () => {
	const actual = jest.requireActual<
		typeof import('src/release/releaseNotes')
	>('src/release/releaseNotes');
	const notes = {
		'1.0.2': 'notes of 1.0.2',
		'1.0.1': 'notes of 1.0.1',
		'1.0.0': 'notes of 1.0.0',
	};
	return {
		...actual,
		RELEASE_NOTES: notes,
		// The selection itself is the real one, run over the fixture: its
		// default argument closes over the module's own catalogue, which
		// replacing the export does not reach.
		releaseNotesSince: (previousVersion: string): string =>
			actual.releaseNotesSince(previousVersion, notes),
	};
});

jest.mock('src/recording/RecordingManager', () => ({
	RecordingManager: jest.fn().mockImplementation(() => ({
		toggleRecording: jest.fn(),
		togglePauseResume: jest.fn(),
		stopRecording: jest.fn(),
		cleanup: jest.fn(),
		updateSettings: jest.fn(),
		getStatus: jest.fn(),
		followRename: jest.fn(),
	})),
}));

jest.mock('src/actions/ContextMenu', () => ({
	ContextMenu: jest.fn().mockImplementation(() => ({
		register: jest.fn(),
	})),
}));

jest.mock('src/player/EnhancedPlayerRegistrar', () => ({
	EnhancedPlayerRegistrar: jest.fn().mockImplementation(() => ({
		register: jest.fn(),
		dispose: jest.fn(),
		refresh: jest.fn(),
		subscribePlayback: jest.fn(),
		currentPlaybackState: jest.fn(() => null),
		primeSavedRecordingsForEnhancement: jest.fn(),
		openMarkerSearch: jest.fn().mockResolvedValue(undefined),
		markerHits: jest.fn().mockResolvedValue([]),
		reloadMarkersFor: jest.fn(),
	})),
}));

jest.mock('src/transcription/runTranscription', () => ({
	transcribeFile: jest.fn(),
}));

jest.mock('src/transcription/QueueRunner', () => ({
	QueueRunner: jest.fn().mockImplementation(() => ({
		drain: jest.fn().mockResolvedValue(undefined),
		isRunning: jest.fn(() => false),
	})),
}));

jest.mock('src/transcription/QueueCoordinator', () => ({
	QueueCoordinator: jest.fn().mockImplementation(() => ({
		queueFolder: jest.fn().mockResolvedValue(undefined),
		open: jest.fn(),
		resumeIfPending: jest.fn().mockResolvedValue(undefined),
		enqueueFolder: jest.fn().mockResolvedValue({ found: 2, added: 1 }),
		status: jest
			.fn()
			.mockResolvedValue({ entries: [], paused: true, running: false }),
		start: jest.fn(),
		pause: jest.fn(),
		clear: jest.fn(),
		remove: jest.fn(() => true),
	})),
}));

jest.mock('src/ui/StatusBar', () => ({
	updateStatusBar: jest.fn(),
	initializeStatusBar: jest.fn(),
	renderPlaybackStatusBar: jest.fn(),
	renderTranscriptionStatusBar: jest.fn(),
}));

jest.mock('src/ui/RibbonIcon', () => ({
	...jest.requireActual<object>('src/ui/RibbonIcon'),
	updateRibbonIcon: jest.fn(),
}));

jest.mock('src/ui/DeviceSelectionModal', () => ({
	showDeviceSelectionModal: jest.fn(),
}));

jest.mock('src/recording/RecoveryService', () => ({
	collectRecoverableSessions: jest.fn().mockResolvedValue([]),
	recoverSession: jest.fn().mockResolvedValue({
		recoveredPaths: [],
		failedTracks: [],
		remaining: null,
	}),
	discardSession: jest
		.fn()
		.mockResolvedValue({ failedPaths: [], remaining: null }),
}));

jest.mock('src/ui/RecoveryModal', () => ({
	RecoveryModal: jest.fn().mockImplementation(() => ({
		open: jest.fn(),
	})),
}));

jest.mock('src/recording/silentChannelDetector', () => ({
	detectSilentChannel: jest.fn(),
}));

const mockConversionModalOpen = jest.fn();
jest.mock('src/ui/ConversionModal', () => ({
	ConversionModal: jest.fn().mockImplementation(() => ({
		open: mockConversionModalOpen,
	})),
}));

interface SilentChannelHooks {
	settings: typeof DEFAULT_SETTINGS;
	playerRegistrar: { primeSavedRecordingsForEnhancement: jest.Mock };
	encodingWorker: unknown;
	maybeSuggestMonoConversion(result: {
		audioPaths: string[];
		notePath: null;
		trackFiles?: { trackIndex: number; files: string[] }[];
		durationSeconds?: number;
	}): Promise<void>;
	showSilentChannelNotice(
		suggestions: {
			file: { path: string; name: string };
			keepMode: string;
			silentSide: string;
		}[],
	): void;
	openMonoConversion(file: unknown, keepMode: string): void;
}

// Fixture path: in production the directory comes from manifest.dir
const PLUGIN_DIR = 'config-dir/plugins/advanced-audio-recorder';
const DATA_PATH = `${PLUGIN_DIR}/data.json`;
const BACKUP_PATH = `${PLUGIN_DIR}/settings.backup.json`;
const RETRY_DELAY_MS = 250;
/** Pause after the typing before the settings tab saves text. */
const TEXT_SAVE_DELAY_MS = 500;

const MANIFEST = {
	id: 'advanced-audio-recorder',
	name: 'Advanced Audio Recorder',
	version: '1.3.3',
	dir: PLUGIN_DIR,
};

/** What the backup holds, where a test has one: this vault wrote it. */
const BACKUP_TEXT = JSON.stringify({ filePrefix: 'from-backup' });

type LoadDataResult = Record<string, unknown> | null | undefined;

interface PluginHarness {
	plugin: AudioRecorderPlugin;
	loadData: jest.Mock;
	saveData: jest.Mock;
	adapterRead: jest.Mock;
	adapterWrite: jest.Mock;
	adapterExists: jest.Mock;
}

/**
 * Creates a plugin instance with mocked persistence functions.
 * data.json does not exist by default; tests that model an existing
 * but unreadable file flip adapterExists to true.
 * @param loadDataResults - Sequence of loadData results per call
 * @param version - The version the manifest carries, for the tests that turn
 * on which version is running
 */
function createPlugin(
	loadDataResults: LoadDataResult[],
	version: string = MANIFEST.version,
): PluginHarness {
	const app = new App();
	markOwnBackup(app, BACKUP_TEXT);
	const plugin = new AudioRecorderPlugin(
		app,
		partial<PluginManifest>({ ...MANIFEST, version }),
	);

	const { loadData, saveData } = createDataFile(undefined);
	for (const result of loadDataResults) {
		loadData.mockResolvedValueOnce(result);
	}
	(plugin as unknown as Record<string, unknown>).loadData = loadData;
	(plugin as unknown as Record<string, unknown>).saveData = saveData;

	const adapterRead = jest.fn().mockResolvedValue('');
	const adapterWrite = jest.fn().mockResolvedValue(undefined);
	const adapterExists = jest.fn().mockResolvedValue(false);
	plugin.app.vault.adapter.read = adapterRead;
	plugin.app.vault.adapter.write = adapterWrite;
	plugin.app.vault.adapter.exists = adapterExists;

	return {
		plugin,
		loadData,
		saveData,
		adapterRead,
		adapterWrite,
		adapterExists,
	};
}

/** The hook the plugin gave the recording manager for a finished save. */
function recordingSavedHook(): NonNullable<
	ConstructorParameters<typeof RecordingManager>[5]
> {
	return defined(at(jest.mocked(RecordingManager).mock.calls, 0)[5]);
}

/**
 * Loads the plugin while advancing the retry timer, so loads that
 * hit the retry path resolve under fake timers.
 */
async function onloadWithTimers(plugin: AudioRecorderPlugin): Promise<void> {
	const promise = startPlugin(plugin);
	await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS);
	await promise;
}

/**
 * Drives a settings save and answers how many writes it put on disk.
 *
 * The first run of a version records it as announced, which is a write of its
 * own during load. Forgetting that one is what leaves the count belonging to
 * the save the test drives. The count is returned rather than asserted here,
 * so each test states its own expectation and reads as a test rather than as
 * a call.
 * @param plugin - The loaded plugin
 * @param saveData - Its persistence spy
 * @returns Writes that reached data.json because of this save
 */
async function writesDrivenBySave(
	plugin: AudioRecorderPlugin,
	saveData: jest.Mock,
): Promise<number> {
	saveData.mockClear();
	await plugin.saveSettings();
	return saveData.mock.calls.length;
}

/**
 * The settings tab the plugin added, its definitions read once as Obsidian
 * reads them for the settings search.
 * @param plugin - The loaded plugin
 */
function settingsTabOf(plugin: AudioRecorderPlugin): AudioRecorderSettingTab {
	const tab = internalsOf<AudioRecorderSettingTab>(
		at(asMockPlugin(plugin).settingTabs, 0),
	);
	tab.getSettingDefinitions();
	return tab;
}

/**
 * How many times data.json was read before anything was written to it, which
 * leaves out the reading back that proves a write.
 * @param harness - The plugin's persistence spies
 */
function readsBeforeWriting({
	loadData,
	saveData,
}: Pick<PluginHarness, 'loadData' | 'saveData'>): number {
	const firstWrite = saveData.mock.invocationCallOrder[0] ?? Infinity;
	return loadData.mock.invocationCallOrder.filter(
		(order) => order < firstWrite,
	).length;
}

/**
 * Obsidian's own answer to a full disk: the file is truncated and the promise
 * of the write resolves all the same.
 * @param harness - The plugin's persistence spies
 * @param readCutOff - What reading the truncated file answers
 */
function fillDisk(
	harness: PluginHarness,
	readCutOff: () => Promise<string> = () => Promise.resolve(''),
): void {
	const { loadData, saveData, adapterRead } = harness;
	const readFile = adapterRead.getMockImplementation();
	saveData.mockImplementation(() => {
		loadData.mockResolvedValue(undefined);
		adapterRead.mockImplementation((path: string) =>
			path === DATA_PATH ? readCutOff() : readFile?.(path),
		);
		return Promise.resolve();
	});
}

/** Settings that arrive while {@link typeEdits} are not on disk yet. */
const ARRIVED = {
	filePrefix: 'synced',
	saveFolder: 'Synced',
	splitChunkMinutes: 44,
	splitPartSuffix: 'synced',
};

/** What holds then: every typed field, and the rest as it arrived. */
const KEPT = {
	...ARRIVED,
	filePrefix: 'typed',
	saveFolder: 'Typed',
	splitChunkMinutes: 33,
};

/** Edits a text, a folder and a number field, as their rows write them. */
function typeEdits(tab: AudioRecorderSettingTab): void {
	openSettingTab(tab);
	void tab.setControlValue('filePrefix', 'typed');
	void tab.setControlValue('saveFolder', 'Typed');
	void tab.setControlValue('splitChunkMinutes', 33);
}

describe('AudioRecorderPlugin settings persistence', () => {
	beforeEach(() => {
		jest.useFakeTimers();
	});

	it('merges stored settings with defaults and writes a backup', async () => {
		const harness = createPlugin([
			{ filePrefix: 'meeting', sampleRate: 22050 },
		]);
		const { plugin, adapterWrite } = harness;

		await onloadWithTimers(plugin);

		expect(readsBeforeWriting(harness)).toBe(1);
		expect(plugin.settings.filePrefix).toBe('meeting');
		expect(plugin.settings.sampleRate).toBe(22050);
		expect(plugin.settings.recordingFormat).toBe(
			DEFAULT_SETTINGS.recordingFormat,
		);
		expect(adapterWrite).toHaveBeenCalledWith(
			BACKUP_PATH,
			expect.stringContaining('"filePrefix":"meeting"'),
		);
	});

	it('uses defaults when data.json is missing and allows saving', async () => {
		const { plugin, saveData } = createPlugin([null]);

		await onloadWithTimers(plugin);

		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);

		expect(await writesDrivenBySave(plugin, saveData)).toBe(1);
	});

	// What tells a new install from an existing one is that nothing is stored
	// at all: a stored file that names no engine was written while the Whisper
	// API was the default, and its owner keeps transcribing with it.
	it.each([
		{ name: 'a new install', data: null, engine: 'deepgram' },
		{
			name: 'a missing file reported as a failed read',
			data: undefined,
			engine: 'deepgram',
		},
		{ name: 'an empty data.json', data: {}, engine: 'whisper-api' },
		{
			name: 'a data.json that names no engine',
			data: { transcriptionEnabled: true, whisperApiKey: 'sk-1' },
			engine: 'whisper-api',
		},
		{
			name: 'a data.json that names one',
			data: { transcriptionProvider: 'gemini' },
			engine: 'gemini',
		},
	])('starts $name on $engine', async ({ data, engine }) => {
		const { plugin } = createPlugin([data]);

		await onloadWithTimers(plugin);

		expect(plugin.settings.transcriptionProvider).toBe(engine);
		expect(plugin.settings.quickNoteTranscriptionProvider).toBe(engine);
	});

	it('restores a backup that names no engine onto the Whisper API', async () => {
		const { plugin, adapterRead, adapterExists } = createPlugin([null]);
		adapterExists.mockImplementation(
			async (path: string) => path === BACKUP_PATH,
		);
		adapterRead.mockResolvedValue(BACKUP_TEXT);

		await onloadWithTimers(plugin);

		expect(plugin.settings.transcriptionProvider).toBe('whisper-api');
	});

	it('does not take a data.json it cannot read for a new install', async () => {
		const { plugin, adapterRead, adapterExists } = createPlugin([
			undefined,
			undefined,
		]);
		adapterExists.mockResolvedValue(true);
		adapterRead.mockRejectedValue(new Error('EBUSY'));

		await onloadWithTimers(plugin);

		expect(plugin.settings.transcriptionProvider).toBe('whisper-api');
	});

	it('allows saving when a missing data.json is reported as a failed read', async () => {
		// On some filesystems reading a missing file fails with a
		// non-ENOENT code, so loadData() returns undefined instead of
		// null. The file's absence must still enable saving, otherwise
		// data.json can never be created.
		const harness = createPlugin([undefined]);
		const { plugin, saveData, adapterExists } = harness;

		await onloadWithTimers(plugin);

		expect(adapterExists).toHaveBeenCalledWith(DATA_PATH);
		// No retry for a file that does not exist
		expect(readsBeforeWriting(harness)).toBe(1);
		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);

		expect(await writesDrivenBySave(plugin, saveData)).toBe(1);
	});

	it('restores settings from the backup when data.json is missing', async () => {
		const { plugin, adapterRead, adapterExists, saveData } = createPlugin([
			null,
		]);
		adapterExists.mockImplementation((path: string) =>
			Promise.resolve(path === BACKUP_PATH),
		);
		adapterRead.mockResolvedValue(BACKUP_TEXT);

		await onloadWithTimers(plugin);

		expect(adapterRead).toHaveBeenCalledWith(BACKUP_PATH);
		expect(plugin.settings.filePrefix).toBe('from-backup');
		// The restore is persisted right away: data.json is recreated
		// so the backup stops being the only copy on disk
		expect(saveData).toHaveBeenCalledWith(
			expect.objectContaining({ filePrefix: 'from-backup' }),
		);

		expect(await writesDrivenBySave(plugin, saveData)).toBe(1);
	});

	it('still loads when the restored settings cannot be written', async () => {
		const { plugin, adapterRead, adapterWrite, adapterExists, saveData } =
			createPlugin([null]);
		adapterExists.mockImplementation((path: string) =>
			Promise.resolve(path === BACKUP_PATH),
		);
		adapterRead.mockResolvedValue(BACKUP_TEXT);
		const refused = new Error('ENOSPC');
		saveData.mockRejectedValue(refused);
		const warn = jest.spyOn(console, 'warn').mockImplementation();

		await onloadWithTimers(plugin);

		expect(plugin.settings.filePrefix).toBe('from-backup');
		expect(asMockPlugin(plugin).settingTabs).toHaveLength(1);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining('restored from the backup'),
			refused,
		);
		// The backup is still the only copy, so it is not written over.
		expect(adapterWrite).not.toHaveBeenCalledWith(
			BACKUP_PATH,
			expect.anything(),
		);
	});

	describe('on a disk that Obsidian finds full without saying so', () => {
		/** A plugin whose data.json is missing while the backup is whole. */
		function createRestoring(): PluginHarness {
			const harness = createPlugin([null]);
			harness.adapterRead.mockResolvedValue(BACKUP_TEXT);

			harness.adapterExists.mockImplementation((path: string) =>
				Promise.resolve(
					path === BACKUP_PATH ||
						harness.saveData.mock.calls.length > 0,
				),
			);

			jest.spyOn(console, 'warn').mockImplementation();
			return harness;
		}

		it('leaves the backup it restored from as it is', async () => {
			const harness = createRestoring();
			fillDisk(harness);

			await harness.plugin.loadSettings();

			expect(harness.plugin.settings.filePrefix).toBe('from-backup');
			expect(harness.adapterWrite).not.toHaveBeenCalled();
		});

		it('removes the unfinished data.json, so the next load restores again', async () => {
			const harness = createRestoring();
			const remove = jest
				.spyOn(harness.plugin.app.vault.adapter, 'remove')
				.mockResolvedValue(undefined);
			fillDisk(harness);

			await harness.plugin.loadSettings();

			expect(remove).toHaveBeenCalledWith(DATA_PATH);
		});

		it('keeps a data.json that somebody else wrote meanwhile', async () => {
			const harness = createRestoring();
			const remove = jest.spyOn(
				harness.plugin.app.vault.adapter,
				'remove',
			);
			harness.saveData.mockImplementation(() => {
				harness.loadData.mockResolvedValue({ filePrefix: 'synced' });
				return Promise.resolve();
			});

			await harness.plugin.loadSettings();

			expect(remove).not.toHaveBeenCalled();
		});

		it('still loads when the unfinished data.json cannot be removed', async () => {
			const harness = createRestoring();
			const refused = new Error('EROFS');
			jest.spyOn(
				harness.plugin.app.vault.adapter,
				'remove',
			).mockRejectedValue(refused);
			fillDisk(harness);

			await harness.plugin.loadSettings();

			expect(harness.plugin.settings.filePrefix).toBe('from-backup');
			expect(console.warn).toHaveBeenCalledWith(
				expect.stringContaining('could not be removed'),
				refused,
			);
		});

		it('restores the backup on the start after a save that was cut off', async () => {
			const { files: disk, adapter } = fakeVaultFiles([
				[DATA_PATH, JSON.stringify({ filePrefix: 'stored' })],
			]);
			let full = false;

			/** One start of the plugin over the same disk. */
			const start = async (): Promise<PluginHarness> => {
				const harness = createPlugin([]);
				const { app } = harness.plugin;
				Object.assign(app.vault.adapter, adapter);
				// The mark of the start before, which wrote this backup
				markOwnBackup(app, disk.get(BACKUP_PATH) ?? '');

				harness.loadData.mockImplementation(() => {
					const text = disk.get(DATA_PATH);
					return Promise.resolve(
						text === undefined
							? null
							: text === ''
								? undefined
								: JSON.parse(text),
					);
				});

				harness.saveData.mockImplementation((data: unknown) => {
					disk.set(DATA_PATH, full ? '' : JSON.stringify(data));
					return Promise.resolve();
				});
				await onloadWithTimers(harness.plugin);
				return harness;
			};

			const { plugin } = await start();
			full = true;
			plugin.settings.filePrefix = 'changed';
			await expect(plugin.saveSettings()).rejects.toThrow();
			full = false;

			const next = (await start()).plugin;

			expect(next.settings.filePrefix).toBe('stored');
			next.settings.filePrefix = 'saved again';
			await next.saveSettings();
			expect(disk.get(DATA_PATH)).toContain('saved again');
		});

		it('leaves a data.json that is locked after the write where it is', async () => {
			const harness = createRestoring();
			const remove = jest.spyOn(
				harness.plugin.app.vault.adapter,
				'remove',
			);
			fillDisk(harness, () => Promise.reject(new Error('EBUSY')));

			await harness.plugin.loadSettings();

			expect(remove).not.toHaveBeenCalled();
		});

		it('fails a save and leaves the last good backup alone', async () => {
			const harness = createPlugin([{ filePrefix: 'stored' }]);
			await onloadWithTimers(harness.plugin);
			harness.adapterWrite.mockClear();
			fillDisk(harness);
			harness.plugin.settings.filePrefix = 'changed';

			await expect(harness.plugin.saveSettings()).rejects.toThrow(
				'does not hold the settings',
			);

			expect(harness.adapterWrite).not.toHaveBeenCalled();
			// The session runs on the change even though the disk refused it.
			const manager = at(jest.mocked(RecordingManager).mock.results, 0)
				.value as { updateSettings: jest.Mock };
			expect(manager.updateSettings).toHaveBeenCalledWith(
				harness.plugin.settings,
			);
		});
	});

	it('takes neither of two saves made at once for a failed one', async () => {
		const { plugin, saveData } = createPlugin([null]);
		await onloadWithTimers(plugin);
		const persist = saveData.getMockImplementation() as (
			data: unknown,
		) => Promise<void>;
		const writing = deferred<void>();
		saveData.mockImplementationOnce((data: unknown) => {
			writing.resolve();
			return persist(data);
		});

		plugin.settings.filePrefix = 'first';
		const first = plugin.saveSettings();
		await writing.promise;
		plugin.settings.filePrefix = 'second';
		await Promise.all([first, plugin.saveSettings()]);

		expect(saveData).toHaveBeenLastCalledWith(
			expect.objectContaining({ filePrefix: 'second' }),
		);
	});

	it('takes an edit made while a save is being checked for no failure of it', async () => {
		const profile = createProfile(ProfileKindId.Dictionary, 'Terms');
		const { plugin, loadData, saveData } = createPlugin([null]);
		await onloadWithTimers(plugin);
		plugin.settings.profiles.push(profile);
		profile.body = 'one';

		// The disk takes the text as it stands, and the user types on
		saveData.mockImplementationOnce((data: unknown) => {
			loadData.mockResolvedValue(JSON.parse(JSON.stringify(data)));
			profile.body = 'one t';
			return Promise.resolve();
		});

		await expect(plugin.saveSettings()).resolves.toBeUndefined();
	});

	it('blocks saving when data.json is missing and the backup cannot be read', async () => {
		// With data.json missing, the backup is the only remaining
		// copy of the settings: a transient read failure must block
		// saving instead of letting the defaults overwrite it
		const { plugin, adapterRead, adapterWrite, adapterExists, saveData } =
			createPlugin([null]);
		adapterExists.mockImplementation((path: string) =>
			Promise.resolve(path === BACKUP_PATH),
		);
		adapterRead.mockRejectedValue(new Error('EBUSY'));

		await onloadWithTimers(plugin);

		// Defaults are active in memory only
		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);

		await plugin.saveSettings();
		expect(saveData).not.toHaveBeenCalled();
		// The possibly intact backup is never overwritten with defaults
		expect(adapterWrite).not.toHaveBeenCalled();
	});

	it('retries a failed read once and uses the second result', async () => {
		const harness = createPlugin([undefined, { filePrefix: 'recovered' }]);
		const { plugin, saveData, adapterExists } = harness;
		adapterExists.mockResolvedValue(true);

		await onloadWithTimers(plugin);

		expect(readsBeforeWriting(harness)).toBe(2);
		expect(plugin.settings.filePrefix).toBe('recovered');

		expect(await writesDrivenBySave(plugin, saveData)).toBe(1);
	});

	it('uses the backup for the session and blocks saving when data.json is unreadable', async () => {
		const { plugin, adapterRead, adapterWrite, saveData, adapterExists } =
			createPlugin([undefined, undefined]);
		adapterExists.mockResolvedValue(true);
		adapterRead.mockResolvedValue(BACKUP_TEXT);

		await onloadWithTimers(plugin);

		// The readable backup keeps the session usable in memory
		expect(adapterRead).toHaveBeenCalledWith(BACKUP_PATH);
		expect(plugin.settings.filePrefix).toBe('from-backup');

		// The unreadable data.json may be intact and newer than the
		// backup (settings synced while the plugin was unloaded), so
		// saving stays blocked instead of overwriting it with
		// backup-derived values
		await plugin.saveSettings();
		expect(saveData).not.toHaveBeenCalled();
		expect(adapterWrite).not.toHaveBeenCalled();
	});

	it('blocks saving when neither data.json nor the backup is readable', async () => {
		const { plugin, adapterRead, saveData, adapterWrite, adapterExists } =
			createPlugin([undefined, undefined]);
		adapterExists.mockResolvedValue(true);
		adapterRead.mockRejectedValue(new Error('EBUSY'));

		await onloadWithTimers(plugin);

		// Defaults are active in memory only
		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);

		await plugin.saveSettings();
		expect(saveData).not.toHaveBeenCalled();
		// No backup written either: it would capture the defaults
		expect(adapterWrite).not.toHaveBeenCalled();
	});

	it('blocks saving when the backup contains invalid JSON', async () => {
		const { plugin, adapterRead, saveData, adapterExists } = createPlugin([
			undefined,
			undefined,
		]);
		adapterExists.mockResolvedValue(true);
		adapterRead.mockResolvedValue('{ truncated');

		await onloadWithTimers(plugin);

		await plugin.saveSettings();
		expect(saveData).not.toHaveBeenCalled();
	});

	it('treats a file it cannot ask about as present, rather than overwriting it', async () => {
		// An adapter that throws on exists() says nothing about the file. The
		// protective reading is "it is there": overwriting a possibly intact
		// data.json with defaults loses the user's settings for good.
		const { plugin, saveData, adapterExists } = createPlugin([
			undefined,
			undefined,
		]);
		adapterExists.mockRejectedValue(new Error('EACCES'));

		await onloadWithTimers(plugin);

		await plugin.saveSettings();
		expect(saveData).not.toHaveBeenCalled();
	});

	it('carries on when the backup cannot be written', async () => {
		// The backup is best-effort. A read-only plugin folder must not stop
		// the settings themselves from being saved.
		const warn = jest
			.spyOn(console, 'warn')
			.mockImplementation(() => undefined);
		const { plugin, saveData, adapterWrite } = createPlugin([null]);
		adapterWrite.mockRejectedValue(new Error('EROFS'));

		await onloadWithTimers(plugin);
		await plugin.saveSettings();

		expect(saveData).toHaveBeenCalled();
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining('Failed to write settings backup'),
			expect.any(Error),
		);
	});

	it('skips the backup entirely when the plugin folder is unknown', async () => {
		// manifest.dir is optional in Obsidian's own types; with no folder
		// there is nowhere to put a backup and nothing to check for.
		const app = new App();
		const plugin = new AudioRecorderPlugin(
			app,
			partial<PluginManifest>({
				...MANIFEST,
				dir: undefined,
			}),
		);

		const store = plugin as unknown as Record<string, unknown>;
		Object.assign(store, createDataFile(undefined));

		const adapterWrite = jest.fn().mockResolvedValue(undefined);
		const adapterExists = jest.fn().mockResolvedValue(false);
		plugin.app.vault.adapter.write = adapterWrite;
		plugin.app.vault.adapter.exists = adapterExists;

		await onloadWithTimers(plugin);
		await plugin.saveSettings();

		expect(adapterExists).not.toHaveBeenCalled();
		expect(adapterWrite).not.toHaveBeenCalled();
		expect(store.saveData).toHaveBeenCalled();
	});

	it('propagates in-memory settings to the recording manager while saving is blocked', async () => {
		const { plugin, saveData, adapterExists } = createPlugin([
			undefined,
			undefined,
		]);
		adapterExists.mockResolvedValue(true);

		await onloadWithTimers(plugin);

		const manager = at(jest.mocked(RecordingManager).mock.results, 0)
			.value as { updateSettings: jest.Mock };

		// The settings tab mutates the in-memory settings before
		// calling saveSettings; with persistence blocked, the change
		// must still reach the recording manager so the whole session
		// sees one consistent state
		plugin.settings.filePrefix = 'changed-in-session';
		await plugin.saveSettings();

		expect(saveData).not.toHaveBeenCalled();
		expect(manager.updateSettings).toHaveBeenCalledWith(plugin.settings);
	});

	it('primes saved recordings for enhanced player rendering', async () => {
		const { plugin } = createPlugin([null]);

		await onloadWithTimers(plugin);

		const onRecordingSaved = recordingSavedHook();
		const registrar = at(
			jest.mocked(EnhancedPlayerRegistrar).mock.results,
			0,
		).value as {
			primeSavedRecordingsForEnhancement: jest.Mock;
		};

		onRecordingSaved({
			audioPaths: ['recordings/fresh.webm'],
			notePath: 'notes/daily.md',
		});

		expect(
			registrar.primeSavedRecordingsForEnhancement,
		).toHaveBeenCalledWith(['recordings/fresh.webm']);
	});

	it('finishes the save even when the lopsided-stereo check throws', async () => {
		// The check is a fire-and-forget nicety at the end of a recording. A
		// failure there must not surface as an unhandled rejection, and must
		// not stop the rest of the save from being reported.
		const warn = jest
			.spyOn(console, 'warn')
			.mockImplementation(() => undefined);

		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);
		plugin.settings.detectSilentChannelOnSave = true;

		plugin.app.vault.getFileByPath = jest
			.fn()
			.mockReturnValue(createFile('rec.wav'));
		jest.mocked(detectSilentChannel).mockRejectedValue(
			new Error('decode failed'),
		);

		const onRecordingSaved = recordingSavedHook();

		onRecordingSaved({ audioPaths: ['rec.wav'], notePath: null });
		await jest.advanceTimersByTimeAsync(0);

		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining('Silent-channel suggestion failed'),
			expect.any(Error),
		);
	});

	it('treats a rejected settings read as a failed read', async () => {
		// The current Obsidian loadData() never rejects, but that is
		// undocumented internal behavior; a rejection must degrade to
		// the failed-read path instead of breaking onload
		const { plugin, loadData, saveData } = createPlugin([]);
		loadData.mockRejectedValueOnce(new Error('read failure'));

		await onloadWithTimers(plugin);

		// data.json does not exist: defaults apply and saving stays
		// enabled so the file gets created on the next change
		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
		expect(await writesDrivenBySave(plugin, saveData)).toBe(1);
	});

	it('blocks saving when a rejected read hits an existing data.json', async () => {
		const { plugin, loadData, saveData, adapterExists } = createPlugin([]);
		adapterExists.mockResolvedValue(true);
		loadData.mockRejectedValue(new Error('read failure'));

		await onloadWithTimers(plugin);

		await plugin.saveSettings();
		expect(saveData).not.toHaveBeenCalled();
	});

	it('keeps the in-memory settings when a reload read fails', async () => {
		const { plugin, loadData, saveData, adapterExists } = createPlugin([
			{ filePrefix: 'loaded' },
		]);

		await onloadWithTimers(plugin);
		expect(plugin.settings.filePrefix).toBe('loaded');
		// The load recorded the running version as announced; what this
		// test is about is that nothing is written after the reload fails.
		saveData.mockClear();

		// External change arrives while the file is locked: every
		// subsequent read fails
		adapterExists.mockResolvedValue(true);
		loadData.mockResolvedValue(undefined);
		const changePromise = plugin.onExternalSettingsChange();
		await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS);
		await changePromise;

		// The previously loaded settings stay active instead of being
		// replaced with defaults
		expect(plugin.settings.filePrefix).toBe('loaded');

		// Saving stays blocked until a successful reload
		await plugin.saveSettings();
		expect(saveData).not.toHaveBeenCalled();
	});

	it('reloads settings on external settings change', async () => {
		const { plugin, loadData } = createPlugin([{ filePrefix: 'before' }]);

		await onloadWithTimers(plugin);
		loadData.mockResolvedValueOnce({ filePrefix: 'after-sync' });
		expect(plugin.settings.filePrefix).toBe('before');

		await plugin.onExternalSettingsChange();

		expect(plugin.settings.filePrefix).toBe('after-sync');
	});

	describe('new settings in effect', () => {
		/** The double a mocked manager was built as. */
		const built = <T extends object>(
			double: Pick<jest.Mock<T>, 'mock'>,
		): jest.MockedObject<T> =>
			jest.mocked(at(double.mock.results, 0).value);

		/** The settings tab, with a spy on its redraw. */
		const tabOf = (
			plugin: AudioRecorderPlugin,
		): { tab: AudioRecorderSettingTab; update: jest.SpyInstance } => {
			const tab = settingsTabOf(plugin);
			return { tab, update: jest.spyOn(tab, 'update') };
		};

		it.each([
			{
				name: 'a save here',
				change: (plugin: AudioRecorderPlugin) => plugin.saveSettings(),
			},
			{
				name: 'a change that arrived by sync',
				change: (plugin: AudioRecorderPlugin) =>
					plugin.onExternalSettingsChange(),
			},
		])(
			'reach the recorder and the open players after $name',
			async ({ change }) => {
				const { plugin } = createPlugin([{ filePrefix: 'before' }]);
				await onloadWithTimers(plugin);
				await jest.advanceTimersByTimeAsync(0);
				const refresh = built(
					jest.mocked(EnhancedPlayerRegistrar),
				).refresh;
				const recorder = built(jest.mocked(RecordingManager));
				refresh.mockClear();

				await change(plugin);

				expect(refresh).toHaveBeenCalledTimes(1);
				expect(recorder.updateSettings).toHaveBeenLastCalledWith(
					plugin.settings,
				);
				expect(recorder.stopRecording).not.toHaveBeenCalled();
			},
		);

		it('leave the settings tab alone after a save here', async () => {
			const { plugin } = createPlugin([{}]);
			await onloadWithTimers(plugin);
			const { update } = tabOf(plugin);

			await plugin.saveSettings();

			expect(update).not.toHaveBeenCalled();
		});

		it('keep text typed into the tab before they arrived', async () => {
			const { plugin, loadData, saveData } = createPlugin([
				{ filePrefix: 'before' },
			]);
			await onloadWithTimers(plugin);
			await jest.advanceTimersByTimeAsync(0);
			saveData.mockClear();
			loadData.mockResolvedValueOnce({
				filePrefix: 'synced',
				saveFolder: 'Synced',
			});

			await tabOf(plugin).tab.setControlValue('filePrefix', 'typed');
			await plugin.onExternalSettingsChange();
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(saveData.mock.calls).toEqual([
				[
					expect.objectContaining({
						filePrefix: 'typed',
						saveFolder: 'Synced',
					}),
				],
			]);
		});

		it('are not overwritten by text saved while they are being read', async () => {
			const { plugin, loadData, saveData, adapterExists } = createPlugin([
				{ filePrefix: 'before' },
			]);
			await onloadWithTimers(plugin);
			await jest.advanceTimersByTimeAsync(0);
			saveData.mockClear();

			// The first read of the reload fails, so the reload waits before
			// the second one, and the save of the text falls due in that wait.
			adapterExists.mockResolvedValue(true);
			loadData.mockResolvedValueOnce(undefined).mockResolvedValueOnce({
				filePrefix: 'before',
				saveFolder: 'New',
			});

			await tabOf(plugin).tab.setControlValue('filePrefix', 'typed');
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS - 100);

			const reload = plugin.onExternalSettingsChange();
			await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS);
			await reload;
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(saveData.mock.calls).toEqual([
				[
					expect.objectContaining({
						filePrefix: 'typed',
						saveFolder: 'New',
					}),
				],
			]);
		});

		/**
		 * A loaded plugin whose reload is still reading data.json, as it is
		 * while the merge waits on a microphone prompt.
		 */
		const createReloadingSut = async (): Promise<
			PluginHarness & {
				reload: Promise<void>;
				arrived: ReturnType<typeof deferred<unknown>>;
			}
		> => {
			const harness = createPlugin([{ saveFolder: 'Old' }]);
			await onloadWithTimers(harness.plugin);
			await jest.advanceTimersByTimeAsync(0);
			harness.saveData.mockClear();

			const arrived = deferred<unknown>();
			harness.loadData.mockReturnValueOnce(arrived.promise);
			const reload = harness.plugin.onExternalSettingsChange();

			return { ...harness, reload, arrived };
		};

		it('are not overwritten by text typed while they are being read', async () => {
			const { plugin, saveData, reload, arrived } =
				await createReloadingSut();

			typeEdits(tabOf(plugin).tab);
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);
			const whileReading = saveData.mock.calls.length;
			arrived.resolve(ARRIVED);
			await reload;
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(whileReading).toBe(0);
			expect(saveData).toHaveBeenLastCalledWith(
				expect.objectContaining(KEPT),
			);
			expect(plugin.settings).toMatchObject(KEPT);
		});

		it('are not overwritten when the plugin is unloaded while they are read', async () => {
			const { plugin, saveData, reload, arrived } =
				await createReloadingSut();

			const save = plugin.saveSettings();
			await jest.advanceTimersByTimeAsync(0);
			plugin.onunload();
			arrived.resolve({ saveFolder: 'New' });
			await Promise.all([reload, save]);

			expect(saveData).not.toHaveBeenCalled();
			expect(noticeMessages()).toEqual([]);
		});

		/**
		 * The settings tab of a loaded plugin, on screen and with the focus in
		 * one of its fields.
		 */
		const createFocusedSut = async (
			name: string,
			stored: Partial<AudioRecorderSettings> = {},
		): Promise<
			PluginHarness & {
				tab: AudioRecorderSettingTab;
				field: HTMLInputElement;
				/** The field of a named row, as it is on the screen now. */
				inputOf: (name: string) => HTMLInputElement;
				/** Settings that arrive, and the redraw Obsidian does then. */
				sync: (settings: unknown) => Promise<void>;
			}
		> => {
			useDesktopPlatform();
			const harness = createPlugin([
				{ transcriptionEnabled: true, ...stored },
			]);
			await onloadWithTimers(harness.plugin);

			const { tab } = tabOf(harness.plugin);
			document.body.appendChild(tab.containerEl);
			openSettingTab(tab);

			const inputOf = (row: string): HTMLInputElement =>
				rowInput(settingRow(tab.containerEl, row));
			const field = inputOf(name);
			field.focus();

			return {
				...harness,
				tab,
				field,
				inputOf,
				sync: async (settings) => {
					harness.loadData.mockResolvedValueOnce(settings);
					await harness.plugin.onExternalSettingsChange();
					tab.update();
				},
			};
		};

		/** Types text into a field, as one edit. */
		const typeInto = (
			field: HTMLInputElement | HTMLTextAreaElement,
			text: string,
		): void => {
			field.focus();
			field.value = text;
			field.dispatchEvent(new Event('input'));
		};

		it('leave the field being typed in on the screen when Obsidian redraws the tab', async () => {
			const { tab, field, inputOf, sync } =
				await createFocusedSut('Model path');

			typeInto(field, '/models/typed.bin');
			await sync({
				transcriptionEnabled: true,
				localWhisperBinaryPath: '/bin/synced',
				localWhisperModelPath: '/models/synced.bin',
			});

			expect(document.activeElement).toBe(field);
			expect(field.isConnected).toBe(true);
			expect(field.value).toBe('/models/typed.bin');
			expect(inputOf('whisper.cpp binary path').value).toBe(
				'/bin/synced',
			);

			tab.containerEl.remove();
		});

		// A text field stores its whole value on each keystroke, so one still
		// showing the replaced text would write it over the synced one.
		it('are what the next text field shows and edits', async () => {
			const glossary = (
				body: string,
			): Partial<AudioRecorderSettings> => ({
				...SHIPPED_PROFILES_GIVEN,
				profiles: [
					{
						...createProfile(
							ProfileKindId.Dictionary,
							'Boats',
							body,
						),
						id: 'boats',
					},
				],
			});

			const { plugin, tab, field, inputOf, sync } =
				await createFocusedSut('File prefix', {
					fileNameTemplate: '{{prefix}}-old',
					...glossary('Helm'),
				});

			typeInto(field, 'typed');
			await sync({
				transcriptionEnabled: true,
				fileNameTemplate: '{{prefix}}-synced',
				...glossary('Helm\nKeel'),
			});

			const template = inputOf('File name template');
			typeInto(template, `${template.value}X`);
			const terms = rowTextarea(settingRow(tab.containerEl, 'Terms'));
			typeInto(terms, `${terms.value}\nTyped`);
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(plugin.settings).toMatchObject({
				filePrefix: 'typed',
				fileNameTemplate: '{{prefix}}-syncedX',
				profiles: [{ id: 'boats', body: 'Helm\nKeel\nTyped' }],
			});

			tab.containerEl.remove();
		});

		// Obsidian writes a number whenever its field is left, and does not
		// draw the field in use again, so it still shows the old number.
		it.each([
			{ name: 'left as it was drawn', typed: null, expected: 50 },
			{ name: 'edited', typed: '40', expected: 40 },
		])(
			'take the place of the number of a field in use that is $name',
			async ({ typed, expected }) => {
				const { plugin, tab, field, sync } = await createFocusedSut(
					'Part duration',
					{ splitChunkMinutes: 30 },
				);

				await sync({
					transcriptionEnabled: true,
					splitChunkMinutes: 50,
				});

				const drawn = field.value;
				field.value = typed ?? drawn;
				field.blur();
				await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

				expect(drawn).toBe('30');
				expect(plugin.settings.splitChunkMinutes).toBe(expected);
				tab.containerEl.remove();
			},
		);

		// Obsidian passes over the field in use, so it still shows the value
		// that was replaced, and an edit would start from it.
		it.each([
			{
				name: 'File name template',
				key: 'fileNameTemplate',
				old: '{{prefix}}-old',
				synced: '{{prefix}}-synced',
				edited: '{{prefix}}-syncedX',
			},
			{
				name: 'Part duration',
				key: 'splitChunkMinutes',
				old: 30,
				synced: 50,
				edited: 30,
			},
		])(
			'are shown and edited in $name once it was left',
			async ({ name, key, old, synced, edited }) => {
				const { plugin, tab, field, inputOf, sync } =
					await createFocusedSut(name, { [key]: old });

				await sync({ transcriptionEnabled: true, [key]: synced });
				field.blur();
				await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

				const redrawn = inputOf(name);
				expect(redrawn.value).toBe(String(synced));

				typeInto(redrawn, String(edited));
				redrawn.blur();
				await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

				expect(plugin.settings).toMatchObject({ [key]: edited });
				tab.containerEl.remove();
			},
		);

		it('wait for a field the user came back to at once', async () => {
			const { tab, field, inputOf, sync } =
				await createFocusedSut('Model path');
			await sync({
				transcriptionEnabled: true,
				localWhisperModelPath: '/models/synced.bin',
			});

			field.blur();
			field.focus();
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(document.activeElement).toBe(field);

			field.blur();
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(inputOf('Model path').value).toBe('/models/synced.bin');
			tab.containerEl.remove();
		});

		it('leave the field alone when only the window lost the focus', async () => {
			const { tab, field, sync } = await createFocusedSut('Model path');
			await sync({ transcriptionEnabled: true });
			const update = jest.mocked(tab.update).mockClear();

			field.dispatchEvent(new FocusEvent('blur'));
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(update).not.toHaveBeenCalled();
			tab.containerEl.remove();
		});

		it('do not draw a tab that was closed right after the field was left', async () => {
			const { tab, field, sync } = await createFocusedSut('Model path');
			await sync({ transcriptionEnabled: true });
			const update = jest.mocked(tab.update).mockClear();

			field.blur();
			tab.hide();
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(update).not.toHaveBeenCalled();
			tab.containerEl.remove();
		});

		it('leave the field in use on the screen also when the file cannot be read', async () => {
			jest.spyOn(console, 'error').mockImplementation(() => undefined);
			const { plugin, loadData, adapterExists, tab, field } =
				await createFocusedSut('Model path');
			adapterExists.mockResolvedValue(true);
			loadData
				.mockResolvedValueOnce(undefined)
				.mockResolvedValueOnce(undefined);

			const reload = plugin.onExternalSettingsChange();
			await jest.advanceTimersByTimeAsync(RETRY_DELAY_MS);
			await reload;
			tab.update();

			expect(document.activeElement).toBe(field);
			expect(field.isConnected).toBe(true);
			tab.containerEl.remove();
		});
	});

	describe('a save the disk refuses', () => {
		/** A loaded plugin whose disk refuses every save, and its tab. */
		const createRefusedSut = async (): Promise<
			PluginHarness & {
				tab: AudioRecorderSettingTab;
				failures: () => string[];
				/** Lets one save through, to be read back afterwards. */
				acceptOnce: () => void;
			}
		> => {
			jest.spyOn(console, 'error').mockImplementation(() => undefined);
			const harness = createPlugin([{}]);
			await onloadWithTimers(harness.plugin);
			await jest.advanceTimersByTimeAsync(0);

			const { saveData } = harness;
			const accept = saveData.getMockImplementation() as (
				data: unknown,
			) => Promise<void>;
			saveData.mockRejectedValue(new Error('ENOSPC'));
			const tab = settingsTabOf(harness.plugin);

			return {
				...harness,
				tab,
				failures: () =>
					noticeMessages().filter((message) =>
						message.includes('ENOSPC'),
					),
				acceptOnce: () => {
					saveData.mockImplementationOnce(accept);
				},
			};
		};

		it('is shown once for several edits in the settings tab', async () => {
			const { tab, failures } = await createRefusedSut();

			await tab.setControlValue('debug', true);
			await tab.setControlValue('filePrefix', 'a');
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);
			await tab.setControlValue('filePrefix', 'ab');
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);

			expect(failures()).toHaveLength(1);
		});

		it('is shown again after a save somebody waited for went through', async () => {
			const { plugin, tab, acceptOnce, failures } =
				await createRefusedSut();
			await tab.setControlValue('debug', true);
			acceptOnce();
			await plugin.saveSettings();

			await tab.setControlValue('debug', false);

			expect(failures()).toHaveLength(2);
		});

		it('is shown in whole sentences when Obsidian swallowed the failure', async () => {
			jest.spyOn(console, 'error').mockImplementation(() => undefined);
			const harness = createPlugin([{}]);
			await onloadWithTimers(harness.plugin);
			await jest.advanceTimersByTimeAsync(0);
			fillDisk(harness);

			await harness.plugin.saveSettingsInBackground();

			expect(noticeMessages()).toContain(
				'Advanced Audio Recorder: the settings could not be saved: data.json does not hold the settings written to it. ' +
					'Your changes apply until Obsidian closes and are saved with the next change that can be.',
			);
		});

		it('keeps the typed text for settings that arrive later', async () => {
			const { plugin, tab, loadData } = await createRefusedSut();
			typeEdits(tab);
			await jest.advanceTimersByTimeAsync(TEXT_SAVE_DELAY_MS);
			loadData.mockResolvedValueOnce(ARRIVED);

			await plugin.onExternalSettingsChange();

			expect(plugin.settings).toMatchObject(KEPT);
		});

		it('is left to a caller that waits for it', async () => {
			const { plugin, failures } = await createRefusedSut();

			await expect(plugin.saveSettings()).rejects.toThrow('ENOSPC');

			expect(failures()).toEqual([]);
		});

		it('still redraws the rows the change moved', async () => {
			const { tab, failures } = await createRefusedSut();
			const update = jest.spyOn(tab, 'update');

			await tab.setControlValue('transcriptionProvider', 'gemini');

			expect(update).toHaveBeenCalledTimes(1);
			expect(failures()).toHaveLength(1);
		});

		it('still puts the change into effect for this session', async () => {
			const { plugin, tab } = await createRefusedSut();
			const registrar = at(
				jest.mocked(EnhancedPlayerRegistrar).mock.results,
				0,
			).value as { refresh: jest.Mock };
			registrar.refresh.mockClear();

			await tab.setControlValue('debug', true);

			expect(plugin.settings.debug).toBe(true);
			expect(registrar.refresh).toHaveBeenCalledTimes(1);
		});

		it.each([
			{
				name: 'a profile picked for a run',
				choose: (options: TranscriptionModalOptions) =>
					options.onProfileSelected?.(ProfileKindId.Dictionary, ''),
			},
			{
				name: 'a preset saved in the dialog',
				choose: (options: TranscriptionModalOptions) =>
					options.onPresetSaved?.('Mine', ''),
			},
		])('does not reject for $name', async ({ choose }) => {
			const { plugin, failures } = await createRefusedSut();
			const options = internalsOf<{
				createTranscriptionModalOptions(): TranscriptionModalOptions;
			}>(plugin).createTranscriptionModalOptions();

			await choose(options);

			expect(failures()).toHaveLength(1);
		});
	});

	it('gives actions a save that reports a failure itself', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const { plugin, saveData } = createPlugin([{}]);
		await onloadWithTimers(plugin);
		saveData.mockRejectedValue(new Error('ENOSPC'));

		await internalsOf<{ createActionServices(): ActionServices }>(plugin)
			.createActionServices()
			.saveSettingsInBackground();

		expect(noticeMessages()).toContainEqual(
			expect.stringContaining('could not be saved: ENOSPC'),
		);
	});

	it('says once in the settings tab that saving is blocked', async () => {
		const { plugin, adapterExists } = createPlugin([undefined, undefined]);
		adapterExists.mockResolvedValue(true);
		await onloadWithTimers(plugin);
		const tab = settingsTabOf(plugin);

		await tab.setControlValue('debug', true);
		await tab.setControlValue('debug', false);

		expect(
			noticeMessages().filter((message) =>
				message.includes('changes are not saved'),
			),
		).toHaveLength(1);
	});

	describe('a profile whose body is read from a note', () => {
		const NOTE = 'Glossaries/Standup.md';

		/** The glossary as data.json stores it, cached as the given text. */
		const storedGlossary = (body: string): Record<string, unknown> => ({
			...SHIPPED_PROFILES_GIVEN,
			profiles: [
				{
					id: 'g1',
					kind: 'dictionary',
					name: 'Standup',
					body,
					sourcePath: NOTE,
				},
			],
		});

		it('reads the note once the vault is up, and saves what it read', async () => {
			const { plugin, saveData } = createPlugin([
				storedGlossary('Older'),
			]);
			asMockVault(plugin.app.vault).seed([
				{
					path: NOTE,
					content: '---\ntags: [glossary]\n---\n- Kubernetes',
				},
			]);

			await onloadWithTimers(plugin);
			await jest.advanceTimersByTimeAsync(0);

			expect(at(plugin.settings.profiles, 0).body).toBe('- Kubernetes');
			expect(saveData).toHaveBeenCalledWith(
				expect.objectContaining({
					profiles: [
						expect.objectContaining({
							body: '- Kubernetes',
							sourcePath: NOTE,
						}),
					],
				}),
			);
		});

		it('reads the notes again after an external change, and writes nothing back', async () => {
			const { plugin, saveData } = createPlugin([
				storedGlossary('- Kubernetes'),
				// Cached on another device, before the note was last edited.
				storedGlossary('Older'),
			]);
			asMockVault(plugin.app.vault).seed([
				{ path: NOTE, content: '- Kubernetes' },
			]);
			await onloadWithTimers(plugin);
			await jest.advanceTimersByTimeAsync(0);
			saveData.mockClear();

			await plugin.onExternalSettingsChange();

			expect(at(plugin.settings.profiles, 0).body).toBe('- Kubernetes');
			expect(saveData).not.toHaveBeenCalled();
		});
	});

	it('recovers saving after a successful reload', async () => {
		const { plugin, adapterRead, saveData, loadData, adapterExists } =
			createPlugin([undefined, undefined]);
		adapterExists.mockResolvedValue(true);
		adapterRead.mockRejectedValue(new Error('EBUSY'));

		await onloadWithTimers(plugin);
		await plugin.saveSettings();
		expect(saveData).not.toHaveBeenCalled();

		// The file becomes readable again (lock released)
		loadData.mockResolvedValueOnce({ filePrefix: 'recovered' });
		await plugin.onExternalSettingsChange();

		expect(plugin.settings.filePrefix).toBe('recovered');
		await plugin.saveSettings();
		expect(saveData).toHaveBeenCalledTimes(1);
	});
});

describe('AudioRecorderPlugin crash recovery wiring', () => {
	beforeEach(() => {
		jest.useFakeTimers();
	});

	const createTestSession = (): JournalSession => ({
		sessionId: 'session-1',
		startedAt: 1765533600000,
		outputFormat: 'webm',
		recorderFormat: 'webm',
		bitrate: 128000,
		tracks: [],
	});

	it('passes the journal to the RecordingManager', async () => {
		const { plugin } = createPlugin([null]);

		await onloadWithTimers(plugin);

		const journalArg = at(jest.mocked(RecordingManager).mock.calls, 0)[4];
		expect(typeof journalArg?.readJournal).toBe('function');
	});

	it('tells the recorder of a folder that was renamed', async () => {
		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);

		plugin.app.vault.trigger(
			'rename',
			createFile('Meetings/Final'),
			'Meetings/Draft',
		);

		const { followRename } = at(
			jest.mocked(RecordingManager).mock.results,
			0,
		).value as { followRename: jest.Mock };
		expect(followRename).toHaveBeenCalledWith(
			'Meetings/Draft',
			'Meetings/Final',
		);
	});

	it('passes one shared sidecar store to every consumer', async () => {
		// A second RecordingSidecarStore would mean a second cache and a
		// second write chain clobbering the same files, so the manager and
		// the player registrar must receive the very same instance.
		const { plugin } = createPlugin([null]);

		await onloadWithTimers(plugin);

		const managerStore = at(jest.mocked(RecordingManager).mock.calls, 0)[3];
		const registrarStore = at(
			jest.mocked(EnhancedPlayerRegistrar).mock.calls,
			0,
		)[3];
		expect(managerStore).toBeDefined();
		expect(managerStore).toBe(registrarStore);
	});

	it('does not open the recovery modal when nothing is recoverable', async () => {
		const { plugin } = createPlugin([null]);

		await onloadWithTimers(plugin);
		await jest.advanceTimersByTimeAsync(0);

		expect(jest.mocked(RecoveryModal)).not.toHaveBeenCalled();
	});

	it('opens the recovery modal for recoverable sessions', async () => {
		const session = createTestSession();
		jest.mocked(collectRecoverableSessions).mockResolvedValueOnce([
			session,
		]);
		const { plugin } = createPlugin([null]);

		await onloadWithTimers(plugin);
		await jest.advanceTimersByTimeAsync(0);

		expect(jest.mocked(RecoveryModal)).toHaveBeenCalledWith(
			plugin.app,
			[session],
			expect.objectContaining({
				onRecover: expect.any(Function),
				onDiscard: expect.any(Function),
			}),
		);
		const modalInstance = at(jest.mocked(RecoveryModal).mock.results, 0)
			.value as { open: jest.Mock };
		expect(modalInstance.open).toHaveBeenCalled();
	});

	it('does not break onload when the recovery check fails', async () => {
		const consoleErrorSpy = jest
			.spyOn(console, 'error')
			.mockImplementation();
		jest.mocked(collectRecoverableSessions).mockRejectedValueOnce(
			new Error('journal exploded'),
		);
		const { plugin } = createPlugin([null]);

		await expect(onloadWithTimers(plugin)).resolves.toBeUndefined();
		await jest.advanceTimersByTimeAsync(0);

		expect(consoleErrorSpy).toHaveBeenCalledWith(
			expect.stringContaining('Recovery check failed'),
			expect.any(Error),
		);
	});
});

/** The services the plugin handed its menus, every action's. */
function menuServices(): ActionServices {
	return at(jest.mocked(ContextMenu).mock.calls, 0)[1];
}

/** Loads a plugin with no saved data and hands back its action services. */
async function loadedServices(): Promise<ActionServices> {
	const { plugin } = createPlugin([null]);
	await onloadWithTimers(plugin);
	return menuServices();
}

/** The slice of the mocked player registrar these cases drive. */
interface PlayerRegistrarDouble {
	subscribePlayback: jest.Mock;
	currentPlaybackState: jest.Mock;
	openMarkerSearch: jest.Mock;
	markerHits: jest.Mock;
	reloadMarkersFor: jest.Mock;
}

/**
 * Loads a plugin and hands back the two playback paths the registrar gives
 * it: the listener it pushes snapshots to, which is what the status bar
 * renders, and the reader the palette commands pull from.
 * @returns The loaded plugin, its playback listener, and its registrar double
 */
async function pluginWithPlayback(): Promise<{
	plugin: AudioRecorderPlugin;
	onPlayback: (state: PlaybackControlsState | null) => void;
	registrar: PlayerRegistrarDouble;
}> {
	const { plugin } = createPlugin([null]);
	await onloadWithTimers(plugin);
	const registrar = at(jest.mocked(EnhancedPlayerRegistrar).mock.results, 0)
		.value as PlayerRegistrarDouble;
	return {
		plugin,
		registrar,
		onPlayback: registrar.subscribePlayback.mock.calls[0][0] as (
			state: PlaybackControlsState | null,
		) => void,
	};
}

/** Where the plugin reports a new state of the capture. */
interface PluginSurfaces {
	surfaces: { showRecording(status: RecordingStatus): void };
}

describe('AudioRecorderPlugin background transcription status bar', () => {
	beforeEach(() => {
		jest.useFakeTimers();
	});

	/** Builds per-modal background-progress callbacks via the private factory. */
	const buildBackgroundProgress = (
		plugin: AudioRecorderPlugin,
	): NonNullable<TranscriptionModalOptions['backgroundProgress']> => {
		const factory = plugin as unknown as {
			createTranscriptionModalOptions: () => TranscriptionModalOptions;
		};
		const options = factory.createTranscriptionModalOptions();
		if (!options.backgroundProgress) {
			throw new Error('Expected background progress callbacks');
		}
		return options.backgroundProgress;
	};

	const progress = (percent: number, description: string): SaveProgress => ({
		percent,
		description,
	});

	it('renders the most recent minimized transcription and falls back when it clears', async () => {
		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);

		const { renderTranscriptionStatusBar, updateStatusBar } =
			jest.requireMock<typeof import('src/ui/StatusBar')>(
				'src/ui/StatusBar',
			);
		jest.mocked(renderTranscriptionStatusBar).mockClear();

		const first = buildBackgroundProgress(plugin);
		const second = buildBackgroundProgress(plugin);
		const restoreFirst = jest.fn();
		const restoreSecond = jest.fn();

		first.show(progress(10, 'First job'), restoreFirst);
		second.show(progress(60, 'Second job'), restoreSecond);

		// The most recently updated job occupies the single status-bar slot.
		expect(renderTranscriptionStatusBar).toHaveBeenLastCalledWith(
			expect.anything(),
			progress(60, 'Second job'),
			expect.objectContaining({ onActivate: restoreSecond }),
		);

		// Clearing the active job falls back to the other still-minimized job
		// instead of blanking the bar.
		second.clear();
		expect(renderTranscriptionStatusBar).toHaveBeenLastCalledWith(
			expect.anything(),
			progress(10, 'First job'),
			expect.objectContaining({ onActivate: restoreFirst }),
		);

		// Clearing the last job releases the slot to the idle renderer.
		jest.mocked(updateStatusBar).mockClear();
		first.clear();
		expect(jest.mocked(updateStatusBar)).toHaveBeenCalled();
	});

	it('keeps the active job displayed when a superseded job clears', async () => {
		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);

		const { renderTranscriptionStatusBar } =
			jest.requireMock<typeof import('src/ui/StatusBar')>(
				'src/ui/StatusBar',
			);

		const first = buildBackgroundProgress(plugin);
		const second = buildBackgroundProgress(plugin);
		const restoreSecond = jest.fn();

		first.show(progress(10, 'First job'), jest.fn());
		second.show(progress(60, 'Second job'), restoreSecond);

		jest.mocked(renderTranscriptionStatusBar).mockClear();
		// The earlier job finishes while the later one still owns the slot.
		first.clear();
		expect(renderTranscriptionStatusBar).toHaveBeenLastCalledWith(
			expect.anything(),
			progress(60, 'Second job'),
			expect.objectContaining({ onActivate: restoreSecond }),
		);
	});

	it('prioritizes recording, then playback, then minimized transcription', async () => {
		const { plugin, onPlayback } = await pluginWithPlayback();
		const { renderPlaybackStatusBar, renderTranscriptionStatusBar } =
			jest.requireMock<typeof import('src/ui/StatusBar')>(
				'src/ui/StatusBar',
			);
		const playbackState = makePlaybackState();

		onPlayback(playbackState);
		expect(renderPlaybackStatusBar).toHaveBeenLastCalledWith(
			expect.anything(),
			playbackState,
		);

		const background = buildBackgroundProgress(plugin);
		background.show(progress(40, 'Background job'), jest.fn());
		expect(renderPlaybackStatusBar).toHaveBeenLastCalledWith(
			expect.anything(),
			playbackState,
		);

		const { surfaces } = internalsOf<PluginSurfaces>(plugin);
		surfaces.showRecording(RecordingStatus.Recording);
		expect(jest.mocked(updateStatusBar)).toHaveBeenLastCalledWith(
			expect.anything(),
			RecordingStatus.Recording,
			undefined,
			expect.anything(),
			expect.anything(),
		);

		surfaces.showRecording(RecordingStatus.Idle);
		expect(renderPlaybackStatusBar).toHaveBeenLastCalledWith(
			expect.anything(),
			playbackState,
		);

		onPlayback(null);
		expect(renderTranscriptionStatusBar).toHaveBeenLastCalledWith(
			expect.anything(),
			progress(40, 'Background job'),
			expect.anything(),
		);
	});

	it('does not rebuild recording controls when playback updates mid-recording', async () => {
		const { plugin, onPlayback } = await pluginWithPlayback();
		const { renderPlaybackStatusBar, updateStatusBar } =
			jest.requireMock<typeof import('src/ui/StatusBar')>(
				'src/ui/StatusBar',
			);

		const { surfaces } = internalsOf<PluginSurfaces>(plugin);
		surfaces.showRecording(RecordingStatus.Recording);
		jest.mocked(updateStatusBar).mockClear();
		jest.mocked(renderPlaybackStatusBar).mockClear();

		// A timeupdate-driven playback snapshot arrives while recording owns the
		// status bar. It must be stored without repainting, so the recording
		// controls (and their live stats) are never rebuilt out from under the
		// 200 ms live-stat cadence.
		const playbackState = makePlaybackState({
			markersEnabled: false,
			chaptersEnabled: false,
		});
		onPlayback(playbackState);

		expect(jest.mocked(updateStatusBar)).not.toHaveBeenCalled();
		expect(renderPlaybackStatusBar).not.toHaveBeenCalled();
	});

	it('drives the playback the registry reports, not the one on screen', async () => {
		const { plugin, onPlayback, registrar } = await pluginWithPlayback();
		const rendered = makePlaybackState();
		const live = makePlaybackState();

		// The status bar is still showing a playback the registry has since
		// let go of, so the command has nothing to drive and says so
		onPlayback(rendered);
		expect(
			asMockPlugin(plugin).invokeCommand(COMMAND_IDS.togglePlayback),
		).toBe(false);

		registrar.currentPlaybackState.mockReturnValue(live);

		expect(
			asMockPlugin(plugin).invokeCommand(COMMAND_IDS.togglePlayback),
		).toBe(true);
		// The pushed snapshot is never what a command acts on
		expect(live.onTogglePlay).toHaveBeenCalledTimes(1);
		expect(rendered.onTogglePlay).not.toHaveBeenCalled();

		registrar.currentPlaybackState.mockReturnValue(null);
		expect(
			asMockPlugin(plugin).invokeCommand(COMMAND_IDS.togglePlayback),
		).toBe(false);
	});
});

describe('AudioRecorderPlugin silent-channel suggestion', () => {
	function primedPlugin(overrides?: Partial<typeof DEFAULT_SETTINGS>): {
		plugin: AudioRecorderPlugin;
		hooks: SilentChannelHooks;
		file: TFile;
	} {
		const { plugin } = createPlugin([{}]);
		const file = createFile('rec.wav');
		plugin.app.vault.getFileByPath = jest.fn().mockReturnValue(file);
		const hooks = plugin as unknown as SilentChannelHooks;
		hooks.settings = {
			...DEFAULT_SETTINGS,
			detectSilentChannelOnSave: true,
			...overrides,
		};
		hooks.playerRegistrar = {
			primeSavedRecordingsForEnhancement: jest.fn(),
		};
		hooks.encodingWorker = null;
		return { plugin, hooks, file };
	}

	beforeEach(() => {
		jest.mocked(detectSilentChannel).mockReset();
		mockConversionModalOpen.mockClear();
		jest.mocked(ConversionModal).mockClear();
	});

	it('prompts a mono conversion for a lopsided stereo recording', async () => {
		const { hooks, file } = primedPlugin();
		jest.mocked(detectSilentChannel).mockResolvedValue({
			silentChannel: 1,
			audioChannel: 0,
			keepMode: 'mono-left',
		});
		// The Notice/DOM path is exercised through showSilentChannelNotice;
		// here we assert the detection-to-prompt wiring without the Notice
		const noticeSpy = jest
			.spyOn(hooks, 'showSilentChannelNotice')
			.mockImplementation(() => undefined);

		await hooks.maybeSuggestMonoConversion({
			audioPaths: ['rec.wav'],
			notePath: null,
		});

		expect(jest.mocked(detectSilentChannel)).toHaveBeenCalledWith(
			expect.anything(),
			file,
			{ knownDurationSeconds: undefined },
		);
		expect(noticeSpy).toHaveBeenCalledWith([
			{ file, keepMode: 'mono-left', silentSide: 'right' },
		]);
	});

	it('labels a silent left channel and keeps the right', async () => {
		const { hooks, file } = primedPlugin();
		jest.mocked(detectSilentChannel).mockResolvedValue({
			silentChannel: 0,
			audioChannel: 1,
			keepMode: 'mono-right',
		});
		const noticeSpy = jest
			.spyOn(hooks, 'showSilentChannelNotice')
			.mockImplementation(() => undefined);

		await hooks.maybeSuggestMonoConversion({
			audioPaths: ['rec.wav'],
			notePath: null,
		});

		expect(noticeSpy).toHaveBeenCalledWith([
			{ file, keepMode: 'mono-right', silentSide: 'left' },
		]);
	});

	it('checks the first saved file of every track sequentially', async () => {
		const { plugin, hooks } = primedPlugin();
		const first = { path: 'loopback.webm', name: 'loopback.webm' };
		const second = { path: 'mic.webm', name: 'mic.webm' };
		plugin.app.vault.getFileByPath = jest.fn((path: string) =>
			path === first.path ? first : second,
		) as unknown as (path: string) => TFile | null;

		jest.mocked(detectSilentChannel)
			.mockResolvedValueOnce(null)
			.mockResolvedValueOnce({
				silentChannel: 1,
				audioChannel: 0,
				keepMode: 'mono-left',
			});

		const noticeSpy = jest
			.spyOn(hooks, 'showSilentChannelNotice')
			.mockImplementation(() => undefined);

		await hooks.maybeSuggestMonoConversion({
			audioPaths: [first.path, second.path],
			notePath: null,
			durationSeconds: 30,
			trackFiles: [
				{ trackIndex: 0, files: [first.path, 'loopback-part2.webm'] },
				{ trackIndex: 1, files: [second.path, 'mic-part2.webm'] },
			],
		});

		expect(jest.mocked(detectSilentChannel)).toHaveBeenNthCalledWith(
			1,
			expect.anything(),
			first,
			{ knownDurationSeconds: 30 },
		);
		expect(jest.mocked(detectSilentChannel)).toHaveBeenNthCalledWith(
			2,
			expect.anything(),
			second,
			{ knownDurationSeconds: 30 },
		);
		expect(noticeSpy).toHaveBeenCalledWith([
			{ file: second, keepMode: 'mono-left', silentSide: 'right' },
		]);
	});

	it('does nothing when the setting is disabled', async () => {
		const { hooks } = primedPlugin({ detectSilentChannelOnSave: false });

		await hooks.maybeSuggestMonoConversion({
			audioPaths: ['rec.wav'],
			notePath: null,
		});

		expect(jest.mocked(detectSilentChannel)).not.toHaveBeenCalled();
	});

	it('does nothing when no lopsided channel is detected', async () => {
		const { hooks } = primedPlugin();
		jest.mocked(detectSilentChannel).mockResolvedValue(null);
		const noticeSpy = jest.spyOn(hooks, 'showSilentChannelNotice');

		await hooks.maybeSuggestMonoConversion({
			audioPaths: ['rec.wav'],
			notePath: null,
		});

		expect(noticeSpy).not.toHaveBeenCalled();
	});

	it('does nothing when there are no saved files', async () => {
		const { hooks } = primedPlugin();

		await hooks.maybeSuggestMonoConversion({
			audioPaths: [],
			notePath: null,
		});

		expect(jest.mocked(detectSilentChannel)).not.toHaveBeenCalled();
	});

	it('abandons a run that a newer recording superseded', async () => {
		// Two recordings finishing close together: the older scan must not
		// prompt about a file the user has already moved past, and must stop
		// before spending another decode on it.
		const { plugin, hooks } = primedPlugin();
		let superseded = false;

		jest.mocked(detectSilentChannel).mockImplementation(async () => {
			if (!superseded) {
				// A second save lands while the first scan is mid-file.
				superseded = true;
				await hooks.maybeSuggestMonoConversion({
					audioPaths: ['newer.wav'],
					notePath: null,
				});
			}
			return null;
		});

		plugin.app.vault.getFileByPath = jest
			.fn()
			.mockReturnValue(createFile('rec.wav'));

		await hooks.maybeSuggestMonoConversion({
			audioPaths: ['a.wav', 'b.wav'],
			notePath: null,
			trackFiles: [
				{ trackIndex: 0, files: ['a.wav'] },
				{ trackIndex: 1, files: ['b.wav'] },
			],
		});

		// The superseded run stops after its first candidate rather than
		// scanning the second.
		expect(jest.mocked(detectSilentChannel)).toHaveBeenCalledTimes(2);
	});

	it('skips a path whose file is gone by the time the scan reaches it', async () => {
		const { plugin, hooks } = primedPlugin();
		plugin.app.vault.getFileByPath = jest.fn().mockReturnValue(null);

		await hooks.maybeSuggestMonoConversion({
			audioPaths: ['deleted.wav'],
			notePath: null,
		});

		expect(jest.mocked(detectSilentChannel)).not.toHaveBeenCalled();
	});

	it('opens the conversion dialog preset to the kept channel', () => {
		const { hooks, file } = primedPlugin();

		hooks.openMonoConversion(file, 'mono-left');

		expect(jest.mocked(ConversionModal)).toHaveBeenCalledTimes(1);
		expect(at(jest.mocked(ConversionModal).mock.calls, 0)[3]).toEqual(
			expect.objectContaining({ initialChannelMode: 'mono-left' }),
		);
		expect(mockConversionModalOpen).toHaveBeenCalled();
	});

	it('has the dialog read the settings as they are when it converts', () => {
		const { hooks, file } = primedPlugin();
		hooks.openMonoConversion(file, 'mono-left');
		const settings = at(
			jest.mocked(ConversionModal).mock.calls,
			0,
		)[2] as () => unknown;

		hooks.settings = { ...DEFAULT_SETTINGS };

		expect(settings()).toBe(hooks.settings);
	});

	it('gives the dialog the encoder the rest of the plugin shares', () => {
		// A second worker would spin up a second encoder process for what is
		// the same session's work.
		const { hooks, file } = primedPlugin();

		hooks.openMonoConversion(file, 'mono-left');
		const options = at(jest.mocked(ConversionModal).mock.calls, 0)[3] as {
			getWorkerClient: () => unknown;
		};

		expect(options.getWorkerClient()).toBe(hooks.encodingWorker);
	});

	it('enhances the converted file, so its player appears without a reload', () => {
		const { hooks, file } = primedPlugin();
		hooks.openMonoConversion(file, 'mono-left');
		const options = at(jest.mocked(ConversionModal).mock.calls, 0)[3] as {
			onConverted: (path: string) => void;
		};

		options.onConverted('Recordings/take-mono.wav');

		expect(
			hooks.playerRegistrar.primeSavedRecordingsForEnhancement,
		).toHaveBeenCalledWith(['Recordings/take-mono.wav']);
	});

	it('renders a native keyboard-accessible action and hides a single notice on click', () => {
		const { hooks, file } = primedPlugin();
		const openSpy = jest
			.spyOn(hooks, 'openMonoConversion')
			.mockImplementation(() => undefined);

		hooks.showSilentChannelNotice([
			{ file, keepMode: 'mono-left', silentSide: 'right' },
		]);

		const notice = jest.mocked(Notice).mock.instances.at(-1) as unknown as {
			message: DocumentFragment;
			hide: jest.Mock;
		};
		const button = el<HTMLButtonElement>(
			notice.message,
			MODAL.silentChannelConvert,
		);

		// A native button, Obsidian's ButtonComponent, is what makes the
		// action reachable from the keyboard. A notice holds no form, so the
		// button's type submits nothing whatever it is.
		expect(button.tagName).toBe('BUTTON');

		button.click();
		expect(notice.hide).toHaveBeenCalled();
		expect(openSpy).toHaveBeenCalledWith(file, 'mono-left');
	});

	it('replaces a previous persistent silent-channel notice', () => {
		const { hooks, file } = primedPlugin();
		hooks.showSilentChannelNotice([
			{ file, keepMode: 'mono-left', silentSide: 'right' },
		]);
		const first = jest.mocked(Notice).mock.instances.at(-1) as unknown as {
			hide: jest.Mock;
		};

		hooks.showSilentChannelNotice([
			{ file, keepMode: 'mono-left', silentSide: 'right' },
		]);

		expect(first.hide).toHaveBeenCalled();
	});

	it('renders one conversion action per affected track', () => {
		const { hooks, file } = primedPlugin();
		const second = { path: 'mic-2.wav', name: 'mic-2.wav' };
		const openSpy = jest
			.spyOn(hooks, 'openMonoConversion')
			.mockImplementation(() => undefined);

		hooks.showSilentChannelNotice([
			{ file, keepMode: 'mono-left', silentSide: 'right' },
			{ file: second, keepMode: 'mono-right', silentSide: 'left' },
		]);

		const notice = jest.mocked(Notice).mock.instances.at(-1) as unknown as {
			message: DocumentFragment;
			hide: jest.Mock;
		};
		const buttons = allEls<HTMLButtonElement>(
			notice.message,
			MODAL.silentChannelConvert,
		);
		expect(buttons).toHaveLength(2);

		at(buttons, 1).click();
		expect(openSpy).toHaveBeenCalledWith(second, 'mono-right');
		// Keep the aggregate notice available so the other file can be fixed.
		expect(notice.hide).not.toHaveBeenCalled();
	});
});

describe('AudioRecorderPlugin searching the vault for a marker', () => {
	it('offers the search from any note, and opens it on the registrar', async () => {
		const { plugin, registrar } = await pluginWithPlayback();

		// Bound to no file and no playback, so unlike the file and playback
		// commands it is available with nothing open at all
		expect(
			asMockPlugin(plugin).invokeCommand(COMMAND_IDS.searchMarkers),
		).toBe(true);
		expect(registrar.openMarkerSearch).toHaveBeenCalledTimes(1);
	});

	it('lists the markers on the command line from the same index', async () => {
		const { plugin, registrar } = await pluginWithPlayback();

		await asMockPlugin(plugin).invokeCliCommand(`${MANIFEST.id}:markers`);

		expect(registrar.markerHits).toHaveBeenCalledTimes(1);
	});

	it('reloads the markers a player shows once an action changed them', async () => {
		const { registrar } = await pluginWithPlayback();
		const services = menuServices();

		services.onMarkersChanged('Recordings/a.webm');

		expect(registrar.reloadMarkersFor).toHaveBeenCalledWith(
			'Recordings/a.webm',
		);
	});
});

describe('AudioRecorderPlugin asking which target a command is for', () => {
	it('opens a picker when the command could run on several', async () => {
		const { plugin } = createPlugin([{ transcriptionEnabled: true }]);
		asMockVault(plugin.app.vault).seed([
			{ path: 'Recordings/a.webm', data: new ArrayBuffer(8) },
			{ path: 'Archive/b.webm', data: new ArrayBuffer(8) },
		]);
		await onloadWithTimers(plugin);

		expect(
			asMockPlugin(plugin).invokeCommand(COMMAND_IDS.transcribeFolder),
		).toBe(true);

		const picker = modalInstances.at(-1);
		if (!(picker instanceof ActionTargetModal)) {
			throw new Error('The palette opened no target picker');
		}
		expect(
			picker.getItems().map((target) => picker.getItemText(target)),
		).toEqual(['the whole vault', 'Archive', 'Recordings']);
	});
});

// The queue is wired in three places - the folder menu, the palette command,
// and the offer to carry on after a restart - and each is a closure that has
// to reach the one coordinator the plugin built.
describe('AudioRecorderPlugin transcription queue', () => {
	/** The coordinator the plugin built, every method a spy. */
	type CoordinatorDouble = Record<
		| 'queueFolder'
		| 'open'
		| 'resumeIfPending'
		| 'enqueueFolder'
		| 'status'
		| 'start'
		| 'pause'
		| 'clear'
		| 'remove',
		jest.Mock
	>;

	function coordinator(): CoordinatorDouble {
		return at(jest.mocked(QueueCoordinator).mock.results, 0)
			.value as CoordinatorDouble;
	}

	it('offers to carry on with a queue a previous session left', async () => {
		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);

		expect(coordinator().resumeIfPending).toHaveBeenCalledTimes(1);
	});

	it('shows the queue from the palette', async () => {
		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);

		expect(
			asMockPlugin(plugin).invokeCommand(
				COMMAND_IDS.openTranscriptionQueue,
			),
		).toBe(true);

		expect(coordinator().open).toHaveBeenCalledTimes(1);
	});

	/** A finished pipeline run, as the mocked pipeline answers. */
	const finishedRun = {
		transcript: { segments: [], speakers: [] },
		missingParts: [],
		cost: {
			engineId: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			usd: 0,
			usage: {},
		},
	};

	/** What the plugin handed the queue runner it built. */
	function runnerDeps(): QueueRunnerDeps {
		return at(jest.mocked(QueueRunner).mock.calls, 0)[0];
	}

	/** One queued run of a.webm, as the runner asks for it. */
	function queuedRun(deps: QueueRunnerDeps): RecordingTranscriptionRequest {
		return {
			file: partial<TFile>({ path: 'a.webm' }),
			settings: deps.getSettings(),
			notePath: 'a.webm',
			durationSeconds: () => null,
		};
	}

	it('gives the runner the live settings and the plugin transcription run', async () => {
		const { transcribeFile } = jest.requireMock<{
			transcribeFile: jest.Mock;
		}>('src/transcription/runTranscription');
		let settingsFromRun: unknown = null;
		transcribeFile.mockImplementation(
			(_app: unknown, getSettings: () => AudioRecorderSettings) => {
				settingsFromRun = getSettings();
				return Promise.resolve(finishedRun);
			},
		);
		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);
		const deps = runnerDeps();

		// Read live rather than captured, so a settings change during a long
		// queue reaches the recordings still to run
		expect(deps.getSettings()).toBe(plugin.settings);
		await deps.transcriber.transcribe(queuedRun(deps));

		expect(transcribeFile).toHaveBeenCalledTimes(1);
		expect(settingsFromRun).toEqual(plugin.settings);
	});

	// A queued run was the only run wired without the sidecar store, so it
	// registered neither the files it wrote nor the parts it lost: a rename
	// afterwards could not follow its transcript, its speakers kept the
	// engine's labels, and "Transcribe the parts that failed" answered that
	// nothing was missing from a transcript with a hole in it.
	it('gives a queued run the same sidecar store the rest of the plugin writes through', async () => {
		const { transcribeFile } = jest.requireMock<{
			transcribeFile: jest.Mock;
		}>('src/transcription/runTranscription');
		transcribeFile.mockResolvedValue(finishedRun);
		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);
		const deps = runnerDeps();
		const services = menuServices();

		await deps.transcriber.transcribe(queuedRun(deps));

		// The same store, not merely a store: every writer of a recording's
		// sidecar has to serialize on one write chain.
		expect(at(transcribeFile.mock.calls, 0)[3]).toEqual(
			expect.objectContaining({
				notePathForLinks: 'a.webm',
				sidecar: services.recordingSidecar,
			}),
		);
	});

	it('gives the coordinator the live settings too', async () => {
		const { plugin } = createPlugin([null]);
		await onloadWithTimers(plugin);
		const deps = at(jest.mocked(QueueCoordinator).mock.calls, 0)[0] as {
			getSettings: () => AudioRecorderSettings;
		};

		expect(deps.getSettings()).toBe(plugin.settings);
	});

	it('hands the folder menu the same queue', async () => {
		const services = await loadedServices();

		await services.transcriptionQueue.queueFolder(
			partial<TFolder>({ path: 'Recordings' }),
		);
		services.transcriptionQueue.open();

		expect(coordinator().queueFolder).toHaveBeenCalledWith(
			expect.objectContaining({ path: 'Recordings' }),
		);
		expect(coordinator().open).toHaveBeenCalledTimes(1);
	});

	it('hands the command line the same queue', async () => {
		const services = await loadedServices();
		const queue = services.transcriptionQueue;
		const folder = partial<TFolder>({ path: 'Recordings' });

		await expect(queue.enqueueFolder(folder)).resolves.toEqual({
			found: 2,
			added: 1,
		});
		await expect(queue.status()).resolves.toEqual({
			entries: [],
			paused: true,
			running: false,
		});
		queue.start();
		queue.pause();
		queue.clear();
		expect(queue.remove('a.webm')).toBe(true);

		expect(coordinator().enqueueFolder).toHaveBeenCalledWith(folder);
		expect(coordinator().start).toHaveBeenCalledTimes(1);
		expect(coordinator().pause).toHaveBeenCalledTimes(1);
		expect(coordinator().clear).toHaveBeenCalledTimes(1);
		expect(coordinator().remove).toHaveBeenCalledWith('a.webm');
	});

	it('answers the command line as an empty queue before it has been built', async () => {
		const { plugin } = createPlugin([null]);
		const queue = internalsOf<{ createActionServices(): ActionServices }>(
			plugin,
		).createActionServices().transcriptionQueue;

		await expect(
			queue.enqueueFolder(partial<TFolder>({ path: 'Recordings' })),
		).resolves.toEqual({ found: 0, added: 0 });
		await expect(queue.status()).resolves.toEqual({
			entries: [],
			paused: false,
			running: false,
		});
		expect(queue.remove('a.webm')).toBe(false);
		expect(() => {
			queue.start();
			queue.pause();
			queue.clear();
		}).not.toThrow();
	});

	// An action that grows a profile (a roster by a rename) changes the live
	// settings outside the tab, and an open page still showing the old text
	// would store it back over the change.
	it('lets an action draw the open settings tab again', async () => {
		const { plugin } = createPlugin([null]);
		await startPlugin(plugin);
		const tab = at(asMockPlugin(plugin).settingTabs, 0);
		const update = jest.spyOn(
			tab as unknown as { update(): void },
			'update',
		);

		internalsOf<{
			createActionServices(): ActionServices;
		}>(plugin)
			.createActionServices()
			.redrawSettings();

		expect(update).toHaveBeenCalledTimes(1);
	});

	it('answers the folder menu before the queue has been built', async () => {
		// The menu is wired during load, ahead of the queue, and its entries
		// read the field when they are clicked rather than when they were
		// wired. A load that stopped in between left them dereferencing a
		// field that was never assigned.
		const { plugin } = createPlugin([null]);
		const services = internalsOf<{
			createActionServices(): ActionServices;
		}>(plugin).createActionServices();

		expect(() => {
			services.transcriptionQueue.open();
		}).not.toThrow();
		await expect(
			services.transcriptionQueue.queueFolder(
				partial<TFolder>({ path: 'Recordings' }),
			),
		).resolves.toBeUndefined();
	});
});

// The dialog that says what changed. Most of its outcomes show nothing, and
// each of them is a different reason, so the version that gets recorded
// matters as much as the dialog that opens.
describe('AudioRecorderPlugin announcing what changed', () => {
	/** The version the tests run the plugin as. */
	const RUNNING_VERSION = '1.0.2';

	/**
	 * Loads a plugin and lets the announcement settle.
	 *
	 * The version is recorded through saveSettings, which is started and not
	 * awaited so that a slow write never holds up the workspace.
	 * @param plugin - The plugin to load
	 */
	async function settle(plugin: AudioRecorderPlugin): Promise<void> {
		await startPlugin(plugin);
		await drainPromises();
	}

	/**
	 * Loads the plugin over a stored config and lets the announcement settle.
	 * @param stored - What data.json holds
	 * @returns The loaded plugin and its persistence spies
	 */
	async function announceOver(
		stored: Record<string, unknown>,
	): Promise<PluginHarness> {
		const harness = createPlugin([stored], RUNNING_VERSION);
		await settle(harness.plugin);
		return harness;
	}

	/**
	 * The dialog the plugin opened, asserting it is the release notes.
	 * @returns What the dialog is showing
	 */
	function announcedNotes(): string {
		const dialog = at(modalInstances, modalInstances.length - 1, 'dialog');
		expect(dialog).toBeInstanceOf(ReleaseNotesModal);
		return textOf(dialog.contentEl, MODAL.releaseNotes);
	}

	/**
	 * The version the last write to data.json recorded as announced.
	 * @param saveData - The persistence spy of the loaded plugin
	 * @returns What that write stated, so each test asserts it itself
	 */
	function announcedVersion(saveData: jest.Mock): unknown {
		const [written] = at(
			saveData.mock.calls,
			saveData.mock.calls.length - 1,
			'write',
		) as [{ lastReleaseNotesVersion?: unknown }];
		return written.lastReleaseNotesVersion;
	}

	it('shows what changed since the version last announced', async () => {
		await announceOver({ lastReleaseNotesVersion: '1.0.0' });

		expect(announcedNotes()).toContain('# 1.0.1');
	});

	it('records the version it announced, so the next start is quiet', async () => {
		const { saveData } = await announceOver({
			lastReleaseNotesVersion: '1.0.0',
		});

		expect(modalInstances).toHaveLength(1);
		expect(announcedVersion(saveData)).toBe(RUNNING_VERSION);
	});

	it('still shows what changed when recording the version fails', async () => {
		// data.json can be unwritable: a full disk, a sync lock. The dialog is
		// what the update was about, and the bookkeeping failing is no reason
		// to withhold it.
		const harness = createPlugin(
			[{ lastReleaseNotesVersion: '1.0.0' }],
			RUNNING_VERSION,
		);
		harness.saveData.mockRejectedValue(new Error('disk full'));

		await settle(harness.plugin);

		expect(announcedNotes()).toContain('# 1.0.1');
	});

	it('says nothing when the running version is the one on record', async () => {
		const { saveData } = await announceOver({
			lastReleaseNotesVersion: RUNNING_VERSION,
		});

		expect(modalInstances).toHaveLength(0);
		expect(saveData).not.toHaveBeenCalled();
	});

	it.each([
		// Both look the same from here: nothing has been announced in this
		// vault yet. Neither is an update, so neither is greeted with the
		// history of a plugin the user has not been running.
		{ name: 'a first install', stored: {} },
		{
			name: 'a config written before the dialog existed',
			stored: { recordingFormat: 'mp3' },
		},
	])(
		'shows nothing on $name, and records where it starts',
		async ({ stored }) => {
			const { saveData } = await announceOver(stored);

			expect(modalInstances).toHaveLength(0);
			expect(announcedVersion(saveData)).toBe(RUNNING_VERSION);
		},
	);

	it('records the version even when the dialog is turned off', async () => {
		// Otherwise turning it back on months later opens on every release
		// since, which is the flood the switch was thrown to avoid.
		const { saveData } = await announceOver({
			lastReleaseNotesVersion: '1.0.0',
			showReleaseNotes: false,
		});

		expect(modalInstances).toHaveLength(0);
		expect(announcedVersion(saveData)).toBe(RUNNING_VERSION);
	});

	it('opens no dialog when there is nothing on record to say', async () => {
		// A build from between releases, or a version so old its entry has
		// since been pruned from the catalogue. Here it is a config naming a
		// version the installed plugin has never heard of.
		const { saveData } = await announceOver({
			lastReleaseNotesVersion: '9.9.9',
		});

		expect(modalInstances).toHaveLength(0);
		expect(announcedVersion(saveData)).toBe(RUNNING_VERSION);
	});

	it('stays out of the way while the settings file is unreadable', async () => {
		// Saving is blocked in that state, so recording the version would fail
		// and report itself as a Notice about settings, next to a dialog the
		// user would meet again on the next start anyway.
		jest.useFakeTimers();
		const harness = createPlugin([undefined, undefined], RUNNING_VERSION);
		harness.adapterExists.mockResolvedValue(true);
		harness.adapterRead.mockRejectedValue(new Error('locked'));

		await onloadWithTimers(harness.plugin);
		await jest.advanceTimersByTimeAsync(0);

		expect(modalInstances).toHaveLength(0);
		expect(harness.saveData).not.toHaveBeenCalled();
	});

	it('offers every release on record from the palette', async () => {
		// Asked for rather than met after an update, so what it shows is not
		// bounded by what was last announced.
		const { plugin } = await announceOver({
			lastReleaseNotesVersion: RUNNING_VERSION,
		});

		expect(
			asMockPlugin(plugin).invokeCommand(COMMAND_IDS.showReleaseNotes),
		).toBe(true);

		expect(announcedNotes()).toContain(`# ${RUNNING_VERSION}`);
	});
});
