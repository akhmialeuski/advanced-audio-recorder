/**
 * When a run reads how long its recording is before it prepares it: for a
 * model whose length limit the endpoint does not hold, the length is what lets
 * a recording within the limit go whole instead of being decoded.
 * @module tests/integration/transcriptionServiceKnownDuration.test
 */

import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { mergeSettings } from 'src/settings/settingsSerialization';
import {
	VOXTRAL_3_CAPABILITIES,
	VOXTRAL_CAPABILITIES,
} from 'src/transcription/providers/capabilities';
import type { ProviderCapabilities } from 'src/transcription/providers/TranscriptionProvider';
import { TranscriptionService } from 'src/transcription/TranscriptionService';
import { createFile, createMockApp } from '../helpers/createApp';
import { fakeProvider } from '../helpers/providerFixtures';

/** An m4a of 50 minutes, too large for its size alone to prove it an hour. */
const RECORDING_BYTES = 20_000_000;
const RECORDING_SECONDS = 3000;

describe('the length of a recording read before it is prepared', () => {
	it.each([
		{
			model: 'Transcribe 3, whose limit the plugin holds,',
			capabilities: VOXTRAL_3_CAPABILITIES,
			reads: 1,
		},
		{
			model: 'Transcribe 2, whose limit the endpoint holds,',
			capabilities: VOXTRAL_CAPABILITIES,
			reads: 0,
		},
	] satisfies {
		model: string;
		capabilities: ProviderCapabilities;
		reads: number;
	}[])(
		'sends a 50 minute m4a whole to $model after $reads reads',
		async ({ capabilities, reads }) => {
			const { app } = createMockApp({
				vault: {
					readBinary: jest.fn(() =>
						Promise.resolve(new ArrayBuffer(RECORDING_BYTES)),
					),
				},
			});

			const provider = fakeProvider({
				id: TRANSCRIPTION_PROVIDER_IDS.VOXTRAL,
				capabilities,
			});
			const readDurationSeconds = jest.fn(() =>
				Promise.resolve(RECORDING_SECONDS),
			);
			const settings = mergeSettings({
				transcriptionEnabled: true,
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.VOXTRAL,
			});

			const service = new TranscriptionService(app, () => settings, {
				createProvider: () => provider,
				readDurationSeconds,
			});
			await service.run(createFile('Audio/rec.m4a'), {
				notePathForLinks: 'note.md',
			});

			expect(readDurationSeconds).toHaveBeenCalledTimes(reads);
			expect(
				provider.transcribe.mock.calls.map(
					([part]) => part.contentType,
				),
			).toEqual(['audio/mp4']);
		},
	);
});
