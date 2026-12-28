/**
 * Pages of the settings tab that show one entry of a collection. Obsidian finds
 * an open page, and what it keeps between redraws, by an identity only the app
 * itself works out.
 * @module tests/smoke/settings.smoke
 */

import { browser, expect } from '@wdio/globals';
import {
	appIsAtLeast,
	changeSettings,
	consoleErrors,
	inSettings,
	PLUGIN_ID,
} from './app';

/** The page all profiles of one kind are listed on. */
const CATALOGUE = 'Dictionary profiles';

/** A dictionary profile as the settings store it. */
const dictionary = (id: string, name: string, body: string) => ({
	id,
	kind: 'dictionary',
	name,
	body,
});

/** The app whose settings can step a number. */
const STEPPER_SINCE = '1.16.2';

/** The rows on screen that carry a name. */
const rowsNamed = (name: string) =>
	browser.$$(
		`//*[contains(concat(" ",@class," ")," setting-item ")][.//*[contains(@class,"setting-item-name") and .="${name}"]]`,
	);

/** The search field of the list on screen. */
const listFilter = () => browser.$('.mod-list .setting-group-search');

/**
 * Opens the page behind a row.
 * @param name - The name on the row
 * @param index - Which of the rows of that name
 */
async function openPage(name: string, index = 0): Promise<void> {
	await rowsNamed(name)[index]!.click();
}

/**
 * What the plugin has in a setting now.
 * @param key - The setting's key
 */
async function setting(key: string): Promise<unknown> {
	return browser.executeObsidian(
		({ app }, id, name) => app.plugins.plugins[id]!.settings[name],
		PLUGIN_ID,
		key,
	);
}

/** Opens the list of dictionary profiles, from the plugin's main tab. */
async function openCatalogue(): Promise<void> {
	await openPage('Transcription');
	await openPage(CATALOGUE);
}

/**
 * Replaces the profiles the way another device does: through data.json.
 * @param profiles - The profiles that arrive
 */
async function syncProfiles(
	profiles: ReturnType<typeof dictionary>[],
): Promise<void> {
	await browser.executeObsidian(
		async ({ app }, id, arrived) => {
			const plugin = app.plugins.plugins[id]!;
			const data = (await plugin.loadData()) as Record<string, unknown>;
			await plugin.saveData({ ...data, profiles: arrived });
			await plugin.onExternalSettingsChange?.();
			app.setting.activeTab?.update();
		},
		PLUGIN_ID,
		profiles,
	);
}

describe('the profiles in the settings', () => {
	beforeEach(async () => {
		await changeSettings({
			transcriptionEnabled: true,
			transcriptionAdvancedSettingsEnabled: true,
			profiles: [],
		});
	});

	it('opens the profile that was clicked when two share a name', async () => {
		await syncProfiles([
			dictionary('one', 'Team', 'Alpha'),
			dictionary('two', 'Team', 'Beta'),
		]);

		const terms = await inSettings(async () => {
			await openCatalogue();
			await openPage('Team', 1);
			return browser.$('textarea').getValue();
		});

		expect(terms).toBe('Beta');
		expect(await consoleErrors()).toEqual([]);
	});

	it('keeps the page of a profile renamed on another device', async () => {
		await syncProfiles([dictionary('one', 'Team', 'Alpha')]);

		await inSettings(async () => {
			await openCatalogue();
			await openPage('Team');
			await syncProfiles([dictionary('one', 'Crew', 'Alpha')]);

			await expect(browser.$('textarea')).toHaveValue('Alpha');
		});
	});

	it('offers the filter as soon as a list has something to filter', async () => {
		await inSettings(async () => {
			await openCatalogue();
			await syncProfiles([]);
			await expect(listFilter()).not.toBeDisplayed();

			await syncProfiles([dictionary('one', 'Team', 'Alpha')]);
			await expect(listFilter()).toBeDisplayed();

			await syncProfiles([]);
			await expect(listFilter()).not.toBeDisplayed();
		});
	});
});

describe('the numbers of a few steps in the settings', () => {
	it('step the tracks from the keyboard, with the rows of a track following', async function () {
		if (!(await appIsAtLeast(STEPPER_SINCE))) {
			this.skip();
		}
		await changeSettings({ enableMultiTrack: true, maxTracks: 2 });

		await inSettings(async () => {
			await openPage('Multi-track recording');
			const stepper = rowsNamed('Maximum tracks')[0]!;
			await expect(rowsNamed('Track 3 source')[0]!).not.toBeDisplayed();

			// The tab is drawn again after each press, so the second one also
			// shows that the button is still the one in use.
			await stepper.$('.mod-increment').click();
			await browser.keys('Enter');

			await expect(stepper.$('.stepper-value')).toHaveText('4');
			await expect(rowsNamed('Track 4 source')[0]!).toBeDisplayed();
		});

		expect(await setting('maxTracks')).toBe(4);
	});

	it('step a share by its own step, down to a round number', async function () {
		if (!(await appIsAtLeast(STEPPER_SINCE))) {
			this.skip();
		}
		await changeSettings({
			transcriptionEnabled: true,
			transcriptionAdvancedSettingsEnabled: true,
			transcriptionAdvancedEnabled: true,
			advancedSecondPassMinRatio: 0.8,
		});

		await inSettings(async () => {
			await openPage('Transcription');
			const stepper = rowsNamed('Second-pass length safeguard')[0]!;

			await stepper.$('.mod-decrement').click();

			await expect(stepper.$('.stepper-value')).toHaveText('0.75');
		});

		expect(await setting('advancedSecondPassMinRatio')).toBe(0.75);
	});
});
