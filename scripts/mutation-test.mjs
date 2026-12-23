/**
 * Runs Stryker once for each module of stryker.config.mjs, with the suite
 * named after the module and no other.
 *
 * One run over all of them would compare the threshold with their common
 * score, where four well tested modules hide the one that lost its tests, and
 * would let the suite of one module catch the changes made to another.
 *
 * Usage: npm run test:mutation [-- src/transcription/seamDrift.ts ...]
 */

import { Stryker } from '@stryker-mutator/core';
import config, { MODULES, suiteOf } from './stryker.config.mjs';

const asked = process.argv.slice(2);

const unlisted = asked.filter((file) => !MODULES.includes(file));
if (unlisted.length > 0) {
	console.error(
		`Not listed in scripts/stryker.config.mjs: ${unlisted.join(', ')}`,
	);
	process.exit(1);
}

for (const file of asked.length > 0 ? asked : MODULES) {
	console.log(`\n${file}`);

	// A module under the threshold sets the exit code, and the next ones
	// still run, so one report names them all
	await new Stryker({
		...config,
		mutate: [file],
		jest: {
			config: {
				...config.jest.config,
				testMatch: [`<rootDir>/${suiteOf(file)}`],
			},
		},
	}).runMutationTest();
}
