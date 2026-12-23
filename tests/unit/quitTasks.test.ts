/**
 * Unit tests for what the plugin has Obsidian wait for when the app closes.
 * @module tests/unit/quitTasks.test
 */

import { App } from 'obsidian';
import { QUIT_TASK_TIMEOUT_MS } from 'src/constants';
import {
	finishBeforeQuit,
	RunningWork,
	type QuitWork,
} from 'src/obsidian/quitTasks';
import { deferred, flushMicrotasks } from '../helpers/async';
import { mockPluginHost } from '../helpers/obsidianMock';
import { quitApp, type Quit } from '../helpers/quit';

/**
 * Closes an app whose plugin has the given work.
 * @param finish - What each source does when asked
 * @returns What the app waits for
 */
function quitWith(...finish: QuitWork['finish'][]): Quit {
	const app = new App();
	finishBeforeQuit(
		mockPluginHost(app),
		app,
		finish.map((work) => ({ name: 'journal', finish: work })),
	);
	return quitApp(app);
}

/** Watches the console the failures are logged to. */
const watchErrors = (): jest.SpyInstance =>
	jest.spyOn(console, 'error').mockImplementation();

describe('finishBeforeQuit', () => {
	it('adds a task only for what is pending', async () => {
		const quit = quitWith(
			() => null,
			() => Promise.resolve(),
		);

		expect(quit.tasks).toBe(1);
		await quit.closed;
	});

	it('holds the app until the work is done', async () => {
		const work = deferred<undefined>();
		const closed = jest.fn();
		void quitWith(() => work.promise).closed.then(closed);
		await flushMicrotasks();
		expect(closed).not.toHaveBeenCalled();

		work.resolve(undefined);
		await flushMicrotasks(10);

		expect(closed).toHaveBeenCalledTimes(1);
	});

	it.each([
		{
			name: 'rejects',
			fail: (): Promise<void> => Promise.reject(new Error('disk full')),
		},
		{
			name: 'throws',
			fail: (): null => {
				throw new Error('disk full');
			},
		},
	])('lets the app close when one $name', async ({ fail }) => {
		const error = watchErrors();
		const other = jest.fn(() => Promise.resolve());

		await quitWith(fail, other).closed;

		expect(other).toHaveBeenCalledTimes(1);
		expect(error).toHaveBeenCalledWith(
			expect.stringContaining(
				'Failed to finish before quitting: journal',
			),
			expect.objectContaining({ message: 'disk full' }),
		);
	});

	it('lets the app close when the disk never answers', async () => {
		const error = watchErrors();
		jest.useFakeTimers();

		try {
			const { closed } = quitWith(() => deferred<void>().promise);

			await jest.advanceTimersByTimeAsync(QUIT_TASK_TIMEOUT_MS);

			await expect(closed).resolves.toEqual([undefined]);
			expect(error).toHaveBeenCalledTimes(1);
		} finally {
			jest.useRealTimers();
		}
	});
});

describe('RunningWork', () => {
	it('has nothing to wait for once its operations have ended', async () => {
		const work = new RunningWork();

		await work.track(Promise.resolve());
		await work
			.track(Promise.reject(new Error('no')))
			.catch(() => undefined);

		expect(work.settled()).toBeNull();
	});

	it('waits for an operation that fails without failing itself', async () => {
		const work = new RunningWork();
		work.track(Promise.reject(new Error('no'))).catch(() => undefined);

		await expect(work.settled()).resolves.toBeDefined();
	});
});
