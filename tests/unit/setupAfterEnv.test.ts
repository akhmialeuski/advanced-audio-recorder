/**
 * Tests for the per-test reset in tests/setupAfterEnv.ts.
 * @module tests/unit/setupAfterEnv.test
 */

describe('the clock a test starts from', () => {
	// Each case leaves fake timers behind, so whichever runs second finds
	// them unless the shared teardown took them down.
	it.each(['one test', 'another test'])(
		'is the real one for %s in a file that fakes it',
		() => {
			const startedOnFakeClock = 'clock' in setTimeout;

			jest.useFakeTimers();

			expect(startedOnFakeClock).toBe(false);
		},
	);
});
