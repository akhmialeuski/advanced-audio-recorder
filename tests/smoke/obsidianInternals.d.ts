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
