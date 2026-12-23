/**
 * Tests for the one rule a refused request is sent again by: which failures
 * qualify, how long each pause is, what ends one, and how several calls share
 * one budget.
 */

import { HttpError } from 'src/transcription/httpClient';
import {
	llmRetryProgress,
	RetryBudget,
	type RetryOptions,
	sendWithRetries,
} from 'src/transcription/retryPolicy';
import type { CancellationToken } from 'src/utils/cancellation';
import { outcomeOf, settleAcross } from '../helpers/async';
import { silenceConsole } from '../helpers/doubles';

/** Longer than every pause one request can add up to. */
const PAST_EVERY_PAUSE_MS = 10 * 60_000;

/** A refusal that passes, with the wait the provider asked for. */
function refused(retryAfterMs?: number): HttpError {
	return new HttpError(529, 'Overloaded', true, retryAfterMs);
}

/** A request that is refused the given number of times and then answers. */
function refusedTimes(times: number, retryAfterMs?: number): jest.Mock {
	const send = jest.fn().mockResolvedValue('answer');
	for (let i = 0; i < times; i++) {
		send.mockRejectedValueOnce(refused(retryAfterMs));
	}
	return send;
}

/** The options of a request nothing cancels. */
function optionsOf(overrides: Partial<RetryOptions> = {}): RetryOptions {
	return {
		name: 'The request',
		token: { isCancelled: () => false },
		...overrides,
	};
}

beforeEach(() => {
	jest.useFakeTimers();
	silenceConsole('warn');
});

afterEach(() => {
	jest.useRealTimers();
});

describe('sending a refused request again', () => {
	it('answers with what a later attempt brought', async () => {
		const send = refusedTimes(2);

		await expect(
			settleAcross(
				sendWithRetries(send, optionsOf()),
				PAST_EVERY_PAUSE_MS,
			),
		).resolves.toBe('answer');
		expect(send).toHaveBeenCalledTimes(3);
	});

	it('fails with the last refusal once three attempts are spent', async () => {
		const send = refusedTimes(3);

		await expect(
			settleAcross(
				sendWithRetries(send, optionsOf()),
				PAST_EVERY_PAUSE_MS,
			),
		).rejects.toThrow('Overloaded');
		expect(send).toHaveBeenCalledTimes(3);
	});

	it('waits a full minute when the provider asks for one', async () => {
		const observer = { onWait: jest.fn() };

		await settleAcross(
			sendWithRetries(refusedTimes(1, 60_000), optionsOf({ observer })),
			PAST_EVERY_PAUSE_MS,
		);

		expect(observer.onWait).toHaveBeenCalledWith(60_000);
	});

	it.each([
		{ name: 'a timeout', error: new HttpError(0, 'timed out') },
		{
			name: 'a gateway timeout',
			error: new HttpError(504, 'gateway timeout', true),
		},
		{
			name: "Cloudflare's timeout of the origin",
			error: new HttpError(524, 'origin timeout', true),
		},
		{ name: 'a bad key', error: new HttpError(401, 'bad key') },
		{ name: 'an error of the plugin', error: new Error('defect') },
		{ name: 'a wait over a minute', error: refused(60_001) },
	])('lets $name stand after one attempt', async ({ error }) => {
		const send = jest.fn().mockRejectedValue(error);

		await expect(
			settleAcross(
				sendWithRetries(send, optionsOf()),
				PAST_EVERY_PAUSE_MS,
			),
		).rejects.toBe(error);
		expect(send).toHaveBeenCalledTimes(1);
	});
});

describe('a cancel during the pause', () => {
	it('ends the pause at once', async () => {
		const controller = new AbortController();
		const send = refusedTimes(1, 30_000);
		const reason = new Error('stopped by the user');

		const run = outcomeOf(
			sendWithRetries(
				send,
				optionsOf({
					token: {
						isCancelled: () => controller.signal.aborted,
						signal: controller.signal,
					},
				}),
			),
		);

		await jest.advanceTimersByTimeAsync(10);
		controller.abort(reason);

		await expect(run).resolves.toEqual({ error: reason });
		expect(send).toHaveBeenCalledTimes(1);
	});

	it('is noticed after the pause when the token has no signal', async () => {
		let cancelled = false;
		const token: CancellationToken = { isCancelled: () => cancelled };
		const send = refusedTimes(1);

		const run = outcomeOf(sendWithRetries(send, optionsOf({ token })));
		await jest.advanceTimersByTimeAsync(10);
		cancelled = true;
		await jest.advanceTimersByTimeAsync(PAST_EVERY_PAUSE_MS);

		await expect(run).resolves.toEqual({
			error: expect.objectContaining({ name: 'AbortError' }),
		});
		expect(send).toHaveBeenCalledTimes(1);
	});
});

describe('a budget several requests share', () => {
	it('sends the rest once after one of them gave up', async () => {
		const budget = new RetryBudget();
		const next = refusedTimes(1);

		await expect(
			settleAcross(
				sendWithRetries(refusedTimes(3), optionsOf({ budget })),
				PAST_EVERY_PAUSE_MS,
			),
		).rejects.toThrow('Overloaded');
		await expect(
			sendWithRetries(next, optionsOf({ budget })),
		).rejects.toThrow('Overloaded');

		expect(next).toHaveBeenCalledTimes(1);
	});

	it('grants two minutes of pauses between them all', () => {
		const budget = new RetryBudget();

		expect(budget.claim(60_000)).toBe(true);
		expect(budget.claim(60_001)).toBe(false);
		expect(budget.claim(60_000)).toBe(true);
		expect(budget.claim(1)).toBe(false);
	});

	it('keeps its pauses after a failure no wait can fix', async () => {
		const budget = new RetryBudget();

		await expect(
			sendWithRetries(
				jest.fn().mockRejectedValue(new HttpError(400, 'bad')),
				optionsOf({ budget }),
			),
		).rejects.toThrow('bad');

		expect(budget.claim(60_000)).toBe(true);
	});
});

describe('the progress line of an LLM step', () => {
	it('counts the pause up to whole seconds and puts the stage back after it', async () => {
		const lines: string[] = [];
		const observer = llmRetryProgress((label) => {
			lines.push(label);
		}, 'Translating with LLM...');

		await settleAcross(
			sendWithRetries(refusedTimes(1, 1200), optionsOf({ observer })),
			PAST_EVERY_PAUSE_MS,
		);

		expect(lines).toEqual([
			'Retrying the LLM request in 2s...',
			'Translating with LLM...',
		]);
	});
});
