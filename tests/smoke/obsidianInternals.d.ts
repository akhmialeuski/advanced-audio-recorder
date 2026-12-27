/**
 * The parts of the running app the smoke checks read and the published typings
 * leave out. Only what a check uses.
 */

import 'obsidian';

declare module 'obsidian' {
	interface App {
		commands: { commands: Record<string, unknown> };
		plugins: {
			plugins: Record<
				string,
				Plugin & {
					settings: Record<string, unknown>;
					saveSettings(): Promise<void>;
				}
			>;
			manifests: Record<string, PluginManifest>;
			enablePluginAndSave(id: string): Promise<boolean>;
			uninstallPlugin(id: string): Promise<void>;
			/** Writes what an install downloaded, and answers with the folder. */
			writePluginFiles(
				id: string,
				files: { manifest: string; main: string; styles: string },
			): Promise<string>;
			loadManifest(folder: string): Promise<void>;
		};
		setting: {
			open(): void;
			close(): void;
			openTabById(id: string): void;
			activeTab?: SettingTab;
		};
		viewRegistry: { viewByType: Record<string, unknown> };
	}
}

declare global {
	interface Window {
		electron: {
			remote: {
				process: { pid: number };
				getCurrentWindow(): { close(): void };
			};
		};
	}
}
