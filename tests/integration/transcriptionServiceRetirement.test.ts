/**
 * Tests what a run tells the user when its engine calls something the vendor is
 * shutting down, and that a run the shutdown does not touch says nothing.
 * @module tests/integration/transcriptionServiceRetirement.test
 */

import { TranscriptionService } from 'src/transcription/TranscriptionService';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { noticeMessages } from '../mocks/obsidian';
import { createFile, createMockApp } from '../helpers/createApp';
import { fakeProvider } from '../helpers/providerFixtures';

const GROQ = 'https://api.groq.com/openai/v1';

/** A service over the Whisper API engine, with nothing sent anywhere. */
function createSut(
	overrides: Partial<AudioRecorderSettings>,
): TranscriptionService {
	const { app } = createMockApp({
		vault: { readBinary: jest.fn(async () => new ArrayBuffer(4)) },
	});

	const settings = mergeSettings({
		transcriptionEnabled: true,
		transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
		...overrides,
	});

	return new TranscriptionService(app, () => settings, {
		createProvider: () =>
			fakeProvider({
				transcribe: { segments: [{ start: 0, end: 1, text: 'hi' }] },
			}),
	});
}

/** Transcribes a recording and answers what the user was told. */
async function noticesOfRun(
	overrides: Partial<AudioRecorderSettings>,
): Promise<string[]> {
	await createSut(overrides).run(createFile('Audio/rec.webm'), {
		notePathForLinks: 'note.md',
	});
	return noticeMessages();
}

describe('a run on something being shut down', () => {
	beforeEach(() => {
		jest.useFakeTimers({
			now: new Date(2026, 11, 22),
			advanceTimers: true,
		});
	});

	afterEach(() => {
		jest.useRealTimers();
	});

	it('names the model and the day', async () => {
		expect(await noticesOfRun({})).toEqual([
			expect.stringContaining(
				'OpenAI shuts down whisper-1 on February 26, 2027.',
			),
		]);
	});

	it('says once the day is over that the model is gone', async () => {
		jest.setSystemTime(new Date(2027, 2, 1));

		expect(await noticesOfRun({})).toEqual([
			expect.stringContaining('OpenAI shut down whisper-1'),
		]);
	});

	it('names the translation where the model itself stays', async () => {
		expect(
			await noticesOfRun({
				whisperApiModel: 'custom-whisper',
				transcriptionTranslateToEnglish: true,
			}),
		).toEqual([
			expect.stringContaining('OpenAI shuts down speech translation'),
		]);
	});

	it('names the Voxtral model that retires', async () => {
		expect(
			await noticesOfRun({
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.VOXTRAL,
			}),
		).toEqual([
			expect.stringContaining(
				'Mistral shuts down voxtral-mini-latest on April 30, 2027.',
			),
		]);
	});

	it.each([
		{
			name: 'the same engine and model on Groq',
			overrides: {
				whisperApiBaseUrl: GROQ,
				transcriptionTranslateToEnglish: true,
			},
		},
		{
			name: 'an engine that ignores a translation left switched on',
			overrides: {
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
				transcriptionTranslateToEnglish: true,
			},
		},
	])('says nothing for $name', async ({ overrides }) => {
		expect(await noticesOfRun(overrides)).toEqual([]);
	});

	it('names on a dictation the model of the quick note engine', async () => {
		await createSut({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			quickNoteTranscriptionProvider: TRANSCRIPTION_PROVIDER_IDS.VOXTRAL,
		}).dictate({ bytes: new ArrayBuffer(4), extension: 'webm' }, {});

		expect(noticeMessages()).toEqual([
			expect.stringContaining(
				'Mistral shuts down voxtral-mini-latest on April 30, 2027.',
			),
		]);
	});

	it('says nothing of the translation on a dictation, which never asks for one', async () => {
		await createSut({
			whisperApiModel: 'custom-whisper',
			transcriptionTranslateToEnglish: true,
		}).dictate({ bytes: new ArrayBuffer(4), extension: 'webm' }, {});

		expect(noticeMessages()).toEqual([]);
	});
});
