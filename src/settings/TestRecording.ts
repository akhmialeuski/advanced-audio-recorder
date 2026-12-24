/**
 * The diagnostics test capture: records a few seconds with the live settings,
 * says how that went and hands over the clip to listen to. It draws nothing;
 * the row that shows it does.
 * @module settings/TestRecording
 */

import { errorMessage } from '../errors';
import {
	MemoryRecorder,
	type MemoryRecordingResult,
} from '../recording/MemoryRecorder';
import type { AudioRecorderSettings } from './settingsSchema';

/** Duration of the test recording, in milliseconds. */
const TEST_RECORDING_DURATION_MS = 5000;

/** What the row says while the test runs and once it is over. */
export type TestRecordingStatus =
	| { readonly kind: 'recording' | 'failed'; readonly message: string }
	| {
			readonly kind: 'recorded';
			readonly message: string;
			/** The clip, valid until the next run or {@link TestRecording.release}. */
			readonly audioUrl: string;
	  };

/** Runs the test capture, one at a time, and owns its clip. */
export class TestRecording {
	/** Blob URL of the last clip, null when there is none to listen to. */
	private audioUrl: string | null = null;

	/** @param recorder - Captures the clip into memory */
	constructor(
		private readonly recorder: Pick<
			MemoryRecorder,
			'record' | 'cancel'
		> = new MemoryRecorder(),
	) {}

	/**
	 * Runs one test, releasing the one before it. Reports nothing further once
	 * {@link release} discarded it, since its result has nowhere to go.
	 * @param settings - The live settings the capture runs with
	 * @param report - Shows what the test says; a failure is reported too, so
	 *   the run never rejects
	 */
	async run(
		settings: AudioRecorderSettings,
		report: (status: TestRecordingStatus) => void,
	): Promise<void> {
		this.release();
		try {
			const result = await this.recorder.record(
				settings,
				TEST_RECORDING_DURATION_MS,
				() => {
					report({
						kind: 'recording',
						message: '\u25CF Recording... (5 seconds)',
					});
				},
			);
			if (result.kind !== 'cancelled') {
				report(this.statusOf(result, settings.recordingFormat));
			}
		} catch (error) {
			report({
				kind: 'failed',
				message: `Test recording failed: ${errorMessage(error)}`,
			});
		}
	}

	/** Stops a running test and lets go of the clip of a finished one. */
	release(): void {
		this.recorder.cancel();
		if (this.audioUrl !== null) {
			URL.revokeObjectURL(this.audioUrl);
			this.audioUrl = null;
		}
	}

	/** What a finished capture is reported as. */
	private statusOf(
		result: Exclude<MemoryRecordingResult, { kind: 'cancelled' }>,
		format: string,
	): TestRecordingStatus {
		switch (result.kind) {
			case 'unsupported':
				return {
					kind: 'failed',
					message: `Format "${format}" is not supported in this browser.`,
				};
			case 'empty':
				return {
					kind: 'failed',
					message:
						'Test recording produced no data. Try a different format or device.',
				};
			case 'recorded':
				this.audioUrl = URL.createObjectURL(result.blob);
				return {
					kind: 'recorded',
					message: '\u2714 Test recording complete. Listen below:',
					audioUrl: this.audioUrl,
				};
		}
	}
}
