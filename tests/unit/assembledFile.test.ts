/**
 * Unit tests for writing a recording from pieces: what is on disk at every
 * step, and what is left when a step fails.
 * @module tests/unit/assembledFile.test
 */

import type { App } from 'obsidian';
import {
	AssembledFileError,
	followAssemblyRename,
	removeAbandonedAssemblies,
	writeAssembledFile,
} from 'src/recording/assembledFile';
import type * as AssembledFile from 'src/recording/assembledFile';
import { delay } from 'src/utils/TimeUtils';
import {
	piecesOf,
	storingAdapter,
	TEMPORARY_NAME,
} from '../helpers/assembledFiles';
import { defined } from '../helpers/assertions';
import { createFile, createMockApp } from '../helpers/createApp';

jest.mock('src/utils/TimeUtils', () => ({
	...jest.requireActual<object>('src/utils/TimeUtils'),
	delay: jest.fn().mockResolvedValue(undefined),
}));

const DEVICE = '0a1b2c3d';
const TARGET = { path: 'Audio/take.wav', device: DEVICE };
const TEMPORARY = `Audio/take.wav-aar${DEVICE}-saving.tmp`;
const MEGABYTE = 1024 * 1024;

/** An app over an in-memory disk. */
function createSut(): {
	app: App;
	adapter: jest.MockedObject<App['vault']['adapter']>;
	files: Map<string, ArrayBuffer>;
} {
	const files = new Map<string, ArrayBuffer>();
	const { app } = createMockApp({
		vault: {
			adapter: {
				...storingAdapter(files),
				exists: jest.fn((path: string) =>
					Promise.resolve(files.has(path)),
				),
				remove: jest.fn((path: string) => {
					files.delete(path);
					return Promise.resolve();
				}),
			},
			getFiles: jest.fn(() =>
				[...files.keys()].map((path) => createFile(path)),
			),
		},
	});

	return { app, files, adapter: jest.mocked(app.vault.adapter) };
}

/** Pieces of a megabyte each. */
async function* megabytes(count: number): AsyncGenerator<ArrayBuffer> {
	for (let index = 0; index < count; index += 1) {
		yield await Promise.resolve(new ArrayBuffer(MEGABYTE));
	}
}

/** The module as a second load of the plugin gets it. */
function reloaded(): typeof AssembledFile {
	let module: typeof AssembledFile | undefined;
	jest.isolateModules(() => {
		module = require('src/recording/assembledFile') as typeof AssembledFile;
	});
	return defined(module);
}

describe('writeAssembledFile', () => {
	it('puts the pieces in order under the name of the recording', async () => {
		const { app, files } = createSut();

		const written = await writeAssembledFile(
			app,
			TARGET,
			piecesOf([[1, 2], [], [3]]),
		);

		expect(written).toBe(TARGET.path);
		expect([...files.keys()]).toEqual([TARGET.path]);
		expect([...new Uint8Array(defined(files.get(TARGET.path)))]).toEqual([
			1, 2, 3,
		]);
	});

	it('hands the disk a few megabytes at a time', async () => {
		const { app, adapter, files } = createSut();

		await writeAssembledFile(app, TARGET, megabytes(20));

		const sizes = [
			...adapter.writeBinary.mock.calls,
			...adapter.appendBinary.mock.calls,
		].map(([, data]) => data.byteLength / MEGABYTE);
		expect(sizes).toEqual([8, 8, 4]);
		expect(files.get(TARGET.path)?.byteLength).toBe(20 * MEGABYTE);
	});

	it('writes a large segment by itself, not joined to the header before it', async () => {
		const { app, adapter } = createSut();
		const segment = new ArrayBuffer(8 * MEGABYTE);
		const pieces = async function* (): AsyncGenerator<ArrayBuffer> {
			yield await Promise.resolve(new ArrayBuffer(44));
			yield segment;
		};

		await writeAssembledFile(app, TARGET, pieces());

		expect(adapter.writeBinary.mock.calls[0]?.[1].byteLength).toBe(44);
		expect(adapter.appendBinary.mock.calls[0]?.[1]).toBe(segment);
	});

	it('makes no file of pieces that hold nothing', async () => {
		const { app, files } = createSut();

		expect(
			await writeAssembledFile(app, TARGET, piecesOf([[]])),
		).toBeNull();
		expect(files.size).toBe(0);
	});

	it('goes on in a folder that is renamed while it writes', async () => {
		const { app, files } = createSut();
		const pieces = async function* (): AsyncGenerator<ArrayBuffer> {
			yield* megabytes(9);

			// What was written so far moves with the folder
			files.set(
				TEMPORARY.replace('Audio/', 'Archive/'),
				defined(files.get(TEMPORARY)),
			);
			files.delete(TEMPORARY);
			followAssemblyRename('Audio', 'Archive');

			yield* megabytes(9);
		};

		const written = await writeAssembledFile(app, TARGET, pieces());

		expect(written).toBe('Archive/take.wav');
		expect([...files.keys()]).toEqual(['Archive/take.wav']);
		expect(files.get('Archive/take.wav')?.byteLength).toBe(18 * MEGABYTE);
	});

	it('does not take its own last step for a rename by the user', async () => {
		const { app, adapter, files } = createSut();
		const rename = defined(adapter.rename.getMockImplementation());
		adapter.rename.mockImplementationOnce(async (from, to) => {
			// Obsidian tells of the rename, and a sync client refuses it after
			followAssemblyRename(from, to);
			await Promise.reject(new Error('EBUSY'));
		});
		adapter.rename.mockImplementation(rename);

		await writeAssembledFile(app, TARGET, piecesOf([[1]]));

		expect(adapter.rename).toHaveBeenLastCalledWith(TEMPORARY, TARGET.path);
		expect([...files.keys()]).toEqual([TARGET.path]);
	});

	it('writes beside a temporary file that is already there', async () => {
		const { app, files } = createSut();
		files.set(TEMPORARY, new ArrayBuffer(9));

		await writeAssembledFile(app, TARGET, piecesOf([[1]]));

		expect(files.get(TEMPORARY)?.byteLength).toBe(9);
		expect(files.get(TARGET.path)?.byteLength).toBe(1);
	});

	it('refuses a file that is shorter on disk than what was written', async () => {
		const { app, adapter, files } = createSut();
		adapter.appendBinary.mockResolvedValue(undefined);

		await expect(
			writeAssembledFile(app, TARGET, megabytes(9)),
		).rejects.toThrow(AssembledFileError);

		expect(files.size).toBe(0);
	});

	it.each([
		['the first write', 'writeBinary'],
		['an append', 'appendBinary'],
		['every rename', 'rename'],
	] as const)(
		'leaves nothing behind when the disk refuses %s',
		async (_case, call) => {
			const { app, adapter, files } = createSut();
			adapter[call].mockRejectedValue(new Error('disk full'));

			await expect(
				writeAssembledFile(app, TARGET, megabytes(9)),
			).rejects.toThrow(/Could not write .*: disk full/);

			expect(files.size).toBe(0);
		},
	);

	it('hands on the error of the pieces as it is', async () => {
		const { app, files } = createSut();
		const failure = new Error('a segment is gone');

		await expect(
			writeAssembledFile(app, TARGET, piecesOf([[1]], failure)),
		).rejects.toBe(failure);

		expect(files.size).toBe(0);
	});

	it.each([
		['find', 'exists'],
		['remove', 'remove'],
	] as const)(
		'names the failure of the write when the cleanup cannot %s the file',
		async (_case, call) => {
			jest.spyOn(console, 'warn').mockImplementation();
			const { app, adapter } = createSut();
			adapter.rename.mockImplementation(() => {
				adapter[call].mockRejectedValue(new Error('locked'));
				return Promise.reject(new Error('disk full'));
			});

			await expect(
				writeAssembledFile(app, TARGET, piecesOf([[1]])),
			).rejects.toThrow(/disk full/);
		},
	);

	it('waits out a program that holds the new file for a moment', async () => {
		const { app, adapter, files } = createSut();
		adapter.rename
			.mockRejectedValueOnce(new Error('EBUSY'))
			.mockRejectedValueOnce(new Error('EBUSY'));

		await writeAssembledFile(app, TARGET, piecesOf([[1]]));

		expect(jest.mocked(delay).mock.calls).toEqual([[200], [400]]);
		expect([...files.keys()]).toEqual([TARGET.path]);
	});
});

describe('removeAbandonedAssemblies', () => {
	it('leaves a file that is being written right now', async () => {
		const { app, adapter, files } = createSut();
		let duringTheWrite: string[] = [];
		const move = defined(adapter.rename.getMockImplementation());
		adapter.rename.mockImplementationOnce(async (from, to) => {
			await removeAbandonedAssemblies(app, DEVICE);
			duringTheWrite = [...files.keys()];
			await move(from, to);
		});

		await writeAssembledFile(app, TARGET, piecesOf([[1]]));

		expect(duringTheWrite).toEqual([expect.stringMatching(TEMPORARY_NAME)]);
	});

	it('leaves a file that the plugin was writing when it was loaded again', async () => {
		// Turning the plugin off does not stop a save, and the sweep of the
		// next load runs in a module that never saw it begin.
		const { app, adapter, files } = createSut();
		const append = defined(adapter.appendBinary.getMockImplementation());
		adapter.appendBinary.mockImplementationOnce(async (path, data) => {
			await reloaded().removeAbandonedAssemblies(app, DEVICE);
			await append(path, data);
		});

		await writeAssembledFile(app, TARGET, megabytes(20));

		expect(files.get(TARGET.path)?.byteLength).toBe(20 * MEGABYTE);
	});
});
