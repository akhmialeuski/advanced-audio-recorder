/**
 * Where the calls of a helper stand in a parsed template, and which of them
 * one render can write together.
 *
 * A block writes either its body or its `{{else}}`, never both, so two calls
 * in the two branches of one `{{#if}}` are never written by the same render.
 * The checks of a note template once collected the calls of a helper into one
 * list in text order and called every one after the first a repeat, so a
 * template that wrote the transcript one way when a property was set and
 * another way otherwise was refused while the run wrote it once. The checks
 * now find the calls here and ask {@link rendersTogether} whether two of them
 * can both be written.
 * @module templates/templateBranches
 */

import type { AstBlock, AstProgram, AstStatement } from './handlebarsAst';
import { type AstCall, isCallTo } from './templateLiterals';

/** One block a call stands inside, and which of its branches holds it. */
export interface BranchStep {
	/** The block. */
	readonly block: AstBlock;
	/** Whether the call stands in its `{{else}}` rather than its body. */
	readonly inverse: boolean;
}

/** The blocks a call stands inside, outermost first. */
export type BranchPath = readonly BranchStep[];

/** One call of a helper, with the blocks it stands inside. */
export interface PlacedCall {
	/** The call's own node. */
	readonly node: AstCall;
	/** The blocks it stands inside, outermost first. */
	readonly within: BranchPath;
}

/**
 * The calls of a helper in a program and inside its blocks, in text order.
 * @param program - A program, or the body of a block
 * @param helper - The helper's name
 * @param within - The blocks the program stands inside
 */
export function callsTo(
	program: AstProgram | undefined,
	helper: string,
	within: BranchPath = [],
): PlacedCall[] {
	return (program?.body ?? []).flatMap((statement) =>
		statementCalls(statement, helper, within),
	);
}

/**
 * The calls of a helper one statement makes, itself and inside it.
 * @param statement - A statement of a program
 * @param helper - The helper's name
 * @param within - The blocks the statement stands inside
 */
function statementCalls(
	statement: AstStatement,
	helper: string,
	within: BranchPath,
): PlacedCall[] {
	if (
		statement.type !== 'MustacheStatement' &&
		statement.type !== 'BlockStatement'
	) {
		return [];
	}
	const call = statement as AstCall;
	const own = isCallTo(call, helper) ? [{ node: call, within }] : [];
	if (statement.type !== 'BlockStatement') {
		return own;
	}
	const block = statement as AstBlock;
	return [
		...own,
		...callsTo(block.program, helper, [
			...within,
			{ block, inverse: false },
		]),
		...callsTo(block.inverse, helper, [
			...within,
			{ block, inverse: true },
		]),
	];
}

/**
 * Whether one render can write both of two calls: false only when they stand
 * in the two branches of one block.
 * @param first - The blocks one call stands inside
 * @param second - The blocks the other stands inside
 */
export function rendersTogether(
	first: BranchPath,
	second: BranchPath,
): boolean {
	const shared = Math.min(first.length, second.length);
	for (let index = 0; index < shared; index += 1) {
		const one = first[index] as BranchStep;
		const other = second[index] as BranchStep;
		if (one.block !== other.block) {
			return true;
		}
		if (one.inverse !== other.inverse) {
			return false;
		}
	}
	return true;
}

/**
 * The innermost block a call stands in the body of, among those a test
 * accepts; a block's `{{else}}` is not its body, so it does not count.
 * @param within - The blocks the call stands inside
 * @param accepts - Which blocks count
 */
export function innermostBody(
	within: BranchPath,
	accepts: (block: AstBlock) => boolean,
): AstBlock | undefined {
	return [...within]
		.reverse()
		.find((step) => !step.inverse && accepts(step.block))?.block;
}

/**
 * Whether a block writes its body once per item.
 * @param block - The block
 */
export function isRepeating(block: AstBlock): boolean {
	return isCallTo(block, 'each');
}

/**
 * Whether a call stands in the body of a block that writes it once per item.
 * @param within - The blocks the call stands inside
 */
export function isRepeated(within: BranchPath): boolean {
	return innermostBody(within, isRepeating) !== undefined;
}
