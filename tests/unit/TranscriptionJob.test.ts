/**
 * Tests for the running of one transcription as a surface follows it, without
 * the surface: what it is told while the run is in flight, the cancel, and
 * the state it is left in however the run ends.
 * @jest-environment jsdom
 */

import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import {
	TranscriptionJob,
	type TranscriptionJobEvents,
	type TranscriptionJobRequest,
} from 'src/transcription/TranscriptionJob';
import type {
	RecordingTranscriptionRequest,
	TranscriptionRunOutcome,
} from 'src/transcription/RecordingTranscriber';
import { at } from '../helpers/assertions';
import { deferred, type Deferred } from '../helpers/async';
import { createFile } from '../helpers/createApp';
import { transcriberDouble } from '../helpers/doubles';

const CANCELLED: TranscriptionRunOutcome = { status: 'cancelled' };

/** A job whose run ends when the test says so, and what it reported. */
function createSut(showCosts = true): {
	job: TranscriptionJob;
	request: TranscriptionJobRequest;
	events: { [K in keyof TranscriptionJobEvents]: jest.Mock };
	end: Deferred<TranscriptionRunOutcome>;
	transcriber: ReturnType<typeof transcriberDouble>;
	/** What the transcriber was handed for the latest run. */
	handed: () => RecordingTranscriptionRequest;
} {
	const end = deferred<TranscriptionRunOutcome>();
	const transcriber = transcriberDouble();
	transcriber.transcribe.mockReturnValue(end.promise);

	const events = {
		onRunningChange: jest.fn(),
		onProgress: jest.fn(),
		onElapsed: jest.fn(),
		onCostSoFar: jest.fn(),
	};

	return {
		job: new TranscriptionJob(transcriber, events),
		request: {
			file: createFile('Audio/meeting.webm'),
			settings: {
				...DEFAULT_SETTINGS,
				transcriptionShowCostEstimates: showCosts,
			},
			notePath: 'Notes/meeting.md',
			durationSeconds: () => null,
		},
		events,
		end,
		transcriber,
		handed: () => at(transcriber.transcribe.mock.calls.slice(-1), 0)[0],
	};
}

describe('a transcription job', () => {
	it('answers how the run ended', async () => {
		const { job, request, end } = createSut();
		end.resolve(CANCELLED);

		await expect(job.run(request)).resolves.toBe(CANCELLED);
	});

	it('reports a running job from its first step to its end', async () => {
		const { job, request, events, end } = createSut();

		const run = job.run(request);

		expect(job.running).toBe(true);
		expect(events.onRunningChange.mock.calls).toEqual([[true]]);
		end.resolve(CANCELLED);
		await run;
		expect(job.running).toBe(false);
		expect(events.onRunningChange.mock.calls).toEqual([[true], [false]]);
	});

	it('is ready for another run after one that threw', async () => {
		const { job, request, events, transcriber } = createSut();
		transcriber.transcribe.mockRejectedValue(new Error('no such file'));

		await expect(job.run(request)).rejects.toThrow('no such file');

		expect(job.running).toBe(false);
		expect(events.onRunningChange).toHaveBeenLastCalledWith(false);
	});

	it('refuses a second run while one is in flight', async () => {
		const { job, request } = createSut();
		void job.run(request);

		await expect(job.run(request)).rejects.toThrow(
			'A transcription is already running.',
		);

		expect(job.running).toBe(true);
	});

	it('runs on a copy of the settings, so a later change stays out of it', () => {
		const { job, request, handed } = createSut();
		void job.run(request);

		request.settings.transcriptionLanguage = 'de';

		expect(handed().settings.transcriptionLanguage).toBe(
			DEFAULT_SETTINGS.transcriptionLanguage,
		);
	});

	it('starts at zero and passes on how far the engine is', () => {
		const { job, request, events, handed } = createSut();
		void job.run(request);
		expect(job.progress).toEqual({
			percent: 0,
			description: 'Transcribing...',
		});

		handed().onProgress?.(0.5, 'Uploading audio...');

		const halfway = { percent: 50, description: 'Uploading audio...' };
		expect(events.onProgress).toHaveBeenLastCalledWith(halfway);
		expect(job.progress).toEqual(halfway);
	});

	it.each([
		{ name: 'a priced part', showCosts: true, usd: 0.05, told: true },
		{ name: 'an unpriced part', showCosts: true, usd: null, told: false },
		{ name: 'a free part', showCosts: true, usd: 0, told: false },
		{ name: 'a part priced unseen', showCosts: false, usd: 1, told: false },
	])(
		'reports the cost so far of $name: $told',
		({ showCosts, usd, told }) => {
			const { job, request, events, handed } = createSut(showCosts);
			void job.run(request);

			handed().onCost?.({ engineId: 'deepgram', usd, usage: {} });

			expect(events.onCostSoFar.mock.calls).toEqual(
				told ? [[''], ['Cost so far: ~$0.05']] : [['']],
			);
		},
	);
});

describe('cancelling a transcription job', () => {
	it('stops the run through its token', () => {
		const { job, request, handed } = createSut();
		void job.run(request);

		job.cancel();

		expect(handed().token?.isCancelled()).toBe(true);
	});

	it('leaves the run after a cancelled one uncancelled', async () => {
		const { job, request, end, handed } = createSut();
		const first = job.run(request);
		job.cancel();
		end.resolve(CANCELLED);
		await first;

		void job.run(request);

		expect(handed().token?.isCancelled()).toBe(false);
	});
});

describe('the elapsed time of a transcription job', () => {
	beforeEach(() => {
		jest.useFakeTimers();
	});

	it('is counted every second while the run is in flight', () => {
		const { job, request, events } = createSut();
		void job.run(request);

		jest.advanceTimersByTime(2000);

		expect(events.onElapsed.mock.calls).toEqual([[0], [1], [2]]);
	});

	it('stops with the run', async () => {
		const { job, request, events, end } = createSut();
		const run = job.run(request);
		end.resolve(CANCELLED);
		await run;

		jest.advanceTimersByTime(5000);

		expect(events.onElapsed.mock.calls).toEqual([[0]]);
	});

	it('stops with the surface, which cancels the run', () => {
		const { job, request, events, handed } = createSut();
		void job.run(request);

		job.abandon();
		jest.advanceTimersByTime(5000);

		expect(handed().token?.isCancelled()).toBe(true);
		expect(events.onElapsed.mock.calls).toEqual([[0]]);
	});
});
