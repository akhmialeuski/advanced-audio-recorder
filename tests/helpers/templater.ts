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
