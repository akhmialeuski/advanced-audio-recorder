/**
 * A phone sending the app to the background while it records, driven through
 * the real RecordingManager, journal and recovery over one in-memory vault.
 * The system may end the app there without another word, so what was captured
 * by then has to be on disk, and the recording has to go on when it does not.
 * @module tests/unit/recordingInBackground.test
 */

import { App } from 'obsidian';
import { watchAppBackground } from 'src/obsidian/appBackground';
import { RecordingStatus } from 'src/types';
import { leaveApp, returnToApp } from '../helpers/appBackground';
import { at } from '../helpers/assertions';
import { deferred, waitFor } from '../helpers/async';
import {
	recoverNextLaunch,
	startCrashRig,
	type CrashRig,
} from '../helpers/crashRig';
import { internalsOf } from '../helpers/doubles';
import { mockPluginHost } from '../helpers/obsidianMock';
import { useDesktopPlatform, useMobilePlatform } from '../helpers/platform';
import { installRecordingMediaStubs } from '../helpers/recordingManagerTestKit';

jest.mock('src/recording/AudioStreamHandler', () =>
	require('../mocks/modules/audioStreamHandler'),
);
jest.mock('src/audio/AudioEncoder', () =>
	require('../mocks/modules/audioEncoder'),
);

installRecordingMediaStubs();

/**
 * Starts a recording wired to the app's background the way the plugin does.
 * @returns The rig
 */
async function startWatchedRig(): Promise<CrashRig> {
	const rig = await startCrashRig();
	watchAppBackground(mockPluginHost(new App()), {
		onLeave: () => {
			rig.manager.secureForBackground();
		},
		onReturn: () => {
			rig.manager.checkAfterBackground();
		},
	});
	return rig;
}

/**
 * Has the recorder answer a request for its data, as a browser does.
 * @param rig - The running recording
 * @param byte - What it captured since its last chunk
 */
function holdBack(rig: CrashRig, byte: number): void {
	const recorder = at(rig.recorders, 0);
	recorder.requestData.mockImplementationOnce(() => {
		recorder.ondataavailable?.({
			data: new Blob([new Uint8Array([byte])]),
		} as BlobEvent);
	});
}

/** Ends the microphone without its event, as a stopped app misses it. */
function endMicrophoneUnheard(rig: CrashRig): void {
	const { streams } = internalsOf<{ streams: MediaStream[] }>(rig.manager);
	const [track] = at(streams, 0).getTracks();
	Object.assign(track ?? {}, { readyState: 'ended' });
}

describe('a phone recording whose app goes to the background', () => {
	beforeEach(() => {
		useMobilePlatform();
	});

	it('gives back everything captured by then when the app is ended there', async () => {
		const rig = await startWatchedRig();
		await rig.capture([1]);
		holdBack(rig, 2);

		leaveApp();
		await rig.settle();

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2]]);
	});

	it('goes on recording into the same file', async () => {
		const rig = await startWatchedRig();
		for (const byte of [1, 2, 3]) {
			holdBack(rig, byte);
			leaveApp();
			returnToApp();
			await rig.settle();
		}

		expect(at(rig.recorders, 0).stop).not.toHaveBeenCalled();
		await rig.manager.stopRecording({ untilSaved: true });

		expect(
			[...rig.files.binary.values()].map((data) => [
				...new Uint8Array(data),
			]),
		).toEqual([[1, 2, 3]]);
	});

	it('writes nothing where nothing was captured', async () => {
		const rig = await startWatchedRig();

		leaveApp();
		await rig.settle();

		expect(rig.segments()).toEqual([]);
	});

	it('leaves a paused recording as the pause wrote it', async () => {
		const rig = await startWatchedRig();
		holdBack(rig, 1);
		rig.manager.togglePauseResume();
		await rig.settle();
		const written = rig.segments();

		leaveApp();
		await rig.settle();

		expect(written).toHaveLength(1);
		expect(rig.segments()).toEqual(written);
		expect(rig.manager.getStatus()).toBe(RecordingStatus.Paused);
	});

	it('saves the recording when the microphone was lost meanwhile', async () => {
		const rig = await startWatchedRig();
		await rig.capture([1]);
		leaveApp();
		endMicrophoneUnheard(rig);
		const statuses: RecordingStatus[] = [];
		internalsOf<{ onStatusChange: (status: RecordingStatus) => void }>(
			rig.manager,
		).onStatusChange = (status) => statuses.push(status);

		returnToApp();
		await waitFor(() => rig.manager.getStatus() === RecordingStatus.Idle);

		expect(statuses).toEqual([
			RecordingStatus.Interrupted,
			RecordingStatus.Idle,
		]);
	});

	it('goes on when the microphone is still there', async () => {
		const rig = await startWatchedRig();

		leaveApp();
		returnToApp();

		expect(rig.manager.getStatus()).toBe(RecordingStatus.Recording);
	});
});

describe('a recording that is not running yet', () => {
	it('starts although the microphone question took the app off the screen', async () => {
		useMobilePlatform();
		const rig = await startWatchedRig();
		await rig.manager.stopRecording({ untilSaved: true });
		const { getAudioStreams } = jest.requireMock<{
			getAudioStreams: jest.Mock;
		}>('src/recording/AudioStreamHandler');
		const granted = await (getAudioStreams() as Promise<unknown>);
		const answer = deferred<unknown>();
		getAudioStreams.mockReturnValue(answer.promise);
		const started = rig.manager.startRecording();

		leaveApp();
		returnToApp();
		answer.resolve(granted);

		expect(await started).toBeNull();
		expect(rig.manager.getStatus()).toBe(RecordingStatus.Recording);
	});
});

describe('a desktop window that is hidden', () => {
	it('is left to the clock', async () => {
		useDesktopPlatform();
		const rig = await startWatchedRig();
		await rig.capture([1]);

		leaveApp();
		await rig.settle();

		expect(rig.segments()).toEqual([]);
		expect(at(rig.recorders, 0).requestData).not.toHaveBeenCalled();
	});
});
