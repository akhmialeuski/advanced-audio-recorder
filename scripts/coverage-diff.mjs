/**
 * Guards the test suite against silent regressions that the coverage
 * thresholds in jest.config.mjs cannot see, by comparing a run with
 * tests/coverage-baseline.json file by file; see scripts/coverage-baseline.ts.
 *
 * Usage:
 *   node scripts/coverage-diff.mjs                     check against the baseline
 *   node scripts/coverage-diff.mjs --update-baseline   record the current state
 *
 * Run `npm run test:coverage` first: the script reads
 * coverage/coverage-summary.json and coverage/suite-stats.json, both written by
 * that run. `npm run test:guard` and `npm run test:baseline` do both steps.
 */

import fs from 'node:fs';
import path from 'node:path';
import ts from 'typescript';
import {
	compareWithBaseline,
	shapeRun,
	updateBaseline,
} from './coverage-baseline.ts';

const ROOT = process.cwd();
const BASELINE_PATH = 'tests/coverage-baseline.json';
const UPDATE_COMMAND = 'npm run test:baseline';

/**
 * Reads a JSON file, failing with an actionable message when it is missing.
 * @param {string} file - Repo-relative path to read
 * @param {string} command - What to run when the file is absent
 * @returns {unknown} Parsed contents
 */
function readJson(file, command) {
	if (!fs.existsSync(file)) {
		console.error(`Missing ${file} - run ${command} first.`);
		process.exit(2);
	}
	return JSON.parse(fs.readFileSync(file, 'utf8'));
}

/**
 * Whether a module leaves anything to run once its types are gone. Jest leaves
 * the ones that do not out of its report, so they can have no entry.
 * @param {string} file - Repo-relative path of a TypeScript module
 * @returns {boolean} False for a module of types alone
 */
function hasCode(file) {
	const { outputText } = ts.transpileModule(fs.readFileSync(file, 'utf8'), {
		compilerOptions: {
			module: ts.ModuleKind.ESNext,
			removeComments: true,
			verbatimModuleSyntax: true,
		},
	});
	return outputText.replace(/export \{\s*\};/g, '').trim() !== '';
}

/**
 * Every module under src/ that a coverage report can hold.
 * @param {Record<string, unknown>} measured - The files the report does hold
 * @returns {string[]} Repo-relative paths
 */
function sourceFiles(measured) {
	return fs
		.readdirSync('src', { recursive: true })
		.map((file) => path.join('src', file).split(path.sep).join('/'))
		.filter((file) => file.endsWith('.ts') && !file.endsWith('.d.ts'))
		.filter((file) => file in measured || hasCode(file))
		.sort();
}

/**
 * Prints a list of findings under a heading, when there are any.
 * @param {string} heading - What the lines have in common
 * @param {string[]} lines - The findings
 * @param {string} advice - What to do about them
 */
function reportProblems(heading, lines, advice) {
	if (lines.length === 0) {
		return;
	}
	console.error(`\n${heading} (${lines.length}):`);
	for (const line of lines) {
		console.error(`  ${line}`);
	}
	console.error(advice);
}

const run = shapeRun(
	readJson('coverage/coverage-summary.json', 'npm run test:coverage'),
	readJson('coverage/suite-stats.json', 'npm run test:coverage'),
	(absolute) => path.relative(ROOT, absolute).split(path.sep).join('/'),
);

if (process.argv.includes('--update-baseline')) {
	const recorded = fs.existsSync(BASELINE_PATH)
		? readJson(BASELINE_PATH, UPDATE_COMMAND)
		: undefined;
	const { baseline, kept } = updateBaseline(recorded, run);
	fs.writeFileSync(
		BASELINE_PATH,
		`${JSON.stringify(baseline, null, '\t')}\n`,
	);

	console.log(
		`Baseline updated: ${Object.keys(baseline.coverage.files).length} files, ` +
			`${baseline.suite.tests} tests in ${baseline.suite.suites} suites.`,
	);
	reportProblems(
		'Below the recorded value, which was kept',
		kept,
		`Raise the coverage back. A loss that is right is recorded by editing that number in ${BASELINE_PATH}, with the reason in the commit message.`,
	);

	process.exit(kept.length > 0 ? 1 : 0);
}

const baseline = readJson(BASELINE_PATH, UPDATE_COMMAND);
const { regressions, mismatches, improvements } = compareWithBaseline(
	baseline,
	run,
	sourceFiles(run.coverage.files),
);

console.log(
	`Suite: ${run.suite.tests} tests (baseline ${baseline.suite.tests}) in ` +
		`${run.suite.suites} suites (baseline ${baseline.suite.suites})`,
);
for (const line of improvements) {
	console.log(`  improved: ${line}`);
}
reportProblems(
	'Coverage regression',
	regressions,
	'Raise the coverage back; docs/dev/testing.md, section 11, says when a recorded number may move.',
);
reportProblems(
	'The baseline does not match src/',
	mismatches,
	`Run ${UPDATE_COMMAND} and commit ${BASELINE_PATH}. A file missing from the report itself has to be let back in by collectCoverageFrom in jest.config.mjs.`,
);
if (regressions.length + mismatches.length > 0) {
	process.exit(1);
}

console.log('No coverage or suite-size regression.');
