/**
 * How much of a recording is in memory while it is saved or recovered, driven
 * through the real RecordingManager, finalizer, mixer and recovery over an
 * in-memory vault. A finished recording used to be built whole before it was
 * written, which at four gigabytes no machine could be relied on to do.
 * @module tests/integration/recordingMemory.test
 */

import { PcmSampleFormat } from 'src/audio/pcm';
import { wavHeaderSize } from 'src/audio/WavEncoder';
import { recoverSession } from 'src/recording/RecoveryService';
import { at } from '../helpers/assertions';
import {
	startCrashRig,
	type CrashRig,
	type CrashRigOptions,
} from '../helpers/crashRig';
import { useDesktopPlatform } from '../helpers/platform';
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

/** More than is gathered before a write, so a segment is a write of its own. */
const SEGMENT_BYTES = 9 * 1024 * 1024;
const SEGMENTS = 2;

/** Records two segments of silence on every track. */
async function recordLong(
	options: CrashRigOptions,
	segmentBytes = SEGMENT_BYTES,
): Promise<CrashRig> {
	useDesktopPlatform();
	const rig = await startCrashRig(options);
	for (let index = 1; index <= SEGMENTS; index += 1) {
		rig.at(index * 30);
		for (let track = 0; track < (options.tracks ?? 1); track += 1) {
			await rig.captureSilence(segmentBytes, track);
		}
	}
	return rig;
}

/** The largest buffer the vault was handed at once. */
function largestWrite(rig: CrashRig): number {
	const { adapter, createBinary } = rig.app.vault;
	return Math.max(
		...[adapter.writeBinary, adapter.appendBinary, createBinary].flatMap(
			(write) =>
				jest
					.mocked(write as typeof adapter.writeBinary)
					.mock.calls.map(([, data]) => data.byteLength),
		),
	);
}

/** Size of the one file whose name matches. */
function sizeOf(rig: CrashRig, name: RegExp): number {
	const paths = [...rig.files.binary.keys()].filter((path) =>
		name.test(path),
	);
	expect(paths).toHaveLength(1);
	return rig.files.binary.get(at(paths, 0))?.byteLength ?? 0;
}

describe('a long recording being saved', () => {
	it.each([
		['a WAV of one track', { settings: { recordingFormat: 'wav' } }, 44],
		['a compressed file', { settings: { recordingFormat: 'webm' } }, 0],
	])(
		'is written a segment at a time as %s',
		async (_case, options, header) => {
			const rig = await recordLong(options);

			await rig.manager.stopRecording({ untilSaved: true });

			expect(sizeOf(rig, /\.(wav|webm)$/)).toBe(
				SEGMENTS * SEGMENT_BYTES + header,
			);
			expect(largestWrite(rig)).toBeLessThanOrEqual(
				SEGMENT_BYTES + header,
			);
			expect(rig.segments()).toEqual([]);
		},
	);

	it('is mixed from disk to disk when its tracks go to one file', async () => {
		// Mixing takes time by the sample, so the samples are few and wide
		const segmentBytes = 5 * 1024 * 1024;
		const rig = await recordLong(
			{
				tracks: 2,
				settings: {
					recordingFormat: 'wav',
					recordingBitDepth: PcmSampleFormat.Float32,
					enableMultiTrack: true,
					outputMode: 'single',
				},
			},
			segmentBytes,
		);

		await rig.manager.stopRecording({ untilSaved: true });

		expect(sizeOf(rig, /multitrack.*\.wav$/)).toBe(
			SEGMENTS * segmentBytes + wavHeaderSize(PcmSampleFormat.Float32),
		);
		expect(largestWrite(rig)).toBeLessThanOrEqual(SEGMENT_BYTES);
	});
});

describe('a long recording being recovered', () => {
	it('is written a segment at a time', async () => {
		const rig = await recordLong({
			settings: { recordingFormat: 'webm' },
		});
		const { offered, journal } = await rig.relaunch();

		await recoverSession(at(offered, 0), journal, rig.app);

		expect(sizeOf(rig, /-recovered\.webm$/)).toBe(SEGMENTS * SEGMENT_BYTES);
		expect(largestWrite(rig)).toBeLessThanOrEqual(SEGMENT_BYTES);
	});
});
