/**
 * Mutation testing for the modules whose value is their arithmetic.
 *
 * Coverage says a line ran, not that a wrong answer from it would be noticed.
 * Stryker changes the module one operator at a time and runs its suite against
 * every change; a change no test fails on is a mistake no test would catch.
 *
 * The list is short because each module costs a minute or so, and holds only
 * pure ones: over the DOM or the vault most changes that survive are noise.
 * Each module is judged by the suite named after it alone, so the score says
 * what that suite states rather than what other tests happen to touch. That
 * takes a run per module, which mutation-test.mjs makes from this config.
 *
 * Usage: npm run test:mutation [-- src/transcription/seamDrift.ts]
 */

import fs from 'node:fs';
import path from 'node:path';
import jestConfig from '../jest.config.mjs';

/** The modules, each with a suite of the same name in tests/unit. */
export const MODULES = [
	'src/player/timecodeLinks.ts',
	'src/transcription/partTimeline.ts',
	'src/transcription/seamDrift.ts',
	'src/utils/TimeUtils.ts',
	'src/utils/similarity.ts',
];

/**
 * The suite a module is judged by.
 * @param file - Repo-relative path of the module
 * @returns Repo-relative path of its suite
 */
export function suiteOf(file) {
	return `tests/unit/${path.basename(file, '.ts')}.test.ts`;
}

for (const file of [...MODULES, ...MODULES.map(suiteOf)]) {
	// Stryker only warns about a path that matches nothing, and a renamed
	// module would leave the list without a word.
	if (!fs.existsSync(file)) {
		throw new Error(`stryker.config.mjs: ${file} does not exist.`);
	}
}

const unit = jestConfig.projects.find(
	(project) => project.displayName === 'unit',
);

export default {
	testRunner: 'jest',
	jest: {
		// The runner puts its own test environment around the configured one,
		// and looks for it at the top level only, so the unit project is
		// handed over as the whole configuration.
		config: {
			...unit,
			// Empty rather than undefined: the options travel as JSON, which
			// drops an undefined key, and the projects of jest.config.mjs
			// come back to run every test once more each.
			projects: [],
		},
	},
	coverageAnalysis: 'perTest',
	ignorePatterns: ['coverage', 'dist', '.obsidian-cache', 'smoke-failures'],
	reporters: ['clear-text'],
	clearTextReporter: { logTests: false },
	// Under every module's score, since each keeps a few changes that alter
	// nothing it returns and so cannot be caught.
	thresholds: { high: 100, low: 95, break: 93 },
};
