/**
 * Tests for topping up a transcript with the parts that failed. The two
 * properties that matter: exactly the missing stretches are asked for, so the
 * top-up is billed for those alone, and what comes back is spliced onto the
 * timeline without touching or doubling what was already there.
 */

import { TFile } from 'obsidian';
import {
	FailedPartRetry,
	serviceRunner,
	spliceSegments,
	type RetrySidecar,
} from 'src/transcription/retryFailedParts';
import { CancellationSource } from 'src/utils/cancellation';
import type { PartFailure } from 'src/transcription/partFailure';
import type { TranscribeRunCost } from 'src/transcription/TranscriptionService';
import type {
	Transcript,
	TranscriptSegment,
} from 'src/transcription/TranscriptTypes';
import { createMockApp } from '../helpers/createApp';
import { partial } from '../helpers/doubles';
import { at } from '../helpers/assertions';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { mergeSettings } from 'src/settings/settingsSerialization';

/** A transcript of the given segments. */
function transcriptOf(segments: TranscriptSegment[]): Transcript {
	return { segments, speakers: [], language: 'en' };
}

const HEARD: TranscriptSegment[] = [
	{ start: 0, end: 30, text: 'the opening' },
	{ start: 120, end: 150, text: 'the closing' },
];

/** The lines of {@link HEARD} with the default recovered middle spliced in. */
const COMPLETED = ['the opening', 'the middle', 'the closing'];

/**
 * The lines of the JSON transcript a top-up wrote back.
 * @param written - What the top-up wrote, by path
 * @returns The text of every segment, in order
 */
function rewrittenTexts(written: Map<string, string>): string[] {
	const transcript = JSON.parse(
		written.get('rec.transcript.json') ?? '{}',
	) as Transcript;
	return transcript.segments.map((s) => s.text);
}

/** What the engine reported for a top-up run. */
const RUN_COST: TranscribeRunCost = {
	engineId: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
	usd: 0.02,
	usage: {},
};

const LOST: PartFailure = {
	label: '0:30-2:00',
	message: 'rate limited',
	startSeconds: 30,
	endSeconds: 120,
};

/**
 * What the run reports having sent for {@link LOST}. Deliberately longer than
 * the ninety seconds that stretch covers: a part is sent whole, so a plan
 * coarser than the request sends more than was asked for, and the figure the
 * top-up is billed on is the run's own rather than the request's.
 */
const SENT_SECONDS = 300;

interface Sut {
	retry: FailedPartRetry;
	written: Map<string, string>;
	asked: { startSeconds: number; endSeconds: number }[][];
	recorded: PartFailure[][];
}

/**
 * A retry over a recording whose JSON transcript holds the two parts that
 * succeeded, and whose sidecar records the one that did not.
 * @param options - What this case varies
 * @returns The retry, what it wrote, and what it asked for
 */
function createSut(
	options: {
		failed?: PartFailure[] | null;
		outputs?: { path: string; format: string; language?: string }[];
		recovered?: TranscriptSegment[];
		stillMissing?: PartFailure[];
		files?: Record<string, string>;
		cost?: TranscribeRunCost;
		/** What the run reports having sent, which need not be what it asked for. */
		sentSeconds?: number | null;
		/** Outputs the vault refuses to write: read-only, locked, out of space. */
		unwritable?: string[];
	} = {},
): Sut {
	const written = new Map<string, string>();
	const asked: { startSeconds: number; endSeconds: number }[][] = [];
	const recorded: PartFailure[][] = [];
	const files: Record<string, string> = options.files ?? {
		'rec.transcript.json': JSON.stringify(transcriptOf(HEARD)),
	};
	const unwritable = new Set(options.unwritable ?? []);
	const app = createMockApp({
		vault: {
			getFileByPath: (path: string) =>
				path in files
					? Object.assign(Object.create(TFile.prototype), { path })
					: null,
			cachedRead: (file: TFile) =>
				Promise.resolve(files[file.path] ?? ''),
			modify: (file: TFile, data: string) => {
				if (unwritable.has(file.path)) {
					return Promise.reject(new Error('the file is read-only'));
				}
				written.set(file.path, data);
				return Promise.resolve();
			},
		},
	}).app;
	const sidecar = partial<RetrySidecar>({
		getFailedParts: () =>
			Promise.resolve(
				options.failed === null
					? null
					: {
							parts: options.failed ?? [LOST],
							recordedAt: '2026-08-31T10:00:00.000Z',
						},
			),
		setFailedParts: (_p: string, parts: readonly PartFailure[]) => {
			recorded.push([...parts]);
			return Promise.resolve();
		},
		getTranscript: () =>
			Promise.resolve({
				fileOutputs: (
					options.outputs ?? [
						{ path: 'rec.transcript.json', format: 'json' },
					]
				).map((o) => ({ ...o, writtenAt: '' })),
				noteOutputs: [],
			} as Awaited<ReturnType<RetrySidecar['getTranscript']>>),
		recordNoteOutput: () => Promise.resolve(),
	});
	const retry = new FailedPartRetry(
		app,
		Object.assign(Object.create(TFile.prototype), {
			path: 'rec.webm',
		}) as TFile,
		sidecar,
		(_file, ranges) => {
			asked.push([...ranges]);
			return Promise.resolve({
				transcript: transcriptOf(
					options.recovered ?? [
						{ start: 60, end: 90, text: 'the middle' },
					],
				),
				missingParts: options.stillMissing ?? [],
				cost: options.cost ?? RUN_COST,
				sentSeconds:
					options.sentSeconds === undefined
						? SENT_SECONDS
						: options.sentSeconds,
			});
		},
		mergeSettings({}),
	);
	return { retry, written, asked, recorded };
}

describe('splicing recovered segments into a transcript', () => {
	/** The stretch the top-up asked for in these cases. */
	const ASKED = [{ startSeconds: 30, endSeconds: 120 }];

	it('puts them in time order among the ones already there', () => {
		const { transcript, spliced } = spliceSegments(
			transcriptOf(HEARD),
			[{ start: 60, end: 90, text: 'the middle' }],
			ASKED,
		);

		expect(transcript.segments.map((s) => s.text)).toEqual([
			'the opening',
			'the middle',
			'the closing',
		]);
		expect(spliced).toBe(1);
	});

	it('replaces whatever the transcript held inside the asked stretch', () => {
		// A stretch was asked for again because what was there is not wanted,
		// so what comes back for it is what it holds afterwards
		const { transcript } = spliceSegments(
			transcriptOf([
				...HEARD,
				{ start: 60, end: 90, text: 'a garbled attempt' },
			]),
			[{ start: 60, end: 90, text: 'the middle' }],
			ASKED,
		);

		expect(transcript.segments.map((s) => s.text)).toEqual([
			'the opening',
			'the middle',
			'the closing',
		]);
	});

	it('drops what the answer carried from outside the asked stretch', () => {
		// The part plan is a function of the settings in force, so a chunk
		// size changed between the run and the top-up sends neighbouring
		// parts again. They come back a fraction of a second off the stored
		// offsets, and taking them writes the same speech into the transcript
		// twice.
		const { transcript, spliced } = spliceSegments(
			transcriptOf(HEARD),
			[
				{ start: 0.4, end: 30, text: 'the opening, again' },
				{ start: 60, end: 90, text: 'the middle' },
			],
			ASKED,
		);

		expect(transcript.segments.map((s) => s.text)).toEqual([
			'the opening',
			'the middle',
			'the closing',
		]);
		expect(spliced).toBe(1);
	});

	it('names the language most of the completed transcript is in', () => {
		// The stored language was measured over the parts that succeeded, so
		// the recovered Polish parts outweigh the Ukrainian opening once back.
		const { transcript } = spliceSegments(
			{
				...transcriptOf([
					{ start: 0, end: 30, text: 'Добрий день', language: 'uk' },
				]),
				language: 'uk',
			},
			[
				{
					start: 60,
					end: 90,
					text: 'Możemy od razu po polsku, dobrze?',
					language: 'pl',
				},
			],
			ASKED,
		);

		expect(transcript.language).toBe('pl');
	});

	it('keeps everything else about the transcript', () => {
		const { transcript } = spliceSegments(transcriptOf(HEARD), [], ASKED);

		expect(transcript.language).toBe('en');
		expect(transcript.segments).toHaveLength(2);
	});
});

describe('topping up a transcript', () => {
	it('asks for exactly the stretches that failed', async () => {
		const { retry, asked } = createSut();

		await retry.retry();

		expect(at(asked, 0)).toEqual([{ startSeconds: 30, endSeconds: 120 }]);
	});

	it('rewrites the transcript file with the completed transcript', async () => {
		const { retry, written } = createSut();

		const outcome = await retry.retry();

		expect(outcome.recovered).toBe(1);
		expect(outcome.rewritten).toBe(1);
		expect(rewrittenTexts(written)).toEqual(COMPLETED);
	});

	it('hands back the transcript it completed, for what follows a run', async () => {
		const { retry } = createSut();

		const outcome = await retry.retry();

		expect(outcome.transcript?.segments.map((s) => s.text)).toEqual(
			COMPLETED,
		);
	});

	it('rewrites every recorded output, each in its own format', async () => {
		const { retry, written } = createSut({
			outputs: [
				{ path: 'rec.transcript.json', format: 'json' },
				{ path: 'rec.srt', format: 'srt' },
			],
			files: {
				'rec.transcript.json': JSON.stringify(transcriptOf(HEARD)),
				'rec.srt': 'stale',
			},
		});

		const outcome = await retry.retry();

		expect(outcome.rewritten).toBe(2);
		expect(written.get('rec.srt')).toContain('the middle');
	});

	it('records what failed again, and clears the record when nothing did', async () => {
		const stillMissing = [{ ...LOST, message: 'refused again' }];
		const { retry, recorded } = createSut({ stillMissing });

		const outcome = await retry.retry();

		expect(at(recorded, 0)).toEqual(stillMissing);
		expect(outcome.stillMissing).toEqual(stillMissing);

		const clean = createSut();
		await clean.retry.retry();
		expect(at(clean.recorded, 0)).toEqual([]);
	});

	// A part whose model-written timecodes did not fit it is recorded as
	// failed and keeps the lines that fit in the transcript. A top-up that
	// gets nothing back for it must not trade those billed lines for nothing.
	it('keeps what a stretch held when it fails again with nothing back', async () => {
		const kept = { start: 40, end: 50, text: 'what the first run kept' };
		const { retry, written } = createSut({
			files: {
				'rec.transcript.json': JSON.stringify(
					transcriptOf([...HEARD, kept]),
				),
			},
			recovered: [],
			stillMissing: [{ ...LOST, message: 'refused again' }],
		});

		await retry.retry();

		expect(rewrittenTexts(written)).toContain(kept.text);
	});

	it('replaces a stretch that fails again with the lines it brought back', async () => {
		const { retry, written } = createSut({
			files: {
				'rec.transcript.json': JSON.stringify(
					transcriptOf([
						...HEARD,
						{ start: 40, end: 50, text: 'an earlier attempt' },
					]),
				),
			},
			stillMissing: [{ ...LOST, message: 'stopped short again' }],
		});

		await retry.retry();

		expect(rewrittenTexts(written)).toEqual(COMPLETED);
	});

	it('keeps a part it had no bounds to ask for on the record', async () => {
		// It was never sent, so it is still missing. Writing only what came
		// back erased it, and an absent record means "nothing is missing":
		// the recording then reported itself complete with a gap in it.
		const WHOLE_FILE: PartFailure = {
			label: 'the recording',
			message: 'too big',
			startSeconds: 0,
		};
		const { retry, recorded, asked } = createSut({
			failed: [WHOLE_FILE, LOST],
		});

		const outcome = await retry.retry();

		expect(at(asked, 0)).toEqual([{ startSeconds: 30, endSeconds: 120 }]);
		expect(at(recorded, 0)).toEqual([WHOLE_FILE]);
		expect(outcome.stillMissing).toEqual([WHOLE_FILE]);
	});

	it('reports what the engine charged for the audio it sent', async () => {
		// A top-up calls the same paid engine a full run does, and the
		// session total covered every other surface but not this one
		const { retry } = createSut();

		const outcome = await retry.retry();

		expect(outcome.cost).toEqual(RUN_COST);
		expect(outcome.sentSeconds).toBe(SENT_SECONDS);
	});

	it('bills the audio the run sent, not the stretch it asked for', async () => {
		// Adding the asked-for stretches up quoted ninety seconds for a run
		// that sent five minutes: a part is sent whole, so a plan that has
		// grown coarser since the failed run - a larger chunk size, or an
		// engine that takes the recording in one request - is charged for
		// more than the gap it was called to close.
		const { retry, asked } = createSut();

		const outcome = await retry.retry();

		expect(at(asked, 0)).toEqual([{ startSeconds: 30, endSeconds: 120 }]);
		expect(outcome.sentSeconds).not.toBe(90);
	});

	it('reports nothing measurable for a run that could not tell', async () => {
		// The whole-file path never measures a duration, and the session
		// total prices an unknown length as unpriced rather than as zero.
		const { retry } = createSut({ sentSeconds: null });

		const outcome = await retry.retry();

		expect(outcome.sentSeconds).toBeNull();
	});

	it('leaves a translation alone, since it is a second document', async () => {
		const { retry, written } = createSut({
			outputs: [
				{ path: 'rec.transcript.json', format: 'json' },
				{ path: 'rec.Spanish.srt', format: 'srt', language: 'Spanish' },
			],
			files: {
				'rec.transcript.json': JSON.stringify(transcriptOf(HEARD)),
				'rec.Spanish.srt': 'la apertura',
			},
		});

		await retry.retry();

		expect(written.has('rec.Spanish.srt')).toBe(false);
	});

	it('counts out an output that has since been removed', async () => {
		const { retry } = createSut({
			outputs: [
				{ path: 'rec.transcript.json', format: 'json' },
				{ path: 'gone.srt', format: 'srt' },
			],
		});

		expect((await retry.retry()).rewritten).toBe(1);
	});

	it('counts out an output the vault refused, and rewrites the rest', async () => {
		// A file that is still there can still refuse a write: read-only,
		// locked by another process, no space left. The engine has already
		// been paid by then, so the top-up reports what it managed instead of
		// throwing away a transcript it just completed.
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
			// The reported counts are the assertion.
		});
		const { retry, written } = createSut({
			outputs: [
				{ path: 'rec.transcript.json', format: 'json' },
				{ path: 'rec.srt', format: 'srt' },
			],
			files: {
				'rec.transcript.json': JSON.stringify(transcriptOf(HEARD)),
				'rec.srt': 'subtitles',
			},
			unwritable: ['rec.srt'],
		});

		const outcome = await retry.retry();

		expect(outcome.rewritten).toBe(1);
		expect(outcome.recovered).toBe(1);
		expect(written.has('rec.srt')).toBe(false);
		warn.mockRestore();
	});
});

describe('a top-up that cannot be attempted', () => {
	it('says so when nothing is missing', async () => {
		const { retry, asked } = createSut({ failed: null });

		const outcome = await retry.retry();

		expect(outcome.blocked).toContain('Nothing is missing');
		expect(asked).toHaveLength(0);
		expect(outcome.transcript).toBeUndefined();
	});

	it('says so when the parts that failed carry no measured end', async () => {
		// The whole-file path never measures a duration, so its one part has
		// nothing smaller to ask for
		const { retry, asked } = createSut({
			failed: [
				{ label: 'the recording', message: 'too big', startSeconds: 0 },
			],
		});

		const outcome = await retry.retry();

		expect(outcome.blocked).toContain('cannot be asked for on their own');
		expect(asked).toHaveLength(0);
	});

	it.each([
		{
			case: 'no JSON output was recorded',
			outputs: [{ path: 'rec.srt', format: 'srt' }],
			files: { 'rec.srt': 'subtitles' },
		},
		{
			case: 'the recorded JSON is gone',
			outputs: [{ path: 'gone.transcript.json', format: 'json' }],
			files: {},
		},
		{
			case: 'the recorded JSON does not parse',
			outputs: [{ path: 'rec.transcript.json', format: 'json' }],
			files: { 'rec.transcript.json': '{ not json' },
		},
		{
			case: 'the recorded JSON is not a transcript',
			outputs: [{ path: 'rec.transcript.json', format: 'json' }],
			files: { 'rec.transcript.json': '{"hello":true}' },
		},
		{
			// Valid JSON that is not an object at all, which a truncated or
			// half-synced file readily produces
			case: 'the recorded JSON is not even an object',
			outputs: [{ path: 'rec.transcript.json', format: 'json' }],
			files: { 'rec.transcript.json': '"a transcript, honest"' },
		},
	])('says so when $case', async ({ outputs, files }) => {
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
			// The refusal is the assertion.
		});
		const { retry, asked } = createSut({ outputs, files });

		expect((await retry.retry()).blocked).toContain('JSON transcript');
		expect(asked).toHaveLength(0);
		warn.mockRestore();
	});

	// A top-up completes either a JSON file or the note the transcript went
	// into, so a run that left neither is told both ways out: the format that
	// keeps the timings, and the destination whose note is filled in place.
	it('names the destination that decides whether a file was written', async () => {
		const { retry } = createSut({
			outputs: [{ path: 'rec.srt', format: 'srt' }],
			files: { 'rec.srt': 'subtitles' },
		});

		expect((await retry.retry()).blocked).toContain('Destination');
	});
});

describe('the runner a top-up drives the service through', () => {
	/** A service double, and the recording a top-up is asked for. */
	function runnerSut(): {
		run: jest.Mock;
		file: TFile;
		ranges: { startSeconds: number; endSeconds: number }[];
	} {
		return {
			run: jest.fn().mockResolvedValue({
				transcript: transcriptOf([]),
				missingParts: [],
			}),
			file: Object.assign(Object.create(TFile.prototype), {
				path: 'rec.webm',
			}) as TFile,
			ranges: [{ startSeconds: 30, endSeconds: 120 }],
		};
	}

	it('asks the service for exactly the stretches, on the recording', async () => {
		const { run, file, ranges } = runnerSut();

		const result = await serviceRunner({ run })(file, ranges);

		expect(run).toHaveBeenCalledWith(file, {
			// The recording's own path: a top-up reads segments and renders
			// no Markdown for those links to appear in
			notePathForLinks: 'rec.webm',
			onlyRanges: ranges,
			skipPostProcessing: true,
		});
		expect(result).toEqual({
			transcript: transcriptOf([]),
			missingParts: [],
		});
	});

	it('refuses the LLM document pass, whose answer it would discard', async () => {
		// The runner keeps the transcript and drops the Markdown, so a cleanup
		// or translation pass here is a paid call for an answer nothing reads,
		// made over a handful of recovered segments rather than the document.
		const { run, file, ranges } = runnerSut();

		await serviceRunner({ run })(file, ranges);

		expect(run.mock.calls[0]?.[1]).toMatchObject({
			skipPostProcessing: true,
		});
	});

	it('runs on the cancellation it is given, so an unload ends it', async () => {
		const { run, file, ranges } = runnerSut();
		const { token } = new CancellationSource();

		await serviceRunner({ run }, undefined, token)(file, ranges);

		expect(run.mock.calls[0]?.[1]).toMatchObject({ token });
	});

	it('hands the sidecar through so recovered speakers keep their names', async () => {
		// Without it the engine's own labels come back and splice into a
		// transcript whose speakers the user has since renamed, leaving one
		// document that calls the same person both "Alice" and "Speaker 1".
		const { run, file, ranges } = runnerSut();
		const sidecar = {
			getTranscript: jest.fn(),
			setSpeakers: jest.fn(),
		};

		await serviceRunner({ run }, sidecar)(file, ranges);

		expect(run.mock.calls[0]?.[1]).toMatchObject({ sidecar });
	});
});
