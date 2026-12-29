/**
 * A recording in Obsidian as a phone shows it. The app is still the desktop
 * one, so its recorder is Chromium's and not that of an iPhone, but the plugin
 * takes every path it takes on a phone.
 * @module tests/smoke/recording.mobile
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
	openFile,
	runCommand,
	temporaryFiles,
} from './app';

/** Settings a desktop synced to the phone, none of which it can record by. */
const DESKTOP_SETTINGS = {
	recordingFormat: 'wav',
	enableMultiTrack: true,
	maxTracks: 2,
	audioDeviceId: 'a-microphone-of-the-desktop',
};

/** Starts a recording and waits for the banner that says so. */
async function startOnPhone(): Promise<void> {
	await runCommand('start-stop-recording');
	await browser
		.$('.aar-recording-banner')
		.waitForDisplayed({ timeoutMsg: 'the banner never appeared' });
}

/**
 * Says that the app left the screen, the way a phone does. The window of the
 * test stays where it is, so what it answers is replaced as well.
 */
async function leaveApp(): Promise<void> {
	await browser.execute(() => {
		Object.defineProperty(document, 'visibilityState', {
			configurable: true,
			value: 'hidden',
		});
		document.dispatchEvent(new Event('visibilitychange'));
	});
}

describe('a recording on a phone', () => {
	before(async () => {
		await browser.reloadObsidian({ vault: 'tests/smoke/vault' });
	});

	beforeEach(async () => {
		await changeSettings(DESKTOP_SETTINGS);
		await openFile();
	});

	it('runs where Obsidian says it is on a phone', async () => {
		const isMobile = await browser.executeObsidian(
			({ obsidian }) => obsidian.Platform.isMobile,
		);

		expect(isMobile).toBe(true);
	});

	it('is stopped from the banner and saved as one file linked in the note', async () => {
		const before = await audioFiles();

		await startOnPhone();
		await browser.pause(2000);
		await browser.$('.aar-recording-banner-stop').click();
		const path = await newAudioFile(before);

		await browser.waitUntil(
			async () =>
				(await obsidianPage.read(NOTE)).includes(`![[${path}]]`),
			{ timeoutMsg: `the note has no embed of ${path}` },
		);
		await expect(browser.$('.aar-recording-banner')).not.toExist();

		const { seconds, peak } = await decode(path);
		expect(seconds).toBeGreaterThan(1.7);
		expect(peak).toBeGreaterThan(0.05);
		expect(await audioFiles()).toHaveLength(before.length + 1);
		expect(await consoleErrors()).toEqual([]);
	});

	it('is offered for recovery when the app is ended in the background', async () => {
		const before = await audioFiles();

		await startOnPhone();
		await browser.pause(2000);
		await leaveApp();

		await browser.waitUntil(
			async () => (await temporaryFiles()).length > 0,
			{ timeoutMsg: 'nothing was written as the app left the screen' },
		);

		// The journal is written after the file it names
		await browser.pause(500);
		await endObsidian('kill');
		await browser.reloadObsidian();

		const recover = browser.$('.modal').$('button=Recover audio');
		await recover.waitForDisplayed({
			timeoutMsg: 'no recovery was offered',
		});
		// A dialog slides in on a phone, and a tap aimed at where the button
		// was a moment ago lands beside it, or closes the dialog
		await recover.waitForStable();
		await recover.click();

		const { seconds, peak } = await decode(await newAudioFile(before));
		expect(seconds).toBeGreaterThan(1.7);
		expect(peak).toBeGreaterThan(0.05);
	});
});
