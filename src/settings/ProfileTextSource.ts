/**
 * Where the text a profile applies comes from, and how every screen says so.
 *
 * A profile's text is typed into the settings or read from a note, and a note
 * can go missing. Which of these holds decides what a run applies, so the
 * profile page, its catalogue entry, the picker of the profile in use, the
 * dialogs that pick a profile, and the notices a run or a rename gives all
 * state it. They state it through this class: the choice between typed text
 * and a note, the note lookup, and the wording live here, so no screen can
 * name the same source differently.
 * @module settings/ProfileTextSource
 */

import type { TFile, Vault } from 'obsidian';
import type { AudioRecorderSettings } from './settingsSchema';
import { selectedProfile, type Profile, ProfileKindId } from './profiles';
import { PROFILE_KINDS } from './profileKinds';
import { isTemplateFile } from './presetFile';

/**
 * Where a profile's text can be chosen to come from. The chosen value is not
 * stored as such: a bound note path is what a note-backed profile holds. The
 * keys are declared in the order the Source row offers them, which is the
 * order {@link ProfileTextSource.CHOICES} repeats.
 */
export const ProfileTextChoice = {
	/** The text typed on the profile's own page. */
	Typed: 'typed',
	/** The text of a note in the vault, read on every run. */
	Note: 'note',
	/**
	 * For a run preset only: a template file, whose `aar` property is the
	 * preset's options and whose text is its note template.
	 */
	TemplateFile: 'templateFile',
} as const;

/** One text source a page offers (derived from {@link ProfileTextChoice}). */
export type ProfileTextChoice =
	(typeof ProfileTextChoice)[keyof typeof ProfileTextChoice];

/**
 * The states that leave a note-backed profile on the text last read from its
 * note. The keys are declared in the order a notice names them, which is the
 * order `Object.values` hands them back in.
 */
const LostNoteOrigin = {
	/** The note is gone from the vault. */
	MissingNote: 'missingNote',
	/** The note is there and could not be read. */
	UnreadNote: 'unreadNote',
} as const;

/** One lost-note state (derived from {@link LostNoteOrigin}). */
type LostNoteOrigin = (typeof LostNoteOrigin)[keyof typeof LostNoteOrigin];

/**
 * Where the text a profile applies comes from now. A lost note is a state a
 * note-backed profile falls into rather than a choice, which is why it is an
 * origin and not a {@link ProfileTextChoice}.
 */
export type ProfileTextOrigin = ProfileTextChoice | LostNoteOrigin;

/** What picking a note asks before the note takes the place of typed text. */
export interface TypedTextQuestion {
	/** Title of the dialog asking. */
	readonly title: string;
	/** What becomes of the typed text. */
	readonly message: string;
	/** Label of the button that goes ahead. */
	readonly confirmText: string;
	/** Whether going ahead writes the typed text into the note first. */
	readonly moveIntoNote: boolean;
}

/** How a catalogue entry names each origin, worded to follow another part. */
const ORIGIN_SUMMARY: Record<ProfileTextOrigin, string> = {
	[ProfileTextChoice.Typed]: 'typed text',
	[ProfileTextChoice.Note]: 'note',
	[ProfileTextChoice.TemplateFile]: 'template file',
	[LostNoteOrigin.MissingNote]: 'note missing',
	[LostNoteOrigin.UnreadNote]: 'note unreadable',
};

/** What a line or a notice says became of a lost note, for one and for several. */
const LOST_NOTE_STATE: Record<
	LostNoteOrigin,
	{ readonly one: string; readonly many: string }
> = {
	[LostNoteOrigin.MissingNote]: { one: 'is missing', many: 'are missing' },
	[LostNoteOrigin.UnreadNote]: {
		one: 'could not be read',
		many: 'could not be read',
	},
};

/** Says where the text of a profile comes from, in one wording for all. */
export class ProfileTextSource {
	/** The label of each choice, as the Source row offers it. */
	static readonly CHOICES: Readonly<
		Partial<Record<ProfileTextChoice, string>>
	> = {
		[ProfileTextChoice.Typed]: 'Typed text',
		[ProfileTextChoice.Note]: 'Note',
	};

	/**
	 * The choices the Source row of a kind offers: a run preset may also be
	 * a template file, which holds a note template beside its options.
	 * @param kind - The kind of the profile whose page it is
	 * @returns Each choice with its label, in the order the row offers them
	 */
	static choicesFor(
		kind: ProfileKindId,
	): Readonly<Partial<Record<ProfileTextChoice, string>>> {
		return kind === ProfileKindId.RunPreset
			? {
					...ProfileTextSource.CHOICES,
					[ProfileTextChoice.TemplateFile]: 'Template file',
				}
			: ProfileTextSource.CHOICES;
	}

	/**
	 * Profiles switched to a note that is not picked yet. Nothing is stored for
	 * them until a note is, so this belongs to the screen asking, and a fresh
	 * instance, or {@link ProfileTextSource.forgetChoices}, starts without it.
	 */
	private readonly awaitingNote = new Set<string>();

	/**
	 * @param vault - The vault a profile's note is looked up in
	 * @param unread - Ids of profiles whose note is in the vault and could not
	 *   be read by the run or the screen this instance speaks for. Only the one
	 *   that read the notes knows them, so every other instance has none.
	 */
	constructor(
		private readonly vault: Vault,
		private readonly unread: ReadonlySet<string> = new Set(),
	) {}

	/**
	 * A description followed by a status on a line of its own. The own line is
	 * what makes the status read as the state of the choice rather than as more
	 * explanation of the row. Either part may be empty, and then the other is
	 * returned as the plain text it is.
	 *
	 * Static because the settings tree holds the status of an entry already and
	 * no vault to describe it with.
	 * @param desc - What the row is for
	 * @param status - The state the row's choice is in, or ''
	 * @returns The description to hand to the row
	 */
	static withStatus(desc: string, status: string): string | DocumentFragment {
		if (desc === '' || status === '') {
			return desc === '' ? status : desc;
		}
		return createFragment((fragment) => {
			fragment.append(desc, createDiv({ text: status }));
		});
	}

	/**
	 * The note a profile's text is read from, looked up at the moment of asking,
	 * so a note deleted since its last read is gone at once.
	 * @param profile - The profile being asked about
	 * @returns The note, or null for typed text and for a note that is missing
	 */
	note(profile: Profile): TFile | null {
		return profile.sourcePath === undefined
			? null
			: this.vault.getFileByPath(profile.sourcePath);
	}

	/**
	 * Where a profile's text comes from now.
	 * @param profile - The profile being asked about
	 * @returns The origin of the text a run would apply
	 */
	origin(profile: Profile): ProfileTextOrigin {
		if (profile.sourcePath === undefined) {
			return ProfileTextChoice.Typed;
		}
		if (this.note(profile) === null) {
			return LostNoteOrigin.MissingNote;
		}
		if (this.unread.has(profile.id)) {
			return LostNoteOrigin.UnreadNote;
		}
		return isTemplateFile(profile)
			? ProfileTextChoice.TemplateFile
			: ProfileTextChoice.Note;
	}

	/**
	 * What a profile's Source row shows as chosen: a note when one is bound or
	 * when the row was switched to one that is not picked yet.
	 * @param profile - The profile whose page is asked about
	 * @returns The choice the page is set to
	 */
	choice(profile: Profile): ProfileTextChoice {
		if (isTemplateFile(profile)) {
			return ProfileTextChoice.TemplateFile;
		}
		return profile.sourcePath !== undefined ||
			this.awaitingNote.has(profile.id)
			? ProfileTextChoice.Note
			: ProfileTextChoice.Typed;
	}

	/**
	 * Sets a profile's Source row. Choosing a note stores nothing until a note
	 * is picked; choosing typed text detaches a bound note and leaves the text
	 * last read from it as the body, editable on the page.
	 *
	 * A preset made a template file, or one made a note of options again, is
	 * marked so at once and loses its note: one file is read for other fields
	 * than the other, so the file is picked anew, and the options the preset
	 * holds stay in force until it is.
	 * @param profile - The profile whose row was set
	 * @param choice - What the row was set to
	 * @returns Whether stored settings changed and have to be saved
	 */
	choose(profile: Profile, choice: ProfileTextChoice): boolean {
		const wasFile = isTemplateFile(profile);
		if ((choice === ProfileTextChoice.TemplateFile) !== wasFile) {
			return this.chooseFileKind(profile, choice);
		}
		if (choice !== ProfileTextChoice.Typed) {
			if (profile.sourcePath === undefined) {
				this.awaitingNote.add(profile.id);
			}
			return false;
		}
		this.awaitingNote.delete(profile.id);
		if (profile.sourcePath === undefined) {
			return false;
		}
		delete profile.sourcePath;
		return true;
	}

	/**
	 * Moves a preset into or out of being a template file.
	 * @param profile - The profile whose row was set
	 * @param choice - What the row was set to
	 * @returns That stored settings changed
	 */
	private chooseFileKind(profile: Profile, choice: ProfileTextChoice): true {
		delete profile.sourcePath;
		if (choice === ProfileTextChoice.TemplateFile) {
			profile.noteTemplate = '';
		} else {
			delete profile.noteTemplate;
		}
		if (choice === ProfileTextChoice.Typed) {
			this.awaitingNote.delete(profile.id);
		} else {
			this.awaitingNote.add(profile.id);
		}
		return true;
	}

	/**
	 * Points a profile at the note its Note row names. An empty row detaches
	 * the note, keeping its last text as the body, and leaves the choice on a
	 * note, because emptying the field is not choosing typed text.
	 * @param profile - The profile whose row was edited
	 * @param path - The note's vault path, or '' when the row was emptied
	 */
	bindNote(profile: Profile, path: string): void {
		if (path === '') {
			delete profile.sourcePath;
			this.awaitingNote.add(profile.id);
			return;
		}
		profile.sourcePath = path;
		this.awaitingNote.delete(profile.id);
	}

	/**
	 * What to ask before a profile is pointed at a note whose text would take
	 * the place of the text typed for it. Once the note is read into the body,
	 * the typed text exists nowhere else. A blank note can take that text, so
	 * going ahead moves it there; any other note replaces it. Nothing is asked
	 * for a profile already read from a note, whose text lives in that note,
	 * nor when the note holds the typed text already.
	 * @param profile - The profile whose Note row names the note
	 * @param path - The note's vault path
	 * @param noteText - The note's text below its frontmatter, as it stands now
	 * @returns The question, or null when no typed text would be lost
	 */
	typedTextQuestion(
		profile: Profile,
		path: string,
		noteText: string,
	): TypedTextQuestion | null {
		const typed = profile.body.trim();
		const held = noteText.trim();
		// A template file holds the options in its properties and a note
		// template as its text, so the typed options have no place in its
		// text: the file's take theirs, as the page says.
		if (
			profile.sourcePath !== undefined ||
			isTemplateFile(profile) ||
			typed === '' ||
			held === typed
		) {
			return null;
		}
		if (held === '') {
			return {
				title: 'Move the typed text into the note?',
				message: `${path} is empty. The text typed for profile "${profile.name}" is added to it, and the profile reads its text from there.`,
				confirmText: 'Move text',
				moveIntoNote: true,
			};
		}
		return {
			title: 'Replace the typed text?',
			message: `Profile "${profile.name}" reads its text from ${path}, and the text typed for it is lost. To keep that text, choose Typed text, copy it into the note, and pick the note again.`,
			confirmText: 'Use the note',
			moveIntoNote: false,
		};
	}

	/** Drops every switch to a note that was never picked. */
	forgetChoices(): void {
		this.awaitingNote.clear();
	}

	/**
	 * The line naming the text a profile applies, e.g. "Uses the text of
	 * Teams/Standup.md." It names where the text comes from and not how much it
	 * holds: a count shown beside the field it counts would lag behind every
	 * keystroke until the page is drawn again.
	 * @param profile - The profile, or undefined for None
	 * @returns The line, or '' when no profile applies
	 */
	status(profile: Profile | undefined): string {
		if (!profile) {
			return '';
		}
		const path = profile.sourcePath ?? '';
		const origin = this.origin(profile);
		switch (origin) {
			case ProfileTextChoice.Typed:
				return this.typedStatus(profile);
			case ProfileTextChoice.Note:
				return `Uses the text of ${path}.`;
			case ProfileTextChoice.TemplateFile:
				return `Uses the options and the note template of ${path}.`;
			case LostNoteOrigin.MissingNote:
			case LostNoteOrigin.UnreadNote:
				return `Uses the text last read from ${path}, which ${LOST_NOTE_STATE[origin].one}.`;
		}
	}

	/**
	 * The line for a profile that applies the text typed for it.
	 * @param profile - The profile
	 */
	private typedStatus(profile: Profile): string {
		if (!this.awaitingNote.has(profile.id)) {
			return 'Uses the text typed in the settings.';
		}
		return isTemplateFile(profile)
			? 'No template file picked yet. Uses the options typed in the settings.'
			: 'No note picked yet. Uses the text typed in the settings.';
	}

	/**
	 * What a catalogue entry says about a profile without being opened, e.g.
	 * "In use, note, 12 names".
	 * @param profile - The profile the entry stands for
	 * @param inUse - Whether it is the profile of its kind a run applies
	 * @returns The entry's line
	 */
	summary(profile: Profile, inUse: boolean): string {
		const line = [
			inUse ? 'in use' : '',
			ORIGIN_SUMMARY[this.origin(profile)],
			PROFILE_KINDS.find((kind) => kind.id === profile.kind)?.summary(
				profile,
			) ?? '',
		]
			.filter((part) => part !== '')
			.join(', ');
		return line.charAt(0).toUpperCase() + line.slice(1);
	}

	/**
	 * A picker's description followed by the status of the profile it picked.
	 * @param desc - What the picker is for
	 * @param profile - The profile picked, or undefined for None
	 * @returns The description to hand to the picker's row
	 */
	describe(
		desc: string,
		profile: Profile | undefined,
	): string | DocumentFragment {
		return ProfileTextSource.withStatus(desc, this.status(profile));
	}

	/**
	 * The clause every notice about a missing note opens with, e.g. 'The note of
	 * profile "Standup" (Teams/Standup.md) is missing'. The caller finishes it
	 * with what that means for the action at hand.
	 * @param name - Name of the profile whose note is gone
	 * @param path - Vault path the profile names
	 * @returns The clause, without closing punctuation
	 */
	missingNote(name: string, path: string): string {
		return this.lostNote(name, path, LostNoteOrigin.MissingNote);
	}

	/**
	 * What a run is told about the profiles it reads whose note is gone or
	 * could not be read.
	 *
	 * Such a profile keeps the text last read from its note: a note deleted,
	 * moved outside Obsidian, not yet delivered by sync, or locked by another
	 * program must not empty a glossary in the middle of a transcription. The
	 * run goes ahead on that text, and this names what it is running on. The
	 * caller names the kinds it reads by the same gates that decide whether it
	 * reads them, so a run is never told about a note it has no use for.
	 * @param settings - The active settings
	 * @param kinds - Kinds whose selected profile the run reads
	 * @param others - Profiles the run reads without selecting them, such as
	 *   the prompt profiles a note template's parts name
	 * @returns The notice text, or null when every note was read
	 */
	lostNotesNotice(
		settings: AudioRecorderSettings,
		kinds: readonly ProfileKindId[],
		others: readonly Profile[] = [],
	): string | null {
		const selected = kinds.flatMap((kind) => {
			const profile = selectedProfile(settings, kind);
			return profile ? [profile] : [];
		});
		const used = [...new Set([...selected, ...others])];
		const sentences = Object.values(LostNoteOrigin).flatMap((origin) => {
			const lost = used.flatMap((profile) => {
				return profile.sourcePath !== undefined &&
					this.origin(profile) === origin
					? [{ name: profile.name, path: profile.sourcePath }]
					: [];
			});
			const [first] = lost;
			if (!first) {
				return [];
			}
			if (lost.length === 1) {
				return [
					`${this.lostNote(first.name, first.path, origin)}, so the text last read from it is used.`,
				];
			}
			const named = lost
				.map(({ name, path }) => `"${name}" (${path})`)
				.join(', ');
			return [
				`The notes of profiles ${named} ${LOST_NOTE_STATE[origin].many}, so the text last read from them is used.`,
			];
		});
		return sentences.length === 0 ? null : sentences.join(' ');
	}

	/**
	 * The clause naming one lost note, e.g. 'The note of profile "Standup"
	 * (Teams/Standup.md) could not be read'.
	 * @param name - Name of the profile whose note is lost
	 * @param path - Vault path the profile names
	 * @param origin - What became of the note
	 * @returns The clause, without closing punctuation
	 */
	private lostNote(
		name: string,
		path: string,
		origin: LostNoteOrigin,
	): string {
		return `The note of profile "${name}" (${path}) ${LOST_NOTE_STATE[origin].one}`;
	}
}
