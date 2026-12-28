/**
 * What the plugin puts into Obsidian: its settings, player, menu and surfaces,
 * and that all of it goes away again.
 * @module tests/smoke/plugin.smoke
 */

import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';
import { PLAYER } from '../helpers/selectors';
import {
	appIsAtLeast,
	consoleErrors,
	inSettings,
	PLUGIN_ID,
	newAudioFile,
	openFile,
	runCommand,
	startRecording,
} from './app';

/** The switch of one settings row, by the name the user reads. */
const settingSwitch = (name: string) =>
	browser.$(
		`//*[contains(@class,"setting-item ") or @class="setting-item"][.//*[contains(@class,"setting-item-name") and .="${name}"]]//*[contains(@class,"checkbox-container")]`,
	);

/** The app from which the palette finds a command by its aliases. */
const ALIASES_SINCE = '1.16.2';

/** Where an embed is shown: the open note, and a card of the open board. */
const PLACES = ['.markdown-source-view', '.canvas-node'];

/** Whether a row of the open settings tab is switched on. */
const isOn = async (name: string): Promise<boolean> =>
	(await settingSwitch(name).getAttribute('class'))?.includes('is-enabled') ??
	false;

/** Everything of the plugin that Obsidian holds or shows right now. */
async function traces(): Promise<Record<string, number>> {
	return browser.executeObsidian(({ app }, id) => {
		const own = (keys: string[]): number =>
			keys.filter((key) => key.startsWith(id) || key.startsWith('aar-'))
				.length;
		return {
			commands: own(Object.keys(app.commands.commands)),
			views: own(Object.keys(app.viewRegistry.viewByType)),
			ribbon: document.querySelectorAll(
				'.side-dock-ribbon-action[aria-label^="Advanced Audio Recorder"]',
			).length,
			statusBar: document.querySelectorAll(
				`.status-bar-item.plugin-${id}`,
			).length,
			elements: document.querySelectorAll('[class*="aar-"]').length,
		};
	}, PLUGIN_ID);
}

describe('the plugin in Obsidian', () => {
	it('loads without an error in the console', async () => {
		const errors = await consoleErrors();
		const found = await traces();

		expect(errors).toEqual([]);
		expect(found.commands).toBeGreaterThan(30);
		expect(found.ribbon).toBe(1);
		expect(found.statusBar).toBe(1);
	});

	for (const alias of ['dictaphone', 'диктофон', 'остановить запись']) {
		it(`finds a command in the palette by "${alias}"`, async function () {
			if (!(await appIsAtLeast(ALIASES_SINCE))) {
				this.skip();
			}

			await browser.executeObsidianCommand('command-palette:open');
			await browser.$('.prompt-input').setValue(alias);

			await expect(browser.$('.prompt .suggestion-item')).toHaveText(
				expect.stringContaining('Start/stop recording'),
			);

			await browser.keys('Escape');
		});
	}

	it('keeps a setting changed in its tab over a restart', async () => {
		const name = 'Save recordings near active file';
		const [before, after] = await inSettings(async () => {
			const was = await isOn(name);
			await settingSwitch(name).click();
			return [was, await isOn(name)];
		});

		expect(after).toBe(!before);

		await browser.reloadObsidian();

		expect(await inSettings(() => isOn(name))).toBe(after);
	});

	describe('with a recording in the note', () => {
		let recording: string;

		before(async () => {
			await browser.reloadObsidian({ vault: 'tests/smoke/vault' });
			await openFile();
			await startRecording();
			await browser.pause(1500);
			await runCommand('start-stop-recording');
			recording = await newAudioFile([]);

			// A card of a board gets its player from where an embed does
			await browser.executeObsidian(async ({ app }, file) => {
				const card = { id: 'a', x: 0, y: 0, width: 400, height: 200 };
				const board = await app.vault.create(
					'Board.canvas',
					JSON.stringify({
						nodes: [{ ...card, type: 'file', file }],
						edges: [],
					}),
				);

				await app.workspace.getLeaf('split').openFile(board);
			}, recording);
		});

		it('shows its own player for the embed, which plays', async () => {
			const player = browser.$(`.markdown-source-view ${PLAYER.root}`);
			await player.waitForDisplayed();

			await player.$(PLAYER.play).click();

			await expect(player.$(PLAYER.time)).not.toHaveText(/^0:00/);
		});

		it('adds its items to the menu of the file', async () => {
			await browser
				.$(`.nav-file-title[data-path="${recording}"]`)
				.click({ button: 'right' });

			const titles = await browser
				.$$('.menu .menu-item-title')
				.map((title) => title.getText());

			expect(titles).toEqual(
				expect.arrayContaining([
					'Audio file info',
					'Convert audio format',
				]),
			);

			await browser.keys('Escape');
		});

		it('leaves nothing behind when it is disabled', async () => {
			for (const place of PLACES) {
				await browser.$(`${place} ${PLAYER.root}`).waitForExist();
			}

			await obsidianPage.disablePlugin(PLUGIN_ID);

			// Both stay open: Obsidian's own player takes the embeds back
			for (const place of PLACES) {
				await browser
					.$(`${place} audio, ${place} video`)
					.waitForExist();
			}

			expect(await traces()).toEqual({
				commands: 0,
				views: 0,
				ribbon: 0,
				statusBar: 0,
				elements: 0,
			});
			expect(await consoleErrors()).toEqual([]);
		});

		it('takes over the players of an open note and board when it is enabled again', async () => {
			await obsidianPage.enablePlugin(PLUGIN_ID);

			for (const place of PLACES) {
				await expect(browser.$(`${place} ${PLAYER.root}`)).toExist();
			}

			expect((await traces()).ribbon).toBe(1);
		});
	});
});
