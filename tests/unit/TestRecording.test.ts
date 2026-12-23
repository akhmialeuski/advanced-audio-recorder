/**
 * Tests for the diagnostics test capture without its settings row: what each
 * way it can end is reported as, and who lets go of the clip.
 */

import { TestRecording } from 'src/settings/TestRecording';
import type { MemoryRecordingResult } from 'src/recording/MemoryRecorder';
import { defaultSettings } from '../helpers/settingsFixtures';

/**
 * A test capture whose recorder ends the given way.
 * @param result - How the recorder ends, or the error it fails with
 */
function createSut(result: MemoryRecordingResult | Error): {
	run: () => Promise<void>;
	test: TestRecording;
	report: jest.Mock;
	recorder: { record: jest.Mock; cancel: jest.Mock };
} {
	const recorder = {
		record: jest.fn(
			(_settings: unknown, _ms: number, onStarted: () => void) => {
				if (result instanceof Error) {
					return Promise.reject(result);
				}
				onStarted();
				return Promise.resolve(result);
			},
		),
		cancel: jest.fn(),
	};

	const report = jest.fn();
	const test = new TestRecording(recorder);
	const settings = { ...defaultSettings(), recordingFormat: 'aiff' };
	return { run: () => test.run(settings, report), test, report, recorder };
}

/** A finished capture. */
const RECORDED: MemoryRecordingResult = {
	kind: 'recorded',
	blob: new Blob(['clip']),
	recorderFormat: 'webm',
};

beforeEach(() => {
	let count = 0;
	URL.createObjectURL = jest.fn(() => `blob:clip-${String(++count)}`);
	URL.revokeObjectURL = jest.fn();
});

describe('a test recording', () => {
	it('says it records and then hands over the clip', async () => {
		const { run, report } = createSut(RECORDED);

		await run();

		expect(report.mock.calls).toEqual([
			[
				{
					kind: 'recording',
					message: '\u25CF Recording... (5 seconds)',
				},
			],
			[
				{
					kind: 'recorded',
					message: '\u2714 Test recording complete. Listen below:',
					audioUrl: 'blob:clip-1',
				},
			],
		]);
	});

	it.each([
		{
			name: 'the format cannot be recorded here',
			result: { kind: 'unsupported' },
			message: 'Format "aiff" is not supported in this browser.',
		},
		{
			name: 'the device delivered nothing',
			result: { kind: 'empty' },
			message:
				'Test recording produced no data. Try a different format or device.',
		},
		{
			name: 'the microphone could not be opened',
			result: new Error('Permission denied'),
			message: 'Test recording failed: Permission denied',
		},
	] satisfies {
		name: string;
		result: MemoryRecordingResult | Error;
		message: string;
	}[])('reports a failure when $name', async ({ result, message }) => {
		const { run, report } = createSut(result);

		await run();

		expect(report).toHaveBeenLastCalledWith({ kind: 'failed', message });
	});

	it('says nothing about a run that was cancelled', async () => {
		const { run, report } = createSut({ kind: 'cancelled' });

		await run();

		expect(report).toHaveBeenCalledTimes(1);
		expect(URL.createObjectURL).not.toHaveBeenCalled();
	});

	it('lets go of the clip when it is released, and only once', async () => {
		const { run, test } = createSut(RECORDED);
		await run();

		test.release();
		test.release();

		expect((URL.revokeObjectURL as jest.Mock).mock.calls).toEqual([
			['blob:clip-1'],
		]);
	});

	it('lets go of the last clip before it records another', async () => {
		const { run, recorder } = createSut(RECORDED);
		await run();

		await run();

		expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:clip-1');
		expect(recorder.cancel).toHaveBeenCalledTimes(2);
	});
});
