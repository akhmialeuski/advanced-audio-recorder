/**
 * Adds terms to a dictionary profile: to the note it is read from when it is
 * kept in one, else to the text typed for it.
 *
 * A dictionary kept in a note grows in the note, as a roster kept in a note
 * does: the profile's body is only the text last read from there, so a term
 * added to the body alone would be gone with the next read.
 * @module settings/dictionaryGrowth
 */

import type { App } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { errorMessage } from '../errors';
import { appendTermsToNote } from './ProfileNoteStore';
import { ProfileTextSource } from './ProfileTextSource';
import { addTermsToProfile, newDictionaryTerms } from './profileResolution';
import { findProfile, ProfileKindId, type Profile } from './profiles';
import type { AudioRecorderSettings } from './settingsSchema';

/**
 * Where a dictionary profile is kept, and how a change to it is saved: the
 * plugin itself, whose settings are the live ones and not a run's copy.
 */
export interface DictionaryStore {
	readonly app: App;
	readonly settings: AudioRecorderSettings;
	saveSettings(): Promise<void>;
	/**
	 * Draws the settings tab again, so a profile's page that is open shows
	 * the grown text: its text area stores its whole value on every
	 * keystroke, and one still holding the old text would erase the terms.
	 */
	redrawSettings(): void;
}

/**
 * The sentence counting the terms added.
 * @param count - How many were added
 * @param name - The profile's name
 */
function addedText(count: number, name: string): string {
	return count === 0
		? `Dictionary profile "${name}" already holds every term picked.`
		: `Added ${count} ${count === 1 ? 'term' : 'terms'} to dictionary profile "${name}".`;
}

/**
 * Adds the terms to the dictionary profile, skipping the ones it holds.
 * @param store - The settings and the vault
 * @param profileId - Id of the dictionary profile
 * @param terms - Terms to add
 * @returns What to tell the user
 */
export async function addTermsToDictionary(
	store: DictionaryStore,
	profileId: string,
	terms: readonly string[],
): Promise<string> {
	const { settings } = store;
	const target = findProfile(settings.profiles, profileId);
	if (target?.kind !== ProfileKindId.Dictionary) {
		return 'That dictionary profile no longer exists, so no term was added.';
	}
	if (target.sourcePath !== undefined) {
		return addTermsToNote(store, target, target.sourcePath, terms);
	}
	const grown = addTermsToProfile(settings.profiles, profileId, terms);
	if (!grown) {
		return addedText(0, target.name);
	}
	// The live settings hold the terms from here on: the next run uses them,
	// and the next save of any setting stores them. A failed save is reported
	// as that, never as terms that were not added. The tab is drawn again
	// before the save, so a failed save cannot leave the old text on screen.
	settings.profiles = grown;
	store.redrawSettings();
	try {
		await store.saveSettings();
	} catch (error) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Failed to save profile ${target.name}:`,
			error,
		);
		return `The terms are in dictionary profile "${target.name}", but the settings could not be saved: ${errorMessage(error)}`;
	}
	return addedText(
		newDictionaryTerms(target.body, terms).length,
		target.name,
	);
}

/**
 * Adds the terms to the note a dictionary profile is read from.
 * @param store - The settings and the vault
 * @param target - The dictionary profile
 * @param sourcePath - The note it is read from
 * @param terms - Terms to add
 * @returns What to tell the user
 */
async function addTermsToNote(
	store: DictionaryStore,
	target: Profile,
	sourcePath: string,
	terms: readonly string[],
): Promise<string> {
	const profileText = new ProfileTextSource(store.app.vault);
	const note = profileText.note(target);
	if (!note) {
		return `${profileText.missingNote(target.name, sourcePath)}, so no term was added.`;
	}
	try {
		return addedText(
			await appendTermsToNote(store.app.vault, note, terms),
			target.name,
		);
	} catch (error) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Failed to add terms to profile ${target.name}:`,
			error,
		);
		return `The terms were not added to dictionary profile "${target.name}": ${errorMessage(error)}`;
	}
}
