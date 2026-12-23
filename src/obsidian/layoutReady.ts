/**
 * Work a plugin puts off until the workspace is up.
 * @module obsidian/layoutReady
 */

import type { App, Plugin } from 'obsidian';

/**
 * Runs a callback once the workspace layout is ready, unless the plugin was
 * unloaded first.
 *
 * Obsidian keeps an onLayoutReady callback whatever happens to the plugin that
 * gave it, and there is no way to take one back. A plugin disabled while the
 * app was starting, or whose load failed, would then subscribe to the vault
 * and open dialogs after its cleanups had run, with nothing left to release
 * them.
 * @param plugin - Owning plugin, whose unload drops the callback
 * @param app - Obsidian App instance
 * @param callback - What to run once the layout is ready
 */
export function onLayoutReadyWhileLoaded(
	plugin: Plugin,
	app: App,
	callback: () => void,
): void {
	let unloaded = false;
	plugin.register(() => {
		unloaded = true;
	});
	app.workspace.onLayoutReady(() => {
		if (!unloaded) {
			callback();
		}
	});
}
