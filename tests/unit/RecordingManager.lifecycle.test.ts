/**
 * Unit tests for RecordingManager lifecycle behavior: construction,
 * status reporting, settings updates, start/stop/pause/resume
 * transitions, and error handling around start and stop.
 * @module tests/unit/RecordingManager.lifecycle.test
 */

import { RecordingManager } from 'src/recording/RecordingManager';
import { probeOfflineEncodingSupport } from 'src/audio/AudioEncoder';
import { RecordingStatus } from 'src/types';
import {
	IDLE_SAVE_STATE,
	type RecordingSaveState,
} from 'src/recording/RecordingSaveQueue';
import {
	DEFAULT_SETTINGS,
	type AudioRecorderSettings,
} from 'src/settings/settingsSchema';
import type { App } from 'obsidian';
import {
	createRecordingSut,
	installMediaRecorder,
	installRecordingMediaStubs,
	makeFakeMarkerStore,
	failNextPcmRecorderStop,
	makeMediaRecorderDouble,
	pcmRecorderDoubles,
	recordingManagerOver,
	stubAudioStreams,
	type MockMediaRecorder,
} from '../helpers/recordingManagerTestKit';
import { useDesktopPlatform } from '../helpers/platform';
import { at } from '../helpers/assertions';
import { deferred, flushMicrotasks, waitFor } from '../helpers/async';
import { noticeMessages } from '../mocks/obsidian';
import {
	getAudioStreams,
	stopAllStreams,
	missingCaptureIndexes,
	watchStreamEndings,
} from 'src/recording/AudioStreamHandler';

// Mock AudioStreamHandler
jest.mock('src/recording/AudioStreamHandler', () =>
	require('../mocks/modules/audioStreamHandler'),
);

// Mock AudioEncoder module to avoid mediabunny TextDecoder requirement.
// The async probe answers false: these suites exercise recording flows,
// so a format is recordable only when MediaRecorder supports it.
jest.mock('src/audio/AudioEncoder', () =>
	require('../mocks/modules/audioEncoder'),
);

// Mock WavEncoder
jest.mock('src/audio/WavEncoder', () => require('../mocks/modules/wavEncoder'));

// Mock PcmStreamRecorder
jest.mock('src/recording/PcmStreamRecorder', () =>
	require('../mocks/modules/pcmStreamRecorder'),
);

installRecordingMediaStubs();

/** What a stop pressed while another stop is still under way answers with. */
const STILL_STOPPING = 'The recording is still stopping.';

/** Puts the environment where a WAV session captures PCM directly. */
function pcmSession(): void {
	useDesktopPlatform();
	makeMediaRecorderDouble();
	stubAudioStreams();
}

/**
 * Installs a MediaRecorder that is running and refuses to stop, plus the
 * streams it captures from.
 * @returns The capture streams, for asserting they were released
 */
function recorderThatWillNotStop(): MediaStream[] {
	makeMediaRecorderDouble({
		state: 'recording',
		stop: jest.fn(() => {
			throw new Error('InvalidStateError');
		}),
	});
	return stubAudioStreams();
}

/**
 * Makes the workspace throw when the manager reads the cursor position, the
 * last thing a start does after the recorders are already running.
 * @param app - The app double the manager was built over
 */
function failTheWorkspace(app: App): void {
	(app.workspace.getActiveViewOfType as jest.Mock).mockImplementation(() => {
		throw new Error('the workspace is gone');
	});
}

describe('RecordingManager', () => {
	let manager: RecordingManager;
	let mockApp: App;
	let mockSettings: AudioRecorderSettings;
	let statusChangeCallback: jest.Mock;
	let saveChangeCallback: jest.Mock;
	let consoleErrorSpy: jest.SpyInstance;

	beforeEach(() => {
		consoleErrorSpy = jest.spyOn(console, 'error').mockImplementation();
		({
			manager,
			app: mockApp,
			settings: mockSettings,
			onStatusChange: statusChangeCallback,
			onSaveChange: saveChangeCallback,
		} = createRecordingSut());
	});

	describe('constructor', () => {
		it('initializes with idle status', () => {
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('stores the status change callback', () => {
			expect(statusChangeCallback).not.toHaveBeenCalled();
		});
	});

	describe('getStatus', () => {
		it('returns Idle initially', () => {
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});
	});

	describe('updateSettings', () => {
		it('updates settings reference', () => {
			const newSettings: AudioRecorderSettings = {
				...DEFAULT_SETTINGS,
				filePrefix: 'new-prefix',
			};

			manager.updateSettings(newSettings);

			// Settings are private, but we can verify through behavior
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});
	});

	describe('toggleRecording', () => {
		beforeEach(() => {
			// Mock MediaRecorder
			makeMediaRecorderDouble();

			// Mock getAudioStreams
			stubAudioStreams();
		});

		it('starts recording when idle', async () => {
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);

			await manager.toggleRecording();

			expect(manager.getStatus()).toBe(RecordingStatus.Recording);
			expect(statusChangeCallback).toHaveBeenCalledWith(
				RecordingStatus.Recording,
			);
		});

		it('stops recording when recording', async () => {
			// First start
			await manager.toggleRecording();
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);

			// Then stop
			await manager.toggleRecording();
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('answers with the reason a start was refused', async () => {
			// The command line prints this answer; a toggle that swallowed it
			// would leave a script reading an idle status as success.
			const refused = new RecordingManager(
				mockApp,
				mockSettings,
				statusChangeCallback,
				makeFakeMarkerStore().store,
				undefined,
				undefined,
				undefined,
				() => 'A quick note is using the microphone.',
			);

			await expect(refused.toggleRecording()).resolves.toBe(
				'A quick note is using the microphone.',
			);
			expect(refused.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('answers null once a start or a stop completed', async () => {
			await expect(manager.toggleRecording()).resolves.toBeNull();
			await expect(manager.toggleRecording()).resolves.toBeNull();
		});

		// A long save runs for minutes, and a press meanwhile used to be
		// refused. The next meeting starts from that press instead.
		it('starts a new recording while the last one is still being saved', async () => {
			let pressDuringSave: Promise<string | null> | null = null;
			saveChangeCallback.mockImplementation(
				(saves: RecordingSaveState) => {
					if (
						saves.status === RecordingStatus.Saving &&
						!pressDuringSave
					) {
						pressDuringSave = manager.toggleRecording();
					}
				},
			);
			await manager.toggleRecording();

			await manager.toggleRecording();

			await expect(pressDuringSave).resolves.toBeNull();
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);
		});

		// Until the recorders have delivered their last data the status is
		// still Recording, and a stop waiting on a part rotation that
		// transcodes the finished part stays there for as long as that takes.
		it('says the recording is still stopping for a press before it stopped', async () => {
			await manager.toggleRecording();
			const stopping = manager.stopRecording({ untilSaved: true });
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);

			const second = await manager.toggleRecording();
			await stopping;

			expect(second).toBe(STILL_STOPPING);
			expect(noticeMessages()).toContain(STILL_STOPPING);
		});
	});

	// The save of a long recording takes minutes and reads only the files the
	// recorders wrote. A microphone held open through it was there for a
	// quick note to open a second time on top of the mix and the encode.
	it('releases the microphone before the save begins', async () => {
		makeMediaRecorderDouble();
		const streams = stubAudioStreams();
		let releasedBeforeSave: boolean | null = null;
		saveChangeCallback.mockImplementation((saves: RecordingSaveState) => {
			if (
				saves.status === RecordingStatus.Saving &&
				releasedBeforeSave === null
			) {
				releasedBeforeSave = jest
					.mocked(stopAllStreams)
					.mock.calls.some(([released]) => released === streams);
			}
		});
		await manager.startRecording();
		jest.mocked(stopAllStreams).mockClear();

		await manager.stopRecording({ untilSaved: true });

		expect(releasedBeforeSave).toBe(true);
		expect(manager.getStatus()).toBe(RecordingStatus.Idle);
	});

	describe('togglePauseResume', () => {
		let mockMediaRecorder: MockMediaRecorder;

		beforeEach(() => {
			mockMediaRecorder = makeMediaRecorderDouble();

			stubAudioStreams();
		});

		it('does nothing when idle', () => {
			manager.togglePauseResume();

			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
			expect(mockMediaRecorder.pause).not.toHaveBeenCalled();
		});

		it('pauses when recording', async () => {
			await manager.toggleRecording();
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);

			manager.togglePauseResume();

			expect(manager.getStatus()).toBe(RecordingStatus.Paused);
			expect(statusChangeCallback).toHaveBeenCalledWith(
				RecordingStatus.Paused,
			);
		});

		it('resumes when paused', async () => {
			await manager.toggleRecording();
			manager.togglePauseResume(); // Pause
			expect(manager.getStatus()).toBe(RecordingStatus.Paused);

			manager.togglePauseResume(); // Resume

			expect(manager.getStatus()).toBe(RecordingStatus.Recording);
			expect(statusChangeCallback).toHaveBeenCalledWith(
				RecordingStatus.Recording,
			);
		});

		it('tells the user which way the recording just went', async () => {
			await manager.toggleRecording();

			manager.togglePauseResume();
			manager.togglePauseResume();

			expect(noticeMessages()).toEqual(
				expect.arrayContaining([
					'Recording paused',
					'Recording resumed',
				]),
			);
		});

		it('says there is nothing to pause when nothing is recording', () => {
			manager.togglePauseResume();

			expect(noticeMessages()).toContain(
				'No active recording to pause or resume',
			);
		});
	});

	// WAV is captured straight from an AudioWorklet rather than through a
	// MediaRecorder, so pause and resume have to reach a different set of
	// recorders entirely. Reaching the wrong ones leaves a paused session
	// still writing samples to disk.
	describe('togglePauseResume on a WAV recording, which captures PCM', () => {
		let mockMediaRecorder: MockMediaRecorder;

		beforeEach(() => {
			useDesktopPlatform();
			mockMediaRecorder = makeMediaRecorderDouble();
			stubAudioStreams({ count: 2 });
			({
				manager,
				app: mockApp,
				settings: mockSettings,
				onStatusChange: statusChangeCallback,
			} = createRecordingSut({ settings: { recordingFormat: 'wav' } }));
		});

		it('pauses every PCM recorder of the session', async () => {
			await manager.startRecording();

			manager.togglePauseResume();

			const recorders = pcmRecorderDoubles();
			expect(recorders).toHaveLength(2);
			for (const recorder of recorders) {
				expect(recorder.pause).toHaveBeenCalledTimes(1);
			}
			expect(manager.getStatus()).toBe(RecordingStatus.Paused);
		});

		it('resumes every PCM recorder of the session', async () => {
			await manager.startRecording();

			manager.togglePauseResume();
			manager.togglePauseResume();

			for (const recorder of pcmRecorderDoubles()) {
				expect(recorder.resume).toHaveBeenCalledTimes(1);
			}
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);
		});

		it('leaves the MediaRecorder path alone, which this session never built', async () => {
			await manager.startRecording();

			manager.togglePauseResume();

			expect(mockMediaRecorder.pause).not.toHaveBeenCalled();
			expect(global.MediaRecorder).not.toHaveBeenCalled();
		});
	});

	describe('stopMediaRecorder watchdog', () => {
		afterEach(() => {
			jest.useRealTimers();
		});

		it('finishes stopping when the stop event never fires', async () => {
			useDesktopPlatform();

			// Recorder whose stop event never arrives (dead audio subsystem)
			makeMediaRecorderDouble({
				state: 'recording',
				stopFiresImmediately: false,
			});

			stubAudioStreams();

			await manager.startRecording();

			jest.useFakeTimers();
			const stopPromise = manager.stopRecording({ untilSaved: true });
			await jest.advanceTimersByTimeAsync(5000);
			await stopPromise;

			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining('stop event did not arrive'),
			);
		});

		it('resolves when stop() throws on a racing recorder', async () => {
			useDesktopPlatform();

			makeMediaRecorderDouble({
				state: 'recording',
				stopFiresImmediately: false,
				stop: jest.fn(() => {
					throw new Error('InvalidStateError');
				}),
			});

			stubAudioStreams();

			await manager.startRecording();
			await manager.stopRecording({ untilSaved: true });

			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});
	});

	describe('cleanup', () => {
		it('resets all internal state', () => {
			manager.cleanup();

			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('stops all streams', () => {
			manager.cleanup();

			expect(jest.mocked(stopAllStreams)).toHaveBeenCalled();
		});

		// Unload runs while the app is closing: whatever a recorder does on
		// the way out, the microphone still has to be handed back, or the
		// device stays busy until the OS notices the process is gone.
		it('releases the microphone even when a recorder refuses to stop', async () => {
			const streams = recorderThatWillNotStop();

			await manager.startRecording();
			manager.cleanup();

			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining('Failed to stop recorder on unload'),
				expect.any(Error),
			);
			expect(jest.mocked(stopAllStreams)).toHaveBeenCalledWith(streams);
		});

		// A recorder that already stopped itself must not be stopped again:
		// MediaRecorder throws InvalidStateError for that, which would abort
		// the rest of the unload.
		it('leaves a recorder that already stopped alone', async () => {
			const recorder = makeMediaRecorderDouble({ state: 'inactive' });
			stubAudioStreams();

			await manager.startRecording();
			manager.cleanup();

			expect(recorder.stop).not.toHaveBeenCalled();
			expect(consoleErrorSpy).not.toHaveBeenCalled();
		});

		it.each([
			['access is granted', true],
			['access is refused', false],
		])(
			'gives back a start still waiting for the microphone once %s',
			async (_case, granted) => {
				const recorder = makeMediaRecorderDouble();
				const streams = stubAudioStreams();
				const opened = await getAudioStreams(mockSettings);
				const answer = deferred<typeof opened>();

				jest.mocked(getAudioStreams).mockReturnValue(
					granted
						? answer.promise
						: answer.promise.then(() =>
								Promise.reject(new Error('Permission denied')),
							),
				);

				const started = manager.startRecording();
				await flushMicrotasks();

				manager.cleanup();
				jest.mocked(stopAllStreams).mockClear();
				answer.resolve(opened);

				await expect(started).resolves.toContain('turned off');
				expect(jest.mocked(stopAllStreams)).toHaveBeenCalledWith(
					granted ? streams : [],
				);
				expect(recorder.start).not.toHaveBeenCalled();
				expect(manager.getStatus()).toBe(RecordingStatus.Idle);
				expect(noticeMessages()).toEqual([]);
			},
		);

		it('gives back a start that was building its recorders', async () => {
			const recorder = makeMediaRecorderDouble();
			stubAudioStreams();
			recorder.start.mockImplementation(() => {
				manager.cleanup();
			});

			await expect(manager.startRecording()).resolves.toContain(
				'turned off',
			);

			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
			expect(noticeMessages()).toEqual([]);
		});

		it('opens no microphone for a start asked for after it', async () => {
			manager.cleanup();

			await manager.startRecording();

			expect(jest.mocked(getAudioStreams)).not.toHaveBeenCalled();
		});

		it('reports a PCM recorder that would not release on unload', async () => {
			pcmSession();
			({ manager } = createRecordingSut({
				settings: { recordingFormat: 'wav' },
			}));

			await manager.startRecording();
			at(pcmRecorderDoubles(), 0).stop.mockRejectedValue(
				new Error('worklet gone'),
			);
			manager.cleanup();
			await flushMicrotasks();

			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining(
					'Failed to release PCM recorder on unload',
				),
				expect.any(Error),
			);
		});
	});

	// A start that fails partway has already taken the microphone and may
	// have built recorders; leaving either behind is what makes the next
	// attempt fail too, so the release runs whatever the teardown throws.
	describe('a start that fails after the recorders exist', () => {
		it('releases the microphone when a recorder refuses to stop', async () => {
			const streams = recorderThatWillNotStop();
			({ manager, app: mockApp } = createRecordingSut({
				settings: { insertAtOriginalPosition: true },
			}));
			failTheWorkspace(mockApp);

			await manager.startRecording();

			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining(
					'Failed to stop recorder after start failure',
				),
				expect.any(Error),
			);
			expect(jest.mocked(stopAllStreams)).toHaveBeenCalledWith(streams);
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('leaves a recorder that already stopped alone', async () => {
			const recorder = makeMediaRecorderDouble({ state: 'inactive' });
			stubAudioStreams();
			({ manager, app: mockApp } = createRecordingSut({
				settings: { insertAtOriginalPosition: true },
			}));
			failTheWorkspace(mockApp);

			await manager.startRecording();

			expect(recorder.stop).not.toHaveBeenCalled();
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('reports a PCM recorder that would not release', async () => {
			pcmSession();
			({ manager, app: mockApp } = createRecordingSut({
				settings: {
					recordingFormat: 'wav',
					insertAtOriginalPosition: true,
				},
			}));
			failTheWorkspace(mockApp);
			failNextPcmRecorderStop(new Error('worklet gone'));

			await manager.startRecording();
			await flushMicrotasks();

			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining(
					'Failed to release PCM recorder after start failure',
				),
				expect.any(Error),
			);
		});
	});

	// MediaRecorder reports a capture failure through its own error event
	// rather than by rejecting anything the manager awaited, so this is the
	// only place a mid-session hardware fault can be noticed at all.
	describe('a recorder that reports an error mid-session', () => {
		it('tells the user and leaves the session running to be stopped', async () => {
			const recorder = makeMediaRecorderDouble();
			stubAudioStreams();

			await manager.startRecording();
			recorder.onerror?.(new Event('error'));

			expect(consoleErrorSpy).toHaveBeenCalledWith(
				expect.stringContaining('Recorder error'),
				expect.any(Event),
			);
			expect(noticeMessages()).toContain(
				'Recording error occurred. Check console for details.',
			);
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);
		});
	});

	describe('stopRecording error recovery', () => {
		let mockStopTrack: jest.Mock;

		beforeEach(() => {
			mockStopTrack = jest.fn();

			makeMediaRecorderDouble();

			stubAudioStreams({ stopTrack: mockStopTrack });
		});

		it('resets status to Idle even when save fails', async () => {
			// Start recording first
			await manager.startRecording();
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);

			// Mock vault to throw error during save
			jest.mocked(mockApp.vault.adapter.rename).mockRejectedValue(
				new Error('Save failed'),
			);

			// Stop recording - should recover
			await manager.stopRecording({ untilSaved: true });

			// Status should be Idle despite error
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
			expect(statusChangeCallback).toHaveBeenLastCalledWith(
				RecordingStatus.Idle,
			);
		});

		// The message is what the Notice shows, so a thrown string (or
		// anything else that is not an Error) has to read as a sentence
		// rather than as "[object Object]".
		// A worklet teardown can reject with anything at all, and the Notice
		// shows the message: an unwrapped value has to read as a sentence
		// rather than as "[object Object]".
		it('names a stop failure that threw something other than an Error', async () => {
			pcmSession();
			({ manager } = createRecordingSut({
				settings: { recordingFormat: 'wav' },
			}));
			failNextPcmRecorderStop('the audio device went away');

			await manager.startRecording();
			await manager.stopRecording({ untilSaved: true });

			expect(noticeMessages()).toContain(
				'Error stopping recording: the audio device went away',
			);
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('stops streams even when save fails', async () => {
			await manager.startRecording();

			// Mock vault to throw error during save
			jest.mocked(mockApp.vault.adapter.rename).mockRejectedValue(
				new Error('Save failed'),
			);

			await manager.stopRecording({ untilSaved: true });

			// Streams should still be stopped
			expect(jest.mocked(stopAllStreams)).toHaveBeenCalled();
		});

		it('clears all arrays after stop', async () => {
			await manager.startRecording();
			await manager.stopRecording({ untilSaved: true });

			// Internal state should be cleared - verify by starting a new recording
			// If arrays weren't cleared, this would have stale data
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('answers with nothing once a start and a stop have both gone through', async () => {
			expect(await manager.startRecording()).toBeNull();
			expect(
				await manager.stopRecording({ untilSaved: true }),
			).toBeNull();
		});

		// The mobile banner and the status-bar Stop button call stopRecording
		// directly and drop its answer, so the notice is all a press there shows.
		it('tells the user a stop is already under way rather than stopping twice', async () => {
			await manager.startRecording();
			const [first, second] = await Promise.all([
				manager.stopRecording({ untilSaved: true }),
				manager.stopRecording({ untilSaved: true }),
			]);

			// One of the two did the stop; the other found it in flight and
			// says so instead of reporting a stop it did not make.
			expect([first, second]).toContain(null);
			expect([first, second]).toContain(STILL_STOPPING);
			expect(noticeMessages()).toContain(STILL_STOPPING);
		});
	});

	describe('startRecording error handling', () => {
		it('configures MediaRecorder with bitrate from settings', async () => {
			mockSettings = {
				...DEFAULT_SETTINGS,
				bitrate: 192000,
			};
			manager = recordingManagerOver(
				mockApp,
				mockSettings,
				statusChangeCallback,
			);

			makeMediaRecorderDouble();

			stubAudioStreams();

			await manager.startRecording();

			expect(global.MediaRecorder).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({
					audioBitsPerSecond: 192000,
				}),
			);
		});

		it('records M4A through the container type the platform agreed to', async () => {
			// Windows profile: MediaRecorder answers no to audio/m4a and yes
			// to audio/mp4, and an M4A file is an MP4 container by another
			// name. The resolver knew that; the manager rebuilt the type from
			// the format name and the constructor refused it.
			const mockMediaRecorder = makeMediaRecorderDouble();
			const ctor = installMediaRecorder(
				mockMediaRecorder,
				(type) => type === 'audio/mp4' || type === 'audio/webm',
			);
			mockSettings.recordingFormat = 'm4a';
			stubAudioStreams();

			const failure = await manager.startRecording();

			expect(failure).toBeNull();
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);
			expect(ctor).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ mimeType: 'audio/mp4' }),
			);
			await manager.stopRecording({ untilSaved: true });
		});

		it('falls back to a recordable format when the configured one is unsupported', async () => {
			// iOS profile: only audio/mp4 is recordable and no offline
			// encoder works - the configured webm cannot be produced, so
			// the session records mp4 instead and tells the user
			const mockMediaRecorder = makeMediaRecorderDouble();
			installMediaRecorder(
				mockMediaRecorder,
				(type) => type === 'audio/mp4',
			);
			jest.mocked(probeOfflineEncodingSupport).mockResolvedValue(false);
			stubAudioStreams();

			await manager.startRecording();

			expect(manager.getStatus()).toBe(RecordingStatus.Recording);
			expect(global.MediaRecorder).toHaveBeenCalledWith(
				expect.anything(),
				expect.objectContaining({ mimeType: 'audio/mp4' }),
			);
			expect(
				noticeMessages().some((message) =>
					message.includes('Recording in MP4 instead'),
				),
			).toBe(true);

			await manager.stopRecording({ untilSaved: true });
		});

		it('stays idle when no format can be recorded at all', async () => {
			// No MediaRecorder format, no offline encoder, and no
			// AudioContext for PCM capture: there is nothing to fall
			// back to, so the start fails with a clear error
			(global as Record<string, unknown>).MediaRecorder = {
				isTypeSupported: jest.fn().mockReturnValue(false),
			};
			const savedAudioContext = (global as Record<string, unknown>)
				.AudioContext;
			delete (global as Record<string, unknown>).AudioContext;
			try {
				await manager.startRecording();

				expect(manager.getStatus()).toBe(RecordingStatus.Idle);
			} finally {
				(global as Record<string, unknown>).AudioContext =
					savedAudioContext;
			}
		});

		it('handles stream acquisition error', async () => {
			(global as Record<string, unknown>).MediaRecorder = {
				isTypeSupported: jest.fn().mockReturnValue(true),
			};

			jest.mocked(getAudioStreams).mockRejectedValue(
				new Error('Permission denied'),
			);

			await manager.startRecording();

			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('answers with the reason it did not start', async () => {
			// The Notice reaches whoever is looking at Obsidian; a caller with
			// nobody in front of it - the command line - reads this instead of
			// a status that never moved.
			(global as Record<string, unknown>).MediaRecorder = {
				isTypeSupported: jest.fn().mockReturnValue(true),
			};
			jest.mocked(getAudioStreams).mockRejectedValue(
				new DOMException('Denied', 'NotAllowedError'),
			);

			const failure = await manager.startRecording();

			expect(failure).not.toBeNull();
			expect(noticeMessages()).toContain(failure);
		});
	});

	describe('lifecycle transitions', () => {
		beforeEach(() => {
			makeMediaRecorderDouble();

			stubAudioStreams();
		});

		it('follows full lifecycle: idle -> recording -> paused -> recording -> idle', async () => {
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);

			// Start recording
			await manager.toggleRecording();
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);

			// Pause
			manager.togglePauseResume();
			expect(manager.getStatus()).toBe(RecordingStatus.Paused);

			// Resume
			manager.togglePauseResume();
			expect(manager.getStatus()).toBe(RecordingStatus.Recording);

			// Stop
			await manager.toggleRecording();
			expect(manager.getStatus()).toBe(RecordingStatus.Idle);
		});

		it('calls onStatusChange for each transition', async () => {
			await manager.toggleRecording();
			manager.togglePauseResume();
			manager.togglePauseResume();
			await manager.stopRecording({ untilSaved: true });

			// The capture goes idle at the hand-over, and its save reports its
			// progress through the queue instead.
			expect(
				statusChangeCallback.mock.calls.map(([status]) => status),
			).toEqual([
				RecordingStatus.Recording,
				RecordingStatus.Paused,
				RecordingStatus.Recording,
				RecordingStatus.Idle,
			]);
			expect(saveChangeCallback).toHaveBeenCalledWith(
				expect.objectContaining({
					status: RecordingStatus.Saving,
					progress: expect.objectContaining({ percent: 0 }),
				}),
			);
			expect(saveChangeCallback).toHaveBeenLastCalledWith(
				IDLE_SAVE_STATE,
			);
		});
	});
});

// The input going away used to be outside the session's model entirely: the
// status stayed Recording, the clock kept counting, and silence went to disk
// until the user opened the finished file. The session now says what happened
// the moment it happens and finalizes what it already has.
describe('an input device that disappears mid-session', () => {
	/**
	 * Ends the given capture stream, the way the platform does when its
	 * device goes away.
	 * @param streamIndex - Which of the session's streams to end
	 */
	function endStream(streamIndex: number): void {
		at(jest.mocked(watchStreamEndings).mock.calls, 0)[1](streamIndex);
	}

	beforeEach(() => {
		useDesktopPlatform();
		jest.spyOn(console, 'error').mockImplementation();
	});
	/**
	 * Starts a session over the given number of capture streams.
	 * @param streams - How many inputs the session records from
	 * @param settings - What this test needs different from the defaults
	 * @returns The manager and its collaborators, already recording
	 */
	async function startedSession(
		streams = 1,
		settings: Partial<AudioRecorderSettings> = {},
	): Promise<ReturnType<typeof createRecordingSut>> {
		makeMediaRecorderDouble();
		stubAudioStreams({ count: streams });
		const sut = createRecordingSut({ settings });
		await sut.manager.startRecording();
		return sut;
	}

	/**
	 * Installs a device list the test can announce a change on, which is the
	 * other signal a lost input arrives by.
	 * @returns The listeners the watcher attached, in order
	 */
	function watchDeviceList(): (() => void)[] {
		const listeners: (() => void)[] = [];
		Object.defineProperty(navigator, 'mediaDevices', {
			value: {
				addEventListener: (_event: string, handler: () => void) => {
					listeners.push(handler);
				},
				removeEventListener: jest.fn(),
			},
			configurable: true,
		});
		return listeners;
	}

	/**
	 * Makes the next device check report the given stream's input as gone, and
	 * only the next one: the mocked module keeps its implementation between
	 * tests, and an answer left behind would end the next session on sight.
	 * @param streamIndex - Which of the session's streams lost its device
	 */
	function loseTheSelectedDevice(streamIndex = 0): void {
		jest.mocked(missingCaptureIndexes).mockResolvedValueOnce([streamIndex]);
	}

	/**
	 * Waits for an interrupted session to finish saving.
	 * @param sut - The manager under test and its collaborators
	 */
	async function untilSaved(sut: {
		manager: Pick<RecordingManager, 'getStatus' | 'getSaveState'>;
	}): Promise<void> {
		await waitFor(
			() =>
				sut.manager.getStatus() === RecordingStatus.Idle &&
				sut.manager.getSaveState() === IDLE_SAVE_STATE,
			{ message: 'the interrupted session to finish saving' },
		);
	}

	// Whether the session was capturing or paused when the input went, the
	// loss is announced and what was already captured is finalized. A paused
	// session has folded its active span in, so folding it again would count
	// the time twice.
	it.each([
		{ name: 'a capturing session', pause: false },
		{ name: 'a paused session', pause: true },
	])('finalizes $name when its only input is lost', async ({ pause }) => {
		const sut = await startedSession();
		if (pause) {
			sut.manager.togglePauseResume();
		}

		endStream(0);
		await untilSaved(sut);

		expect(sut.onStatusChange).toHaveBeenCalledWith(
			RecordingStatus.Interrupted,
		);
		expect(noticeMessages().join(' ')).toContain('was disconnected');
	});

	// The reason a save is running holds for as long as the save does. The
	// finalizer's first progress line used to report an ordinary Saving over
	// it, putting the recorder back into the state a stop the user pressed
	// leaves it in, with the reason nowhere but a Notice already dismissed.
	it('stays interrupted for the whole save, carrying its progress', async () => {
		const sut = await startedSession();

		endStream(0);
		await untilSaved(sut);

		const reported = sut.onSaveChange.mock.calls.map(
			([saves]) => (saves as RecordingSaveState).status,
		);
		expect(reported).not.toContain(RecordingStatus.Saving);
		expect(sut.onSaveChange).toHaveBeenCalledWith(
			expect.objectContaining({
				status: RecordingStatus.Interrupted,
				progress: expect.objectContaining({ percent: 100 }),
			}),
		);
	});

	// The watch belongs to the capture, and a stop the user pressed is where
	// the capture ends. Kept alive for the save that follows it, the watch
	// still held live tracks and a device listener, so an input unplugged
	// while the file was being written was read as the reason the recording
	// had ended: the save relabelled itself Input lost and announced a
	// disconnection nobody had suffered.
	it('says nothing about an input lost during a stop the user asked for', async () => {
		const sut = await startedSession();

		const stopped = sut.manager.stopRecording({ untilSaved: true });
		endStream(0);
		await stopped;

		expect(
			sut.onStatusChange.mock.calls.map(([status]) => status),
		).not.toContain(RecordingStatus.Interrupted);
		expect(noticeMessages().join(' ')).not.toContain('was disconnected');
	});

	it('names the lost input rather than reporting a generic failure', async () => {
		await startedSession(1, { useSourceNamesForTracks: false });

		endStream(0);
		await flushMicrotasks();

		expect(noticeMessages().join(' ')).toContain('Track1');
	});

	// Losing one interface of a multi-track session must not throw away the
	// tracks that are still capturing; the user is told which one went.
	it('keeps the other tracks recording when one of several is lost', async () => {
		const sut = await startedSession(3, {
			enableMultiTrack: true,
			useSourceNamesForTracks: false,
		});

		endStream(1);
		await flushMicrotasks();

		expect(sut.manager.getStatus()).toBe(RecordingStatus.Recording);
		expect(noticeMessages().join(' ')).toContain('Track2');
	});

	it('finalizes once the last of several tracks is lost', async () => {
		const sut = await startedSession(2, { enableMultiTrack: true });

		endStream(0);
		endStream(1);
		await untilSaved(sut);

		// Losing the last live track ends the session, and it passes through
		// the interrupted state on the way rather than looking like a stop the
		// user asked for.
		expect(sut.onStatusChange).toHaveBeenCalledWith(
			RecordingStatus.Interrupted,
		);
	});

	// A granted capture of this machine's own output is revoked or switched
	// off. Calling that a disconnected device sends the user to their cables.
	it('says what ended when the system audio capture is the track that went', async () => {
		makeMediaRecorderDouble();
		stubAudioStreams({
			count: 1,
			trackOrder: [
				{
					trackNumber: 1,
					deviceId: '',
					channelMode: 'source',
					kind: 'system-audio',
				},
			],
		});
		const sut = createRecordingSut({
			settings: { enableMultiTrack: true },
		});
		await sut.manager.startRecording();

		endStream(0);
		await untilSaved(sut);

		const said = noticeMessages().join(' ');

		expect(said).toContain("the capture of this computer's output ended");
		expect(said).not.toContain('was disconnected');
		// The name standing in for the device such a track has not got is
		// either "SystemAudio" or "TrackN", and quoting either of them said
		// nothing the sentence had not already said.
		expect(said).not.toContain('"SystemAudio"');
	});

	// The name is read out of the session's targets by the stream's index, and
	// the compiler will not take that read as certain. What the fallback is
	// for is a sentence rather than "undefined" if the watcher ever names a
	// stream this session has no target for.
	it('names the input generically when it has no target for the stream', async () => {
		const sut = await startedSession();

		endStream(3);
		await untilSaved(sut);

		expect(noticeMessages().join(' ')).toContain(
			'the input device "the input device" was disconnected',
		);
	});

	// A device that vanishes after the session already stopped has nothing to
	// interrupt, and a second Notice would report a thing that did not happen.
	it('says nothing when a stream ends after the session already stopped', async () => {
		const sut = await startedSession();
		await sut.manager.stopRecording({ untilSaved: true });
		const before = noticeMessages().length;

		endStream(0);
		await flushMicrotasks();

		expect(noticeMessages()).toHaveLength(before);
	});

	// The other half of the watch: some platforms end the track, and some only
	// say the device list moved. A session whose configured input is no longer
	// in that list has lost it whichever way it was told, and is told so in
	// the same words either way.
	it('finalizes when the device list loses the selected input', async () => {
		const listeners = watchDeviceList();
		const sut = await startedSession();
		loseTheSelectedDevice();

		at(listeners, 0)();
		await untilSaved(sut);

		expect(noticeMessages().join(' ')).toContain('was disconnected');
	});

	// The two signals used to answer differently: a track ending cost that
	// track, and the same loss seen through the device list ended the whole
	// session. Whichever fired first decided, so a multi-track rig could lose
	// an interview to one interface being unplugged.
	it('keeps the other tracks when the device list loses one of them', async () => {
		const listeners = watchDeviceList();
		const sut = await startedSession(3, {
			enableMultiTrack: true,
			useSourceNamesForTracks: false,
		});
		loseTheSelectedDevice(1);

		at(listeners, 0)();
		await flushMicrotasks();

		expect(sut.manager.getStatus()).toBe(RecordingStatus.Recording);
		expect(noticeMessages().join(' ')).toContain('Track2');
	});

	// A check that could not run says nothing about the devices, and
	// enumerateDevices rejects for reasons of its own.
	it('records on when the device check itself fails', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		const listeners = watchDeviceList();
		const sut = await startedSession();
		jest.mocked(missingCaptureIndexes).mockRejectedValueOnce(
			new Error('enumeration failed'),
		);

		at(listeners, 0)();
		await flushMicrotasks();

		expect(sut.manager.getStatus()).toBe(RecordingStatus.Recording);
	});

	// One disconnection can be reported twice: the track ends and the device
	// list changes. The second report finds a session that is already
	// finalizing and has to leave it alone, or the user is told twice and the
	// stop is asked for twice.
	it('answers the second report of one loss with silence', async () => {
		const listeners = watchDeviceList();
		const sut = await startedSession();
		loseTheSelectedDevice();

		endStream(0);
		at(listeners, 0)();
		await untilSaved(sut);

		expect(
			noticeMessages().filter((message) =>
				message.includes('was disconnected'),
			),
		).toHaveLength(1);
	});

	// A session is watched from the moment it is recording, because a loss is
	// answered by finalizing one and there is nothing to finalize before then.
	// A start that never got there leaves nothing subscribed at all.
	it('attaches no capture watch when the start fails', async () => {
		recorderThatWillNotStop();
		const sut = createRecordingSut({
			settings: { insertAtOriginalPosition: true },
		});
		failTheWorkspace(sut.app);

		await sut.manager.startRecording();

		expect(jest.mocked(watchStreamEndings)).not.toHaveBeenCalled();
	});

	// The window the ordering above opens, and the reason the watch reads the
	// state of the tracks as well as subscribing to their events: an input
	// pulled out while the recorders were being built ends its track before
	// anything is listening, and that event does not come again. The session
	// used to run on with a dead microphone and a lit indicator.
	it('reports an input that was already gone before the session was ready', async () => {
		makeMediaRecorderDouble();
		stubAudioStreams({ trackState: 'ended' });
		const sut = createRecordingSut({});

		await sut.manager.startRecording();
		await untilSaved(sut);

		expect(sut.onStatusChange).toHaveBeenCalledWith(
			RecordingStatus.Interrupted,
		);
	});
});
