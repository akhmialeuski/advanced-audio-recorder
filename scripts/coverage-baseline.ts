/**
 * The per-file coverage baseline: what a run is compared with, and what a run may write back.
 *
 * Thresholds are aggregate: one file losing fifteen points while another gains them keeps the group percentage
 * flat. The baseline holds every file, the totals and the size of the suite, and this module compares a run with
 * it. `scripts/coverage-diff.mjs` reads the inputs and prints the outcome.
 */

const METRICS = ['statements', 'branches', 'functions', 'lines'] as const;

/** Percentage points a file may drop before the run counts as a regression. */
const TOLERANCE = 0.01;

/** Covered percentage by metric. */
export type Coverage = Record<(typeof METRICS)[number], number>;

/** How big the suite was, as `scripts/jest-suite-stats-reporter.cjs` writes it. */
export interface SuiteStats {
	suites: number;
	tests: number;
	passed: number;
	failed: number;
	todo: number;
}

/** What `tests/coverage-baseline.json` holds, and the shape a run is reduced to. */
export interface Baseline {
	coverage: { total: Coverage; files: Record<string, Coverage> };
	suite: SuiteStats;
}

/** Jest's `coverage-summary.json`: an entry per absolute path, and one for the total. */
export type CoverageSummary = Record<
	string,
	Record<keyof Coverage, { pct: number }>
>;

/** A run held against the baseline, one line of text per finding. */
export interface Comparison {
	/** A number below the recorded one. */
	regressions: string[];
	/** A file and an entry that do not match up, which leaves one of them unguarded. */
	mismatches: string[];
	/** A total above the recorded one. */
	improvements: string[];
}

/** A baseline to write, and the recorded numbers this run did not reach. */
export interface Update {
	baseline: Baseline;
	kept: string[];
}

/** The four percentages of one summary entry. */
function percentages(entry: CoverageSummary[string]): Coverage {
	return mapMetrics((metric) => entry[metric].pct);
}

/** Builds a coverage record from a value per metric. */
function mapMetrics(value: (metric: keyof Coverage) => number): Coverage {
	return {
		statements: value('statements'),
		branches: value('branches'),
		functions: value('functions'),
		lines: value('lines'),
	};
}

/**
 * Reduces a coverage report to the shape the baseline stores.
 * @param summary - Jest's coverage summary
 * @param suite - The size of the suite that produced it
 * @param toKey - Turns an absolute path into the repo-relative one the baseline uses
 * @returns The run in the baseline's shape, its files in path order
 */
export function shapeRun(
	summary: CoverageSummary,
	suite: SuiteStats,
	toKey: (absolute: string) => string,
): Baseline {
	const { total, ...files } = summary;
	if (!total) {
		throw new Error('The coverage summary has no total.');
	}

	const entries = Object.entries(files).map(
		([absolute, entry]) => [toKey(absolute), percentages(entry)] as const,
	);
	entries.sort(([a], [b]) => (a < b ? -1 : 1));

	return {
		coverage: {
			total: percentages(total),
			files: Object.fromEntries(entries),
		},
		suite,
	};
}

/** The metrics of one record that fell below the other, as lines naming `label`. */
function drops(label: string, before: Coverage, after: Coverage): string[] {
	return METRICS.filter(
		(metric) => after[metric] < before[metric] - TOLERANCE,
	).map(
		(metric) =>
			`${label} ${metric}: ${after[metric].toFixed(2)}% < baseline ${before[metric].toFixed(2)}%`,
	);
}

/** The recorded numbers a run did not reach: totals, files present in both, and the size of the suite. */
function shortfalls(baseline: Baseline, run: Baseline): string[] {
	const files = Object.entries(baseline.coverage.files).flatMap(
		([file, before]) => {
			const after = run.coverage.files[file];
			return after ? drops(file, before, after) : [];
		},
	);

	const sizes = (['tests', 'suites'] as const)
		.filter((size) => run.suite[size] < baseline.suite[size])
		.map(
			(size) =>
				`number of ${size}: ${String(run.suite[size])} < baseline ${String(baseline.suite[size])}`,
		);

	return [
		...drops('total', baseline.coverage.total, run.coverage.total),
		...files,
		...sizes,
	];
}

/**
 * Compares a run with the baseline.
 * @param baseline - The committed baseline
 * @param run - The run in the same shape
 * @param sources - Every src file that has code to run, repo-relative
 * @returns What regressed, what the baseline does not match, and what improved
 */
export function compareWithBaseline(
	baseline: Baseline,
	run: Baseline,
	sources: string[],
): Comparison {
	const present = new Set(sources);
	const recorded = baseline.coverage.files;

	return {
		regressions: shortfalls(baseline, run),
		mismatches: [
			...sources
				.filter((file) => !run.coverage.files[file])
				.map((file) => `not in the coverage report: ${file}`),
			...sources
				.filter((file) => run.coverage.files[file] && !recorded[file])
				.map((file) => `no baseline entry: ${file}`),
			...Object.keys(recorded)
				.filter((file) => !present.has(file))
				.map((file) => `baseline entry without a file: ${file}`),
		],
		improvements: METRICS.filter(
			(metric) =>
				run.coverage.total[metric] >
				baseline.coverage.total[metric] + TOLERANCE,
		).map(
			(metric) =>
				`total ${metric}: ${baseline.coverage.total[metric].toFixed(2)}% -> ${run.coverage.total[metric].toFixed(2)}%`,
		),
	};
}

/** The better of two records, metric by metric. */
function best(before: Coverage | undefined, after: Coverage): Coverage {
	return before
		? mapMetrics((metric) => Math.max(before[metric], after[metric]))
		: after;
}

/**
 * The baseline a run may write: new files in, deleted ones out, improvements raised.
 *
 * A number the run did not reach stays as recorded and is named, because a command that lowered it would turn
 * every regression into a green build by being run once.
 * @param baseline - The committed baseline, absent when there is none yet
 * @param run - The run in the same shape
 * @returns The baseline to write and the numbers it kept against the run
 */
export function updateBaseline(
	baseline: Baseline | undefined,
	run: Baseline,
): Update {
	if (!baseline) {
		return { baseline: run, kept: [] };
	}
	return {
		baseline: {
			coverage: {
				total: best(baseline.coverage.total, run.coverage.total),
				files: Object.fromEntries(
					Object.entries(run.coverage.files).map(([file, after]) => [
						file,
						best(baseline.coverage.files[file], after),
					]),
				),
			},
			suite: {
				...run.suite,
				suites: Math.max(baseline.suite.suites, run.suite.suites),
				tests: Math.max(baseline.suite.tests, run.suite.tests),
			},
		},
		kept: shortfalls(baseline, run),
	};
}
