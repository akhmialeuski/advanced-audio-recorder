/**
 * Tests for a transcription that names the speakers it recognizes by voice:
 * a real run through the service over a stored roster, with only the engine
 * and the listening replaced.
 * @module tests/integration/recognizedSpeakers.test
 */

import type { App } from 'obsidian';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { mergeSettings } from 'src/settings/settingsSerialization';
import {
	emptyTranscriptSection,
	type SpeakerEntry,
} from 'src/sidecar/recordingSidecarModel';
import type { SpeakerRecognizer } from 'src/transcription/recognizedSpeakers';
import {
	TranscriptionCancelledError,
	TranscriptionService,
	type TranscribeRunOptions,
	type TranscribeRunResult,
} from 'src/transcription/TranscriptionService';
import type { TranscriptSegment } from 'src/transcription/TranscriptTypes';
import { CancellationSource } from 'src/utils/cancellation';
import { noticeMessages } from '../mocks/obsidian';
import { createFile, createMockApp } from '../helpers/createApp';
import { silenceConsole } from '../helpers/doubles';
import { fakeProvider } from '../helpers/providerFixtures';
import {
	speakerSidecar,
	type SpeakerSidecarDouble,
} from '../helpers/speakerSidecar';

const file = createFile('audio/standup.webm');

/** Three speakers, each with one turn. */
const segments = [
	{ start: 0, end: 5, text: 'morning all', speaker: 'Speaker 1' },
	{ start: 5, end: 12, text: 'api is done', speaker: 'Speaker 2' },
	{ start: 12, end: 20, text: 'thanks', speaker: 'Speaker 3' },
];

/** The settings under which a run listens to its speakers. */
const LISTENING: Partial<AudioRecorderSettings> = {
	transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
	transcriptionDiarize: true,
	transcriptionSpeakerRenameEnabled: true,
	speakerVoiceMemoryEnabled: true,
	speakerVoicesOnTranscribe: true,
};

/** A listening that recognizes the speakers given. */
const recognizing = (
	names: Record<string, string>,
): jest.MockedFunction<SpeakerRecognizer> =>
	jest
		.fn<ReturnType<SpeakerRecognizer>, Parameters<SpeakerRecognizer>>()
		.mockResolvedValue(new Map(Object.entries(names)));

/** What a case changes about the run. */
interface RunCase {
	readonly recognize: SpeakerRecognizer;
	readonly said?: TranscriptSegment[];
	readonly stored?: SpeakerEntry[];
	readonly settings?: Partial<AudioRecorderSettings>;
	readonly run?: Partial<TranscribeRunOptions>;
}

/** Transcribes the recording once. */
function transcribe({
	recognize,
	said = segments,
	stored = [],
	settings,
	run,
}: RunCase): {
	result: Promise<TranscribeRunResult>;
	sidecar: SpeakerSidecarDouble;
} {
	const { app }: { app: App } = createMockApp({
		vault: { readBinary: () => Promise.resolve(new ArrayBuffer(4)) },
	});
	const sidecar = speakerSidecar({
		...emptyTranscriptSection(),
		speakers: stored,
	});

	const merged = mergeSettings({ ...LISTENING, ...settings });
	const service = new TranscriptionService(app, () => merged, {
		createProvider: () =>
			fakeProvider({
				id: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
				transcribe: { segments: said },
			}),
	});

	return {
		result: service.run(file, {
			notePathForLinks: 'note.md',
			sidecar,
			recognizeSpeakers: recognize,
			...run,
		}),
		sidecar,
	};
}

/** The roster a finished run stored. */
const storedRoster = ({ setSpeakers }: SpeakerSidecarDouble): SpeakerEntry[] =>
	(setSpeakers.mock.lastCall as [string, SpeakerEntry[]])[1];

/** The names a finished run stored, by label. */
const storedNames = (
	sidecar: SpeakerSidecarDouble,
): Record<string, string | undefined> =>
	Object.fromEntries(
		storedRoster(sidecar).map(({ label, name }) => [label, name]),
	);

describe('a transcription that recognizes its speakers by voice', () => {
	it('writes the names into the transcript and stores them', async () => {
		const { result, sidecar } = transcribe({
			recognize: recognizing({
				'Speaker 2': 'Alex',
				'Speaker 1': 'Maria',
			}),
		});

		const { transcript, markdown } = await result;

		expect(transcript.speakers).toEqual(['Maria', 'Alex', 'Speaker 3']);
		expect(markdown).toContain('**Alex**');
		expect(storedNames(sidecar)).toEqual({
			'Speaker 1': 'Maria',
			'Speaker 2': 'Alex',
			'Speaker 3': undefined,
		});
		expect(noticeMessages()).toContain(
			'Recognized by voice in standup.webm: Alex, Maria. ' +
				'Correct a wrong name with "Rename speakers".',
		);
	});

	it('asks only about speakers without a stored name, with where they talk', async () => {
		const recognize = recognizing({});

		await transcribe({
			recognize,
			stored: [
				{ label: 'Speaker 1', name: 'Priya' },
				{ label: 'Speaker 2' },
			],
		}).result;

		expect(recognize.mock.lastCall?.[1]).toEqual([
			{
				label: 'Speaker 2',
				firstStart: 5,
				firstEnd: 12,
				longestTurns: [{ start: 5, end: 12 }],
			},
			{
				label: 'Speaker 3',
				firstStart: 12,
				firstEnd: 20,
				longestTurns: [{ start: 12, end: 20 }],
			},
		]);
		expect(noticeMessages()).toContain(
			'No speaker of standup.webm was recognized by voice.',
		);
	});

	it('asks again about a speaker nobody confirmed', async () => {
		const recognize = recognizing({ 'Speaker 1': 'Maria' });

		const { result, sidecar } = transcribe({
			recognize,
			stored: [
				{ label: 'Speaker 1', name: 'Alex', recognized: true },
				{ label: 'Speaker 2', name: 'Priya' },
			],
		});
		await result;

		expect(recognize.mock.lastCall?.[1].map(({ label }) => label)).toEqual([
			'Speaker 1',
			'Speaker 3',
		]);
		expect(storedRoster(sidecar)).toMatchObject([
			{ label: 'Speaker 1', name: 'Maria', recognized: true },
			{ label: 'Speaker 2', name: 'Priya' },
			{ label: 'Speaker 3' },
		]);
	});

	it('asks about a speaker whose stored name this run cannot apply', async () => {
		const recognize = recognizing({});

		await transcribe({
			recognize,
			stored: [{ label: 'Speaker 1', name: 'Speaker 2' }],
		}).result;

		expect(
			recognize.mock.lastCall?.[1].map(({ label }) => label),
		).toContain('Speaker 1');
	});

	it.each([
		['the user gave', {}],
		['was recognized', { recognized: true as const }],
	])(
		'names a returning person whose label vanished with a name %s',
		async (_what, mark) => {
			const { result, sidecar } = transcribe({
				recognize: recognizing({ 'Speaker 2': 'Alex' }),
				stored: [
					{ label: 'speaker_7', name: 'Alex', ...mark },
					{ label: 'speaker_8', name: 'Priya' },
				],
			});

			expect((await result).transcript.speakers).toEqual([
				'Speaker 1',
				'Alex',
				'Speaker 3',
			]);

			// The label that is gone gives the name up, or the two would
			// share it once an engine returns both
			expect(storedRoster(sidecar)).toHaveLength(4);
			expect(storedNames(sidecar)).toEqual({
				'Speaker 1': undefined,
				'Speaker 2': 'Alex',
				'Speaker 3': undefined,
				speaker_7: undefined,
			});
		},
	);

	it('tells of a speaker who sounds like someone already named', async () => {
		await transcribe({
			recognize: recognizing({
				'Speaker 3': 'Alex',
				'Speaker 1': 'Alex',
			}),
		}).result;

		expect(noticeMessages()).toEqual([
			'Recognized by voice in standup.webm: Alex. ' +
				'Correct a wrong name with "Rename speakers".',
			'Speaker 1 in standup.webm also sounds like Alex and kept its ' +
				'label. Merge them with "Rename speakers" if it is one person.',
		]);
	});

	it('counts a speaker the engine labelled by name as recognized', async () => {
		const { result, sidecar } = transcribe({
			recognize: recognizing({ Olga: 'Olga', 'Speaker 2': 'Alex' }),
			said: [
				{ start: 0, end: 5, text: 'morning all', speaker: 'Olga' },
				{ start: 5, end: 9, text: 'api is done', speaker: 'Speaker 2' },
			],
		});

		expect((await result).transcript.speakers).toEqual(['Olga', 'Alex']);
		expect(storedNames(sidecar)).toEqual({
			Olga: undefined,
			'Speaker 2': 'Alex',
		});
		expect(noticeMessages()).toEqual([
			'Recognized by voice in standup.webm: Olga, Alex. ' +
				'Correct a wrong name with "Rename speakers".',
		]);
	});

	it('does not say nobody was recognized when the voice was held back', async () => {
		await transcribe({
			recognize: recognizing({ 'Speaker 3': 'Alex' }),
			stored: [{ label: 'Speaker 2', name: 'Alex' }],
		}).result;

		expect(noticeMessages()).not.toContain(
			'No speaker of standup.webm was recognized by voice.',
		);
		expect(noticeMessages()).toContain(
			'Speaker 3 in standup.webm also sounds like Alex and kept its ' +
				'label. Merge them with "Rename speakers" if it is one person.',
		);
	});

	it('keeps an unconfirmed name as such when the listening fails', async () => {
		silenceConsole('warn');
		const { result, sidecar } = transcribe({
			recognize: () => Promise.reject(new Error('closed')),
			stored: [
				{ label: 'Speaker 1', name: 'Alex', recognized: true },
				{ label: 'Speaker 2', name: 'Priya' },
			],
		});

		expect((await result).transcript.speakers).toEqual([
			'Alex',
			'Priya',
			'Speaker 3',
		]);

		const [first, second] = storedRoster(sidecar);
		expect(first?.recognized).toBe(true);
		expect(second).not.toHaveProperty('recognized');
	});

	it('does not listen when every speaker has a stored name', async () => {
		const recognize = recognizing({});

		await transcribe({
			recognize,
			stored: segments.map(({ speaker }, index) => ({
				label: speaker,
				name: `Person ${String(index)}`,
			})),
		}).result;

		expect(recognize).not.toHaveBeenCalled();
		expect(noticeMessages()).toEqual([]);
	});

	it.each([
		[
			'two speakers sound like one person',
			{ 'Speaker 3': 'Alex', 'Speaker 1': 'Alex' },
			[],
			['Speaker 1', 'Speaker 2', 'Alex'],
		],
		[
			'the user gave the name to another speaker',
			{ 'Speaker 3': 'Alex' },
			[{ label: 'Speaker 2', name: 'Alex' }],
			['Speaker 1', 'Alex', 'Speaker 3'],
		],
		[
			'the name is the label of another speaker',
			{ 'Speaker 3': 'Speaker 1' },
			[],
			['Speaker 1', 'Speaker 2', 'Speaker 3'],
		],
		[
			'the speaker was named while the run listened',
			{ 'Speaker 2': 'Maria' },
			[{ label: 'Speaker 2', name: 'Alex' }],
			['Speaker 1', 'Alex', 'Speaker 3'],
		],
	])(
		'never merges speakers or replaces a name when %s',
		async (_what, recognized, stored, speakers) => {
			const { result } = transcribe({
				recognize: recognizing(recognized),
				stored,
			});

			expect((await result).transcript.speakers).toEqual(speakers);
		},
	);

	it('keeps the paid transcript when the listening fails', async () => {
		const warned = silenceConsole('warn');
		const { result, sidecar } = transcribe({
			recognize: () =>
				Promise.reject(new Error('Two files are missing.')),
			stored: [{ label: 'Speaker 1', name: 'Priya' }],
		});

		const { transcript } = await result;

		expect(transcript.speakers).toEqual([
			'Priya',
			'Speaker 2',
			'Speaker 3',
		]);
		expect(storedNames(sidecar)['Speaker 1']).toBe('Priya');
		expect(noticeMessages()).toContain(
			'The speakers were not recognized by voice: Two files are missing.',
		);
		expect(warned).toHaveBeenCalledTimes(1);
	});

	it.each([
		[
			'stops at once',
			(): Promise<never> => Promise.reject(new Error('closed')),
		],
		[
			'still answers',
			(): Promise<Map<string, string>> => Promise.resolve(new Map()),
		],
	])(
		'ends as cancelled when it was cancelled and the listening %s',
		async (_what, answer) => {
			const source = new CancellationSource();
			const { result, sidecar } = transcribe({
				recognize: () => {
					source.cancel();
					return answer();
				},
				run: { token: source.token },
			});

			await expect(result).rejects.toThrow(TranscriptionCancelledError);
			expect(sidecar.setSpeakers).not.toHaveBeenCalled();
			expect(noticeMessages()).toEqual([]);
		},
	);

	it('says how far the listening is', async () => {
		const onProgress = jest.fn();

		await transcribe({
			recognize: (_file, speakers, tell) => {
				tell(1, speakers.length);
				return Promise.resolve(new Map());
			},
			run: { onProgress },
		}).result;

		const labels = onProgress.mock.calls.map(
			([, label]) => label as string,
		);
		expect(labels).toContain('Listening to the speakers: 0 of 3');
		expect(labels).toContain('Listening to the speakers: 1 of 3');
	});

	it.each<[string, Partial<RunCase>]>([
		[
			'its toggle is off',
			{ settings: { speakerVoicesOnTranscribe: false } },
		],
		['voices are off', { settings: { speakerVoiceMemoryEnabled: false } }],
		[
			'renaming is off',
			{ settings: { transcriptionSpeakerRenameEnabled: false } },
		],
		[
			'speakers are not told apart',
			{ settings: { transcriptionDiarize: false } },
		],
		[
			'only a stretch is transcribed',
			{ run: { onlyRanges: [{ startSeconds: 0, endSeconds: 5 }] } },
		],
		['the run stores nothing', { run: { sidecar: undefined } }],
	])('does not listen when %s', async (_what, changes) => {
		const recognize = recognizing({ 'Speaker 1': 'Alex' });

		await transcribe({ recognize, ...changes }).result;

		expect(recognize).not.toHaveBeenCalled();
	});
});
