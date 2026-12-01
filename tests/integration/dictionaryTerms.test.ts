/**
 * Tests that the terms a note template collected reach the dictionary
 * profile: the dialog picking them, and the profile they are added to, typed
 * in the settings or kept in a note.
 * @module tests/integration/dictionaryTerms.test
 */

import { App } from 'obsidian';
import {
	AudioRecorderSettingTab,
	type AudioRecorderPluginInterface,
} from 'src/settings/SettingsTab';
import { addTermsToDictionary } from 'src/settings/dictionaryGrowth';
import { newDictionaryTerms } from 'src/settings/profileResolution';
import type { Profile } from 'src/settings/profiles';
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { parseDictionary } from 'src/transcription/dictionary';
import { termsOfferOf } from 'src/transcription/termsOffer';
import {
	DictionaryTermsModal,
	dictionaryTermsAction,
} from 'src/ui/DictionaryTermsModal';
import { asMockVault } from '../helpers/obsidianMock';
import { flushMicrotasks } from '../helpers/async';
import { allEls, el, maybeEl } from '../helpers/dom';
import { MODAL } from '../helpers/selectors';
import { partial, silenceConsole } from '../helpers/doubles';
import { openSettingTab } from '../helpers/declarativeSettings';
import { rowToggle, settingRow } from '../helpers/settingRows';
import { modalInstances, noticeMessages } from '../mocks/obsidian';

const GLOSSARY = 'Glossaries/Platform.md';

/** A typed dictionary profile. */
const TYPED: Profile = {
	id: 'd',
	kind: 'dictionary',
	name: 'Platform',
	body: 'Helm',
};

/**
 * The plugin's settings and vault, holding the given profiles and a glossary
 * note.
 * @param profiles - The stored profiles
 */
function createSut(profiles: Profile[] = [TYPED]) {
	const app = new App();
	asMockVault(app.vault).seed([
		{ path: GLOSSARY, content: '# Platform\n\n- Helm\n' },
	]);
	const settings: AudioRecorderSettings = mergeSettings({ profiles });
	const saveSettings = jest.fn().mockResolvedValue(undefined);
	const redrawSettings = jest.fn();
	const store = { app, settings, saveSettings, redrawSettings };
	return { app, settings, saveSettings, store };
}

/**
 * The settings of a run using the dictionary profile, taken from the
 * plugin's.
 * @param sut - The plugin's settings
 */
function runUsing(sut: ReturnType<typeof createSut>): AudioRecorderSettings {
	return {
		...sut.settings,
		transcriptionAdvancedSettingsEnabled: true,
		selectedProfileIds: {
			...sut.settings.selectedProfileIds,
			dictionary: 'd',
		},
	};
}

describe('addTermsToDictionary', () => {
	it('appends the new terms to a typed profile and saves the settings', async () => {
		const sut = createSut();

		await expect(
			addTermsToDictionary(sut.store, 'd', ['helm', 'Argo CD', 'SLO']),
		).resolves.toBe('Added 2 terms to dictionary profile "Platform".');
		expect(sut.settings.profiles[0]?.body).toBe('Helm\nArgo CD\nSLO');
		expect(sut.saveSettings).toHaveBeenCalledTimes(1);
	});

	it('saves nothing when every term is already there', async () => {
		const sut = createSut();

		await expect(
			addTermsToDictionary(sut.store, 'd', ['HELM']),
		).resolves.toBe(
			'Dictionary profile "Platform" already holds every term picked.',
		);
		expect(sut.saveSettings).not.toHaveBeenCalled();
	});

	it('continues the list of the note a profile is read from', async () => {
		const sut = createSut([{ ...TYPED, sourcePath: GLOSSARY }]);

		await expect(
			addTermsToDictionary(sut.store, 'd', ['Argo CD']),
		).resolves.toBe('Added 1 term to dictionary profile "Platform".');
		await expect(
			sut.app.vault.read(sut.app.vault.getFileByPath(GLOSSARY)!),
		).resolves.toBe('# Platform\n\n- Helm\n- Argo CD\n');
		expect(sut.saveSettings).not.toHaveBeenCalled();
	});

	it('leaves a note that holds every term as it is', async () => {
		const sut = createSut([{ ...TYPED, sourcePath: GLOSSARY }]);

		await expect(
			addTermsToDictionary(sut.store, 'd', ['helm']),
		).resolves.toBe(
			'Dictionary profile "Platform" already holds every term picked.',
		);
		await expect(
			sut.app.vault.read(sut.app.vault.getFileByPath(GLOSSARY)!),
		).resolves.toBe('# Platform\n\n- Helm\n');
	});

	it('adds nothing when the note of the profile is gone', async () => {
		const sut = createSut([{ ...TYPED, sourcePath: 'Gone.md' }]);

		await expect(
			addTermsToDictionary(sut.store, 'd', ['Argo CD']),
		).resolves.toMatch(/Gone\.md.*, so no term was added\.$/);
	});

	it('adds nothing to a profile that was removed', async () => {
		const sut = createSut([]);

		await expect(addTermsToDictionary(sut.store, 'd', ['x'])).resolves.toBe(
			'That dictionary profile no longer exists, so no term was added.',
		);
	});

	it('says why when the settings cannot be saved', async () => {
		silenceConsole('warn');
		const sut = createSut();
		sut.saveSettings.mockRejectedValue(new Error('disk full'));

		await expect(
			addTermsToDictionary(sut.store, 'd', ['SLO']),
		).resolves.toBe(
			'The terms are in dictionary profile "Platform", but the settings could not be saved: disk full',
		);
		// The message and the state say the same: the next run uses the term.
		expect(sut.settings.profiles[0]?.body).toBe('Helm\nSLO');
	});

	it('says why when the note of the profile cannot be written', async () => {
		silenceConsole('warn');
		const sut = createSut([{ ...TYPED, sourcePath: GLOSSARY }]);
		jest.spyOn(sut.app.vault, 'process').mockRejectedValue(
			new Error('locked'),
		);

		await expect(
			addTermsToDictionary(sut.store, 'd', ['SLO']),
		).resolves.toBe(
			'The terms were not added to dictionary profile "Platform": locked',
		);
	});
});

describe('the dialog picking the terms', () => {
	/** The Add button of the dialog. */
	const addButton = (modal: DictionaryTermsModal): HTMLButtonElement =>
		allEls<HTMLButtonElement>(modal.modalEl, 'button').find(
			(button) => button.textContent === 'Add',
		)!;

	it('opens from the notice button and adds only the terms picked', async () => {
		const sut = createSut();
		const action = await dictionaryTermsAction(sut.store)(runUsing(sut), [
			'Argo CD',
			'meeting',
			'SLO',
		]);
		expect(action?.label).toBe('Add new terms to the dictionary (3)');

		action?.run();
		const modal: unknown = modalInstances.at(-1);
		if (!(modal instanceof DictionaryTermsModal)) {
			throw new Error('The dialog did not open.');
		}
		expect(addButton(modal).disabled).toBe(true);
		rowToggle(settingRow(modal.contentEl, 'SLO')).click();
		rowToggle(settingRow(modal.contentEl, 'meeting')).click();
		rowToggle(settingRow(modal.contentEl, 'meeting')).click();
		rowToggle(settingRow(modal.contentEl, 'Argo CD')).click();
		expect(addButton(modal).disabled).toBe(false);
		addButton(modal).click();
		await flushMicrotasks();

		expect(sut.settings.profiles[0]?.body).toBe('Helm\nArgo CD\nSLO');
		expect(noticeMessages()).toContain(
			'Added 2 terms to dictionary profile "Platform".',
		);
	});

	it('adds nothing when cancelled', () => {
		const sut = createSut();
		const add = jest.fn();
		const modal = new DictionaryTermsModal(
			sut.app,
			{ profile: TYPED, terms: ['SLO'] },
			add,
		);
		modal.onOpen();

		allEls<HTMLButtonElement>(modal.modalEl, 'button')
			.find((button) => button.textContent === 'Cancel')
			?.click();

		expect(add).not.toHaveBeenCalled();
	});
});

describe('the dialog of a long list of terms', () => {
	it('scrolls the terms under a title and an action row that stay put', () => {
		const sut = createSut();
		const terms = Array.from({ length: 30 }, (_, index) => `Term ${index}`);
		const modal = new DictionaryTermsModal(
			sut.app,
			{ profile: TYPED, terms },
			jest.fn(),
		);
		modal.onOpen();

		expect(modal.modalEl.matches(MODAL.scrollableBody)).toBe(true);
		expect(maybeEl(modal.contentEl, 'button')).toBeNull();
		expect(
			allEls(el(modal.modalEl, MODAL.actions), 'button').map(
				(button) => button.textContent,
			),
		).toEqual(['Add', 'Cancel']);
	});
});

// A model writes a term in backticks when it is code. The term is read as
// Markdown once, for the offer, and written so that it reads back the same.
describe('a term offered and added', () => {
	it.each([
		['`__init__`', '__init__', '`__init__`'],
		['`# TODO`', '# TODO', '`# TODO`'],
		['C#', 'C#', 'C#'],
		['snake_case', 'snake_case', 'snake_case'],
	])(
		'reads %s back as the term offered, typed or in a note',
		async (answered, term, line) => {
			for (const sourcePath of [undefined, GLOSSARY]) {
				const sut = createSut([
					{ ...TYPED, ...(sourcePath ? { sourcePath } : {}) },
				]);
				const offer = termsOfferOf(runUsing(sut), [answered]);
				expect(offer?.terms).toEqual([term]);

				await expect(
					addTermsToDictionary(sut.store, 'd', [term]),
				).resolves.toBe(
					'Added 1 term to dictionary profile "Platform".',
				);
				const written = sourcePath
					? await sut.app.vault.read(
							sut.app.vault.getFileByPath(GLOSSARY)!,
						)
					: (sut.settings.profiles[0]?.body ?? '');

				expect(written).toContain(line);
				expect(parseDictionary(written)).toEqual(['Helm', term]);
				// So the next run does not offer the term again.
				expect(newDictionaryTerms(written, [term])).toEqual([]);
			}
		},
	);
});

// The notice's button can be pressed while the settings are open, since
// Obsidian draws notices above dialogs, and a profile's text area stores its
// whole value on every keystroke.
describe('a typed dictionary open in the settings while terms are added', () => {
	/**
	 * The text area of the profile's page, as the open tab now draws it.
	 * @param tab - The open settings tab
	 */
	const textArea = (tab: AudioRecorderSettingTab): HTMLTextAreaElement =>
		allEls<HTMLTextAreaElement>(tab.containerEl, 'textarea').find((area) =>
			area.value.startsWith('Helm'),
		)!;

	it('keeps the terms added when the text area is typed in afterwards', async () => {
		const sut = createSut();
		const tab = new AudioRecorderSettingTab(
			sut.app,
			partial<AudioRecorderPluginInterface>({
				settings: sut.settings,
				saveSettings: sut.saveSettings,
				manifest: {
					id: 'advanced-audio-recorder',
					name: 'Advanced Audio Recorder',
				},
			}),
		);
		sut.store.redrawSettings.mockImplementation(() => {
			tab.update();
		});
		openSettingTab(tab);
		expect(textArea(tab).value).toBe('Helm');

		await addTermsToDictionary(sut.store, 'd', ['Argo CD']);
		const area = textArea(tab);
		area.value = `${area.value}\nKafka`;
		area.dispatchEvent(new Event('input'));

		expect(sut.settings.profiles[0]?.body).toBe('Helm\nArgo CD\nKafka');
	});
});
