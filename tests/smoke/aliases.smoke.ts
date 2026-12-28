/**
 * The other words of the plugin's commands beside the commands of Obsidian. An
 * alias ranks above a longer name, so one that is a word of a built-in command,
 * or holds such a word closer to its start, would run the plugin instead.
 * @module tests/smoke/aliases.smoke
 */

import { browser, expect } from '@wdio/globals';
import {
	ALIASES_SINCE,
	appIsAtLeast,
	expectFirstInPalette,
	PLUGIN_ID,
} from './app';

/**
 * The core plugin whose commands do what the plugin's own do. Its words, such
 * as the Russian for a dictaphone, are what a user of this plugin types.
 */
const SAME_JOB = 'audio-recorder:';

/**
 * Words an alias may hold closer to its start than a built-in name does,
 * because nobody looks a command up by one of them alone.
 */
const FREE_WORDS = [
	// Filler
	'all',
	'and',
	'the',
	'this',
	'все',
	// Russian case forms, which only follow another word
	'закладок',
	'информацию',
	'папку',
	'ссылку',
	'строк',
	'строки',
	'файле',
];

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

/**
 * The aliases that rank above every built-in name for a word of that name, by
 * the search the palette ranks with.
 * @param builtIn - Names of Obsidian's commands
 * @param aliases - The plugin's aliases
 * @returns Each as the word, then the alias
 */
async function ranksAbove(
	builtIn: string[],
	aliases: string[],
): Promise<string[]> {
	return browser.executeObsidian(
		({ obsidian }, names, words, free) => {
			const split = (text: string): string[] =>
				text.toLowerCase().match(/\p{L}{3,}/gu) ?? [];
			const typed = [...new Set(names.flatMap(split))];

			return typed
				.filter((word) => !free.includes(word))
				.flatMap((word) => {
					const search = obsidian.prepareFuzzySearch(word);
					const rank = (text: string): number =>
						search(text)?.score ?? -Infinity;

					const best = Math.max(
						...names
							.filter((name) => name.toLowerCase().includes(word))
							.map(rank),
					);

					return words
						.filter((alias) => split(alias).includes(word))
						.filter((alias) => rank(alias) > best)
						.map((alias) => `${word}: ${alias}`);
				});
		},
		builtIn,
		aliases,
		FREE_WORDS,
	);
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
		it(`take the place of no built-in command in "${language}"`, async () => {
			await startIn(language);
			const commands = Object.entries(await allCommands());

			const ours = commands.filter(([id]) => id.startsWith(PLUGIN_ID));
			const names = commands
				.filter(
					([id]) =>
						!id.startsWith(PLUGIN_ID) && !id.startsWith(SAME_JOB),
				)
				.map(([, { name }]) => name);
			const aliases = ours.flatMap(([, { aliases: own = [] }]) => own);

			const taken = aliases.filter((alias) =>
				names.some((name) => name.toLowerCase().includes(alias)),
			);
			const above = await ranksAbove(names, aliases);

			expect(ours.length).toBeGreaterThan(30);
			expect(names.length).toBeGreaterThan(100);
			expect(taken).toEqual([]);
			expect(above).toEqual([]);
		});
	}

	for (const [query, first] of [
		['sidebar', 'Toggle left sidebar'],
		['release notes', 'Show release notes'],
		['change', 'Change theme'],
		['bookmark', 'Bookmarks'],
	] as const) {
		it(`leave the first place for "${query}" to Obsidian`, async function () {
			if (!(await appIsAtLeast(ALIASES_SINCE))) {
				this.skip();
			}
			await startIn('en');

			await expectFirstInPalette(query, first);
		});
	}
});
