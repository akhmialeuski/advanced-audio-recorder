/**
 * The menu of a link to a recording, told apart by where the link points.
 * @module tests/smoke/links.smoke
 */

import { browser, expect } from '@wdio/globals';
import { appIsAtLeast, openFile } from './app';

/** A file in the vault under a recording's name. Nothing here plays it. */
const RECORDING = 'linked.webm';

/** The note with a link to the recording and links to a moment of it. */
const LINKS = 'Links.md';

/** What the note says. */
const TEXT = [
	'---',
	`moment: "[[${RECORDING}#t=1]]"`,
	'---',
	`[[${RECORDING}]]`,
	'',
	`[[${RECORDING}#t=1]]`,
	'',
].join('\n');

/** The app from which the menu of a link names the link. */
const NAMES_LINK_SINCE = '1.16.1';

/** An app whose quick switcher has a menu, which 1.14.4 has not. */
const SWITCHER_MENU_IN = '1.16.2';

/** The delete a link to the whole recording has, and one to a moment has not. */
const DELETE = 'Delete recording & link to file';

/**
 * Right-clicks a link and reads the menu it opens.
 * @param selector - The link
 * @param index - Which one, where the selector finds several
 * @returns The titles of the menu's items
 */
async function menuOf(selector: string, index = 0): Promise<string[]> {
	await browser.$$(selector)[index]!.click({ button: 'right' });
	await browser.$('.menu').waitForDisplayed();

	const titles = await browser
		.$$('.menu .menu-item-title')
		.map((title) => title.getText());

	await browser.keys('Escape');
	return titles;
}

describe('the menu of a link to a recording', () => {
	before(async () => {
		await browser.reloadObsidian({ vault: 'tests/smoke/vault' });

		await browser.executeObsidian(
			async ({ app }, recording, note, text) => {
				await app.vault.createBinary(recording, new ArrayBuffer(8));
				await app.vault.create(note, text);
			},
			RECORDING,
			LINKS,
			TEXT,
		);

		await openFile(LINKS);
		await browser.executeObsidian(async ({ app }, file) => {
			const leaf = app.workspace.getLeaf(false);
			await leaf.setViewState({
				type: 'markdown',
				state: { file, mode: 'preview' },
			});
		}, LINKS);
	});

	it('has the delete once for a link to the whole recording', async () => {
		const titles = await menuOf(
			`.markdown-preview-view a.internal-link[data-href="${RECORDING}"]`,
		);

		expect(titles.filter((title) => title === DELETE)).toHaveLength(1);
	});

	it('has no delete for a link to a moment', async () => {
		const titles = await menuOf(
			`.markdown-preview-view a.internal-link[data-href="${RECORDING}#t=1"]`,
		);

		expect(titles).toContain('Audio file info');
		expect(titles).not.toContain(DELETE);
	});

	it('has no delete for a link to a moment in the properties', async function () {
		if (!(await appIsAtLeast(NAMES_LINK_SINCE))) {
			this.skip();
		}

		const titles = await menuOf(
			'.markdown-preview-view .metadata-container .metadata-link-inner',
		);

		expect(titles).toContain('Audio file info');
		expect(titles).not.toContain(DELETE);
	});

	it('tells a moment from the whole recording in Outgoing links', async function () {
		if (!(await appIsAtLeast(NAMES_LINK_SINCE))) {
			this.skip();
		}

		await browser.executeObsidianCommand('outgoing-links:open-for-current');
		// In the order of the note, where the properties come first
		const moment = await menuOf('.outgoing-link-item', 0);
		const whole = await menuOf('.outgoing-link-item', 1);

		expect(moment).toContain('Audio file info');
		expect(moment).not.toContain(DELETE);
		expect(whole).toContain(DELETE);
	});

	it("leaves the delete to Obsidian's own in the quick switcher", async function () {
		if (!(await appIsAtLeast(SWITCHER_MENU_IN))) {
			this.skip();
		}

		await browser.executeObsidianCommand('switcher:open');
		await browser.$('.prompt-input').setValue(RECORDING);
		const titles = await menuOf('.prompt .suggestion-item');
		await browser.keys('Escape');

		expect(titles).toContain('Audio file info');
		expect(titles).not.toContain(DELETE);
	});
});
