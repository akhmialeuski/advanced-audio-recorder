/**
 * Runs a task over a list, a few items at a time.
 * @module utils/workerPool
 */

/**
 * Runs `task` for every item, at most `limit` of them at once, taking the items
 * in order. The first task to throw ends the run: tasks
 * already started run to their end, no further item is taken, and the error
 * is the one the returned promise rejects with.
 * @param items - What the tasks are run for
 * @param limit - How many may run at the same time, at least one
 * @param task - Runs the task for one item, given its position too
 */
export async function runBounded<T>(
	items: readonly T[],
	limit: number,
	task: (item: T, index: number) => Promise<void>,
): Promise<void> {
	// One iterator for all the workers, so each item is taken once.
	const queue = items.entries();
	let stopped = false;

	const worker = async (): Promise<void> => {
		for (const [index, item] of queue) {
			try {
				await task(item, index);
			} catch (error) {
				stopped = true;
				throw error;
			}

			if (stopped) {
				return;
			}
		}
	};

	await Promise.all(
		Array.from(
			{ length: Math.min(items.length, Math.max(1, limit)) },
			worker,
		),
	);
}
