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
 * @module transcription/templaterStep
 */

import { Notice } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { runTemplater, TemplaterOutcome } from '../obsidian/templater';
import type { RunFactsSource } from './runFacts';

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
 * The template with its Templater commands run, `tp.file` being the note the
 * recording is in. A recording in no note has no note for them to run for,
 * so they are left as typed, as are commands that could not run, and the
 * user is told why.
 * @param source - The run: the app and the recording's note
 * @param template - The template's text
 * @param templateName - The template's name, for what the user is told
 */
export async function withTemplaterCommandsRun(
	source: RunFactsSource,
	template: string,
	templateName: string,
): Promise<string> {
	const { app, notePath } = source;
	const note = notePath ? app.vault.getFileByPath(notePath) : null;
	const result = await runTemplater(app, template, note);
	if (result.outcome === TemplaterOutcome.Failed) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Templater failed on "${templateName}":`,
			result.error,
		);
	}
	const leftAsTyped = LEFT_AS_TYPED[result.outcome];
	if (leftAsTyped) {
		new Notice(leftAsTyped(templateName, result.error));
	}
	return result.text;
}
