/**
 * Tests for the per-file coverage guard: what it reports when a run is held
 * against the baseline, and what `npm run test:baseline` may write back.
 * @module tests/unit/coverageBaseline.test
 */

import {
	type Baseline,
	compareWithBaseline,
	type Coverage,
	shapeRun,
	updateBaseline,
} from '../../scripts/coverage-baseline';

const FULL: Coverage = {
	statements: 100,
	branches: 100,
	functions: 100,
	lines: 100,
};

/** A baseline or a run over the given files, fully covered unless said otherwise. */
function state(
	files: Record<string, Partial<Coverage>>,
	options: {
		total?: Partial<Coverage>;
		tests?: number;
		suites?: number;
	} = {},
): Baseline {
	return {
		coverage: {
			total: { ...FULL, ...options.total },
			files: Object.fromEntries(
				Object.entries(files).map(([file, coverage]) => [
					file,
					{ ...FULL, ...coverage },
				]),
			),
		},
		suite: {
			suites: options.suites ?? 2,
			tests: options.tests ?? 10,
			passed: options.tests ?? 10,
			failed: 0,
			todo: 0,
		},
	};
}

const CLEAN = { regressions: [], mismatches: [], improvements: [] };

describe('comparing a run with the baseline', () => {
	it('finds nothing in a run that matches it', () => {
		const same = state({ 'src/a.ts': {} });

		expect(compareWithBaseline(same, same, ['src/a.ts'])).toEqual(CLEAN);
	});

	it.each([
		{
			name: 'a file that lost coverage',
			run: state({ 'src/a.ts': { branches: 80 } }),
			expected: 'src/a.ts branches: 80.00% < baseline 100.00%',
		},
		{
			name: 'a total that fell',
			run: state({ 'src/a.ts': {} }, { total: { lines: 99 } }),
			expected: 'total lines: 99.00% < baseline 100.00%',
		},
		{
			name: 'a suite with fewer tests',
			run: state({ 'src/a.ts': {} }, { tests: 9 }),
			expected: 'number of tests: 9 < baseline 10',
		},
		{
			name: 'a suite with fewer files',
			run: state({ 'src/a.ts': {} }, { suites: 1 }),
			expected: 'number of suites: 1 < baseline 2',
		},
	])('reports $name as a regression', ({ run, expected }) => {
		const baseline = state({ 'src/a.ts': {} });

		expect(compareWithBaseline(baseline, run, ['src/a.ts'])).toEqual({
			...CLEAN,
			regressions: [expected],
		});
	});

	it.each([
		{
			name: 'a file the baseline has no entry for',
			baseline: state({}),
			run: state({ 'src/new.ts': { lines: 0 } }),
			sources: ['src/new.ts'],
			expected: 'no baseline entry: src/new.ts',
		},
		{
			name: 'an entry whose file is gone',
			baseline: state({ 'src/old.ts': {} }),
			run: state({}),
			sources: [],
			expected: 'baseline entry without a file: src/old.ts',
		},
		{
			name: 'a file the report leaves out',
			baseline: state({ 'src/a.ts': {} }),
			run: state({}),
			sources: ['src/a.ts'],
			expected: 'not in the coverage report: src/a.ts',
		},
	])('reports $name', ({ baseline, run, sources, expected }) => {
		expect(compareWithBaseline(baseline, run, sources)).toEqual({
			...CLEAN,
			mismatches: [expected],
		});
	});

	it('names a total that rose', () => {
		const baseline = state({}, { total: { lines: 90 } });

		expect(compareWithBaseline(baseline, state({}), [])).toEqual({
			...CLEAN,
			improvements: ['total lines: 90.00% -> 100.00%'],
		});
	});
});

describe('updating the baseline', () => {
	it('records the run as it is when there is no baseline yet', () => {
		const run = state({ 'src/a.ts': { lines: 50 } });

		expect(updateBaseline(undefined, run)).toEqual({
			baseline: run,
			kept: [],
		});
	});

	it('adds new files, drops deleted ones, and raises improvements', () => {
		const run = state({ 'src/a.ts': {}, 'src/new.ts': { lines: 70 } });

		const update = updateBaseline(
			state({ 'src/a.ts': { lines: 90 }, 'src/old.ts': {} }),
			run,
		);

		expect(update).toEqual({ baseline: run, kept: [] });
	});

	it('keeps and names a recorded number the run did not reach', () => {
		const recorded = state({ 'src/a.ts': {} });

		const update = updateBaseline(
			recorded,
			state({ 'src/a.ts': { functions: 75 } }, { tests: 9 }),
		);

		expect(update.baseline.coverage).toEqual(recorded.coverage);
		expect(update.baseline.suite.tests).toBe(10);
		expect(update.kept).toEqual([
			'src/a.ts functions: 75.00% < baseline 100.00%',
			'number of tests: 9 < baseline 10',
		]);
	});
});

describe('shaping a coverage report', () => {
	const pct = {
		statements: { pct: 1 },
		branches: { pct: 2 },
		functions: { pct: 3 },
		lines: { pct: 4 },
	};
	const { suite } = state({});

	it('keys the files by repo path, in order', () => {
		const shaped = shapeRun(
			{ '/repo/src/b.ts': pct, total: pct, '/repo/src/a.ts': pct },
			suite,
			(absolute) => absolute.replace('/repo/', ''),
		);

		const numbers = { statements: 1, branches: 2, functions: 3, lines: 4 };
		expect(Object.entries(shaped.coverage.files)).toEqual([
			['src/a.ts', numbers],
			['src/b.ts', numbers],
		]);
		expect(shaped.coverage.total).toEqual(numbers);
	});

	it('refuses a report without a total', () => {
		expect(() => shapeRun({}, suite, (file) => file)).toThrow('no total');
	});
});
