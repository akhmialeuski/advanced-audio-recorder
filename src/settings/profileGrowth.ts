/**
 * Adds lines to a profile: to the note it is read from when it is kept in
 * one, else to the text typed for it.
 *
 * A profile kept in a note grows in the note: its body is only the text last
 * read from there, so a line added to the body alone would be gone with the
 * next read. A dictionary gains the terms picked after a run, a roster the
 * names applied in the rename dialog, and both go through here, so where the
 * lines go, how a failure is caught and when the settings are saved is one
 * rule for every kind that grows. What each kind says about the outcome stays
 * with it.
 * @module settings/profileGrowth
 */

import type { App, TFile, Vault } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { ProfileTextSource } from './ProfileTextSource';
import {
	findProfile,
	isNoteBacked,
	type Profile,
	type ProfileKindId,
} from './profiles';
import type { AudioRecorderSettings } from './settingsSchema';

/**
 * Where a profile is kept, and how a change to it is saved: the plugin
 * itself, whose settings are the live ones and not a run's copy.
 */
export interface ProfileGrowthStore {
	readonly app: App;
	readonly settings: AudioRecorderSettings;
	saveSettings(): Promise<void>;
	/**
	 * Draws the settings tab again, so a profile's page that is open shows
	 * the grown text: its text area stores its whole value on every
	 * keystroke, and one still holding the old text would erase the lines.
	 */
	redrawSettings(): void;
}

/** How one kind of profile grows. */
export interface ProfileGrowthKind {
	/** The kind that grows this way; a profile of another kind is not grown. */
	readonly kind: ProfileKindId;
	/**
	 * The items a profile's text does not hold yet.
	 * @param body - The profile's text
	 * @param items - The items to add
	 */
	fresh(body: string, items: readonly string[]): string[];
	/**
	 * Appends the items to the note the profile is read from.
	 * @param vault - The vault holding the note
	 * @param note - The note
	 * @param items - The items to add
	 * @returns How many were new
	 */
	appendToNote(
		vault: Vault,
		note: TFile,
		items: readonly string[],
	): Promise<number>;
	/**
	 * The profiles with the items added to the one named, or undefined when
	 * none was new.
	 * @param profiles - Every stored profile
	 * @param id - The profile to grow
	 * @param items - The items to add
	 */
	addToProfiles(
		profiles: readonly Profile[],
		id: string,
		items: readonly string[],
	): Profile[] | undefined;
}

/** How a growth ended. */
export type ProfileGrowth =
	/** No profile of the kind has that id any more. */
	| { readonly status: 'gone' }
	/** The lines are in the profile; `added` of them were new. */
	| {
			readonly status: 'added';
			readonly profile: Profile;
			readonly added: number;
	  }
	/** The note the profile is read from is gone; `reason` says so. */
	| {
			readonly status: 'noteMissing';
			readonly profile: Profile;
			readonly reason: string;
	  }
	/** The note could not be written. */
	| {
			readonly status: 'notWritten';
			readonly profile: Profile;
			readonly error: unknown;
	  }
	/** The live settings hold the lines, but saving them failed. */
	| {
			readonly status: 'notSaved';
			readonly profile: Profile;
			readonly added: number;
			readonly error: unknown;
	  };

/**
 * Adds items to a profile, skipping the ones it holds.
 * @param store - The settings and the vault
 * @param profileId - The profile to grow
 * @param items - The items to add
 * @param way - How a profile of its kind grows
 * @returns How it ended; never throws
 */
export async function growProfile(
	store: ProfileGrowthStore,
	profileId: string,
	items: readonly string[],
	way: ProfileGrowthKind,
): Promise<ProfileGrowth> {
	const profile = findProfile(store.settings.profiles, profileId);
	if (profile?.kind !== way.kind) {
		return { status: 'gone' };
	}
	return !isNoteBacked(profile)
		? growBody(store, profile, items, way)
		: growNote(store, profile, profile.sourcePath, items, way);
}

/**
 * Adds the items to the note a profile is read from.
 * @param store - The settings and the vault
 * @param profile - The profile
 * @param sourcePath - The note it is read from
 * @param items - The items to add
 * @param way - How a profile of its kind grows
 */
async function growNote(
	store: ProfileGrowthStore,
	profile: Profile,
	sourcePath: string,
	items: readonly string[],
	way: ProfileGrowthKind,
): Promise<ProfileGrowth> {
	const profileText = new ProfileTextSource(store.app.vault);
	const note = profileText.note(profile);
	if (!note) {
		return {
			status: 'noteMissing',
			profile,
			reason: profileText.missingNote(profile.name, sourcePath),
		};
	}
	try {
		const added = await way.appendToNote(store.app.vault, note, items);
		return { status: 'added', profile, added };
	} catch (error) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Failed to add to profile ${profile.name}:`,
			error,
		);
		return { status: 'notWritten', profile, error };
	}
}

/**
 * Adds the items to the text typed for a profile, and saves the settings.
 * @param store - The settings and the vault
 * @param profile - The profile
 * @param items - The items to add
 * @param way - How a profile of its kind grows
 */
async function growBody(
	store: ProfileGrowthStore,
	profile: Profile,
	items: readonly string[],
	way: ProfileGrowthKind,
): Promise<ProfileGrowth> {
	const added = way.fresh(profile.body, items).length;
	const grown = way.addToProfiles(store.settings.profiles, profile.id, items);
	if (!grown) {
		return { status: 'added', profile, added: 0 };
	}
	// The live settings hold the lines from here on: the next run uses them,
	// and the next save of any setting stores them. A failed save is reported
	// as that, never as lines that were not added. The tab is drawn again
	// before the save, so a failed save cannot leave the old text on screen.
	store.settings.profiles = grown;
	store.redrawSettings();
	try {
		await store.saveSettings();
	} catch (error) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Failed to save profile ${profile.name}:`,
			error,
		);
		return { status: 'notSaved', profile, added, error };
	}
	return { status: 'added', profile, added };
}
