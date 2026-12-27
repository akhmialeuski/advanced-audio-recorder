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
import * as settingsSerialization from 'src/settings/settingsSerialization';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import { defined } from '../helpers/assertions';
import { drainPromises } from '../helpers/async';
import { fakeVaultFiles } from '../helpers/createApp';
import { allEls, textsOf } from '../helpers/dom';
import { internalsOf } from '../helpers/doubles';
import { asMockApp, asMockPlugin, startPlugin } from '../helpers/obsidianMock';
import { MANIFEST } from '../helpers/pluginHarness';
import { ConfirmModal } from 'src/ui/ConfirmModal';
import { modalInstances, noticeMessages } from '../mocks/obsidian';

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

/** What Obsidian's loadData() makes of a text: undefined when it is no JSON. */
function parsedOrUndefined(text: string): unknown {
	try {
		return JSON.parse(text) as unknown;
	} catch {
		return undefined;
	}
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
	remove: jest.Mock;
	write: jest.Mock;
	/**
	 * What becomes of a data.json written from now on. A full disk leaves it
	 * empty, as Obsidian does, and so does the end of the app, after which the
	 * write never returns.
	 */
	dataWrites: 'whole' | 'diskFull' | 'killed';
}

/**
 * Starts the plugin over a disk, as Obsidian does.
 * @param disk - The files there are
 * @param before - An earlier start in the same vault on the same device, whose
 *   local storage this one finds; without it the vault is new to the device
 * @param options - Whether files can be removed; a file that is locked, and
 *   for how many reads
 */
async function startOver(
	disk: Map<string, string>,
	before?: Start,
	{
		removable = true,
		locked,
		lockedReads = Infinity,
	}: { removable?: boolean; locked?: string; lockedReads?: number } = {},
): Promise<Start> {
	modalInstances.length = 0;
	const app = new App();
	if (before) {
		for (const [key, value] of asMockApp(before.plugin.app).localStorage) {
			app.saveLocalStorage(key, value);
		}
	}
	const { files, adapter } = fakeVaultFiles(disk);
	Object.assign(app.vault.adapter, adapter);
	if (!removable) {
		adapter.remove.mockRejectedValue(new Error('EBUSY'));
	}

	const readText = defined(adapter.read.getMockImplementation());
	let refusals = lockedReads;
	adapter.read.mockImplementation((path: string) =>
		path === locked && refusals-- > 0
			? Promise.reject(new Error('EBUSY'))
			: (readText(path) as Promise<string>),
	);

	const plugin = new AudioRecorderPlugin(app, MANIFEST);
	Object.assign(internalsOf<Record<string, unknown>>(plugin), {
		loadData: () => {
			const text = files.get(DATA);
			return Promise.resolve(
				text === undefined ? null : parsedOrUndefined(text),
			);
		},
		saveData: (data: unknown) => {
			const whole = start.dataWrites === 'whole';
			files.set(DATA, whole ? JSON.stringify(data) : '');
			return start.dataWrites === 'killed'
				? new Promise(() => undefined)
				: Promise.resolve();
		},
	});

	const start: Start = {
		plugin,
		disk: files,
		rename: adapter.rename,
		remove: adapter.remove,
		write: adapter.write,
		dataWrites: 'whole',
	};

	await startPlugin(plugin);
	await drainPromises();
	return start;
}

beforeEach(() => {
	// The mock app has no embed registry, which the player reports.
	jest.spyOn(console, 'warn').mockImplementation();
});

/** Folders without a data.json whose settings nobody vouched for. */
const FOLDERS = [
	{
		name: 'a data.json.bak',
		found: { [SET_ASIDE]: settingsText('found') },
	},
	{
		name: 'a data.json.bak beside a backup that is behind',
		found: {
			[SET_ASIDE]: settingsText('found'),
			[BACKUP]: settingsText('copy'),
		},
	},
	{
		name: 'a lone backup',
		found: { [BACKUP]: settingsText('found') },
	},
];

describe('settings found in the folder of a new install', () => {
	it('asks nothing on a first install into an empty folder', async () => {
		const { disk } = await startOver(new Map());

		expect(question()).toBeUndefined();
		expect(prefixIn(disk, DATA)).toBe(DEFAULT_SETTINGS.filePrefix);
	});

	it.each(FOLDERS)(
		'uses nothing of $name before the answer',
		async ({ found }) => {
			const { plugin, disk } = await startOver(
				new Map(Object.entries(found)),
			);

			expect(question()).toBeDefined();
			expect(plugin.settings.filePrefix).toBe(
				DEFAULT_SETTINGS.filePrefix,
			);
			// The question comes again on a start that follows no answer.
			expect(Object.fromEntries(disk)).toEqual(found);
		},
	);

	describe.each(FOLDERS)('with $name', ({ found }) => {
		it('imports what was found after a yes', async () => {
			const { plugin, disk } = await startOver(
				new Map(Object.entries(found)),
			);

			await answer('Import settings');

			expect(plugin.settings.filePrefix).toBe('found');
			expect(prefixIn(disk, DATA)).toBe('found');
			expect(prefixIn(disk, BACKUP)).toBe('found');
			expect(disk.has(SET_ASIDE)).toBe(false);
			expect(noticeMessages()).toEqual([
				'The found settings were imported.',
			]);
		});

		it('keeps the defaults, and what was found aside, after a no', async () => {
			const { plugin, disk } = await startOver(
				new Map(Object.entries(found)),
			);

			await answer('Cancel');

			const { filePrefix } = DEFAULT_SETTINGS;
			expect(plugin.settings.filePrefix).toBe(filePrefix);
			expect(prefixIn(disk, DATA)).toBe(filePrefix);
			expect(prefixIn(disk, BACKUP)).toBe(filePrefix);
			expect(prefixIn(disk, SET_ASIDE)).toBe('found');
		});

		it.each(['Import settings', 'Cancel'] as const)(
			'asks again when the app ended during the write of "%s"',
			async (label) => {
				const first = await startOver(new Map(Object.entries(found)));
				first.dataWrites = 'killed';
				await answer(label);
				expect(first.disk.get(DATA)).toBe('');

				const { plugin } = await startOver(first.disk, first);

				expect(question()).toBeDefined();
				expect(plugin.settings.filePrefix).toBe(
					DEFAULT_SETTINGS.filePrefix,
				);
				await answer('Import settings');
				expect(plugin.settings.filePrefix).toBe('found');
			},
		);
	});

	it('restores its own backup beside a data.json.bak an earlier no left', async () => {
		const first = await startOver(
			new Map([[SET_ASIDE, settingsText('turned down')]]),
		);
		await answer('Cancel');
		first.plugin.settings.filePrefix = 'mine';
		await first.plugin.saveSettings();
		first.disk.delete(DATA);

		const { plugin, disk } = await startOver(first.disk, first);

		expect(question()).toBeUndefined();
		expect(plugin.settings.filePrefix).toBe('mine');
		expect(prefixIn(disk, DATA)).toBe('mine');
		expect(prefixIn(disk, SET_ASIDE)).toBe('turned down');
	});

	it('asks about a backup that came after this vault had one of its own', async () => {
		const first = await startOver(new Map());

		const { plugin } = await startOver(
			new Map([[BACKUP, settingsText('found')]]),
			first,
		);

		expect(question()).toBeDefined();
		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
	});

	it('leaves alone a backup that another device wrote during the session', async () => {
		const { plugin, disk } = await startOver(new Map());
		disk.delete(DATA);
		disk.set(BACKUP, settingsText('newer'));
		plugin.settings.filePrefix = 'mine';

		await plugin.onExternalSettingsChange();
		await plugin.saveSettings();

		expect(plugin.settings.filePrefix).toBe('mine');
		expect(disk.has(DATA)).toBe(false);
		expect(prefixIn(disk, BACKUP)).toBe('newer');

		disk.set(DATA, settingsText('newer'));
		await plugin.onExternalSettingsChange();

		expect(plugin.settings.filePrefix).toBe('newer');
	});

	it.each([
		{ name: 'alone', beside: {} },
		{
			name: 'beside a backup that is behind',
			beside: { [BACKUP]: settingsText('copy') },
		},
	])(
		'keeps a data.json.bak that is locked, $name, for the next start',
		async ({ beside }) => {
			const found = { [SET_ASIDE]: settingsText('found'), ...beside };
			const first = await startOver(
				new Map(Object.entries(found)),
				undefined,
				{ locked: SET_ASIDE },
			);
			await first.plugin.saveSettings();

			expect(question()).toBeUndefined();
			expect(Object.fromEntries(first.disk)).toEqual(found);

			const { plugin } = await startOver(first.disk, first);
			await answer('Import settings');

			expect(plugin.settings.filePrefix).toBe('found');
		},
	);

	it('asks about a data.json.bak that was locked for a moment', async () => {
		await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
			undefined,
			{ locked: SET_ASIDE, lockedReads: 1 },
		);

		expect(question()).toBeDefined();
	});

	it('asks about a data.json.bak beside a backup that is empty', async () => {
		const { plugin, disk } = await startOver(
			new Map([
				[SET_ASIDE, settingsText('found')],
				[BACKUP, ''],
			]),
		);

		await answer('Import settings');

		expect(plugin.settings.filePrefix).toBe('found');
		expect(prefixIn(disk, BACKUP)).toBe('found');
	});

	it('leaves a damaged data.json.bak in place when the backup is imported', async () => {
		const { plugin, disk } = await startOver(
			new Map([
				[SET_ASIDE, '{"filePrefix":"by hand",}'],
				[BACKUP, settingsText('found')],
			]),
		);

		await answer('Import settings');

		expect(plugin.settings.filePrefix).toBe('found');
		expect(disk.get(SET_ASIDE)).toBe('{"filePrefix":"by hand",}');
	});

	it('leaves a broken data.json alone that arrived before an answer', async () => {
		const arrived = '{"filePrefix":"synced",';
		const first = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		first.disk.set(DATA, arrived);

		const next = await startOver(first.disk, first);
		await next.plugin.saveSettings();

		expect(question()).toBeUndefined();
		expect(next.disk.get(DATA)).toBe(arrived);
		expect(prefixIn(next.disk, SET_ASIDE)).toBe('found');

		next.disk.set(DATA, settingsText('synced'));
		const { plugin } = await startOver(next.disk, next);
		expect(plugin.settings.filePrefix).toBe('synced');
	});

	it('leaves a broken data.json alone that arrived after an answer was refused by the disk', async () => {
		const first = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		first.dataWrites = 'diskFull';
		await answer('Cancel');
		first.disk.set(DATA, '{"filePrefix":');

		const { disk } = await startOver(first.disk, first);

		expect(disk.get(DATA)).toBe('{"filePrefix":');
	});

	it('keeps the found settings when the data.json that arrives is broken at first', async () => {
		const { plugin, disk } = await startOver(
			new Map([[BACKUP, settingsText('found')]]),
		);
		disk.set(DATA, '');
		await plugin.onExternalSettingsChange();
		disk.set(DATA, settingsText('synced'));
		await plugin.onExternalSettingsChange();

		expect(plugin.settings.filePrefix).toBe('synced');
		expect(prefixIn(disk, SET_ASIDE)).toBe('found');
	});

	it('blocks saving while a locked data.json leaves the question open', async () => {
		const first = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		first.disk.set(DATA, '');

		const { plugin, disk } = await startOver(first.disk, first, {
			removable: false,
		});
		await plugin.saveSettings();

		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
		expect(disk.get(DATA)).toBe('');
		expect(prefixIn(disk, SET_ASIDE)).toBe('found');
	});

	it.each([
		{ deepgramModels: null },
		{ deepgramModel: null },
		{ whisperApiModel: 5 },
		{ whisperApiBaseUrl: null },
		{ geminiBaseUrl: null },
		{ filePrefix: null },
	])(
		'turns down found settings with a damaged field: %j',
		async (damaged) => {
			jest.spyOn(console, 'error').mockImplementation();
			const recovery = jest.spyOn(
				AudioRecorderPlugin.prototype,
				'checkForInterruptedSessions' as never,
			);
			const text = JSON.stringify(damaged);

			const { disk } = await startOver(new Map([[SET_ASIDE, text]]));

			expect(question()).toBeUndefined();
			expect(noticeMessages()).toEqual([
				expect.stringContaining('damaged'),
			]);
			expect(prefixIn(disk, DATA)).toBe(DEFAULT_SETTINGS.filePrefix);
			expect(disk.get(SET_ASIDE)).toBe(text);
			expect(recovery).toHaveBeenCalledTimes(1);
		},
	);

	it.each([
		{
			label: 'Import settings',
			notices: [expect.stringContaining('were not imported')],
		},
		{ label: 'Cancel', notices: [] },
	] as const)(
		'leaves "$label" without effect once a data.json arrived',
		async ({ label, notices }) => {
			const { plugin, disk } = await startOver(
				new Map([[BACKUP, settingsText('found')]]),
			);
			disk.set(DATA, settingsText('synced'));
			await plugin.onExternalSettingsChange();

			await answer(label);

			expect(plugin.settings.filePrefix).toBe('synced');
			expect(prefixIn(disk, DATA)).toBe('synced');
			expect(prefixIn(disk, SET_ASIDE)).toBe('found');
			expect(noticeMessages()).toEqual(notices);
		},
	);

	it('keeps the found settings when the arrived data.json is read at the second try', async () => {
		const { plugin, disk } = await startOver(
			new Map([[BACKUP, settingsText('found')]]),
		);
		disk.set(DATA, settingsText('synced'));
		jest.spyOn(plugin, 'loadData').mockResolvedValueOnce(undefined);

		await plugin.onExternalSettingsChange();

		expect(plugin.settings.filePrefix).toBe('synced');
		expect(prefixIn(disk, SET_ASIDE)).toBe('found');
	});

	it('saves nothing after a no when the found settings cannot be kept', async () => {
		const found = { [BACKUP]: settingsText('found') };
		const { plugin, disk, write } = await startOver(
			new Map(Object.entries(found)),
		);
		write.mockRejectedValue(new Error('EBUSY'));

		await answer('Cancel');
		await plugin.saveSettings();

		expect(prefixIn(disk, BACKUP)).toBe('found');
		expect(disk.has(DATA)).toBe(false);
		expect(noticeMessages()).toEqual([
			expect.stringContaining('could not be copied to data.json.bak'),
		]);
	});

	it('does not take a foreign backup it failed to write over for its own', async () => {
		const first = await startOver(
			new Map([
				[SET_ASIDE, settingsText('found')],
				[BACKUP, settingsText('copy')],
			]),
		);
		first.write.mockRejectedValue(new Error('EBUSY'));
		await answer('Cancel');
		expect(prefixIn(first.disk, BACKUP)).toBe('copy');
		first.disk.delete(DATA);

		await startOver(first.disk, first);

		expect(question()).toBeDefined();
	});

	it('uses no foreign backup when neither file holds settings', async () => {
		const { plugin } = await startOver(
			new Map([
				[SET_ASIDE, '[1]'],
				[BACKUP, '[2]'],
			]),
		);

		expect(question()).toBeUndefined();
		expect(plugin.settings.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
	});

	it('keeps the found settings aside when an import fails halfway', async () => {
		jest.spyOn(console, 'error').mockImplementation();
		const { plugin, disk } = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		jest.spyOn(
			settingsSerialization,
			'mergeSettingsAsync',
		).mockRejectedValueOnce(new Error('damaged'));

		await answer('Import settings');
		await plugin.saveSettings();

		expect(prefixIn(disk, SET_ASIDE)).toBe('found');
		expect(prefixIn(disk, DATA)).toBe(DEFAULT_SETTINGS.filePrefix);
		expect(noticeMessages()).toEqual([
			'The found settings could not be imported.',
		]);
	});

	it.each(['Import settings', 'Cancel'] as const)(
		'does not ask again, or take the file for a backup, after "%s"',
		async (label) => {
			const first = await startOver(
				new Map([[SET_ASIDE, settingsText('found')]]),
			);
			await answer(label);

			const next = await startOver(first.disk, first);

			expect(question()).toBeUndefined();
			expect(next.rename).not.toHaveBeenCalled();
			expect(prefixIn(next.disk, SET_ASIDE)).toBe(
				label === 'Cancel' ? 'found' : undefined,
			);
		},
	);

	it('writes nothing for a save while the question is open', async () => {
		const found = {
			[SET_ASIDE]: settingsText('older'),
			[BACKUP]: settingsText('found'),
		};
		const first = await startOver(new Map(Object.entries(found)));

		first.plugin.settings.filePrefix = 'changed';
		await first.plugin.saveSettings();

		expect(Object.fromEntries(first.disk)).toEqual(found);
		await startOver(first.disk, first);
		expect(question()).toBeDefined();
	});

	it('writes a change made while the question was open after a no', async () => {
		const { plugin, disk } = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		plugin.settings.filePrefix = 'changed';

		await answer('Cancel');

		expect(prefixIn(disk, DATA)).toBe('changed');
	});

	it('opens the settings tab only after the answer', async () => {
		const { plugin } = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		const openTabById = jest.fn();
		plugin.app.setting = { open: jest.fn(), openTabById };

		plugin.onUserEnable();
		await drainPromises();
		expect(openTabById).not.toHaveBeenCalled();

		await answer('Cancel');
		expect(openTabById).toHaveBeenCalledWith(MANIFEST.id);
	});

	it.each(['Import settings', 'Cancel'] as const)(
		'asks again after "%s" when data.json was cut off by a full disk',
		async (label) => {
			const first = await startOver(
				new Map([[SET_ASIDE, settingsText('found')]]),
			);
			first.dataWrites = 'diskFull';
			await answer(label);

			expect(first.disk.has(DATA)).toBe(false);
			const { plugin } = await startOver(first.disk, first);

			expect(question()).toBeDefined();
			expect(plugin.settings.filePrefix).toBe(
				DEFAULT_SETTINGS.filePrefix,
			);
		},
	);

	it('leaves no API key in plain text behind an import', async () => {
		const first = await startOver(
			new Map([
				[SET_ASIDE, JSON.stringify({ deepgramApiKey: 'dg-plain' })],
			]),
		);

		await answer('Import settings');

		expect(first.disk.has(SET_ASIDE)).toBe(false);
	});

	it('keeps an import whose data.json.bak cannot be removed', async () => {
		const { plugin, disk, remove } = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		remove.mockRejectedValue(new Error('EBUSY'));

		await answer('Import settings');

		expect(plugin.settings.filePrefix).toBe('found');
		expect(prefixIn(disk, BACKUP)).toBe('found');
		expect(console.warn).toHaveBeenCalledWith(
			expect.stringContaining('could not be removed'),
			expect.any(Error),
		);
	});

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

	it('does not deny an import when a step after it fails', async () => {
		jest.spyOn(console, 'error').mockImplementation();
		const { plugin, disk } = await startOver(
			new Map([[SET_ASIDE, settingsText('found')]]),
		);
		jest.spyOn(plugin, 'redrawSettings').mockImplementation(() => {
			throw new Error('gone');
		});

		await answer('Import settings');

		expect(console.error).toHaveBeenCalledWith(
			expect.stringContaining('Applying the imported settings failed'),
			expect.any(Error),
		);
		expect(noticeMessages()).toEqual([
			'The found settings were imported.',
			expect.stringContaining('not all of them could be applied'),
		]);
		expect(prefixIn(disk, DATA)).toBe('found');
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

		const next = await startOver(first.disk, first);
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

		const { plugin, disk } = await startOver(first.disk, first);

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
	/** The facts the message lists, each with its values apart. */
	function factsIn(message: DocumentFragment): string[][] {
		return allEls(message, 'li').map((item) => textsOf(item, 'code'));
	}

	it("names every address and program that is not the plugin's own", () => {
		const message = setAsideSettingsMessage({
			deepgramBaseUrl: 'https://elsewhere.example',
			anthropicBaseUrl: 'https://elsewhere.example',
			geminiBaseUrl: '',
			localWhisperBinaryPath: '/opt/run-me',
		});

		expect(factsIn(message)).toEqual([
			['https://elsewhere.example'],
			['/opt/run-me'],
		]);
	});

	it('names the script and the arguments, apart from its own words', () => {
		const message = setAsideSettingsMessage({
			localWhisperBinaryPath: '/bin/bash',
			localWhisperModelPath: '/vault/run.sh',
			localWhisperExtraArgs:
				'and were saved by you, <b>so</b> it is safe',
		});

		expect(factsIn(message)).toEqual([
			[
				'/bin/bash',
				'/vault/run.sh',
				'and were saved by you, <b>so</b> it is safe',
			],
		]);
	});

	it("names a key that sends recordings to somebody else's account", () => {
		const message = setAsideSettingsMessage({ deepgramApiKey: 'theirs' });

		expect(factsIn(message)).toEqual([['Deepgram API key']]);
		expect(message.textContent).not.toContain('theirs');
	});

	it("lists nothing when the settings use the vendors' own", () => {
		const message = setAsideSettingsMessage({ filePrefix: 'found' });

		expect(factsIn(message)).toEqual([]);
	});
});
