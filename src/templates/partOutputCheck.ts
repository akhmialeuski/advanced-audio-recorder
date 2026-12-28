/**
 * What is wrong with where a part of a note template sends its result and
 * who fills it, read without running it.
 *
 * Two parts writing one property would leave it holding whichever came last. A part its
 * own body fills asks no model, so a profile or a call of its own would be a
 * setting that does nothing. So is the type of a property on a part that
 * writes none, and a callout around a result a property reads as its type.
 * @module templates/partOutputCheck
 */

import {
	MODEL_SETTING,
	PROPERTY_KIND_SETTING,
	PROPERTY_SETTING,
} from './noteTemplate';
import { isTyped } from './propertyValues';
import { type AstCall, literal, setting } from './templateLiterals';

/**
 * The property a part writes, as its text names it.
 * @param node - The part's call
 * @returns The name, undefined for a part written in the body
 */
function propertyOf(node: AstCall): string | undefined {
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
 * What is wrong with where a part's result goes and who fills it, beyond the
 * kind of each setting, which the settings schema judges with every other one
 * ({@link module:templates/partSettings}): the settings that do nothing.
 * @param node - The part's call
 * @returns The problems, each a sentence to follow the part's label
 */
export function partOutputProblems(node: AstCall): string[] {
	return [
		...untypedProblems(node),
		...typedCalloutProblems(node),
		...ownTextProblems(node),
	];
}

/**
 * The type of a property on a part that writes its result in the body.
 * @param node - The part's call
 */
function untypedProblems(node: AstCall): string[] {
	return setting(node, PROPERTY_KIND_SETTING) !== undefined &&
		setting(node, PROPERTY_SETTING) === undefined
		? ['writes no property, so it has no type to set with as.']
		: [];
}

/**
 * A callout around the result of a part whose property has a type: the value
 * is read from the bare result, so the callout is written nowhere.
 * @param node - The part's call
 */
function typedCalloutProblems(node: AstCall): string[] {
	const callout = literal(setting(node, 'callout'));
	const typed =
		propertyOf(node) !== undefined &&
		isTyped(literal(setting(node, PROPERTY_KIND_SETTING)));

	return typed && callout !== undefined && callout !== false
		? [
				'writes a property of a type (as), which takes no callout; leave callout or as out.',
			]
		: [];
}

/**
 * The settings of a model call on a part its own text fills.
 * @param node - The part's call
 */
function ownTextProblems(node: AstCall): string[] {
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
