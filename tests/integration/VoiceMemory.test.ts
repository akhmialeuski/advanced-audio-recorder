/**
 * Tests for what speaker memory does outside the rename dialog: following
 * renamed recordings, and a build or a voice it can do nothing with.
 * @module tests/integration/VoiceMemory.test
 */

import { TFolder, type TFile } from 'obsidian';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { CancellationSource } from 'src/utils/cancellation';
import { VoiceMemory, type HeardVoices } from 'src/voices/VoiceMemory';
import { VOICE_STORE_FILE } from 'src/voices/VoiceStore';
import { deferred, drainPromises, waitFor } from '../helpers/async';
import { createFile } from '../helpers/createApp';
import { silenceConsole } from '../helpers/doubles';
import {
	appWithFiles,
	VOICE_FOLDER,
	voiceFilePath,
	voiceMemoryOver,
} from '../helpers/voiceDoubles';

describe('VoiceMemory', () => {
	it('corrects what a recording taught after it was renamed', async () => {
		const { memory } = voiceMemoryOver();
		const heard = new Map([['Speaker 1', [1, 0]]]);
		await memory.learn(
			createFile('a.wav'),
			heard,
			new Map([['Speaker 1', 'Alex']]),
		);

		memory.followRename(createFile('b.wav'), 'a.wav');
		await memory.learn(
			createFile('b.wav'),
			heard,
			new Map([['Speaker 1', ' Maria ']]),
		);

		expect(await memory.store.people()).toEqual([
			{ name: 'Maria', vectors: [[1, 0]] },
		]);
	});

	it('learns nothing from a speaker left unnamed', async () => {
		const { memory } = voiceMemoryOver();

		const names = await memory.learn(
			createFile('a.wav'),
			new Map([
				['Speaker 1', [1, 0]],
				['Speaker 2', [0, 1]],
			]),
			new Map([['Speaker 1', '']]),
		);

		expect(names).toEqual([]);
		expect(await memory.store.people()).toEqual([]);
	});

	it.each([
		[
			'everyone was forgotten',
			(memory: VoiceMemory) => memory.forgetEveryone(),
			[],
		],
		[
			'one of them was forgotten',
			(memory: VoiceMemory) => memory.forgetPerson('Alex'),
			['Maria'],
		],
		[
			'one of its names was changed',
			(memory: VoiceMemory, file: TFile) =>
				memory.forgetNames(file, new Set(['Alex'])),
			['Maria'],
		],
		[
			'the recording was named again',
			(memory: VoiceMemory, file: TFile) =>
				memory.learnWhenHeard(
					file,
					Promise.resolve(new Map([['Speaker 1', [1, 0]]])),
					new Map([['Speaker 1', 'Priya']]),
				),
			['Priya'],
		],
	])(
		'does not learn what it promised once %s',
		async (_what, meanwhile, left) => {
			const { memory } = voiceMemoryOver();
			const file = createFile('a.wav');
			const heard = deferred<HeardVoices>();
			const learned = memory.learnWhenHeard(
				file,
				heard.promise,
				new Map([
					['Speaker 1', 'Alex'],
					['Speaker 2', 'Maria'],
				]),
			);

			await meanwhile(memory, file);
			heard.resolve(
				new Map([
					['Speaker 1', [1, 0]],
					['Speaker 2', [0, 1]],
				]),
			);
			await learned;

			expect(
				(await memory.store.people()).map(({ name }) => name),
			).toEqual(left);
		},
	);

	it('changes nothing on disk once the plugin is gone', async () => {
		const { memory, unload } = voiceMemoryOver();
		const file = createFile('a.wav');
		const heard = new Map([['Speaker 1', [1, 0]]]);
		await memory.learn(file, heard, new Map([['Speaker 1', 'Alex']]));
		const before = await memory.store.people();

		unload.cancel();
		const names = await memory.learn(
			file,
			heard,
			new Map([['Speaker 1', 'Maria']]),
		);
		await memory.forget(file);
		await memory.forgetNames(file, new Set(['Alex']));
		await memory.forgetPerson('Alex');
		await memory.forgetEveryone();

		expect(names).toEqual([]);
		expect(await memory.store.people()).toEqual(before);
	});

	it('logs a rename the remembered voices could not follow', async () => {
		const warned = silenceConsole('warn');
		const { memory } = voiceMemoryOver(
			new Map([[`${VOICE_FOLDER}/${VOICE_STORE_FILE}`, '{']]),
		);

		memory.followRename(createFile('b.wav'), 'a.wav');

		await waitFor(() => warned.mock.calls.length === 1);
		expect(warned).toHaveBeenCalledWith(
			expect.stringContaining('did not follow a.wav'),
			expect.any(Error),
		);
	});

	it.each([
		['a note', createFile('b.md')],
		['a folder', new TFolder()],
	])('reads no voices when %s is renamed', async (_what, renamed) => {
		const { app, memory } = voiceMemoryOver();
		const exists = jest.spyOn(app.vault.adapter, 'exists');
		const read = jest.spyOn(app.vault.adapter, 'read');

		memory.followRename(renamed, 'a');
		await drainPromises();

		expect(exists).not.toHaveBeenCalled();
		expect(read).not.toHaveBeenCalled();
	});

	it('says so when the build carries no worker', async () => {
		const { token } = new CancellationSource();
		const memory = new VoiceMemory(
			appWithFiles().app,
			() => mergeSettings({}),
			null,
			voiceFilePath,
			token,
		);

		await expect(
			memory.listen(createFile('a.wav'), [], () => undefined, token),
		).rejects.toThrow('carries no voice worker');
	});
});
