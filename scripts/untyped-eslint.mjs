import { ESLint } from 'eslint';

/**
 * The project's ESLint running only the named rules, without type information,
 * which none of them needs and which costs most of a lint run. Suppressions
 * stay off, so recorded debt hides nothing.
 * @param ruleIds - The rules to run
 * @param rules - Settings for rules the project config leaves off
 * @returns The ESLint instance
 */
export function untypedEslint(ruleIds, rules = {}) {
	return new ESLint({
		applySuppressions: false,
		overrideConfig: {
			files: ['**/*.ts'],
			languageOptions: { parserOptions: { project: null } },
			rules,
		},
		ruleFilter: ({ ruleId }) => ruleIds.includes(ruleId),
	});
}
