/**
 * What the plugin does the moment a recording finishes.
 *
 * The path from "the recorder saved a file" to "a transcription dialog is
 * open" crosses four settings, a platform check, and a vault lookup, and it is
 * the one sequence a user hits after every single recording. No layer covered
 * it: the unit suites stop at the recorder, and the integration suites start at
 * the dialog.
 * @module tests/e2e/recordThenTranscribe.e2e.test
 */

import { App } from 'obsidian';
import AudioRecorderPlugin from 'src/main';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import type { RecordingTranscriberServices } from 'src/transcription/RecordingTranscriber';
import type { RecordingSaveResult } from 'src/types';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { NEVER_CANCELLED } from 'src/utils/cancellation';
import { at, defined } from '../helpers/assertions';
import { createFile } from '../helpers/createApp';
import { internalsOf } from '../helpers/doubles';
import { setPlatform } from '../helpers/platform';
import { asMockVault } from '../helpers/obsidianMock';
import { noticeMessages } from '../mocks/obsidian';
import { TranscriptionModal } from 'src/ui/TranscriptionModal';
import { RecordingManager } from 'src/recording/RecordingManager';
import type { RecorderDouble } from '../mocks/modules/recordingManager';
import { loadPlugin } from '../helpers/pluginHarness';

jest.mock('src/ui/TranscriptionModal', () => ({
	TranscriptionModal: jest.fn().mockImplementation(() => ({
		open: jest.fn(),
	})),
}));
jest.mock('src/recording/silentChannelDetector', () => ({
	detectSilentChannel: jest.fn().mockResolvedValue(null),
}));

/** Settings that would auto-transcribe, so a case states only what it changes. */
function transcribingSettings(
	patch: Partial<AudioRecorderSettings> = {},
): Partial<AudioRecorderSettings> {
	return {
		transcriptionEnabled: true,
		transcribeOnSave: true,
		transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
		...patch,
	};
}

/** Loads a plugin whose vault holds the recording that was just saved. */
async function loadWithRecording(
	settings: Partial<AudioRecorderSettings>,
	options: { seedRecording?: boolean } = {},
): Promise<AudioRecorderPlugin> {
	const app = new App();
	if (options.seedRecording !== false) {
		asMockVault(app.vault).seed([{ path: 'Recordings/take.webm' }]);
	}
	return (await loadPlugin(settings, app)).plugin;
}

/** Reports a finished recording through the callback the plugin registered. */
function reportSaved(result: Partial<RecordingSaveResult> = {}): void {
	const onSaved = at(jest.mocked(RecordingManager).mock.calls, 0)[5] as (
		saved: RecordingSaveResult,
	) => void;
	onSaved({
		audioPaths: ['Recordings/take.webm'],
		notePath: 'Notes/daily.md',
		durationSeconds: 42,
		...result,
	});
}

beforeEach(() => {
	setPlatform({ isMobile: false, isMobileApp: false });
});

describe('a recording that should be transcribed', () => {
	it('opens the transcription dialog over the file that was saved', async () => {
		await loadWithRecording(transcribingSettings());

		reportSaved();

		expect(TranscriptionModal).toHaveBeenCalledTimes(1);
		const [, file] = at(jest.mocked(TranscriptionModal).mock.calls, 0);
		expect(file.path).toBe('Recordings/take.webm');
	});

	it('starts the run itself rather than waiting to be asked', async () => {
		await loadWithRecording(transcribingSettings());

		reportSaved();

		const options = at(jest.mocked(TranscriptionModal).mock.calls, 0)[3];
		expect(options).toMatchObject({ autoStart: true });
	});

	it('hands the dialog the plugin settings as they stand when read', async () => {
		const plugin = await loadWithRecording(transcribingSettings());

		reportSaved();

		const readSettings = at(
			jest.mocked(TranscriptionModal).mock.calls,
			0,
		)[2];
		expect(readSettings()).toBe(plugin.settings);
	});

	it('tells the dialog which note the recording went into', async () => {
		await loadWithRecording(transcribingSettings());

		reportSaved({ notePath: 'Notes/meeting.md' });

		const options = at(jest.mocked(TranscriptionModal).mock.calls, 0)[3];
		expect(options).toMatchObject({ notePath: 'Notes/meeting.md' });
	});

	it('names no note for a recording that was saved without one', async () => {
		await loadWithRecording(transcribingSettings());

		reportSaved({ notePath: null });

		const options = at(jest.mocked(TranscriptionModal).mock.calls, 0)[3];
		expect(options?.notePath).toBeUndefined();
	});

	it('runs it with the voices the plugin remembers', async () => {
		const plugin = await loadWithRecording(transcribingSettings());
		const recognized = new Map([['Speaker 1', 'Alex']]);
		const asked = jest
			.spyOn(plugin.voiceMemory, 'recognizeSpeakers')
			.mockResolvedValue(recognized);
		reportSaved();
		const options = at(jest.mocked(TranscriptionModal).mock.calls, 0)[3];
		const { services } = internalsOf<{
			services: RecordingTranscriberServices;
		}>(defined(options).transcriber);

		const file = createFile('Recordings/take.webm');
		const answer = await services.recognizeSpeakers?.(
			file,
			[],
			jest.fn(),
			NEVER_CANCELLED,
		);

		expect(answer).toBe(recognized);
		expect(asked.mock.lastCall?.[0]).toBe(file);
	});

	it('opens the dialog it built', async () => {
		await loadWithRecording(transcribingSettings());

		reportSaved();

		const dialog = at(jest.mocked(TranscriptionModal).mock.results, 0)
			.value as { open: jest.Mock };
		expect(dialog.open).toHaveBeenCalled();
	});

	// The save of the last meeting finishes while the next one records, and a
	// dialog opened over that session would take its focus.
	it.each([
		{ capturing: true, minimized: true },
		{ capturing: false, minimized: false },
	])(
		'starts the dialog minimized when a capture is live: $capturing',
		async ({ capturing, minimized }) => {
			await loadWithRecording(transcribingSettings());
			const recorder = at(jest.mocked(RecordingManager).mock.results, 0)
				.value as RecorderDouble;
			recorder.isSessionActive.mockReturnValue(capturing);

			reportSaved();

			const options = at(
				jest.mocked(TranscriptionModal).mock.calls,
				0,
			)[3];
			expect(options).toMatchObject({
				autoStart: true,
				startMinimized: minimized,
			});
		},
	);

	it('transcribes the first file of a multi-track recording', async () => {
		await loadWithRecording(transcribingSettings());

		reportSaved({
			audioPaths: ['Recordings/take.webm', 'Recordings/take-2.webm'],
		});

		const [, file] = at(jest.mocked(TranscriptionModal).mock.calls, 0);
		expect(file.path).toBe('Recordings/take.webm');
	});
});

describe('a recording that should not be transcribed', () => {
	it.each([
		{
			name: 'transcription is off entirely',
			settings: transcribingSettings({ transcriptionEnabled: false }),
		},
		{
			name: 'transcribe-on-save is off',
			settings: transcribingSettings({ transcribeOnSave: false }),
		},
	])('stays out of the way when $name', async ({ settings }) => {
		await loadWithRecording(settings);

		reportSaved();

		expect(TranscriptionModal).not.toHaveBeenCalled();
	});

	it('stays out of the way when the recording produced no audio', async () => {
		await loadWithRecording(transcribingSettings());

		reportSaved({ audioPaths: [] });

		expect(TranscriptionModal).not.toHaveBeenCalled();
	});

	it('stays out of the way when the saved file is not in the vault yet', async () => {
		await loadWithRecording(transcribingSettings(), {
			seedRecording: false,
		});

		reportSaved();

		expect(TranscriptionModal).not.toHaveBeenCalled();
	});
});

describe('a recording on a device that cannot run the chosen engine', () => {
	it('says the run was skipped instead of opening a doomed dialog', async () => {
		// A synced desktop config can select local whisper.cpp, which no
		// mobile device can run: auto-starting would pop a failing dialog
		// after every single recording.
		await loadWithRecording(
			transcribingSettings({
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			}),
		);
		setPlatform({ isMobile: true, isMobileApp: true });

		reportSaved();

		expect(TranscriptionModal).not.toHaveBeenCalled();
		expect(
			noticeMessages().some((message) =>
				message.includes('Transcription was skipped'),
			),
		).toBe(true);
	});

	it('names the way out, not only the problem', async () => {
		await loadWithRecording(
			transcribingSettings({
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			}),
		);
		setPlatform({ isMobile: true, isMobileApp: true });

		reportSaved();

		expect(
			noticeMessages().some((message) =>
				message.includes('Pick a cloud engine in settings'),
			),
		).toBe(true);
	});

	it('runs the same engine happily on a device that supports it', async () => {
		await loadWithRecording(
			transcribingSettings({
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			}),
		);
		setPlatform({ isMobile: false, isMobileApp: false });

		reportSaved();

		expect(TranscriptionModal).toHaveBeenCalledTimes(1);
	});
});

describe('a save result the vault cannot make sense of', () => {
	it.each([
		{
			name: 'the first audio path is empty',
			result: { audioPaths: [''] },
		},
		{
			name: 'the audio path names something the vault does not hold',
			result: { audioPaths: ['Recordings/gone.webm'] },
		},
	])('opens no dialog when $name', async ({ result }) => {
		// The save result is assembled while files are being written and a
		// user can be deleting or renaming in the same window. Resolving the
		// path to an actual file - rather than trusting the string - is what
		// keeps a dialog from opening over a file that is not there, which
		// would fail on its first read with nothing the user can do about it.
		await loadWithRecording(transcribingSettings());

		reportSaved(result);

		expect(TranscriptionModal).not.toHaveBeenCalled();
	});

	it('still opens the dialog when only the note went missing', async () => {
		// A missing note is not a missing recording. The transcript has
		// nowhere to be linked back to, which the run handles by writing to a
		// file instead - refusing to transcribe would lose the audio's only
		// chance at a transcript over a note the user deleted on purpose.
		await loadWithRecording(transcribingSettings());

		reportSaved({ notePath: 'Notes/deleted.md' });

		expect(TranscriptionModal).toHaveBeenCalled();
	});
});
