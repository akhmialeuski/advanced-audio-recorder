/**
 * Waiting primitives shared by the whole suite.
 *
 * Nine files had grown their own `flush`, `tick`, `flushAsync`, or
 * `flushMicrotasks`, and two dozen more inlined
 * `await new Promise((resolve) => setTimeout(resolve, 0))`. They all mean the
 * same thing - let whatever the code just started actually run - so they belong
 * in one place with one name.
 *
 * Prefer {@link waitFor} over a fixed sleep whenever there is something to
 * assert on: a fixed sleep is a guess that passes on a fast machine and fails
 * on a loaded one, while a poll finishes as soon as the condition holds.
 * @module tests/helpers/async
 */

import { setImmediate } from 'node:timers';

/** Options for {@link waitFor}. */
export interface WaitForOptions {
	/** Give up after this many milliseconds. */
	timeout?: number;
	/** Delay between polls. */
	interval?: number;
	/** What the caller was waiting for, used in the timeout message. */
	message?: string;
}

/** A promise a test settles itself, for work it wants to hold in flight. */
export interface Deferred<T> {
	promise: Promise<T>;
	resolve: (value: T) => void;
}

/**
 * Creates a promise that stays pending until the test answers it.
 * @returns The promise and what resolves it
 */
export function deferred<T>(): Deferred<T> {
	let resolve: (value: T) => void = () => undefined;
	const promise = new Promise<T>((settle) => {
		resolve = settle;
	});
	return { promise, resolve };
}

/**
 * Yields one macrotask turn, letting already-resolved promise chains run.
 * @returns A promise that resolves on the next timer turn
 */
export const tick = (): Promise<void> =>
	new Promise((resolve) => {
		setTimeout(resolve, 0);
	});

/** Node's own timer, which jest's fake timers never replace. */
const afterPromises = setImmediate;

/**
 * Lets every promise chain that needs no timer run to its end, on the real
 * clock or a fake one, for work a test starts and gets no promise for.
 *
 * It takes no count: Node runs a macrotask only once the promise queue is
 * empty, however many awaits deep a chain resumes. A helper that yielded a
 * number of turns was a guess about the code under test, which one more await
 * there made wrong. Where there is a promise to await or a result to
 * {@link waitFor}, use that; a chain waiting on a timer needs the clock moved.
 * @returns Settles once no promise is left to run
 */
export const drainPromises = (): Promise<void> =>
	new Promise((resolve) => {
		afterPromises(resolve);
	});

/** How a watched promise ended: with a value, or with what it threw. */
export type Outcome<T> = { value: T } | { error: unknown };

/**
 * Captures how a promise ends without leaving its rejection unhandled.
 *
 * Work driven by fake timers settles inside `advanceTimersByTimeAsync`, and a
 * handler attached after that call arrives too late: the rejection is already
 * loose and jest reports it against whichever test was running. Attaching one
 * up front and reporting the outcome as a value lets the assertion come
 * afterwards, in the order a test reads best.
 * @param work - The promise to watch
 * @returns Its value, or the error it threw
 */
export function outcomeOf<T>(work: Promise<T>): Promise<Outcome<T>> {
	return work.then(
		(value) => ({ value }),
		(error: unknown) => ({ error }),
	);
}

/**
 * Lets work that waits on the fake clock run to its end, and hands back how it
 * ended: its value, or its rejection rethrown.
 *
 * The shape every suite about a run with retry pauses needs - advance the clock
 * past every pause, then read the result - with the rejection watched from the
 * start for the reason {@link outcomeOf} gives.
 * @param work - The work to settle, already started
 * @param elapseMs - How far to move the fake clock while it runs
 * @returns What the work resolved with
 */
export async function settleAcross<T>(
	work: Promise<T>,
	elapseMs: number,
): Promise<T> {
	const settled = outcomeOf(work);
	await jest.advanceTimersByTimeAsync(elapseMs);
	const outcome = await settled;
	if ('error' in outcome) {
		throw outcome.error;
	}
	return outcome.value;
}

/**
 * Polls until the condition holds, then returns. Throws a readable error if it
 * never does, so a hung expectation names what it was waiting for instead of
 * failing later on an unrelated assertion.
 * @param condition - Checked on every poll; truthy ends the wait
 * @param options - Timeout, poll interval, and the message on failure
 */
export async function waitFor(
	condition: () => boolean | Promise<boolean>,
	options: WaitForOptions = {},
): Promise<void> {
	const { timeout = 1000, interval = 5, message } = options;
	const deadline = Date.now() + timeout;
	for (;;) {
		if (await condition()) {
			return;
		}
		if (Date.now() >= deadline) {
			throw new Error(
				`waitFor timed out after ${String(timeout)}ms: ${message ?? 'condition never became true'}`,
			);
		}
		await new Promise((resolve) => {
			setTimeout(resolve, interval);
		});
	}
}

/**
 * Advances past a debounce window and drains what it scheduled.
 *
 * A debounced callback needs both halves: the clock moved past the window and
 * the microtasks its body queues drained. Fake timers move the clock; only
 * awaiting the timer API drains the rest.
 * @param windowMs - The debounce window to clear
 */
export const pastDebounce = (windowMs: number): Promise<void> =>
	jest.advanceTimersByTimeAsync(windowMs * 2);
