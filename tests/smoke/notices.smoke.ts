/**
 * The notices with buttons, built the way each Obsidian shows them best.
 * @module tests/smoke/notices.smoke
 */

import { browser, expect } from '@wdio/globals';
import { appIsAtLeast, PLUGIN_ID } from './app';

/** A file in the vault under a recording's name. Nothing here plays it. */
const RECORDING = 'silent.wav';

/** The app whose own buttons the plugin uses. */
const NATIVE_BUTTONS_SINCE = '1.16.2';

/** What the plugin offers a recording with a silent channel through. */
interface SilentChannelOffer {
	showSilentChannelNotice(suggestions: unknown[]): void;
}

describe('a notice with a button', () => {
	before(async () => {
		await browser.reloadObsidian({ vault: 'tests/smoke/vault' });

		await browser.executeObsidian(
			async ({ app }, id, path) => {
				const file = await app.vault.createBinary(
					path,
					new ArrayBuffer(8),
				);
				const plugin = app.plugins.plugins[id]!;
				(
					plugin as unknown as SilentChannelOffer
				).showSilentChannelNotice([
					{ file, keepMode: 'mono-left', silentSide: 'right' },
				]);
			},
			PLUGIN_ID,
			RECORDING,
		);
	});

	// A phone draws a notice itself only when it holds text and Obsidian's own
	// buttons, with no class or style of a plugin.
	it('has nothing in it a phone could not show natively', async function () {
		if (!(await appIsAtLeast(NATIVE_BUTTONS_SINCE))) {
			this.skip();
		}

		const notice = await browser.execute((text) => {
			const message = Array.from(
				document.querySelectorAll<HTMLElement>('.notice-message'),
			).find((el) => el.textContent?.includes(text));
			const holder = message?.parentElement;

			return {
				message: message?.childElementCount,
				className: message?.className,
				parts: Array.from(holder?.children ?? [], (el) => el.className),
				buttons: Array.from(
					holder?.querySelectorAll('.notice-cta') ?? [],
					(el) => `${el.className} ${el.childElementCount}`,
				),
			};
		}, RECORDING);

		expect(notice).toEqual({
			message: 0,
			className: 'notice-message',
			parts: ['notice-message', 'notice-button-container'],
			buttons: ['notice-cta 0'],
		});
	});

	it('opens the conversion from the keyboard', async () => {
		await browser.execute(() => {
			const [button] = Array.from(
				document.querySelectorAll<HTMLElement>(
					'.notice .notice-cta, .notice button',
				),
			).filter((el) => el.textContent === 'Convert to mono');
			button?.focus();
		});
		await browser.keys('Enter');

		await expect(browser.$('.modal')).toHaveText(
			expect.stringContaining(RECORDING),
		);
		await expect(browser.$('.notice*=Convert to mono')).not.toBeExisting();

		await browser.keys('Escape');
	});
});
