/**
 * The Preset row of the Transcribe dialog: one dropdown that sets every option
 * of the run at once, and the buttons that keep the options as they stand -
 * in the preset picked, or under a new name - and open the presets where
 * they are edited.
 * @module ui/presetRow
 */

import { Setting } from 'obsidian';
import type { App, DropdownComponent, ExtraButtonComponent } from 'obsidian';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	isNoteBacked,
	freeProfileName,
	type Profile,
	ProfileKindId,
	profileNameRejection,
	profilesOfKind,
	selectedProfile,
} from '../settings/profiles';
import { profileKind } from '../settings/profileKinds';
import { runOptionName } from '../settings/presetForm';
import { isTemplateFile } from '../settings/presetFile';
import { structuresWithPresetFile } from '../transcription/runPreset';
import { ProfileNameModal } from './ProfileNameModal';

/** What the row says when no preset has gone wrong. */
const PRESET_DESC =
	'Sets every option below at once, More options included. A change made after picking applies to this run only.';

/** What picking no preset is called: the run the settings make. */
const NO_PRESET_LABEL = profileKind(ProfileKindId.RunPreset).noneLabel;

/** Name offered for a preset saved from the dialog. */
const NEW_PRESET_NAME = 'New preset';

/** What the row reads and whom it tells. */
export interface PresetRowHost {
	readonly app: App;
	/** The run's copy of the settings, which names the presets to pick. */
	readonly settings: AudioRecorderSettings;
	/** Why the picked preset could not be applied, or null. */
	readonly problem: string | null;
	/**
	 * The options changed since the preset was picked, by parameter, read
	 * each time the row is refreshed.
	 */
	changed(): readonly string[];
	/**
	 * A preset was picked, '' for none.
	 * @param id - Its id
	 */
	onPick(id: string): void;
	/**
	 * The options as they stand are to be saved under a name.
	 * @param name - The name the user gave
	 */
	onSave(name: string): void;
	/** The changed options are to be kept in the picked preset. */
	onUpdate(): void;
	/** The presets are to be opened where they are edited. */
	onEdit(): void;
}

/** The row once drawn. */
export interface PresetRow {
	/** Reads the changed options again and shows them. */
	refresh(): void;
}

/**
 * What the row says of the preset picked while nothing was changed: for one
 * kept as a template file, which file sets which options, since its rows
 * below show the file's options beside the general settings'; and, when the
 * run structures with the file's text, that it does, since no row shows the
 * note template. The run's settings say whether it does: the file, its
 * options and the settings are all settled in them.
 * @param host - What the row reads
 */
function pickedDesc(host: PresetRowHost): string {
	const picked = selectedProfile(host.settings, ProfileKindId.RunPreset);
	if (!isTemplateFile(picked)) {
		return PRESET_DESC;
	}
	const structures = structuresWithPresetFile(host.settings)
		? ', and structures the transcript with its text as the note template'
		: '';
	return `Sets the options ${picked.sourcePath} states and leaves the rest to the general settings${structures}. A change made after picking applies to this run only.`;
}

/**
 * What the row says under its label.
 * @param host - What the row reads
 * @param updatable - Whether the changes can be kept in the picked preset
 */
function presetDesc(host: PresetRowHost, updatable: boolean): string {
	if (host.problem !== null) {
		return host.problem;
	}
	const changed = host.changed();
	if (changed.length === 0) {
		return pickedDesc(host);
	}
	const kept = updatable
		? 'Update preset keeps them in the preset'
		: 'Save as a new preset to keep them';
	const names = changed.map((param) => runOptionName(param));
	return `Changed for this run: ${names.join(', ')}. ${kept}.`;
}

/**
 * Asks for the name of a preset to save the options under, and saves them.
 * @param host - What the row reads and whom it tells
 * @param presets - The presets there are, whose names are taken
 */
function askPresetName(host: PresetRowHost, presets: readonly Profile[]): void {
	new ProfileNameModal(host.app, {
		title: 'Save options as a preset',
		confirmText: 'Save',
		initial: freeProfileName(presets, NEW_PRESET_NAME),
		rejection: (name) =>
			profileNameRejection(
				host.settings.profiles,
				ProfileKindId.RunPreset,
				'',
				name,
			),
		onSubmit: (name) => {
			host.onSave(name);
		},
	}).open();
}

/**
 * Fills the dropdown that picks the preset.
 * @param dropdown - The dropdown
 * @param host - Whom a pick is told to
 * @param presets - The presets to offer
 * @param pickedId - Id of the one picked, '' for none
 */
function fillPresetDropdown(
	dropdown: DropdownComponent,
	host: PresetRowHost,
	presets: readonly Profile[],
	pickedId: string,
): void {
	dropdown.addOption('', NO_PRESET_LABEL);
	for (const preset of presets) {
		dropdown.addOption(preset.id, preset.name);
	}
	dropdown.setValue(pickedId).onChange((id) => {
		host.onPick(id);
	});
}

/**
 * Renders the Preset row.
 * @param containerEl - Where the row goes
 * @param host - What it reads and whom it tells
 * @returns The row, to refresh when an option below it changes
 */
export function renderPresetRow(
	containerEl: HTMLElement,
	host: PresetRowHost,
): PresetRow {
	const presets = profilesOfKind(
		host.settings.profiles,
		ProfileKindId.RunPreset,
	);
	const picked = selectedProfile(host.settings, ProfileKindId.RunPreset);
	// A preset read from a note is the note's to change, and one that could
	// not be applied has nothing of this run to take.
	const updatable =
		picked !== undefined && !isNoteBacked(picked) && host.problem === null;
	let update: ExtraButtonComponent | null = null;
	const row = new Setting(containerEl)
		.setName('Preset')
		.addDropdown((dropdown) => {
			fillPresetDropdown(dropdown, host, presets, picked?.id ?? '');
		})
		.addExtraButton((button) => {
			update = button
				.setIcon('save')
				.setTooltip('Update preset: keep the changed options in it')
				.onClick(() => {
					host.onUpdate();
				});
		})
		.addExtraButton((button) => {
			button
				.setIcon('copy-plus')
				.setTooltip('Save these options as a new preset')
				.onClick(() => {
					askPresetName(host, presets);
				});
		})
		.addExtraButton((button) => {
			button
				.setIcon('settings')
				.setTooltip('Edit presets in the settings')
				.onClick(() => {
					host.onEdit();
				});
		});
	const refresh = (): void => {
		row.setDesc(presetDesc(host, updatable));
		update?.setDisabled(!updatable || host.changed().length === 0);
	};
	refresh();
	return { refresh };
}
