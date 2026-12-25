/**
 * Property tests: a statement checked on many generated inputs instead of a
 * few chosen ones.
 *
 * The inputs come from one fixed seed, so a run checks the same cases every
 * time and a red build is red for the change it is on. A failure prints the
 * seed, the path to the case, and the smallest input that still fails.
 * `PROPERTY_SEED=<n>` runs other cases, for looking wider by hand.
 * @module tests/helpers/property
 */

import * as fc from 'fast-check';

/** The seed of every run that does not name its own. */
const DEFAULT_SEED = 20261222;

/** Inputs per property: enough to reach the edges, in a fraction of a second. */
const RUNS = 200;

/**
 * Fails when a statement does not hold for some generated input.
 * @param arbitrary - What the inputs are drawn from
 * @param statement - Asserts what has to hold for one input
 */
export function expectForAll<T>(
	arbitrary: fc.Arbitrary<T>,
	statement: (input: T) => void,
): void {
	fc.assert(fc.property(arbitrary, statement), {
		seed: Number(process.env.PROPERTY_SEED ?? DEFAULT_SEED),
		numRuns: RUNS,
	});
}
