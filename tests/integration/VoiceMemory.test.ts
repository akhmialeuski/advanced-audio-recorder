/**
 * Tests for what speaker memory does outside the rename dialog: following
 * renamed recordings, and a build or a voice it can do nothing with.
 * @module tests/integration/VoiceMemory.test
 */

import { mergeSettings } from 'src/settings/settingsSerialization';
import { CancellationSource } from 'src/utils/cancellation';
import { VoiceMemory } from 'src/voices/VoiceMemory';
import { VOICE_STORE_FILE } from 'src/voices/VoiceStore';
import { waitFor } from '../helpers/async';
import { createFile } from '../helpers/createApp';
import { silenceConsole } from '../helpers/doubles';
import {
	appWithFiles,
	VOICE_FOLDER,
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

		memory.followRename('a.wav', 'b.wav');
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

	it('logs a rename the remembered voices could not follow', async () => {
		const warned = silenceConsole('warn');
		const { memory } = voiceMemoryOver(
			new Map([[`${VOICE_FOLDER}/${VOICE_STORE_FILE}`, '{']]),
		);

		memory.followRename('a.wav', 'b.wav');

		await waitFor(() => warned.mock.calls.length === 1);
		expect(warned).toHaveBeenCalledWith(
			expect.stringContaining('did not follow a.wav'),
			expect.any(Error),
		);
	});

	it('says so when the build carries no worker', async () => {
		const { token } = new CancellationSource();
		const memory = new VoiceMemory(
			appWithFiles().app,
			() => mergeSettings({}),
			null,
			VOICE_FOLDER,
			token,
		);

		await expect(
			memory.listen(createFile('a.wav'), [], () => undefined, token),
		).rejects.toThrow('carries no voice worker');
	});
});
