/**
 * End-to-end test of the speaker roster loop, with no mocked seams between the
 * pieces: a real diarized `TranscriptionService` run writes through a real
 * `RecordingSidecarStore` onto a real (in-memory) sidecar file, and the real
 * `SpeakerRenameModal` then reads that same file back.
 *
 * The unit suites each verify one half against a stub, which is exactly how a
 * roster written in one shape and read in another would slip through. This
 * drives the actual JSON: the participants a run carried, the first-turn
 * offsets it measured, the preview those offsets produce, and the name the
 * dialog writes back.
 * @jest-environment jsdom
 */

import type { App, TFile } from 'obsidian';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { RecordingSidecarStore } from 'src/sidecar/RecordingSidecarStore';
import type { SpeakerEntry } from 'src/sidecar/recordingSidecarModel';
import type { SpeakerRecognizer } from 'src/transcription/recognizedSpeakers';
import { TranscriptionService } from 'src/transcription/TranscriptionService';
import type { TranscriptionProvider } from 'src/transcription/providers/TranscriptionProvider';
import type { TranscriptSegment } from 'src/transcription/TranscriptTypes';
import { SpeakerRenameModal } from 'src/ui/SpeakerRenameModal';
import { internalsOf, partial, silenceConsole } from '../helpers/doubles';
import { applyAnsweringMerge, typeSpeakerNames } from '../helpers/speakerRows';
import { createMockApp, fakeVaultFiles } from '../helpers/createApp';
import { fakeProvider } from '../helpers/providerFixtures';
import { installControlledAudio } from '../helpers/mediaMocks';

/** Internal surface the test drives, mirroring the dialog's unit suite. */
interface ModalInternals {
	render(): Promise<void>;
	apply(): Promise<void>;
	undo(): Promise<void>;
	suggestionPool(): string[];
	inputs: Map<string, HTMLInputElement>;
	previewButtons: Map<string, { buttonEl: HTMLButtonElement }>;
}

const audioFile = partial<TFile>({
	name: 'standup.webm',
	extension: 'webm',
	path: 'audio/standup.webm',
});

/** The sidecar path the store derives for the recording under test. */
const SIDECAR_PATH = 'audio/standup.webm.markers.json';

/**
 * Two speakers, the first talking across two consecutive segments so the
 * measured turn has to span both.
 */
const segments: TranscriptSegment[] = [
	{ start: 3, end: 6, text: 'morning all', speaker: 'Speaker 1' },
	{ start: 6, end: 9.5, text: 'lets start', speaker: 'Speaker 1' },
	{ start: 10, end: 14, text: 'api is done', speaker: 'Speaker 2' },
];

/** An App backed by an in-memory vault, shared by the store and the dialog. */
function makeApp(): { app: App; files: Map<string, string> } {
	const { files, vault } = fakeVaultFiles();
	const app = createMockApp({
		vault: {
			// No transcript outputs were recorded and the recording itself is
			// not in the file map, so the vault finds only the sidecar and the
			// rename touches no other file; the dialog still resolves the
			// recording for playback.
			...vault,
			getResourcePath: (file: TFile) => `app://vault/${file.path}`,
			readBinary: () => Promise.resolve(new ArrayBuffer(4)),
		},
		fileManager: {
			generateMarkdownLink: (
				_f: unknown,
				_n: unknown,
				_s: unknown,
				label: string,
			) => `[${label}](standup.webm)`,
		},
		metadataCache: { resolvedLinks: {} },
	}).app;
	return { app, files };
}

/**
 * A whole-file provider returning diarized segments untouched.
 * @param said - The segments
 * @returns The provider double
 */
function makeProvider(said: TranscriptSegment[]): TranscriptionProvider {
	return fakeProvider({
		id: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
		transcribe: { segments: said },
	});
}

/** Settings that diarize and carry a selected participant profile. */
function settingsWithProfile(): AudioRecorderSettings {
	return mergeSettings({
		transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
		transcriptionDiarize: true,
		profiles: [
			{
				id: 'p1',
				kind: 'participants',
				name: 'Weekly sync',
				body: 'Maria\nIvan',
			},
		],
		selectedProfileIds: { participants: 'p1' },
	});
}

/** Where the first speaker's only turn is stored, over two segments. */
const OPENING = {
	firstStart: 3,
	firstEnd: 9.5,
	longestTurns: [{ start: 3, end: 9.5 }],
};

/** Where the second speaker's only turn is stored. */
const REPLY = {
	firstStart: 10,
	firstEnd: 14,
	longestTurns: [{ start: 10, end: 14 }],
};

/** The transcript section of the sidecar file as it actually sits on disk. */
function storedTranscript(files: Map<string, string>): Record<string, unknown> {
	const raw = files.get(SIDECAR_PATH);
	if (!raw) {
		throw new Error('no sidecar was written');
	}
	return (JSON.parse(raw) as { transcript: Record<string, unknown> })
		.transcript;
}

/** Installs a deterministic audio element as the global Audio factory. */
describe('speaker roster round trip', () => {
	/** Transcribes once through the real service and real store. */
	async function transcribe(
		app: App,
		store: RecordingSidecarStore,
		settings: AudioRecorderSettings,
		recognizeSpeakers?: SpeakerRecognizer,
		said = segments,
	): Promise<void> {
		const service = new TranscriptionService(app, () => settings, {
			createProvider: () => makeProvider(said),
		});
		await service.run(audioFile, {
			notePathForLinks: 'note.md',
			sidecar: store,
			recognizeSpeakers,
		});
	}

	/** The names on disk, each with whether it is still a guess. */
	const namesOnDisk = (files: Map<string, string>): unknown[] =>
		(storedTranscript(files).speakers as SpeakerEntry[]).map(
			({ name, recognized }) => [name, recognized ?? false],
		);

	/** A listening that recognizes the two speakers as given. */
	const hearing =
		(first: string, second: string): SpeakerRecognizer =>
		() =>
			Promise.resolve(
				new Map([
					['Speaker 1', first],
					['Speaker 2', second],
				]),
			);

	/** Opens the rename dialog over a store, rendered and ready to type into. */
	async function dialogOver(
		app: App,
		sidecar: RecordingSidecarStore,
		settings: AudioRecorderSettings,
	): Promise<{ modal: SpeakerRenameModal; internals: ModalInternals }> {
		const modal = new SpeakerRenameModal(app, audioFile, {
			getSettings: () => settings,
			saveSettings: () => Promise.resolve(),
			saveSettingsInBackground: () => Promise.resolve(),
			redrawSettings: () => undefined,
			sidecar,
		});
		const internals = internalsOf<ModalInternals>(modal);
		modal.open();
		await internals.render();
		return { modal, internals };
	}

	/**
	 * Transcribes one recording and opens the rename dialog over it, rendered
	 * and ready to type into. Every test here starts from that state; what
	 * they differ on is what they type and what they then read back.
	 * @returns The dialog's internals, the vault's files, and the settings
	 */
	async function openRenameDialog(): Promise<{
		app: App;
		store: RecordingSidecarStore;
		files: Map<string, string>;
		settings: AudioRecorderSettings;
		modal: SpeakerRenameModal;
		internals: ModalInternals;
	}> {
		installControlledAudio({ duration: 600 });
		const { app, files } = makeApp();
		const store = new RecordingSidecarStore(app);
		const settings = settingsWithProfile();
		await transcribe(app, store, settings);

		const { modal, internals } = await dialogOver(app, store, settings);

		return { app, store, files, settings, modal, internals };
	}

	it('writes the participants and first-turn offsets into the real sidecar file', async () => {
		const { app, files } = makeApp();
		const store = new RecordingSidecarStore(app);
		await transcribe(app, store, settingsWithProfile());

		const transcript = storedTranscript(files);
		// The profile's names travel with the recording, tagged with the
		// profile they came from...
		expect(transcript.participants).toEqual(['Maria', 'Ivan']);
		expect(transcript.participantProfileId).toBe('p1');
		// ...and Speaker 1's turn spans both of its consecutive segments.
		expect(transcript.speakers).toEqual([
			{ label: 'Speaker 1', ...OPENING },
			{ label: 'Speaker 2', ...REPLY },
		]);
	});

	it('the dialog reads that file back: suggestions, offsets, and a working preview', async () => {
		const audio = installControlledAudio({ duration: 600 });
		const { app } = makeApp();
		const store = new RecordingSidecarStore(app);
		const settings = settingsWithProfile();
		await transcribe(app, store, settings);

		// A second store instance, so the dialog genuinely parses the file from
		// disk rather than reading a cache the run left behind.
		const reader = new RecordingSidecarStore(app);
		const { modal, internals } = await dialogOver(app, reader, settings);

		// The stored profile re-selects itself, so its names suggest.
		expect(internals.suggestionPool()).toEqual(['Maria', 'Ivan']);
		expect(modal.contentEl.textContent).toContain('First speaks at 0:03');
		expect(modal.contentEl.textContent).toContain('First speaks at 0:10');

		// Pressing a row's button plays from the offset the run measured.
		internals.previewButtons.get('Speaker 2')?.buttonEl.click();
		expect(audio.audio.currentTime).toBe(10);

		modal.close();
	});

	/** Settings under which a run listens to its speakers. */
	const listeningSettings = (): AudioRecorderSettings => ({
		...settingsWithProfile(),
		transcriptionSpeakerRenameEnabled: true,
		speakerVoiceMemoryEnabled: true,
		speakerVoicesOnTranscribe: true,
	});

	describe('names and labels across several transcriptions', () => {
		/** A recording whose runs and dialogs share one real sidecar. */
		function recording(): {
			run: (
				heard: Record<string, string>,
				said?: TranscriptSegment[],
			) => Promise<void>;
			runWith: (
				recognize: SpeakerRecognizer,
				said?: TranscriptSegment[],
			) => Promise<void>;
			apply: (names: Record<string, string>) => Promise<void>;
			undo: () => Promise<void>;
			names: () => Record<string, unknown>;
		} {
			installControlledAudio({ duration: 600 });
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			const settings = listeningSettings();

			const runWith = (
				recognize: SpeakerRecognizer,
				said?: TranscriptSegment[],
			): Promise<void> =>
				transcribe(app, store, settings, recognize, said);

			return {
				runWith,
				run: (heard, said) =>
					runWith(
						() => Promise.resolve(new Map(Object.entries(heard))),
						said,
					),
				apply: async (names) => {
					const { internals } = await dialogOver(
						app,
						store,
						settings,
					);
					typeSpeakerNames(internals.inputs, names);
					await internals.apply();
				},
				undo: async () => {
					const { internals } = await dialogOver(
						app,
						store,
						settings,
					);
					await internals.undo();
				},
				names: () =>
					Object.fromEntries(
						(
							storedTranscript(files).speakers as SpeakerEntry[]
						).map(({ label, name, recognized }) => [
							label,
							recognized ? `${String(name)}?` : name,
						]),
					),
			};
		}

		/** What the same two people said, under the labels of another engine. */
		const labelled = (first: string, second: string): TranscriptSegment[] =>
			segments.map((segment) => ({
				...segment,
				speaker: segment.speaker === 'Speaker 1' ? first : second,
			}));
		const otherLabels = labelled('speaker_1', 'speaker_2');
		/** An engine asked for real names as labels knew one of them. */
		const namedLabels = labelled('Olga', 'Speaker 2');

		it('keeps a name the later run recognized', async () => {
			const { run, apply, undo, names } = recording();
			await run({});
			await apply({ 'Speaker 1': 'Priya' });
			await run({ 'Speaker 2': 'Alex' });

			await undo();

			expect(names()).toEqual({
				'Speaker 1': undefined,
				'Speaker 2': 'Alex?',
			});
		});

		it('gives no name that is a label of an earlier run', async () => {
			const { run, apply, names } = recording();
			await run({}, namedLabels);
			await run({ 'Speaker 1': 'Olga' });
			expect(names()).toEqual({
				'Speaker 1': undefined,
				'Speaker 2': undefined,
				Olga: undefined,
			});

			// The dialog refuses every name while one equals a label
			await apply({ 'Speaker 2': 'Ben' });

			expect(names()).toMatchObject({ 'Speaker 2': 'Ben' });
		});

		it.each<[string, SpeakerRecognizer]>([
			['the listening fails', () => Promise.reject(new Error('closed'))],
			['nobody is recognized', () => Promise.resolve(new Map())],
		])(
			'takes a guess off a label that is gone when it became a label and %s',
			async (_what, recognize) => {
				silenceConsole('warn');
				const { run, runWith, apply, names } = recording();
				await run({ speaker_1: 'Olga' }, otherLabels);
				await runWith(recognize, namedLabels);
				expect(names()).toMatchObject({
					Olga: undefined,
					speaker_1: undefined,
				});

				await apply({ 'Speaker 2': 'Ben' });

				expect(names()).toMatchObject({ 'Speaker 2': 'Ben' });
			},
		);

		it('does not bring back a guess that has become a label', async () => {
			const { run, apply, undo, names } = recording();
			await run({ speaker_1: 'Olga' }, otherLabels);
			await apply({ speaker_1: 'Bob' });
			await run({}, namedLabels);

			await undo();

			expect(names()).toMatchObject({
				Olga: undefined,
				speaker_1: undefined,
			});
		});

		it('does not give a name back to the label it moved away from', async () => {
			const { run, apply, undo, names } = recording();
			await run({});
			await apply({ 'Speaker 1': 'Alex' });
			await run({ speaker_1: 'Alex' }, otherLabels);
			await apply({ speaker_2: 'Bea' });

			const moved = {
				speaker_1: 'Alex?',
				speaker_2: undefined,
				'Speaker 1': undefined,
				'Speaker 2': undefined,
			};
			await undo();
			expect(names()).toEqual(moved);

			// The rename that gave the name to the old label is undone next
			await undo();
			expect(names()).toEqual(moved);
		});

		it('does not bring a guess back that a later run gave to somebody else', async () => {
			const { run, apply, undo, names } = recording();
			await run({ 'Speaker 1': 'Alex' });
			await apply({ 'Speaker 1': 'Bob' });
			await run({ 'Speaker 2': 'Alex' });

			await undo();

			expect(names()).toEqual({
				'Speaker 1': undefined,
				'Speaker 2': 'Alex?',
			});
		});
	});

	it("a voice match follows the voice until Apply makes the name the user's", async () => {
		installControlledAudio({ duration: 600 });
		const { app, files } = makeApp();
		const store = new RecordingSidecarStore(app);
		const settings = listeningSettings();

		await transcribe(app, store, settings, hearing('Alex', 'Maria'));
		// The engine numbers the same two people the other way
		await transcribe(app, store, settings, hearing('Maria', 'Alex'));
		expect(namesOnDisk(files)).toEqual([
			['Maria', true],
			['Alex', true],
		]);

		const opened = await dialogOver(app, store, settings);
		await opened.internals.apply();

		const recognize = jest.fn(hearing('Alex', 'Maria'));
		await transcribe(app, store, settings, recognize);
		expect(recognize).not.toHaveBeenCalled();
		expect(namesOnDisk(files)).toEqual([
			['Maria', false],
			['Alex', false],
		]);

		const reopened = await dialogOver(app, store, settings);
		await reopened.internals.undo();
		expect(namesOnDisk(files)).toEqual([
			['Maria', true],
			['Alex', true],
		]);
	});

	it('a name applied in the dialog is written back into the same file', async () => {
		const { files, settings, internals } = await openRenameDialog();

		const first = internals.inputs.get('Speaker 1');
		if (!first) {
			throw new Error('missing input');
		}
		// A name in neither the recording's roster nor the profile.
		first.value = 'Priya';
		await internals.apply();

		const transcript = storedTranscript(files);
		expect(transcript.participants).toEqual(['Maria', 'Ivan', 'Priya']);
		// The name landed on the roster and the offsets survived the rename.
		expect(transcript.speakers).toEqual([
			{ label: 'Speaker 1', name: 'Priya', ...OPENING },
			{ label: 'Speaker 2', ...REPLY },
		]);
		// The profile learned it too, for the next recording that picks it.
		expect(settings.profiles[0]?.body).toBe('Maria\nIvan\nPriya');
	});

	it('a merge applied in the dialog survives a re-transcription', async () => {
		// The whole point of merging: diarization split one person across two
		// labels, and the next run must not hand them back as two people.
		const { app, store, files, settings, internals } =
			await openRenameDialog();
		typeSpeakerNames(internals.inputs, {
			'Speaker 1': 'Priya',
			'Speaker 2': 'Priya',
		});
		await applyAnsweringMerge(() => internals.apply(), 'Merge');

		await transcribe(app, store, settings);

		const transcript = storedTranscript(files);
		expect(transcript.speakers).toEqual([
			{ label: 'Speaker 1', name: 'Priya', ...OPENING },
			{
				label: 'Speaker 2',
				name: 'Priya',
				...REPLY,
			},
		]);
		// One person, stored once, however many labels resolve to the name.
		expect(transcript.participants).toEqual(['Maria', 'Ivan', 'Priya']);
	});

	it('a re-transcription keeps the name and refreshes the offsets', async () => {
		const { app, store, files, settings, internals } =
			await openRenameDialog();
		const first = internals.inputs.get('Speaker 1');
		if (!first) {
			throw new Error('missing input');
		}
		first.value = 'Priya';
		await internals.apply();

		await transcribe(app, store, settings);

		const transcript = storedTranscript(files);
		expect(transcript.speakers).toEqual([
			{ label: 'Speaker 1', name: 'Priya', ...OPENING },
			{ label: 'Speaker 2', ...REPLY },
		]);
		// The run re-recorded its profile without dropping the applied name.
		expect(transcript.participants).toEqual(['Maria', 'Ivan', 'Priya']);
	});
});
