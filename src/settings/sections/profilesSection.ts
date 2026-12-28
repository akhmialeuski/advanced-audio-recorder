/**
 * The stored lists a prompt or a glossary is chosen from.
 *
 * Every profile kind renders the same way, so one page shape and one group
 * shape serve all of them, and the kind supplies only its texts and its
 * accessors.
 * @module settings/sections/profilesSection
 */

import { stepperControl } from '../../obsidian/stepperControl';
import { ProfileSection } from '../profileKinds';
import { ProfileTextSource } from '../ProfileTextSource';
import type { AudioRecorderSettings } from '../settingsSchema';
import {
	type ProfileCatalogue,
	type ProfileEntry,
	SETTINGS_SECTION_CLASS,
	type SettingsDefinitionContext,
	STACKED_TEXT_CLASS,
} from './context';
import { optionControlKey, profileControlKey } from './controlKeys';
import {
	PresetControl,
	type PresetField,
	type PresetFieldGroup,
} from '../presetForm';
import { listShape, nameFilter } from './rowHelpers';
import type {
	Setting,
	SettingControl,
	SettingDefinitionItem,
	SettingGroupItem,
} from 'obsidian';

/** Visible lines a profile body field opens with. */
const PROFILE_BODY_ROWS = 8;

/** Description of the row that names the note a profile's body is read from. */
const PROFILE_NOTE_DESC =
	'The note the text is read from, followed as it is edited, renamed, or moved. Its frontmatter is ignored.';

/**
 * Placeholder of that row. An example path would read as a note already
 * picked, which is the very confusion the Source row exists to end.
 */
const PROFILE_NOTE_PLACEHOLDER = 'Pick a note';

/** The rows that name a profile's note, worded for a note or a template file. */
const NOTE_ROWS = {
	note: {
		name: 'Note',
		desc: PROFILE_NOTE_DESC,
		placeholder: PROFILE_NOTE_PLACEHOLDER,
		open: 'Open note',
		openDesc: 'Opens the note this body is read from, where it is edited.',
	},
	templateFile: {
		name: 'Template file',
		desc: 'A Markdown file in the vault, read on every run and followed as it is edited, renamed, or moved. Its aar property holds the options, its text below the properties is the note template.',
		placeholder: 'Pick a template file',
		open: 'Open template file',
		openDesc:
			'Opens the template file, where the options and the template are edited.',
	},
} as const;

/**
 * The control of one row of a profile's form, bound to its option.
 * @param field - The option, as a row
 * @param key - The control key the row reads and writes through
 */
function formControl(field: PresetField, key: string): SettingControl {
	const control = editedControl(field, key);
	// A template file's options are edited in the file: its rows show them.
	return field.readOnly ? { ...control, disabled: true } : control;
}

/**
 * The control a row of a profile's form is edited with.
 * @param field - The option, as a row
 * @param key - The control key the row reads and writes through
 */
function editedControl(field: PresetField, key: string): SettingControl {
	switch (field.control) {
		case PresetControl.Toggle:
			return { type: 'toggle', key };
		case PresetControl.Dropdown:
			return { type: 'dropdown', key, options: { ...field.options } };
		case PresetControl.Number:
			return stepperControl({
				key,
				min: field.min,
				max: field.max,
				step: field.step,
			});
		default:
			return {
				type: 'text',
				key,
				placeholder: field.placeholder,
				...(field.validate ? { validate: field.validate } : {}),
			};
	}
}

/**
 * A profile's body as a form: a block per group of options, a row per option.
 * @param catalogue - The profile kind being declared
 * @param id - The profile the form belongs to
 * @param groups - The options, grouped
 */
function formGroups(
	catalogue: ProfileCatalogue,
	id: string,
	groups: readonly PresetFieldGroup[],
): SettingDefinitionItem[] {
	return groups.map((group): SettingDefinitionItem => ({
		type: 'group',
		cls: SETTINGS_SECTION_CLASS,
		heading: group.heading,
		items: group.fields
			.filter((field) => field.shown)
			.map((field) => ({
				name: field.name,
				desc: field.desc,
				control: formControl(
					field,
					optionControlKey(catalogue.optionKey, field.param, id),
				),
			})),
	}));
}

/**
 * One saved profile, as a page of its own.
 *
 * A profile is an entity, not a setting: it has a name, a body that is edited
 * in paragraphs, and a lifecycle. Giving each one a page means the collection
 * reads as a list of names and nothing else, and every field belongs to the
 * profile whose page it is on rather than to "whichever one is selected".
 *
 * The name is edited through a dialog rather than a field on the page, because
 * the framework writes an open page's title once, as the page opens: a rename
 * would leave the old name above it, so it applies and returns to the list.
 * @param catalogue - The profile kind being declared
 * @param entry - The profile this page belongs to
 */
function profilePage(
	catalogue: ProfileCatalogue,
	entry: ProfileEntry,
): SettingGroupItem {
	const form = catalogue.form(entry.id);
	const noteRows = entry.templateFile
		? NOTE_ROWS.templateFile
		: NOTE_ROWS.note;
	return {
		type: 'page',
		// The page's identity. By default it is the name, and a profile renamed
		// on another device would then empty its open page, while of two
		// profiles with one name only the first could be opened.
		id: entry.id,
		name: entry.name,
		displayValue: entry.summary,
		items: [
			{
				type: 'group',
				cls: SETTINGS_SECTION_CLASS,
				items: [
					{
						name: catalogue.selectionName,
						desc: catalogue.selectionDesc,
						control: {
							type: 'toggle',
							key: profileControlKey(
								catalogue.selectionKey,
								entry.id,
							),
						},
					},
				],
			},
			{
				type: 'group',
				cls: SETTINGS_SECTION_CLASS,
				items: [
					{
						// The page says here, in one row, which text the profile
						// applies, so it is never inferred from which fields
						// below happen to be shown.
						name: 'Source',
						desc: entry.status,
						control: {
							type: 'dropdown',
							key: profileControlKey(
								catalogue.choiceKey,
								entry.id,
							),
							options: { ...catalogue.sourceChoices },
						},
					},
					{
						name: noteRows.name,
						desc: noteRows.desc,
						visible: () => catalogue.readsNote(entry.id),
						control: {
							type: 'file',
							key: profileControlKey(catalogue.noteKey, entry.id),
							placeholder: noteRows.placeholder,
							filter: (file) => file.extension === 'md',
							// Only a path naming a note is stored, so a path typed
							// a letter at a time writes nothing until it is whole.
							validate: (path) => catalogue.sourceRejection(path),
						},
					},
					{
						name: noteRows.open,
						desc: noteRows.openDesc,
						visible: () => catalogue.sourcePath(entry.id) !== '',
						action: (): void => {
							catalogue.openSource(entry.id);
						},
					},
				],
			},
			{
				// The body is a multi-line editor, which is laid out across the
				// whole row and therefore in a block of its own. A body read from
				// a note is edited in the note, so the editor steps aside as soon
				// as the page is set to one.
				type: 'group',
				cls: `${SETTINGS_SECTION_CLASS} ${STACKED_TEXT_CLASS}`,
				// A body shown as a form is edited there, and the text steps
				// aside for it too; it comes back when the text does not read,
				// with what is wrong in it, so it can be mended.
				visible: () =>
					!catalogue.readsNote(entry.id) && form.length === 0,
				items: [
					{
						name: catalogue.bodyName,
						desc: ProfileTextSource.withStatus(
							catalogue.bodyDesc,
							catalogue.problem(entry.id),
						),
						control: {
							type: 'textarea',
							key: profileControlKey(catalogue.bodyKey, entry.id),
							rows: PROFILE_BODY_ROWS,
						},
					},
				],
			},
			...formGroups(catalogue, entry.id, form),
			{
				// What a note template is applied to without being picked:
				// declared here, beside its body, so a rule cannot outlive or
				// drift from the template it names.
				type: 'group',
				cls: SETTINGS_SECTION_CLASS,
				visible: () => catalogue.routes,
				items: [
					{
						name: 'Apply to notes tagged',
						desc: 'A tag such as meeting. A run into a note with this tag, or one nested under it such as meeting/weekly, uses this template. Empty for none.',
						control: {
							type: 'text',
							key: profileControlKey(
								catalogue.routeTagKey,
								entry.id,
							),
							placeholder: 'meeting',
						},
					},
					{
						name: 'Apply to notes in folder',
						desc: 'A folder such as Meetings. A run into a note in it, or in a folder inside it, uses this template; the deepest folder wins. Empty for none.',
						control: {
							type: 'folder',
							key: profileControlKey(
								catalogue.routeFolderKey,
								entry.id,
							),
							placeholder: 'Meetings',
						},
					},
				],
			},
			{
				// A prompt names facts of the run, and the list of them sits
				// next to the text being written, with what is wrong in it.
				type: 'group',
				cls: SETTINGS_SECTION_CLASS,
				// A template file holds a note template too, checked the
				// same way once it is picked.
				visible: () =>
					catalogue.templated ||
					(entry.templateFile &&
						catalogue.sourcePath(entry.id) !== ''),
				items: [
					{
						// Drawn by the tab, which keeps the row so a check made
						// while typing is written into the row on screen.
						name: 'Template variables',
						desc: entry.templateCheck,
						render: (setting: Setting): (() => void) => {
							setting.setDesc(entry.templateCheck);
							return catalogue.renderTemplateCheck(
								entry.id,
								setting,
							);
						},
					},
				],
			},
			{
				type: 'group',
				cls: SETTINGS_SECTION_CLASS,
				items: [
					{
						name: 'Rename profile',
						desc: 'The name this profile is picked by. Applying a new one returns to the list, where it is shown.',
						action: (): void => {
							catalogue.rename(entry.id);
						},
					},
					{
						name: 'Duplicate profile',
						desc: 'Adds a copy of this profile under a new name and returns to the list. A copy reads the same note or template file as the original, and leaves its tag and folder rules behind.',
						action: (): void => {
							catalogue.duplicate(entry.id);
						},
					},
					{
						name: 'Delete profile',
						desc: 'Removes this profile and returns to the list.',
						action: (): void => {
							catalogue.remove(entry.id);
						},
					},
				],
			},
		],
	};
}

/**
 * A profile catalogue: the saved profiles as a list of pages, behind a single
 * entry that names the one in use.
 *
 * A glossary runs to dozens of profiles and every one of them was a row on the
 * transcription page, pushing the settings after it off the screen. On a page
 * of their own they cost one row, which reads the way the style guide wants a
 * collection to read: the name of the thing, the value in use, and a way in.
 * @param settings - Live settings, read by the predicates
 * @param catalogue - The profile kind being declared
 */
function profileGroups(
	settings: AudioRecorderSettings,
	catalogue: ProfileCatalogue,
): SettingGroupItem[] {
	const entries = catalogue.entries(settings);
	const visible = (): boolean => catalogue.visible(settings);
	const inUse = (list: readonly ProfileEntry[]): ProfileEntry | undefined =>
		inUseOf(catalogue, settings, list);
	const add = (): void => {
		catalogue.add();
	};
	const selectionRow: SettingGroupItem = {
		name: catalogue.selectionName,
		aliases: ['profile', 'preset'],
		// Every pick redraws the tree, so the line naming the text in use is
		// read here once per build.
		desc: ProfileTextSource.withStatus(
			catalogue.selectionDesc,
			inUse(entries)?.status ?? '',
		),
		visible,
		control: {
			type: 'dropdown',
			key: catalogue.selectionKey,
			// None is a real answer: a run then applies no profile of this kind.
			options: {
				'': catalogue.noneLabel,
				...Object.fromEntries(
					entries.map((entry) => [entry.id, entry.name]),
				),
			},
		},
	};
	return [
		selectionRow,
		{
			type: 'page',
			name: catalogue.heading,
			desc: catalogue.selectorDesc,
			displayValue: () => catalogueValue(catalogue, settings),
			visible,
			items: [
				{
					type: 'list',
					...listShape(entries.length),
					emptyState: 'No profiles yet. Add one to start.',
					search: nameFilter('Filter profiles'),
					addItem: { name: 'Add profile', action: add },
					// The order is the order the picker offers, so a catalogue
					// grown one profile at a time can be arranged rather than
					// read in the order it happened to be created in. Indices
					// address the items declared below, which is the stored
					// order - the same contract the model catalogue's onDelete
					// already relies on.
					onReorder: (from, to): void => {
						catalogue.reorder(from, to);
					},
					items: entries.map((entry) =>
						profilePage(catalogue, entry),
					),
				},
			],
		},
	];
}

/**
 * The profile in use among a catalogue's entries. The selection lives in the
 * profile store, not in a settings field of its own, so the catalogue is what
 * answers which profile is in use.
 * @param catalogue - The profile kind being declared
 * @param settings - The live settings
 * @param list - The catalogue's entries
 */
function inUseOf(
	catalogue: ProfileCatalogue,
	settings: AudioRecorderSettings,
	list: readonly ProfileEntry[],
): ProfileEntry | undefined {
	const selected = catalogue.selectedId(settings);
	return list.find((entry) => entry.id === selected);
}

/**
 * What the entry that opens a catalogue shows: what the catalogue says of its
 * profiles when it says anything, else the profile in use.
 * @param catalogue - The profile kind being declared
 * @param settings - The live settings, which hold the profiles
 */
function catalogueValue(
	catalogue: ProfileCatalogue,
	settings: AudioRecorderSettings,
): string {
	const entries = catalogue.entries(settings);
	return catalogue.catalogueValue
		? catalogue.catalogueValue(entries.length)
		: (inUseOf(catalogue, settings, entries)?.name ?? catalogue.noneLabel);
}

/**
 * Every catalogue one block of the settings shows, each as the same pair: the
 * row that picks the profile in use, and the entry that manages them.
 * @param ctx - Everything the tree reads from the tab
 * @param section - The block being built
 */
export function profileCatalogues(
	ctx: SettingsDefinitionContext,
	section: ProfileSection,
): SettingGroupItem[] {
	return ctx.profiles
		.filter((catalogue) => catalogue.section === section)
		.flatMap((catalogue) => profileGroups(ctx.settings, catalogue));
}
