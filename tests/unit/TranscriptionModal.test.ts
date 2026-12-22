/**
 * Unit tests for TranscriptionModal background/minimize behavior.
 * @module tests/unit/TranscriptionModal.test
 */

import { App, Notice, TFile } from 'obsidian';
import { noticeMessages } from '../mocks/obsidian';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import type { Profile, ProfileKindId } from 'src/settings/profiles';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import {
	TranscriptionModal,
	type TranscriptionModalOptions,
} from 'src/ui/TranscriptionModal';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { createFile } from '../helpers/createApp';
import { allEls, control, el, maybeEl } from '../helpers/dom';
import { OBSIDIAN } from '../helpers/selectors';
import {
	hasSettingRow,
	settingNames,
	rowDescription,
	rowInput,
	rowOptions,
	rowSelect,
	rowToggle,
	rowToggleOn,
	settingRow,
	pickInRow,
} from '../helpers/settingRows';
import { setPlatform, useDesktopPlatform } from '../helpers/platform';
import { deferred, tick } from '../helpers/async';
import { at } from '../helpers/assertions';
import { internalsOf, transcriberDouble } from '../helpers/doubles';
import { asMockApp, asMockVault } from '../helpers/obsidianMock';
import { MODAL } from '../helpers/selectors';

// The run itself has its own suites (RecordingTranscriber, runTranscription,
// the providers); what this dialog owes is the run it asks for and what it
// shows of the outcome, so every dialog here runs on a double whose outcome
// each case scripts.
let transcriber: ReturnType<typeof transcriberDouble>;

beforeEach(() => {
	transcriber = transcriberDouble();
});

/** How a scripted run ends. */
type RunOutcome = Awaited<ReturnType<typeof transcriber.transcribe>>;

type TranscriptionModalInternals = {
	startRun: (picked: boolean) => Promise<void>;
	minimize: () => void;
	minimized: boolean;
	job: { running: boolean };
};

/**
 * Starts a run that stays in flight.
 * @param modal - The opened dialog
 * @returns What the dialog asked the transcriber for, whose callbacks drive
 *   the run from here on
 */
function startEndlessRun(
	modal: TranscriptionModal,
): Parameters<typeof transcriber.transcribe>[0] {
	transcriber.transcribe.mockReturnValue(new Promise(() => {}));
	void internalsOf<TranscriptionModalInternals>(modal).startRun(true);
	return at(transcriber.transcribe.mock.calls, 0)[0];
}

function createAudioFile(): TFile {
	const file = createFile('Audio/meeting.webm');
	Object.defineProperty(file, 'name', { value: 'meeting.webm' });
	return file;
}

function getSettings(): AudioRecorderSettings {
	return { ...DEFAULT_SETTINGS };
}

function createModal(callbacks: {
	show: jest.Mock;
	clear: jest.Mock;
}): TranscriptionModal {
	return new TranscriptionModal(new App(), createAudioFile(), getSettings, {
		transcriber,
		backgroundProgress: callbacks,
	});
}

/** One stored profile of a kind, as the unified model holds it. */
function storedProfile(
	kind: ProfileKindId,
	id: string,
	name: string,
	body: string,
): Profile {
	return { id, kind, name, body };
}

describe('TranscriptionModal minimize behavior', () => {
	it('publishes status-bar progress without cancelling the running job', () => {
		const callbacks = {
			show: jest.fn(),
			clear: jest.fn(),
		};
		const modal = createModal(callbacks);
		const internals = internalsOf<TranscriptionModalInternals>(modal);

		modal.onOpen();
		const run = startEndlessRun(modal);
		run.onProgress?.(0.42, 'Uploading audio...');
		internals.minimize();
		modal.onClose();

		expect(callbacks.show).toHaveBeenCalledWith(
			{
				percent: 42,
				description: 'Uploading audio...',
			},
			expect.any(Function),
		);
		expect(callbacks.clear).not.toHaveBeenCalled();
		expect(run.token?.isCancelled()).toBe(false);
		expect(internals.minimized).toBe(true);
		expect(modal.contentEl.textContent).toContain('Source: meeting.webm');
	});

	it('clears background progress when the minimized modal is restored', () => {
		const callbacks = {
			show: jest.fn(),
			clear: jest.fn(),
		};
		const modal = createModal(callbacks);
		const internals = internalsOf<TranscriptionModalInternals>(modal);

		modal.onOpen();
		const run = startEndlessRun(modal);
		run.onProgress?.(0.25, 'Transcribing chunk...');
		internals.minimize();

		const lastShowCall =
			callbacks.show.mock.calls[callbacks.show.mock.calls.length - 1];
		const restore = lastShowCall?.[1] as (() => void) | undefined;
		restore?.();

		// Cleared exactly twice: once by restore() itself and once by the
		// rendered-modal branch of onOpen (Modal.open() invokes onOpen,
		// in Obsidian and in the mock alike); the callback is idempotent
		expect(callbacks.clear).toHaveBeenCalledTimes(2);
		expect(internals.minimized).toBe(false);
	});

	it('cancels a running transcription when the modal is closed directly', () => {
		const callbacks = {
			show: jest.fn(),
			clear: jest.fn(),
		};
		const modal = createModal(callbacks);

		modal.onOpen();
		const run = startEndlessRun(modal);
		modal.onClose();

		expect(run.token?.isCancelled()).toBe(true);
		expect(callbacks.clear).toHaveBeenCalledTimes(1);
		expect(modal.contentEl.textContent).toBe('');
	});
});

describe('TranscriptionModal platform gating', () => {
	afterEach(() => {
		useDesktopPlatform();
	});

	/** The rendered engine select and its options, from the modal DOM. */
	function engineOptions(modal: TranscriptionModal): HTMLOptionElement[] {
		const selects = Array.from(modal.contentEl.querySelectorAll('select'));
		const engineSelect = selects.find((select) =>
			Array.from(select.options).some(
				(option) =>
					option.value === TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			),
		);
		expect(engineSelect).toBeDefined();
		return Array.from(engineSelect?.options ?? []);
	}

	it('blocks the local whisper.cpp engine option on mobile', () => {
		// The per-run dialog must gate engines exactly like the settings
		// tab: a doomed local run should not be selectable on mobile
		setPlatform({ isMobile: true });
		const modal = createModal({ show: jest.fn(), clear: jest.fn() });
		modal.onOpen();

		const options = new Map(
			engineOptions(modal).map((option) => [
				option.value,
				option.disabled,
			]),
		);
		expect(options.get(TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER)).toBe(
			true,
		);
		expect(options.get(TRANSCRIPTION_PROVIDER_IDS.WHISPER_API)).toBe(false);
		expect(options.get(TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM)).toBe(false);
		expect(options.get(TRANSCRIPTION_PROVIDER_IDS.GEMINI)).toBe(false);
	});

	it('keeps every engine selectable on desktop', () => {
		const modal = createModal({ show: jest.fn(), clear: jest.fn() });
		modal.onOpen();

		for (const option of engineOptions(modal)) {
			expect(option.disabled).toBe(false);
		}
	});

	/** The rendered Transcribe button, located by its label. */
	function runButton(
		modal: TranscriptionModal,
	): HTMLButtonElement | undefined {
		return Array.from(modal.contentEl.querySelectorAll('button')).find(
			(button) => button.textContent === 'Transcribe',
		);
	}

	function createLocalWhisperModal(
		options: Partial<TranscriptionModalOptions> = {},
	): TranscriptionModal {
		return new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => ({
				...DEFAULT_SETTINGS,
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			}),
			{
				transcriber,
				backgroundProgress: { show: jest.fn(), clear: jest.fn() },
				...options,
			},
		);
	}

	it('disables the Transcribe button when the stored engine is unavailable on mobile', () => {
		// A local whisper.cpp selection synced from desktop stays the active
		// value on mobile; the run must read as blocked, not merely the
		// option, so the disabled selection cannot be launched by a click.
		setPlatform({ isMobile: true });
		const modal = createLocalWhisperModal();
		modal.onOpen();

		expect(runButton(modal)?.disabled).toBe(true);
	});

	it('refuses to start a run for an unavailable stored engine', async () => {
		// Guards the run itself (including the auto-start path), so a
		// doomed local run never launches; it surfaces a clear notice
		// instead of failing later with a generic transcription error.
		setPlatform({ isMobile: true });
		const notice = jest.mocked(Notice);
		notice.mockClear();
		const modal = createLocalWhisperModal();
		const internals = internalsOf<TranscriptionModalInternals>(modal);
		modal.onOpen();

		await internals.startRun(true);

		expect(internals.job.running).toBe(false);
		expect(notice).toHaveBeenCalledWith(
			expect.stringContaining('not available on this device'),
		);
	});

	it('tells the one that started it why the run never began', async () => {
		setPlatform({ isMobile: true });
		const onRunSettled = jest.fn();
		const modal = createLocalWhisperModal({ onRunSettled });
		modal.onOpen();

		await internalsOf<TranscriptionModalInternals>(modal).startRun(true);

		expect(onRunSettled).toHaveBeenCalledWith({
			status: 'failed',
			message:
				'The selected engine is not available on this device. Pick a cloud engine to transcribe here.',
		});
	});

	it('leaves the Transcribe button enabled on desktop', () => {
		const modal = createLocalWhisperModal();
		modal.onOpen();

		expect(runButton(modal)?.disabled).toBe(false);
	});
});

/**
 * The dropdown of the setting row with the given name, or null when that row
 * is not rendered. By name rather than by option text, since several pickers
 * offer a "None" option.
 */
function selectByName(
	modal: TranscriptionModal,
	name: string,
): HTMLSelectElement | null {
	if (!hasSettingRow(modal.contentEl, name)) {
		return null;
	}
	return maybeEl<HTMLSelectElement>(
		settingRow(modal.contentEl, name),
		'select',
	);
}

/** The Dictionary select, which must exist wherever it is asked for. */
function dictionarySelect(modal: TranscriptionModal): HTMLSelectElement {
	const select = selectByName(modal, 'Dictionary profile');
	if (!select) {
		throw new Error('Dictionary select not rendered');
	}
	return select;
}

describe('TranscriptionModal dictionary profile selection', () => {
	function settingsWithProfiles(selectedId: string): AudioRecorderSettings {
		return {
			...DEFAULT_SETTINGS,
			// The dictionary picker lives under the advanced master switch.
			transcriptionAdvancedSettingsEnabled: true,
			profiles: [
				storedProfile('dictionary', 'a', 'Standup', 'gRPC'),
				storedProfile('dictionary', 'b', 'Legal', 'affidavit'),
			],
			selectedProfileIds: {
				...DEFAULT_SETTINGS.selectedProfileIds,
				dictionary: selectedId,
			},
		};
	}

	it('lists None plus each profile in the Dictionary dropdown', () => {
		const settings = settingsWithProfiles('a');
		const modal = openedOver(settings);

		const select = dictionarySelect(modal);
		expect(Array.from(select.options).map((o) => o.textContent)).toEqual([
			'None',
			'Standup',
			'Legal',
		]);
		expect(Array.from(select.options).map((o) => o.value)).toEqual([
			'',
			'a',
			'b',
		]);
	});

	it('persists the picked profile and updates the run snapshot', () => {
		const settings = settingsWithProfiles('');
		const onProfileSelected = jest.fn().mockResolvedValue(undefined);
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => settings,
			{ transcriber, onProfileSelected },
		);
		modal.onOpen();

		const select = dictionarySelect(modal);
		select.value = 'a';
		select.dispatchEvent(new Event('change'));

		expect(onProfileSelected).toHaveBeenCalledWith('dictionary', 'a');
		const runSettings = (
			modal as unknown as { runSettings: AudioRecorderSettings }
		).runSettings;
		expect(runSettings.selectedProfileIds.dictionary).toBe('a');
		// The saved settings object stays untouched: persistence rides on the
		// callback, not on mutating the shared settings from the dialog.
		expect(settings.selectedProfileIds.dictionary).toBe('');
	});
});

describe('TranscriptionModal participant profile selection', () => {
	/** Settings whose engine and toggle actually produce speaker labels. */
	function diarizingSettings(
		overrides: Partial<AudioRecorderSettings> = {},
	): AudioRecorderSettings {
		return {
			...DEFAULT_SETTINGS,
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			transcriptionDiarize: true,
			profiles: [
				storedProfile('participants', 's1', 'Weekly sync', 'Alex'),
				storedProfile('participants', 's2', 'Interviews', ''),
			],
			selectedProfileIds: DEFAULT_SETTINGS.selectedProfileIds,
			...overrides,
		};
	}

	it('lists None plus each profile when the run will diarize', () => {
		const settings = diarizingSettings();
		const modal = openedOver(settings);

		const select = selectByName(modal, 'Participant profile');
		expect(select).not.toBeNull();
		expect(
			Array.from(select?.options ?? []).map((o) => o.textContent),
		).toEqual(['None', 'Weekly sync', 'Interviews']);
	});

	it('hides the picker when the run produces no speakers', () => {
		// Nothing to name: without diarization the roster the profile fills is
		// never written.
		const withoutDiarize = diarizingSettings({
			transcriptionDiarize: false,
		});
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => withoutDiarize,
			{ transcriber },
		);
		modal.onOpen();
		expect(selectByName(modal, 'Participant profile')).toBeNull();

		// Same for an engine that cannot diarize, even with the toggle stored on.
		const nonDiarizing = diarizingSettings({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
		});
		const other = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => nonDiarizing,
			{ transcriber },
		);
		other.onOpen();
		expect(selectByName(other, 'Participant profile')).toBeNull();
	});

	it('persists the picked profile and updates the run snapshot', () => {
		const settings = diarizingSettings();
		const onProfileSelected = jest.fn().mockResolvedValue(undefined);
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => settings,
			{ transcriber, onProfileSelected },
		);
		modal.onOpen();

		const select = selectByName(modal, 'Participant profile');
		if (!select) {
			throw new Error('Participant profile select not rendered');
		}
		select.value = 's1';
		select.dispatchEvent(new Event('change'));

		expect(onProfileSelected).toHaveBeenCalledWith('participants', 's1');
		expect(runSettingsOf(modal).selectedProfileIds.participants).toBe('s1');
		// The shared settings object stays untouched: persistence rides on the
		// callback, matching the dictionary and chapter flows.
		expect(settings.selectedProfileIds.participants).toBe('');
	});

	it('names where the picked roster text comes from, and follows the pick', async () => {
		const note = 'Teams/Weekly.md';
		const settings = diarizingSettings({
			profiles: [
				{
					...storedProfile(
						'participants',
						's1',
						'Weekly sync',
						'Alex',
					),
					sourcePath: note,
				},
				storedProfile('participants', 's2', 'Interviews', ''),
			],
			selectedProfileIds: {
				...DEFAULT_SETTINGS.selectedProfileIds,
				participants: 's1',
			},
		});
		const app = new App();
		asMockVault(app.vault).seed([{ path: note, content: '- Alex' }]);
		const modal = new TranscriptionModal(
			app,
			createAudioFile(),
			() => settings,
			{ transcriber },
		);
		modal.onOpen();
		const description = (): string =>
			rowDescription(settingRow(modal.contentEl, 'Participant profile'));

		expect(description()).toContain(`Uses the text of ${note}.`);

		const select = selectByName(modal, 'Participant profile');
		if (!select) {
			throw new Error('Participant profile select not rendered');
		}
		select.value = 's2';
		select.dispatchEvent(new Event('change'));
		await tick();

		expect(description()).toContain('Uses the text typed in the settings.');
	});

	it('shows a removed profile as None rather than a dangling selection', () => {
		const stored = diarizingSettings({
			selectedProfileIds: {
				...DEFAULT_SETTINGS.selectedProfileIds,
				participants: 's1',
			},
		});
		const selected = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => stored,
			{ transcriber },
		);
		selected.onOpen();
		expect(selectByName(selected, 'Participant profile')?.value).toBe('s1');

		const stale = diarizingSettings({
			selectedProfileIds: {
				...DEFAULT_SETTINGS.selectedProfileIds,
				participants: 'gone',
			},
		});
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => stale,
			{ transcriber },
		);
		modal.onOpen();
		expect(selectByName(modal, 'Participant profile')?.value).toBe('');
	});
});

/** The chapter-profile select is the one carrying the base-prompt option. */
function chapterProfileSelect(
	modal: TranscriptionModal,
): HTMLSelectElement | null {
	return hasSettingRow(modal.contentEl, 'Chapter guidance profile')
		? rowSelect(settingRow(modal.contentEl, 'Chapter guidance profile'))
		: null;
}

describe('TranscriptionModal chapter profile selection', () => {
	function settingsWithChapterProfiles(
		onTranscribe: boolean,
	): AudioRecorderSettings {
		return {
			...DEFAULT_SETTINGS,
			transcriptionAutoChaptersEnabled: true,
			transcriptionAutoChaptersOnTranscribe: onTranscribe,
			profiles: [
				storedProfile(
					'chapterPrompt',
					'c1',
					'Agenda',
					'Split by agenda item.',
				),
				storedProfile(
					'chapterPrompt',
					'c2',
					'Topic',
					'Split by topic.',
				),
			],
			selectedProfileIds: {
				...DEFAULT_SETTINGS.selectedProfileIds,
				chapterPrompt: '',
			},
		};
	}

	it('shows the chapter-profile picker only when generate-after is on', () => {
		const off = settingsWithChapterProfiles(false);
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => off,
			{ transcriber },
		);
		modal.onOpen();
		expect(chapterProfileSelect(modal)).toBeNull();
	});

	it('describes the compact picker only by the picked guidance text', async () => {
		const modal = openedOver(settingsWithChapterProfiles(true));
		const description = (): string =>
			rowDescription(
				settingRow(modal.contentEl, 'Chapter guidance profile'),
			);

		// None applies no guidance, so the picker says nothing.
		expect(description()).toBe('');

		const select = chapterProfileSelect(modal);
		if (!select) {
			throw new Error('Chapter profile select not rendered');
		}
		select.value = 'c1';
		select.dispatchEvent(new Event('change'));
		await tick();

		expect(description()).toBe('Uses the text typed in the settings.');
	});

	it('persists the picked chapter profile and updates the run snapshot', () => {
		const settings = settingsWithChapterProfiles(true);
		const onProfileSelected = jest.fn().mockResolvedValue(undefined);
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => settings,
			{ transcriber, onProfileSelected },
		);
		modal.onOpen();

		const select = chapterProfileSelect(modal);
		expect(select).not.toBeNull();
		expect(
			Array.from(select?.options ?? []).map((o) => o.textContent),
			// None under the kind's own label, as every picker of the dialog and
			// the settings offer it.
		).toEqual(['None', 'Agenda', 'Topic']);
		(select as HTMLSelectElement).value = 'c1';
		select?.dispatchEvent(new Event('change'));

		expect(onProfileSelected).toHaveBeenCalledWith('chapterPrompt', 'c1');
		const runSettings = (
			modal as unknown as { runSettings: AudioRecorderSettings }
		).runSettings;
		expect(runSettings.selectedProfileIds.chapterPrompt).toBe('c1');
		// The shared settings object stays untouched: persistence rides on the
		// callback, matching the dictionary-profile flow.
		expect(settings.selectedProfileIds.chapterPrompt).toBe('');
	});
});

/**
 * Finds the toggle (checkbox container) of the setting row with the given
 * name, so a test can flip a specific toggle among the many the dialog renders.
 */
function toggleByName(modal: TranscriptionModal, name: string): HTMLElement {
	const items = Array.from(modal.contentEl.querySelectorAll('.setting-item'));
	const item = items.find(
		(el) => el.querySelector('.setting-item-name')?.textContent === name,
	);
	if (!item) {
		throw new Error(`Setting "${name}" not rendered`);
	}
	const toggle = item.querySelector<HTMLElement>('.checkbox-container');
	if (!toggle) {
		throw new Error(`Toggle for "${name}" not rendered`);
	}
	return toggle;
}

/**
 * A dialog opened over the given settings with no run callbacks, which is the
 * arrangement most of these tests need and none of them vary.
 * @param settings - The settings the dialog reads
 * @returns The opened modal
 */
function openedOver(settings: AudioRecorderSettings): TranscriptionModal {
	const modal = new TranscriptionModal(
		new App(),
		createAudioFile(),
		() => settings,
		{ transcriber },
	);
	modal.onOpen();
	return modal;
}

function runSettingsOf(modal: TranscriptionModal): AudioRecorderSettings {
	return (modal as unknown as { runSettings: AudioRecorderSettings })
		.runSettings;
}

function toggleExists(modal: TranscriptionModal, name: string): boolean {
	return Array.from(
		modal.contentEl.querySelectorAll('.setting-item-name'),
	).some((el) => el.textContent === name);
}

describe('TranscriptionModal advanced settings master toggle', () => {
	it('hides the dictionary and two-pass controls until the master is on', async () => {
		// Advanced settings off: a plain run, so neither the dictionary picker
		// nor the two-pass sub-toggle is offered.
		const settings: AudioRecorderSettings = {
			...DEFAULT_SETTINGS,
			transcriptionAdvancedSettingsEnabled: false,
			profiles: [storedProfile('dictionary', 'a', 'Standup', 'gRPC')],
		};
		const modal = openedOver(settings);

		expect(toggleExists(modal, 'Advanced settings')).toBe(true);
		expect(toggleExists(modal, 'Advanced two-pass transcription')).toBe(
			false,
		);

		// Turning the master on reveals both the dictionary picker and the
		// two-pass sub-toggle for this run. The toggle's onChange re-renders the
		// config after an awaited save, so let that microtask settle.
		toggleByName(modal, 'Advanced settings').click();
		await tick();

		expect(runSettingsOf(modal).transcriptionAdvancedSettingsEnabled).toBe(
			true,
		);
		expect(toggleExists(modal, 'Advanced two-pass transcription')).toBe(
			true,
		);
		const selects = Array.from(modal.contentEl.querySelectorAll('select'));
		expect(
			selects.some((el) =>
				Array.from(el.options).some((o) => o.textContent === 'Standup'),
			),
		).toBe(true);
	});
});

describe('TranscriptionModal advanced two-pass toggle', () => {
	it('overrides the advanced mode for this run without mutating saved settings', () => {
		// The saved default is off; enabling it in the dialog must affect only
		// the run snapshot the transcription reads, never the persisted settings.
		const settings: AudioRecorderSettings = {
			...DEFAULT_SETTINGS,
			transcriptionAdvancedSettingsEnabled: true,
			transcriptionAdvancedEnabled: false,
		};
		const modal = openedOver(settings);

		toggleByName(modal, 'Advanced two-pass transcription').click();

		expect(runSettingsOf(modal).transcriptionAdvancedEnabled).toBe(true);
		expect(settings.transcriptionAdvancedEnabled).toBe(false);
	});

	it('defaults the toggle from the saved setting', () => {
		// With the mode on in settings, the dialog toggle starts on; a single
		// click therefore turns it off for this run, proving it mirrored the
		// saved value rather than a hardcoded default.
		const settings: AudioRecorderSettings = {
			...DEFAULT_SETTINGS,
			transcriptionAdvancedSettingsEnabled: true,
			transcriptionAdvancedEnabled: true,
		};
		const modal = openedOver(settings);

		toggleByName(modal, 'Advanced two-pass transcription').click();

		expect(runSettingsOf(modal).transcriptionAdvancedEnabled).toBe(false);
		expect(settings.transcriptionAdvancedEnabled).toBe(true);
	});
});

describe('TranscriptionModal per-run options', () => {
	/** A dialog open on its options, with everything revealed. */
	function openWithEverything(
		overrides: Partial<AudioRecorderSettings> = {},
	): {
		modal: TranscriptionModal;
		runSettings: AudioRecorderSettings;
		settings: AudioRecorderSettings;
	} {
		const settings: AudioRecorderSettings = {
			...DEFAULT_SETTINGS,
			// Deepgram so diarization (and the speaker options under it) is
			// available, and every optional block switched on so each control
			// is actually rendered.
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			transcriptionDiarize: true,
			transcriptDestination: 'both',
			llmPostProcessEnabled: true,
			transcriptionAutoChaptersEnabled: true,
			transcriptionAdvancedSettingsEnabled: true,
			...overrides,
		};
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => settings,
			// A note to write into, so an in-note destination is not
			// downgraded to a file before anything is rendered.
			{ transcriber, notePath: 'Notes/meeting.md' },
		);
		modal.onOpen();
		return {
			modal,
			runSettings: (
				modal as unknown as { runSettings: AudioRecorderSettings }
			).runSettings,
			settings,
		};
	}

	it.each([
		{
			name: 'Language',
			key: 'transcriptionLanguage',
			type: 'text',
			input: '  ru  ',
			expected: 'ru',
		},
		{
			name: 'Language',
			key: 'transcriptionLanguage',
			type: 'text',
			input: '   ',
			expected: 'auto',
		},
		{
			name: 'Destination',
			key: 'transcriptDestination',
			type: 'dropdown',
			input: 'note',
			expected: 'note',
		},
		{
			name: 'File format',
			key: 'transcriptFileFormat',
			type: 'dropdown',
			input: 'json',
			expected: 'json',
		},
		{
			name: 'Post-processing task',
			key: 'llmPostProcessTask',
			type: 'dropdown',
			input: 'summary',
			expected: 'summary',
		},
	])(
		'$name writes $expected into the run snapshot',
		({ name, key, type, input, expected }) => {
			const { modal, runSettings } = openWithEverything();
			const row = settingRow(modal.contentEl, name);

			if (type === 'text') {
				const field = rowInput(row);
				field.value = input;
				field.dispatchEvent(new Event('input'));
			} else {
				const field = rowSelect(row);
				field.value = input;
				field.dispatchEvent(new Event('change'));
			}

			expect(
				(runSettings as unknown as Record<string, unknown>)[key],
			).toBe(expected);
		},
	);

	it('leaves the saved settings alone when an option is changed', () => {
		// The dialog edits a copy: a per-run choice is for this run only.
		const { modal, settings } = openWithEverything();
		const language = rowInput(settingRow(modal.contentEl, 'Language'));

		language.value = 'ru';
		language.dispatchEvent(new Event('input'));

		expect(settings.transcriptionLanguage).toBe(
			DEFAULT_SETTINGS.transcriptionLanguage,
		);
	});

	it('writes to a file when there is no note to write into', () => {
		// The command can be run with the audio file itself in the active
		// pane. Saying "could not insert" after the run would be worse than
		// choosing the destination that works up front.
		const settings: AudioRecorderSettings = {
			...DEFAULT_SETTINGS,
			transcriptDestination: 'note',
		};
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => settings,
			{ transcriber },
		);

		modal.onOpen();

		expect(
			(modal as unknown as { runSettings: AudioRecorderSettings })
				.runSettings.transcriptDestination,
		).toBe('file');
	});

	it.each([
		{ name: 'Speaker diarization', key: 'transcriptionDiarize' },
		{ name: 'Include timestamps', key: 'transcriptIncludeTimestamps' },
		{ name: 'Include speakers', key: 'transcriptIncludeSpeakers' },
		{ name: 'LLM post-processing', key: 'llmPostProcessEnabled' },
		{
			name: 'Generate chapters after transcription',
			key: 'transcriptionAutoChaptersOnTranscribe',
		},
	])('$name flips $key on the run snapshot', ({ name, key }) => {
		const { modal, runSettings } = openWithEverything();
		const before = (runSettings as unknown as Record<string, unknown>)[key];

		rowToggle(settingRow(modal.contentEl, name)).click();

		expect((runSettings as unknown as Record<string, unknown>)[key]).toBe(
			!before,
		);
	});

	// Out of the table above, which opens on Deepgram: that engine returns
	// per-word timing whatever the switch says, so its switch is locked and
	// there is nothing to flip. Whisper API is where the choice is the user's.
	it('Word-level timestamps flips transcriptionWordTimestamps on the run snapshot', () => {
		const { modal, runSettings } = openWithEverything({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
			transcriptionWordTimestamps: false,
		});

		rowToggle(settingRow(modal.contentEl, 'Word-level timestamps')).click();

		expect(runSettings.transcriptionWordTimestamps).toBe(true);
	});

	/** The collapsed block holding every option past the first rows. */
	function advancedBlock(modal: TranscriptionModal): HTMLDetailsElement {
		const block = maybeEl<HTMLDetailsElement>(
			modal.contentEl,
			'details.aar-transcribe-advanced',
		);
		if (!block) {
			throw new Error('More options block not rendered');
		}
		return block;
	}

	// The dialog must fit without scrolling to Transcribe, so only the rows
	// most runs touch sit outside the collapsed block.
	it('shows the preset, language, participant profile and destination up front', () => {
		const { modal } = openWithEverything();
		const advanced = advancedBlock(modal);
		const advancedNames = settingNames(advanced);

		const upFront = settingNames(modal.contentEl).filter(
			(name) => !advancedNames.includes(name),
		);

		expect(upFront).toEqual([
			'Preset',
			'Language',
			'Participant profile',
			'Destination',
		]);
		expect(advancedNames).toEqual(
			expect.arrayContaining([
				'Transcription engine',
				'Speaker diarization',
				'Word-level timestamps',
				'Dictionary profile',
				'File format',
				'Include speakers',
				'LLM post-processing',
				'Generate chapters after transcription',
			]),
		);
		expect(advanced.open).toBe(false);
	});

	// The rows inside re-render only after their save resolves, so each case
	// waits for that and checks the block was rebuilt; asserting on the old
	// element would pass whatever the dialog remembered. Opening and closing
	// go through the browser's own asynchronous toggle event.
	it('keeps the More options block open across a re-render', async () => {
		const { modal } = openWithEverything();
		const advanced = advancedBlock(modal);
		advanced.open = true;
		await tick();

		// Diarization re-renders the config, rebuilding the block.
		rowToggle(settingRow(modal.contentEl, 'Speaker diarization')).click();
		await tick();

		expect(advancedBlock(modal)).not.toBe(advanced);
		expect(advancedBlock(modal).open).toBe(true);
	});

	// Closing is a choice too: a block that reopened on every change would
	// push Transcribe back below the fold after each click inside it.
	it('keeps the More options block closed across a re-render', async () => {
		const { modal } = openWithEverything();
		const advanced = advancedBlock(modal);
		advanced.open = true;
		await tick();
		advanced.open = false;
		await tick();

		// Changing the destination re-renders the config, rebuilding the block.
		const destination = rowSelect(
			settingRow(modal.contentEl, 'Destination'),
		);
		destination.value = 'file';
		destination.dispatchEvent(new Event('change'));
		await tick();

		expect(advancedBlock(modal)).not.toBe(advanced);
		expect(advancedBlock(modal).open).toBe(false);
	});

	// The block holds the Advanced settings switch, which reveals the
	// two-pass mode; a label those rows start with reads as one more level
	// of the same thing rather than as the rest of the dialog.
	it('names the collapsed block apart from the rows it holds', () => {
		const { modal } = openWithEverything();
		const advanced = advancedBlock(modal);
		const label = maybeEl(advanced, 'summary')?.textContent ?? '';

		expect(label).not.toBe('');
		for (const name of settingNames(advanced)) {
			expect(name.startsWith(label)).toBe(false);
		}
	});

	it('opens the More options block when the stored engine cannot run here', () => {
		// The reason Transcribe is disabled is on the Engine row, which must
		// not be hidden behind a closed disclosure.
		setPlatform({ isMobile: true });
		try {
			const { modal } = openWithEverything({
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			});

			expect(advancedBlock(modal).open).toBe(true);
		} finally {
			useDesktopPlatform();
		}
	});

	it('says beside the engine that its model is being shut down', () => {
		const descOf = (whisperApiBaseUrl: string): string =>
			rowDescription(
				settingRow(
					openWithEverything({
						transcriptionProvider:
							TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
						whisperApiBaseUrl,
					}).modal.contentEl,
					'Transcription engine',
				),
			);

		expect(descOf('https://api.openai.com/v1')).toContain('whisper-1');
		expect(descOf('https://api.groq.com/openai/v1')).toBe('');
	});

	it('picks another engine for this run alone', () => {
		const { modal, runSettings, settings } = openWithEverything();
		const engine = rowSelect(
			settingRow(modal.contentEl, 'Transcription engine'),
		);

		engine.value = TRANSCRIPTION_PROVIDER_IDS.WHISPER_API;
		engine.dispatchEvent(new Event('change'));

		expect(runSettings.transcriptionProvider).toBe(
			TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
		);
		expect(settings.transcriptionProvider).toBe(
			TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
		);
	});

	it('offers no file-format choice when only the note is written', () => {
		// The format names a sidecar file that this destination never writes.
		const { modal } = openWithEverything({ transcriptDestination: 'note' });

		expect(hasSettingRow(modal.contentEl, 'File format')).toBe(false);
	});

	it.each([{ name: 'Include timestamps' }, { name: 'Include speakers' }])(
		'offers no $name when the transcript never reaches the note',
		({ name }) => {
			// For a file-only run those toggles would format nothing.
			const { modal } = openWithEverything({
				transcriptDestination: 'file',
			});

			expect(hasSettingRow(modal.contentEl, name)).toBe(false);
		},
	);

	it('offers no LLM task while post-processing is off', () => {
		const { modal } = openWithEverything({ llmPostProcessEnabled: false });

		expect(hasSettingRow(modal.contentEl, 'Post-processing task')).toBe(
			false,
		);
	});

	it('offers no chapter toggle while the feature is off in settings', () => {
		const { modal } = openWithEverything({
			transcriptionAutoChaptersEnabled: false,
		});

		expect(
			hasSettingRow(
				modal.contentEl,
				'Generate chapters after transcription',
			),
		).toBe(false);
	});

	it('leaves the speaker toggle inert for an engine that cannot diarize', () => {
		// Whisper produces no speaker labels, so the toggle would promise
		// something the run cannot deliver.
		const { modal } = openWithEverything({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
		});

		const row = settingRow(modal.contentEl, 'Speaker diarization');

		// Disabled and off: a toggle left switched on but unclickable reads
		// as "diarization is happening", which is the promise Whisper cannot
		// keep.
		expect(rowToggle(row)).toBeDisabledControl();
		expect(rowToggleOn(row)).toBe(false);
	});

	it('leaves the speaker toggle on for an engine that can diarize', () => {
		const { modal } = openWithEverything({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			transcriptionDiarize: true,
		});

		const row = settingRow(modal.contentEl, 'Speaker diarization');

		expect(rowToggleOn(row)).toBe(true);
	});

	it('leaves the word-timestamp toggle live on the engine that reads it', () => {
		const { modal } = openWithEverything({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
			transcriptionWordTimestamps: true,
		});

		const row = settingRow(modal.contentEl, 'Word-level timestamps');

		expect(rowToggle(row)).not.toBeDisabledControl();
		expect(rowToggleOn(row)).toBe(true);
	});

	// Off and unclickable: the transcript will carry no words, so a switch
	// left on would promise a JSON field that never arrives.
	it('leaves the word-timestamp toggle inert for an engine that returns none', () => {
		const { modal } = openWithEverything({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.GEMINI,
			transcriptionWordTimestamps: true,
		});

		const row = settingRow(modal.contentEl, 'Word-level timestamps');

		expect(rowToggle(row)).toBeDisabledControl();
		expect(rowToggleOn(row)).toBe(false);
	});

	// On and unclickable: Deepgram returns the words whatever the stored
	// value says, so showing it off would be the same lie the other way.
	it('shows the word-timestamp toggle on for an engine that always returns words', () => {
		const { modal } = openWithEverything({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			transcriptionWordTimestamps: false,
		});

		const row = settingRow(modal.contentEl, 'Word-level timestamps');

		expect(rowToggle(row)).toBeDisabledControl();
		expect(rowToggleOn(row)).toBe(true);
	});
});

describe('TranscriptionModal running the job', () => {
	/** A dialog ready to run, reading a session counter for its total. */
	function openRunnable(
		overrides: Partial<AudioRecorderSettings> = {},
		options: Partial<TranscriptionModalOptions> = {},
		app = new App(),
	): {
		modal: TranscriptionModal;
		internals: TranscriptionModalInternals;
		settings: AudioRecorderSettings;
	} {
		const settings: AudioRecorderSettings = {
			...DEFAULT_SETTINGS,
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			transcriptionShowCostEstimates: true,
			...overrides,
		};
		// The dialog reads the tracker to draw the session total line; what a
		// run adds to it is the run's own rule.
		const costTracker = {
			hasEntries: (): boolean => false,
			unpricedRuns: (): number => 0,
			estimatedRuns: (): number => 0,
			totalUsd: (): number => 0,
		};
		const modal = new TranscriptionModal(
			app,
			createAudioFile(),
			() => settings,
			{
				transcriber,
				notePath: 'Notes/meeting.md',
				costTracker: costTracker as never,
				...options,
			},
		);
		modal.onOpen();
		return {
			modal,
			internals: internalsOf<TranscriptionModalInternals>(modal),
			settings,
		};
	}

	it('closes itself when the run finishes', async () => {
		const { modal, internals } = openRunnable();
		const close = jest.spyOn(modal, 'close');

		await internals.startRun(true);

		expect(transcriber.transcribe).toHaveBeenCalledTimes(1);
		expect(close).toHaveBeenCalledTimes(1);
	});

	// Which runs reach the session total, and the chapters after one, are the
	// run's own rules; the dialog owes them the run as the user set it up.
	it('asks for the run the user set up, into the note it was opened on', async () => {
		const { internals, settings } = openRunnable();

		await internals.startRun(true);

		const request = at(transcriber.transcribe.mock.calls, 0)[0];
		expect(request.settings).toEqual(settings);
		// A snapshot, so a control changed mid-run cannot change the run.
		expect(request.settings).not.toBe(settings);
		expect(request.notePath).toBe('Notes/meeting.md');
		// The dialog showed the template, so the run does not choose again.
		expect(request.templatePicked).toBe(true);
		// The length the dialog probed, null until the probe answers; it
		// only ever sizes a fallback estimate.
		expect(request.durationSeconds()).toBeNull();
	});

	it('says what the run cost and what the session has spent', async () => {
		transcriber.transcribe.mockResolvedValue({
			status: 'done',
			destination: 'file',
			notePath: 'Notes/meeting.md',
			missingParts: 0,
			usd: 0.05,
			sessionTotalUsd: 0.12,
			chapters: null,
		});
		const { internals } = openRunnable();

		await internals.startRun(true);

		expect(noticeMessages()).toContain(
			'Transcription cost ~$0.05 (session total ~$0.12).',
		);
	});

	// A cancelled run returns no path, and the dialog stays open for the
	// next one, which must still find the note a command of the first moved.
	it('runs again after a cancel into the note a command of the first run renamed', async () => {
		const app = new App();
		asMockApp(app).vault.seed([{ path: 'Notes/meeting.md', content: '' }]);
		const renamed = 'Notes/2026-12-01 standup.md';
		transcriber.transcribe.mockImplementationOnce(async () => {
			const note = app.vault.getFileByPath('Notes/meeting.md');
			if (note) {
				await app.vault.rename(note, renamed);
			}
			return { status: 'cancelled' };
		});
		const { internals } = openRunnable({}, {}, app);

		await internals.startRun(true);
		await internals.startRun(true);

		expect(at(transcriber.transcribe.mock.calls, 1)[0].notePath).toBe(
			renamed,
		);
	});

	it('says the run was cancelled rather than that it failed', async () => {
		transcriber.transcribe.mockResolvedValue({ status: 'cancelled' });
		const { internals } = openRunnable();

		await internals.startRun(true);

		expect(noticeMessages()).toContain('Transcription cancelled.');
		expect(internals.job.running).toBe(false);
	});

	it('names what went wrong when the run fails', async () => {
		transcriber.transcribe.mockResolvedValue({
			status: 'failed',
			message: 'the endpoint refused the key',
		});
		const { internals } = openRunnable();

		await internals.startRun(true);

		expect(noticeMessages()).toContain(
			'Transcription failed: the endpoint refused the key',
		);
	});

	it('runs once however often the button is pressed', async () => {
		// A long run leaves the dialog open; a second press must not start a
		// second billed job.
		const { internals } = openRunnable();

		await Promise.all([internals.startRun(true), internals.startRun(true)]);

		expect(transcriber.transcribe).toHaveBeenCalledTimes(1);
	});

	it('comes back into view when a minimized run fails', async () => {
		// A notice alone would leave the failure unexplained behind a status
		// bar the user has stopped watching.
		transcriber.transcribe.mockResolvedValue({
			status: 'failed',
			message: 'no network',
		});
		const { internals } = openRunnable();
		internals.minimize();

		await internals.startRun(true);

		expect(internals.minimized).toBe(false);
	});

	describe('that ends while the dialog is minimized', () => {
		/** A run minimized after it began, and what ends it. */
		function minimizedRun(): {
			modal: TranscriptionModal;
			internals: TranscriptionModalInternals;
			end: (outcome: RunOutcome) => Promise<void>;
		} {
			const run = deferred<RunOutcome>();
			transcriber.transcribe.mockReturnValue(run.promise);
			const { modal, internals } = openRunnable();
			const started = internals.startRun(true);
			internals.minimize();
			return {
				modal,
				internals,
				end: (outcome) => {
					run.resolve(outcome);
					return started;
				},
			};
		}

		it('is opened again to show the failure', async () => {
			const { modal, internals, end } = minimizedRun();
			const reopened = jest.spyOn(modal, 'open');

			await end({ status: 'failed', message: 'no network' });

			expect(reopened).toHaveBeenCalledTimes(1);
			expect(internals.minimized).toBe(false);
			expect(modal.contentEl.textContent).toContain('Failed: no network');
		});

		it('stays out of sight after a run that finished', async () => {
			const { modal, internals, end } = minimizedRun();
			const reopened = jest.spyOn(modal, 'open');

			await end({
				status: 'done',
				destination: 'file',
				notePath: 'Notes/meeting.md',
				missingParts: 0,
				usd: null,
				sessionTotalUsd: 0,
				chapters: null,
			});

			expect(reopened).not.toHaveBeenCalled();
			expect(internals.minimized).toBe(false);
			expect(modal.contentEl.childElementCount).toBe(0);
		});
	});

	// A save that finishes while the next meeting records starts its
	// transcription here, and a dialog over the live session took its focus
	// and cancelled the run on the Escape meant to get it out of the way.
	it('runs out of sight when asked to start minimized', () => {
		transcriber.transcribe.mockReturnValue(new Promise(() => {}));
		const show = jest.fn();

		const { internals } = openRunnable(
			{},
			{
				autoStart: true,
				startMinimized: true,
				backgroundProgress: { show, clear: jest.fn() },
			},
		);

		expect(internals.job.running).toBe(true);
		expect(internals.minimized).toBe(true);
		expect(show).toHaveBeenCalledWith(
			{ percent: 0, description: 'Transcribing...' },
			expect.any(Function),
		);
		expect(
			at(transcriber.transcribe.mock.calls, 0)[0].token?.isCancelled(),
		).toBe(false);
	});

	// The automatic run of transcribe-on-save starts before anyone saw the
	// template, so the run routes it again and names it once it is over.
	it.each([
		['minimized', true],
		['in view', false],
	])(
		'leaves the template of an automatic run %s unpicked',
		(_label, startMinimized) => {
			transcriber.transcribe.mockReturnValue(new Promise(() => {}));

			openRunnable(
				{},
				{
					autoStart: true,
					startMinimized,
					backgroundProgress: { show: jest.fn(), clear: jest.fn() },
				},
			);

			expect(
				at(transcriber.transcribe.mock.calls, 0)[0].templatePicked,
			).toBe(false);
		},
	);

	it('counts the elapsed time up while the run is in flight', () => {
		// Driven by fake timers: on the real clock the counter only ticks in a
		// test that happens to run longer than a second.
		jest.useFakeTimers();
		transcriber.transcribe.mockReturnValue(new Promise(() => {}));
		const { modal } = openRunnable();
		const elapsed = (): string | null | undefined =>
			maybeEl(modal.contentEl, MODAL.transcribeElapsed)?.textContent;
		void internalsOf<TranscriptionModalInternals>(modal).startRun(true);
		expect(elapsed()).toBe('Elapsed 0:00');

		jest.advanceTimersByTime(2000);

		expect(elapsed()).toBe('Elapsed 0:02');
	});
});

describe('TranscriptionModal buttons', () => {
	/** A dialog whose action buttons are all rendered. */
	function open(): {
		modal: TranscriptionModal;
		internals: TranscriptionModalInternals;
	} {
		const settings: AudioRecorderSettings = {
			...DEFAULT_SETTINGS,
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
		};
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => settings,
			{ transcriber, notePath: 'Notes/meeting.md' },
		);
		modal.onOpen();
		return {
			modal,
			internals: internalsOf<TranscriptionModalInternals>(modal),
		};
	}

	/** The action button with the given label. */
	function button(modal: TranscriptionModal, text: string): HTMLElement {
		const match = allEls(modal.contentEl, 'button').find(
			(candidate) => candidate.textContent?.trim() === text,
		);
		if (!match) {
			throw new Error(
				`No "${text}" button. Rendered: ` +
					allEls(modal.contentEl, 'button')
						.map((one) => `"${one.textContent ?? ''}"`)
						.join(', '),
			);
		}
		return match;
	}

	beforeEach(() => {
		transcriber.transcribe.mockImplementation(
			() => new Promise(() => undefined),
		);
	});

	it('starts the run from the Transcribe button', () => {
		const { modal } = open();

		button(modal, 'Transcribe').click();

		expect(transcriber.transcribe).toHaveBeenCalledTimes(1);
	});

	it('offers no Minimize until there is a run to minimize', () => {
		const { modal } = open();

		expect(button(modal, 'Minimize')).toBeDisabledControl();
	});

	it('minimizes a running job into the status bar', () => {
		const { modal, internals } = open();
		button(modal, 'Transcribe').click();

		button(modal, 'Minimize').click();

		expect(internals.minimized).toBe(true);
	});

	it('closes the dialog when nothing is running', () => {
		const { modal } = open();
		const close = jest.spyOn(modal, 'close');

		button(modal, 'Close').click();

		expect(close).toHaveBeenCalled();
	});

	it('cancels the run instead of closing while one is in flight', () => {
		// Closing on a running job would leave it billing in the background
		// with nothing left to report to.
		const { modal } = open();
		button(modal, 'Transcribe').click();

		button(modal, 'Cancel').click();

		expect(
			at(transcriber.transcribe.mock.calls, 0)[0].token?.isCancelled(),
		).toBe(true);
	});
});

describe('TranscriptionModal progress', () => {
	/** An opened dialog and the internals that report progress into it. */
	function openWithProgress(fraction: number): TranscriptionModal {
		const modal = createModal({ show: jest.fn(), clear: jest.fn() });
		modal.onOpen();
		startEndlessRun(modal).onProgress?.(fraction, 'Uploading audio...');
		return modal;
	}

	it('announces the run as a progress bar at the percentage reached', () => {
		const modal = openWithProgress(0.42);

		const bar = control(modal.contentEl, 'Transcription progress');

		expect(bar.getAttribute('role')).toBe('progressbar');
		expect(bar.getAttribute('aria-valuenow')).toBe('42');
	});

	it("fills Obsidian's progress bar to the same percentage", () => {
		const modal = openWithProgress(0.42);

		const bar = control(modal.contentEl, 'Transcription progress');

		expect(el(bar, OBSIDIAN.progressFill).style.width).toBe('42%');
	});

	it('shows a full bar for an engine that reports past the end', () => {
		const modal = openWithProgress(1.2);

		const bar = control(modal.contentEl, 'Transcription progress');

		expect(bar.getAttribute('aria-valuenow')).toBe('100');
	});

	it('starts the bar at zero before the run reports anything', () => {
		const modal = createModal({ show: jest.fn(), clear: jest.fn() });

		modal.onOpen();

		expect(
			control(modal.contentEl, 'Transcription progress').getAttribute(
				'aria-valuenow',
			),
		).toBe('0');
	});
});

describe('TranscriptionModal profile of the post-processing task', () => {
	function settingsWithTemplates(): AudioRecorderSettings {
		return {
			...DEFAULT_SETTINGS,
			llmPostProcessEnabled: true,
			llmPostProcessTask: 'template',
			profiles: [
				storedProfile('llmTemplate', 't1', 'Sync', '{{transcript}}'),
				storedProfile('llmTemplate', 't2', 'Lecture', '{{transcript}}'),
				storedProfile('llmSummary', 's1', 'Short', 'Three points.'),
			],
			selectedProfileIds: {
				...DEFAULT_SETTINGS.selectedProfileIds,
				llmTemplate: 't1',
			},
		};
	}

	it('offers the templates when the task structures with one, and runs the picked one', () => {
		const settings = settingsWithTemplates();
		const onProfileSelected = jest.fn().mockResolvedValue(undefined);
		const modal = new TranscriptionModal(
			new App(),
			createAudioFile(),
			() => settings,
			{ transcriber, onProfileSelected },
		);
		modal.onOpen();
		const row = settingRow(modal.contentEl, 'Note template profile');

		expect(rowOptions(row)).toEqual(['None', 'Sync', 'Lecture']);
		expect(rowSelect(row).value).toBe('t1');
		rowSelect(row).value = 't2';
		rowSelect(row).dispatchEvent(new Event('change'));

		expect(onProfileSelected).toHaveBeenCalledWith('llmTemplate', 't2');
		expect(runSettingsOf(modal).selectedProfileIds.llmTemplate).toBe('t2');
		expect(settings.selectedProfileIds.llmTemplate).toBe('t1');
	});

	it('opens on the template the note names, says why, and lets it be changed', async () => {
		const app = new App();
		const mock = asMockApp(app);
		const [note] = mock.vault.seed([
			{ path: 'Meetings/a.md', content: '' },
		]);
		mock.metadataCache.getFileCache.mockImplementation((file) =>
			file === note
				? { frontmatter: { 'note-template': 'lecture' } }
				: null,
		);
		const modal = new TranscriptionModal(
			app,
			createAudioFile(),
			settingsWithTemplates,
			{ transcriber, notePath: 'Meetings/a.md' },
		);
		modal.onOpen();
		const row = () => settingRow(modal.contentEl, 'Note template profile');

		expect(rowSelect(row()).value).toBe('t2');
		expect(rowDescription(row())).toContain(
			"Applies, named by the note's note-template property.",
		);
		rowSelect(row()).value = 't1';
		rowSelect(row()).dispatchEvent(new Event('change'));
		await tick();

		expect(rowDescription(row())).not.toContain('Applies');
	});

	// The dialog may open on a task that writes no template note, and be
	// switched to one: the note's rules decide then, as they would have had
	// it opened on that task.
	describe('switched to a template after it opened', () => {
		/** Lecture declares the folder of the note; the settings select Sync. */
		function openedOnSummary(
			settings: Partial<AudioRecorderSettings>,
		): TranscriptionModal {
			const templates = settingsWithTemplates();
			const app = new App();
			asMockApp(app).vault.seed([{ path: 'Meetings/a.md', content: '' }]);
			const modal = new TranscriptionModal(
				app,
				createAudioFile(),
				() => ({
					...templates,
					profiles: templates.profiles.map((profile) =>
						profile.id === 't2'
							? { ...profile, routeFolder: 'Meetings' }
							: profile,
					),
					...settings,
				}),
				{ transcriber, notePath: 'Meetings/a.md' },
			);
			modal.onOpen();
			return modal;
		}

		it.each([
			[
				'the task',
				{ llmPostProcessTask: 'summary' as const },
				(modal: TranscriptionModal) => {
					const task = rowSelect(
						settingRow(modal.contentEl, 'Post-processing task'),
					);
					task.value = 'template';
					task.dispatchEvent(new Event('change'));
				},
			],
			[
				'post-processing',
				{ llmPostProcessEnabled: false },
				(modal: TranscriptionModal) => {
					toggleByName(modal, 'LLM post-processing').click();
				},
			],
		])(
			'applies the template the note calls for when %s turns to it',
			async (_label, settings, turn) => {
				const modal = openedOnSummary(settings);

				turn(modal);
				await tick();
				const row = settingRow(
					modal.contentEl,
					'Note template profile',
				);

				expect(rowSelect(row).value).toBe('t2');
				expect(rowDescription(row)).toContain(
					'Applies, picked by the folder Meetings.',
				);
			},
		);

		it('keeps a template picked in the dialog when the task turns again', async () => {
			const modal = openedOnSummary({ llmPostProcessTask: 'summary' });
			const task = () =>
				rowSelect(settingRow(modal.contentEl, 'Post-processing task'));
			const pick = (value: string) => {
				task().value = value;
				task().dispatchEvent(new Event('change'));
			};
			pick('template');
			await tick();
			const template = () =>
				rowSelect(settingRow(modal.contentEl, 'Note template profile'));
			template().value = 't1';
			template().dispatchEvent(new Event('change'));
			await tick();

			pick('summary');
			await tick();
			pick('template');
			await tick();

			expect(template().value).toBe('t1');
		});
	});

	it('follows the task: a summary offers the summary prompts', async () => {
		const modal = openedOver(settingsWithTemplates());

		pickInRow(modal.contentEl, 'Post-processing task', 'summary');
		await tick();

		expect(hasSettingRow(modal.contentEl, 'Note template profile')).toBe(
			false,
		);
		expect(
			rowOptions(settingRow(modal.contentEl, 'Summary prompt profile')),
		).toEqual(['None', 'Short']);
	});

	it('sends the note of this run apart when asked, without changing the setting', () => {
		const settings = settingsWithTemplates();
		const modal = openedOver(settings);
		const output = rowSelect(
			settingRow(modal.contentEl, 'Template output'),
		);

		expect(output.value).toBe('note');
		output.value = 'separate';
		output.dispatchEvent(new Event('change'));

		expect(runSettingsOf(modal).llmTemplateOutput).toBe('separate');
		expect(settings.llmTemplateOutput).toBe('note');
	});

	it('keeps writing a note when there is none open, since the template writes its own', () => {
		const modal = openedOver({
			...settingsWithTemplates(),
			transcriptDestination: 'note',
		});

		expect(runSettingsOf(modal).transcriptDestination).toBe('note');
	});

	it('is not shown while post-processing is off', () => {
		const modal = openedOver({
			...settingsWithTemplates(),
			llmPostProcessEnabled: false,
		});

		expect(hasSettingRow(modal.contentEl, 'Note template profile')).toBe(
			false,
		);
	});
});
