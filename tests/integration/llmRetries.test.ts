/**
 * Tests that an LLM step waits out a passing refusal the way an audio part
 * does. It used to make one attempt, so a rate limit of a second lost the
 * clean-up of a transcript already paid for. Covers what is recorded as spent,
 * what ends the wait, what the progress line says, and that a job of many
 * calls does not wait out one outage in each of them.
 */

import type { TFile } from 'obsidian';
import { LLM_PROVIDER_IDS, TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { EngineLabel } from 'src/providers/providers';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { setSelectedProfileId } from 'src/settings/profiles';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { generateContext } from 'src/transcription/advanced/contextPipeline';
import { HttpError } from 'src/transcription/httpClient';
import type { LlmProvider } from 'src/transcription/llm/LlmProvider';
import { LlmAnswerTruncatedError } from 'src/transcription/llm/llmResponse';
import { runLlmStep } from 'src/transcription/llm/llmStep';
import { TranscriptTranslator } from 'src/transcription/llm/TranscriptTranslator';
import { TranscriptionService } from 'src/transcription/TranscriptionService';
import type { Transcript } from 'src/transcription/TranscriptTypes';
import { CancellationSource } from 'src/utils/cancellation';
import { outcomeOf, settleAcross } from '../helpers/async';
import { createMockApp } from '../helpers/createApp';
import { partial, silenceConsole } from '../helpers/doubles';
import { billed, completed } from '../helpers/llmDoubles';
import { fakeProvider, NO_DIARIZATION } from '../helpers/providerFixtures';
import { noticeMessages } from '../mocks/obsidian';

/** Longer than every pause a run can add up to. */
const PAST_EVERY_PAUSE_MS = 30 * 60_000;

const recording = partial<TFile>({
	name: 'rec.webm',
	extension: 'webm',
	path: 'rec.webm',
	basename: 'rec',
	stat: { ctime: 0, mtime: 0, size: 4 },
});

/** What an endpoint short of capacity answers with. */
function overloaded(retryAfterMs?: number): HttpError {
	return new HttpError(529, 'Overloaded', true, retryAfterMs);
}

/** A gateway that stopped waiting for the service behind it. */
function gatewayTimeout(status: number): HttpError {
	return new HttpError(status, 'Gateway timeout', true);
}

/** An LLM whose calls are answered by the given mock. */
function llmOf(complete: jest.Mock): LlmProvider {
	return {
		id: LLM_PROVIDER_IDS.GEMINI,
		label: EngineLabel.Gemini,
		complete,
	};
}

/** A transcript of the given lines, one a minute. */
function transcriptOf(...lines: string[]): Transcript {
	return {
		segments: lines.map((text, index) => ({
			start: index * 60,
			end: index * 60 + 59,
			text,
		})),
		speakers: [],
		language: 'en',
	};
}

/** One accounted step over the given calls, with what it recorded. */
function step(
	complete: jest.Mock,
	signal?: AbortSignal,
): { run: Promise<string>; recordLlmCall: jest.Mock } {
	const recordLlmCall = jest.fn();
	return {
		run: runLlmStep({
			step: 'postProcess',
			llm: llmOf(complete),
			prompt: { system: 's', user: 'u' },
			maxTokens: 100,
			settings: mergeSettings({}),
			durationSeconds: 60,
			costSink: { recordLlmCall },
			signal,
		}),
		recordLlmCall,
	};
}

/**
 * Transcribes a recording with post-processing on. Its one line is "hi" unless
 * a transcript is given.
 */
function transcribe(
	complete: jest.Mock,
	settings: Partial<AudioRecorderSettings> = {},
	source = new CancellationSource(),
	transcript?: Transcript,
): { run: ReturnType<TranscriptionService['run']>; progress: string[] } {
	const progress: string[] = [];
	const merged = mergeSettings({
		transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
		whisperApiKey: 'test-key',
		// Not whisper-1, whose shutdown a run announces in a notice.
		whisperApiModel: 'whisper-large-v3',
		llmPostProcessEnabled: true,
		llmProvider: LLM_PROVIDER_IDS.GEMINI,
		geminiApiKey: 'gm-test',
		transcriptIncludeTimestamps: false,
		...settings,
	});

	if (merged.llmPostProcessTask === 'template') {
		setSelectedProfileId(merged, 'llmTemplate', 'tpl');
	}

	const service = new TranscriptionService(
		createMockApp({
			vault: { readBinary: jest.fn(async () => new ArrayBuffer(4)) },
			workspace: { getLeavesOfType: jest.fn(() => []) },
		}).app,
		() => merged,
		{
			createProvider: () =>
				fakeProvider({
					capabilities: NO_DIARIZATION,
					...(transcript ? { transcribe: transcript } : {}),
				}),
			createLlm: () => llmOf(complete),
		},
	);

	return {
		run: service.run(recording, {
			notePathForLinks: '',
			token: source.token,
			onProgress: (_fraction, label) => {
				progress.push(label);
			},
		}),
		progress,
	};
}

beforeEach(() => {
	jest.useFakeTimers();
	silenceConsole('warn');
});

afterEach(() => {
	jest.useRealTimers();
});

describe('an LLM step refused for now', () => {
	it('is sent again and recorded once, at what the answer cost', async () => {
		const complete = jest
			.fn()
			.mockRejectedValueOnce(overloaded())
			.mockRejectedValueOnce(overloaded())
			.mockResolvedValue(billed('clean', { outputTokens: 5 }));
		const { run, recordLlmCall } = step(complete);

		await expect(settleAcross(run, PAST_EVERY_PAUSE_MS)).resolves.toBe(
			'clean',
		);

		expect(complete).toHaveBeenCalledTimes(3);
		expect(recordLlmCall).toHaveBeenCalledTimes(1);
	});

	it('fails with nothing recorded once the attempts are spent', async () => {
		const complete = jest.fn().mockRejectedValue(overloaded());
		const { run, recordLlmCall } = step(complete);

		await expect(settleAcross(run, PAST_EVERY_PAUSE_MS)).rejects.toThrow(
			'Overloaded',
		);

		expect(complete).toHaveBeenCalledTimes(3);
		expect(recordLlmCall).not.toHaveBeenCalled();
	});

	it('records a cut answer after a refusal once and does not ask again', async () => {
		const complete = jest
			.fn()
			.mockRejectedValueOnce(overloaded())
			.mockRejectedValue(
				new LlmAnswerTruncatedError(
					{ label: 'Gemini', maxTokens: 100 },
					{ outputTokens: 100 },
					undefined,
				),
			);
		const { run, recordLlmCall } = step(complete);

		await expect(settleAcross(run, PAST_EVERY_PAUSE_MS)).rejects.toThrow(
			'output token limit',
		);

		expect(complete).toHaveBeenCalledTimes(2);
		expect(recordLlmCall).toHaveBeenCalledTimes(1);
	});

	// The request may still be running on the server, and billed.
	it('is not sent again after the client gave up waiting', async () => {
		const complete = jest
			.fn()
			.mockRejectedValue(new HttpError(0, 'timed out after 300000 ms'));

		await expect(
			settleAcross(step(complete).run, PAST_EVERY_PAUSE_MS),
		).rejects.toThrow('timed out');

		expect(complete).toHaveBeenCalledTimes(1);
	});

	it('stops waiting when the run is cancelled', async () => {
		const controller = new AbortController();
		const complete = jest.fn().mockRejectedValue(overloaded(30_000));
		const run = outcomeOf(step(complete, controller.signal).run);

		await jest.advanceTimersByTimeAsync(10);
		controller.abort();

		await expect(run).resolves.toEqual({
			error: expect.objectContaining({ name: 'AbortError' }),
		});
		expect(complete).toHaveBeenCalledTimes(1);
	});
});

describe('a transcription whose clean-up is refused for now', () => {
	it('keeps the clean-up and says it is waiting', async () => {
		const complete = jest
			.fn()
			.mockRejectedValueOnce(overloaded(7000))
			.mockResolvedValue(completed('Hi.'));
		const { run, progress } = transcribe(complete);

		const result = await settleAcross(run, PAST_EVERY_PAUSE_MS);

		expect(result.markdown).toBe('Hi.');
		expect(noticeMessages()).toEqual([]);
		expect(progress.slice(-4)).toEqual([
			'Post-processing with LLM...',
			'Retrying the LLM request in 7s...',
			'Post-processing with LLM...',
			'Done',
		]);
	});

	it('ends as cancelled when Cancel is pressed during the wait', async () => {
		const source = new CancellationSource();
		const complete = jest.fn().mockRejectedValue(overloaded(30_000));
		const run = outcomeOf(transcribe(complete, {}, source).run);

		await jest.advanceTimersByTimeAsync(10);
		source.cancel();

		await expect(run).resolves.toEqual({
			error: expect.objectContaining({
				name: 'TranscriptionCancelledError',
			}),
		});
		expect(noticeMessages()).toEqual([]);
	});
});

// One outage meets every call of a job. Three attempts at each would be three
// times the requests and the waits of all of them in a row.
describe('a job of several calls that meets one outage', () => {
	it('retries the first part of a note template and sends the rest once', async () => {
		const complete = jest.fn().mockRejectedValue(overloaded());
		const part = (name: string): string =>
			`{{#part "${name}" separate=true}}${name}{{/part}}`;

		const { run } = transcribe(complete, {
			llmPostProcessTask: 'template',
			profiles: [
				{
					id: 'tpl',
					kind: 'llmTemplate',
					name: 'Meeting',
					body: [part('a'), part('b'), part('c')].join('\n'),
				},
			],
		});

		await settleAcross(run, PAST_EVERY_PAUSE_MS);

		expect(complete).toHaveBeenCalledTimes(3 + 2);
	});

	it('retries the first context agent and stops after the second', async () => {
		const complete = jest.fn().mockRejectedValue(overloaded());

		const context = await settleAcross(
			generateContext(
				transcriptOf('We ship Kubernetes.'),
				llmOf(complete),
				{
					settings: mergeSettings({}),
				},
			),
			PAST_EVERY_PAUSE_MS,
		);

		expect(context).toBeNull();
		expect(complete).toHaveBeenCalledTimes(3 + 1);
	});

	/** Translates each line in a call of its own. */
	const translate = (
		complete: jest.Mock,
		lines: readonly string[],
	): ReturnType<TranscriptTranslator['translate']> =>
		new TranscriptTranslator({
			transcript: transcriptOf(...lines),
			settings: mergeSettings({}),
			llm: llmOf(complete),
			// A budget of one token sends each line in a call of its own.
			maxTokens: 1,
		}).translate();

	it('waits no longer over the chunks of a translation than over one call', async () => {
		// Each chunk is refused once with the longest wait, then answered.
		let calls = 0;
		const complete = jest.fn(({ user }: { user: string }) => {
			calls++;
			return calls % 2 === 1
				? Promise.reject(overloaded(60_000))
				: Promise.resolve(completed(`${user} in Spanish`));
		});

		const { transcript } = await settleAcross(
			translate(complete, ['one', 'two', 'three', 'four', 'five']),
			PAST_EVERY_PAUSE_MS,
		);

		// Two chunks waited out their minute and the third had none left. It
		// keeps its text, the calls after it are sent once each, and what was
		// translated and billed stays.
		expect(transcript.segments.map(({ text }) => text)).toEqual([
			'one in Spanish',
			'two in Spanish',
			'three',
			'four in Spanish',
			'five',
		]);
		expect(complete).toHaveBeenCalledTimes(2 + 2 + 1 + 1 + 1);
	});

	it('fails a translation no call of which was let through', async () => {
		const complete = jest.fn().mockRejectedValue(overloaded());

		await expect(
			settleAcross(
				translate(complete, ['one', 'two', 'three']),
				PAST_EVERY_PAUSE_MS,
			),
		).rejects.toThrow('Overloaded');

		expect(complete).toHaveBeenCalledTimes(3 + 1 + 1);
	});

	it.each([504, 524])(
		'sends nothing more once a gateway answers the first call with %d',
		async (status) => {
			const complete = jest
				.fn()
				.mockRejectedValue(gatewayTimeout(status));

			await expect(
				settleAcross(
					translate(complete, ['one', 'two', 'three']),
					PAST_EVERY_PAUSE_MS,
				),
			).rejects.toThrow('Gateway timeout');

			expect(complete).toHaveBeenCalledTimes(1);
		},
	);

	it('keeps the lines around a call a gateway gave up on', async () => {
		const complete = jest.fn(({ user }: { user: string }) =>
			user.includes('two')
				? Promise.reject(gatewayTimeout(524))
				: Promise.resolve(completed(`${user} in Spanish`)),
		);

		const { transcript } = await settleAcross(
			translate(complete, ['one', 'two', 'three']),
			PAST_EVERY_PAUSE_MS,
		);

		expect(transcript.segments.map(({ text }) => text)).toEqual([
			'one in Spanish',
			'two',
			'three in Spanish',
		]);
		expect(complete).toHaveBeenCalledTimes(3);
	});

	// Every call after the outage began is refused, so the gap is usually the
	// rest of the recording. It was saved as a finished translation.
	it.each([
		{ how: 'a busy provider', refusal: overloaded() },
		{ how: 'a gateway timeout', refusal: gatewayTimeout(524) },
	])(
		'keeps what was translated before $how and says that the rest was not',
		async ({ refusal }) => {
			// Each line is more than half of what one call may hold.
			const lines = ['one', 'two', 'three'].map((line) =>
				`${line} `.repeat(4000).trim(),
			);
			const complete = jest
				.fn()
				.mockResolvedValueOnce(completed('0||uno'))
				.mockRejectedValue(refusal);

			const { translation } = await settleAcross(
				transcribe(
					complete,
					{
						llmPostProcessTask: 'translate',
						llmTranslateTargetLanguage: 'Spanish',
					},
					new CancellationSource(),
					transcriptOf(...lines),
				).run,
				PAST_EVERY_PAUSE_MS,
			);

			expect(
				translation?.transcript.segments.map(({ text }) => text),
			).toEqual(['uno', ...lines.slice(1)]);
			expect(noticeMessages()).toEqual([
				'Part of the transcript was not translated and keeps its ' +
					`original text. ${refusal.message}`,
			]);
		},
	);

	it('ends a translation at once on a refusal that does not pass', async () => {
		const complete = jest
			.fn()
			.mockRejectedValue(new HttpError(401, 'Bad key'));

		await expect(
			settleAcross(
				translate(complete, ['one', 'two']),
				PAST_EVERY_PAUSE_MS,
			),
		).rejects.toThrow('Bad key');

		expect(complete).toHaveBeenCalledTimes(1);
	});
});
