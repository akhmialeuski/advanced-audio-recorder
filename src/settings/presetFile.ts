/**
 * A transcription preset kept as a template file.
 *
 * A preset of options names a note template among the template profiles, and
 * the two are edited in two places: a daily sync of one team needs its engine,
 * its roster and its dictionary as much as it needs the sections of its note,
 * and changing one without the other is how they drift. A template file holds
 * both. It is a Markdown note like any other template, edited in the vault,
 * whose properties read, for example:
 *
 *     aar:
 *       engine: deepgram
 *       language: en
 *       diarize: true
 *       participants: Platform team
 *     tags: [meeting/daily]
 *
 * and whose text below them is a note template:
 *
 *     # {{title}}
 *
 *     {{#part "summary" format="bullets" max=3}}...{{/part}}
 *
 * Its `aar` property is the preset's options, named as the transcribe command
 * and a preset of options name them, and read by the same table, so a value
 * means the same and a wrong one is refused in the same words. Its text below
 * the properties is the note template the run structures its transcript
 * with. The other properties are the file's own and the run leaves them be.
 *
 * The plugin keeps the file's options as the preset's `body`, one option to a
 * line, so every reader of a preset reads a template file as it reads any
 * other; and the text as `noteTemplate`, which a run lays over the settings
 * as a note template of its own (see {@link presetTemplateProfile}).
 * @module settings/presetFile
 */

import { getFrontMatterInfo, parseYaml } from 'obsidian';
import { switchWord } from '../obsidian/cliArgs';
import { errorMessage } from '../errors';
import { isNoteBacked, type Profile, ProfileKindId } from './profiles';

/** The property of a template file that holds the preset's options. */
export const PRESET_FILE_PROPERTY = 'aar';

/** What a template file holds, read for a preset. */
export interface PresetFileText {
	/** The options of its `aar` property, one `name: value` to a line. */
	readonly options: string;
	/** Its text below the properties: the note template. */
	readonly template: string;
}

/**
 * Text as one line: a preset states one option to a line, so a value YAML
 * folded over several lines, or a parser's message with its code frame, is
 * read as one.
 * @param text - The text
 */
function oneLine(text: string): string {
	return text.trim().replace(/\s*\n\s*/g, ' ');
}

/** What every line that reports a problem of a template file opens with. */
const FILE_PROBLEM = 'The template file';

/**
 * A problem of a template file, as a line of its preset. Named after the
 * `aar` property, which no run takes, it is refused wherever the preset is
 * read, and refused in its own words (see {@link templateFileProblem}).
 * @param sentence - What is wrong, opening with {@link FILE_PROBLEM}
 */
function problemLine(sentence: string): string {
	return `${PRESET_FILE_PROPERTY}: ${oneLine(sentence)}`;
}

/**
 * The problem a line of a preset reports about its template file, or null
 * for a line that reports none.
 * @param raw - The line
 */
export function templateFileProblem(raw: string): string | null {
	const mark = `${PRESET_FILE_PROPERTY}: ${FILE_PROBLEM}`;
	const line = raw.trim();
	return line.startsWith(mark)
		? line.slice(PRESET_FILE_PROPERTY.length + 1).trim()
		: null;
}

/**
 * One value of the `aar` property, as a line of a preset writes it. YAML
 * reads `true` as a switch and `pl, uk` or a list as several languages, and
 * each is written the way the transcribe command takes it.
 * @param value - The value as YAML read it
 */
function optionValue(value: unknown): string {
	if (typeof value === 'boolean') {
		return switchWord(value);
	}
	if (Array.isArray(value)) {
		return value.map(optionValue).join(', ');
	}
	if (value === null || value === undefined) {
		return '';
	}
	// A number reads as its digits. A nested map is no value of any option;
	// written out, it is refused by the option it was given to, in the words
	// that option refuses with.
	return oneLine(typeof value === 'string' ? value : JSON.stringify(value));
}

/**
 * The properties of a template file, or a line saying why they could not be
 * read. The line names the property as an option no run has, so the preset
 * is refused with it, rather than run on the settings as if it set nothing.
 * @param frontmatter - The YAML between the fences, without them
 */
function properties(frontmatter: string): Record<string, unknown> | string {
	try {
		const read: unknown =
			frontmatter.trim() === '' ? {} : parseYaml(frontmatter);
		return typeof read === 'object' && read !== null && !Array.isArray(read)
			? (read as Record<string, unknown>)
			: {};
	} catch (error) {
		return problemLine(
			`${FILE_PROBLEM}'s properties are not valid YAML: ${errorMessage(error)}`,
		);
	}
}

/**
 * The options of the `aar` property as a preset's lines.
 * @param frontmatter - The YAML between the fences
 */
function optionLines(frontmatter: string): string {
	const read = properties(frontmatter);
	if (typeof read === 'string') {
		return read;
	}
	const options: unknown = read[PRESET_FILE_PROPERTY];
	if (options === undefined || options === null) {
		return '';
	}
	if (typeof options !== 'object' || Array.isArray(options)) {
		return problemLine(
			`${FILE_PROBLEM}'s ${PRESET_FILE_PROPERTY} property holds "${optionValue(options)}". Write each option as a key under it, such as engine: deepgram.`,
		);
	}
	return Object.entries(options as Record<string, unknown>)
		.map(([param, value]) => `${param}: ${optionValue(value)}`.trimEnd())
		.join('\n');
}

/**
 * The text of a note below its properties. The properties describe the file
 * (its tags, its aliases) and are no part of the glossary, prompt or note
 * template under them. What a note-backed profile reads, and what an append
 * to its note is weighed against, so both are cut here.
 * @param content - The note as stored
 */
export function noteBody(content: string): string {
	return content.slice(getFrontMatterInfo(content).contentStart);
}

/**
 * Reads a template file for its preset.
 * @param content - The file as stored
 * @returns The options and the note template it holds
 */
export function presetFileText(content: string): PresetFileText {
	const info = getFrontMatterInfo(content);
	return {
		options: info.exists ? optionLines(info.frontmatter) : '',
		template: noteBody(content),
	};
}

/**
 * Whether a profile is a preset kept as a template file: one with the file
 * picked. A preset switched to a template file with none picked yet is still
 * one of options, and runs and shows as one.
 * @param profile - The profile
 */
export function isTemplateFile(
	profile: Profile | undefined,
): profile is Profile & { noteTemplate: string; sourcePath: string } {
	return (
		profile?.kind === ProfileKindId.RunPreset &&
		profile.noteTemplate !== undefined &&
		isNoteBacked(profile)
	);
}

/** What separates a preset's id from the mark of the template it carries. */
const TEMPLATE_MARK = '#template';

/**
 * Id of the note template a preset's template file carries for a run. Made
 * from the preset's, so a run tells it from every stored template, and from
 * the one another preset carries.
 * @param presetId - The preset's id
 */
export function presetTemplateId(presetId: string): string {
	return `${presetId}${TEMPLATE_MARK}`;
}

/**
 * The note template a preset's template file carries, as a profile a run can
 * pick, or null for a preset that carries none: one of options, or a file
 * with nothing below its properties, which sets the options alone.
 *
 * It is no stored profile. A run that picks the preset is given it, so the
 * template pass, its estimate, Templater and the check read it as they read
 * any template; and because it names the file, the run reads the file again
 * as it starts, as it reads every note-backed profile.
 * @param preset - The preset
 */
export function presetTemplateProfile(preset: Profile): Profile | null {
	if (!isTemplateFile(preset) || preset.noteTemplate.trim() === '') {
		return null;
	}
	return {
		id: presetTemplateId(preset.id),
		kind: ProfileKindId.LlmTemplate,
		name: preset.name,
		body: preset.noteTemplate,
		sourcePath: preset.sourcePath,
	};
}

/**
 * Whether a template is one a preset's template file carries for a run.
 * @param templateId - The template's id
 */
export function isPresetTemplateId(templateId: string): boolean {
	return templateId.endsWith(TEMPLATE_MARK);
}

/**
 * The stored profiles with the templates a run's preset files carry, for a
 * run that reads the stored ones again after saving one, so the template the
 * run was given stays with it.
 * @param stored - The plugin's profiles as they stand
 * @param run - The profiles of the run
 */
export function withCarriedTemplates(
	stored: readonly Profile[],
	run: readonly Profile[],
): Profile[] {
	return [
		...stored,
		...run.filter((profile) => isPresetTemplateId(profile.id)),
	];
}

/**
 * The text a note-backed profile takes from its note: the note below its
 * properties for any profile, and for a preset kept as a template file its
 * options and its note template.
 * @param profile - The profile the note belongs to
 * @param content - The note as stored
 * @returns The fields to write into the profile
 */
export function noteFields(
	profile: Profile,
	content: string,
): Pick<Profile, 'body' | 'noteTemplate'> {
	if (isTemplateFile(profile)) {
		const file = presetFileText(content);
		return { body: file.options, noteTemplate: file.template };
	}
	return { body: noteBody(content) };
}
