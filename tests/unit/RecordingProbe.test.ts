/**
 * Tests for the one measurement of a recording the cost estimate and the run
 * share: made once, reported once, and never read as a length it did not get.
 */

import { RecordingProbe } from 'src/transcription/RecordingProbe';
import { readAudioMetadata } from 'src/utils/AudioFileAnalyzer';
import { flushMicrotasks } from '../helpers/async';
import { createFile } from '../helpers/createApp';

jest.mock('src/utils/AudioFileAnalyzer', () => ({
	readAudioMetadata: jest.fn(),
}));

const BYTES = new ArrayBuffer(8);

/** A probe over a readable recording of ten minutes. */
function createSut(readBinary = jest.fn(() => Promise.resolve(BYTES))): {
	probe: RecordingProbe;
	readBinary: jest.Mock;
	onFinished: jest.Mock;
} {
	const onFinished = jest.fn();
	const probe = new RecordingProbe(
		{ readBinary },
		createFile('Audio/meeting.webm'),
		onFinished,
	);
	return { probe, readBinary, onFinished };
}

beforeEach(() => {
	jest.mocked(readAudioMetadata).mockResolvedValue({
		durationSeconds: 600,
		sampleRate: 16000,
		channels: 1,
	});
});

describe('the measurement of a recording', () => {
	it('reads nothing until it is asked to', () => {
		const { probe, readBinary } = createSut();

		expect(readBinary).not.toHaveBeenCalled();
		expect(probe.finished).toBe(false);
	});

	it('keeps the length and the bytes it read', async () => {
		const { probe } = createSut();

		probe.start();
		await flushMicrotasks(5);

		expect(probe.durationSeconds).toBe(600);
		expect(probe.bytes).toBe(BYTES);
	});

	it('is made once however often it is asked for', async () => {
		const { probe, readBinary, onFinished } = createSut();

		probe.start();
		probe.start();
		await flushMicrotasks(5);
		probe.start();
		await flushMicrotasks(5);

		expect(readBinary).toHaveBeenCalledTimes(1);
		expect(onFinished).toHaveBeenCalledTimes(1);
	});

	it('leaves the length unknown when no reader could tell it', async () => {
		jest.mocked(readAudioMetadata).mockResolvedValue(null);
		const { probe } = createSut();

		probe.start();
		await flushMicrotasks(5);

		expect(probe.finished).toBe(true);
		expect(probe.durationSeconds).toBeNull();
		// The file was read all the same, so the run need not read it again.
		expect(probe.bytes).toBe(BYTES);
	});

	it('finishes with nothing when the file cannot be read', async () => {
		const { probe, onFinished } = createSut(
			jest.fn(() => Promise.reject(new Error('gone'))),
		);

		probe.start();
		await flushMicrotasks(5);

		expect(onFinished).toHaveBeenCalledTimes(1);
		expect(probe.durationSeconds).toBeNull();
		expect(probe.bytes).toBeNull();
	});

	it('lets go of the bytes and keeps the length', async () => {
		const { probe } = createSut();
		probe.start();
		await flushMicrotasks(5);

		probe.releaseBytes();

		expect(probe.bytes).toBeNull();
		expect(probe.durationSeconds).toBe(600);
	});
});
