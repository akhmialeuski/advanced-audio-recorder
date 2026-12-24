/**
 * Unit tests for RecoveryService module.
 * Tests journal pruning, session recovery for both capture paths, and
 * discard semantics.
 * @module tests/unit/RecoveryService.test
 */

import {
	collectRecoverableSessions,
	recoverSession,
	discardSession,
	type RecoveryResult,
} from 'src/recording/RecoveryService';
import { at, defined } from '../helpers/assertions';
import { SessionJournal, JOURNAL_VERSION } from 'src/recording/SessionJournal';
import type {
	JournalFile,
	JournalSession,
	JournalTrack,
} from 'src/recording/SessionJournal';
import type { App } from 'obsidian';
import { piecesOf, storingAdapter } from '../helpers/assembledFiles';
import { createMockApp } from '../helpers/createApp';
import { partial } from '../helpers/doubles';

jest.mock('src/audio/WavEncoder', () => require('../mocks/modules/wavEncoder'));
jest.mock('src/audio/AudioEncoder', () =>
	require('../mocks/modules/audioEncoder'),
);
jest.mock('src/audio/AudioFormatConverter', () => ({
	...jest.requireActual<object>('src/audio/AudioFormatConverter'),
	mergeAudioTracks: jest.fn(),
}));
jest.mock('src/recording/StreamingMixer', () => ({
	...jest.requireActual<object>('src/recording/StreamingMixer'),
	mixPcmTracksToWav: jest.fn(),
}));

import {
	wavPiecesFromPcmSegmentFiles,
	WavSizeLimitError,
} from 'src/audio/WavEncoder';
import { mergeAudioTracks } from 'src/audio/AudioFormatConverter';
import { mergePlacement } from 'src/recording/mergeOutput';
import { mixPcmTracksToWav } from 'src/recording/StreamingMixer';

const JOURNAL_PATH = '.obsidian/plugins/aar/recording-journal.json';

const createTrack = (overrides: Partial<JournalTrack> = {}): JournalTrack => ({
	fileBaseName: 'recording-Track1-stamp',
	isPcm: false,
	pcmChannels: 1,
	pcmSampleRate: 44100,
	segmentPaths: [],
	partPaths: [],
	...overrides,
});

const createJournalSession = (
	overrides: Partial<JournalSession> = {},
): JournalSession => ({
	sessionId: 'session-1',
	startedAt: 1765533600000,
	outputFormat: 'webm',
	recorderFormat: 'webm',
	bitrate: 128000,
	tracks: [createTrack()],
	...overrides,
});

/** Name a normal stop of the merging session below gives its merged file. */
const MERGED_BASE_NAME = 'recording-multitrack-stamp';

/**
 * A session that merges a microphone lowered and given no position with a
 * second input panned right and given no level, each left holding one raw
 * segment. The merge reads an absent level as 0 dB and an absent position as
 * the centre.
 * @param tracks - What this case varies about each of the two tracks
 * @param overrides - What it varies about the session
 * @returns The journaled session
 */
const mergingSession = (
	tracks: [Partial<JournalTrack>, Partial<JournalTrack>] = [{}, {}],
	overrides: Partial<JournalSession> = {},
): JournalSession =>
	createJournalSession({
		mergedFileBaseName: MERGED_BASE_NAME,
		mergedTrackCount: 2,
		alignTrackLevels: true,
		tracks: [
			createTrack({
				fileBaseName: 'recording-Mic-stamp',
				segmentPaths: ['Audio/mic-part1.webm.tmp'],
				gainDb: -6,
				...tracks[0],
			}),
			createTrack({
				fileBaseName: 'recording-Line-stamp',
				segmentPaths: ['Audio/line-part1.webm.tmp'],
				pan: 1,
				...tracks[1],
			}),
		],
		...overrides,
	});

/** The two part files a mobile session is left holding here. */
const TWO_PARTS = ['Audio/rec-part1.webm', 'Audio/rec-part2.webm'];

/**
 * A session whose part files are the recording itself, which is what a
 * platform that rotates every flush leaves behind.
 * @param track - What this case varies about the single track
 * @param overrides - What it varies about the session
 * @returns The journaled session
 */
const rotationSession = (
	track: Partial<JournalTrack> = { partPaths: TWO_PARTS },
	overrides: Partial<JournalSession> = {},
): JournalSession =>
	createJournalSession({
		captureMode: 'rotation',
		tracks: [createTrack(track)],
		...overrides,
	});

/**
 * A session whose part files are auto-split deliverables the user
 * already has, which is what a platform allowed to flush raw mid-stream
 * segments leaves behind.
 * @param track - What this case varies about the single track
 * @returns The journaled session
 */
const streamSession = (track: Partial<JournalTrack>): JournalSession =>
	createJournalSession({ tracks: [createTrack(track)] });

describe('RecoveryService', () => {
	/** In-memory text file store (journal). */
	let textFiles: Map<string, string>;
	/** In-memory binary file store (segments and recovered audio). */
	let binaryFiles: Map<string, ArrayBuffer>;
	let journal: SessionJournal;
	let mockApp: App;

	const storeJournal = (
		sessions: JournalSession[],
		version?: number,
	): void => {
		textFiles.set(
			JOURNAL_PATH,
			JSON.stringify({
				version: version ?? JOURNAL_VERSION,
				sessions,
			}),
		);
	};

	/**
	 * Puts files on disk for the paths a case journals.
	 * @param paths - Vault-relative paths to create
	 */
	const seedFiles = (paths: string[]): void => {
		for (const path of paths) {
			binaryFiles.set(path, new ArrayBuffer(64));
		}
	};

	const readStoredJournal = (): JournalFile | null => {
		const raw = textFiles.get(JOURNAL_PATH);
		return raw ? (JSON.parse(raw) as JournalFile) : null;
	};

	beforeEach(() => {
		jest.spyOn(console, 'warn').mockImplementation();
		jest.spyOn(console, 'error').mockImplementation();

		textFiles = new Map();
		binaryFiles = new Map();

		mockApp = createMockApp({
			vault: {
				adapter: {
					...storingAdapter(binaryFiles),
					exists: jest.fn((path: string) =>
						Promise.resolve(
							textFiles.has(path) || binaryFiles.has(path),
						),
					),
					read: jest.fn((path: string) => {
						const content = textFiles.get(path);
						return content !== undefined
							? Promise.resolve(content)
							: Promise.reject(new Error('missing'));
					}),
					write: jest.fn((path: string, data: string) => {
						textFiles.set(path, data);
						return Promise.resolve();
					}),
					readBinary: jest.fn((path: string) => {
						const content = binaryFiles.get(path);
						return content !== undefined
							? Promise.resolve(content)
							: Promise.reject(new Error('missing'));
					}),
					remove: jest.fn((path: string) => {
						textFiles.delete(path);
						binaryFiles.delete(path);
						return Promise.resolve();
					}),
				},
				createBinary: jest.fn((path: string, data: ArrayBuffer) => {
					binaryFiles.set(path, data);
					return Promise.resolve();
				}),
			},
		}).app;

		journal = new SessionJournal(JOURNAL_PATH, mockApp);
	});

	describe('collectRecoverableSessions', () => {
		it('returns nothing when no journal exists', async () => {
			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toEqual([]);
		});

		it('deletes a corrupt journal without prompting', async () => {
			textFiles.set(JOURNAL_PATH, '{not json');

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toEqual([]);
			expect(textFiles.has(JOURNAL_PATH)).toBe(false);
		});

		it('leaves a newer-version journal untouched', async () => {
			storeJournal([createJournalSession()], JOURNAL_VERSION + 1);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toEqual([]);
			expect(textFiles.has(JOURNAL_PATH)).toBe(true);
		});

		it('leaves the journal of a newer version whose tracks look different', async () => {
			storeJournal(
				[
					createJournalSession({
						tracks: [
							partial<JournalTrack>({ fileBaseName: 'rec' }),
						],
					}),
				],
				JOURNAL_VERSION + 1,
			);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toEqual([]);
			expect(textFiles.has(JOURNAL_PATH)).toBe(true);
		});

		it('prunes missing segments and self-clear empty sessions', async () => {
			storeJournal([
				createJournalSession({
					tracks: [createTrack({ segmentPaths: ['gone.tmp'] })],
				}),
			]);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toEqual([]);
			// The pruned journal has no sessions left, so the file is gone
			expect(textFiles.has(JOURNAL_PATH)).toBe(false);
		});

		it('keeps sessions with surviving segments', async () => {
			binaryFiles.set('Audio/rec-part1.webm.tmp', new ArrayBuffer(8));
			storeJournal([
				createJournalSession({
					tracks: [
						createTrack({
							segmentPaths: [
								'Audio/rec-part1.webm.tmp',
								'Audio/rec-part2.webm.tmp',
							],
						}),
					],
				}),
			]);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toHaveLength(1);
			expect(at(at(sessions, 0).tracks, 0).segmentPaths).toEqual([
				'Audio/rec-part1.webm.tmp',
			]);
		});

		it('keeps a rotation session whose only files are its parts', async () => {
			// The mobile shape: every flush rotated a whole part, so nothing
			// mid-stream is left and the parts are all there is to offer
			seedFiles(TWO_PARTS);
			storeJournal([rotationSession(undefined, { recordedMs: 900_000 })]);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toHaveLength(1);
			expect(at(at(sessions, 0).tracks, 0).partPaths).toEqual(TWO_PARTS);
			expect(at(at(sessions, 0).tracks, 0).headerLost).toBe(false);
		});

		it('prunes part files the user has since deleted', async () => {
			seedFiles(['Audio/rec-part2.webm']);
			storeJournal([rotationSession()]);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(at(at(sessions, 0).tracks, 0).partPaths).toEqual([
				'Audio/rec-part2.webm',
			]);
		});

		it('self-clears a rotation session whose parts are all gone', async () => {
			storeJournal([rotationSession()]);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toEqual([]);
			expect(textFiles.has(JOURNAL_PATH)).toBe(false);
		});

		it('self-clears a stream session left holding only auto-split parts', async () => {
			// A desktop rotation deletes its segments as it finalizes the
			// part, so between boundaries the journal points at finished
			// deliverables alone. Recovery neither assembles nor removes
			// those, so offering the session would open a dialog whose
			// buttons have nothing to do.
			seedFiles(TWO_PARTS);
			storeJournal([streamSession({ partPaths: TWO_PARTS })]);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(sessions).toEqual([]);
			expect(textFiles.has(JOURNAL_PATH)).toBe(false);
		});

		it('keeps the surviving parts of a stream session that still has a segment', async () => {
			seedFiles(['Audio/rec-part1.webm', 'Audio/rec-part2.webm.tmp']);
			storeJournal([
				streamSession({
					partPaths: ['Audio/rec-part1.webm'],
					segmentPaths: ['Audio/rec-part2.webm.tmp'],
				}),
			]);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			// The dialog names them as output that stays untouched, so they
			// have to reach it; what they may not do is carry a session on
			// their own
			expect(at(at(sessions, 0).tracks, 0).partPaths).toEqual([
				'Audio/rec-part1.webm',
			]);
		});

		it('marks media tracks whose first segment is gone as header-lost', async () => {
			binaryFiles.set('Audio/rec-part2.webm.tmp', new ArrayBuffer(8));
			storeJournal([
				createJournalSession({
					tracks: [
						createTrack({
							segmentPaths: [
								'Audio/rec-part1.webm.tmp',
								'Audio/rec-part2.webm.tmp',
							],
						}),
					],
				}),
			]);

			const sessions = await collectRecoverableSessions(journal, mockApp);

			expect(at(at(sessions, 0).tracks, 0).headerLost).toBe(true);
		});
	});

	describe('recoverSession', () => {
		it('reassembles PCM tracks into a recovered WAV next to the segments', async () => {
			binaryFiles.set('Audio/rec-pcm-part1.tmp', new ArrayBuffer(4));
			binaryFiles.set('Audio/rec-pcm-part2.tmp', new ArrayBuffer(4));
			const session = createJournalSession({
				tracks: [
					createTrack({
						isPcm: true,
						pcmChannels: 2,
						pcmSampleRate: 48000,
						segmentPaths: [
							'Audio/rec-pcm-part1.tmp',
							'Audio/rec-pcm-part2.tmp',
						],
					}),
				],
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			// Streamed straight from the segment files: recovery must not
			// read the whole track into memory before assembly
			expect(
				jest.mocked(wavPiecesFromPcmSegmentFiles),
			).toHaveBeenCalledWith(
				['Audio/rec-pcm-part1.tmp', 'Audio/rec-pcm-part2.tmp'],
				{ channels: 2, sampleRate: 48000, format: 'int16' },
				mockApp,
			);

			expect(result.recoveredPaths).toEqual([
				'Audio/recording-Track1-stamp-recovered.wav',
			]);
			expect(result.failedTracks).toEqual([]);

			// Segments consumed, journal cleared
			expect(binaryFiles.has('Audio/rec-pcm-part1.tmp')).toBe(false);
			expect(readStoredJournal()).toBeNull();
		});

		// The segments hold whatever width the interrupted session captured
		// at, and only the journal remembers which: the settings may have
		// moved between the crash and the next launch, and reading a
		// twenty-four bit segment as sixteen produces noise.
		it.each(['int24', 'float32'])(
			'assembles a recovered %s track at the width it was captured',
			async (pcmFormat) => {
				binaryFiles.set('Audio/rec-pcm-part1.tmp', new ArrayBuffer(6));
				const session = createJournalSession({
					tracks: [
						createTrack({
							isPcm: true,
							pcmChannels: 1,
							pcmSampleRate: 44100,
							pcmFormat: pcmFormat as never,
							segmentPaths: ['Audio/rec-pcm-part1.tmp'],
						}),
					],
				});
				storeJournal([session]);

				await recoverSession(session, journal, mockApp);

				expect(
					jest.mocked(wavPiecesFromPcmSegmentFiles),
				).toHaveBeenCalledWith(
					['Audio/rec-pcm-part1.tmp'],
					{ channels: 1, sampleRate: 44100, format: pcmFormat },
					mockApp,
				);
			},
		);

		it('bytes-concatenate media tracks in capture order', async () => {
			binaryFiles.set(
				'Audio/rec-part1.webm.tmp',
				new Uint8Array([1, 2]).buffer,
			);
			binaryFiles.set(
				'Audio/rec-part2.webm.tmp',
				new Uint8Array([3, 4]).buffer,
			);
			const session = createJournalSession({
				tracks: [
					createTrack({
						segmentPaths: [
							'Audio/rec-part1.webm.tmp',
							'Audio/rec-part2.webm.tmp',
						],
					}),
				],
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(result.recoveredPaths).toEqual([
				'Audio/recording-Track1-stamp-recovered.webm',
			]);
			const recovered = new Uint8Array(
				binaryFiles.get(
					'Audio/recording-Track1-stamp-recovered.webm',
				) ?? new ArrayBuffer(0),
			);
			expect(Array.from(recovered)).toEqual([1, 2, 3, 4]);
		});

		it('reports header-lost media tracks as failed and keep them journaled', async () => {
			binaryFiles.set('Audio/rec-part2.webm.tmp', new ArrayBuffer(4));
			const session = createJournalSession({
				tracks: [
					createTrack({
						segmentPaths: ['Audio/rec-part2.webm.tmp'],
						headerLost: true,
					}),
				],
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(result.recoveredPaths).toEqual([]);
			expect(result.failedTracks).toEqual(['recording-Track1-stamp']);
			expect(binaryFiles.has('Audio/rec-part2.webm.tmp')).toBe(true);
			expect(readStoredJournal()?.sessions).toHaveLength(1);
		});

		// Recovery assembles through the same encoder the recording did, so a
		// session that outgrew the WAV container is refused here too. The
		// refusal the user reads at the stop therefore must not offer recovery
		// as the way to the audio: it would send them round a loop that ends
		// where it started, with the track reported as one that failed.
		it('reports a track past the container ceiling as failed and keeps it journaled', async () => {
			jest.mocked(wavPiecesFromPcmSegmentFiles).mockReturnValueOnce(
				piecesOf([], new WavSizeLimitError()),
			);

			binaryFiles.set('Audio/rec-pcm-part1.tmp', new ArrayBuffer(4));
			const session = createJournalSession({
				outputFormat: 'wav',
				recorderFormat: 'wav',
				tracks: [
					createTrack({
						isPcm: true,
						segmentPaths: ['Audio/rec-pcm-part1.tmp'],
					}),
				],
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(result.recoveredPaths).toEqual([]);
			expect(result.failedTracks).toEqual(['recording-Track1-stamp']);
			expect(binaryFiles.has('Audio/rec-pcm-part1.tmp')).toBe(true);
			expect(readStoredJournal()?.sessions).toHaveLength(1);
		});

		describe('for a track whose segments hold nothing', () => {
			const path = 'Audio/rec-part1.tmp';

			/** Recovers a session with one such track. */
			const recoverEmpty = async (
				isPcm: boolean,
			): Promise<RecoveryResult> => {
				binaryFiles.set(path, new ArrayBuffer(0));
				const session = createJournalSession({
					tracks: [createTrack({ isPcm, segmentPaths: [path] })],
				});
				storeJournal([session]);

				return recoverSession(session, journal, mockApp);
			};

			it('reports a recorder stream instead of an empty file', async () => {
				const result = await recoverEmpty(false);

				expect(result.recoveredPaths).toEqual([]);
				expect(result.failedTracks).toEqual(['recording-Track1-stamp']);
				expect([...binaryFiles.keys()]).toEqual([path]);
			});

			it('reports a PCM track instead of a WAV with no sound', async () => {
				jest.mocked(wavPiecesFromPcmSegmentFiles).mockReturnValueOnce(
					piecesOf([]),
				);

				const result = await recoverEmpty(true);

				expect(result.recoveredPaths).toEqual([]);
				expect(result.failedTracks).toEqual(['recording-Track1-stamp']);
				expect([...binaryFiles.keys()]).toEqual([path]);
			});
		});

		it('resolves name collisions with a counter suffix', async () => {
			binaryFiles.set('Audio/rec-pcm-part1.tmp', new ArrayBuffer(4));
			binaryFiles.set(
				'Audio/recording-Track1-stamp-recovered.wav',
				new ArrayBuffer(10),
			);
			const session = createJournalSession({
				tracks: [
					createTrack({
						isPcm: true,
						segmentPaths: ['Audio/rec-pcm-part1.tmp'],
					}),
				],
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(result.recoveredPaths).toEqual([
				'Audio/recording-Track1-stamp-recovered_1.wav',
			]);
		});

		it('isolates per-track failures', async () => {
			binaryFiles.set('Audio/good-pcm-part1.tmp', new ArrayBuffer(4));
			binaryFiles.set('Audio/bad-pcm-part1.tmp', new ArrayBuffer(4));

			jest.mocked(
				mockApp.vault.adapter.writeBinary,
			).mockRejectedValueOnce(new Error('disk full'));

			const session = createJournalSession({
				tracks: [
					createTrack({
						fileBaseName: 'bad-track',
						isPcm: true,
						segmentPaths: ['Audio/bad-pcm-part1.tmp'],
					}),
					createTrack({
						fileBaseName: 'good-track',
						isPcm: true,
						segmentPaths: ['Audio/good-pcm-part1.tmp'],
					}),
				],
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(result.failedTracks).toEqual(['bad-track']);
			expect(result.recoveredPaths).toHaveLength(1);
			// The failed track stays journaled for the next launch
			expect(
				at(defined(readStoredJournal()).sessions, 0).tracks,
			).toHaveLength(1);
			expect(
				at(at(defined(readStoredJournal()).sessions, 0).tracks, 0)
					.fileBaseName,
			).toBe('bad-track');
		});
	});

	describe('recovering a rotation session', () => {
		it('hands back the part files and clears the journal', async () => {
			seedFiles(TWO_PARTS);
			const session = rotationSession();
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			// The parts already carry the names the normal finalization would
			// have given them, so recovery keeps them where they are
			expect(result.recoveredPaths).toEqual(TWO_PARTS);
			expect(result.failedTracks).toEqual([]);
			expect(binaryFiles.has('Audio/rec-part1.webm')).toBe(true);
			expect(readStoredJournal()).toBeNull();
		});

		it('recovers a residual segment alongside the parts', async () => {
			seedFiles(['Audio/rec-part1.webm', 'Audio/rec-part1.webm.tmp']);
			const session = rotationSession({
				partPaths: ['Audio/rec-part1.webm'],
				segmentPaths: ['Audio/rec-part1.webm.tmp'],
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(result.recoveredPaths).toEqual([
				'Audio/rec-part1.webm',
				'Audio/recording-Track1-stamp-recovered.webm',
			]);
			expect(binaryFiles.has('Audio/rec-part1.webm.tmp')).toBe(false);
		});

		it('leaves the auto-split parts of a stream session unreported', async () => {
			seedFiles(['Audio/rec-part1.webm', 'Audio/rec-part2.webm.tmp']);
			const session = streamSession({
				partPaths: ['Audio/rec-part1.webm'],
				segmentPaths: ['Audio/rec-part2.webm.tmp'],
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			// A finished auto-split part is output the user already has; only
			// what recovery itself assembled is reported as recovered
			expect(result.recoveredPaths).toEqual([
				'Audio/recording-Track1-stamp-recovered.webm',
			]);
		});
	});

	describe('recovering a session that merges its tracks', () => {
		beforeEach(() => {
			seedFiles([
				'Audio/mic-part1.webm.tmp',
				'Audio/line-part1.webm.tmp',
			]);
			jest.mocked(mergeAudioTracks).mockResolvedValue(
				new Blob(['mixed']),
			);
		});

		it('merges the raw tracks into the file a normal stop names', async () => {
			const session = mergingSession();
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			const rawTracks = [
				'Audio/recording-Mic-stamp-recovered.webm',
				'Audio/recording-Line-stamp-recovered.webm',
			];
			expect(result.recoveredPaths).toEqual([
				...rawTracks,
				`Audio/${MERGED_BASE_NAME}.webm`,
			]);
			expect(result.mergeFailed).toBe(false);
			expect(binaryFiles.has(`Audio/${MERGED_BASE_NAME}.webm`)).toBe(
				true,
			);
			const [tracks, format, bitrate, , , readTrack, , placement] = at(
				jest.mocked(mergeAudioTracks).mock.calls,
				0,
			);
			expect(format).toBe('webm');
			expect(bitrate).toBe(128000);
			// The placement the journal kept, in the terms the finalizer
			// hands the same merge
			const expected = mergePlacement(
				[
					{ gainDb: -6, pan: 0 },
					{ gainDb: 0, pan: 1 },
				],
				true,
			);
			expect(defined(placement).levels).toEqual(expected.levels);
			expect(defined(placement).normalize).toEqual(expect.any(Function));
			// Each track is read back from its recovered file
			const blob = await readTrack(at(tracks, 1));
			expect(defined(blob).size).toBe(64);
			expect(
				(tracks as readonly { path: string }[]).map(
					(track) => track.path,
				),
			).toEqual(rawTracks);
		});

		it('leaves the levels as captured when the journal names no alignment', async () => {
			// What a journal written before the field existed holds
			const session = mergingSession();
			delete session.alignTrackLevels;
			storeJournal([session]);

			await recoverSession(session, journal, mockApp);

			const placement = at(
				jest.mocked(mergeAudioTracks).mock.calls,
				0,
			)[7];
			expect(defined(placement).normalize).toBeUndefined();
		});

		it('keeps each raw track when the merge fails', async () => {
			jest.mocked(mergeAudioTracks).mockRejectedValueOnce(
				new Error('decode failed'),
			);
			const session = mergingSession();
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(result.mergeFailed).toBe(true);
			expect(result.recoveredPaths).toEqual([
				'Audio/recording-Mic-stamp-recovered.webm',
				'Audio/recording-Line-stamp-recovered.webm',
			]);
			expect(readStoredJournal()).toBeNull();
		});

		it('leaves the tracks unmerged when one of them failed', async () => {
			const session = mergingSession([{ headerLost: true }, {}]);
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			// A merge of the surviving track alone would pass for the whole
			// conversation
			expect(result.failedTracks).toEqual(['recording-Mic-stamp']);
			expect(result.recoveredPaths).toEqual([
				'Audio/recording-Line-stamp-recovered.webm',
			]);
			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledTimes(0);
		});

		it('leaves the parts of a rotation session unmerged', async () => {
			const session = mergingSession([{}, {}], {
				captureMode: 'rotation',
			});
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(result.recoveredPaths).toHaveLength(2);
			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledTimes(0);
		});

		it('decodes a compressed session even when its merged file is a WAV', async () => {
			// MediaRecorder segments are a container stream, which the
			// streaming mixer cannot read as PCM
			const session = mergingSession([{}, {}], { outputFormat: 'wav' });
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			expect(jest.mocked(mixPcmTracksToWav)).toHaveBeenCalledTimes(0);
			expect(at(jest.mocked(mergeAudioTracks).mock.calls, 0)[1]).toBe(
				'wav',
			);
			expect(at(result.recoveredPaths, 2)).toBe(
				`Audio/${MERGED_BASE_NAME}.wav`,
			);
		});

		it('reports the missing merge when a track never reached the disk', async () => {
			// Each track flushes on its own threshold, so a crash can fall
			// after one track's first segment and before the other's
			storeJournal([mergingSession([{}, { segmentPaths: [] }])]);
			const [offered] = await collectRecoverableSessions(
				journal,
				mockApp,
			);

			const result = await recoverSession(
				defined(offered),
				journal,
				mockApp,
			);

			expect(result.recoveredPaths).toEqual([
				'Audio/recording-Mic-stamp-recovered.webm',
			]);
			expect(result.mergeFailed).toBe(true);
		});

		it('leaves the tracks unmerged when fewer came back than the session recorded', async () => {
			const session = mergingSession([{}, {}], { mergedTrackCount: 3 });
			storeJournal([session]);

			const result = await recoverSession(session, journal, mockApp);

			// Two voices of three would pass for the whole conversation
			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledTimes(0);
			expect(result.mergeFailed).toBe(true);
			expect(result.recoveredPaths).toHaveLength(2);
		});
	});

	describe('recovering a PCM session that merges its tracks into a WAV', () => {
		const PCM_SEGMENTS = ['Audio/mic-pcm1.tmp', 'Audio/line-pcm1.tmp'];

		/**
		 * Recovers a two-track PCM session saved as WAV, each track left
		 * holding one raw segment.
		 * @returns What the recovery reports
		 */
		const recoverPcmSession = async (): Promise<
			Awaited<ReturnType<typeof recoverSession>>
		> => {
			seedFiles(PCM_SEGMENTS);
			const session = mergingSession(
				[
					{ isPcm: true, segmentPaths: [at(PCM_SEGMENTS, 0)] },
					{
						isPcm: true,
						pcmChannels: 2,
						segmentPaths: [at(PCM_SEGMENTS, 1)],
					},
				],
				{ outputFormat: 'wav', recorderFormat: 'wav' },
			);
			storeJournal([session]);
			return recoverSession(session, journal, mockApp);
		};

		it('mixes the segments on disk instead of decoding the recovered files', async () => {
			let segmentsAtMix: boolean[] = [];
			jest.mocked(mixPcmTracksToWav).mockImplementation(() => {
				segmentsAtMix = PCM_SEGMENTS.map((path) =>
					binaryFiles.has(path),
				);
				return piecesOf([[1, 2]]);
			});

			const result = await recoverPcmSession();

			// The route a normal stop takes: bounded memory, and the
			// container ceiling checked before anything is written
			expect(jest.mocked(mixPcmTracksToWav)).toHaveBeenCalledWith(
				[
					{
						segmentPaths: [at(PCM_SEGMENTS, 0)],
						channels: 1,
						sampleRate: 44100,
						gainDb: -6,
						pan: 0,
					},
					{
						segmentPaths: [at(PCM_SEGMENTS, 1)],
						channels: 2,
						sampleRate: 44100,
						gainDb: 0,
						pan: 1,
					},
				],
				mockApp,
				expect.objectContaining({ alignLevels: true }),
			);
			expect(segmentsAtMix).toEqual([true, true]);
			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledTimes(0);
			expect(at(result.recoveredPaths, 2)).toBe(
				`Audio/${MERGED_BASE_NAME}.wav`,
			);
			// The segments go once the merged file is written
			expect(PCM_SEGMENTS.some((path) => binaryFiles.has(path))).toBe(
				false,
			);
		});

		it('reports a mix past the container ceiling instead of decoding it', async () => {
			jest.mocked(mixPcmTracksToWav).mockReturnValue(
				piecesOf([], new WavSizeLimitError()),
			);

			const result = await recoverPcmSession();

			expect(result.mergeFailed).toBe(true);
			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledTimes(0);
			expect(result.recoveredPaths).toHaveLength(2);
		});

		it('falls back to decoding when the streaming mix gives up', async () => {
			jest.mocked(mixPcmTracksToWav).mockReturnValue(
				piecesOf([], new Error('adapter cannot stat')),
			);
			jest.mocked(mergeAudioTracks).mockResolvedValue(
				new Blob(['mixed']),
			);

			const result = await recoverPcmSession();

			expect(jest.mocked(mergeAudioTracks)).toHaveBeenCalledTimes(1);
			expect(result.mergeFailed).toBe(false);
			expect(result.recoveredPaths).toHaveLength(3);
		});
	});

	describe('discardSession', () => {
		it('removes segments and clear the session', async () => {
			binaryFiles.set('Audio/rec-part1.webm.tmp', new ArrayBuffer(4));
			binaryFiles.set('Audio/rec-part2.webm.tmp', new ArrayBuffer(4));
			const session = createJournalSession({
				tracks: [
					createTrack({
						segmentPaths: [
							'Audio/rec-part1.webm.tmp',
							'Audio/rec-part2.webm.tmp',
						],
					}),
				],
			});
			storeJournal([session]);

			const { failedPaths, remaining } = await discardSession(
				session,
				journal,
				mockApp,
			);

			expect(failedPaths).toEqual([]);
			expect(remaining).toBeNull();
			expect(binaryFiles.size).toBe(0);
			expect(readStoredJournal()).toBeNull();
		});

		it('keeps paths that could not be removed journaled', async () => {
			binaryFiles.set('Audio/rec-part1.webm.tmp', new ArrayBuffer(4));
			(mockApp.vault.adapter.remove as jest.Mock).mockRejectedValue(
				new Error('locked'),
			);
			const session = createJournalSession({
				tracks: [
					createTrack({
						segmentPaths: ['Audio/rec-part1.webm.tmp'],
					}),
				],
			});
			storeJournal([session]);

			const { failedPaths, remaining } = await discardSession(
				session,
				journal,
				mockApp,
			);

			expect(failedPaths).toEqual(['Audio/rec-part1.webm.tmp']);
			expect(readStoredJournal()?.sessions).toEqual([remaining]);
		});

		it('never touch finalized part files', async () => {
			binaryFiles.set('Audio/rec-part1.webm.tmp', new ArrayBuffer(4));
			binaryFiles.set('Audio/rec-part1.webm', new ArrayBuffer(100));
			const session = createJournalSession({
				tracks: [
					createTrack({
						segmentPaths: ['Audio/rec-part1.webm.tmp'],
						partPaths: ['Audio/rec-part1.webm'],
					}),
				],
			});
			storeJournal([session]);

			await discardSession(session, journal, mockApp);

			expect(binaryFiles.has('Audio/rec-part1.webm')).toBe(true);
		});

		it('removes the part files of a rotation session', async () => {
			seedFiles(TWO_PARTS);
			const session = rotationSession();
			storeJournal([session]);

			const { failedPaths, remaining } = await discardSession(
				session,
				journal,
				mockApp,
			);

			// Here the parts ARE the recording the user just turned down
			expect(failedPaths).toEqual([]);
			expect(remaining).toBeNull();
			expect(binaryFiles.size).toBe(0);
			expect(readStoredJournal()).toBeNull();
		});

		it('keeps a rotation part that could not be removed journaled', async () => {
			seedFiles(['Audio/rec-part1.webm']);
			(mockApp.vault.adapter.remove as jest.Mock).mockRejectedValue(
				new Error('locked'),
			);
			const session = rotationSession({
				partPaths: ['Audio/rec-part1.webm'],
			});
			storeJournal([session]);

			const { failedPaths, remaining } = await discardSession(
				session,
				journal,
				mockApp,
			);

			expect(failedPaths).toEqual(['Audio/rec-part1.webm']);
			expect(readStoredJournal()?.sessions).toEqual([remaining]);
		});
	});

	describe('answering one of several sessions', () => {
		const answers = { recoverSession, discardSession };

		it.each(['recoverSession', 'discardSession'] as const)(
			'%s keeps the others journaled when the journal cannot be read again',
			async (name) => {
				jest.spyOn(console, 'warn').mockImplementation();
				seedFiles([...TWO_PARTS, 'Audio/other-part1.webm.tmp']);

				const other = createJournalSession({
					sessionId: 'session-2',
					tracks: [
						createTrack({
							segmentPaths: ['Audio/other-part1.webm.tmp'],
						}),
					],
				});

				storeJournal([rotationSession(), other]);
				const offered = await collectRecoverableSessions(
					journal,
					mockApp,
				);

				expect(offered).toHaveLength(2);
				const read = jest.mocked(mockApp.vault.adapter.read);
				const readDisk = read.getMockImplementation();
				read.mockRejectedValue(new Error('locked'));

				await answers[name](at(offered, 0), journal, mockApp);

				read.mockImplementation(defined(readDisk));
				const nextLaunch = new SessionJournal(JOURNAL_PATH, mockApp);
				const offeredNext = await collectRecoverableSessions(
					nextLaunch,
					mockApp,
				);
				expect(offeredNext.map((entry) => entry.sessionId)).toEqual([
					'session-2',
				]);
			},
		);
	});
});
