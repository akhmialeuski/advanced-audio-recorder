/**
 * A phone sending Obsidian to the background with the plugin loaded. The
 * recorder has to hear of it, both ways, and only while the plugin is on.
 * @module tests/e2e/appInBackground.e2e.test
 */

import { RecordingManager } from 'src/recording/RecordingManager';
import { leaveApp, returnToApp } from '../helpers/appBackground';
import { drainPromises } from '../helpers/async';
import { useMobilePlatform } from '../helpers/platform';
import { loadPlugin } from '../helpers/pluginHarness';

jest.mock('src/recording/RecordingManager', () =>
	jest.requireActual<object>('src/recording/RecordingManager'),
);

/** Watches what the recorder of the loaded plugin is told. */
function spyOnRecorder(): { left: jest.SpyInstance; back: jest.SpyInstance } {
	const { prototype } = RecordingManager;
	return {
		left: jest.spyOn(prototype, 'secureForBackground'),
		back: jest.spyOn(prototype, 'checkAfterBackground'),
	};
}

describe('Obsidian on a phone going to the background', () => {
	beforeEach(() => {
		useMobilePlatform();
	});

	it('tells the recorder as it leaves and as it returns', async () => {
		const { left, back } = spyOnRecorder();
		const { plugin } = await loadPlugin();
		await drainPromises();

		leaveApp();
		expect(left).toHaveBeenCalledTimes(1);
		expect(back).not.toHaveBeenCalled();

		returnToApp();
		expect(back).toHaveBeenCalledTimes(1);

		plugin.unload();
	});

	it('tells nothing to a plugin that was turned off', async () => {
		const { left } = spyOnRecorder();
		const { plugin } = await loadPlugin();
		await drainPromises();

		plugin.unload();
		leaveApp();

		expect(left).not.toHaveBeenCalled();
	});
});
