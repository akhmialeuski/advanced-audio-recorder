/**
 * Unit tests for RecordingManager output handling: save location,
 * track file naming, merged output formats, save results, and note
 * link insertion.
 * @module tests/unit/RecordingManager.output.test
 */

import { RecordingManager } from 'src/recording/RecordingManager';
import { TEMPORARY_NAME } from '../helpers/assembledFiles';
import { at } from '../helpers/assertions';
import { RecordingStatus } from 'src/types';
import {
	DEFAULT_SETTINGS,
	type AudioRecorderSettings,
} from 'src/settings/settingsSchema';
import type { App } from 'obsidian';
import {
	createRecordingSut,
	installMediaRecorder,
	installMultiTrackRecorders,
	installRecordingMediaStubs,
	makeFakeMarkerStore,
	makeMediaRecorderDouble,
	recordOneChunk,
	recordingManagerOver,
	stubAudioStreams,
	type MockMediaRecorder,
} from '../helpers/recordingManagerTestKit';
import { useDesktopPlatform } from '../helpers/platform';
import { MarkdownView, Notice } from 'obsidian';
import { noticeMessages } from '../mocks/obsidian';
import { fileInFolder } from '../helpers/obsidianMock';
import { PcmStreamRecorder } from 'src/recording/PcmStreamRecorder';
import {
	encodeAudioBuffer,
	probeOfflineEncodingSupport,
} from 'src/audio/AudioEncoder';
import { getAudioSourceName } from 'src/recording/AudioStreamHandler';

// Mock AudioStreamHandler
import type { TrackAudioSource } from 'src/recording/AudioStreamHandler';

jest.mock('src/recording/AudioStreamHandler', () =>
	require('../mocks/modules/audioStreamHandler'),
);

// Mock AudioEncoder module to avoid mediabunny TextDecoder requirement
jest.mock('src/audio/AudioEncoder', () =>
	require('../mocks/modules/audioEncoder'),
);

// Mock WavEncoder
jest.mock('src/audio/WavEncoder', () => require('../mocks/modules/wavEncoder'));

jest.mock('src/recording/PcmStreamRecorder', () =>
	require('../mocks/modules/pcmStreamRecorder'),
);

/** The chunk callback the manager gave the PCM recorder it built. */
function pcmChunkCallback(): (data: ArrayBuffer) => void {
	return at(jest.mocked(PcmStreamRecorder).mock.calls, 0)[2];
}

installRecordingMediaStubs();

describe('RecordingManager', () => {
	let manager: RecordingManager;
	let mockApp: App;
	let mockSettings: AudioRecorderSettings;
	let statusChangeCallback: jest.Mock;

	beforeEach(() => {
		jest.spyOn(console, 'error').mockImplementation();
		({
			manager,
			app: mockApp,
			settings: mockSettings,
			onStatusChange: statusChangeCallback,
		} = createRecordingSut());
	});

	describe('the bitrate a session starts with', () => {
		/**
		 * Scripts an encoder that takes 96 kbps upward. A question with no
		 * bitrate in it is about the codec, which this device has, so it is
		 * answered the way a real encoder answers it: yes.
		 */
		function installPickyEncoder(): void {
			jest.mocked(probeOfflineEncodingSupport).mockImplementation(
				(_format, quality) =>
					Promise.resolve(
						quality?.bitrate === undefined ||
							quality.bitrate >= 96000,
					),
			);
		}

		/**
		 * Records one session whose tracks are mixed into a single file, so
		 * mediabunny encodes the result and the encoder's own limits apply,
		 * against an encoder that takes 96 kbps upward - the shape of a
		 * platform AAC encoder, which refuses everything below the lowest
		 * rate it has.
		 * @param settings - The rate and layout stored when recording starts
		 * @returns The rate the recorders were actually constructed with
		 */
		async function recordAgainstAPickyEncoder(
			settings: Partial<AudioRecorderSettings> = {},
		): Promise<number | undefined> {
			useDesktopPlatform();
			installPickyEncoder();
			({ manager, settings: mockSettings } = createRecordingSut({
				settings: {
					recordingFormat: 'webm',
					enableMultiTrack: true,
					outputMode: 'single',
					...settings,
				},
			}));
			const ctor = installMediaRecorder(makeMediaRecorderDouble());
			stubAudioStreams({
				count: 2,
				trackOrder: [
					{ trackNumber: 1, deviceId: 'a', channelMode: 'source' },
					{ trackNumber: 2, deviceId: 'b', channelMode: 'source' },
				],
			});

			await manager.startRecording();

			return at(ctor.mock.calls, 0)[1]?.audioBitsPerSecond;
		}

		it('asks the encoder about the rate an offline encode runs at, not the requested one', async () => {
			// The settings ask for 22.05 kHz; the mix and every re-encode run
			// at the AudioContext's own rate, which the media stubs put at
			// 44.1 kHz. Asked at the requested rate, the encoder was refusing
			// an HE-AAC file the session never writes.
			await recordAgainstAPickyEncoder({ sampleRate: 22050 });

			expect(
				jest.mocked(probeOfflineEncodingSupport),
			).toHaveBeenCalledWith(
				'webm',
				expect.objectContaining({ sampleRate: 44100 }),
			);
		});

		it('substitutes a rate this encoder refuses before capture begins', async () => {
			// The failure this prevents: a platform AAC encoder that takes
			// only 96 kbps upward accepted the recording, then refused the
			// stored 24 kbps while the finished audio was being encoded, so
			// the take was lost at the moment it was meant to be saved.
			expect(await recordAgainstAPickyEncoder({ bitrate: 24000 })).toBe(
				96000,
			);
			expect(noticeMessages()).toContainEqual(
				expect.stringContaining('Recording at 96 kbps instead'),
			);
		});

		it('leaves a rate the encoder accepts untouched and says nothing', async () => {
			expect(await recordAgainstAPickyEncoder({ bitrate: 128000 })).toBe(
				128000,
			);
			expect(noticeMessages()).not.toContainEqual(
				expect.stringContaining('kbps instead'),
			);
		});

		it('records a directly captured track at the rate it was given', async () => {
			// One WebM track is written by MediaRecorder itself, which takes
			// the bitrate it is handed; mediabunny never encodes it. Asking
			// the WebCodecs encoder about such a session moved the recording
			// off a rate it could have used, and named an encoder that was
			// never going to run.
			useDesktopPlatform();
			installPickyEncoder();
			({ manager, settings: mockSettings } = createRecordingSut({
				settings: { bitrate: 24000, recordingFormat: 'webm' },
			}));
			const ctor = installMediaRecorder(makeMediaRecorderDouble());
			stubAudioStreams({ count: 1 });

			await manager.startRecording();

			expect(at(ctor.mock.calls, 0)[1]?.audioBitsPerSecond).toBe(24000);
			expect(noticeMessages()).not.toContainEqual(
				expect.stringContaining('kbps instead'),
			);
		});
	});

	describe('merged output with no audio', () => {
		it('keeps and report segment files when the merged blob is empty', async () => {
			useDesktopPlatform();

			mockSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				outputMode: 'single',
				recordingFormat: 'wav',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			installMediaRecorder(undefined, (mime) => mime === 'audio/webm');

			stubAudioStreams({ count: 2 });

			// The mixed render encodes to an empty blob: nothing to save
			jest.mocked(encodeAudioBuffer).mockResolvedValueOnce(new Blob([]));

			await manager.startRecording();

			const pcmData = new Int16Array([100, -100, 200, -200]).buffer;
			pcmChunkCallback()(pcmData);
			await Promise.resolve();

			await manager.stopRecording({ untilSaved: true });

			// No final file, no cleanup of the only remaining audio copy
			expect(mockApp.vault.adapter.rename).not.toHaveBeenCalled();
			expect(mockApp.vault.createBinary).not.toHaveBeenCalledWith(
				expect.stringMatching(/multitrack-.*\.wav$/),
				expect.anything(),
			);
			expect(mockApp.vault.adapter.remove).not.toHaveBeenCalled();

			const keptNotice = (Notice as jest.Mock).mock.calls.find((call) =>
				String(call[0]).includes('Temporary track files were kept'),
			);
			expect(keptNotice).toBeDefined();
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});
	});

	describe('track file base names', () => {
		const setupTwoTrackRecording = (
			trackOrder: TrackAudioSource[],
		): void => {
			useDesktopPlatform();

			makeMediaRecorderDouble();

			stubAudioStreams({ count: 2, trackOrder });
		};

		const getTargets = (): { fileBaseName: string; sourceName: string }[] =>
			(
				manager as unknown as {
					chunkTargets: {
						fileBaseName: string;
						sourceName: string;
					}[];
				}
			).chunkTargets;

		it('appends track numbers when tracks share a device', async () => {
			mockSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				useSourceNamesForTracks: true,
				outputMode: 'multiple',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);
			setupTwoTrackRecording([
				{
					trackNumber: 1,
					deviceId: 'shared-device',
					channelMode: 'source',
				},
				{
					trackNumber: 2,
					deviceId: 'shared-device',
					channelMode: 'source',
				},
			]);

			await manager.startRecording();

			const targets = getTargets();
			expect(targets).toHaveLength(2);
			expect(at(targets, 0).sourceName).toBe('TestDevice-1');
			expect(at(targets, 1).sourceName).toBe('TestDevice-2');
			expect(at(targets, 0).fileBaseName).not.toBe(
				at(targets, 1).fileBaseName,
			);

			await manager.stopRecording({ untilSaved: true });
		});

		it('keeps plain source names when they are unique', async () => {
			jest.mocked(getAudioSourceName)
				.mockResolvedValueOnce('DeviceA')
				.mockResolvedValueOnce('DeviceB');

			mockSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				useSourceNamesForTracks: true,
				outputMode: 'multiple',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);
			setupTwoTrackRecording([
				{ trackNumber: 1, deviceId: 'device-a', channelMode: 'source' },
				{ trackNumber: 2, deviceId: 'device-b', channelMode: 'source' },
			]);

			await manager.startRecording();

			const targets = getTargets();
			expect(at(targets, 0).sourceName).toBe('DeviceA');
			expect(at(targets, 1).sourceName).toBe('DeviceB');

			await manager.stopRecording({ untilSaved: true });
		});

		it('names each track from the file name template and the active note', async () => {
			jest.mocked(getAudioSourceName)
				.mockResolvedValueOnce('DeviceA')
				.mockResolvedValueOnce('DeviceB');

			mockSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				useSourceNamesForTracks: true,
				outputMode: 'multiple',
				fileNameTemplate: '{{notename}}-{{source}}-{{track}}',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);
			(mockApp.workspace.getActiveFile as jest.Mock).mockReturnValue(
				fileInFolder('Songs/Chorus idea.md'),
			);
			setupTwoTrackRecording([
				{ trackNumber: 1, deviceId: 'device-a', channelMode: 'source' },
				{ trackNumber: 2, deviceId: 'device-b', channelMode: 'source' },
			]);

			await manager.startRecording();

			expect(getTargets().map((target) => target.fileBaseName)).toEqual([
				'Chorus idea-DeviceA-1',
				'Chorus idea-DeviceB-2',
			]);

			await manager.stopRecording({ untilSaved: true });
		});

		it('numbers tracks that a template names alike', async () => {
			mockSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				useSourceNamesForTracks: true,
				outputMode: 'multiple',
				fileNameTemplate: '{{prefix}}',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);
			setupTwoTrackRecording([
				{ trackNumber: 1, deviceId: 'device-a', channelMode: 'source' },
				{ trackNumber: 2, deviceId: 'device-b', channelMode: 'source' },
			]);

			await manager.startRecording();

			expect(getTargets().map((target) => target.fileBaseName)).toEqual([
				'recording',
				'recording-2',
			]);

			await manager.stopRecording({ untilSaved: true });
		});
	});

	describe('single mode output format handling', () => {
		/**
		 * Verifies that single-file output in multi-track mode produces
		 * the configured format via offline encoding when supported.
		 */
		it('saves single-mode multi-track recording in configured format via offline encoding', async () => {
			useDesktopPlatform();

			mockSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				outputMode: 'single',
				recordingFormat: 'webm',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			const mockMediaRecorders = installMultiTrackRecorders(2);

			(mockApp.vault.adapter.readBinary as jest.Mock).mockResolvedValue(
				new Uint8Array([1, 2, 3]).buffer,
			);

			await manager.startRecording();

			const chunk = new Blob([new Uint8Array([1, 2, 3])], {
				type: 'audio/webm',
			});
			mockMediaRecorders.forEach((recorder) => {
				recorder.ondataavailable?.({ data: chunk } as BlobEvent);
			});

			await Promise.resolve();
			await manager.stopRecording({ untilSaved: true });

			// Multi-track single output encodes to target format (webm) via offline encoding
			expect(mockApp.vault.createBinary).toHaveBeenCalledWith(
				expect.stringMatching(/multitrack-.*\.webm$/),
				expect.any(ArrayBuffer),
			);
			expect(mockApp.vault.adapter.remove).toHaveBeenCalledWith(
				expect.stringMatching(/-part\d+\.webm\.tmp$/),
			);
			// Verify proper audio mixing was used
			expect(global.OfflineAudioContext).toHaveBeenCalled();
		});

		it('keeps the merged file when cleanup of temporary partial files fails', async () => {
			const consoleWarnSpy = jest
				.spyOn(console, 'warn')
				.mockImplementation(() => {});
			const consoleErrorSpy = jest
				.spyOn(console, 'error')
				.mockImplementation(() => {});

			useDesktopPlatform();

			mockSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				outputMode: 'single',
				recordingFormat: 'webm',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			const mockMediaRecorders = installMultiTrackRecorders(2);

			(mockApp.vault.adapter.readBinary as jest.Mock).mockResolvedValue(
				new Uint8Array([1, 2, 3]).buffer,
			);
			(mockApp.vault.adapter.remove as jest.Mock).mockImplementation(
				async (path: string) => {
					if (path.includes('.tmp')) {
						throw new Error('cleanup failed');
					}
					return undefined;
				},
			);

			await manager.startRecording();

			const chunk = new Blob([new Uint8Array([1, 2, 3])], {
				type: 'audio/webm',
			});
			mockMediaRecorders.forEach((recorder) => {
				recorder.ondataavailable?.({ data: chunk } as BlobEvent);
			});

			await Promise.resolve();
			await manager.stopRecording({ untilSaved: true });

			expect(mockApp.vault.createBinary).toHaveBeenCalledWith(
				expect.stringMatching(/multitrack-.*\.webm$/),
				expect.any(ArrayBuffer),
			);
			// The merged file is the only complete copy of the audio of
			// segments removed by the partial cleanup: it must never be
			// rolled back
			expect(mockApp.vault.adapter.remove).not.toHaveBeenCalledWith(
				expect.stringMatching(/multitrack-.*\.webm$/),
			);
			expect(Notice).toHaveBeenCalledWith(
				expect.stringContaining(
					'Recording saved, but temporary files could not be removed:',
				),
			);
			expect(Notice).toHaveBeenCalledWith('Saved 1 audio file(s)');
			expect(Notice).not.toHaveBeenCalledWith(
				expect.stringContaining('Error stopping recording:'),
			);
			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining(
					'Temporary segment files could not be removed',
				),
				expect.arrayContaining([expect.stringContaining('.tmp')]),
			);
			expect(consoleWarnSpy).toHaveBeenCalledWith(
				expect.stringContaining('[AudioRecorder]'),
				expect.objectContaining({
					error: expect.objectContaining({
						message: 'cleanup failed',
					}),
				}),
			);

			consoleWarnSpy.mockRestore();
		});

		/**
		 * Regression: multi-track MP4 must produce a properly mixed/encoded file
		 * via OfflineAudioContext instead of broken concatenated MP4 containers.
		 */
		it('merges MP4 multi-track recording into target format with all tracks mixed', async () => {
			useDesktopPlatform();

			mockSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				outputMode: 'single',
				recordingFormat: 'mp4',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			const mockMediaRecorders = installMultiTrackRecorders(2);

			(mockApp.vault.adapter.readBinary as jest.Mock).mockResolvedValue(
				new Uint8Array([1, 2, 3]).buffer,
			);

			await manager.startRecording();

			const chunk = new Blob([new Uint8Array([1, 2, 3])], {
				type: 'audio/mp4',
			});
			mockMediaRecorders.forEach((recorder) => {
				recorder.ondataavailable?.({ data: chunk } as BlobEvent);
			});

			await Promise.resolve();
			await manager.stopRecording({ untilSaved: true });

			// Must produce MP4 (properly mixed via OfflineAudioContext + offline encoding)
			expect(mockApp.vault.createBinary).toHaveBeenCalledWith(
				expect.stringMatching(/multitrack-.*\.mp4$/),
				expect.any(ArrayBuffer),
			);
			// OfflineAudioContext should have been used for mixing
			expect(global.OfflineAudioContext).toHaveBeenCalled();
		});

		/**
		 * Ensures that WAV output mode uses direct PCM capture on desktop
		 * and writes files with .wav extension assembled from PCM segments.
		 */
		it('converts to wav only when output format is wav', async () => {
			mockSettings = {
				...DEFAULT_SETTINGS,
				recordingFormat: 'wav',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			installMediaRecorder(undefined, (mime) => mime === 'audio/webm');

			stubAudioStreams();

			await manager.startRecording();

			// Simulate PCM chunk via captured callback
			const pcmData = new Int16Array([100, -100, 200, -200]).buffer;
			pcmChunkCallback()(pcmData);

			await Promise.resolve();
			await manager.stopRecording({ untilSaved: true });

			expect(
				jest.mocked(mockApp.vault.adapter.rename).mock.calls,
			).toEqual([
				[
					expect.stringMatching(TEMPORARY_NAME),
					expect.stringMatching(/\.wav$/),
				],
			]);
		});
	});

	describe('context-aware save location', () => {
		it('saves near active markdown file when enabled without subfolder', async () => {
			mockSettings = {
				...DEFAULT_SETTINGS,
				saveNearActiveFile: true,
				activeFileSubfolder: '',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);
			(mockApp.workspace.getActiveFile as jest.Mock).mockReturnValue(
				fileInFolder('Meetings/2026/Meeting Note.md'),
			);

			const mockMediaRecorder = makeMediaRecorderDouble();

			stubAudioStreams();

			await recordOneChunk(manager, mockMediaRecorder);

			expect(mockApp.vault.adapter.writeBinary).toHaveBeenCalledWith(
				expect.stringMatching(
					/^Meetings\/2026\/recording-Track1-.*-part1\.webm\.tmp$/,
				),
				expect.any(ArrayBuffer),
			);
		});

		it('creates active file subfolder and save recording there', async () => {
			mockSettings = {
				...DEFAULT_SETTINGS,
				saveNearActiveFile: true,
				activeFileSubfolder: 'Audio',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);
			(mockApp.workspace.getActiveFile as jest.Mock).mockReturnValue(
				fileInFolder('Meetings/2026/Meeting Note.md'),
			);

			const mockMediaRecorder = makeMediaRecorderDouble();

			stubAudioStreams();

			await recordOneChunk(manager, mockMediaRecorder);

			expect(mockApp.vault.createFolder).toHaveBeenCalledWith(
				'Meetings/2026/Audio',
			);
			expect(mockApp.vault.adapter.writeBinary).toHaveBeenCalledWith(
				expect.stringMatching(
					/^Meetings\/2026\/Audio\/recording-Track1-.*-part1\.webm\.tmp$/,
				),
				expect.any(ArrayBuffer),
			);
		});

		it('fallbacks to global save folder when near-active mode is disabled', async () => {
			mockSettings = {
				...DEFAULT_SETTINGS,
				saveFolder: 'Recordings',
				saveNearActiveFile: false,
				activeFileSubfolder: 'Audio',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);
			(mockApp.workspace.getActiveFile as jest.Mock).mockReturnValue(
				fileInFolder('Meetings/2026/Meeting Note.md'),
			);

			const mockMediaRecorder = makeMediaRecorderDouble();

			stubAudioStreams();

			await recordOneChunk(manager, mockMediaRecorder);

			expect(mockApp.vault.adapter.writeBinary).toHaveBeenCalledWith(
				expect.stringMatching(
					/^Recordings\/recording-Track1-.*-part1\.webm\.tmp$/,
				),
				expect.any(ArrayBuffer),
			);
		});
	});

	describe('linking the saved recording into the note', () => {
		it('embeds the link the vault generates for the saved file', async () => {
			const mockReplaceSelection = jest.fn();
			(
				mockApp.workspace.getActiveViewOfType as jest.Mock
			).mockReturnValue({
				getMode: () => 'source',
				editor: { replaceSelection: mockReplaceSelection },
			});

			const mockMediaRecorder = makeMediaRecorderDouble();

			stubAudioStreams();

			(mockApp.vault.adapter.readBinary as jest.Mock).mockResolvedValue(
				new Uint8Array([1, 2, 3]).buffer,
			);

			await recordOneChunk(manager, mockMediaRecorder);

			expect(mockReplaceSelection).toHaveBeenCalled();
			const insertedText = mockReplaceSelection.mock
				.calls[0][0] as string;
			expect(insertedText).not.toContain('/');
			expect(insertedText).toMatch(/^!\[\[recording-.*\]\]$/);
		});

		it('embeds the generated link for a file saved in a nested folder', async () => {
			mockSettings = {
				...DEFAULT_SETTINGS,
				saveNearActiveFile: true,
				activeFileSubfolder: 'Audio',
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);
			(mockApp.workspace.getActiveFile as jest.Mock).mockReturnValue(
				fileInFolder('Projects/Notes/Daily.md'),
			);

			const mockReplaceSelection = jest.fn();
			(
				mockApp.workspace.getActiveViewOfType as jest.Mock
			).mockReturnValue({
				getMode: () => 'source',
				editor: { replaceSelection: mockReplaceSelection },
			});

			const mockMediaRecorder = makeMediaRecorderDouble();

			stubAudioStreams();

			(mockApp.vault.adapter.readBinary as jest.Mock).mockResolvedValue(
				new Uint8Array([1, 2, 3]).buffer,
			);

			await recordOneChunk(manager, mockMediaRecorder);

			expect(mockReplaceSelection).toHaveBeenCalled();
			const insertedText = mockReplaceSelection.mock
				.calls[0][0] as string;
			expect(insertedText).not.toContain('Projects/');
			expect(insertedText).not.toContain('Audio/');
			expect(insertedText).toMatch(/^!\[\[recording-.*\]\]$/);
		});
	});

	describe('insertFileLinks with insertionContext', () => {
		let mockMediaRecorder: MockMediaRecorder;

		beforeEach(() => {
			mockMediaRecorder = makeMediaRecorderDouble();

			stubAudioStreams();

			(mockApp.vault.adapter.readBinary as jest.Mock).mockResolvedValue(
				new Uint8Array([1, 2, 3]).buffer,
			);
		});

		it('uses replaceSelection on active note when insertAtOriginalPosition is disabled', async () => {
			const mockReplaceSelection = jest.fn();
			(
				mockApp.workspace.getActiveViewOfType as jest.Mock
			).mockReturnValue({
				getMode: () => 'source',
				editor: { replaceSelection: mockReplaceSelection },
			});

			mockSettings = {
				...DEFAULT_SETTINGS,
				insertAtOriginalPosition: false,
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			await recordOneChunk(manager, mockMediaRecorder);

			expect(mockReplaceSelection).toHaveBeenCalled();
		});

		it('forwards the saved audio paths and note path to the post-save hook', async () => {
			// Regression: transcribe-on-save must receive the note the recording
			// links landed in, so an auto-transcription targets that note rather
			// than whatever file is active when the async job runs.
			const onRecordingSaved = jest.fn();
			(
				mockApp.workspace.getActiveViewOfType as jest.Mock
			).mockReturnValue({
				file: { path: 'Notes/active.md' },
				getMode: () => 'source',
				editor: { replaceSelection: jest.fn() },
			});

			mockSettings = {
				...DEFAULT_SETTINGS,
				insertAtOriginalPosition: false,
			};
			manager = new RecordingManager(
				mockApp,
				mockSettings,
				statusChangeCallback,
				makeFakeMarkerStore().store,
				undefined,
				onRecordingSaved,
			);

			await recordOneChunk(manager, mockMediaRecorder);

			expect(onRecordingSaved).toHaveBeenCalledTimes(1);
			const result = onRecordingSaved.mock.calls[0][0] as {
				audioPaths: string[];
				notePath: string | null;
				durationSeconds?: number;
			};
			expect(result.audioPaths.length).toBeGreaterThan(0);
			expect(result.notePath).toBe('Notes/active.md');
			expect(result.durationSeconds).toEqual(expect.any(Number));
		});

		// The hook is fire-and-forget: transcribe-on-save opening a dialog
		// that throws must not lose the recording that was already written.
		it('finishes the save when the post-save hook throws', async () => {
			const consoleErrorSpy = jest
				.spyOn(console, 'error')
				.mockImplementation(() => {});
			const onRecordingSaved = jest.fn(() => {
				throw new Error('the dialog would not open');
			});
			manager = new RecordingManager(
				mockApp,
				{ ...DEFAULT_SETTINGS, insertAtOriginalPosition: false },
				statusChangeCallback,
				makeFakeMarkerStore().store,
				undefined,
				onRecordingSaved,
			);

			await recordOneChunk(manager, mockMediaRecorder);

			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining('Post-save hook failed'),
				expect.any(Error),
			);
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
			expect(noticeMessages()).toContain('Recording stopped');
		});

		it('uses replaceRange at stored position when insertAtOriginalPosition is enabled', async () => {
			const mockReplaceRange = jest.fn();
			const mockGetCursor = jest.fn().mockReturnValue({ line: 5, ch: 3 });

			// Mock getActiveViewOfType to return a view with file and editor for capture
			(
				mockApp.workspace.getActiveViewOfType as jest.Mock
			).mockReturnValue({
				file: { path: 'Notes/my-note.md' },
				getMode: () => 'source',
				editor: {
					getCursor: mockGetCursor,
					replaceRange: mockReplaceRange,
					replaceSelection: jest.fn(),
				},
			});

			// Mock getLeavesOfType for finding the stored note
			const mockLeafView = {
				file: { path: 'Notes/my-note.md' },
				getMode: () => 'source',
				editor: {
					lastLine: () => 20,
					replaceRange: mockReplaceRange,
					replaceSelection: jest.fn(),
				},
			};
			// The production code narrows leaves with instanceof MarkdownView.
			Object.setPrototypeOf(mockLeafView, MarkdownView.prototype);
			(
				mockApp.workspace as unknown as Record<string, unknown>
			).getLeavesOfType = jest
				.fn()
				.mockReturnValue([{ view: mockLeafView }]);

			mockSettings = {
				...DEFAULT_SETTINGS,
				insertAtOriginalPosition: true,
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			await recordOneChunk(manager, mockMediaRecorder);

			expect(mockReplaceRange).toHaveBeenCalledWith(
				expect.stringMatching(/^!\[\[recording-.*\]\]\n$/),
				{ line: 6, ch: 0 },
			);
		});

		it('writes the stored note through the vault when it is no longer open', async () => {
			const mockReplaceSelection = jest.fn();
			const mockGetCursor = jest.fn().mockReturnValue({ line: 2, ch: 0 });

			// During capture, return a view with file and editor
			(
				mockApp.workspace.getActiveViewOfType as jest.Mock
			).mockReturnValue({
				file: { path: 'Notes/original.md' },
				getMode: () => 'source',
				editor: {
					getCursor: mockGetCursor,
					replaceSelection: mockReplaceSelection,
				},
			});

			// No matching leaf found
			(
				mockApp.workspace as unknown as Record<string, unknown>
			).getLeavesOfType = jest.fn().mockReturnValue([]);
			const process = jest.fn().mockResolvedValue('');
			Object.assign(mockApp.vault, {
				getFileByPath: (path: string) => ({ path }),
				process,
			});

			mockSettings = {
				...DEFAULT_SETTINGS,
				insertAtOriginalPosition: true,
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			await recordOneChunk(manager, mockMediaRecorder);

			// The link belongs in the note the recording was started in, not
			// in whichever one is active when the save ends.
			expect(process).toHaveBeenCalledWith(
				expect.objectContaining({ path: 'Notes/original.md' }),
				expect.any(Function),
			);
			expect(mockReplaceSelection).not.toHaveBeenCalled();
		});

		it('clears insertionContext after stopRecording', async () => {
			const mockGetCursor = jest.fn().mockReturnValue({ line: 0, ch: 0 });
			(
				mockApp.workspace.getActiveViewOfType as jest.Mock
			).mockReturnValue({
				file: { path: 'Notes/test.md' },
				getMode: () => 'source',
				editor: {
					getCursor: mockGetCursor,
					replaceSelection: jest.fn(),
				},
			});
			(
				mockApp.workspace as unknown as Record<string, unknown>
			).getLeavesOfType = jest.fn().mockReturnValue([]);

			mockSettings = {
				...DEFAULT_SETTINGS,
				insertAtOriginalPosition: true,
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			await manager.startRecording();
			await manager.stopRecording({ untilSaved: true });

			// Access private field to verify cleanup
			const context = (
				manager as unknown as { insertionContext: unknown }
			).insertionContext;
			expect(context).toBeNull();
		});
	});
});
