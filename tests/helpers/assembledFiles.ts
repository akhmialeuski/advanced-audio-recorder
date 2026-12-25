/**
 * Doubles for files written piece by piece: the pieces themselves, and the
 * adapter calls `src/recording/assembledFile` makes to put them on disk.
 * @module tests/helpers/assembledFiles
 */

import { concatArrayBuffers } from 'src/utils/buffers';

/** Matches the temporary name a file has until all of it is written. */
export const TEMPORARY_NAME = /-aar[0-9a-z]{8}-saving\.tmp$/;

/** The adapter calls that write a file from pieces. */
export interface AppendingAdapter {
	stat: jest.Mock<Promise<{ size: number } | null>, [string]>;
	writeBinary: jest.Mock<Promise<void>, [string, ArrayBuffer]>;
	appendBinary: jest.Mock<Promise<void>, [string, ArrayBuffer]>;
	rename: jest.Mock<Promise<void>, [string, string]>;
}

/**
 * Pieces handed over one by one, optionally ending in a failure.
 * @param pieces - The pieces, as the bytes each holds
 * @param failure - Thrown after the last piece
 */
export async function* piecesOf(
	pieces: readonly (readonly number[])[],
	failure?: Error,
): AsyncGenerator<ArrayBuffer> {
	for (const bytes of pieces) {
		yield await Promise.resolve(new Uint8Array(bytes).buffer);
	}
	if (failure) {
		throw failure;
	}
}

/**
 * Puts pieces together the way the file they are written to does.
 * @param pieces - What a producer yields
 * @returns The bytes of the file
 */
export async function joined(
	pieces: AsyncIterable<ArrayBuffer>,
): Promise<ArrayBuffer> {
	const all: ArrayBuffer[] = [];
	for await (const piece of pieces) {
		all.push(piece);
	}
	return concatArrayBuffers(all).buffer;
}

/**
 * An adapter that keeps no bytes and answers for the size of a file with what
 * its write mocks were handed, so a suite may replace either of those.
 * @returns The adapter calls
 */
export function countingAdapter(): AppendingAdapter {
	const written = (mock: jest.Mock, path: string): number =>
		(mock.mock.calls as [string, ArrayBuffer][])
			.filter(([target]) => target === path)
			.reduce((sum, [, data]) => sum + data.byteLength, 0);

	const adapter: AppendingAdapter = {
		writeBinary: jest.fn().mockResolvedValue(undefined),
		appendBinary: jest.fn().mockResolvedValue(undefined),
		rename: jest.fn().mockResolvedValue(undefined),
		stat: jest.fn((path: string) =>
			Promise.resolve({
				size:
					written(adapter.writeBinary, path) +
					written(adapter.appendBinary, path),
			}),
		),
	};

	return adapter;
}

/**
 * An adapter that writes into a map, refusing what Obsidian refuses: a rename
 * onto a name that is taken.
 * @param files - The files on disk
 * @returns The adapter calls
 */
export function storingAdapter(
	files: Map<string, ArrayBuffer>,
): AppendingAdapter {
	return {
		stat: jest.fn((path: string) => {
			const data = files.get(path);
			return Promise.resolve(data ? { size: data.byteLength } : null);
		}),
		writeBinary: jest.fn((path: string, data: ArrayBuffer) => {
			files.set(path, data);
			return Promise.resolve();
		}),
		appendBinary: jest.fn((path: string, data: ArrayBuffer) => {
			const before = files.get(path) ?? new ArrayBuffer(0);
			files.set(path, concatArrayBuffers([before, data]).buffer);
			return Promise.resolve();
		}),
		rename: jest.fn((from: string, to: string) => {
			const data = files.get(from);
			if (data === undefined || files.has(to)) {
				return Promise.reject(
					new Error('Destination file already exists!'),
				);
			}
			files.delete(from);
			files.set(to, data);
			return Promise.resolve();
		}),
	};
}
