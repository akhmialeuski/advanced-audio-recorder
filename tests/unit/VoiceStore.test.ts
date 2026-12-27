/**
 * Tests for the remembered voices on disk. What matters is that nobody is
 * lost by accident: changes made at once all land, a file that cannot be read
 * is not written over, and a recording named again corrects what it taught.
 * @module tests/unit/VoiceStore.test
 */

import { VOICE_MODEL_FILE } from 'src/voices/voiceModelFiles';
import {
	VOICE_SAMPLES_PER_PERSON,
	VOICE_STORE_FILE,
	VoiceStore,
} from 'src/voices/VoiceStore';
import { BACKUP_SUFFIX } from 'src/utils/jsonBackup';
import { appWithFiles, voiceFilePath } from '../helpers/voiceDoubles';

const PATH = `.obsidian/plugins/aar/${VOICE_STORE_FILE}`;
const COPY = `${PATH}${BACKUP_SUFFIX}`;

/** A store over a plugin folder in memory. */
function createSut(stored?: string): {
	sut: VoiceStore;
	files: Map<string, string | ArrayBuffer>;
} {
	const { app, files } = appWithFiles(
		new Map(stored === undefined ? [] : [[PATH, stored]]),
	);
	return { sut: new VoiceStore(app, voiceFilePath), files };
}

describe('VoiceStore', () => {
	it('remembers a voice for the next session', async () => {
		const { app } = appWithFiles();
		await new VoiceStore(app, voiceFilePath).learn('a.wav', [
			{ name: 'Maria', vector: [0.123456, 1] },
			{ name: 'Alex', vector: [1, 0] },
		]);

		const people = await new VoiceStore(app, voiceFilePath).people();

		expect(people).toEqual([
			{ name: 'Alex', vectors: [[1, 0]] },
			{ name: 'Maria', vectors: [[0.1235, 1]] },
		]);
	});

	it('replaces what a recording taught when it is named again', async () => {
		const { sut } = createSut();
		await sut.learn('a.wav', [{ name: 'Alex', vector: [1] }]);
		await sut.learn('b.wav', [{ name: 'Alex', vector: [2] }]);

		await sut.learn('a.wav', [{ name: 'Maria', vector: [1] }]);

		expect(await sut.people()).toEqual([
			{ name: 'Alex', vectors: [[2]] },
			{ name: 'Maria', vectors: [[1]] },
		]);
	});

	it('follows a renamed recording', async () => {
		const { sut } = createSut();
		await sut.learn('a.wav', [{ name: 'Alex', vector: [1] }]);

		await sut.renameRecording('a.wav', 'b.wav');
		await sut.learn('b.wav', []);

		expect(await sut.people()).toEqual([]);
	});

	it('writes nothing when a recording it does not know is renamed', async () => {
		const { sut, files } = createSut();

		await sut.renameRecording('a.wav', 'b.wav');

		expect(files.size).toBe(0);
	});

	it('forgets one person and keeps the others', async () => {
		const { sut } = createSut();
		await sut.learn('a.wav', [
			{ name: 'Alex', vector: [1] },
			{ name: 'Maria', vector: [2] },
		]);

		await sut.forget('Alex');

		expect(await sut.people()).toEqual([{ name: 'Maria', vectors: [[2]] }]);
	});

	it('forgets the names given up in one recording and nothing else', async () => {
		const { sut } = createSut();
		await sut.learn('a.wav', [
			{ name: 'Alex', vector: [1] },
			{ name: 'Maria', vector: [2] },
		]);
		await sut.learn('b.wav', [{ name: 'Alex', vector: [3] }]);

		await sut.forgetNames('a.wav', new Set(['Alex']));

		expect(await sut.people()).toEqual([
			{ name: 'Alex', vectors: [[3]] },
			{ name: 'Maria', vectors: [[2]] },
		]);
	});

	it('keeps changes made at the same time', async () => {
		const { sut } = createSut();

		await Promise.all([
			sut.learn('a.wav', [{ name: 'Alex', vector: [1] }]),
			sut.learn('b.wav', [{ name: 'Maria', vector: [2] }]),
		]);

		expect(await sut.people()).toHaveLength(2);
	});

	it('lets the oldest voices of a person go', async () => {
		const { sut } = createSut();
		for (let index = 0; index <= VOICE_SAMPLES_PER_PERSON; index++) {
			await sut.learn(`${String(index)}.wav`, [
				{ name: 'Alex', vector: [index] },
			]);
		}

		const [alex] = await sut.people();

		expect(alex?.vectors).toHaveLength(VOICE_SAMPLES_PER_PERSON);
		expect(alex?.vectors[0]).toEqual([1]);
	});

	it.each([
		['is not JSON', '{'],
		['holds something else', '{"samples": 1}'],
	])('leaves a file alone that %s', async (_what, stored) => {
		const { sut, files } = createSut(stored);

		await expect(sut.people()).rejects.toThrow();
		await expect(
			sut.learn('a.wav', [{ name: 'Alex', vector: [1] }]),
		).rejects.toThrow();

		expect(files.get(PATH)).toBe(stored);
	});

	it.each([
		['is cut short', '{"model":'],
		['holds something else', '{"samples": 1}'],
	])('reads the copy when the file %s', async (_what, damaged) => {
		const { sut, files } = createSut();
		await sut.learn('a.wav', [{ name: 'Alex', vector: [1] }]);
		files.set(PATH, damaged);

		const people = await sut.people();
		await sut.learn('b.wav', [{ name: 'Maria', vector: [2] }]);

		expect(people).toEqual([{ name: 'Alex', vectors: [[1]] }]);
		expect(await sut.people()).toHaveLength(2);
		expect(files.get(PATH)).toBe(files.get(COPY));
	});

	it('leaves no copy of those it forgets', async () => {
		const { sut, files } = createSut();
		await sut.learn('a.wav', [
			{ name: 'Alex', vector: [1] },
			{ name: 'Maria', vector: [2] },
		]);

		await sut.forget('Alex');
		const copy = files.get(COPY);
		await sut.clear();

		expect(copy).not.toContain('Alex');
		expect([...files.keys()]).toEqual([]);
	});

	it('forgets everyone, even from a file it cannot read', async () => {
		const { sut, files } = createSut('{');

		await sut.clear();

		expect(files.size).toBe(0);
		expect(await sut.people()).toEqual([]);
	});

	it('goes on after a change that could not be written', async () => {
		const { app, files } = appWithFiles();
		const sut = new VoiceStore(app, voiceFilePath);
		const write = jest
			.spyOn(app.vault.adapter, 'write')
			.mockRejectedValueOnce(new Error('disk full'));

		await expect(
			sut.learn('a.wav', [{ name: 'Alex', vector: [1] }]),
		).rejects.toThrow('disk full');
		const after = await sut.people();
		await sut.learn('b.wav', [{ name: 'Maria', vector: [2] }]);

		expect(after).toEqual([]);
		// The one refused, then the file and its copy
		expect(write).toHaveBeenCalledTimes(3);
		expect(files.has(PATH)).toBe(true);
	});

	it('leaves out samples that are not whole', async () => {
		const { sut } = createSut(
			JSON.stringify({
				model: VOICE_MODEL_FILE.sha256,
				samples: [
					{ name: 'Alex', recording: 'a.wav', vector: [1] },
					{ name: 'Maria', recording: 'a.wav', vector: ['1'] },
					{ name: 'Priya', vector: [1] },
					null,
				],
			}),
		);

		expect(await sut.people()).toEqual([{ name: 'Alex', vectors: [[1]] }]);
	});

	it('does not compare with voices of another model', async () => {
		const { sut } = createSut(
			JSON.stringify({
				model: 'another',
				samples: [{ name: 'Alex', recording: 'a.wav', vector: [1] }],
			}),
		);

		expect(await sut.people()).toEqual([]);
	});

	it('remembers nobody where the plugin folder is unknown', async () => {
		const { app, files } = appWithFiles();
		const sut = new VoiceStore(app, () => null);

		await sut.learn('a.wav', [{ name: 'Alex', vector: [1] }]);
		await sut.clear();

		expect(await sut.people()).toEqual([]);
		expect(files.size).toBe(0);
	});
});
