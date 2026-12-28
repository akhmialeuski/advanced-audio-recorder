/**
 * What the smoke checks do to the running app, named after what a person would
 * call it.
 * @module tests/smoke/app
 */

import fs from 'node:fs';
import { browser, expect } from '@wdio/globals';
import { obsidianPage } from 'wdio-obsidian-service';

/** The plugin's id, which starts every one of its command ids. */
export const PLUGIN_ID = 'advanced-audio-recorder';

/** The note every check records into. */
export const NOTE = 'Recordings.md';

/** The app from which the palette finds a command by its aliases. */
export const ALIASES_SINCE = '1.16.2';

/** How long a closing Obsidian may take before the check calls it stuck. */
const CLOSE_TIMEOUT_MS = 20_000;

/** A finished recording as the app itself reads it. */
export interface SavedAudio {
	/** Vault path, from Obsidian's own index. */
	path: string;
	/** Length after decoding, in seconds. */
	seconds: number;
	/** Loudest sample, so silence is told from sound. */
	peak: number;
}

/**
 * Whether the app under test is at least a version.
 * @param since - The version something came with
 */
export async function appIsAtLeast(since: string): Promise<boolean> {
	return browser.executeObsidian(
		({ obsidian }, version) => obsidian.requireApiVersion(version),
		since,
	);
}

/**
 * Runs one of the plugin's commands.
 * @param command - Command id without the plugin's prefix
 */
export async function runCommand(command: string): Promise<void> {
	await browser.executeObsidianCommand(`${PLUGIN_ID}:${command}`);
}

/**
 * Types into the command palette and checks which command is first.
 * @param query - What is typed
 * @param name - A part of the name expected first
 */
export async function expectFirstInPalette(
	query: string,
	name: string,
): Promise<void> {
	await browser.executeObsidianCommand('command-palette:open');
	await browser.$('.prompt-input').setValue(query);

	await expect(browser.$$('.prompt .suggestion-item')[0]!).toHaveText(
		expect.stringContaining(name),
	);

	await browser.keys('Escape');
}

/**
 * Changes settings the way the plugin's own code does and waits for the save.
 * @param changes - Settings by key
 */
export async function changeSettings(
	changes: Record<string, unknown>,
): Promise<void> {
	await browser.executeObsidian(
		async ({ app }, id, values) => {
			const plugin = app.plugins.plugins[id]!;
			Object.assign(plugin.settings, values);
			await plugin.saveSettings();
		},
		PLUGIN_ID,
		changes,
	);
}

/**
 * Finds the recordings Obsidian has indexed. The temporary files of a save are
 * not among them.
 * @returns Vault paths of audio files
 */
export async function audioFiles(): Promise<string[]> {
	return browser.executeObsidian(({ app }) =>
		app.vault
			.getFiles()
			.filter((file) =>
				/^(wav|webm|mp3|m4a|mp4|ogg)$/.test(file.extension),
			)
			.map((file) => file.path),
	);
}

/**
 * Finds the pieces a running recording has on disk. Obsidian indexes no file
 * of that name, so the disk itself is asked.
 * @returns Vault paths of the temporary files
 */
export async function temporaryFiles(): Promise<string[]> {
	return browser.executeObsidian(async ({ app }) => {
		const { files } = await app.vault.adapter.list('/');
		return files.filter((path) => path.endsWith('.tmp'));
	});
}

/**
 * Decodes a recording inside the app.
 * @param path - Vault path
 */
export async function decode(path: string): Promise<SavedAudio> {
	return browser.executeObsidian(async ({ app }, vaultPath) => {
		const file = app.vault.getFileByPath(vaultPath)!;

		const context = new AudioContext();
		const audio = await context.decodeAudioData(
			await app.vault.readBinary(file),
		);

		await context.close();

		return {
			path: file.path,
			seconds: audio.duration,
			peak: audio
				.getChannelData(0)
				.reduce((peak, sample) => Math.max(peak, Math.abs(sample)), 0),
		};
	}, path);
}

/** Waits until the plugin says it is recording. */
export async function startRecording(): Promise<void> {
	await runCommand('start-stop-recording');
	await browser
		.$('.side-dock-ribbon-action.is-recording')
		.waitForExist({ timeoutMsg: 'the recording never started' });
}

/**
 * Waits for the first audio file that is not in a list.
 * @param before - The files there were
 * @returns Vault path of the new one
 */
export async function newAudioFile(before: string[]): Promise<string> {
	let added: string | undefined;

	await browser.waitUntil(
		async () => {
			added = (await audioFiles()).find((path) => !before.includes(path));
			return added !== undefined;
		},
		{ timeout: 30_000, timeoutMsg: 'no recording appeared in the vault' },
	);

	return added!;
}

/**
 * Ends Obsidian and waits until its process is gone.
 * @param how - `quit` closes the window, so plugins get their quit event;
 *   `kill` is a crash, which tells them nothing
 */
export async function endObsidian(how: 'quit' | 'kill'): Promise<void> {
	const pid = await browser.execute(() => window.electron.remote.process.pid);

	if (how === 'kill') {
		process.kill(pid, 'SIGKILL');
	} else {
		// Put off, so that the answer of this call is out before the window is
		await browser.execute(() => {
			window.setTimeout(() => {
				window.electron.remote.getCurrentWindow().close();
			}, 50);
		});
	}

	await browser.waitUntil(() => Promise.resolve(!isRunning(pid)), {
		timeout: CLOSE_TIMEOUT_MS,
		timeoutMsg: `Obsidian was still running after a ${how}`,
	});
}

/**
 * Whether a process is there and not a zombie nobody has collected yet.
 * @param pid - Process id
 */
function isRunning(pid: number): boolean {
	try {
		process.kill(pid, 0);
	} catch {
		return false;
	}

	const stat = `/proc/${String(pid)}/stat`;
	return !(
		fs.existsSync(stat) && fs.readFileSync(stat, 'utf8').includes(') Z ')
	);
}

/**
 * Errors the console got since the last call, from any source: an uncaught
 * exception, a refused resource, or a `console.error`.
 */
export async function consoleErrors(): Promise<string[]> {
	const entries = (await browser.getLogs('browser')) as {
		level: string;
		message: string;
		source: string;
	}[];

	return entries
		.filter((entry) => entry.level === 'SEVERE' && !isElectronNoise(entry))
		.map((entry) => entry.message);
}

/**
 * Whether an error is Electron's own. Starting any AudioWorklet, one that does
 * nothing included, makes the Node it puts into the worklet look for a class
 * that is not there.
 * @param entry - What the console got
 */
function isElectronNoise(entry: { message: string; source: string }): boolean {
	return (
		entry.source === 'worker' && entry.message.startsWith('node:internal')
	);
}

/**
 * Shows a file in the tab that is open.
 * @param path - Vault path, the note the recordings go to unless another is named
 */
export async function openFile(path = NOTE): Promise<void> {
	await browser.executeObsidian(async ({ app }, vaultPath) => {
		const leaf = app.workspace.getLeaf(false);
		await leaf.openFile(app.vault.getFileByPath(vaultPath)!);
	}, path);
}

/**
 * Opens the plugin's settings tab and works in it. Obsidian shows its settings
 * in a window of their own.
 * @param work - What to do there
 * @returns What the work returned
 */
export async function inSettings<T>(work: () => Promise<T>): Promise<T> {
	await browser.executeObsidian(({ app }, id) => {
		app.setting.open();
		app.setting.openTabById(id);
	}, PLUGIN_ID);

	const main = await obsidianPage.getMainWindowHandle();
	const windows = await browser.waitUntil(async () => {
		const handles = await browser.getWindowHandles();
		return handles.length > 1 && handles;
	});

	await browser.switchToWindow(windows.find((handle) => handle !== main)!);

	try {
		return await work();
	} finally {
		await browser.switchToWindow(main);
		await browser.executeObsidian(({ app }) => {
			app.setting.close();
		});
	}
}
