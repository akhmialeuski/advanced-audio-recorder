/**
 * The dictation runner on its own: the order of its steps, and that nothing
 * is read or asked for a dictation that was already cancelled. What it makes
 * of answers, failures and profiles is covered through the service by
 * `transcriptionServiceDictation.test`.
 * @module tests/integration/DictationRunner.test
 */

import { mergeSettings } from 'src/settings/settingsSerialization';
import { prepareAudio } from 'src/transcription/audioPrep';
import { DictationRunner } from 'src/transcription/DictationRunner';
import { CancellationSource } from 'src/utils/cancellation';
import { outcomeOf } from '../helpers/async';
import { createMockApp } from '../helpers/createApp';
import { echoingLlm } from '../helpers/llmDoubles';
import { fakeProvider } from '../helpers/providerFixtures';

jest.mock('src/transcription/audioPrep', () =>
	require('../mocks/modules/audioPrep'),
);

/** A clip of a dictation. */
const CLIP = { bytes: new ArrayBuffer(4), extension: 'webm' };

/** Builds a runner over an engine that hears one phrase. */
function createSut(): { runner: DictationRunner; createProvider: jest.Mock } {
	jest.mocked(prepareAudio).mockResolvedValue({
		payloads: [
			{
				contentType: 'audio/webm',
				filename: 'quick-note.webm',
				offsetSeconds: 0,
				createData: () => new ArrayBuffer(4),
			},
		],
		diarizationSplitWarning: false,
	});

	const createProvider = jest.fn(() =>
		fakeProvider({
			transcribe: async () => ({
				segments: [{ start: 0, end: 1, text: 'hello' }],
			}),
		}),
	);

	const settings = mergeSettings({ whisperApiModel: 'whisper-large-v3' });
	const runner = new DictationRunner(createMockApp().app, () => settings, {
		createProvider,
		createLlm: echoingLlm,
		costSink: undefined,
	});

	return { runner, createProvider };
}

describe('DictationRunner', () => {
	it('names its steps in order', async () => {
		const { runner } = createSut();
		const labels: string[] = [];

		const { text } = await runner.run(CLIP, {
			onProgress: (_, label) => labels.push(label),
		});

		expect(text).toBe('hello');
		expect(labels).toEqual([
			'Preparing audio...',
			'Transcribing...',
			'Done',
		]);
	});

	it('reaches no engine for a dictation cancelled before it began', async () => {
		const cancel = new CancellationSource();
		cancel.cancel();
		const { runner, createProvider } = createSut();

		const outcome = await outcomeOf(
			runner.run(CLIP, { token: cancel.token }),
		);

		expect(outcome).toHaveProperty(
			'error.name',
			'TranscriptionCancelledError',
		);
		expect(createProvider).not.toHaveBeenCalled();
	});
});
