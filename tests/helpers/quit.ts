/**
 * Closing the app the way Obsidian does it: the `quit` event with a list of
 * tasks, and nothing else. The plugin is not unloaded.
 * @module tests/helpers/quit
 */

import type { App } from 'obsidian';
import { asMockApp } from './obsidianMock';

/** What the plugins of an app did about its closing. */
export interface Quit {
	/** How many tasks hold the app open, which Obsidian tells the user about. */
	readonly tasks: number;
	/** Resolves once every task has, and the app closes. */
	readonly closed: Promise<unknown>;
}

/**
 * Closes the app.
 * @param app - The app the plugin runs in
 * @returns What it was asked to wait for
 */
export function quitApp(app: App): Quit {
	const promises: Promise<unknown>[] = [];
	asMockApp(app).workspace.trigger('quit', {
		add: (task: () => Promise<unknown>) => promises.push(task()),
		addPromise: (promise: Promise<unknown>) => promises.push(promise),
		isEmpty: () => promises.length === 0,
		promise: () => Promise.all(promises),
	});
	return { tasks: promises.length, closed: Promise.all(promises) };
}
