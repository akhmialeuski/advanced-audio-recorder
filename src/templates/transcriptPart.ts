/**
 * Where a note template writes the transcript, and how.
 *
 * `{{transcript}}` writes the transcript the way the note writes it anyway.
 * Its settings change that for this template only: `timestamps=false` or
 * `speakers=false` leave them out, and `callout="quote"` puts the whole
 * transcript in a callout, `folded=true` closed, so a long meeting does not
 * push the summary off the screen. `{{#each turns}}` repeats a block of the
 * template's own for every speaker turn instead.
 * @module templates/transcriptPart
 */

import type { HelperDelegate, HelperOptions } from 'handlebars';
import { CALLOUT_SETTINGS, inCallout } from './calloutSettings';
import {
	type PartSetting,
	acceptedSettings,
	booleanSetting,
	headingLevelSetting,
} from './partSettings';
import type { TemplateCatalog } from './templateCatalog';
import type { TemplateHelper } from './templateHelpers';

/** Name of the helper that writes the transcript. */
export const TRANSCRIPT_HELPER = 'transcript';

/**
 * Settings `{{transcript}}` takes, with what each holds. The check reports a
 * value one refuses, and the run reads only the values it accepts, as for the
 * settings of a part ({@link module:templates/partSettings}).
 */
export const TRANSCRIPT_SETTINGS: readonly PartSetting[] = [
	...CALLOUT_SETTINGS,
	booleanSetting('timestamps'),
	booleanSetting('speakers'),
	headingLevelSetting('chapters'),
];

/** Heading level of a chapter when `chapters=true` names none. */
export const DEFAULT_CHAPTER_HEADING_LEVEL = 3;

/**
 * The settings of one `{{transcript}}` the run reads: only those it takes,
 * with values they accept.
 * @param hash - The helper's settings as the template gave them
 */
function transcriptSettings(
	hash: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	return acceptedSettings(TRANSCRIPT_SETTINGS, hash);
}

/** What a template changes about how each transcript line is written. */
export interface TranscriptLineOverrides {
	/** Whether each line carries its timestamp; unset keeps the setting. */
	readonly timestamps?: boolean | undefined;
	/** Whether each line carries its speaker; unset keeps the setting. */
	readonly speakers?: boolean | undefined;
}

/** What a template changes about the transcript it writes. */
export interface TranscriptOverrides extends TranscriptLineOverrides {
	/**
	 * Heading level the recording's chapters split the transcript under;
	 * unset writes it in one piece, as does a run with no chapters yet.
	 */
	readonly chapters?: number | undefined;
}

/** Writes the transcript lines with a template's overrides. */
export type TranscriptRenderer = (overrides: TranscriptOverrides) => string;

/** The fields of one speaker turn, for `{{#each turns}}`. */
export const TURN_FIELDS: TemplateCatalog = [
	{ name: 'speaker', description: 'Who spoke; empty without speakers.' },
	{ name: 'start', description: 'When the turn starts, in seconds.' },
	{
		name: 'timecode',
		description: 'When it starts, as a clock reading, e.g. 1:05.',
	},
	{ name: 'link', description: 'A link to that moment of the recording.' },
	{ name: 'text', description: 'What was said.' },
];

/**
 * What `{{transcript}}` writes with a renderer of the run's transcript.
 * @param render - Writes the transcript lines with overrides
 * @returns The helper for one render
 */
export function transcriptHelper(render: TranscriptRenderer): HelperDelegate {
	return (...args: unknown[]) => {
		const options = args[args.length - 1] as HelperOptions;
		const hash = options.hash as Record<string, unknown>;
		return inCallout(render(transcriptOverrides(hash)), hash);
	};
}

/**
 * The overrides a template's `{{transcript}}` settings make.
 * @param hash - The helper's settings as the template gave them
 */
export function transcriptOverrides(
	hash: Readonly<Record<string, unknown>>,
): TranscriptOverrides {
	const settings = transcriptSettings(hash);
	return {
		timestamps: settings['timestamps'] as boolean | undefined,
		speakers: settings['speakers'] as boolean | undefined,
		chapters: chapterLevel(settings['chapters']),
	};
}

/**
 * The heading level an accepted `chapters` asks for: true is the default
 * level, a number is that level, and false or none splits nothing.
 * @param value - The setting, as its setting accepts it
 */
function chapterLevel(value: unknown): number | undefined {
	if (value === true) {
		return DEFAULT_CHAPTER_HEADING_LEVEL;
	}
	return typeof value === 'number' ? value : undefined;
}

/**
 * The declaration of the transcript helper, for the list of helpers. Outside
 * a run it writes the transcript the template was given, callout and all.
 */
export const TRANSCRIPT_DECLARATION: TemplateHelper = {
	name: TRANSCRIPT_HELPER,
	description:
		'Writes the transcript. Settings: callout="quote" puts it in a callout, title="..." and folded=true shape that callout, timestamps=false and speakers=false leave those out of every line, chapters=true writes it in sections under the recording\'s chapters when it has them.',
	example: '{{transcript callout="quote" title="Transcript" folded=true}}',
	fn: (...args: unknown[]) => {
		const options = args[args.length - 1] as HelperOptions;
		const root = (options.data as { root?: { transcript?: unknown } }).root;
		const text =
			typeof root?.transcript === 'string' ? root.transcript : '';
		return inCallout(text, options.hash as Record<string, unknown>);
	},
};
