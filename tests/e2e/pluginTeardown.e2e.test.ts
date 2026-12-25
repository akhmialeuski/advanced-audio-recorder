/**
 * Unloading the plugin from every state its load can leave it in.
 *
 * Obsidian unloads a plugin whose load finished, one whose load threw, and one
 * whose load is still waiting for the disk. Whatever was built by then has to
 * be released, in an order the releases depend on, and nothing may be built or
 * registered afterwards. The recorder, the player and the menus are the real
 * ones here, unlike in the other e2e suites, because what is under test is
 * what they leave behind.
 * @module tests/e2e/pluginTeardown.e2e.test
 */

import { App, type TFile } from 'obsidian';
import AudioRecorderPlugin from 'src/main';
import { RecordingsBase } from 'src/bases/RecordingsBase';
import type { ActionServices } from 'src/actions/core/actionServices';
import { EncodingWorkerClient } from 'src/audio/EncodingWorkerClient';
import { EnhancedPlayerRegistrar } from 'src/player/EnhancedPlayerRegistrar';
import { QuickNoteController } from 'src/quicknotes/QuickNoteController';
import { RecordingManager } from 'src/recording/RecordingManager';
import { collectRecoverableSessions } from 'src/recording/RecoveryService';
import type { JournalSession } from 'src/recording/SessionJournal';
import { detectSilentChannel } from 'src/recording/silentChannelDetector';
import { QueueCoordinator } from 'src/transcription/QueueCoordinator';
import { TranscriptionQueue } from 'src/transcription/TranscriptionQueue';
import { TranscriptionService } from 'src/transcription/TranscriptionService';
import { RecordingStatus } from 'src/types';
import { RecordingBanner } from 'src/ui/RecordingBanner';
import { TranscriptionModal } from 'src/ui/TranscriptionModal';
import { getDefaultDeviceId } from 'src/utils/DeviceUtils';
import { at } from '../helpers/assertions';
import { deferred, drainPromises, waitFor } from '../helpers/async';
import { internalsOf, partial } from '../helpers/doubles';
import {
	asMockApp,
	asMockPlugin,
	asMockVault,
	startPlugin,
} from '../helpers/obsidianMock';
import { useMobilePlatform } from '../helpers/platform';
import { loadPlugin, MANIFEST } from '../helpers/pluginHarness';
import {
	modalInstances,
	noticeInstances,
	noticeMessages,
} from '../mocks/obsidian';

jest.mock('src/recording/RecordingManager', () =>
	jest.requireActual<object>('src/recording/RecordingManager'),
);
jest.mock('src/player/EnhancedPlayerRegistrar', () =>
	jest.requireActual<object>('src/player/EnhancedPlayerRegistrar'),
);
jest.mock('src/actions/ContextMenu', () =>
	jest.requireActual<object>('src/actions/ContextMenu'),
);
jest.mock('src/recording/silentChannelDetector', () => ({
	detectSilentChannel: jest.fn().mockResolvedValue(null),
}));

jest.mock('src/utils/DeviceUtils', () => ({
	...jest.requireActual<object>('src/utils/DeviceUtils'),
	getDefaultDeviceId: jest.fn().mockResolvedValue(''),
}));

/** Quick notes on, so their button and their controller are both in play. */
const QUICK_NOTES_ON = {
	transcriptionEnabled: true,
	quickNotesEnabled: true,
	whisperApiKey: 'sk-test',
};

/** What the plugin releases, in the order it has to. */
const RELEASES = [
	'player',
	'queue run',
	'queue write',
	'recordings base',
	'dictation',
	'recorder',
	'banner',
	'encoding worker',
] as const;

type Release = (typeof RELEASES)[number];

/**
 * Watches every release, still running it.
 * @returns The releases in the order they ran, one entry per call
 */
function watchReleases(): Release[] {
	const ran: Release[] = [];

	const watch = <K extends string>(
		prototype: Record<K, () => unknown>,
		method: K,
		release: Release,
	): void => {
		const original = prototype[method];
		jest.spyOn(
			prototype as Record<string, () => unknown>,
			method,
		).mockImplementation(function (this: unknown) {
			ran.push(release);
			return original.call(this);
		});
	};

	watch(EnhancedPlayerRegistrar.prototype, 'dispose', 'player');
	watch(QueueCoordinator.prototype, 'stop', 'queue run');
	watch(TranscriptionQueue.prototype, 'flush', 'queue write');
	watch(RecordingsBase.prototype, 'release', 'recordings base');

	watch(QuickNoteController.prototype, 'cancel', 'dictation');
	watch(RecordingManager.prototype, 'cleanup', 'recorder');
	watch(RecordingBanner.prototype, 'hide', 'banner');
	watch(EncodingWorkerClient.prototype, 'terminate', 'encoding worker');

	return ran;
}

/**
 * Handlers still subscribed to anything the app publishes.
 * @param app - The app the plugin ran in
 * @returns How many there are
 */
function liveHandlers(app: App): number {
	const { vault, workspace, metadataCache, secretStorage } = asMockApp(app);
	return [vault, workspace, metadataCache, secretStorage].reduce(
		(total, events) => total + events.countHandlers(),
		0,
	);
}

/**
 * Holds the callbacks the plugin puts off until the layout is ready, as
 * Obsidian does while it is starting.
 * @param app - The app the plugin will load into
 * @returns Reports the layout ready, running what was put off
 */
function holdLayout(app: App): () => void {
	const waiting: (() => void)[] = [];
	asMockApp(app).workspace.onLayoutReady.mockImplementation((callback) => {
		waiting.push(callback);
	});
	return () => {
		waiting.forEach((callback) => {
			callback();
		});
	};
}

/**
 * A plugin whose data.json read has not answered yet.
 * @returns The plugin, its app, its writes, its pending load, and the answer
 */
function createLoadingSut(): {
	plugin: AudioRecorderPlugin;
	app: App;
	saveData: jest.Mock;
	loading: Promise<void>;
	answer: (stored: unknown) => void;
} {
	const app = new App();
	holdLayout(app);
	const plugin = new AudioRecorderPlugin(app, MANIFEST);

	const read = deferred<unknown>();
	const saveData = jest.fn().mockResolvedValue(undefined);
	Object.assign(plugin, { loadData: () => read.promise, saveData });

	return {
		plugin,
		app,
		saveData,
		loading: startPlugin(plugin),
		answer: read.resolve,
	};
}

describe('unloading a plugin that loaded', () => {
	it.each(RELEASES.map((release) => ({ release })))(
		'releases the $release',
		async ({ release }) => {
			const { plugin } = await loadPlugin();
			const ran = watchReleases();

			plugin.unload();

			expect(ran).toContain(release);
		},
	);

	it('releases them in the order they depend on', async () => {
		// The queue is written as the stop left it, and the encoding worker is
		// last because the recorder and the queue convert through it.
		const { plugin } = await loadPlugin();
		const ran = watchReleases();

		plugin.unload();

		expect(ran).toEqual(RELEASES);
	});

	it('leaves no handler subscribed to the app', async () => {
		const { plugin, app } = await loadPlugin(QUICK_NOTES_ON);
		expect(liveHandlers(app)).toBeGreaterThan(0);

		plugin.unload();

		expect(liveHandlers(app)).toBe(0);
	});

	it('leaves no listener on the document', async () => {
		const added = jest.spyOn(document, 'addEventListener');
		const removed = jest.spyOn(document, 'removeEventListener');
		const { plugin } = await loadPlugin();
		expect(added.mock.calls.length).toBeGreaterThan(0);

		plugin.unload();

		expect(removed.mock.calls).toEqual(
			expect.arrayContaining(added.mock.calls),
		);
	});

	it('stops the live-stats pump', async () => {
		const cleared = jest.spyOn(window, 'clearInterval');
		const { plugin } = await loadPlugin();
		const pump = at(asMockPlugin(plugin).registeredIntervals, 0);

		plugin.unload();

		expect(cleared).toHaveBeenCalledWith(pump);
	});

	it('terminates the worker for later conversions as well', async () => {
		// A conversion dialog outlives the plugin, and asks for the worker
		// when its button is pressed.
		const { plugin } = await loadPlugin();
		const internals = internalsOf<{ encodingWorker: unknown }>(plugin);
		expect(internals.encodingWorker).not.toBeNull();

		plugin.unload();

		expect(internals.encodingWorker).toBeNull();
	});

	it('releases the rest when one release throws', async () => {
		const error = jest.spyOn(console, 'error').mockImplementation();
		const { plugin } = await loadPlugin();
		const ran = watchReleases();
		const fault = new Error('the player is wedged');
		jest.spyOn(
			EnhancedPlayerRegistrar.prototype,
			'dispose',
		).mockImplementation(() => {
			throw fault;
		});

		plugin.unload();

		expect(ran).toEqual(RELEASES.slice(1));
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining('Releasing a resource on unload failed'),
			fault,
		);
	});
});

describe('the notices still up when the plugin unloads', () => {
	it('takes down the one offering to convert a silent channel', async () => {
		const app = new App();
		asMockVault(app.vault).seed([{ path: 'take.wav' }]);
		const { plugin } = await loadPlugin(null, app);

		jest.mocked(detectSilentChannel).mockResolvedValue(
			partial({ silentChannel: 1, keepMode: 'mono-left' }),
		);

		noticeInstances.length = 0;
		internalsOf<{ handleRecordingSaved(result: object): void }>(
			plugin,
		).handleRecordingSaved({ audioPaths: ['take.wav'], notePath: null });
		await drainPromises();

		const notice = at(noticeInstances, 0);
		expect(notice.hide).not.toHaveBeenCalled();

		plugin.unload();

		expect(notice.hide).toHaveBeenCalledTimes(1);
	});

	it('raises none for a silent-channel check that ends afterwards', async () => {
		const app = new App();
		asMockVault(app.vault).seed([{ path: 'take.wav' }]);
		const { plugin } = await loadPlugin(null, app);

		const check =
			deferred<Awaited<ReturnType<typeof detectSilentChannel>>>();
		jest.mocked(detectSilentChannel).mockReturnValue(check.promise);

		internalsOf<{ handleRecordingSaved(result: object): void }>(
			plugin,
		).handleRecordingSaved({ audioPaths: ['take.wav'], notePath: null });

		noticeInstances.length = 0;

		plugin.unload();
		check.resolve(partial({ silentChannel: 1, keepMode: 'mono-left' }));
		await drainPromises();

		expect(noticeInstances).toHaveLength(0);
	});

	it('takes down the one a quick note reports in on a phone', async () => {
		useMobilePlatform();
		const { plugin } = await loadPlugin(QUICK_NOTES_ON);
		noticeInstances.length = 0;
		internalsOf<{
			surfaces: { showQuickNote(status: RecordingStatus): void };
		}>(plugin).surfaces.showQuickNote(RecordingStatus.Recording);
		const notice = at(noticeInstances, 0);
		expect(notice.hide).not.toHaveBeenCalled();

		plugin.unload();

		expect(notice.hide).toHaveBeenCalledTimes(1);
	});
});

describe('unloading a plugin whose load failed', () => {
	/**
	 * Fails the load where a method is first called, then unloads.
	 * @param fail - Installs the failure
	 * @returns What was released, and the app it ran in
	 */
	async function unloadAfterFailure(
		fail: (fault: Error) => void,
	): Promise<{ ran: Release[]; app: App }> {
		const app = new App();
		const plugin = new AudioRecorderPlugin(app, MANIFEST);
		const fault = new Error('load failed');
		fail(fault);

		await expect(startPlugin(plugin)).rejects.toBe(fault);
		const ran = watchReleases();
		plugin.unload();
		return { ran, app };
	}

	/** Makes a method of a class throw, for a load that dies on reaching it. */
	function failing(target: object, method: string): (fault: Error) => void {
		return (fault) => {
			jest.spyOn(
				target as Record<string, () => unknown>,
				method,
			).mockImplementation(() => {
				throw fault;
			});
		};
	}

	it.each([
		{
			name: 'reading the settings',
			fail: failing(AudioRecorderPlugin.prototype, 'loadSettings'),
			released: [],
		},
		{
			name: 'adding the settings tab',
			fail: failing(AudioRecorderPlugin.prototype, 'addSettingTab'),
			released: RELEASES.slice(4),
		},
		{
			name: 'registering the player',
			fail: failing(EnhancedPlayerRegistrar.prototype, 'register'),
			released: [...RELEASES],
		},
	])(
		'releases what was built before $name failed',
		async ({ fail, released }) => {
			const { ran } = await unloadAfterFailure(fail);

			expect(ran).toEqual(released);
		},
	);

	it('leaves no handler subscribed to the app', async () => {
		const { app } = await unloadAfterFailure(
			failing(EnhancedPlayerRegistrar.prototype, 'register'),
		);

		expect(liveHandlers(app)).toBe(0);
	});
});

describe('unloading a plugin that is still reading its settings', () => {
	it('registers nothing once the read answers', async () => {
		const { plugin, app, loading, answer } = createLoadingSut();

		plugin.unload();
		answer({});
		await loading;

		const mock = asMockPlugin(plugin);
		expect(mock.registeredViews.size).toBe(0);
		expect(mock.registeredCommands).toHaveLength(0);
		expect(mock.settingTabs).toHaveLength(0);
		expect(liveHandlers(app)).toBe(0);
	});

	it('writes nothing once the read answers', async () => {
		// By then another instance of the plugin may have the files open.
		const { plugin, app, saveData, loading, answer } = createLoadingSut();
		const write = jest.spyOn(app.vault.adapter, 'write');

		plugin.unload();
		answer({ whisperApiKey: 'sk-plain' });
		await loading;

		expect(saveData).not.toHaveBeenCalled();
		expect(write).not.toHaveBeenCalled();
	});
});

describe('work the plugin put off that comes due after the unload', () => {
	it('starts nothing when the layout is ready only then', async () => {
		const app = new App();
		const layoutReady = holdLayout(app);
		const { plugin } = await loadPlugin(
			{ lastReleaseNotesVersion: '1.0.0' },
			app,
		);

		plugin.unload();
		layoutReady();
		await drainPromises();

		expect(liveHandlers(app)).toBe(0);
		expect(modalInstances).toHaveLength(0);
		expect(collectRecoverableSessions).not.toHaveBeenCalled();
	});

	it('keeps the stored queue when it was never read', async () => {
		const app = new App();
		holdLayout(app);
		const path = `${String(MANIFEST.dir)}/transcription-queue.json`;
		const stored = JSON.stringify({
			version: 1,
			paused: false,
			entries: [{ path: 'a.webm', state: 'waiting' }],
		});
		await app.vault.adapter.write(path, stored);
		const { plugin } = await loadPlugin(null, app);

		plugin.unload();
		await drainPromises();

		expect(await app.vault.adapter.read(path)).toBe(stored);
	});

	it('writes no settings a dialog saves afterwards', async () => {
		const { plugin, saveData } = await loadPlugin();
		plugin.unload();
		saveData.mockClear();

		await plugin.saveSettings();

		expect(saveData).not.toHaveBeenCalled();
	});

	it('offers no recovery when the check ends afterwards', async () => {
		const check = deferred<JournalSession[]>();
		jest.mocked(collectRecoverableSessions).mockReturnValueOnce(
			check.promise,
		);
		const { plugin } = await loadPlugin();

		plugin.unload();
		check.resolve([
			partial<JournalSession>({ sessionId: 's', tracks: [] }),
		]);
		await drainPromises();

		expect(modalInstances).toHaveLength(0);
	});

	it('adds no ribbon button for a settings save that ends afterwards', async () => {
		const { plugin, loadData, saveData } = await loadPlugin();
		const write = deferred<void>();
		saveData.mockImplementation((data: unknown) => {
			loadData.mockResolvedValue(data);
			return write.promise;
		});
		Object.assign(plugin.settings, QUICK_NOTES_ON);
		const saving = plugin.saveSettings();

		plugin.unload();
		write.resolve();
		await saving;

		expect(asMockPlugin(plugin).ribbonIcons).toHaveLength(1);
	});

	it('applies no settings that arrive from outside afterwards', async () => {
		const { plugin, loadData } = await loadPlugin();
		const read = deferred<unknown>();
		loadData.mockReturnValue(read.promise);
		const update = jest.spyOn(RecordingManager.prototype, 'updateSettings');
		const reloading = plugin.onExternalSettingsChange();

		plugin.unload();
		read.resolve(QUICK_NOTES_ON);
		await reloading;

		expect(update).not.toHaveBeenCalled();
	});

	it('writes nothing when the default microphone is known only then', async () => {
		// The settings hold no device, so the load asks for one, and the answer
		// can wait behind a microphone prompt.
		const probe = deferred<string>();
		jest.mocked(getDefaultDeviceId).mockReturnValue(probe.promise);
		const { plugin, app, saveData, loading, answer } = createLoadingSut();
		const write = jest.spyOn(app.vault.adapter, 'write');
		answer({ whisperApiKey: 'sk-plain' });
		await drainPromises();

		plugin.unload();
		probe.resolve('mic');
		await loading;

		expect(getDefaultDeviceId).toHaveBeenCalled();
		expect(saveData).not.toHaveBeenCalled();
		expect(write).not.toHaveBeenCalled();
		expect(asMockApp(app).secretStorage.listSecrets()).toEqual([]);
	});
});

describe('paid runs still going when the plugin unloads', () => {
	/** The recording every run here is of. */
	const RECORDING = 'take.wav';

	/**
	 * A loaded plugin with a recording, whose engine never answers.
	 * @returns The plugin, its app, the recording and the engine's runs
	 */
	async function createRunSut(): Promise<{
		plugin: AudioRecorderPlugin;
		app: App;
		file: TFile;
		run: jest.SpyInstance;
		services: ActionServices;
	}> {
		const app = new App();
		asMockVault(app.vault).seed([{ path: RECORDING }]);
		const run = jest
			.spyOn(TranscriptionService.prototype, 'run')
			.mockReturnValue(new Promise(() => undefined));
		const { plugin } = await loadPlugin(
			{ transcriptionEnabled: true, whisperApiKey: 'sk-test' },
			app,
		);
		const file = app.vault.getFileByPath(RECORDING);
		if (!file) {
			throw new Error('The recording was not seeded.');
		}

		const services = internalsOf<{
			createActionServices(): ActionServices;
		}>(plugin).createActionServices();
		return { plugin, app, file, run, services };
	}

	/** Whether the engine's latest run was told to stop. */
	function stopped(run: jest.SpyInstance): boolean | undefined {
		const [, options] = at(run.mock.calls, 0) as Parameters<
			TranscriptionService['run']
		>;
		return options.token?.isCancelled();
	}

	it('stops a minimized transcription', async () => {
		const { plugin, app, file, run, services } = await createRunSut();
		new TranscriptionModal(app, file, () => plugin.settings, {
			...services.createTranscriptionModalOptions(),
			autoStart: true,
			startMinimized: true,
		}).open();
		await waitFor(() => run.mock.calls.length > 0);
		expect(stopped(run)).toBe(false);

		plugin.unload();

		expect(stopped(run)).toBe(true);
	});

	it('hands every action the cancellation the unload pulls', async () => {
		const { plugin, services } = await createRunSut();
		expect(services.unloadToken?.isCancelled()).toBe(false);

		plugin.unload();

		expect(services.unloadToken?.isCancelled()).toBe(true);
	});

	it('generates no chapters from a dialog left open', async () => {
		const { plugin, file, services } = await createRunSut();
		plugin.unload();
		noticeInstances.length = 0;

		const written = await services.autoChapters.generate(file, undefined, {
			runSettings: plugin.settings,
		});

		expect(written).toBe(false);
		expect(noticeMessages()).toEqual(['Chapter generation cancelled.']);
	});
});
