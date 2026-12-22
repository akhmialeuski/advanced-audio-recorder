/**
 * Closing the app while it records, driven through the real RecordingManager,
 * journal and recovery over one in-memory vault. What the next launch offers
 * has to hold every byte that was captured, the last chunk included.
 * @module tests/integration/quitWhileRecording.test
 */

import { recoverSession } from 'src/recording/RecoveryService';
import { RecordingStatus } from 'src/types';
import { at } from '../helpers/assertions';
import { deferred, tickTimes, waitFor } from '../helpers/async';
import {
	startCrashRig,
	type CrashRig,
	type CrashRigOptions,
} from '../helpers/crashRig';
import { useDesktopPlatform, useMobilePlatform } from '../helpers/platform';
import {
	installRecordingMediaStubs,
	pcmRecorderDoubles,
} from '../helpers/recordingManagerTestKit';

jest.mock('src/recording/AudioStreamHandler', () =>
	require('../mocks/modules/audioStreamHandler'),
);
jest.mock('src/audio/AudioEncoder', () =>
	require('../mocks/modules/audioEncoder'),
);
jest.mock('src/recording/PcmStreamRecorder', () =>
	require('../mocks/modules/pcmStreamRecorder'),
);

installRecordingMediaStubs();

/** Starts a desktop recording that a test closes the app on. */
function startDesktopRig(options: CrashRigOptions = {}): Promise<CrashRig> {
	useDesktopPlatform();
	return startCrashRig(options);
}

/** Hands a recorder's chunk over without waiting for the disk. */
function deliver(rig: CrashRig, byte: number, track = 0): void {
	at(rig.recorders, track).ondataavailable?.({
		data: new Blob([new Uint8Array([byte])]),
	} as BlobEvent);
}

/** Has every recorder deliver one last chunk as it stops. */
function leaveTail(rig: CrashRig, byte: number): void {
	rig.recorders.forEach((recorder, track) => {
		recorder.stop.mockImplementation(() => {
			deliver(rig, byte, track);
		});
	});
}

/** The bytes the next launch brings back, one entry per file. */
async function recoverNextLaunch(rig: CrashRig): Promise<number[][]> {
	const { offered, journal } = await rig.relaunch();
	const result = await recoverSession(at(offered, 0), journal, rig.app);
	return result.recoveredPaths.map((path) => [
		...new Uint8Array(rig.files.binary.get(path) ?? new ArrayBuffer(0)),
	]);
}

describe('closing the app while it records', () => {
	it('keeps the audio still in memory and in the recorder', async () => {
		const rig = await startDesktopRig();
		rig.at(30);
		await rig.capture([1]);
		rig.at(35);
		await rig.capture([2]);
		leaveTail(rig, 3);

		await rig.manager.secureForQuit();

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2, 3]]);
	});

	it('keeps it for every track', async () => {
		const rig = await startDesktopRig({
			tracks: 2,
			settings: { outputMode: 'multiple' },
		});
		await rig.capture([1], 0);
		await rig.capture([2], 1);
		leaveTail(rig, 3);

		await rig.manager.secureForQuit();

		expect(await recoverNextLaunch(rig)).toEqual([
			[1, 3],
			[2, 3],
		]);
	});

	it('keeps raw PCM that waited for its flush', async () => {
		const rig = await startDesktopRig({
			settings: { recordingFormat: 'wav' },
		});
		await rig.capture([1, 0]);

		await rig.manager.secureForQuit();

		const [wav] = await recoverNextLaunch(rig);
		expect(wav?.slice(44)).toEqual([1, 0]);
	});

	it('keeps it when the capture fails to stop', async () => {
		const rig = await startDesktopRig({
			settings: { recordingFormat: 'wav' },
		});
		await rig.capture([1, 0]);
		at(pcmRecorderDoubles(), 0).stop.mockRejectedValue(new Error('stuck'));
		jest.spyOn(console, 'error').mockImplementation();

		await rig.manager.secureForQuit();

		expect(rig.segments()).toHaveLength(1);
	});

	it('keeps what a phone held for its next part', async () => {
		useMobilePlatform();
		const rig = await startCrashRig();
		await rig.capture([1]);
		leaveTail(rig, 2);
		expect(rig.segments()).toEqual([]);

		await rig.manager.secureForQuit();

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2]]);
	});

	it('writes no recording file, which could take minutes', async () => {
		const rig = await startDesktopRig();
		await rig.capture([1]);

		await rig.manager.secureForQuit();
		await tickTimes(3);

		expect([...rig.files.binary.keys()]).toEqual(rig.segments());
		expect(rig.manager.getStatus()).toBe(RecordingStatus.Idle);
	});
});

describe('closing the app while a recording stops', () => {
	it('writes the last chunk once, and before the app closes', async () => {
		const rig = await startDesktopRig();
		await rig.capture([1]);
		const stopped = deferred<undefined>();
		const recorder = at(rig.recorders, 0);
		recorder.addEventListener.mockImplementation(
			(_event: string, handler: () => void) => {
				void stopped.promise.then(handler);
			},
		);
		const write = jest.mocked(rig.app.vault.adapter.writeBinary);
		const stop = rig.manager.stopRecording();
		await tickTimes(1);

		const secured = rig.manager.secureForQuit();
		await tickTimes(1);
		expect(recorder.stop).toHaveBeenCalledTimes(1);
		deliver(rig, 2);
		stopped.resolve(undefined);
		await secured;

		expect(
			write.mock.calls.map(([, bytes]) => [...new Uint8Array(bytes)]),
		).toEqual([[1, 2]]);
		await stop;
	});

	it('does not wait for the part that stop is waiting for', async () => {
		const start = Date.now();
		const rig = await startDesktopRig({
			settings: { autoSplitEnabled: true, splitChunkMinutes: 1 },
		});
		// The first part never finishes, as a long one would not in time
		const { createBinary } = rig.app.vault;
		jest.mocked(createBinary).mockReturnValueOnce(
			deferred<Awaited<ReturnType<typeof createBinary>>>().promise,
		);
		jest.spyOn(Date, 'now').mockReturnValue(start + 61_000);
		deliver(rig, 1);
		await waitFor(() => jest.mocked(createBinary).mock.calls.length === 1);
		void rig.manager.stopRecording();
		await tickTimes(1);
		deliver(rig, 2);

		await rig.manager.secureForQuit();

		expect(await recoverNextLaunch(rig)).toEqual([[1], [2]]);
	});
});

describe('closing the app while nothing is recorded', () => {
	it('has nothing to wait for once a recording is saved', async () => {
		const rig = await startDesktopRig();
		await rig.capture([1]);
		await rig.manager.stopRecording({ untilSaved: true });

		expect(rig.manager.secureForQuit()).toBeNull();
	});

	it('waits for a journal still being written', async () => {
		const rig = await startDesktopRig();
		await rig.capture([1]);
		await rig.manager.stopRecording({ untilSaved: true });
		const removed = rig.journal.replaceSessions([]);

		expect(rig.manager.secureForQuit()).not.toBeNull();
		await removed;
	});
});
