/**
 * The other words of the plugin's commands beside the commands of Obsidian. An
 * alias ranks above a longer name, so one that is a word of a built-in command
 * would run the plugin instead.
 * @module tests/smoke/aliases.smoke
 */

import { browser, expect } from '@wdio/globals';
import { appIsAtLeast, PLUGIN_ID } from './app';

/** The app from which the palette reads aliases. */
const ALIASES_SINCE = '1.16.2';

/**
 * The core plugin whose commands do what the plugin's own do. Its words, such
 * as the Russian for a dictaphone, are what a user of this plugin types.
 */
const SAME_JOB = 'audio-recorder:';

/** The core plugins, each of which brings commands of its own. */
interface CorePlugins {
	internalPlugins: {
		plugins: Record<string, { enable(byUser: boolean): Promise<void> }>;
	};
}

/** What the check reads of a command. */
interface NamedCommand {
	name: string;
	aliases?: string[];
}

/**
 * Starts the app in a language.
 * @param language - The language's code
 */
async function startIn(language: string): Promise<void> {
	await browser.execute((code) => {
		localStorage.setItem('language', code);
	}, language);
	await browser.reloadObsidian();
}

/** Every command by id, with those of every core plugin. */
async function allCommands(): Promise<Record<string, NamedCommand>> {
	return browser.executeObsidian(async ({ app }) => {
		const { plugins } = (app as unknown as CorePlugins).internalPlugins;
		for (const plugin of Object.values(plugins)) {
			await plugin.enable(false);
		}

		return Object.fromEntries(
			Object.entries(app.commands.commands).map(([id, command]) => {
				const { name, aliases } = command as NamedCommand;
				return [id, { name, aliases: aliases ?? [] }];
			}),
		);
	});
}

describe('the aliases beside the commands of Obsidian', () => {
	before(async () => {
		await browser.reloadObsidian({ vault: 'tests/smoke/vault' });
	});

	after(async () => {
		await startIn('en');
	});

	for (const language of ['en', 'ru']) {
		it(`take no word of a built-in command in "${language}"`, async () => {
			await startIn(language);
			const commands = Object.entries(await allCommands());

			const ours = commands.filter(([id]) => id.startsWith(PLUGIN_ID));
			const names = commands
				.filter(
					([id]) =>
						!id.startsWith(PLUGIN_ID) && !id.startsWith(SAME_JOB),
				)
				.map(([, { name }]) => name.toLowerCase());
			const taken = ours
				.flatMap(([, { aliases = [] }]) => aliases)
				.filter((alias) => names.some((name) => name.includes(alias)));

			expect(ours.length).toBeGreaterThan(30);
			expect(names.length).toBeGreaterThan(100);
			expect(taken).toEqual([]);
		});
	}

	for (const [query, first] of [
		['sidebar', 'Toggle left sidebar'],
		['release notes', 'Show release notes'],
	] as const) {
		it(`leave the first place for "${query}" to Obsidian`, async function () {
			if (!(await appIsAtLeast(ALIASES_SINCE))) {
				this.skip();
			}
			await startIn('en');

			await browser.executeObsidianCommand('command-palette:open');
			await browser.$('.prompt-input').setValue(query);

			await expect(browser.$$('.prompt .suggestion-item')[0]!).toHaveText(
				expect.stringContaining(first),
			);
			await browser.keys('Escape');
		});
	}
});
