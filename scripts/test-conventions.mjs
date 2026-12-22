/**
 * Holds what the test suite has too much of to a ceiling.
 *
 * docs/dev/testing.md states rules a reviewer would have to remember. The ones
 * nothing breaks any more are ESLint rules, refused where they are written.
 * These three are still broken in places, so each gets a ceiling here: the
 * count the suite reached, which stops the number creeping back up and is
 * lowered deliberately when the work is done to lower it.
 *
 * ESLint does the counting, so a comment that mentions a call is not one, and
 * a line Prettier wrapped still is.
 *
 * Usage: node scripts/test-conventions.mjs
 */

import path from 'node:path';
import { untypedEslint } from './untyped-eslint.mjs';

/** The rules, each with the ceiling the suite currently sits at or under. */
const CEILINGS = [
	{
		name: 'querySelector calls in test bodies',
		selector: 'MemberExpression[property.name=/^querySelector(All)?$/]',
		limit: 70,
		fix: 'read the DOM through tests/helpers/dom.ts',
	},
	{
		name: 'bare `as unknown as` casts',
		selector:
			'TSAsExpression > TSAsExpression[typeAnnotation.type="TSUnknownKeyword"]',
		limit: 142,
		fix: 'widen through partial<T>() or internalsOf<T>() in tests/helpers/doubles.ts',
	},
	{
		// "It was called" is the weakest thing a spy can be asked. It passes
		// for a call with the wrong file, the wrong path, the wrong marker -
		// every mistake worth catching in code that writes to the vault. The
		// rule leaves the negative form alone: "nothing was written" is a
		// strong claim that has no arguments to name.
		name: 'assertions that a call happened without saying with what',
		ruleId: 'jest/prefer-called-with',
		limit: 152,
		fix: 'name the arguments with toHaveBeenCalledWith, or the count with toHaveBeenCalledTimes',
	},
];

const eslint = untypedEslint(
	['no-restricted-syntax', 'jest/prefer-called-with'],
	{
		'jest/prefer-called-with': 'error',
		'no-restricted-syntax': [
			'error',
			...CEILINGS.filter(({ selector }) => selector).map(
				({ selector, name }) => ({ selector, message: name }),
			),
		],
	},
);
const results = await eslint.lintFiles(['tests/**/*.test.ts']);

/** Whether a lint message is what a ceiling counts. */
const counts = (ceiling, message) =>
	ceiling.ruleId
		? message.ruleId === ceiling.ruleId
		: message.message === ceiling.name;

const problems = [];

for (const ceiling of CEILINGS) {
	const worst = results
		.map(({ filePath, messages }) => ({
			file: path.relative(process.cwd(), filePath),
			count: messages.filter((message) => counts(ceiling, message))
				.length,
		}))
		.filter(({ count }) => count > 0)
		.sort((a, b) => b.count - a.count);
	const total = worst.reduce((sum, { count }) => sum + count, 0);
	const status = total <= ceiling.limit ? 'ok  ' : 'OVER';
	console.log(
		`${status} ${String(total).padStart(4)} / ${String(ceiling.limit).padEnd(4)} ${ceiling.name}`,
	);
	if (total > ceiling.limit) {
		problems.push(
			`${ceiling.name}: ${String(total)} > ${String(ceiling.limit)} - ${ceiling.fix}\n` +
				worst
					.slice(0, 5)
					.map(({ file, count }) => `    ${String(count)}  ${file}`)
					.join('\n'),
		);
	}
}

if (problems.length > 0) {
	console.error(`\nConvention ceilings exceeded (${problems.length}):`);
	for (const problem of problems) {
		console.error(`  ${problem}`);
	}
	process.exit(1);
}

console.log('\nEvery test convention is within its ceiling.');
