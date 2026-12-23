import { ESLint } from 'eslint';

/**
 * The project's ESLint running only the named rules, without type information
 * unless it is asked for: most rules need none, and it costs most of a lint
 * run. Suppressions stay off, so recorded debt hides nothing.
 * @param ruleIds - The rules to run
 * @param rules - Settings for rules the project config leaves off
 * @param parserOptions - Where the type information comes from, if anywhere
 * @returns The ESLint instance
 */
export function rulesEslint(ruleIds, rules = {}, parserOptions = {}) {
	return new ESLint({
		applySuppressions: false,
		overrideConfig: {
			files: ['**/*.ts'],
			languageOptions: {
				parserOptions: { project: null, ...parserOptions },
			},
			rules,
		},
		ruleFilter: ({ ruleId }) => ruleIds.includes(ruleId),
	});
}
