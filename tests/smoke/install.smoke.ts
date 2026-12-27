/**
 * Installing the plugin into a folder that already holds settings.
 * @module tests/smoke/install.smoke
 */

import { browser, expect } from '@wdio/globals';
import { PLUGIN_ID } from './app';

/** The app from which an install sets settings it finds aside. */
const SETS_ASIDE_SINCE = '1.15.1';

/** What a vault somebody else made could bring along. */
const FOUND = {
	filePrefix: 'found',
	// Long enough to leave the dialog, with the host that counts at the end
	deepgramBaseUrl: `https://api.deepgram.com.v1${'0'.repeat(48)}.elsewhere.example/v1`,
};

/** Installs the plugin the way Obsidian does after the download. */
async function installOverSettings(): Promise<void> {
	await browser.executeObsidian(
		async ({ app }, id, found) => {
			const { adapter } = app.vault;
			const dir = app.plugins.manifests[id]!.dir!;
			const files = {
				manifest: await adapter.read(`${dir}/manifest.json`),
				main: await adapter.read(`${dir}/main.js`),
				styles: await adapter.read(`${dir}/styles.css`),
			};

			await app.plugins.uninstallPlugin(id);
			await adapter.mkdir(dir);
			await adapter.write(`${dir}/data.json`, JSON.stringify(found));

			await app.plugins.loadManifest(
				await app.plugins.writePluginFiles(id, files),
			);
			await app.plugins.enablePluginAndSave(id);
		},
		PLUGIN_ID,
		FOUND,
	);
}

/** The file prefix the plugin runs with, and the one a file holds. */
async function prefixes(): Promise<Record<string, unknown>> {
	return browser.executeObsidian(async ({ app }, id) => {
		const dir = app.plugins.manifests[id]!.dir!;
		const inFile = async (name: string): Promise<unknown> => {
			const path = `${dir}/${name}`;
			if (!(await app.vault.adapter.exists(path))) {
				return null;
			}
			const text = await app.vault.adapter.read(path);
			return (JSON.parse(text) as { filePrefix: unknown }).filePrefix;
		};

		return {
			live: app.plugins.plugins[id]!.settings.filePrefix,
			data: await inFile('data.json'),
			backup: await inFile('settings.backup.json'),
			setAside: await inFile('data.json.bak'),
		};
	}, PLUGIN_ID);
}

/** A button of the question about the found settings. */
const answer = (label: string) =>
	browser.$(
		`//*[contains(@class,"modal-button-container")]//button[.="${label}"]`,
	);

describe('an install over settings that were there before', () => {
	beforeEach(async function () {
		const setsAside = await browser.executeObsidian(
			({ obsidian }, since) => obsidian.requireApiVersion(since),
			SETS_ASIDE_SINCE,
		);
		if (!setsAside) {
			this.skip();
		}

		await browser.reloadObsidian({ vault: 'tests/smoke/vault' });
		await installOverSettings();
		await answer('Import settings').waitForDisplayed();
	});

	it('asks before it uses them, and names the server they send to', async () => {
		await expect(browser.$('.modal-container:last-child')).toHaveText(
			expect.stringContaining(FOUND.deepgramBaseUrl),
		);

		expect(await prefixes()).toEqual({
			live: 'recording',
			data: null,
			backup: null,
			setAside: 'found',
		});
	});

	for (const width of [711, 420]) {
		it(`shows a long address whole in a dialog ${width} px wide`, async () => {
			const overflow = await browser.execute((px) => {
				const modal = document.querySelector<HTMLElement>(
					'.modal-container:last-child .modal',
				)!;
				modal.style.width = `${px}px`;

				const content = modal.querySelector('.modal-content')!;
				return [modal, content].map(
					(box) => box.scrollWidth - box.clientWidth,
				);
			}, width);

			expect(overflow).toEqual([0, 0]);
		});
	}

	it('starts on the defaults after a no', async () => {
		await answer('Cancel').click();

		await browser.waitUntil(async () => (await prefixes()).backup !== null);
		expect(await prefixes()).toEqual({
			live: 'recording',
			data: 'recording',
			backup: 'recording',
			setAside: 'found',
		});
	});

	it('uses them after a yes', async () => {
		await answer('Import settings').click();

		await browser.waitUntil(async () => (await prefixes()).backup !== null);
		expect(await prefixes()).toMatchObject({
			live: 'found',
			data: 'found',
			backup: 'found',
			setAside: null,
		});
	});
});
