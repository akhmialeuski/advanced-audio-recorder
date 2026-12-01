/**
 * The Templater commands of a note template, run before anything else reads
 * the template.
 *
 * They run on the template the user wrote and on nothing else: run on the
 * assembled note instead, they would also run whatever `<% %>` a model wrote
 * or a speaker said, which is JavaScript from text nobody chose to trust.
 * Their output then goes through the parts and variables like the rest of
 * the template, so a command can write `{{#part}}` blocks or decide which
 * ones the note has.
 *
 * The step runs before a run captures anything from its note or its
 * template: a command can rename or move the note, and can write parts that
 * name prompt profiles the template as typed did not, so the note's path and
 * the prompts are taken from what the commands left.
 * @module transcription/templaterStep
 */

import { type App, Notice } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { runTemplater, TemplaterOutcome } from '../obsidian/templater';
import {
	type ProfileNotesRead,
	readProfileNotes,
} from '../settings/ProfileNoteStore';
import {
	type Profile,
	ProfileKindId,
	selectedProfile,
} from '../settings/profiles';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { templatePartProfiles, templateProfileIds } from './templatePass';

/**
 * What the user is told when the commands of a template were left as typed,
 * by how running them went; an outcome not listed needs no word.
 */
const LEFT_AS_TYPED: Partial<
	Record<TemplaterOutcome, (templateName: string, error?: string) => string>
> = {
	[TemplaterOutcome.NoNote]: (templateName) =>
		`The note template "${templateName}" has Templater commands, and they run only for a recording in a note, so they were left as they are.`,
	[TemplaterOutcome.Missing]: (templateName) =>
		`The note template "${templateName}" has Templater commands, and Templater is not installed or enabled, so they were left as they are.`,
	[TemplaterOutcome.Failed]: (templateName, error) =>
		`Templater could not run the commands of the note template "${templateName}" (${error ?? 'unknown error'}), so they were left as they are.`,
};

/**
 * The path of the recording's note at the moment it is read; '' for a
 * recording in no note.
 *
 * A function rather than a path, because the commands may still be moving
 * the note when Templater settles: Templater starts every command and awaits
 * them together, so one that fails leaves a rename running, and a `<%* %>`
 * command that does not await its rename leaves it running too. Obsidian
 * changes the file's path only once the rename is done, so each use reads
 * it again.
 */
export type NotePathNow = () => string;

/** A template after its Templater commands ran, and where its note is. */
export interface TemplaterCommandsRun {
	/** The template's text, its commands run or left as typed. */
	readonly template: string;
	/** The recording's note, which the commands may rename or move. */
	readonly notePath: NotePathNow;
}

/**
 * The template with its Templater commands run, `tp.file` being the note the
 * recording is in. A recording in no note has no note for them to run for,
 * so they are left as typed, as are commands that could not run, and the
 * user is told why.
 * @param app - Obsidian App
 * @param notePath - The recording's note; '' for none
 * @param template - The template's text and name
 * @returns The text, and the note's path wherever the commands move it
 */
export async function withTemplaterCommandsRun(
	app: App,
	notePath: string,
	template: Pick<Profile, 'name' | 'body'>,
): Promise<TemplaterCommandsRun> {
	const note = notePath ? app.vault.getFileByPath(notePath) : null;
	const result = await runTemplater(app, template.body, note);
	if (result.outcome === TemplaterOutcome.Failed) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Templater failed on "${template.name}":`,
			result.error,
		);
	}
	const leftAsTyped = LEFT_AS_TYPED[result.outcome];
	if (leftAsTyped) {
		new Notice(leftAsTyped(template.name, result.error));
	}
	// Obsidian keeps the same file through a rename or a move, so its path
	// is where the note is at each read, including after a rename that was
	// still running when Templater settled.
	return { template: result.text, notePath: () => note?.path ?? notePath };
}

/** A run's settings after its template's Templater commands ran. */
export interface TemplaterRunSettings extends ProfileNotesRead {
	/** The recording's note, which the commands may rename or move. */
	readonly notePath: NotePathNow;
	/**
	 * The prompt profiles that only the commands' output names, whose notes
	 * were read after the commands ran.
	 */
	readonly added: readonly Profile[];
}

/**
 * The settings with the selected template's body replaced by its text after
 * Templater.
 * @param settings - The run's settings
 * @param id - The selected template's id
 * @param body - Its text after Templater
 */
function withTemplateBody(
	settings: AudioRecorderSettings,
	id: string,
	body: string,
): AudioRecorderSettings {
	return {
		...settings,
		profiles: settings.profiles.map((profile) =>
			profile.id === id ? { ...profile, body } : profile,
		),
	};
}

/**
 * Runs the Templater commands of the run's selected note template, before
 * the run takes anything from its note or its template. The settings come
 * back with the template's body as the commands left it, and the notes of
 * the prompt profiles only their output names read now; the notes the run
 * read already keep the text it started with.
 * @param app - Obsidian App
 * @param read - The run's settings, with the notes it read as it started
 * @param notePath - The recording's note; '' for none
 * @returns The settings to run on, and where the note is now
 */
export async function runTemplateCommands(
	app: App,
	read: ProfileNotesRead,
	notePath: string,
): Promise<TemplaterRunSettings> {
	const template = selectedProfile(read.settings, ProfileKindId.LlmTemplate);
	if (!template) {
		return { ...read, notePath: () => notePath, added: [] };
	}
	const run = await withTemplaterCommandsRun(app, notePath, template);
	const settings = withTemplateBody(read.settings, template.id, run.template);
	const known = new Set(templateProfileIds(read.settings));
	const added = templatePartProfiles(settings).filter(
		(profile) => !known.has(profile.id),
	);
	if (added.length === 0) {
		return { settings, unread: read.unread, notePath: run.notePath, added };
	}
	const again = await readProfileNotes(
		app,
		settings,
		added.map((profile) => profile.id),
	);
	return {
		settings: again.settings,
		unread: new Set([...read.unread, ...again.unread]),
		notePath: run.notePath,
		added: templatePartProfiles(again.settings).filter(
			(profile) => !known.has(profile.id),
		),
	};
}
