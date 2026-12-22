/**
 * Tests for the duration cache: a length is read once per version of a file,
 * a failed read is not kept, and the cache does not grow past its size.
 */

import { DurationCache } from 'src/utils/durationCache';
import { createFile } from '../helpers/createApp';

/** A cache over a reader the test answers for. */
function createSut(options: { reader?: jest.Mock; capacity?: number } = {}): {
	cache: DurationCache;
	reader: jest.Mock;
} {
	const reader = options.reader ?? jest.fn().mockResolvedValue(12);
	return {
		cache: new DurationCache(reader, options.capacity ?? 10),
		reader,
	};
}

describe('DurationCache', () => {
	it('reads one version of a file once', async () => {
		const { cache, reader } = createSut();

		await cache.read(createFile('a.webm', { mtime: 1 }));
		const again = await cache.read(createFile('a.webm', { mtime: 1 }));

		expect(again).toBe(12);
		expect(reader).toHaveBeenCalledTimes(1);
	});

	it('shares a read that has not answered yet', async () => {
		const { cache, reader } = createSut();
		const file = createFile('a.webm');

		await Promise.all([cache.read(file), cache.read(file)]);

		expect(reader).toHaveBeenCalledTimes(1);
	});

	it('reads a file again once it has changed', async () => {
		const { cache, reader } = createSut();

		await cache.read(createFile('a.webm', { mtime: 1 }));
		await cache.read(createFile('a.webm', { mtime: 2 }));

		expect(reader).toHaveBeenCalledTimes(2);
	});

	it.each([
		{ name: 'found no length', first: () => Promise.resolve(null) },
		{ name: 'threw', first: () => Promise.reject(new Error('gone')) },
	])('asks again after a read that $name', async ({ first }) => {
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const reader = jest
			.fn()
			.mockImplementationOnce(first)
			.mockResolvedValue(12);
		const { cache } = createSut({ reader });
		const file = createFile('a.webm');

		await expect(cache.read(file)).resolves.toBeNull();
		await expect(cache.read(file)).resolves.toBe(12);
	});

	it('drops the length kept longest once it is full', async () => {
		const { cache, reader } = createSut({ capacity: 1 });
		const first = createFile('a.webm');

		await cache.read(first);
		await cache.read(createFile('b.webm'));
		await cache.read(first);

		expect(reader).toHaveBeenCalledTimes(3);
	});
});
