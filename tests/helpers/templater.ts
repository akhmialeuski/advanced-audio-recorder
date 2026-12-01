/**
 * A stand-in for the Templater plugin, for the tests of runs whose note
 * template holds Templater commands.
 *
 * Templater offers other plugins no typed API, so what the plugin calls on
 * it lives in one place: when Templater changes a method the plugin uses,
 * this stand-in is the one copy to update. The tests of the lookup itself
 * build their own objects, since what they test is that lookup.
 * @module tests/helpers/templater
 */

import type { App, TFile } from 'obsidian';
import { TEMPLATER_PLUGIN_ID } from 'src/obsidian/templater';

/**
 * What the stand-in does with a template's text, for the file Templater is
 * run for, as Templater's `parse_template` does.
 */
export type TemplaterStandIn = (
	app: App,
	target: TFile,
	text: string,
) => Promise<string>;

/**
 * Enables the stand-in in the app, as the only plugin it has: its running
 * config is the file it is run for, and parsing a text calls `parse`.
 * @param app - The app the run reads its plugins from
 * @param parse - What Templater does with the template's text
 */
export function enableTemplater(app: App, parse: TemplaterStandIn): void {
	Object.assign(app, {
		plugins: {
			getPlugin: (id: string) =>
				id === TEMPLATER_PLUGIN_ID
					? {
							templater: {
								create_running_config: (
									_template: unknown,
									target: TFile,
								) => target,
								parse_template: (target: TFile, text: string) =>
									parse(app, target, text),
							},
						}
					: null,
		},
	});
}

/**
 * A stand-in whose rename of the note is done before Templater settles,
 * the rename command then gone from the text as Templater leaves it.
 * @param to - Where the note is renamed to
 */
export function renamingFirst(to: string): TemplaterStandIn {
	return async (app, target, text) => {
		await app.vault.rename(target, to);
		return text.replace(/<%.*?%>/, '');
	};
}

/**
 * A stand-in that starts a rename of the note and fails before it is done.
 * Templater starts every command and awaits them together, so a later
 * command that fails leaves the rename running.
 * @param to - Where the note is renamed to
 * @param running - Receives the rename, which settles once it is done
 */
export function renamingWhileFailing(
	to: string,
	running: (rename: Promise<void>) => void,
): TemplaterStandIn {
	return (app, target) => {
		running(
			new Promise<void>((resolve) => {
				setTimeout(resolve, 5);
			}).then(() => app.vault.rename(target, to)),
		);
		return Promise.reject(new Error('tp.user.missing is not a function'));
	};
}

/**
 * Makes the app write every link with the note it is written from, as a
 * relative link depends on it, so a test can tell a link written for the
 * note's old place from one written for where a command moved it.
 * @param app - The app the run writes links through
 */
export function linksFromTheirNote(app: App): void {
	Object.assign(app.fileManager, {
		generateMarkdownLink: (
			file: TFile,
			sourcePath: string,
			subpath = '',
			alias?: string,
		): string =>
			`[${alias ?? file.name}](${sourcePath} -> ${file.path}${subpath})`,
	});
}
