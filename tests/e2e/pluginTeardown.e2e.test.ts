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

import { App } from 'obsidian';
import AudioRecorderPlugin from 'src/main';
import { RecordingsBase } from 'src/bases/RecordingsBase';
import { EncodingWorkerClient } from 'src/audio/EncodingWorkerClient';
import { EnhancedPlayerRegistrar } from 'src/player/EnhancedPlayerRegistrar';
import { QuickNoteController } from 'src/quicknotes/QuickNoteController';
import { RecordingManager } from 'src/recording/RecordingManager';
import { collectRecoverableSessions } from 'src/recording/RecoveryService';
import type { JournalSession } from 'src/recording/SessionJournal';
import { detectSilentChannel } from 'src/recording/silentChannelDetector';
import { QueueCoordinator } from 'src/transcription/QueueCoordinator';
import { TranscriptionQueue } from 'src/transcription/TranscriptionQueue';
import { RecordingStatus } from 'src/types';
import { RecordingBanner } from 'src/ui/RecordingBanner';
import { at } from '../helpers/assertions';
import { deferred, drainPromises } from '../helpers/async';
import { internalsOf, partial } from '../helpers/doubles';
import {
	asMockApp,
	asMockPlugin,
	asMockVault,
	startPlugin,
} from '../helpers/obsidianMock';
import { useMobilePlatform } from '../helpers/platform';
import { loadPlugin, MANIFEST } from '../helpers/pluginHarness';
import { modalInstances, noticeInstances } from '../mocks/obsidian';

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
		const { plugin, saveData } = await loadPlugin();
		const write = deferred<void>();
		saveData.mockReturnValue(write.promise);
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
});
