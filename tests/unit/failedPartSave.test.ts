/**
 * What auto-split does with a part it cannot save at its boundary, driven
 * through the real RecordingManager, write queue, finalizer and journal over
 * one in-memory vault. Every part is a recorder stream with a header of its
 * own, so a part joined with the next one plays only up to the seam.
 * @module tests/unit/failedPartSave.test
 */

import { getPlatformCapabilities } from 'src/platform/capabilities';
import type { PartRotationController } from 'src/recording/PartRotationController';
import { TEMPORARY_NAME } from '../helpers/assembledFiles';
import { defined } from '../helpers/assertions';
import {
	recoverNextLaunch,
	startCrashRig,
	type CrashRig,
} from '../helpers/crashRig';
import { internalsOf } from '../helpers/doubles';
import { useDesktopPlatform, useMobilePlatform } from '../helpers/platform';
import { installRecordingMediaStubs } from '../helpers/recordingManagerTestKit';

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

/** A recording that starts a new part every minute. */
interface SplitRig extends CrashRig {
	/**
	 * Delivers the last byte of a part and waits for the next one to start.
	 * @param byte - What the part captured
	 */
	endPart(byte: number): Promise<void>;
	/** Stops the recording and reads the files it left, by name. */
	savedFiles(): Promise<Record<string, number[]>>;
}

/** What the rig waits on. */
interface ManagerInternals {
	rotation: PartRotationController;
}

async function startSplitRig(): Promise<SplitRig> {
	let now = Date.now();
	jest.spyOn(Date, 'now').mockImplementation(() => now);
	const rig = await startCrashRig({
		settings: { autoSplitEnabled: true, splitChunkMinutes: 1 },
	});
	const { rotation } = internalsOf<ManagerInternals>(rig.manager);

	return {
		...rig,
		endPart: async (byte) => {
			now += 61_000;
			await rig.capture([byte]);
			await rotation.waitForPendingRotation();
			await rig.settle();
		},
		savedFiles: async () => {
			await rig.manager.stopRecording({ untilSaved: true });
			return Object.fromEntries(
				[...rig.files.binary].map(([path, data]) => [
					/(part\d+)\.webm$/.exec(path)?.[1] ?? path,
					[...new Uint8Array(data)],
				]),
			);
		},
	};
}

describe('a part that cannot be saved at its boundary', () => {
	beforeEach(() => {
		useDesktopPlatform();
		jest.spyOn(console, 'error').mockImplementation();
	});

	/**
	 * Makes the vault refuse the next write of a kind of file.
	 * @param rig - The recording
	 * @param isRefused - Tells the kind by the path
	 */
	const refuseNext = (
		rig: CrashRig,
		isRefused: (path: string) => boolean,
	): void => {
		const { writeBinary } = rig.app.vault.adapter;
		const write = defined(jest.mocked(writeBinary).getMockImplementation());
		let refused = false;

		jest.mocked(writeBinary).mockImplementation((path, data) => {
			if (refused || !isRefused(path)) {
				return write(path, data);
			}
			refused = true;
			return Promise.reject(new Error('disk full'));
		});
	};

	const refuse = {
		'the part file': (rig: CrashRig) => {
			refuseNext(rig, (path) => TEMPORARY_NAME.test(path));
		},
		'the flush': (rig: CrashRig) => {
			refuseNext(rig, (path) => !TEMPORARY_NAME.test(path));
		},
	};

	it.each(Object.entries(refuse))(
		'becomes a file of its own at the stop when %s fails',
		async (_what, refuseOnce) => {
			const rig = await startSplitRig();
			refuseOnce(rig);

			await rig.endPart(1);
			await rig.capture([2]);

			expect(await rig.savedFiles()).toEqual({ part1: [1], part2: [2] });
		},
	);

	it.each(Object.entries(refuse))(
		'is saved ahead of the next one at the next boundary when %s fails',
		async (_what, refuseOnce) => {
			const rig = await startSplitRig();
			refuseOnce(rig);

			await rig.endPart(1);
			await rig.endPart(2);
			await rig.capture([3]);

			expect(await rig.savedFiles()).toEqual({
				part1: [1],
				part2: [2],
				part3: [3],
			});
		},
	);

	it('keeps the parts after it in their order while it keeps failing', async () => {
		const rig = await startSplitRig();
		refuse['the part file'](rig);
		await rig.endPart(1);
		refuse['the part file'](rig);
		await rig.endPart(2);

		expect(await rig.savedFiles()).toEqual({ part1: [1], part2: [2] });
	});

	it('keeps its audio apart when the recording folder is renamed first', async () => {
		const rig = await startSplitRig();
		rig.at(30);
		await rig.capture([1]);
		rig.renameFolder('Audio', 'Meetings');

		refuse['the part file'](rig);
		await rig.endPart(2);
		await rig.endPart(3);
		await rig.capture([4]);

		expect(await rig.savedFiles()).toEqual({
			part1: [1, 2],
			part2: [3],
			part3: [4],
		});
	});

	it('comes back apart from the next one when the app dies before a retry', async () => {
		const rig = await startSplitRig();
		refuse['the flush'](rig);
		await rig.endPart(1);

		rig.at(30);
		await rig.capture([2]);

		expect(await recoverNextLaunch(rig)).toEqual([[1], [2]]);
	});

	it('is written on its own half a minute later on mobile', async () => {
		useMobilePlatform();

		jest.replaceProperty(
			getPlatformCapabilities(),
			'chunkFlushThresholdBytes',
			2,
		);

		const rig = await startCrashRig();
		const { rotation } = internalsOf<ManagerInternals>(rig.manager);
		refuse['the flush'](rig);
		await rig.capture([1, 1]);
		await rotation.waitForPendingRotation();

		await rig.settle();

		expect(rig.segments()).toEqual([]);

		// Too little for the next boundary, so only the clock asks for it.
		// Two files, since each recorder stream has a header of its own
		rig.at(30);
		await rig.capture([2]);

		expect(
			rig
				.segments()
				.map((path) => [
					...new Uint8Array(
						rig.files.binary.get(path) ?? new ArrayBuffer(0),
					),
				]),
		).toEqual([[1, 1], [2]]);
	});
});
