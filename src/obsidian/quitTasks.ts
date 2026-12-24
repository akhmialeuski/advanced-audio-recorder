/**
 * Work Obsidian waits for before it closes.
 *
 * Closing the app does not unload its plugins, so whatever is still in memory
 * at that moment is lost unless it is handed to the `quit` event. Obsidian
 * tells the user when a plugin holds it up, so a task is added only for work
 * that is really pending. The event is best effort: a crash, a kill or a
 * mobile system closing the app never sends it.
 * @module obsidian/quitTasks
 */

import type { App, Plugin } from 'obsidian';
import { PLUGIN_LOG_PREFIX, QUIT_TASK_TIMEOUT_MS } from '../constants';

/** Something that may still have work to finish when the app closes. */
export interface QuitWork {
	/** Names it in the log. */
	readonly name: string;
	/**
	 * Starts finishing the work.
	 * @returns Settles once it is done, or null when nothing is pending
	 */
	readonly finish: () => Promise<unknown> | null;
}

/** Keeps track of operations that are still running. */
export class RunningWork {
	private readonly running = new Set<Promise<unknown>>();

	/**
	 * Counts an operation as running until it settles.
	 * @param operation - The operation
	 * @returns The same operation, for its caller to wait on
	 */
	track<T>(operation: Promise<T>): Promise<T> {
		const forget = (): void => {
			this.running.delete(operation);
		};
		this.running.add(operation);
		operation.then(forget, forget);
		return operation;
	}

	/** Settles once everything running now has, or null when nothing is. */
	settled(): Promise<unknown> | null {
		return this.running.size > 0
			? Promise.allSettled([...this.running])
			: null;
	}
}

/**
 * Has Obsidian wait for pending work when it closes.
 * @param plugin - Owning plugin, whose unload ends the subscription
 * @param app - Obsidian App instance
 * @param sources - What may have work pending, asked when the app closes
 */
export function finishBeforeQuit(
	plugin: Plugin,
	app: App,
	sources: readonly QuitWork[],
): void {
	plugin.registerEvent(
		app.workspace.on('quit', (tasks) => {
			for (const source of sources) {
				const work = startWork(source);
				if (work) {
					tasks.addPromise(work);
				}
			}
		}),
	);
}

/**
 * Starts one source's work. A source that fails is logged, so it keeps neither
 * the others from finishing nor the app from closing.
 * @param source - What to finish
 * @returns Resolves once it ended either way, or null when nothing is pending
 */
function startWork(source: QuitWork): Promise<void> | null {
	const report = (error: unknown): void => {
		console.error(
			`${PLUGIN_LOG_PREFIX} Failed to finish before quitting: ${source.name}`,
			error,
		);
	};
	try {
		const work = source.finish();
		return work && withinQuitTimeout(work).catch(report);
	} catch (error) {
		report(error);
		return null;
	}
}

/**
 * Limits how long one piece of work may hold the app open, for a disk that
 * never answers.
 * @param work - The work to wait for
 * @returns Resolves with the work, rejects when it fails or takes too long
 */
async function withinQuitTimeout(work: Promise<unknown>): Promise<void> {
	let timer: number | undefined;
	const expired = new Promise<never>((_resolve, reject) => {
		timer = window.setTimeout(() => {
			reject(new Error('It took too long'));
		}, QUIT_TASK_TIMEOUT_MS);
	});
	try {
		await Promise.race([work, expired]);
	} finally {
		window.clearTimeout(timer);
	}
}
