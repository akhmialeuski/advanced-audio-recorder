/**
 * The plugin's named profiles, as one model.
 *
 * A glossary, a chapter-guidance prompt, a participant roster, and a
 * post-processing prompt are the same thing four times over: a named entry the
 * user keeps a list of, one of which is in use, holding a body edited as text.
 * They were four stored lists of four different shapes, each with its own
 * module of the same five functions and its own body field name, so every
 * consumer had to know which shape it was addressing and a fifth kind meant a
 * fifth copy of all of it.
 *
 * One shape now: {@link Profile} is `{ id, kind, name, body }`, every profile
 * of every kind lives in a single stored list, and the profile a kind applies
 * is one entry in a map of selections. This module owns the kind-independent
 * half - creating, adding, removing, reordering, finding, and resolving a
 * possibly-stale selection - so a kind is a description
 * ({@link module:settings/profileKinds}) rather than a storage layout of its
 * own.
 * @module settings/profiles
 */

import type { Refusable } from '../utils/refusal';

/**
 * Every kind of profile the plugin stores, as a stored entry names itself.
 *
 * The ids are persisted in data.json, both as a profile's own `kind` and as
 * the keys of the selection map, so a value is renamed only with a migration.
 * Nothing reads the members in order: the catalogues are laid out by the kind
 * declarations in settings/profileKinds, which carry an order of their own.
 */
export const ProfileKindId = {
	/** Named speakers a diarized transcript is relabelled with. */
	Participants: 'participants',
	/** Terms fed to an engine so it spells them the way this vault does. */
	Dictionary: 'dictionary',
	/** The instruction an automatic chapter run is given. */
	ChapterPrompt: 'chapterPrompt',
	/** The instruction the cleanup task is given. */
	LlmCleanup: 'llmCleanup',
	/** The instruction the summary task is given. */
	LlmSummary: 'llmSummary',
	/** The instruction the custom task is given. */
	LlmCustom: 'llmCustom',
	/** The instruction the translation task is given. */
	LlmTranslate: 'llmTranslate',
	/** The instruction a dictated quick note is rewritten with. */
	QuickNote: 'quickNote',
	/** The choices of one transcription run, saved under a name. */
	RunPreset: 'runPreset',
	/** The note template the template task builds the note from. */
	LlmTemplate: 'llmTemplate',
} as const;

/** Which kind of thing a profile holds (derived from {@link ProfileKindId}). */
export type ProfileKindId = (typeof ProfileKindId)[keyof typeof ProfileKindId];

/** One named profile, whatever kind it is. */
export interface Profile {
	/** Stable id (crypto.randomUUID, or a seeded default's fixed id). */
	id: string;
	/** What the profile holds, and so which catalogue shows it. */
	kind: ProfileKindId;
	/** Display name shown in the pickers and on the profile's page. */
	name: string;
	/**
	 * The body as a run reads it: free text for a prompt, one entry per line
	 * for a glossary or a roster. Kept as text whatever a run makes of it, so
	 * the editor, the store, and the migration all address one field. For a
	 * note-backed profile this holds the last text read from `sourcePath`,
	 * kept current by ProfileNoteStore, so every reader stays synchronous and
	 * the cached copy still answers before the first read of a session.
	 */
	body: string;
	/**
	 * Vault path of the note the body is read from. Absent for a profile whose
	 * body is typed into the settings, which is what every profile stored
	 * before this field existed is, so none of them needs a migration.
	 */
	sourcePath?: string;
	/**
	 * For a run preset kept as a template file, the text of that file below
	 * its properties: the note template the preset's runs structure their
	 * transcript with. The file's `aar` property is the preset's options,
	 * which `body` then holds as lines. Present, even empty, only for such a
	 * preset, so it also tells a template file from a note of options; kept
	 * current with the file by ProfileNoteStore, as `body` is.
	 */
	noteTemplate?: string;
	/**
	 * For a note template, the tag a note carries to have it applied, e.g.
	 * `meeting`; absent for none. Kept on the template so a rule and its
	 * template cannot drift apart.
	 */
	routeTag?: string;
	/**
	 * For a note template, the folder whose notes, nested ones included, have
	 * it applied; absent for none.
	 */
	routeFolder?: string;
}

/**
 * The profile each kind applies, by kind. An id that names no stored profile
 * reads as none, so a removed profile needs no cleanup pass over this map.
 */
export type SelectedProfileIds = Record<ProfileKindId, string>;

/**
 * The two settings fields the selection helpers read and write. Structural,
 * so callers pass the full plugin settings without this module depending on
 * the settings schema, which itself builds on the types declared here.
 */
export interface ProfileSettings {
	/** Every stored profile, of every kind. */
	profiles: Profile[];
	/** The profile each kind applies. */
	selectedProfileIds: SelectedProfileIds;
}

/** Name a freshly created profile starts out under, numbered when taken. */
export const NEW_PROFILE_NAME = 'New profile';

/**
 * A selection map with every kind set to none. Built from the kinds
 * themselves, so a kind added to {@link ProfileKindId} starts out unselected
 * without this function being touched.
 */
export function noSelectedProfiles(): SelectedProfileIds {
	return Object.fromEntries(
		Object.values(ProfileKindId).map((kind) => [kind, '']),
	) as SelectedProfileIds;
}

/**
 * Builds a profile with a fresh id. The name is trimmed so a stray-space name
 * cannot masquerade as distinct from a trimmed one.
 * @param kind - Kind the profile belongs to
 * @param name - Display name for the profile
 * @param body - Starting body; empty unless a default is being seeded
 * @returns A new profile with a unique id
 */
export function createProfile(
	kind: ProfileKindId,
	name: string,
	body = '',
): Profile {
	return { id: crypto.randomUUID(), kind, name: name.trim(), body };
}

/**
 * A copy of a profile under a new name and a fresh id: everything the
 * profile holds comes along, whatever fields a kind adds, so a copy is never
 * a different kind of profile than its original. A preset kept as a template
 * file stays one, and a profile read from a note reads the same note. Only
 * the routing rules stay behind: a tag or a folder claims notes for one
 * template, and the original, listed first, keeps the claim.
 * @param profile - The profile to copy
 * @param name - The copy's name
 * @returns The copy
 */
export function copyProfile(profile: Profile, name: string): Profile {
	const { routeTag: _tag, routeFolder: _folder, ...kept } = profile;
	return { ...kept, id: crypto.randomUUID(), name: name.trim() };
}

/**
 * The profiles of one kind, in stored order. The one place a catalogue, a
 * picker, or a resolver turns the single stored list into one kind's list, so
 * all three see the same profiles in the same order.
 * @param profiles - All stored profiles
 * @param kind - Kind to filter to
 * @returns That kind's profiles
 */
export function profilesOfKind(
	profiles: readonly Profile[],
	kind: ProfileKindId,
): Profile[] {
	return profiles.filter((profile) => profile.kind === kind);
}

/** The name a picker typed on the command line uses for "no profile". */
export const NO_PROFILE_NAME = 'none';

/**
 * The profile a typed name selects, matched without regard to case, the way
 * a picker on the command line names one: by the name the dialogs show.
 * @param profiles - All stored profiles
 * @param kind - Kind the profile must be of
 * @param name - The typed name, or {@link NO_PROFILE_NAME}
 * @returns The id to select ('' for none), or the sentence listing the names
 *   that would have been accepted
 */
export function profileIdNamed(
	profiles: readonly Profile[],
	kind: ProfileKindId,
	name: string,
): Refusable<string> {
	const wanted = name.trim().toLowerCase();
	if (wanted === NO_PROFILE_NAME) {
		return { value: '' };
	}
	const ofKind = profilesOfKind(profiles, kind);
	const profile = ofKind.find((p) => p.name.toLowerCase() === wanted);
	return profile
		? { value: profile.id }
		: {
				refusal: `No profile named "${name}". The ones to choose from: ${[
					NO_PROFILE_NAME,
					...ofKind.map((p) => p.name),
				].join(', ')}.`,
			};
}

/**
 * A name no profile in the list holds yet: the base name, or the first
 * numbered variant of it that is free. The settings tree gives every profile a
 * page of its own and the framework addresses a page by its name, so a
 * duplicate would be a page Obsidian cannot tell from another.
 * @param profiles - Profiles the name must be free among
 * @param base - Name to start from
 * @returns A name free within this list
 */
export function freeProfileName(
	profiles: readonly Profile[],
	base: string,
): string {
	const taken = new Set(profiles.map((profile) => profile.name));
	if (!taken.has(base)) {
		return base;
	}
	let suffix = 2;
	while (taken.has(`${base} ${String(suffix)}`)) {
		suffix += 1;
	}
	return `${base} ${String(suffix)}`;
}

/**
 * Appends a profile. A blank or whitespace-only name leaves the list
 * unchanged. Duplicate names are allowed on purpose: identity is the id, so
 * two same-named profiles still resolve to distinct bodies.
 * @param profiles - Current profiles
 * @param profile - The profile to append
 * @returns A new list including the profile (or an unchanged copy)
 */
export function addProfile(
	profiles: readonly Profile[],
	profile: Profile,
): Profile[] {
	if (profile.name === '') {
		return [...profiles];
	}
	return [...profiles, profile];
}

/**
 * Removes the profile with the given id. Returns a copy without it (or an
 * unchanged copy when the id is absent).
 * @param profiles - Current profiles
 * @param id - Id of the profile to remove
 * @returns A new list without the profile
 */
export function removeProfile(
	profiles: readonly Profile[],
	id: string,
): Profile[] {
	return profiles.filter((profile) => profile.id !== id);
}

/**
 * Moves a profile to another position within its own kind. The order is the
 * order that kind's catalogue shows and its picker offers, so it is the user's
 * to arrange; a drop that names a position outside the kind's list, or the
 * position the profile already holds, leaves the order alone rather than
 * inventing one. Only the kind's own slots in the stored list are rewritten,
 * so reordering one catalogue cannot disturb another.
 * @param profiles - All stored profiles
 * @param kind - Kind whose catalogue was reordered
 * @param from - Index within that kind of the profile being moved
 * @param to - Index within that kind it is dropped on
 * @returns A new list in the new order (or an unchanged copy)
 */
export function moveProfile(
	profiles: readonly Profile[],
	kind: ProfileKindId,
	from: number,
	to: number,
): Profile[] {
	// The positions this kind occupies in the stored list. Addressing the move
	// through them is what lets a catalogue be rearranged by its own indices
	// while the entries of every other kind keep their order.
	const slots = profiles.flatMap((profile, index) =>
		profile.kind === kind ? [index] : [],
	);
	const source = slots[from];
	const target = slots[to];
	const reordered = [...profiles];
	if (from === to || source === undefined || target === undefined) {
		return reordered;
	}
	// Spread rather than indexed: the removal is one element by construction,
	// and passing it back as a list needs no check for an element that a
	// resolved slot cannot fail to hold.
	reordered.splice(target, 0, ...reordered.splice(source, 1));
	return reordered;
}

/**
 * Whether a profile reads its text from a note in the vault rather than from
 * the text typed into the settings. The one place that says what "kept as a
 * note" means, so every reader, editor and growth step asks the same question
 * instead of comparing `sourcePath` itself.
 * @param profile - The profile asked about
 * @returns True, with the note's path known, for a note-backed profile
 */
export function isNoteBacked(
	profile: Profile,
): profile is Profile & { sourcePath: string } {
	return profile.sourcePath !== undefined;
}

/**
 * Finds a profile by id.
 * @param profiles - Current profiles
 * @param id - Id to look up
 * @returns The matching profile, or undefined
 */
export function findProfile(
	profiles: readonly Profile[],
	id: string,
): Profile | undefined {
	return profiles.find((profile) => profile.id === id);
}

/**
 * The selection as it should be presented: the stored id when it still names a
 * real profile, otherwise ''. The single guard that makes both "None" and a
 * selection pointing at a removed profile safe, so every picker and every
 * run-time resolver treats a stale id the same way instead of each re-deriving
 * the check.
 * @param profiles - Profiles the id must name one of
 * @param id - The stored selection
 * @returns The id when it resolves, otherwise ''
 */
export function effectiveProfileId(
	profiles: readonly Profile[],
	id: string,
): string {
	return findProfile(profiles, id) ? id : '';
}

/**
 * The profile a kind applies, or undefined when none is selected or the stored
 * id points at a removed profile.
 * @param settings - The active settings
 * @param kind - Kind being resolved
 * @returns The selected profile, or undefined
 */
export function selectedProfile(
	settings: ProfileSettings,
	kind: ProfileKindId,
): Profile | undefined {
	const selected = findProfile(
		settings.profiles,
		settings.selectedProfileIds[kind],
	);
	// A selection pointing at a profile of another kind is a config no editor
	// can produce; reading it as none keeps a hand-edited data.json from
	// feeding a roster to the chapter prompt.
	return selected?.kind === kind ? selected : undefined;
}

/**
 * The id a kind's pickers should show: the stored selection when it resolves,
 * otherwise '' for None.
 * @param settings - The active settings
 * @param kind - Kind being resolved
 * @returns The effective selection
 */
export function selectedProfileId(
	settings: ProfileSettings,
	kind: ProfileKindId,
): string {
	return selectedProfile(settings, kind)?.id ?? '';
}

/**
 * Points a kind at a profile. Writing the map rather than a key per kind is
 * what lets a new kind arrive without a new settings field.
 * @param settings - The settings to update in place
 * @param kind - Kind whose selection changes
 * @param id - Id to select ('' for none)
 */
export function setSelectedProfileId(
	settings: ProfileSettings,
	kind: ProfileKindId,
	id: string,
): void {
	settings.selectedProfileIds = {
		...settings.selectedProfileIds,
		[kind]: id,
	};
}

/**
 * Removes a profile, and moves the kind's selection to the first remaining
 * profile (or to none when the kind is now empty) only when the profile
 * removed was the one in use.
 *
 * Deleting a profile a run does not apply is not a decision about which
 * profile it does apply: moving the selection then would silently change what
 * the next run transcribes, summarizes, or divides with, from a catalogue the
 * user was only tidying up. When the profile in use is the one deleted, some
 * other answer has to be found, and the first of what is left is the one the
 * editor already opens on.
 * @param settings - The settings to update in place
 * @param kind - Kind the profile belongs to
 * @param id - Id of the profile to remove
 */
export function removeAndReselectProfile(
	settings: ProfileSettings,
	kind: ProfileKindId,
	id: string,
): void {
	const wasInUse = selectedProfileId(settings, kind) === id;
	settings.profiles = removeProfile(settings.profiles, id);
	if (wasInUse) {
		setSelectedProfileId(
			settings,
			kind,
			profilesOfKind(settings.profiles, kind)[0]?.id ?? '',
		);
	}
}

/**
 * Why a profile of this kind cannot be called this, or undefined when it can.
 *
 * A profile is a page of the settings tree and the framework addresses a page
 * by its name, so two profiles of one kind sharing a name are two pages
 * Obsidian cannot tell apart. The rule lives here rather than in the editor
 * that happens to ask, because a profile can be created from the settings
 * catalogue and from the speaker rename dialog alike, and a name one of them
 * refuses cannot be a name the other accepts.
 * @param profiles - All stored profiles
 * @param kind - Kind the name would belong to
 * @param id - Id of the profile being named ('' when it is being created)
 * @param name - The name as typed
 * @returns The reason to refuse, or undefined
 */
export function profileNameRejection(
	profiles: readonly Profile[],
	kind: ProfileKindId,
	id: string,
	name: string,
): string | undefined {
	const wanted = name.trim();
	if (wanted === '') {
		return 'Give the profile a name.';
	}
	return profilesOfKind(profiles, kind).some(
		(profile) => profile.id !== id && profile.name === wanted,
	)
		? 'Another profile already uses this name.'
		: undefined;
}
