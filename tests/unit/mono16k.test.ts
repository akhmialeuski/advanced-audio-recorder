/**
 * Tests for the 16 kHz mono rendering when there is nothing to render, which
 * an OfflineAudioContext would refuse with an error.
 * @module tests/unit/mono16k.test
 */

import { renderMono16k } from 'src/audio/mono16k';
import { partial } from '../helpers/doubles';

describe('renderMono16k', () => {
	it.each([0, Number.NaN])(
		'gives no samples for a duration of %s',
		async (duration) => {
			const samples = await renderMono16k(
				partial<AudioBuffer>({ duration }),
			);

			expect(samples).toHaveLength(0);
		},
	);
});
