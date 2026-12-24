/**
 * A recording from Chromium's fake microphone to a file in the note, with and
 * without Obsidian going away in the middle.
 * @module tests/smoke/recording.smoke
 */

import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import {
	audioFiles,
	changeSettings,
	consoleErrors,
	decode,
	endObsidian,
	newAudioFile,
	NOTE,
	openNote,
	runCommand,
	startRecording,
} from './app';

/**
 * Checks that a file holds the sound of a recording that was running.
 *
 * No recording can be longer than the time that passed, which is what a WAV
 * header naming the wrong number of channels makes of it.
 * @param path - Vault path of the recording
 * @param least - Seconds that were certainly recorded
 * @param startedAt - Clock time before the recording was started
 * @param stoppedAt - Clock time after it was over
 */
async function expectRecorded(
	path: string,
	least: number,
	startedAt: number,
	stoppedAt: number,
): Promise<void> {
	const { seconds, peak } = await decode(path);
	expect(seconds).toBeGreaterThan(least);
	expect(seconds).toBeLessThan((stoppedAt - startedAt) / 1000 + 0.3);
	expect(peak).toBeGreaterThan(0.05);
}

describe('a recording', () => {
	before(async () => {
		await browser.reloadObsidian({ vault: 'tests/smoke/vault' });
	});

	beforeEach(async () => {
		await openNote();
	});

	for (const format of ['wav', 'webm', 'mp3']) {
		it(`is saved as a playable ${format} and linked in the note`, async () => {
			await changeSettings({ recordingFormat: format });
			const before = await audioFiles();

			const startedAt = Date.now();
			await startRecording();
			await browser.pause(2000);
			await runCommand('start-stop-recording');
			const stoppedAt = Date.now();
			const path = await newAudioFile(before);

			expect(path.endsWith(`.${format}`)).toBe(true);
			await browser.waitUntil(
				async () =>
					(await obsidianPage.read(NOTE)).includes(`![[${path}]]`),
				{ timeoutMsg: `the note has no embed of ${path}` },
			);

			await expectRecorded(path, 1.7, startedAt, stoppedAt);
			expect(await consoleErrors()).toEqual([]);
		});
	}

	// One of each capture path: PCM pieces that need the journal to say what
	// they are, and a WebM stream cut off in the middle.
	for (const { how, format } of [
		{ how: 'quit', format: 'webm' },
		{ how: 'kill', format: 'wav' },
	] as const) {
		it(`is offered for recovery after a ${how} in the middle`, async () => {
			await changeSettings({ recordingFormat: format });
			const before = await audioFiles();

			const startedAt = Date.now();
			await startRecording();
			await browser.pause(2000);

			if (how === 'kill') {
				// A pause writes out what was captured. Without it a crash
				// loses up to 30 seconds, which is all of this recording.
				await runCommand('pause-resume-recording');
				await browser.pause(1000);
			}

			await endObsidian(how);
			const stoppedAt = Date.now();

			await browser.reloadObsidian();

			const recover = browser.$('.modal').$('button=Recover audio');
			await recover.waitForDisplayed({
				timeoutMsg: 'no recovery was offered',
			});

			await recover.click();
			const path = await newAudioFile(before);

			await expectRecorded(path, 1.7, startedAt, stoppedAt);
			expect(await consoleErrors()).toEqual([]);
		});
	}
});
