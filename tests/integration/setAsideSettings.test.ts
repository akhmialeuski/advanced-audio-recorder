/**
 * Settings that were in the plugin folder before the plugin was installed.
 *
 * Obsidian 1.15.1 renames a data.json it finds there to data.json.bak, the
 * name the plugin once gave its own backup. Each test starts the plugin over
 * one disk and reads what is on it afterwards, because which file holds what
 * is the whole subject.
 * @module tests/integration/setAsideSettings.test
 */

import { App } from 'obsidian';
import AudioRecorderPlugin from 'src/main';
import { setAsideSettingsMessage } from 'src/settings/setAsideSettings';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import { defined } from '../helpers/assertions';
import { drainPromises } from '../helpers/async';
import { fakeVaultFiles } from '../helpers/createApp';
import { allEls } from '../helpers/dom';
import { internalsOf } from '../helpers/doubles';
import { asMockPlugin, startPlugin } from '../helpers/obsidianMock';
import { MANIFEST } from '../helpers/pluginHarness';
import { ConfirmModal } from 'src/ui/ConfirmModal';
import { modalInstances } from '../mocks/obsidian';

const DIR = defined(MANIFEST.dir);
const DATA = `${DIR}/data.json`;
const BACKUP = `${DIR}/settings.backup.json`;
const SET_ASIDE = `${DIR}/data.json.bak`;

/** Settings text that is told apart by its file prefix. */
function settingsText(filePrefix: string): string {
	return JSON.stringify({ filePrefix });
}

/** The prefix a file on the disk holds, or undefined without the file. */
function prefixIn(disk: Map<string, string>, path: string): unknown {
	const text = disk.get(path);
	return text === undefined
		? undefined
		: (JSON.parse(text) as { filePrefix: unknown }).filePrefix;
}

/** The question on screen, or undefined when nothing was asked. */
function question(): ConfirmModal | undefined {
	return modalInstances.find(
		(modal): modal is ConfirmModal & typeof modal =>
			modal instanceof ConfirmModal,
	);
}

/** Presses a button of the question and lets the answer be carried out. */
async function answer(label: 'Import settings' | 'Cancel'): Promise<void> {
	const buttons = allEls(defined(question()).buttonContainerEl, 'button');
	defined(buttons.find((button) => button.textContent === label)).click();
	await drainPromises();
}

interface Start {
	plugin: AudioRecorderPlugin;
	disk: Map<string, string>;
	rename: jest.Mock;
}

/** Starts the plugin over a disk, as Obsidian does. */
async function startOver(disk: Map<string, string>): Promise<Start> {
	modalInstances.length = 0;
	const app = new App();
	const { files, adapter } = fakeVaultFiles(disk);
	Object.assign(app.vault.adapter, adapter);

	const plugin = new AudioRecorderPlugin(app, MANIFEST);
	Object.assign(internalsOf<Record<string, unknown>>(plugin), {
		loadData: () => {
			const text = files.get(DATA);
			return Promise.resolve(
				text === undefined ? null : (JSON.parse(text) as unknown),
			);
		},
		saveData: (data: unknown) => {
			files.set(DATA, JSON.stringify(data));
			return Promise.resolve();
		},
	});

	await startPlugin(plugin);
	await drainPromises();
	return { plugin, disk: files, rename: adapter.rename };
}

beforeEach(() => {
	// The mock app has no embed registry, which the player reports.
	jest.spyOn(console, 'warn').mockImplementation();
});

describe('settings found in the folder of a new install', () => {
	it('asks nothing on a first install into an empty folder', async () => {
		const { disk } = await startOver(new Map());

		expect(question()).toBeUndefined();
		expect(prefixIn(disk, DATA)).toBe(DEFAULT_SETTINGS.filePrefix);
	});

	it.each([
		{
			name: 'what Obsidian set aside',
			found: { [SET_ASIDE]: settingsText('found') },
		},
		{
			name: 'a backup that came with it',
			found: {
				[SET_ASIDE]: settingsText('older'),
				[BACKUP]: settingsText('found'),
			},
		},
	])('uses nothing of $name before the answer', async ({ found }) => {
		const { plugin, disk } = await startOver(
			new Map(Object.entries(found)),
		);

		expect(question()).toBeDefined();
		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
		// The question comes again on a start that follows no answer.
		expect(Object.fromEntries(disk)).toEqual(found);
	});

	it.each([
		{ name: 'data.json.bak', beside: {} },
		{ name: 'the backup', beside: { [BACKUP]: settingsText('found') } },
	])('imports the settings of $name after a yes', async ({ beside }) => {
		const { plugin, disk } = await startOver(
			new Map(
				Object.entries({
					[SET_ASIDE]: settingsText('found'),
					...beside,
				}),
			),
		);

		await answer('Import settings');

		expect(plugin.settings.filePrefix).toBe('found');
		expect(prefixIn(disk, DATA)).toBe('found');
		expect(prefixIn(disk, BACKUP)).toBe('found');
	});

	it.each([
		{ name: 'data.json.bak', beside: {} },
		{ name: 'the backup', beside: { [BACKUP]: settingsText('found') } },
	])('keeps the defaults after a no to $name', async ({ beside }) => {
		const { plugin, disk } = await startOver(
			new Map(
				Object.entries({
					[SET_ASIDE]: settingsText('found'),
					...beside,
				}),
			),
		);

		await answer('Cancel');

		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
		expect(prefixIn(disk, DATA)).toBe(DEFAULT_SETTINGS.filePrefix);
		expect(prefixIn(disk, BACKUP)).toBe(DEFAULT_SETTINGS.filePrefix);
		expect(prefixIn(disk, SET_ASIDE)).toBe('found');
	});

	it.each(['Import settings', 'Cancel'] as const)(
		'does not ask again, or take the file for a backup, after "%s"',
		async (label) => {
			const first = await startOver(
				new Map([[SET_ASIDE, settingsText('found')]]),
			);
			await answer(label);

			const next = await startOver(first.disk);

			expect(question()).toBeUndefined();
			expect(next.rename).not.toHaveBeenCalled();
			expect(prefixIn(next.disk, SET_ASIDE)).toBe('found');
		},
	);

	it('starts on the defaults when what was set aside is no settings file', async () => {
		const { plugin } = await startOver(new Map([[SET_ASIDE, '[1]']]));

		expect(question()).toBeUndefined();
		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
	});

	it('does nothing with an answer given after the plugin was unloaded', async () => {
		const { plugin, disk } = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);

		asMockPlugin(plugin).unload();
		await answer('Import settings');

		expect(disk.has(DATA)).toBe(false);
		expect(disk.has(BACKUP)).toBe(false);
	});

	it('says so when the import fails', async () => {
		jest.spyOn(console, 'error').mockImplementation();
		const { plugin } = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		jest.spyOn(plugin, 'redrawSettings').mockImplementation(() => {
			throw new Error('gone');
		});

		await answer('Import settings');

		expect(console.error).toHaveBeenCalledWith(
			expect.stringContaining('Importing the found settings failed'),
			expect.any(Error),
		);
	});
});

describe('the backup of an earlier version', () => {
	it('moves to its new name once, beside a data.json', async () => {
		const first = await startOver(
			new Map([
				[DATA, settingsText('mine')],
				[SET_ASIDE, settingsText('mine')],
			]),
		);

		expect(question()).toBeUndefined();
		expect(first.rename.mock.calls).toEqual([[SET_ASIDE, BACKUP]]);
		expect(first.disk.has(SET_ASIDE)).toBe(false);

		const next = await startOver(first.disk);
		expect(next.rename).not.toHaveBeenCalled();
	});

	it('restores a data.json lost after the move without a question', async () => {
		const first = await startOver(
			new Map([
				[DATA, settingsText('mine')],
				[SET_ASIDE, settingsText('mine')],
			]),
		);
		first.disk.delete(DATA);

		const { plugin, disk } = await startOver(first.disk);

		expect(question()).toBeUndefined();
		expect(plugin.settings.filePrefix).toBe('mine');
		expect(prefixIn(disk, DATA)).toBe('mine');
	});
});

it('restores a data.json lost while the plugin runs from its own backup', async () => {
	const { plugin, disk } = await startOver(
		new Map([
			[DATA, settingsText('mine')],
			[BACKUP, settingsText('mine')],
			[SET_ASIDE, settingsText('found')],
		]),
	);
	disk.delete(DATA);

	await plugin.onExternalSettingsChange();

	expect(plugin.settings.filePrefix).toBe('mine');
	expect(prefixIn(disk, DATA)).toBe('mine');
});

describe('setAsideSettingsMessage', () => {
	it("names every address and program that is not the plugin's own", () => {
		const message = setAsideSettingsMessage({
			deepgramBaseUrl: 'https://elsewhere.example',
			anthropicBaseUrl: 'https://elsewhere.example',
			geminiBaseUrl: '',
			localWhisperBinaryPath: '/opt/run-me',
		});

		expect(message).toContain('API keys to: https://elsewhere.example.');
		expect(message).toContain('program: /opt/run-me.');
	});

	it("names no address when the settings use the vendors' own", () => {
		const message = setAsideSettingsMessage({ filePrefix: 'found' });

		expect(message).not.toContain('API keys to');
		expect(message).not.toContain('program:');
	});
});
