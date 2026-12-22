/**
 * Closing Obsidian with the plugin loaded. Obsidian unloads no plugin when it
 * closes, it only sends `quit`, and it tells the user when a plugin holds it
 * up. So whatever is in memory has to be asked for there, and only then.
 * @module tests/e2e/quitting.e2e.test
 */

import type { App } from 'obsidian';
import type AudioRecorderPlugin from 'src/main';
import type { SessionJournal } from 'src/recording/SessionJournal';
import { RecordingManager } from 'src/recording/RecordingManager';
import { AudioRecorderSettingTab } from 'src/settings/SettingsTab';
import { TranscriptionQueue } from 'src/transcription/TranscriptionQueue';
import { at } from '../helpers/assertions';
import { deferred, flushMicrotasks } from '../helpers/async';
import { internalsOf } from '../helpers/doubles';
import { openSettingTab } from '../helpers/declarativeSettings';
import { asMockPlugin } from '../helpers/obsidianMock';
import { loadPlugin } from '../helpers/pluginHarness';
import { quitApp } from '../helpers/quit';

jest.mock('src/recording/RecordingManager', () =>
	jest.requireActual<object>('src/recording/RecordingManager'),
);

/** Types a file prefix into the open settings tab. */
async function typePrefix(plugin: AudioRecorderPlugin): Promise<void> {
	const tab = at(
		asMockPlugin(plugin).settingTabs,
		0,
	) as unknown as AudioRecorderSettingTab;
	openSettingTab(tab);
	await tab.setControlValue('filePrefix', 'typed');
}

/** Loads the plugin and lets what its load started end. */
async function loadSettled(): Promise<{
	plugin: AudioRecorderPlugin;
	app: App;
	saveData: jest.Mock;
}> {
	const loaded = await loadPlugin();
	await flushMicrotasks(50);
	loaded.saveData.mockClear();
	return loaded;
}

describe('closing Obsidian', () => {
	it('is not held up when nothing is pending', async () => {
		const { app } = await loadSettled();

		expect(quitApp(app).tasks).toBe(0);
	});

	it('waits for the recorder', async () => {
		const { app } = await loadSettled();
		const secured = deferred<undefined>();
		jest.spyOn(RecordingManager.prototype, 'secureForQuit').mockReturnValue(
			secured.promise,
		);
		const closed = jest.fn();

		void quitApp(app).closed.then(closed);
		await flushMicrotasks(10);
		expect(closed).not.toHaveBeenCalled();
		secured.resolve(undefined);
		await flushMicrotasks(10);

		expect(closed).toHaveBeenCalledTimes(1);
	});

	it('waits for the session journal', async () => {
		const { plugin, app } = await loadSettled();
		const { journal } = internalsOf<{ journal: SessionJournal }>(plugin);
		void journal.replaceSessions([]);

		const quit = quitApp(app);

		expect(quit.tasks).toBe(1);
		await quit.closed;
		expect(journal.pendingFlush()).toBeNull();
	});

	it('saves a setting typed a moment ago', async () => {
		const { plugin, app, saveData } = await loadSettled();
		await typePrefix(plugin);
		expect(saveData).not.toHaveBeenCalled();

		await quitApp(app).closed;

		expect(saveData).toHaveBeenCalledTimes(1);
		expect(saveData).toHaveBeenCalledWith(
			expect.objectContaining({ filePrefix: 'typed' }),
		);
	});

	it('waits for a settings save already running', async () => {
		const { plugin, app, saveData } = await loadSettled();
		const written = deferred<undefined>();
		saveData.mockReturnValue(written.promise);
		void plugin.saveSettingsInBackground();
		const closed = jest.fn();

		void quitApp(app).closed.then(closed);
		await flushMicrotasks(50);
		expect(closed).not.toHaveBeenCalled();
		written.resolve(undefined);
		await flushMicrotasks(50);

		expect(closed).toHaveBeenCalledTimes(1);
	});

	it('writes a change of the transcription queue', async () => {
		const pending = jest
			.spyOn(TranscriptionQueue.prototype, 'pendingFlush')
			.mockResolvedValue(undefined);
		const { app } = await loadSettled();

		expect(quitApp(app).tasks).toBe(1);
		expect(pending).toHaveBeenCalledTimes(1);
	});

	it('asks nothing of a plugin that was turned off', async () => {
		const { plugin, app } = await loadSettled();
		await typePrefix(plugin);

		plugin.unload();

		expect(quitApp(app).tasks).toBe(0);
	});
});
