/**
 * What is wrong with where and how a note template writes the transcript,
 * read without running it.
 *
 * The transcript is the longest thing a note holds, so writing it twice, or
 * once per turn inside a repeat, is never what a template meant; two branches
 * of one `{{#if}}` that each write it are one transcript, since a render
 * writes only one of them. Its settings
 * are checked as the part settings are: a name it does not take, or a value
 * of the wrong kind, is an error the settings show as the template is typed.
 * @module templates/transcriptCheck
 */

import type { AstProgram } from './handlebarsAst';
import {
	type TemplateProblem,
	TemplateProblemSeverity,
	locationOf,
} from './templateAnalysis';
import { refusedSettings, settingNeed } from './partSettings';
import {
	type PlacedCall,
	callsTo,
	isRepeated,
	rendersTogether,
} from './templateBranches';
import { type AstCall, literalSettings } from './templateLiterals';
import { TRANSCRIPT_HELPER, TRANSCRIPT_SETTINGS } from './transcriptPart';

/** Names of the settings the transcript takes. */
const TRANSCRIPT_OPTIONS = TRANSCRIPT_SETTINGS.map((each) => each.name);

/** Settings that shape the callout, and mean nothing without one. */
const CALLOUT_SHAPE: readonly string[] = ['title', 'folded'];

/**
 * What is wrong with one place the transcript is written.
 * @param call - The place
 * @param written - Whether a render that writes it has written it already
 */
function callProblems(call: PlacedCall, written: boolean): string[] {
	return [
		...(written
			? [
					'The transcript is written more than once; write {{transcript}} once, or repeat its turns with {{#each turns}}.',
				]
			: []),
		...(isRepeated(call.within)
			? [
					'{{transcript}} cannot stand inside a repeat; use the fields of {{#each turns}} there.',
				]
			: []),
		...('program' in call.node
			? ['{{transcript}} is not a block; write it as {{transcript}}.']
			: []),
		...settingProblems(call.node),
	];
}

/**
 * Settings the transcript does not take, or that are of the wrong kind.
 * @param node - The call
 */
function settingProblems(node: AstCall): string[] {
	const pairs = node.hash?.pairs ?? [];
	const given = new Set(pairs.map((pair) => pair.key));
	return [
		...pairs
			.filter((pair) => !TRANSCRIPT_OPTIONS.includes(pair.key))
			.map(
				(pair) =>
					`{{transcript}} has an unknown setting "${pair.key}"; it takes ${TRANSCRIPT_OPTIONS.join(', ')}.`,
			),
		...refusedSettings(TRANSCRIPT_SETTINGS, literalSettings(node)).map(
			(each) => `{{transcript}} ${settingNeed(each)}`,
		),
		...(given.has('callout')
			? []
			: CALLOUT_SHAPE.filter((name) => given.has(name)).map(
					(name) =>
						`{{transcript}} has ${name} but no callout; add callout="quote" or leave ${name} out.`,
				)),
	];
}

/**
 * Errors for where and how a template writes the transcript.
 * @param program - The parsed template
 */
export function transcriptProblems(program: AstProgram): TemplateProblem[] {
	const calls = callsTo(program, TRANSCRIPT_HELPER);
	return calls.flatMap((call, index) =>
		callProblems(
			call,
			calls
				.slice(0, index)
				.some((earlier) =>
					rendersTogether(earlier.within, call.within),
				),
		).map((message) => ({
			severity: TemplateProblemSeverity.Error,
			message,
			location: locationOf(call.node),
		})),
	);
}
