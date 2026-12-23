/**
 * Loading the plugin the way Obsidian loads it.
 *
 * Every e2e suite starts the same way - construct the plugin over a manifest,
 * stand in for the data.json read and write, and await its load - and each
 * one used to spell it out. The manifest in particular has to be real enough
 * for `manifest.dir` to name a plugin folder, since that is where the settings
 * backup and the media-kind store live.
 * @module tests/helpers/pluginHarness
 */

import { App } from 'obsidian';
import type { PluginManifest } from 'obsidian';
import AudioRecorderPlugin from 'src/main';
import { partial } from './doubles';
import { startPlugin } from './obsidianMock';

/** The manifest Obsidian hands a plugin it loaded from disk. */
export const MANIFEST: PluginManifest = partial<PluginManifest>({
	id: 'advanced-audio-recorder',
	name: 'Advanced Audio Recorder',
	version: '2.2.2',
	minAppVersion: '1.6.6',
	author: 'akhmialeuski',
	dir: 'config-dir/plugins/advanced-audio-recorder',
});

/** Obsidian's reader and writer of data.json, over one file. */
export interface DataFile {
	loadData: jest.Mock<Promise<unknown>, []>;
	saveData: jest.Mock<Promise<void>, [unknown]>;
}

/**
 * Stands in for data.json: what is saved is what is read next, which the
 * plugin relies on to tell a write that worked from one Obsidian swallowed.
 * @param stored - What the file holds, null for a missing file, undefined for
 *   one that cannot be read
 * @returns The reader and the writer, as spies
 */
export function createDataFile(stored: unknown): DataFile {
	let held = stored;
	return {
		loadData: jest.fn(() => Promise.resolve(held)),
		saveData: jest.fn((data: unknown) => {
			held = JSON.parse(JSON.stringify(data)) as unknown;
			return Promise.resolve();
		}),
	};
}

/** A loaded plugin, with the persistence calls Obsidian owns as spies. */
export interface LoadedPlugin {
	plugin: AudioRecorderPlugin;
	app: App;
	loadData: jest.Mock;
	saveData: jest.Mock;
}

/**
 * Loads the plugin the way Obsidian does.
 * @param stored - What data.json holds, or null for a first install
 * @param app - The app to load into, when a test seeded its vault first
 * @returns The loaded plugin, its app, and its persistence spies
 */
export async function loadPlugin(
	stored: Record<string, unknown> | null = null,
	app: App = new App(),
): Promise<LoadedPlugin> {
	const plugin = new AudioRecorderPlugin(app, MANIFEST);
	const { loadData, saveData } = createDataFile(stored);

	const persistence = plugin as unknown as Record<string, unknown>;
	persistence.loadData = loadData;
	persistence.saveData = saveData;

	await startPlugin(plugin);
	return { plugin, app, loadData, saveData };
}
