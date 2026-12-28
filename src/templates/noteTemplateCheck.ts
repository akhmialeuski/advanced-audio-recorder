/**
 * What a note template declares, read without running it.
 *
 * The settings check a template as it is typed, and the cost estimate needs to
 * know how many calls a template makes before a run starts. Both read the
 * parts off the parsed template, every one of them, including a part inside a
 * condition that a given run may skip: a check has to cover every branch, and
 * an estimate errs towards the dearer one.
 * @module templates/noteTemplateCheck
 */

import type {
	AstBlock,
	AstContent,
	AstMustache,
	AstNode,
	AstProgram,
} from './handlebarsAst';
import {
	isCallTo,
	literal,
	literalSettings,
	setting,
} from './templateLiterals';
import {
	type BranchPath,
	callsTo,
	innermostBody,
	isRepeating,
	rendersTogether,
} from './templateBranches';
import { transcriptProblems } from './transcriptCheck';
import {
	type TemplateProblem,
	TemplateProblemSeverity,
	locationOf,
} from './templateAnalysis';
import { collectPaths } from './templatePaths';
import { normalizeCoreSyntax } from './templateSyntax';
import {
	NOTE_TEMPLATE_VARIABLES,
	PART_HELPER,
	PARTS_ROOT,
	partSettingsOf,
	noteTemplateEngine,
} from './noteTemplate';
import { DEFAULT_PART_FORMAT, partFormat, partFormats } from './partFormats';
import { refusedSettings, settingNeed } from './partSettings';
import { calloutShapeProblems } from './calloutSettings';
import {
	asksModel,
	partOutputProblems,
	sharedPropertyProblems,
} from './partOutputCheck';

/** One part as the template text declares it. */
export interface DeclaredPart {
	/** Its name, or undefined when it is not written as text. */
	readonly name: string | undefined;
	/** Its format's name, the default when none is given. */
	readonly format: string;
	/** Whether it asks for a call of its own. */
	readonly separate: boolean;
	/** The prompt profile it names, if any. */
	readonly profile: string | undefined;
	/** Whether its block has an instruction in it. */
	readonly hasInstruction: boolean;
	/** Whether a model fills it; false for a part with `model=false`. */
	readonly asksModel: boolean;
	/** The part's own node, for where a problem is. */
	readonly node: AstBlock | AstMustache;
	/** Whether it stands inside a block that repeats, or another part. */
	readonly nested: 'each' | 'part' | undefined;
	/** The blocks it stands inside, to tell parts one render declares both of. */
	readonly within: BranchPath;
}

/** What it takes to fill a template, for the estimate before a run. */
export interface NoteTemplatePlan {
	/** Calls to the model the run makes. */
	readonly calls: number;
	/** Share of a call's output against the transcript, summed over parts. */
	readonly outputRatio: number;
}

/** Share of output a part of a format nobody knows is counted at. */
const PROSE_RATIO = partFormat(DEFAULT_PART_FORMAT)?.outputRatio ?? 0;

/**
 * Whether a call is the part block.
 * @param node - A mustache or block
 */
function isPart(node: AstBlock | AstMustache): boolean {
	return isCallTo(node, PART_HELPER);
}

/**
 * Whether a block has an instruction in it: anything but blank text.
 * @param program - The block's body, if it has one
 */
function hasInstruction(program: AstProgram | undefined): boolean {
	return (program?.body ?? []).some(
		(statement) =>
			statement.type !== 'ContentStatement' ||
			(statement as AstContent).value.trim() !== '',
	);
}

/**
 * The value of a setting given as text, or undefined for anything else.
 * @param node - The call
 * @param key - The setting's name
 */
function textOf(node: AstBlock | AstMustache, key: string): string | undefined {
	const value = literal(setting(node, key));
	return typeof value === 'string' ? value : undefined;
}

/**
 * A part as its node declares it.
 * @param node - The part's block or mustache
 * @param within - The blocks it stands inside
 */
function declaredPart(
	node: AstBlock | AstMustache,
	within: BranchPath,
): DeclaredPart {
	const name = literal(node.params[0]);
	return {
		name: typeof name === 'string' ? name : undefined,
		format: textOf(node, 'format') ?? DEFAULT_PART_FORMAT,
		separate: literal(setting(node, 'separate')) === true,
		profile: textOf(node, 'profile'),
		hasInstruction: hasInstruction(
			'program' in node ? node.program : undefined,
		),
		asksModel: asksModel(node),
		node,
		nested: nestingOf(within),
		within,
	};
}

/**
 * What a part stands inside: the innermost part or repeat whose body holds it.
 * @param within - The blocks it stands inside
 */
function nestingOf(within: BranchPath): DeclaredPart['nested'] {
	const block = innermostBody(
		within,
		(each) => isPart(each) || isRepeating(each),
	);
	if (block === undefined) {
		return undefined;
	}
	return isPart(block) ? 'part' : 'each';
}

/**
 * Every part a parsed template declares, in the order they stand.
 * @param program - The parsed template
 */
function partsIn(program: AstProgram): DeclaredPart[] {
	return callsTo(program, PART_HELPER).map(({ node, within }) =>
		declaredPart(node, within),
	);
}

/**
 * Whether a render that declares a part has declared one of its name before:
 * two parts in the two branches of one `{{#if}}` are never asked together.
 * @param part - The part
 * @param earlier - The parts that stand before it
 */
function namedBefore(
	part: DeclaredPart,
	earlier: readonly DeclaredPart[],
): boolean {
	return (
		part.name !== undefined &&
		earlier.some(
			(other) =>
				other.name === part.name &&
				rendersTogether(other.within, part.within),
		)
	);
}

/**
 * The parts a template declares.
 * @param source - The template
 * @returns The parts, or none when the template cannot be parsed
 */
export function declaredParts(source: string): DeclaredPart[] {
	const program = parse(source);
	return program ? partsIn(program) : [];
}

/**
 * The parsed template, or undefined when it does not parse.
 * @param source - The template
 */
function parse(source: string): AstProgram | undefined {
	try {
		return noteTemplateEngine().parse(normalizeCoreSyntax(source));
	} catch {
		return undefined;
	}
}

/**
 * How many calls a template makes and how much they write.
 * @param source - The template
 */
export function planNoteTemplate(source: string): NoteTemplatePlan {
	// A part its own text fills costs no call and writes nothing billed.
	const parts = declaredParts(source).filter((part) => part.asksModel);
	const separate = parts.filter((part) => part.separate).length;
	const shared = parts.length - separate > 0 ? 1 : 0;
	const outputRatio = parts.reduce(
		(sum, part) =>
			sum + (partFormat(part.format)?.outputRatio ?? PROSE_RATIO),
		0,
	);
	return { calls: separate + shared, outputRatio };
}

/** A problem of the template, at a node. */
function problem(
	severity: TemplateProblemSeverity,
	node: AstNode,
	message: string,
): TemplateProblem {
	return { severity, message, location: locationOf(node) };
}

/** Makes an error at a part. */
type PartError = (message: string) => TemplateProblem;

/**
 * What is wrong with the settings of one part.
 * @param part - The part
 * @param isProfile - Whether a prompt profile of a name exists
 */
function partProblems(
	part: DeclaredPart,
	isProfile: (name: string) => boolean,
): TemplateProblem[] {
	const error: PartError = (message) =>
		problem(TemplateProblemSeverity.Error, part.node, message);
	const label = part.name === undefined ? 'A part' : `Part "${part.name}"`;
	return [
		...placementProblems(part, label, error),
		...formatProblems(part, label, error),
		...settingProblems(part, label, error),
		...instructionProblems(part, label, error),
		...profileProblems(part, label, isProfile),
		...partOutputProblems(part.node).map((message) =>
			error(`${label} ${message}`),
		),
	];
}

/**
 * A part without a name, or standing where it cannot.
 * @param part - The part
 * @param label - How problems name it
 * @param error - Makes an error at the part
 */
function placementProblems(
	part: DeclaredPart,
	label: string,
	error: PartError,
): TemplateProblem[] {
	const where = {
		each: `${label} cannot stand inside a repeat.`,
		part: `${label} cannot stand inside another part.`,
	};
	return [
		...(part.name === undefined
			? [
					error(
						'A part needs a name in quotes, e.g. {{#part "summary"}}.',
					),
				]
			: []),
		...(part.nested === undefined ? [] : [error(where[part.nested])]),
	];
}

/**
 * An unknown format, or a setting neither every part nor its format takes.
 * @param part - The part
 * @param label - How problems name it
 * @param error - Makes an error at the part
 */
function formatProblems(
	part: DeclaredPart,
	label: string,
	error: PartError,
): TemplateProblem[] {
	const format = partFormat(part.format);
	const known = new Set(
		partSettingsOf(format).map((setting) => setting.name),
	);
	const names = partFormats()
		.map((each) => each.id)
		.join(', ');
	return [
		...(format
			? []
			: [
					error(
						`${label} has an unknown format "${part.format}"; use one of ${names}.`,
					),
				]),
		...formatCheck(part, label, error),
		...(part.node.hash?.pairs ?? [])
			.filter((pair) => !known.has(pair.key))
			.map((pair) =>
				error(`${label} has an unknown setting "${pair.key}".`),
			),
	];
}

/**
 * What the part's format says is wrong with its settings.
 * @param part - The part
 * @param label - How problems name it
 * @param error - Makes an error at the part
 */
function formatCheck(
	part: DeclaredPart,
	label: string,
	error: PartError,
): TemplateProblem[] {
	const check = partFormat(part.format)?.check;
	return check
		? check(literalSettings(part.node)).map((message) =>
				error(`${label} ${message}`),
			)
		: [];
}

/**
 * A setting given a value it does not hold: a quoted max, folded="true", a
 * style no checklist is written in. The run reads only the values accepted
 * here, so what is reported here is what the run would ignore. A setting
 * given as an expression is left to the run, which knows its value.
 * @param part - The part
 * @param label - How problems name it
 * @param error - Makes an error at the part
 */
function settingProblems(
	part: DeclaredPart,
	label: string,
	error: PartError,
): TemplateProblem[] {
	const given = literalSettings(part.node);
	const settings = partSettingsOf(partFormat(part.format), given);

	return [
		...refusedSettings(settings, given).map((setting) =>
			error(`${label} ${settingNeed(setting)}`),
		),
		// Shaping a callout the part does not ask for, when it takes one.
		...(settings.some((setting) => setting.name === 'callout')
			? calloutShapeProblems(new Set(Object.keys(given))).map((message) =>
					error(`${label} ${message}`),
				)
			: []),
	];
}

/**
 * A part with both an instruction and a profile, or with neither.
 * @param part - The part
 * @param label - How problems name it
 * @param error - Makes an error at the part
 */
function instructionProblems(
	part: DeclaredPart,
	label: string,
	error: PartError,
): TemplateProblem[] {
	if (part.profile !== undefined && part.hasInstruction) {
		return [
			error(
				`${label} has both an instruction and profile="${part.profile}"; keep one.`,
			),
		];
	}
	if (part.profile === undefined && !part.hasInstruction) {
		return [
			error(
				`${label} has no instruction; write one inside the block or name a profile.`,
			),
		];
	}
	return [];
}

/**
 * A profile named that no prompt profile is called.
 * @param part - The part
 * @param label - How problems name it
 * @param isProfile - Whether a prompt profile of a name exists
 */
function profileProblems(
	part: DeclaredPart,
	label: string,
	isProfile: (name: string) => boolean,
): TemplateProblem[] {
	if (part.profile === undefined || isProfile(part.profile)) {
		return [];
	}
	return [
		problem(
			TemplateProblemSeverity.Warning,
			part.node,
			`${label} names the profile "${part.profile}", which no cleanup, summary or custom prompt profile is called.`,
		),
	];
}

/**
 * Warnings for `{{parts.name}}` naming no part of the template.
 * @param program - The parsed template
 * @param names - The names the template's parts have
 */
function partReferenceProblems(
	program: AstProgram,
	names: ReadonlySet<string>,
): TemplateProblem[] {
	return collectPaths(program).flatMap((path) => {
		const segments =
			path.data && path.parts[0] === 'root'
				? path.parts.slice(1)
				: path.parts;
		const [root, name] = segments;
		if (root !== PARTS_ROOT || name === undefined || names.has(name)) {
			return [];
		}
		return [
			problem(
				TemplateProblemSeverity.Warning,
				path,
				`No part is named "${name}".`,
			),
		];
	});
}

/**
 * Checks a note template without running it: the syntax and the names it
 * uses, then every part's settings.
 * @param source - The template
 * @param isProfile - Whether a prompt profile of a name exists
 * @returns Every problem found, in the order of the text
 */
export function checkNoteTemplate(
	source: string,
	isProfile: (name: string) => boolean,
): TemplateProblem[] {
	const problems = [
		...noteTemplateEngine().validate(source, NOTE_TEMPLATE_VARIABLES),
	];
	const program = parse(source);
	if (!program) {
		return problems;
	}
	const parts = partsIn(program);
	if (parts.length === 0) {
		problems.push({
			severity: TemplateProblemSeverity.Warning,
			message:
				'The template has no parts, so no model is asked; add one with {{#part "summary"}}...{{/part}}.',
		});
	}
	parts.forEach((part, index) => {
		problems.push(...partProblems(part, isProfile));
		if (namedBefore(part, parts.slice(0, index))) {
			problems.push(
				problem(
					TemplateProblemSeverity.Error,
					part.node,
					`Two parts are named "${String(part.name)}"; each needs a name of its own.`,
				),
			);
		}
	});
	const names = new Set(
		parts.flatMap((part) => (part.name === undefined ? [] : [part.name])),
	);
	problems.push(
		...sharedPropertyProblems(parts.map((part) => part.node)).map(
			({ node, message }) =>
				problem(TemplateProblemSeverity.Error, node, message),
		),
		...partReferenceProblems(program, names),
		...transcriptProblems(program),
	);
	return problems.sort(byPlace);
}

/**
 * Where a problem is, as one number that orders problems by their place, those
 * without one last.
 * @param problem - What the check found
 */
function placeOf(problem: TemplateProblem): number {
	const { location } = problem;
	return location
		? location.line * 100_000 + location.column
		: Number.MAX_SAFE_INTEGER;
}

/**
 * Orders problems by where they are, those without a place last.
 * @param a - One problem
 * @param b - Another
 */
function byPlace(a: TemplateProblem, b: TemplateProblem): number {
	return placeOf(a) - placeOf(b);
}
