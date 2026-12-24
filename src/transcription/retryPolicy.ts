/**
 * The one rule for sending a refused request again: which failures, how many
 * times, after how long, and what ends the wait. An audio part and an LLM step
 * both go through it, so a rate limit costs neither of them its result.
 *
 * Only a failure the classifier calls retryable is sent again. A timeout or a
 * dropped connection never is: `requestUrl` cannot stop a request, so it may
 * still be running and billed. A gateway that reports the timeout says the
 * same about the server behind it. A status read is the exception, because it is
 * billed nothing: {@link readStatus} repeats it in place.
 *
 * One layer retries. The clients below renegotiate fields an endpoint refuses,
 * which is another status, and nothing above sends a failed call again.
 * @module transcription/retryPolicy
 */

import {
	MS_PER_SECOND,
	PLUGIN_LOG_PREFIX,
	TRANSCRIBE_RETRY_BASE_DELAY_MS,
	TRANSCRIBE_RETRY_MAX_ATTEMPTS,
	TRANSCRIBE_RETRY_MAX_DELAY_MS,
	TRANSCRIBE_RETRY_MAX_TOTAL_WAIT_MS,
} from '../constants';
import {
	throwIfCancelled,
	type CancellationToken,
} from '../utils/cancellation';
import { delay } from '../utils/TimeUtils';
import { HttpError, NO_HTTP_STATUS } from './httpClient';

/**
 * A gateway gave up waiting for the server behind it: 504, and Cloudflare's
 * 524. The classifier still calls both temporary, because {@link readStatus}
 * may send its request again after them.
 */
const GATEWAY_TIMEOUTS: ReadonlySet<number> = new Set([504, 524]);

/**
 * Whether a gateway gave up on a request that may still run behind it, and be
 * billed.
 * @param error - What the request threw
 */
export function isGatewayTimeout(error: unknown): error is HttpError {
	return error instanceof HttpError && GATEWAY_TIMEOUTS.has(error.status);
}

/** Follows a request through its pauses, so a waiting run does not look stuck. */
export interface RetryObserver {
	/**
	 * The request was refused and is about to wait.
	 * @param waitMs - How long the pause is
	 */
	onWait(waitMs: number): void;
	/** The pause is over and the request is being sent again. */
	onResume?(): void;
}

/**
 * How long the calls of one job may wait between them all.
 *
 * A job of several calls, such as a template asked for in groups or a long
 * translation, meets the same outage in each of them. The limit per call would
 * let every one wait it out in turn, so the calls share this instead, and once
 * one of them has given up the rest are sent once.
 */
export class RetryBudget {
	private leftMs = TRANSCRIBE_RETRY_MAX_TOTAL_WAIT_MS;

	/**
	 * Takes a pause out of the budget.
	 * @param waitMs - The pause
	 * @returns False when it does not fit
	 */
	claim(waitMs: number): boolean {
		if (waitMs > this.leftMs) {
			return false;
		}
		this.leftMs -= waitMs;
		return true;
	}

	/** Leaves no pause to the calls that follow. */
	close(): void {
		this.leftMs = 0;
	}
}

/** How one request is sent again. */
export interface RetryOptions {
	/** What is being sent, as the log names it. */
	readonly name: string;
	/** The run's cancellation, which also ends the pause. */
	readonly token: CancellationToken;
	readonly observer?: RetryObserver | undefined;
	/** The budget the request shares with others; its own when absent. */
	readonly budget?: RetryBudget | undefined;
}

/**
 * Sends a request, again after a pause while the refusal is a temporary one.
 * @param send - Sends the request once
 * @param options - What it is called, and what ends or follows its pauses
 * @returns What the request answered
 * @throws The last attempt's failure, or the cancel that ended a pause
 */
export async function sendWithRetries<T>(
	send: () => Promise<T>,
	options: RetryOptions,
): Promise<T> {
	const { name, token, observer, budget = new RetryBudget() } = options;
	for (let attempt = 1; ; attempt++) {
		try {
			return await send();
		} catch (error) {
			const waitMs = grantedWaitMs(error, attempt, budget);
			if (waitMs === null) {
				throw error;
			}

			// The refusal is only ever shown as a passing progress line,
			// and the error a run ends with is the last attempt's. Written
			// here so the cause that started the retries is on record even
			// when a later attempt fails differently - which is how a 503
			// once hid behind an unrelated decode error.
			console.warn(
				`${PLUGIN_LOG_PREFIX} ${name} was refused on attempt ` +
					`${String(attempt)}; sending it again in ${inSeconds(waitMs)}.`,
				error,
			);

			observer?.onWait(waitMs);
			await delay(waitMs, token.signal);
			// A token with no signal is only noticed here.
			throwIfCancelled(token);
			observer?.onResume?.();
		}
	}
}

/** How long a status is read for. */
export interface StatusReadOptions {
	/** When the budget of the job runs out, as a timestamp. */
	readonly deadline: number;
	/** The pause after a failure that names none. */
	readonly intervalMs: number;
	/** The run's cancel, which also ends the pause. */
	readonly signal: AbortSignal | undefined;
}

/**
 * Reads the status of an upload or a job, again while the failure is one that
 * passes.
 *
 * For a GET alone: it is billed nothing, so a timeout, of the client or of a
 * gateway, is safe to repeat too. It is repeated here and not by
 * {@link sendWithRetries}, which would upload the recording again, and on an
 * engine that works as a job queue and bill a second one. Once the pause no
 * longer fits the deadline, the failure leaves as one that is not retryable.
 * @param read - Sends the GET once
 * @param options - The deadline and what paces the reads
 * @returns What the read answered
 */
export async function readStatus<T>(
	read: () => Promise<T>,
	{ deadline, intervalMs, signal }: StatusReadOptions,
): Promise<T> {
	for (;;) {
		try {
			return await read();
		} catch (error) {
			if (
				!(error instanceof HttpError) ||
				!(error.retryable || error.status === NO_HTTP_STATUS)
			) {
				throw error;
			}

			const waitMs = error.retryAfterMs ?? intervalMs;
			if (Date.now() + waitMs > deadline) {
				throw new HttpError(error.status, error.message);
			}

			await delay(waitMs, signal);
		}
	}
}

/**
 * The pause before a failed request is sent again, taken out of its budget.
 * @param error - What the attempt failed with
 * @param attempt - Which attempt just failed, counting from one
 * @param budget - What the request may still wait
 * @returns The pause in milliseconds, or null when the failure stands
 */
function grantedWaitMs(
	error: unknown,
	attempt: number,
	budget: RetryBudget,
): number | null {
	if (
		!(error instanceof HttpError) ||
		!error.retryable ||
		isGatewayTimeout(error)
	) {
		return null;
	}

	const waitMs = retryWaitMs(error, attempt);
	if (waitMs !== null && budget.claim(waitMs)) {
		return waitMs;
	}

	budget.close();
	return null;
}

/**
 * How long to wait before sending a refused request again, or null when it
 * should not be sent again at all.
 *
 * What the provider asks for beats any guess. A provider asking for longer
 * than the run is willing to sit out is telling the user to come back later
 * rather than to wait, so the failure stands instead of freezing the run on a
 * dialog that says nothing is happening.
 * @param error - The temporary refusal
 * @param attempt - Which attempt just failed, counting from one
 * @returns The pause in milliseconds, or null to stop trying
 */
function retryWaitMs(error: HttpError, attempt: number): number | null {
	if (attempt >= TRANSCRIBE_RETRY_MAX_ATTEMPTS) {
		return null;
	}
	const advised = error.retryAfterMs;
	if (advised !== undefined) {
		return advised <= TRANSCRIBE_RETRY_MAX_DELAY_MS ? advised : null;
	}
	return Math.min(
		TRANSCRIBE_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1),
		TRANSCRIBE_RETRY_MAX_DELAY_MS,
	);
}

/**
 * The progress line of a pause.
 *
 * It says what is happening and not why: the same pause covers a rate limit
 * and a provider fault, this line cannot tell them apart, and naming one of
 * them told a user waiting out a 502 that they had been sending too many
 * requests. Which refusal it was reaches them in the error the run reports if
 * the attempts run out.
 * @param what - What is waiting to be sent again
 * @param waitMs - How long the pause is
 */
export function retryWaitLabel(what: string, waitMs: number): string {
	return `Retrying ${what} in ${inSeconds(waitMs)}...`;
}

/**
 * Shows the pauses of an LLM step on a progress line, and puts the line back
 * once the request is sent again.
 * @param report - Writes the progress line
 * @param running - What the line says while the step runs
 */
export function llmRetryProgress(
	report: (label: string) => void,
	running: string,
): RetryObserver {
	return {
		onWait: (waitMs) => {
			report(retryWaitLabel('the LLM request', waitMs));
		},
		onResume: () => {
			report(running);
		},
	};
}

/** A pause in whole seconds, never shown shorter than it is. */
function inSeconds(waitMs: number): string {
	return `${String(Math.ceil(waitMs / MS_PER_SECOND))}s`;
}
