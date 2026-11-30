/**
 * What is wrong with where a part of a note template sends its result and
 * who fills it, read without running it.
 *
 * Two parts writing one property would leave it holding whichever came last. A part its
 * own body fills asks no model, so a profile or a call of its own would be a
 * setting that does nothing.
 * @module templates/partOutputCheck
 */

import { MODEL_SETTING, PROPERTY_SETTING } from './noteTemplate';
import { type AstCall, literal, setting } from './templateLiterals';

/**
 * The property a part writes, as its text names it.
 * @param node - The part's call
 * @returns The name, undefined for a part written in the body
 */
export function propertyOf(node: AstCall): string | undefined {
	const value = literal(setting(node, PROPERTY_SETTING));
	return typeof value === 'string' && value.trim() !== ''
		? value.trim()
		: undefined;
}

/**
 * Whether a model fills a part: every part but one with `model=false`.
 * @param node - The part's call
 */
export function asksModel(node: AstCall): boolean {
	return literal(setting(node, MODEL_SETTING)) !== false;
}

/**
 * Settings that do nothing on a part its own text fills.
 * @param node - The part's call
 */
function unaskedProblems(node: AstCall): string[] {
	if (asksModel(node)) {
		return [];
	}
	return [
		...(setting(node, 'profile') === undefined
			? []
			: [
					'is filled by its own text (model=false), so it names no profile.',
				]),
		...(literal(setting(node, 'separate')) === true
			? [
					'is filled by its own text (model=false), so it makes no call to be separate.',
				]
			: []),
	];
}

/**
 * What is wrong with a part's property and model settings beyond their kind,
 * which the settings schema judges with every other setting
 * ({@link module:templates/partSettings}).
 * @param node - The part's call
 * @returns The problems, each a sentence to follow the part's label
 */
export function partOutputProblems(node: AstCall): string[] {
	return unaskedProblems(node);
}

/**
 * The properties more than one part writes.
 * @param nodes - The template's parts
 * @returns One sentence per property written twice, with the second part
 */
export function sharedPropertyProblems(
	nodes: readonly AstCall[],
): { readonly node: AstCall; readonly message: string }[] {
	const seen = new Set<string>();
	return nodes.flatMap((node) => {
		const property = propertyOf(node);
		if (property === undefined) {
			return [];
		}
		const twice = seen.has(property);
		seen.add(property);
		return twice
			? [
					{
						node,
						message: `Two parts write the property "${property}"; each property takes one part.`,
					},
				]
			: [];
	});
}
