/**
 * Tests for one part of a transcription run: what is sent again and after how
 * long, how a cut or misplaced answer is recovered, what is recorded when it
 * is not, and that every billed answer is counted exactly once.
 */

import { TRANSCRIBE_RETRY_MAX_ATTEMPTS } from 'src/constants';
import { HttpError } from 'src/transcription/httpClient';
import {
	describePart,
	type PartRun,
	runPart,
} from 'src/transcription/partRunner';
import { TranscriptTruncatedError } from 'src/transcription/transcriptionErrors';
import { outcomeOf, settleAcross } from '../helpers/async';
import { silenceConsole } from '../helpers/doubles';
import {
	fakeProvider,
	type FakeProvider,
	type FakeProviderOptions,
	transcribeOptions,
} from '../helpers/providerFixtures';

type Prepared = PartRun['prepared'];
type Answer = Awaited<ReturnType<FakeProvider['transcribe']>>;

/** Longer than every pause the attempts at one part can add up to. */
const PAST_EVERY_PAUSE_MS = 10 * 60_000;

/** A refusal that passes, with the wait the provider asked for. */
function refused(retryAfterMs?: number): HttpError {
	return new HttpError(429, 'Rate limit reached.', true, retryAfterMs);
}

/** An answer with one line, billed for some seconds of audio. */
function answer(
	text: string,
	line: { start: number; end: number } = { start: 0, end: 595 },
	audioSeconds = 600,
): Answer {
	return { segments: [{ ...line, text }], usage: { audioSeconds } };
}

/** A ten-minute part starting where it is told to. */
function preparedPart(overrides: Partial<Prepared> = {}): Prepared {
	return {
		contentType: 'audio/wav',
		filename: 'part.wav',
		offsetSeconds: 600,
		endSeconds: 1200,
		createData: () => new ArrayBuffer(4),
		...overrides,
	};
}

/**
 * A part and an engine that answers its requests in the given order: an Error
 * is thrown, and anything else is the answer.
 */
function createSut(
	replies: readonly (Answer | Error)[],
	options: {
		part?: Partial<PartRun>;
		capabilities?: FakeProviderOptions['capabilities'];
	} = {},
): {
	part: PartRun;
	provider: FakeProvider;
	source: AbortController;
	onRetryWait: jest.Mock;
} {
	const queue = [...replies];
	const provider = fakeProvider({
		capabilities: options.capabilities ?? {},
		transcribe: async () => {
			const reply = queue.shift();
			if (reply === undefined) {
				throw new Error('one request more than the test expects');
			}
			if (reply instanceof Error) {
				throw reply;
			}
			return reply;
		},
	});

	const source = new AbortController();
	const onRetryWait = jest.fn();

	const part: PartRun = {
		provider,
		prepared: preparedPart(),
		providerOptions: transcribeOptions(),
		token: {
			isCancelled: () => source.signal.aborted,
			signal: source.signal,
		},
		label: 'the 10:00-20:00 segment',
		recordingEndSeconds: 3600,
		results: [],
		failedParts: [],
		discardedUsage: [],
		onRetryWait,
		...options.part,
	};

	return { part, provider, source, onRetryWait };
}

/** The text of every part recorded as transcribed. */
function heard(part: PartRun): string[] {
	return part.results.map(
		(result) => result.transcript.segments[0]?.text ?? '',
	);
}

beforeEach(() => {
	silenceConsole('warn');
	jest.spyOn(console, 'debug').mockImplementation(() => undefined);
});

describe('a part answered at once', () => {
	it('records the answer with its place in the recording and its usage', async () => {
		const { part } = createSut([answer('hello')], {
			part: { prepared: preparedPart({ leadInSeconds: 30 }) },
		});

		await runPart(part);

		expect(part.results).toEqual([
			{
				offsetSeconds: 600,
				leadInSeconds: 30,
				endSeconds: 1200,
				transcript: expect.objectContaining({
					segments: [{ start: 0, end: 595, text: 'hello' }],
				}),
				usage: { audioSeconds: 600 },
			},
		]);

		expect(part.failedParts).toEqual([]);
		expect(part.discardedUsage).toEqual([]);
	});

	it('refuses to send audio that was already used up', async () => {
		const used = new ArrayBuffer(4);
		Object.defineProperty(used, 'detached', { value: true });
		const { part, provider } = createSut([], {
			part: { prepared: preparedPart({ createData: () => used }) },
		});

		await runPart(part);

		expect(provider.transcribe).not.toHaveBeenCalled();
		expect(part.failedParts[0]?.message).toContain('was used up');
	});
});

describe('a part refused for now', () => {
	beforeEach(() => {
		jest.useFakeTimers();
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it('waits as long as the provider asked, then sends the part again', async () => {
		const { part, provider, onRetryWait } = createSut([
			refused(7000),
			answer('hello'),
		]);

		const run = runPart(part);
		await jest.advanceTimersByTimeAsync(6999);
		expect(provider.transcribe).toHaveBeenCalledTimes(1);
		await jest.advanceTimersByTimeAsync(1);
		await run;

		expect(onRetryWait).toHaveBeenCalledWith(7000, part.label);
		expect(heard(part)).toEqual(['hello']);
	});

	it('doubles its own pause when the provider named none', async () => {
		const { part, onRetryWait } = createSut([
			refused(),
			refused(),
			answer('hello'),
		]);

		await settleAcross(runPart(part), PAST_EVERY_PAUSE_MS);

		expect(onRetryWait.mock.calls.map(([waitMs]) => waitMs)).toEqual([
			2000, 4000,
		]);
	});

	it('records the part as missing once the attempts are spent', async () => {
		const { part, provider } = createSut(
			Array.from({ length: TRANSCRIBE_RETRY_MAX_ATTEMPTS }, () =>
				refused(),
			),
		);

		await settleAcross(runPart(part), PAST_EVERY_PAUSE_MS);

		expect(provider.transcribe).toHaveBeenCalledTimes(
			TRANSCRIBE_RETRY_MAX_ATTEMPTS,
		);
		expect(part.failedParts).toEqual([
			{
				label: part.label,
				message: 'Rate limit reached.',
				startSeconds: 600,
				endSeconds: 1200,
			},
		]);
	});

	it.each([
		{
			name: 'a refusal that fails the same way every time',
			error: new HttpError(401, 'bad key'),
		},
		{
			name: 'a timeout, whose request may still be running',
			error: new HttpError(0, 'timed out'),
		},
		{
			name: 'a wait longer than a run sits out',
			error: refused(60_001),
		},
	])('sends the part once after $name', async ({ error }) => {
		const { part, provider } = createSut([error]);

		await settleAcross(runPart(part), PAST_EVERY_PAUSE_MS);

		expect(provider.transcribe).toHaveBeenCalledTimes(1);
		expect(part.failedParts).toHaveLength(1);
	});

	it('ends the wait at once when the run is cancelled', async () => {
		const { part, provider, source } = createSut([refused(30_000)]);

		const run = outcomeOf(runPart(part));
		await jest.advanceTimersByTimeAsync(10);
		source.abort();

		await expect(run).resolves.toEqual({
			error: expect.objectContaining({
				name: 'TranscriptionCancelledError',
			}),
		});
		expect(provider.transcribe).toHaveBeenCalledTimes(1);
		expect(part.failedParts).toEqual([]);
	});
});

describe('a cancelled run', () => {
	it('sends nothing when the cancel came first', async () => {
		const { part, provider, source } = createSut([]);
		source.abort();

		await expect(runPart(part)).rejects.toThrow('Transcription cancelled');

		expect(provider.transcribe).not.toHaveBeenCalled();
	});

	it('reads the failure of the request it aborted as the cancel', async () => {
		const { part, provider, source } = createSut([]);
		provider.transcribe.mockImplementation(async () => {
			source.abort();
			throw new HttpError(0, 'was cancelled');
		});

		await expect(runPart(part)).rejects.toThrow('Transcription cancelled');

		expect(part.failedParts).toEqual([]);
	});
});

describe('a part whose answer was cut at the output limit', () => {
	const cut = (audioSeconds = 600): TranscriptTruncatedError =>
		new TranscriptTruncatedError('hit the limit', { audioSeconds });
	const halves = (): Prepared[] => [
		preparedPart({ endSeconds: 900, subdivide: () => [] }),
		preparedPart({ offsetSeconds: 900, subdivide: () => [] }),
	];

	it('transcribes it in pieces and counts the cut answer as billed', async () => {
		const { part } = createSut([cut(), answer('one'), answer('two')], {
			part: { prepared: preparedPart({ subdivide: halves }) },
		});

		await runPart(part);

		expect(heard(part)).toEqual(['one', 'two']);
		expect(part.discardedUsage).toEqual([{ audioSeconds: 600 }]);
		expect(part.failedParts).toEqual([]);
	});

	it('keeps the piece that came back and names the one that did not', async () => {
		const { part } = createSut([cut(), answer('one'), cut(300)], {
			part: { prepared: preparedPart({ subdivide: halves }) },
		});

		await runPart(part);

		expect(heard(part)).toEqual(['one']);
		expect(part.failedParts).toEqual([
			{
				label: 'the 15:00-20:00 segment',
				message: 'hit the limit',
				startSeconds: 900,
				endSeconds: 1200,
			},
		]);

		expect(part.discardedUsage).toEqual([
			{ audioSeconds: 600 },
			{ audioSeconds: 300 },
		]);
	});

	it('fails the run when the only part cannot be split', async () => {
		const { part } = createSut([cut()], { part: { label: '' } });

		await expect(runPart(part)).rejects.toThrow('hit the limit');

		expect(part.discardedUsage).toEqual([{ audioSeconds: 600 }]);
	});
});

describe('a part whose timecodes are an estimate', () => {
	const estimates = { capabilities: { estimatesTimecodes: true } };
	/** An answer that stopped halfway through the part. */
	const short = (text: string): Answer =>
		answer(text, { start: 0, end: 300 }, 100);

	it('sends the part again and counts both answers once', async () => {
		const { part } = createSut([short('half'), answer('whole')], estimates);

		await runPart(part);

		expect(heard(part)).toEqual(['whole']);
		expect(part.discardedUsage).toEqual([{ audioSeconds: 100 }]);
		expect(part.results[0]?.usage).toEqual({ audioSeconds: 600 });
		expect(part.failedParts).toEqual([]);
	});

	it('keeps the second answer and records the part when neither fits', async () => {
		const { part } = createSut([short('one'), short('two')], estimates);

		await runPart(part);

		expect(heard(part)).toEqual(['two']);
		expect(part.failedParts).toEqual([
			expect.objectContaining({
				label: part.label,
				startSeconds: 600,
				endSeconds: 1200,
			}),
		]);
	});

	it('keeps the first answer, counted once, when sending again fails', async () => {
		const { part } = createSut(
			[
				short('half'),
				new TranscriptTruncatedError('cut', { audioSeconds: 50 }),
			],
			estimates,
		);

		await runPart(part);

		expect(heard(part)).toEqual(['half']);
		expect(part.results[0]?.usage).toBeUndefined();
		expect(part.discardedUsage).toEqual([
			{ audioSeconds: 100 },
			{ audioSeconds: 50 },
		]);
		expect(part.failedParts[0]?.message).toContain('cut');
	});

	it('takes a short answer for the part that ends the recording', async () => {
		const { part, provider } = createSut([short('goodbye')], {
			...estimates,
			part: { recordingEndSeconds: 1200 },
		});

		await runPart(part);

		expect(provider.transcribe).toHaveBeenCalledTimes(1);
		expect(part.failedParts).toEqual([]);
	});

	it('ends a line the cut ran through where the part ends', async () => {
		const { part } = createSut(
			[answer('late', { start: 590, end: 640 })],
			estimates,
		);

		await runPart(part);

		expect(part.results[0]?.transcript.segments[0]?.end).toBe(600);
	});
});

describe('describePart', () => {
	it('names a measured part by its place in the recording', () => {
		expect(describePart(preparedPart(), 1, 6)).toBe(
			'the 10:00-20:00 segment',
		);
	});

	it('counts a part that was never measured', () => {
		const unmeasured = preparedPart();
		delete unmeasured.endSeconds;

		expect(describePart(unmeasured, 1, 6)).toBe('part 2 of 6');
	});
});
