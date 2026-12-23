/**
 * Tests for draining the transcription queue. One recording at a time, one
 * failure never stranding the rest, and every run counted into the session
 * total by the same rule a single run follows: the queue runs each recording
 * through the same operation the dialog does, with only the pipeline under it
 * stood in for.
 */

import { TFile } from 'obsidian';
import { QueueRunner } from 'src/transcription/QueueRunner';
import {
	RecordingTranscriber,
	type RecordingTranscriberServices,
} from 'src/transcription/RecordingTranscriber';
import {
	TranscriptionQueue,
	TRANSCRIPTION_QUEUE_FILE,
} from 'src/transcription/TranscriptionQueue';
import type { TranscribeRunCost } from 'src/transcription/TranscriptionService';
import type { Transcript } from 'src/transcription/TranscriptTypes';
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { createMockApp, fakeVaultFiles } from '../helpers/createApp';
import { noticeMessages } from '../mocks/obsidian';
import { at } from '../helpers/assertions';
import { deferred, tick } from '../helpers/async';
import { partial, silenceConsole } from '../helpers/doubles';
import { useMobilePlatform } from '../helpers/platform';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';

jest.mock('src/transcription/runTranscription', () => ({
	transcribeFile: jest.fn(),
}));

import {
	transcribeFile,
	type TranscribeFileOptions,
	type TranscriptOutputSidecar,
} from 'src/transcription/runTranscription';

/**
 * How long the queue assumes one recording to be. The queue never measures a
 * file before sending it, so this is what a fallback estimate is sized by.
 */
const ASSUMED_SECONDS = 600;

/** Where a queue read back from disk lives in these cases. */
const QUEUE_PATH = `.obsidian/plugins/aar/${TRANSCRIPTION_QUEUE_FILE}`;

/**
 * Calls after which a drain that will not end is stopped, so the case that
 * guards against one fails on its assertion instead of never returning.
 */
const RUNAWAY_CALL_CAP = 5;

/** Settings under which chapters follow every finished run. */
const CHAPTERS_AFTER_RUN: Partial<AudioRecorderSettings> = {
	transcriptionAutoChaptersEnabled: true,
	transcriptionAutoChaptersOnTranscribe: true,
};

/**
 * The cancellation a run is handed, taken from the pipeline's own contract so
 * the test records exactly the type it is passed.
 */
type RunToken = TranscribeFileOptions['token'];

/** A priced run, as the service reports one. */
function cost(usd: number | null = 0.05): TranscribeRunCost {
	return { engineId: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM, usd, usage: {} };
}

/**
 * A run that stops the drain and then rejects the way an aborted request
 * does, which is what unloading the plugin looks like from inside one.
 * @param runner - The runner whose drain is stopped
 * @returns The rejection the stopped run answers with
 */
function stoppedRun(runner: QueueRunner): Promise<{ cost: TranscribeRunCost }> {
	runner.stop();
	return Promise.reject(new Error('signal is aborted'));
}

/** One finished run as the session counter was handed it. */
interface RecordedRun {
	engineId: string;
	usd: number | null;
	seconds: number | null;
}

interface Sut {
	runner: QueueRunner;
	queue: TranscriptionQueue;
	transcribed: string[];
	recorded: RecordedRun[];
	/** The cancellation each run was handed, in the order they ran. */
	tokens: RunToken[];
	/** Each recording chapters were asked for, with the transcript handed over. */
	chaptered: { path: string; transcript: Transcript }[];
	/** The settings each run was handed, in the order they ran. */
	settingsSeen: AudioRecorderSettings[];
}

/**
 * A runner over a queue of the given recordings.
 * @param options - What this case varies
 * @returns The runner, its queue, and what it did
 */
function createSut(
	options: {
		paths?: string[];
		missing?: string[];
		/**
		 * How the engine answers for one recording; `billed` reports a part
		 * it charged for before the answer comes.
		 */
		answer?: (
			path: string,
			billed: (cost: TranscribeRunCost) => void,
		) => Promise<{ cost: TranscribeRunCost }>;
		/** A queue built by the case, for one read back from disk. */
		queue?: TranscriptionQueue;
		/** Settings the queue runs under, beyond the defaults. */
		settings?: Partial<AudioRecorderSettings>;
		/**
		 * How chapter generation answers for one recording, handed the
		 * cancellation it runs under.
		 */
		chapters?: (path: string, signal?: AbortSignal) => Promise<void>;
	} = {},
): Sut {
	const paths = options.paths ?? ['a.webm', 'b.webm'];
	const missing = new Set(options.missing ?? []);
	const transcribed: string[] = [];
	const recorded: RecordedRun[] = [];
	const tokens: RunToken[] = [];
	const chaptered: Sut['chaptered'] = [];
	const settingsSeen: AudioRecorderSettings[] = [];
	const app = createMockApp({
		vault: {
			getFileByPath: (path: string) =>
				missing.has(path)
					? null
					: Object.assign(Object.create(TFile.prototype), {
							path,
							name: path,
						}),
		},
	}).app;
	const queue = options.queue ?? new TranscriptionQueue(null, app);
	if (!options.queue) {
		queue.add(paths);
	}
	jest.mocked(transcribeFile).mockImplementation(
		async (_app, getSettings, file, runOptions) => {
			transcribed.push(file.path);
			settingsSeen.push(getSettings());
			tokens.push(runOptions.token);
			const billed = (reported: TranscribeRunCost): void => {
				runOptions.onCost?.(reported);
			};
			const { cost: reported } = await (options.answer?.(
				file.path,
				billed,
			) ?? Promise.resolve({ cost: cost() }));
			return {
				// Named after its recording, so what chapters were handed can
				// be told apart from another run's transcript.
				transcript: {
					segments: [],
					speakers: [],
					sourcePath: file.path,
				},
				markdown: '',
				// The queue's runs stand the recording in for a note.
				notePath: file.path,
				cost: reported,
				missingParts: [],
				sentSeconds: null,
			};
		},
	);
	const runner = new QueueRunner({
		app,
		queue,
		getSettings: () => mergeSettings(options.settings ?? {}),
		transcriber: new RecordingTranscriber({
			app,
			// The pipeline that writes through it is stood in for.
			sidecar: partial<TranscriptOutputSidecar>({}),
			// A run's LLM steps report from inside the pipeline, which is
			// stood in for, so only the engine's run reaches this.
			costs: partial<RecordingTranscriberServices['costs']>({
				totalUsd: () => 0,
				recordRun: (
					reported: TranscribeRunCost,
					_settings: AudioRecorderSettings,
					durationSeconds: number | null,
				) => {
					recorded.push({
						engineId: reported.engineId,
						usd: reported.usd,
						seconds: durationSeconds,
					});
					return reported.usd;
				},
			}),
			generateChapters: (
				file,
				transcript,
				_settings,
				_notePath,
				signal,
			) => {
				chaptered.push({ path: file.path, transcript });
				return (
					options.chapters?.(file.path, signal) ?? Promise.resolve()
				);
			},
		}),
		assumedSecondsPerRecording: ASSUMED_SECONDS,
	});
	return {
		runner,
		queue,
		transcribed,
		recorded,
		tokens,
		chaptered,
		settingsSeen,
	};
}

describe('draining the queue', () => {
	it('transcribes every queued recording, in order', async () => {
		const { runner, transcribed, queue } = createSut();

		await runner.drain();

		expect(transcribed).toEqual(['a.webm', 'b.webm']);
		expect(queue.entries().map((e) => e.state)).toEqual(['done', 'done']);
		expect(queue.hasWork()).toBe(false);
	});

	it('marks each recording running while it runs', async () => {
		const states: string[] = [];
		const { runner, queue } = createSut({
			paths: ['a.webm'],
			answer: () => {
				states.push(at(queue.entries(), 0).state);
				return Promise.resolve({ cost: cost() });
			},
		});

		await runner.drain();

		expect(states).toEqual(['running']);
	});

	it('carries on past a recording the engine refused', async () => {
		const { runner, queue, transcribed } = createSut({
			answer: (path) =>
				path === 'a.webm'
					? Promise.reject(new Error('rate limited'))
					: Promise.resolve({ cost: cost() }),
		});

		await runner.drain();

		expect(transcribed).toEqual(['a.webm', 'b.webm']);
		expect(queue.entries()).toEqual([
			{ path: 'a.webm', state: 'failed', error: 'rate limited' },
			{ path: 'b.webm', state: 'done' },
		]);
		expect(noticeMessages().join(' ')).toContain('rate limited');
	});

	it('reports a rejection that is not an error at all', async () => {
		const { runner, queue } = createSut({
			paths: ['a.webm'],
			answer: () => Promise.reject('the disk went away'),
		});

		await runner.drain();

		expect(at(queue.entries(), 0).error).toBe('the disk went away');
	});

	it('marks a recording that has left the vault, without calling the engine', async () => {
		const { runner, queue, transcribed } = createSut({
			paths: ['gone.webm'],
			missing: ['gone.webm'],
		});

		await runner.drain();

		expect(transcribed).toEqual([]);
		expect(at(queue.entries(), 0).state).toBe('failed');
		expect(at(queue.entries(), 0).error).toContain(
			'no longer in the vault',
		);
	});

	it('starts a queue that was left paused', async () => {
		// A pause outlived the drain that honoured it. Once the recording in
		// flight had finished the loop exited, the dialog stopped offering
		// Resume, and the flag was left on disk with nothing able to clear
		// it: Start called drain, drain read the flag and returned, and the
		// queue could not be run again in this session or any later one.
		const { runner, queue, transcribed } = createSut();
		queue.setPaused(true);

		await runner.drain();

		expect(transcribed).toEqual(['a.webm', 'b.webm']);
		expect(queue.isPaused()).toBe(false);
	});

	it('stops after the recording in flight when the queue is paused', async () => {
		const { runner, queue, transcribed } = createSut({
			answer: (path) => {
				if (path === 'a.webm') {
					queue.setPaused(true);
				}
				return Promise.resolve({ cost: cost() });
			},
		});

		await runner.drain();

		expect(transcribed).toEqual(['a.webm']);
		expect(queue.hasWork()).toBe(true);
	});

	it('hands each run a cancellation that the stop aborts', async () => {
		// The request the drain has in flight belongs to the plugin that
		// started it, so unloading has to be able to end it rather than let
		// it finish against a vault the plugin has left.
		const { runner, tokens } = createSut({
			paths: ['a.webm'],
			answer: () => {
				runner.stop();
				return Promise.resolve({ cost: cost() });
			},
		});

		await runner.drain();

		expect(at(tokens, 0)?.isCancelled()).toBe(true);
	});

	it('starts nothing after the drain is stopped', async () => {
		const { runner, transcribed } = createSut({
			answer: (path) => {
				if (path === 'a.webm') {
					runner.stop();
				}
				return Promise.resolve({ cost: cost() });
			},
		});

		await runner.drain();

		expect(transcribed).toEqual(['a.webm']);
	});

	it('leaves a stopped recording queued rather than failed', async () => {
		// The abort reaches the run as a rejection, and recording that as a
		// failure would leave the user clearing by hand something the engine
		// never refused; it waits instead, so the next session picks it up.
		const { runner, queue } = createSut({
			answer: (path) =>
				path === 'a.webm'
					? stoppedRun(runner)
					: Promise.resolve({ cost: cost() }),
		});

		await runner.drain();

		expect(queue.entries().map((entry) => entry.state)).toEqual([
			'waiting',
			'waiting',
		]);
		expect(noticeMessages()).toEqual([]);
	});

	it('runs again after a stop, on a fresh cancellation', async () => {
		// The source is rebuilt at the start of each drain, so a stop cannot
		// leave the runner permanently unable to start.
		let stopThisRun = true;
		const { runner, queue, transcribed } = createSut({
			paths: ['a.webm'],
			answer: () => {
				if (!stopThisRun) {
					return Promise.resolve({ cost: cost() });
				}
				stopThisRun = false;
				return stoppedRun(runner);
			},
		});
		await runner.drain();

		await runner.drain();

		expect(transcribed).toEqual(['a.webm', 'a.webm']);
		expect(at(queue.entries(), 0).state).toBe('done');
	});

	it('does nothing while a drain is already running', async () => {
		const { runner, transcribed } = createSut({
			answer: async (path) => {
				if (path === 'a.webm') {
					// A second caller arriving mid-run must not double the work
					await runner.drain();
				}
				return { cost: cost() };
			},
		});

		await runner.drain();

		expect(transcribed).toEqual(['a.webm', 'b.webm']);
		expect(runner.isRunning()).toBe(false);
	});

	it('does nothing for an empty queue', async () => {
		const { runner, transcribed } = createSut({ paths: [] });

		await runner.drain();

		expect(transcribed).toEqual([]);
	});

	it('ends on a stored queue naming one recording twice', async () => {
		// The drain runs until nothing is waiting, and a state change moves
		// the first entry with that path, so a second copy is one nothing can
		// ever move and the same recording goes to a paid API for as long as
		// the drain lives. The cap keeps a regression here a failed
		// assertion rather than a test that never returns.
		const { files, adapter } = fakeVaultFiles();
		files.set(
			QUEUE_PATH,
			JSON.stringify({
				version: 1,
				paused: false,
				entries: [
					{ path: 'a.webm', state: 'waiting' },
					{ path: 'a.webm', state: 'waiting' },
				],
			}),
		);
		const queue = new TranscriptionQueue(
			QUEUE_PATH,
			createMockApp({ vault: { adapter } }).app,
		);
		await queue.load();
		const sut = createSut({
			queue,
			answer: () => {
				if (sut.transcribed.length >= RUNAWAY_CALL_CAP) {
					queue.setPaused(true);
				}
				return Promise.resolve({ cost: cost() });
			},
		});

		await sut.runner.drain();

		expect(sut.transcribed).toEqual(['a.webm']);
		await queue.flush();
	});
});

describe('what a queued run costs the session', () => {
	// What the runner owes is handing a finished run to the session counter
	// with the length the queue was priced at; how that becomes a figure is
	// the shared rule's, pinned where the rule lives.
	it('hands a finished run over at the length the queue was quoted', async () => {
		const { runner, recorded } = createSut({ paths: ['a.webm'] });

		await runner.drain();

		expect(recorded).toEqual([
			{
				engineId: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
				usd: 0.05,
				seconds: ASSUMED_SECONDS,
			},
		]);
	});

	// The queue used to record such a run as unpriced where the dialog fell
	// back to the duration estimate, so the same recording reached the
	// session total differently depending on which surface had started it.
	it('hands over a run the provider priced nothing for', async () => {
		const { runner, recorded } = createSut({
			paths: ['a.webm'],
			answer: () => Promise.resolve({ cost: cost(null) }),
		});

		await runner.drain();

		expect(recorded).toEqual([
			{
				engineId: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
				usd: null,
				seconds: ASSUMED_SECONDS,
			},
		]);
	});

	it('hands over nothing for a run the engine refused outright', async () => {
		const { runner, recorded } = createSut({
			paths: ['a.webm'],
			answer: () => Promise.reject(new Error('refused')),
		});

		await runner.drain();

		expect(recorded).toEqual([]);
	});

	// The engine charged for the parts it finished, and a transcript the vault
	// then refused to take does not refund them. The dialog always counted
	// such a run; the queue dropped it from the total.
	it('hands over what a failed run was billed for', async () => {
		silenceConsole('warn');
		const { runner, recorded, queue } = createSut({
			paths: ['a.webm'],
			answer: (_path, billed) => {
				billed(cost(0.02));
				return Promise.reject(new Error('Vault is read-only'));
			},
		});

		await runner.drain();

		expect(recorded).toEqual([
			{
				engineId: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
				usd: 0.02,
				seconds: ASSUMED_SECONDS,
			},
		]);
		expect(at(queue.entries(), 0).state).toBe('failed');
	});
});

describe('the chapters that follow a queued run', () => {
	// The queue ran each recording with chapters switched off, so a folder
	// queued in the expectation of chapters came back with transcripts alone
	// while the same recording run from the dialog was chaptered.
	it('generates the chapters the settings ask for from the fresh transcript', async () => {
		const { runner, chaptered } = createSut({
			paths: ['a.webm'],
			settings: CHAPTERS_AFTER_RUN,
		});

		await runner.drain();

		expect(chaptered).toEqual([
			{
				path: 'a.webm',
				transcript: {
					segments: [],
					speakers: [],
					sourcePath: 'a.webm',
				},
			},
		]);
	});

	it('generates none when the settings do not ask for them after a run', async () => {
		const { runner, chaptered } = createSut({
			paths: ['a.webm'],
			settings: {
				transcriptionAutoChaptersEnabled: true,
				transcriptionAutoChaptersOnTranscribe: false,
			},
		});

		await runner.drain();

		expect(chaptered).toEqual([]);
	});

	it('takes the next recording only once the chapters of the one before are done', async () => {
		// Chapters are a paid LLM call, and the queue runs its paid calls one
		// at a time so a folder's worth of them never reaches a rate-limited
		// provider at once.
		let release = (): void => undefined;
		const { runner, queue, transcribed } = createSut({
			settings: CHAPTERS_AFTER_RUN,
			chapters: (path) =>
				path === 'a.webm'
					? new Promise<void>((resolve) => {
							release = resolve;
						})
					: Promise.resolve(),
		});

		const drained = runner.drain();
		await tick();

		expect(transcribed).toEqual(['a.webm']);
		// The recording itself is done: its transcript is written
		expect(queue.entries().map((entry) => entry.state)).toEqual([
			'done',
			'waiting',
		]);

		release();
		await drained;

		expect(transcribed).toEqual(['a.webm', 'b.webm']);
	});

	it('keeps a recording done when the unload lands during its chapters', async () => {
		// Left as running on disk, it would be offered again on the next load
		// and sent to the paid engine a second time.
		const { files, adapter } = fakeVaultFiles();
		const queue = new TranscriptionQueue(
			QUEUE_PATH,
			createMockApp({ vault: { adapter } }).app,
		);
		await queue.load();
		queue.add(['a.webm']);
		const chapters = deferred<void>();

		const { runner } = createSut({
			queue,
			settings: CHAPTERS_AFTER_RUN,
			chapters: () => chapters.promise,
		});

		const drained = runner.drain();
		await tick();
		runner.stop();
		await queue.close();
		chapters.resolve();
		await drained;

		expect(JSON.parse(files.get(QUEUE_PATH) ?? '')).toMatchObject({
			entries: [{ path: 'a.webm', state: 'done' }],
		});
	});

	it('hands the chapters a cancellation that the stop aborts', async () => {
		// Unloading the plugin stops the drain, and the chapter call it has in
		// flight would otherwise go on billing and write into a vault the
		// plugin has left.
		const signals: (AbortSignal | undefined)[] = [];
		const { runner } = createSut({
			paths: ['a.webm'],
			settings: CHAPTERS_AFTER_RUN,
			chapters: (_path, signal) => {
				signals.push(signal);
				runner.stop();
				return Promise.resolve();
			},
		});

		await runner.drain();

		expect(signals).toHaveLength(1);
		expect(at(signals, 0)?.aborted).toBe(true);
	});
});

describe('an engine this device cannot run', () => {
	// A queue filled on the desktop can be resumed on a phone, where the local
	// engine it was set up with does not exist.
	it('fails each recording with the reason, without calling the engine', async () => {
		useMobilePlatform();
		const { runner, queue, transcribed } = createSut({
			paths: ['a.webm'],
			settings: {
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			},
		});

		await runner.drain();

		expect(transcribed).toEqual([]);
		expect(at(queue.entries(), 0)).toEqual({
			path: 'a.webm',
			state: 'failed',
			error: 'The selected transcription engine is not available on this device. Pick a cloud engine in settings.',
		});
	});
});

describe('the default preset in the queue', () => {
	/** Settings whose default preset sets the language and diarization. */
	function withDefault(body: string): Partial<AudioRecorderSettings> {
		return {
			transcriptionLanguage: 'auto',
			transcriptionDiarize: false,
			profiles: [
				...mergeSettings({}).profiles,
				{
					id: 'preset-lesson',
					kind: 'runPreset',
					name: 'Lesson',
					body,
				},
			],
			selectedProfileIds: {
				...mergeSettings({}).selectedProfileIds,
				runPreset: 'preset-lesson',
			},
		};
	}

	it('runs every recording on the default preset, as the dialog opens on it', async () => {
		const { runner, settingsSeen } = createSut({
			settings: withDefault('language: pl, uk\ndiarize: on'),
		});

		await runner.drain();

		expect(
			settingsSeen.map((seen) => [
				seen.transcriptionLanguage,
				seen.transcriptionDiarize,
			]),
		).toEqual([
			['pl, uk', true],
			['pl, uk', true],
		]);
	});

	it('runs on the general settings when the default preset does not read, and says so once', async () => {
		const { runner, settingsSeen } = createSut({
			settings: withDefault('speed: fast'),
		});

		await runner.drain();

		expect(settingsSeen.map((seen) => seen.transcriptionLanguage)).toEqual([
			'auto',
			'auto',
		]);
		expect(
			noticeMessages().filter((message) =>
				message.includes('The default preset "Lesson" was not applied'),
			),
		).toHaveLength(1);
	});
});
