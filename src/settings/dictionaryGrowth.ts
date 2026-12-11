/**
 * Adds terms to a dictionary profile: to the note it is read from when it is
 * kept in one, else to the text typed for it, as {@link growProfile} grows
 * every profile.
 * @module settings/dictionaryGrowth
 */

import { errorMessage } from '../errors';
import { appendTermsToNote } from './ProfileNoteStore';
import {
	growProfile,
	type ProfileGrowthKind,
	type ProfileGrowthStore,
} from './profileGrowth';
import { addTermsToProfile, newDictionaryTerms } from './profileResolution';
import { ProfileKindId } from './profiles';

/** Where a dictionary profile is kept, and how a change to it is saved. */
export type DictionaryStore = ProfileGrowthStore;

/** How a dictionary grows: by terms it does not hold in any case. */
export const DICTIONARY_GROWTH: ProfileGrowthKind = {
	kind: ProfileKindId.Dictionary,
	fresh: newDictionaryTerms,
	appendToNote: appendTermsToNote,
	addToProfiles: addTermsToProfile,
};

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
	const grown = await growProfile(store, profileId, terms, DICTIONARY_GROWTH);
	switch (grown.status) {
		case 'gone':
			return 'That dictionary profile no longer exists, so no term was added.';
		case 'noteMissing':
			return `${grown.reason}, so no term was added.`;
		case 'notWritten':
			return `The terms were not added to dictionary profile "${grown.profile.name}": ${errorMessage(grown.error)}`;
		case 'notSaved':
			return `The terms are in dictionary profile "${grown.profile.name}", but the settings could not be saved: ${errorMessage(grown.error)}`;
		case 'added':
			return addedText(grown.added, grown.profile.name);
	}
}
