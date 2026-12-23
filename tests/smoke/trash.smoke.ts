/**
 * Deleting a recording when the system trash does not take it.
 * @module tests/smoke/trash.smoke
 */

import fs from 'node:fs';
import path from 'node:path';
import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { audioFiles, NOTE, openFile, runCommand } from './app';

/** A file in the vault under a recording's name. Nothing here plays it. */
const RECORDING = 'refused.webm';

/** The system trash of the app under test. */
const TRASH = path.join(process.env.XDG_DATA_HOME!, 'Trash');

/** The app from which a refused system trash leaves the file in the vault. */
const REFUSES_SINCE = [1, 15, 1] as const;

/** Whether the app under test answers a refused trash with `false`. */
function trashCanRefuse(): boolean {
	const version = browser.getObsidianVersion().split('.').map(Number);
	const differs = REFUSES_SINCE.findIndex((part, i) => part !== version[i]);
	return differs < 0 || version[differs]! > REFUSES_SINCE[differs]!;
}

/** The texts of the notices on screen. */
async function notices(): Promise<string[]> {
	return browser.execute(() =>
		Array.from(
			document.querySelectorAll('.notice-message'),
			(notice) => notice.textContent,
		),
	);
}

describe('a recording the system trash refuses', () => {
	before(async function () {
		// Only on Linux can a check take the trash away: there it is a
		// directory, which `wdio.conf.ts` gives the app one of its own for
		if (process.platform !== 'linux' || !trashCanRefuse()) {
			this.skip();
		}
		await browser.reloadObsidian({ vault: 'tests/smoke/vault' });
		// A file where the directory goes, so nothing can be put into it
		fs.rmSync(TRASH, { recursive: true, force: true });
		fs.writeFileSync(TRASH, '');
		await browser.executeObsidian(
			async ({ app }, recording, note) => {
				await app.vault.createBinary(recording, new ArrayBuffer(8));
				await app.vault.append(
					app.vault.getFileByPath(note)!,
					`\n![[${recording}]]\n`,
				);
			},
			RECORDING,
			NOTE,
		);
	});

	// Left on screen, the next refusal would be counted in the same notice
	afterEach(async () => {
		await browser.$('.notice-message').click();
		await browser.$('.notice-message').waitForExist({ reverse: true });
	});

	after(() => {
		fs.rmSync(TRASH, { recursive: true, force: true });
	});

	for (const { command, open } of [
		{ command: 'delete-recording', open: RECORDING },
		{ command: 'delete-recording-and-link', open: NOTE },
	]) {
		it(`stays with its link after ${command}, and one notice says so`, async () => {
			await openFile(open);

			await runCommand(command);

			await browser.waitUntil(async () => (await notices()).length > 0);
			await browser.pause(500);
			expect(await notices()).toHaveLength(1);
			expect((await notices())[0]).toContain(RECORDING);
			expect(await audioFiles()).toContain(RECORDING);
			expect(await obsidianPage.read(NOTE)).toContain(
				`![[${RECORDING}]]`,
			);
		});
	}
});
