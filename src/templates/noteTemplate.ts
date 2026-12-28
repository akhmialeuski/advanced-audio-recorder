/**
 * A note template: a Markdown text with parts a model fills.
 *
 * A part is a block, `{{#part "actions" format="bullets" max=5}}instruction{{/part}}`,
 * standing where its result goes in the note. Its settings are the arguments of
 * the block and its body is the instruction for the model, rendered with the
 * facts of the run, so an instruction can name the meeting and its people.
 * `profile="Action items"` takes the instruction from a named prompt profile
 * instead, which is how one instruction serves several templates.
 *
 * A template is rendered twice. The first render only collects the parts, as
 * the run's facts make them, so a part inside `{{#if participants}}` is asked
 * for only when there are participants. The second writes the note, with each
 * part's result in its place and in `{{parts.name}}` for a condition or a
 * second mention elsewhere.
 * @module templates/noteTemplate
 */

import type { HelperDelegate, HelperOptions } from 'handlebars';
import { RUN_VARIABLES } from './runVariables';
import type { TemplateCatalog } from './templateCatalog';
import type { TemplateHelper } from './templateHelpers';
import {
	type TemplateContext,
	TemplateEngine,
	TemplateRenderError,
} from './TemplateEngine';
import { CALLOUT_SETTINGS } from './calloutSettings';
import {
	CALLOUT_FORMAT,
	DEFAULT_PART_FORMAT,
	type PartFormat,
	formatOf,
} from './partFormats';
import {
	type PartSetting,
	acceptedSettings,
	booleanSetting,
	choiceSetting,
	countSetting,
	textSetting,
} from './partSettings';
import { PROPERTY_KIND_IDS, type PropertyKindId } from './propertyValues';
import {
	TRANSCRIPT_DECLARATION,
	TRANSCRIPT_HELPER,
	TURN_FIELDS,
} from './transcriptPart';

/** Name of the block that declares a part. */
export const PART_HELPER = 'part';

/** The root a template reads results of parts under, e.g. `parts.summary`. */
export const PARTS_ROOT = 'parts';

/** What a part does when the model found nothing for it. */
export const EmptyPart = {
	/** Drop the part, and the heading right above it when that is all it held. */
	Remove: 'remove',
	/** Leave the place empty, heading and all. */
	Keep: 'keep',
} as const;

/** The setting that names the type that property is written as. */
export const PROPERTY_KIND_SETTING = 'as';

/** Settings every part takes alike, whatever its format, with what each holds. */
export const SHARED_PART_SETTINGS: readonly PartSetting[] = [
	textSetting('format'),
	textSetting('profile'),
	countSetting('max'),
	textSetting('empty'),
	textSetting('language'),
	booleanSetting('separate'),
	textSetting('property'),
	booleanSetting('model'),
	booleanSetting('inline'),
];

/** The setting that sends a part's result to a property of the note. */
export const PROPERTY_SETTING = 'property';

/**
 * The setting that, set to false, keeps a part out of the place it stands, so
 * `{{parts.name}}` writes it where it belongs, such as in a heading.
 */
export const INLINE_SETTING = 'inline';

/** The setting that, set to false, makes a part's body its own result. */
export const MODEL_SETTING = 'model';

/**
 * Every setting a part of a format takes, with what each holds: those every
 * part takes, the type of its property among those its format can give, those
 * that put it in a callout unless its format writes one already, and the
 * format's own. The run reads, and the check judges the names and the values
 * of, exactly this list.
 * @param format - The part's format, undefined for a name no format has
 * @param given - The part's settings, which can narrow the types it gives
 */
export function partSettingsOf(
	format: PartFormat | undefined,
	given: Readonly<Record<string, unknown>> = {},
): readonly PartSetting[] {
	return [
		...SHARED_PART_SETTINGS,
		choiceSetting(
			PROPERTY_KIND_SETTING,
			format?.propertyKinds(given) ?? PROPERTY_KIND_IDS,
		),
		...(format?.id === CALLOUT_FORMAT ? [] : CALLOUT_SETTINGS),
		...(format?.options ?? []),
	];
}

/** One part of a template, as the run's facts made it. */
export interface PartSpec {
	/** Name of the part, unique in its template; the key of its result. */
	readonly name: string;
	/** The instruction written in the block, rendered; '' when it names a profile. */
	readonly instruction: string;
	/** Name of the prompt profile the instruction is taken from, if any. */
	readonly profile?: string | undefined;
	/** Name of the part's format. */
	readonly format: string;
	/** Most items a list keeps. */
	readonly max?: number | undefined;
	/** `remove`, `keep`, or the text written when nothing was found. */
	readonly empty: string;
	/** Language the part is written in, when it differs from the note's. */
	readonly language?: string | undefined;
	/** Whether the part is asked for in a call of its own. */
	readonly separate: boolean;
	/**
	 * The property of the note the result is written to instead of the body;
	 * undefined for a part written where it stands.
	 */
	readonly property?: string | undefined;
	/** The type that property is written as; undefined for plain text. */
	readonly propertyKind?: PropertyKindId | undefined;
	/**
	 * Whether a model fills the part. A part with `model=false` is filled by
	 * its own body, rendered with the facts of the run, and costs no call.
	 */
	readonly asksModel: boolean;
	/** Every setting of the part, by name, as the template gave it. */
	readonly options: Readonly<Record<string, unknown>>;
}

/** Name of the variable that holds the recording's chapters. */
export const CHAPTERS_VARIABLE = 'chapters';

/**
 * Everything a note template can name: the facts of the run, the transcript
 * and the results of its parts.
 */
export const NOTE_TEMPLATE_VARIABLES: TemplateCatalog = [
	...RUN_VARIABLES,
	{
		name: TRANSCRIPT_HELPER,
		description:
			'The transcript, written the way the note writes it; the transcript helper takes settings.',
		example: '{{transcript callout="quote" folded=true}}',
	},
	{
		name: 'turns',
		description:
			'The speaker turns of the transcript, to repeat with {{#each turns}}: speaker, start, timecode, link and text.',
		example: '{{#each turns}}**{{speaker}}** {{link}}: {{text}}{{/each}}',
		fields: TURN_FIELDS,
	},
	{
		name: CHAPTERS_VARIABLE,
		description:
			'The chapters of the recording as a list with their timecodes, when the template is applied to a recording that has them; empty otherwise, as in a transcription run, which writes the chapters after the note.',
		example: '{{#if chapters}}## Chapters\n\n{{chapters}}{{/if}}',
	},
	{
		name: PARTS_ROOT,
		description:
			'Results of the parts, by name, e.g. parts.summary; empty for a part the model found nothing for.',
		example: '{{#if parts.actions}}...{{/if}}',
		open: true,
	},
];

/**
 * The declaration of the part block, which the variable list shows. A run
 * replaces its function for each of its two renders, so the one registered
 * here only stands for the block outside a run, where it writes nothing.
 */
const PART_DECLARATION: TemplateHelper = {
	name: PART_HELPER,
	description:
		'A section a model fills from the transcript. The body is the instruction; settings: format (prose, bullets, numbered, tasks, decisions, terms, outline, quotes, table, callout), max, empty="remove|keep|text", profile, language, separate, callout="quote" with title="..." and folded=true to put it in a callout, property="name" to write the result to a property of the note instead, as="text|number|checkbox|list|date|datetime" for the type of that property, inline=false to write it only where {{parts.name}} names it, model=false to take the body itself as the result.',
	example:
		'{{#part "summary" format="bullets" max=3}}The three things that matter.{{/part}}',
	fn: () => '',
};

/** The engine note templates render with, built on first use. */
let engine: TemplateEngine | undefined;

/** The engine with the part block, shared by every note template. */
export function noteTemplateEngine(): TemplateEngine {
	engine ??= new TemplateEngine([PART_DECLARATION, TRANSCRIPT_DECLARATION]);
	return engine;
}

/** Marks the place of a part that is removed with its heading. */
const REMOVED = '\u0000aar-removed-part\u0000';

/** A Markdown heading line. */
const HEADING = /^(#{1,6})\s/;

/**
 * The hash arguments of one call of the part block.
 * @param args - What the helper received
 */
function partCall(args: readonly unknown[]): {
	readonly name: unknown;
	readonly options: HelperOptions;
} {
	return {
		name: args.length > 1 ? args[0] : undefined,
		options: args[args.length - 1] as HelperOptions,
	};
}

/**
 * Reads a setting given as text, undefined for blank text.
 * @param value - The setting as the check accepted it
 */
function nonBlank(value: unknown): string | undefined {
	return typeof value === 'string' && value.trim() !== ''
		? value.trim()
		: undefined;
}

/**
 * One part as a call of its block describes it.
 * @param name - Its name
 * @param hash - Its settings
 * @param body - Its instruction, rendered
 */
function partSpec(
	name: string,
	hash: Readonly<Record<string, unknown>>,
	body: string,
): PartSpec {
	const format = nonBlank(hash['format']) ?? DEFAULT_PART_FORMAT;

	// Only the values the check accepts, so the run never reads a setting
	// the check reports, such as a quoted max or folded="true".
	const options = acceptedSettings(
		partSettingsOf(formatOf(format), hash),
		hash,
	);
	const property = nonBlank(options[PROPERTY_SETTING]);

	return {
		name,
		instruction: body.trim(),
		profile: nonBlank(options['profile']),
		format,
		max: options['max'] as number | undefined,
		empty: (options['empty'] as string | undefined) ?? EmptyPart.Remove,
		language: nonBlank(options['language']),
		separate: options['separate'] === true,
		property,
		// A part written in the body has no property to be of a type.
		propertyKind:
			property === undefined
				? undefined
				: (options[PROPERTY_KIND_SETTING] as
						PropertyKindId | undefined),
		asksModel: options[MODEL_SETTING] !== false,
		options,
	};
}

/**
 * The parts a template asks for, as the facts of the run make them.
 * @param source - The template
 * @param context - The facts it renders with
 * @returns The parts in the order they stand in the note
 * @throws TemplateRenderError when the template cannot be rendered, a part has
 *   no name, or two parts share one
 */
export function collectParts(
	source: string,
	context: TemplateContext,
): PartSpec[] {
	const found: PartSpec[] = [];
	const part: HelperDelegate = function (this: unknown, ...args: unknown[]) {
		const { name, options } = partCall(args);
		if (typeof name !== 'string' || name.trim() === '') {
			throw new TemplateRenderError(
				'A part needs a name, e.g. {{#part "summary"}}.',
			);
		}
		if (found.some((spec) => spec.name === name)) {
			throw new TemplateRenderError(
				`Two parts are named "${name}"; each needs a name of its own.`,
			);
		}
		const body = typeof options.fn === 'function' ? options.fn(this) : '';
		found.push(
			partSpec(name, options.hash as Record<string, unknown>, body),
		);
		return '';
	};
	noteTemplateEngine().render(
		source,
		{ ...context, [PARTS_ROOT]: {} },
		NOTE_TEMPLATE_VARIABLES,
		{ [PART_HELPER]: part },
	);
	return found;
}

/**
 * What a part writes in its place.
 * @param result - Its result, '' for nothing found
 * @param empty - What it does with nothing found
 */
function partOutput(result: string, empty: unknown): string {
	if (result !== '') {
		return result;
	}
	if (empty === undefined || empty === EmptyPart.Remove) {
		return REMOVED;
	}
	return empty === EmptyPart.Keep || typeof empty !== 'string' ? '' : empty;
}

/** How a run wrote the parts and the transcript of a note. */
export interface NoteAssembly {
	/** Parts whose call failed. */
	readonly failed?: ReadonlySet<string>;
	/** Helpers this render writes with, e.g. the transcript. */
	readonly helpers?: Readonly<Record<string, HelperDelegate>>;
}

/**
 * Writes the note: the template with each part's result in its place.
 * @param source - The template
 * @param context - The facts it renders with
 * @param results - The Markdown of each part, by name; '' for nothing found
 * @param written - How the run wrote it: the parts whose call failed, which
 *   are removed whatever their empty setting says, since that setting
 *   describes a model that found nothing, not one that never answered; and
 *   the helpers this render writes with, e.g. the transcript as the run
 *   renders it
 * @returns The note's Markdown
 */
export function assembleNote(
	source: string,
	context: TemplateContext,
	results: ReadonlyMap<string, string>,
	{ failed = new Set(), helpers = {} }: NoteAssembly = {},
): string {
	const part: HelperDelegate = (...args: unknown[]) => {
		const { name, options } = partCall(args);
		// Read as the run reads every setting, so a value the check refuses
		// is no setting here either.
		const settings = acceptedSettings(
			SHARED_PART_SETTINGS,
			options.hash as Record<string, unknown>,
		);
		// A part sent to a property, or kept out of its place, leaves nothing
		// in the body, heading and all; `{{parts.name}}` still writes it
		// wherever the template wants. A part whose call failed goes too.
		if (
			(typeof name === 'string' && failed.has(name)) ||
			nonBlank(settings[PROPERTY_SETTING]) !== undefined ||
			settings[INLINE_SETTING] === false
		) {
			return REMOVED;
		}
		const result =
			typeof name === 'string' ? (results.get(name) ?? '') : '';
		return partOutput(result, settings['empty']);
	};
	const rendered = noteTemplateEngine().render(
		source,
		{ ...context, [PARTS_ROOT]: Object.fromEntries(results) },
		NOTE_TEMPLATE_VARIABLES,
		{ ...helpers, [PART_HELPER]: part },
	);
	return removeEmptySections(rendered);
}

/**
 * Takes out the parts removed for having nothing in them, with the heading
 * right above one when the part was all its section held, so a meeting without
 * blockers has no empty "Blockers" heading.
 * @param text - The rendered note, with removed parts marked
 * @returns The note without them, blank lines collapsed
 */
export function removeEmptySections(text: string): string {
	const lines: (string | null)[] = text.split('\n');
	lines.forEach((line, index) => {
		if (line === null || !line.includes(REMOVED)) {
			return;
		}
		if (line.trim() !== REMOVED) {
			lines[index] = line.split(REMOVED).join('');
			return;
		}
		lines[index] = null;
		dropEmptyHeadingAbove(lines, index);
	});
	return lines
		.filter((line): line is string => line !== null)
		.join('\n')
		.replace(/\n{3,}/g, '\n\n')
		.trim();
}

/**
 * The level of a heading line, or 0 for a line that is not a heading.
 * @param line - A line of the note, null for one removed
 */
function headingLevel(line: string | null | undefined): number {
	return HEADING.exec(line ?? '')?.[1]?.length ?? 0;
}

/**
 * Whether a line holds nothing a reader sees: blank, removed, or a removed
 * part's mark.
 * @param line - A line of the note, null for one removed
 */
function isVacant(line: string | null | undefined): boolean {
	return (line ?? '').split(REMOVED).join('').trim() === '';
}

/**
 * Drops the heading above a removed part when nothing else is in its section:
 * no text between the heading and the part, and none after the part before the
 * next heading of the same or a higher level.
 * @param lines - The note's lines, removed ones as null
 * @param index - Where the removed part stood
 */
function dropEmptyHeadingAbove(lines: (string | null)[], index: number): void {
	let above = index - 1;
	while (above >= 0 && isVacant(lines[above])) {
		above -= 1;
	}
	const level = headingLevel(lines[above]);
	if (level === 0) {
		return;
	}
	for (let below = index + 1; below < lines.length; below += 1) {
		const line = lines[below];
		const next = headingLevel(line);
		if (next > 0 && next <= level) {
			break;
		}
		if (!isVacant(line)) {
			return;
		}
	}
	lines[above] = null;
}
