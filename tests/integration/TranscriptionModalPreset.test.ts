/**
 * Tests the Preset row of the Transcribe dialog on the real dialog: a preset
 * picked sets the engine, the language and the switches the rows below show
 * and the run starts with, a second pick starts over from the settings, the
 * pick is remembered, a preset that cannot be read says why, the options
 * changed since the pick are named and kept in the preset on request, and the
 * options as they stand are saved under a name.
 * @module tests/integration/TranscriptionModalPreset.test
 */

import { App } from 'obsidian';
import { TranscriptionModal } from 'src/ui/TranscriptionModal';
import type { TranscriptionModalOptions } from 'src/ui/TranscriptionModal';
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { ProfileKindId, type Profile } from 'src/settings/profiles';
import type { RecordingTranscriptionRequest } from 'src/transcription/api';
import { createFile } from '../helpers/createApp';
import { at, defined } from '../helpers/assertions';
import { tick } from '../helpers/async';
import { modalInstances } from '../mocks/obsidian';
import { el } from '../helpers/dom';
import { internalsOf } from '../helpers/doubles';
import { SETTING } from '../helpers/selectors';
import {
	rowDescription,
	rowInput,
	rowButton,
	rowOptions,
	rowSelect,
	rowToggle,
	settingNames,
	settingRow,
} from '../helpers/settingRows';
import { runOptionName } from 'src/settings/presetForm';
import { RUN_PARAMS } from 'src/transcription/runOptionTables';

/** A lesson: Gemini, two languages, speaker labels. */
const LESSON: Profile = {
	id: 'preset-lesson',
	kind: ProfileKindId.RunPreset,
	name: 'Polish lesson',
	body: 'engine: gemini\nlanguage: pl, uk\ndiarize: on',
};

/** A preset that sets the language and nothing else. */
const GERMAN: Profile = {
	id: 'preset-german',
	kind: ProfileKindId.RunPreset,
	name: 'German',
	body: 'language: de',
};

/** A preset naming a cleanup profile that was deleted since. */
const STALE: Profile = {
	id: 'preset-stale',
	kind: ProfileKindId.RunPreset,
	name: 'Lectures',
	body: 'engine: gemini\ncleanup: Lectures',
};

/** What the dialog under test is, and what it told the plugin. */
interface Sut {
	modal: TranscriptionModal;
	settings: AudioRecorderSettings;
	remembered: jest.Mock;
	saved: jest.Mock;
	updated: jest.Mock;
	edit: jest.Mock;
	transcribe: jest.Mock;
}

/**
 * Opens the dialog over everyday settings holding the three presets.
 * @param overrides - Settings a case varies
 * @returns The dialog and its doubles
 */
function open(overrides: Partial<AudioRecorderSettings> = {}): Sut {
	const settings = mergeSettings({
		transcriptionEnabled: true,
		transcriptionProvider: 'deepgram',
		deepgramApiKey: 'dg-test',
		geminiApiKey: 'gm-test',
		transcriptionLanguage: 'auto',
		transcriptionDiarize: false,
		transcriptionShowCostEstimates: false,
		...overrides,
	});
	settings.profiles = [...settings.profiles, LESSON, GERMAN, STALE];
	const remembered = jest.fn(() => Promise.resolve());
	const saved = jest.fn((name: string, body: string) => {
		const preset: Profile = {
			id: 'preset-saved',
			kind: ProfileKindId.RunPreset,
			name,
			body,
		};
		settings.profiles = [...settings.profiles, preset];
		return Promise.resolve(preset.id);
	});
	const updated = jest.fn((id: string, body: string) => {
		settings.profiles = settings.profiles.map((profile) =>
			profile.id === id ? { ...profile, body } : profile,
		);
		return Promise.resolve();
	});
	const edit = jest.fn();
	const transcribe = jest.fn(() =>
		Promise.resolve({ status: 'cancelled' as const }),
	);
	const options: TranscriptionModalOptions = {
		transcriber: { transcribe },
		onProfileSelected: remembered,
		onPresetSaved: saved,
		onPresetUpdated: updated,
		onEditPresets: edit,
	};
	const modal = new TranscriptionModal(
		new App(),
		createFile('Audio/lesson.mp4'),
		() => settings,
		options,
	);
	modal.onOpen();
	return { modal, settings, remembered, saved, updated, edit, transcribe };
}

/** What picking no preset is called. */
const NO_PRESET = 'Default (general settings)';

/**
 * A button of the Preset row, by the icon it shows.
 * @param sut - The dialog
 * @param icon - save to update the preset, copy-plus to save a new one,
 *   settings to edit the presets
 */
function presetButton(sut: Sut, icon: string): HTMLElement {
	return el(
		settingRow(sut.modal.contentEl, 'Preset'),
		`${SETTING.extraButton}[data-icon="${icon}"]`,
	);
}

/**
 * Picks a preset in the dialog's Preset row, by its name.
 * @param sut - The dialog
 * @param name - The option to pick, {@link NO_PRESET} for no preset
 */
function pick(sut: Sut, name: string): void {
	const select = rowSelect(settingRow(sut.modal.contentEl, 'Preset'));
	const option = Array.from(select.options).find(
		(one) => one.textContent === name,
	);
	select.value = option?.value ?? '';
	select.dispatchEvent(new Event('change'));
}

/**
 * What the rows below the preset show.
 * @param sut - The dialog
 * @returns The language typed and the engine picked
 */
function shown(sut: Sut): { language: string; engine: string } {
	const root = sut.modal.contentEl;
	return {
		language: rowInput(settingRow(root, 'Language')).value,
		engine: rowSelect(settingRow(root, 'Transcription engine')).value,
	};
}

/**
 * Starts the run and answers the settings it was started with.
 * @param sut - The dialog
 * @returns The run's settings
 */
async function runSettings(sut: Sut): Promise<AudioRecorderSettings> {
	await internalsOf<{ startRun: (picked: boolean) => Promise<void> }>(
		sut.modal,
	).startRun(true);
	const [request] = at(sut.transcribe.mock.calls as unknown[][], 0) as [
		RecordingTranscriptionRequest,
	];
	return request.settings;
}

describe('the Preset row of the Transcribe dialog', () => {
	it('offers the default and every preset, and opens on the default', () => {
		const sut = open();
		const row = settingRow(sut.modal.contentEl, 'Preset');

		expect(rowOptions(row)).toEqual([
			NO_PRESET,
			'Language lesson',
			'Polish lesson',
			'German',
			'Lectures',
		]);
		expect(rowSelect(row).value).toBe('');
		expect(shown(sut)).toEqual({ language: 'auto', engine: 'deepgram' });
	});

	it('sets the rows below to what the picked preset states', () => {
		const sut = open();

		pick(sut, 'Polish lesson');

		expect(shown(sut)).toEqual({ language: 'pl, uk', engine: 'gemini' });
	});

	it('starts the run with the preset over the settings', async () => {
		const sut = open();
		pick(sut, 'Polish lesson');

		expect(await runSettings(sut)).toMatchObject({
			transcriptionProvider: 'gemini',
			transcriptionLanguage: 'pl, uk',
			transcriptionDiarize: true,
			deepgramModel: sut.settings.deepgramModel,
		});
	});

	it('starts over from the settings when another preset is picked', () => {
		const sut = open();
		pick(sut, 'Polish lesson');

		pick(sut, 'German');

		expect(shown(sut)).toEqual({ language: 'de', engine: 'deepgram' });
	});

	it('goes back to the settings as they stand with the default', () => {
		const sut = open();
		pick(sut, 'Polish lesson');

		pick(sut, NO_PRESET);

		expect(shown(sut)).toEqual({ language: 'auto', engine: 'deepgram' });
	});

	it('leaves the plugin settings themselves untouched', () => {
		const sut = open();

		pick(sut, 'Polish lesson');

		expect(sut.settings.transcriptionProvider).toBe('deepgram');
		expect(sut.settings.transcriptionLanguage).toBe('auto');
	});

	it('keeps the focus on the list it was picked in, so the keys go on choosing', () => {
		const sut = open();
		activeDocument.body.appendChild(sut.modal.modalEl);
		rowSelect(settingRow(sut.modal.contentEl, 'Preset')).focus();

		pick(sut, 'Polish lesson');

		expect(activeDocument.activeElement).toBe(
			rowSelect(settingRow(sut.modal.contentEl, 'Preset')),
		);
		sut.modal.modalEl.remove();
	});

	it('has the pick remembered, as a picked profile is', () => {
		const sut = open();

		pick(sut, 'Polish lesson');

		expect(sut.remembered).toHaveBeenCalledWith(
			ProfileKindId.RunPreset,
			LESSON.id,
		);
	});

	it('opens on the preset that was picked last, already applied', () => {
		const sut = open({
			selectedProfileIds: {
				...mergeSettings({}).selectedProfileIds,
				runPreset: LESSON.id,
			},
		});

		expect(rowSelect(settingRow(sut.modal.contentEl, 'Preset')).value).toBe(
			LESSON.id,
		);
		expect(shown(sut)).toEqual({ language: 'pl, uk', engine: 'gemini' });
	});

	it('says why a preset cannot be applied and leaves the options alone', () => {
		const sut = open();

		pick(sut, 'Lectures');

		expect(
			rowDescription(settingRow(sut.modal.contentEl, 'Preset')),
		).toContain('No profile named "Lectures"');
		expect(shown(sut)).toEqual({ language: 'auto', engine: 'deepgram' });
	});

	it('carries a change made after the pick into this run alone', async () => {
		const sut = open();
		pick(sut, 'Polish lesson');
		const language = rowInput(settingRow(sut.modal.contentEl, 'Language'));
		language.value = 'pl, be';
		language.dispatchEvent(new Event('input'));

		expect((await runSettings(sut)).transcriptionLanguage).toBe('pl, be');
		expect(LESSON.body).toContain('language: pl, uk');
	});
});

// A change made in the dialog is for one run. What was changed is named on
// the row, and kept in the preset only when asked.
describe('the options changed in the dialog since a preset was picked', () => {
	/**
	 * Types a language into the dialog's Language row.
	 * @param sut - The dialog
	 * @param value - The language
	 */
	function typeLanguage(sut: Sut, value: string): void {
		const language = rowInput(settingRow(sut.modal.contentEl, 'Language'));
		language.value = value;
		language.dispatchEvent(new Event('input'));
	}

	/** What the Preset row says under its label. */
	const desc = (sut: Sut): string =>
		rowDescription(settingRow(sut.modal.contentEl, 'Preset')) ?? '';

	/** Whether the button that keeps the changes in the preset is off. */
	const updateOff = (sut: Sut): boolean =>
		presetButton(sut, 'save').classList.contains('is-disabled');

	it('names none right after the pick, and has nothing to keep', () => {
		const sut = open();

		pick(sut, 'Polish lesson');

		expect(desc(sut)).toContain('Sets every option below at once');
		expect(updateOff(sut)).toBe(true);
	});

	it('names an option as soon as it is changed, without a redraw', () => {
		const sut = open();
		pick(sut, 'Polish lesson');

		typeLanguage(sut, 'pl, be');

		expect(desc(sut)).toBe(
			'Changed for this run: Language. Update preset keeps them in the preset.',
		);
		expect(updateOff(sut)).toBe(false);
	});

	it('names it no longer once it is changed back', () => {
		const sut = open();
		pick(sut, 'Polish lesson');
		typeLanguage(sut, 'pl, be');

		typeLanguage(sut, 'pl, uk');

		expect(desc(sut)).toContain('Sets every option below at once');
		expect(updateOff(sut)).toBe(true);
	});

	it('keeps only the changed options in the preset, and counts from there', async () => {
		const sut = open();
		pick(sut, 'Polish lesson');
		typeLanguage(sut, 'pl, be');

		presetButton(sut, 'save').click();
		await tick();

		// The lines the preset had stay as they were, remark for remark; the
		// options it left to the settings are not written into it.
		expect(sut.updated).toHaveBeenCalledWith(
			LESSON.id,
			'engine: gemini\nlanguage: pl, be\ndiarize: on',
		);
		expect(desc(sut)).toContain('Sets every option below at once');
		expect(updateOff(sut)).toBe(true);
		expect(shown(sut)).toEqual({ language: 'pl, be', engine: 'gemini' });
	});

	it('picks the updated preset up again as it was updated', async () => {
		const sut = open();
		pick(sut, 'Polish lesson');
		typeLanguage(sut, 'pl, be');
		presetButton(sut, 'save').click();
		await tick();

		pick(sut, 'German');
		pick(sut, 'Polish lesson');

		expect(shown(sut)).toEqual({ language: 'pl, be', engine: 'gemini' });
	});

	it('has no preset to keep a change in on the default', () => {
		const sut = open();

		typeLanguage(sut, 'de');
		presetButton(sut, 'save').click();

		expect(desc(sut)).toBe(
			'Changed for this run: Language. Save as a new preset to keep them.',
		);
		expect(updateOff(sut)).toBe(true);
		expect(sut.updated).not.toHaveBeenCalled();
	});

	// The row names the options by the labels the rows carry, not by the
	// parameters a preset line or the command line states them with.
	it('names each changed option as its row is named', () => {
		const sut = open({ transcriptionAdvancedSettingsEnabled: false });
		pick(sut, 'Polish lesson');

		typeLanguage(sut, 'pl, be');
		rowToggle(settingRow(sut.modal.contentEl, 'Advanced settings')).click();
		rowToggle(
			settingRow(sut.modal.contentEl, 'LLM post-processing'),
		).click();

		expect(desc(sut)).toBe(
			'Changed for this run: Language, Advanced settings, LLM post-processing. Update preset keeps them in the preset.',
		);
	});

	it('has a name of its own for every option a run states', () => {
		const names = new Set(RUN_PARAMS.map((param) => runOptionName(param)));
		for (const param of RUN_PARAMS) {
			expect(runOptionName(param)).not.toBe(param);
		}
		expect(names.size).toBe(RUN_PARAMS.length);
	});

	// A language the settings refuse used to go to the engine when it was
	// typed here: the dialog had no rule of its own and borrowed none.
	it('refuses a language the settings refuse, and keeps the last one taken', async () => {
		const sut = open();
		const row = (): HTMLElement =>
			settingRow(sut.modal.contentEl, 'Language');

		typeLanguage(sut, 'pl, uk');
		typeLanguage(sut, 'polish');

		expect(rowDescription(row())).toBe(
			'Use "auto", an ISO code such as en, or several codes separated by commas, such as pl, uk.',
		);
		expect(rowInput(row()).classList.contains('aar-input-invalid')).toBe(
			true,
		);
		expect((await runSettings(sut)).transcriptionLanguage).toBe('pl, uk');
	});

	it('leaves a preset read from a note to the note', () => {
		const sut = open();
		sut.settings.profiles = sut.settings.profiles.map((profile) =>
			profile.id === LESSON.id
				? { ...profile, sourcePath: 'Presets/Lesson.md' }
				: profile,
		);
		pick(sut, 'Polish lesson');

		typeLanguage(sut, 'pl, be');

		expect(updateOff(sut)).toBe(true);
		expect(desc(sut)).toContain('Save as a new preset to keep them');
	});

	it('leaves a preset that could not be applied alone', () => {
		const sut = open();
		pick(sut, 'Lectures');

		typeLanguage(sut, 'de');

		expect(updateOff(sut)).toBe(true);
		expect(desc(sut)).toContain('No profile named "Lectures"');
	});

	// With no note at hand the dialog writes a file instead of into a note.
	// That is its own fitting of the run, not a choice to keep in a preset.
	it('does not count what the dialog itself fitted to the note at hand', async () => {
		const sut = open({ transcriptDestination: 'note' });
		pick(sut, 'Polish lesson');

		expect(desc(sut)).toContain('Sets every option below at once');

		typeLanguage(sut, 'pl, be');
		await internalsOf<{ savePreset: (name: string) => Promise<void> }>(
			sut.modal,
		).savePreset('Tuesday lesson');

		const [, body] = at(sut.saved.mock.calls as [string, string][], 0);
		expect(body.split('\n')).toEqual(
			expect.arrayContaining(['destination: note', 'language: pl, be']),
		);
	});

	it('opens the presets where they are edited', () => {
		const sut = open();

		presetButton(sut, 'settings').click();

		expect(sut.edit).toHaveBeenCalledTimes(1);
	});
});

describe('saving the options of the dialog as a preset', () => {
	/**
	 * Saves the dialog's options under a name, as confirming the name does.
	 * @param sut - The dialog
	 * @param name - The name given
	 */
	async function save(sut: Sut, name: string): Promise<void> {
		await internalsOf<{ savePreset: (name: string) => Promise<void> }>(
			sut.modal,
		).savePreset(name);
	}

	it('saves nothing on the button alone, before a name is confirmed', () => {
		const sut = open();

		presetButton(sut, 'copy-plus').click();

		expect(sut.saved).not.toHaveBeenCalled();
	});

	it('saves under the name confirmed in the name dialog', async () => {
		const sut = open();
		presetButton(sut, 'copy-plus').click();
		const naming = defined(modalInstances.at(-1), 'the name dialog');
		naming.onOpen();

		rowButton(naming.contentEl, 'Save').click();
		await tick();

		expect(sut.saved).toHaveBeenCalledWith(
			'New preset',
			expect.stringContaining('engine: deepgram'),
		);
	});

	it('hands the plugin the name and the options as they stand', async () => {
		const sut = open();
		pick(sut, 'Polish lesson');

		await save(sut, 'Tuesday lesson');

		const [name, body] = at(sut.saved.mock.calls as [string, string][], 0);
		expect(name).toBe('Tuesday lesson');
		expect(body.split('\n')).toEqual(
			expect.arrayContaining([
				'engine: gemini',
				'language: pl, uk',
				'diarize: on',
			]),
		);
	});

	it('shows the saved preset picked', async () => {
		const sut = open();

		await save(sut, 'Tuesday lesson');

		const row = settingRow(sut.modal.contentEl, 'Preset');
		expect(rowOptions(row)).toContain('Tuesday lesson');
		expect(rowSelect(row).value).toBe('preset-saved');
	});

	it('saves nothing where nothing can keep a preset', async () => {
		const sut = open();
		const bare = new TranscriptionModal(
			new App(),
			createFile('Audio/lesson.mp4'),
			() => sut.settings,
			{ transcriber: { transcribe: sut.transcribe } },
		);
		bare.onOpen();

		await internalsOf<{ savePreset: (name: string) => Promise<void> }>(
			bare,
		).savePreset('Tuesday lesson');

		expect(rowOptions(settingRow(bare.contentEl, 'Preset'))).not.toContain(
			'Tuesday lesson',
		);
	});
});

describe('the rows of the Transcribe dialog', () => {
	// The dialog named the engine Engine, the task LLM task and the chapter
	// switch Generate chapters, while the settings and the preset page
	// called the same options otherwise; each row now reads its option's
	// name where the option is declared.
	it('are each named as the preset page names the same option', () => {
		const sut = open({
			transcriptDestination: 'both',
			transcriptionDiarize: true,
			transcriptionAdvancedSettingsEnabled: true,
			llmPostProcessEnabled: true,
			llmPostProcessTask: 'template',
			transcriptionAutoChaptersEnabled: true,
			transcriptionAutoChaptersOnTranscribe: true,
		});
		const known = new Set(RUN_PARAMS.map((param) => runOptionName(param)));

		const names = settingNames(sut.modal.contentEl).filter(
			(name) => name !== 'Preset',
		);

		expect(names.length).toBeGreaterThan(10);
		expect(names.filter((name) => !known.has(name))).toEqual([]);
	});
});

describe('a preset kept as a template file in the Transcribe dialog', () => {
	const FILE = 'Templates/Daily sync.md';

	/** The daily sync, as the plugin holds it once its file is read. */
	const SYNC: Profile = {
		id: 'preset-sync',
		kind: ProfileKindId.RunPreset,
		name: 'Daily sync',
		body: 'engine: gemini\nlanguage: en',
		sourcePath: FILE,
		noteTemplate: '# {{title}}\n\n{{transcript}}\n',
	};

	/** The dialog, with the daily sync among its presets. */
	const openWithSync = (): Sut => open({ profiles: [SYNC] });

	/** The note template a run's settings select, with its text. */
	const runTemplate = (settings: AudioRecorderSettings) => {
		const id = settings.selectedProfileIds[ProfileKindId.LlmTemplate];
		return settings.profiles.find((profile) => profile.id === id);
	};

	it('names the file that sets the run under the Preset row', () => {
		const sut = openWithSync();

		pick(sut, 'Daily sync');

		expect(
			rowDescription(settingRow(sut.modal.contentEl, 'Preset')),
		).toContain(
			`Sets the options ${FILE} states and leaves the rest to the general settings, and structures the transcript with its text as the note template.`,
		);
		expect(shown(sut)).toEqual({ language: 'en', engine: 'gemini' });
	});

	it('promises no note template for a file that sets the options alone', () => {
		const sut = open({
			profiles: [
				{ ...SYNC, id: 'preset-bare', name: 'Bare', noteTemplate: '' },
			],
		});

		pick(sut, 'Bare');

		const desc = rowDescription(settingRow(sut.modal.contentEl, 'Preset'));
		expect(desc).toContain(`Sets the options ${FILE} states`);
		expect(desc).not.toContain('note template');
	});

	it('starts the run structured with the text of the file as its note template', async () => {
		const sut = openWithSync();
		pick(sut, 'Daily sync');

		const settings = await runSettings(sut);

		expect(settings.llmPostProcessEnabled).toBe(true);
		expect(settings.llmPostProcessTask).toBe('template');
		expect(runTemplate(settings)?.body).toBe(SYNC.noteTemplate);
	});

	it('keeps the note template of the file for the run once its options are saved as a new preset', async () => {
		const sut = openWithSync();
		pick(sut, 'Daily sync');
		await internalsOf<{ savePreset: (name: string) => Promise<void> }>(
			sut.modal,
		).savePreset('Copy of the sync');

		const [, body] = at(sut.saved.mock.calls as [string, string][], 0);
		const settings = await runSettings(sut);

		// No template is stored under the file's name, so none is named.
		expect(body).not.toMatch(/^template:/m);
		expect(runTemplate(settings)?.body).toBe(SYNC.noteTemplate);
	});
});
