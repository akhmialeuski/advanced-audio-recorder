/**
 * Unit tests for RecordingFinalizer module.
 * Tests finalization paths, cleanup error handling, and progress
 * deduplication.
 * @module tests/unit/RecordingFinalizer.test
 */

import { RecordingFinalizer } from 'src/recording/RecordingFinalizer';
import { TrackWriteQueue } from 'src/recording/TrackWriteQueue';
import { DebugLogger } from 'src/utils/DebugLogger';
import type { RecordingSessionConfig, RecordingTarget } from 'src/types';
import {
	DEFAULT_SETTINGS,
	type AudioRecorderSettings,
} from 'src/settings/settingsSchema';
import type { App } from 'obsidian';
import { at, defined } from '../helpers/assertions';
import { Notice } from 'obsidian';
import { WAV_HEADER_BYTES } from '../mocks/modules/wavEncoder';
import {
	countingAdapter,
	piecesOf,
	TEMPORARY_NAME,
} from '../helpers/assembledFiles';
import { createMockApp } from '../helpers/createApp';
import {
	convertBlobToFormatBuffer,
	convertBlobToWavBuffer,
	mergeAudioTracks,
} from 'src/audio/AudioFormatConverter';
import {
	wavPiecesFromPcmSegmentFiles,
	SegmentChangedError,
	WavSizeLimitError,
} from 'src/audio/WavEncoder';
import { insertFileLinks } from 'src/recording/NoteInserter';
import { canStreamMix, mixPcmTracksToWav } from 'src/recording/StreamingMixer';
import type { MergePlacement } from 'src/audio/AudioFormatConverter';
import { createSession, createTarget } from '../helpers/recordingFixtures';

jest.mock('src/audio/WavEncoder', () => require('../mocks/modules/wavEncoder'));

jest.mock('src/audio/AudioEncoder', () => ({
	isOfflineEncodingSupported: jest.fn((format: string) =>
		['mp3', 'flac', 'webm', 'ogg', 'mp4', 'm4a', 'aac'].includes(format),
	),
}));

jest.mock('src/audio/AudioFormatConverter', () => ({
	mergeAudioTracks: jest
		.fn()
		.mockResolvedValue(new Blob(['merged'], { type: 'audio/wav' })),
	convertBlobToWavBuffer: jest.fn().mockResolvedValue(new ArrayBuffer(8)),
	convertBlobToFormatBuffer: jest.fn().mockResolvedValue({
		data: new ArrayBuffer(8),
		sampleRateChange: null,
	}),
	getRecorderMediaType: jest.fn((format: string) => `audio/${format}`),
	isOfflineOnlyFormat: jest.fn(
		(format: string, recorderFormat: string) =>
			format !== 'wav' && format !== recorderFormat,
	),
}));

jest.mock('src/recording/NoteInserter', () => ({
	insertFileLinks: jest.fn(),
}));

jest.mock('src/recording/StreamingMixer', () => ({
	canStreamMix: jest.fn().mockReturnValue(true),
	mixPcmTracksToWav: jest.fn(async function* () {
		yield await Promise.resolve(new ArrayBuffer(50));
	}),
}));

describe('RecordingFinalizer', () => {
	let finalizer: RecordingFinalizer;
	let queue: TrackWriteQueue;
	let mockApp: App;
	let mockSettings: AudioRecorderSettings;
	let onProgress: jest.Mock;
	let consoleErrorSpy: jest.SpyInstance;

	const getNotices = (): string[] => {
		return (Notice as jest.Mock).mock.calls.map((call) => String(call[0]));
	};

	const buildFinalizer = (
		session: RecordingSessionConfig,
		settings: AudioRecorderSettings = mockSettings,
	): void => {
		queue = new TrackWriteQueue(mockApp, settings);
		finalizer = new RecordingFinalizer(
			mockApp,
			settings,
			queue,
			new DebugLogger(settings),
			onProgress,
		);
		queue.beginSession(session);
		finalizer.beginSession(session);
	};

	beforeEach(() => {
		consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();

		mockApp = createMockApp({
			vault: {
				adapter: {
					exists: jest.fn().mockResolvedValue(false),
					readBinary: jest
						.fn()
						.mockResolvedValue(new Uint8Array([1, 2, 3]).buffer),
					...countingAdapter(),
					remove: jest.fn().mockResolvedValue(undefined),
				},
				createBinary: jest.fn().mockResolvedValue(undefined),
				createFolder: jest.fn().mockResolvedValue(undefined),
			},
			workspace: {
				getActiveFile: jest.fn().mockReturnValue(null),
			},
		}).app;

		mockSettings = { ...DEFAULT_SETTINGS };
		onProgress = jest.fn();
		buildFinalizer(createSession({ outputMode: 'single' }));
	});

	describe('reportProgress', () => {
		it('deduplicates identical whole-percent updates', () => {
			finalizer.reportProgress(50.2, 'Encoding...');
			finalizer.reportProgress(50.4, 'Encoding...');

			expect(onProgress).toHaveBeenCalledTimes(1);
			expect(onProgress).toHaveBeenCalledWith({
				percent: 50,
				description: 'Encoding...',
			});
		});

		it('passes through changed descriptions', () => {
			finalizer.reportProgress(50, 'Encoding...');
			finalizer.reportProgress(50, 'Writing...');

			expect(onProgress).toHaveBeenCalledTimes(2);
		});

		it('resets deduplication on beginSession', () => {
			finalizer.reportProgress(50, 'Encoding...');
			finalizer.beginSession(createSession({ outputMode: 'single' }));
			finalizer.reportProgress(50, 'Encoding...');

			expect(onProgress).toHaveBeenCalledTimes(2);
		});

		// The parts a rotation writes while the session records are no save
		// anybody waits on, so their finalizer is built with nobody to tell.
		it('reports to nobody when built without a progress sink', () => {
			const silent = new RecordingFinalizer(
				mockApp,
				mockSettings,
				queue,
				new DebugLogger(mockSettings),
				undefined,
			);

			expect(() => {
				silent.reportProgress(50, 'Encoding...');
			}).not.toThrow();
			expect(onProgress).toHaveBeenCalledTimes(0);
		});
	});

	describe('finalizeSegmentsToFile', () => {
		it('writes no file for an empty segment list', async () => {
			const result = await finalizer.finalizeSegmentsToFile(
				createTarget(),
				[],
				'final.webm',
			);

			expect(result).toBe(false);
			expect(mockApp.vault.adapter.rename).not.toHaveBeenCalled();
		});

		it('passes segments through unchanged for the recorder format', async () => {
			const target = createTarget();
			const result = await finalizer.finalizeSegmentsToFile(
				target,
				['seg1.tmp', 'seg2.tmp'],
				'final.webm',
			);

			expect(result).toBe(true);
			expect(target.partPaths).toEqual(['final.webm']);
			expect(mockApp.vault.adapter.rename).toHaveBeenCalledWith(
				expect.stringMatching(TEMPORARY_NAME),
				'final.webm',
			);
			expect(mockApp.vault.adapter.remove).toHaveBeenCalledTimes(2);
		});

		it('converts to WAV when the output format is wav', async () => {
			buildFinalizer(createSession({ outputFormat: 'wav' }));

			await finalizer.finalizeSegmentsToFile(
				createTarget(),
				['seg1.tmp'],
				'final.wav',
			);

			expect(jest.mocked(convertBlobToWavBuffer)).toHaveBeenCalled();
		});

		it.each(['webm', 'wav'])(
			'writes no %s file from segments that hold no data',
			async (outputFormat) => {
				buildFinalizer(createSession({ outputFormat }));
				jest.mocked(mockApp.vault.adapter.readBinary).mockResolvedValue(
					new ArrayBuffer(0),
				);

				expect(
					await finalizer.finalizeSegmentsToFile(
						createTarget(),
						['seg1.tmp'],
						`final.${outputFormat}`,
					),
				).toBe(false);

				expect(mockApp.vault.createBinary).not.toHaveBeenCalled();
				expect(mockApp.vault.adapter.rename).not.toHaveBeenCalled();
			},
		);

		it('tags the concatenated segments with the container the recorder wrote', async () => {
			// An M4A file is an MP4 container, and the recorder only accepts
			// it as audio/mp4, so the session carries that type. Rebuilding it
			// from the format name here was a second answer to the question
			// the session already settles, and it labelled those bytes
			// audio/m4a.
			buildFinalizer(
				createSession({
					outputFormat: 'mp3',
					recorderFormat: 'm4a',
					recorderMimeType: 'audio/mp4',
				}),
			);

			await finalizer.finalizeSegmentsToFile(
				createTarget(),
				['seg1.tmp'],
				'final.mp3',
			);

			expect(jest.mocked(convertBlobToFormatBuffer)).toHaveBeenCalledWith(
				expect.objectContaining({ type: 'audio/mp4' }),
				'mp3',
				expect.any(Number),
				expect.any(Function),
				expect.anything(),
			);
		});

		it('res-encode offline-only formats with remux allowed and mapped progress', async () => {
			buildFinalizer(createSession({ outputFormat: 'mp3' }));

			await finalizer.finalizeSegmentsToFile(
				createTarget(),
				['seg1.tmp'],
				'final.mp3',
				true,
			);

			expect(jest.mocked(convertBlobToFormatBuffer)).toHaveBeenCalledWith(
				expect.any(Blob),
				'mp3',
				128000,
				expect.any(Function),
				{ allowRemux: true, workerClient: null },
			);
			// The encoder progress callback maps into the 40-60% band
			const progressCallback = (convertBlobToFormatBuffer as jest.Mock)
				.mock.calls[0][3] as (percent: number) => void;
			progressCallback(50);
			expect(onProgress).toHaveBeenCalledWith({
				percent: 50,
				description: 'Encoding audio...',
			});
		});

		it('keeps the final file and notify when segment cleanup fails', async () => {
			(mockApp.vault.adapter.remove as jest.Mock).mockRejectedValue(
				new Error('locked'),
			);
			jest.spyOn(console, 'warn').mockImplementation();

			const target = createTarget();
			const result = await finalizer.finalizeSegmentsToFile(
				target,
				['seg1.tmp'],
				'final.webm',
			);

			expect(result).toBe(true);
			expect(target.partPaths).toEqual(['final.webm']);
			expect(
				getNotices().some((message) =>
					message.includes('temporary files could not be removed'),
				),
			).toBe(true);
		});
	});

	describe('saveNextStream', () => {
		it('writes nothing while no part is waiting', async () => {
			expect(await finalizer.saveNextStream(createTarget())).toBeNull();
			expect(mockApp.vault.createBinary).not.toHaveBeenCalled();
		});

		it('gives no number to a part that captured nothing', async () => {
			const target = createTarget({
				unsavedStreams: [
					{
						bufferedChunks: [],
						bufferedBytes: 0,
						segmentPaths: [],
						segmentIndex: 0,
						endedAtMs: 60_000,
					},
				],
			});

			expect(await finalizer.saveNextStream(target)).toBeNull();
			expect(target).toMatchObject({ unsavedStreams: [], partIndex: 0 });
		});
	});

	describe('assembleWavFile', () => {
		it('reports no file and keeps the segments when they hold no sample', async () => {
			buildFinalizer(createSession({ isWavPcm: true }));
			jest.mocked(wavPiecesFromPcmSegmentFiles).mockReturnValueOnce(
				piecesOf([]),
			);
			const target = createTarget({ segmentPaths: ['pcm1.tmp'] });

			const { audioPaths } = await finalizer.saveRecording(
				[target],
				null,
			);

			expect(audioPaths).toEqual([]);
			expect(mockApp.vault.adapter.remove).not.toHaveBeenCalled();
		});

		it('delegates assembly to the shared streaming helper', async () => {
			const target = createTarget({
				segmentPaths: ['pcm1.tmp', 'pcm2.tmp'],
				pcmChannels: 2,
				pcmSampleRate: 48000,
			});

			await finalizer.assembleWavFile(target, 'final.wav');

			// The streaming behavior itself is covered by the WavEncoder
			// suite; the finalizer must hand over the capture-order
			// segment list and the track's PCM layout
			expect(
				jest.mocked(wavPiecesFromPcmSegmentFiles),
			).toHaveBeenCalledWith(
				['pcm1.tmp', 'pcm2.tmp'],
				{ channels: 2, sampleRate: 48000, format: 'int16' },
				mockApp,
			);

			// What the assembler returned is what gets written, unchanged.
			const [, written] = at(
				jest.mocked(mockApp.vault.adapter.writeBinary).mock.calls,
				0,
			);
			expect(written.byteLength).toBe(WAV_HEADER_BYTES);
		});

		it('assembles segments and remove them', async () => {
			const target = createTarget({
				segmentPaths: ['pcm1.tmp', 'pcm2.tmp'],
			});

			await finalizer.assembleWavFile(target, 'final.wav');

			expect(mockApp.vault.adapter.rename).toHaveBeenCalledWith(
				expect.stringMatching(TEMPORARY_NAME),
				'final.wav',
			);
			expect(mockApp.vault.adapter.remove).toHaveBeenCalledTimes(2);
		});

		// Until the file is written the audio exists only in those segments, so
		// a refused assembly - a recording past the container ceiling - has to
		// leave them where the recovery journal can still find them.
		it('keeps the segments when the assembly refuses the recording', async () => {
			jest.mocked(wavPiecesFromPcmSegmentFiles).mockReturnValueOnce(
				piecesOf(
					[],
					new Error('This recording is too long for a WAV file'),
				),
			);
			const target = createTarget({ segmentPaths: ['pcm1.tmp'] });

			await expect(
				finalizer.assembleWavFile(target, 'final.wav'),
			).rejects.toThrow(/too long for a WAV file/);

			expect(mockApp.vault.adapter.rename).not.toHaveBeenCalled();
			expect(mockApp.vault.adapter.remove).not.toHaveBeenCalled();
		});

		it('keeps the file and notify when segment removal fails', async () => {
			(mockApp.vault.adapter.remove as jest.Mock).mockRejectedValue(
				new Error('locked'),
			);
			jest.spyOn(console, 'warn').mockImplementation();
			const target = createTarget({ segmentPaths: ['pcm1.tmp'] });

			await finalizer.assembleWavFile(target, 'final.wav');

			// The assembled recording is the point: a segment that would not
			// delete must not cost the user the file it was assembled into.
			expect(mockApp.vault.adapter.rename).toHaveBeenCalledWith(
				expect.stringMatching(TEMPORARY_NAME),
				'final.wav',
			);
			expect(
				getNotices().some((message) =>
					message.includes('temporary files could not be removed'),
				),
			).toBe(true);
		});
	});

	describe('saveRecording', () => {
		it('finalizes each track and insert links in multiple mode', async () => {
			buildFinalizer(createSession({ outputMode: 'multiple' }));
			const targets = [
				createTarget({ segmentPaths: ['a-part1.webm.tmp'] }),
				createTarget({
					fileBaseName: 'recording-Track2-stamp',
					segmentPaths: ['b-part1.webm.tmp'],
				}),
			];

			await finalizer.saveRecording(targets, null);

			expect(jest.mocked(insertFileLinks)).toHaveBeenCalledWith(
				[expect.any(String), expect.any(String)],
				null,
				mockApp,
			);
			expect(
				getNotices().some((message) =>
					message.includes('Saved 2 audio file(s)'),
				),
			).toBe(true);
		});

		it('reports when no audio data was recorded', async () => {
			buildFinalizer(createSession({ outputMode: 'multiple' }));

			await finalizer.saveRecording([createTarget()], null);

			expect(getNotices()).toContain('No audio data recorded');
		});

		it('returns the audio paths and the note the links landed in', async () => {
			// The post-save hook (transcribe-on-save) targets this note, so the
			// path inserted into must be threaded back out of saveRecording.
			buildFinalizer(createSession({ outputMode: 'multiple' }));
			(insertFileLinks as jest.Mock).mockReturnValue('notes/daily.md');
			const targets = [
				createTarget({ segmentPaths: ['a-part1.webm.tmp'] }),
			];

			const result = await finalizer.saveRecording(targets, null);

			expect(result.audioPaths.length).toBeGreaterThan(0);
			expect(result.notePath).toBe('notes/daily.md');
		});

		it('returns an empty result with no note when nothing was recorded', async () => {
			buildFinalizer(createSession({ outputMode: 'multiple' }));

			const result = await finalizer.saveRecording(
				[createTarget()],
				null,
			);

			expect(result.audioPaths).toEqual([]);
			expect(result.notePath).toBeNull();
		});

		// The recording-marker feature resolves each marker to a file via
		// these per-track groups, so the grouping must always flatten back
		// to audioPaths in order across every output topology.
		const flattenTrackFiles = (files?: { files: string[] }[]): string[] =>
			(files ?? []).flatMap((group) => group.files);

		it('groups files per track in multiple mode', async () => {
			buildFinalizer(createSession({ outputMode: 'multiple' }));
			const targets = [
				createTarget({ segmentPaths: ['a-part1.webm.tmp'] }),
				createTarget({
					fileBaseName: 'recording-Track2-stamp',
					segmentPaths: ['b-part1.webm.tmp'],
				}),
			];

			const result = await finalizer.saveRecording(targets, null);

			expect(result.trackFiles).toHaveLength(2);
			expect(result.trackFiles?.map((group) => group.trackIndex)).toEqual(
				[0, 1],
			);
			expect(flattenTrackFiles(result.trackFiles)).toEqual(
				result.audioPaths,
			);
		});

		it('groups a split track as its parts followed by the residual', async () => {
			buildFinalizer(
				createSession({ outputMode: 'single', splitEnabled: true }),
			);
			const target = createTarget({
				partPaths: ['rec-part1.webm'],
				partIndex: 1,
				segmentPaths: ['rec-part2.webm.tmp'],
			});

			const result = await finalizer.saveRecording([target], null);

			expect(result.trackFiles).toHaveLength(1);
			expect(at(defined(result.trackFiles), 0).trackIndex).toBe(0);
			expect(at(at(defined(result.trackFiles), 0).files, 0)).toBe(
				'rec-part1.webm',
			);
			expect(flattenTrackFiles(result.trackFiles)).toEqual(
				result.audioPaths,
			);
		});

		it('groups a merged multi-track recording as a single file', async () => {
			buildFinalizer(createSession({ outputMode: 'single' }));
			const targets = [
				createTarget({ segmentPaths: ['a.tmp'] }),
				createTarget({
					fileBaseName: 'recording-Track2-stamp',
					segmentPaths: ['b.tmp'],
				}),
			];

			const result = await finalizer.saveRecording(targets, null);

			expect(result.trackFiles).toHaveLength(1);
			expect(at(defined(result.trackFiles), 0).trackIndex).toBe(0);
			expect(result.audioPaths).toHaveLength(1);
			expect(flattenTrackFiles(result.trackFiles)).toEqual(
				result.audioPaths,
			);
		});

		it('keeps the grouping empty when nothing was recorded', async () => {
			buildFinalizer(createSession({ outputMode: 'multiple' }));

			const result = await finalizer.saveRecording(
				[createTarget()],
				null,
			);

			expect(flattenTrackFiles(result.trackFiles)).toEqual([]);
			expect(result.audioPaths).toEqual([]);
		});

		it('follows the session outputMode snapshot over live settings', async () => {
			// The live settings switched to 'single' mid-recording; the
			// session snapshot taken at start must keep the per-track
			// finalization, or the parts already saved by auto-split
			// would silently vanish from the inserted links
			buildFinalizer(createSession({ outputMode: 'multiple' }), {
				...DEFAULT_SETTINGS,
				outputMode: 'single',
			});
			const targets = [
				createTarget({
					segmentPaths: ['a-part2.webm.tmp'],
					partPaths: ['a-part1.webm'],
					partIndex: 1,
				}),
				createTarget({
					fileBaseName: 'recording-Track2-stamp',
					segmentPaths: ['b-part1.webm.tmp'],
				}),
			];

			await finalizer.saveRecording(targets, null);

			expect(jest.mocked(mergeAudioTracks)).not.toHaveBeenCalled();
			expect(jest.mocked(insertFileLinks)).toHaveBeenCalledWith(
				expect.arrayContaining(['a-part1.webm']),
				null,
				mockApp,
			);
		});

		it('falls back to WAV with a Notice for unsupported merged formats', async () => {
			buildFinalizer(
				createSession({
					outputMode: 'single',
					outputFormat: 'unsupported-format',
				}),
			);
			const targets = [
				createTarget({ segmentPaths: ['a.tmp'] }),
				createTarget({ segmentPaths: ['b.tmp'] }),
			];

			await finalizer.saveRecording(targets, null);

			expect(
				getNotices().some((message) =>
					message.includes('saved as .wav'),
				),
			).toBe(true);
			expect(mockApp.vault.createBinary).toHaveBeenCalledWith(
				expect.stringMatching(
					/recording-multitrack-2026-01-01T00-00-00-000Z\.wav$/,
				),
				expect.any(ArrayBuffer),
			);
		});

		it('names the merged file from the session template, note and start date', async () => {
			buildFinalizer(
				createSession({
					outputMode: 'single',
					outputFormat: 'unsupported-format',
					fileName: {
						template: '{{notename}} {{date:YYYY-MM-DD}} {{source}}',
						prefix: 'recording',
						noteName: 'Chorus idea',
						startedAt: new Date(2026, 5, 7, 10).getTime(),
					},
				}),
			);
			const targets = [
				createTarget({ segmentPaths: ['a.tmp'] }),
				createTarget({ segmentPaths: ['b.tmp'] }),
			];

			await finalizer.saveRecording(targets, null);

			expect(mockApp.vault.createBinary).toHaveBeenCalledWith(
				expect.stringMatching(
					/Chorus idea 2026-06-07 multitrack\.wav$/,
				),
				expect.any(ArrayBuffer),
			);
		});

		it('streams-mix PCM sessions with WAV output', async () => {
			buildFinalizer(
				createSession({
					isWavPcm: true,
					outputMode: 'single',
					outputFormat: 'wav',
				}),
			);
			const targets = [
				createTarget({
					segmentPaths: ['a-pcm.tmp'],
					pcmSampleRate: 48000,
				}),
				createTarget({
					segmentPaths: ['b-pcm.tmp'],
					pcmSampleRate: 48000,
				}),
			];

			await finalizer.saveRecording(targets, null);

			expect(jest.mocked(canStreamMix)).toHaveBeenCalled();
			expect(jest.mocked(mixPcmTracksToWav)).toHaveBeenCalledWith(
				[
					expect.objectContaining({
						segmentPaths: ['a-pcm.tmp'],
						sampleRate: 48000,
					}),
					expect.objectContaining({
						segmentPaths: ['b-pcm.tmp'],
						sampleRate: 48000,
					}),
				],
				mockApp,
				expect.objectContaining({ onProgress: expect.any(Function) }),
			);

			expect(jest.mocked(mergeAudioTracks)).not.toHaveBeenCalled();
			expect(mockApp.vault.adapter.rename).toHaveBeenCalledWith(
				expect.stringMatching(TEMPORARY_NAME),
				expect.stringMatching(
					/recording-multitrack-2026-01-01T00-00-00-000Z\.wav$/,
				),
			);
		});

		it('falls back to the Web Audio mix when streaming is not possible', async () => {
			(canStreamMix as jest.Mock).mockReturnValueOnce(false);
			buildFinalizer(
				createSession({
					isWavPcm: true,
					outputMode: 'single',
					outputFormat: 'wav',
				}),
			);
			const targets = [
				createTarget({ segmentPaths: ['a-pcm.tmp'] }),
				createTarget({ segmentPaths: ['b-pcm.tmp'] }),
			];

			await finalizer.saveRecording(targets, null);

			expect(jest.mocked(mixPcmTracksToWav)).not.toHaveBeenCalled();
			// The resolved target format and the session bitrate are
			// passed in; the mix never re-reads live settings
			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledWith(
				targets,
				'wav',
				128000,
				true,
				expect.any(Function),
				expect.any(Function),
				expect.any(Function),
				{ levels: [] },
			);
		});

		/**
		 * Runs a merged two-track session through the Web Audio route and
		 * answers with the placement the merge was handed.
		 * @param session - What this case varies about the session
		 * @returns The placement passed to the merge
		 */
		async function placementFor(
			session: Partial<RecordingSessionConfig>,
		): Promise<MergePlacement | undefined> {
			buildFinalizer(
				createSession({
					outputMode: 'single',
					outputFormat: 'webm',
					...session,
				}),
			);
			await finalizer.saveRecording(
				[
					createTarget({ segmentPaths: ['a.tmp'] }),
					createTarget({ segmentPaths: ['b.tmp'] }),
				],
				null,
			);
			return at(jest.mocked(mergeAudioTracks).mock.calls, 0)[7];
		}

		// The route every merged session that is not desktop WAV takes:
		// anything compressed, and every MediaRecorder session. It used to
		// take no placement at all, so a level and a position set on such a
		// session did nothing and said nothing about doing nothing.
		it('carries the session placement into the Web Audio mix', async () => {
			const placement = await placementFor({
				trackMix: [
					{ gainDb: 0, pan: -1 },
					{ gainDb: -6, pan: 1 },
				],
				alignTrackLevels: true,
			});

			// Hard left at the level it was captured, hard right six decibels
			// down, and a normaliser because the session asked to align
			expect(placement?.levels).toEqual([
				{ left: 1, right: 0 },
				{ left: 0, right: expect.closeTo(0.5012, 4) },
			]);
			// The alignment rule is the mixer's own, read here in the unit a
			// decoded buffer speaks: a quarter of full scale is already the
			// level the mixer brings a track to, so it is left alone
			expect(placement?.normalize?.(0.25)).toBeCloseTo(1, 5);
		});

		it('leaves the placement neutral when nothing was placed', async () => {
			const placement = await placementFor({
				trackMix: [
					{ gainDb: 0, pan: 0 },
					{ gainDb: 0, pan: 0 },
				],
			});

			expect(placement?.levels).toEqual([
				{ left: 1, right: 1 },
				{ left: 1, right: 1 },
			]);
			expect(placement?.normalize).toBeUndefined();
		});

		// Every other streaming-mix failure is a reason to mix another way, so
		// the fallback answers them all. The container ceiling is the one that
		// belongs to the audio rather than to the route: the Web Audio mix
		// builds the same oversized WAV through mediabunny, where nothing
		// checks the ceiling at all, and the message naming auto-split - the
		// one thing that makes a session this long saveable - is lost on the
		// way to a mix that cannot succeed either.
		//
		// A segment that changed during the save would be measured afresh
		// there, and the recording saved without what the segment lost.
		it.each([
			['a mix past the container ceiling', new WavSizeLimitError()],
			[
				'a segment that changed during the save',
				new SegmentChangedError('a-pcm.tmp'),
			],
		])('refuses %s instead of falling back', async (_case, refusal) => {
			jest.mocked(mixPcmTracksToWav).mockReturnValueOnce(
				piecesOf([], refusal),
			);
			buildFinalizer(
				createSession({
					isWavPcm: true,
					outputMode: 'single',
					outputFormat: 'wav',
				}),
			);

			const targets = [
				createTarget({ segmentPaths: ['a-pcm.tmp'] }),
				createTarget({ segmentPaths: ['b-pcm.tmp'] }),
			];

			await expect(
				finalizer.saveRecording(targets, null),
			).rejects.toThrow(refusal);

			expect(jest.mocked(mergeAudioTracks)).not.toHaveBeenCalled();
			expect(mockApp.vault.adapter.rename).not.toHaveBeenCalled();
			expect(mockApp.vault.adapter.remove).not.toHaveBeenCalled();
		});

		// The other route decodes every track into memory and then writes to
		// the same disk
		it('reports a disk that refuses the mix instead of decoding the tracks', async () => {
			jest.mocked(mockApp.vault.adapter.writeBinary).mockRejectedValue(
				new Error('ENOSPC'),
			);
			buildFinalizer(
				createSession({
					isWavPcm: true,
					outputMode: 'single',
					outputFormat: 'wav',
				}),
			);

			await expect(
				finalizer.saveRecording(
					[
						createTarget({ segmentPaths: ['a-pcm.tmp'] }),
						createTarget({ segmentPaths: ['b-pcm.tmp'] }),
					],
					null,
				),
			).rejects.toThrow(/ENOSPC/);

			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledTimes(0);
			expect(mockApp.vault.adapter.remove).toHaveBeenCalledTimes(0);
		});

		it('keeps compressed merged outputs on the Web Audio mix', async () => {
			buildFinalizer(
				createSession({
					isWavPcm: true,
					outputMode: 'single',
					outputFormat: 'mp3',
				}),
			);
			const targets = [
				createTarget({ segmentPaths: ['a-pcm.tmp'] }),
				createTarget({ segmentPaths: ['b-pcm.tmp'] }),
			];

			await finalizer.saveRecording(targets, null);

			expect(jest.mocked(mixPcmTracksToWav)).not.toHaveBeenCalled();
			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledTimes(1);
			// The mix reports its encode through the session's own progress,
			// so a long merge does not sit silent at "Mixing tracks"
			const reportMix = at(
				jest.mocked(mergeAudioTracks).mock.calls,
				0,
			)[6];
			defined(reportMix)(55, 'Encoding audio...');
			expect(onProgress).toHaveBeenLastCalledWith({
				percent: 55,
				description: 'Encoding audio...',
			});
		});

		it('leaves a track whose segments hold no sample out of the Web Audio mix', async () => {
			buildFinalizer(
				createSession({
					isWavPcm: true,
					outputMode: 'single',
					outputFormat: 'mp3',
				}),
			);

			const silent = createTarget({ segmentPaths: ['a-pcm.tmp'] });
			const spoken = createTarget({ segmentPaths: ['b-pcm.tmp'] });
			await finalizer.saveRecording([silent, spoken], null);

			const trackAsWav = at(
				jest.mocked(mergeAudioTracks).mock.calls,
				0,
			)[4];

			jest.mocked(wavPiecesFromPcmSegmentFiles).mockReturnValueOnce(
				piecesOf([]),
			);

			expect(await trackAsWav(silent)).toBeNull();
			expect((await trackAsWav(spoken))?.type).toBe('audio/wav');
		});

		it('keeps the merged file when cleanup fails', async () => {
			(mockApp.vault.adapter.remove as jest.Mock).mockRejectedValue(
				new Error('locked'),
			);
			jest.spyOn(console, 'warn').mockImplementation();
			buildFinalizer(createSession({ outputMode: 'single' }));
			const targets = [
				createTarget({ segmentPaths: ['a.tmp'] }),
				createTarget({ segmentPaths: ['b.tmp'] }),
			];

			await finalizer.saveRecording(targets, null);

			// The merged file is the only complete copy of the audio of
			// segments removed by a partial cleanup: it must never be
			// rolled back
			expect(mockApp.vault.adapter.remove).not.toHaveBeenCalledWith(
				expect.stringMatching(/multitrack/),
			);
			expect(
				getNotices().some((notice) =>
					notice.startsWith(
						'Recording saved, but temporary files could not be removed:',
					),
				),
			).toBe(true);
			expect(getNotices()).toContain('Saved 1 audio file(s)');
			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining(
					'Temporary segment files could not be removed',
				),
				['a.tmp', 'b.tmp'],
			);
		});

		/**
		 * A per-track PCM session of two tracks, the first of which the
		 * container refuses. Both cases below need this same arrangement and
		 * differ only in what they go on to ask about it.
		 * @returns The targets, in the order the finalizer walks them
		 */
		const twoTracksFirstPastTheCeiling = (): RecordingTarget[] => {
			jest.mocked(wavPiecesFromPcmSegmentFiles).mockReturnValueOnce(
				piecesOf([], new WavSizeLimitError()),
			);
			buildFinalizer(
				createSession({
					isWavPcm: true,
					outputMode: 'multiple',
					outputFormat: 'wav',
				}),
			);

			return [
				createTarget({
					fileBaseName: 'recording-Stereo-stamp',
					segmentPaths: ['stereo-pcm.tmp'],
				}),
				createTarget({
					fileBaseName: 'recording-Mono-stamp',
					segmentPaths: ['mono-pcm.tmp'],
				}),
			];
		};

		// The ceiling belongs to one file, and in this mode every track is its
		// own file: a stereo track meets it around the sixth hour while the
		// mono one recorded beside it still has hours to go. Letting the first
		// refusal end the loop meant the tracks that were still well inside
		// the limit were never written at all, and a session of four came back
		// as a single error naming 4 GB.
		it('saves the tracks under the ceiling when one track is past it', async () => {
			const targets = twoTracksFirstPastTheCeiling();

			const result = await finalizer.saveRecording(targets, null);

			expect(result.audioPaths).toEqual([
				expect.stringMatching(/recording-Mono-stamp\.wav$/),
			]);
		});

		// The refused track's PCM segments are the only copy of its audio, and
		// the refusal happens before the assembly removes any of them. Saying
		// which track it was and why is what makes them findable, and naming
		// the limit is what tells the user to record the next session in
		// parts.
		it('names the refused track and leaves its segments on disk', async () => {
			const targets = twoTracksFirstPastTheCeiling();

			await finalizer.saveRecording(targets, null);

			expect(
				getNotices().some(
					(notice) =>
						notice.includes('recording-Stereo-stamp') &&
						notice.includes('cannot exceed 4 GB'),
				),
			).toBe(true);
			expect(mockApp.vault.adapter.remove).toHaveBeenCalledWith(
				'mono-pcm.tmp',
			);
			expect(mockApp.vault.adapter.remove).not.toHaveBeenCalledWith(
				'stereo-pcm.tmp',
			);
		});
	});
});
