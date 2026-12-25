/**
 * Tests for the features the voice model takes. The expected numbers are what
 * kaldi-native-fbank 1.x computes for the same signal with the options the
 * model was trained with, so a difference here is a difference to the model.
 * @module tests/unit/voiceFeatures.test
 */

import { VOICE_MEL_BANDS, voiceFeatures } from 'src/voices/voiceFeatures';

/** Two tones and a sweep: something in every band. */
const signal = Float32Array.from(
	{ length: 4000 },
	(_, x) =>
		0.3 * Math.sin(x * 0.05) +
		0.1 * Math.sin(x * 0.31) +
		0.05 * Math.sin(x * x * 0.0007),
);

describe('voiceFeatures', () => {
	it.each([
		[0, [0.0398, -0.0107, 6.5888, -0.4562, -4.4508, -3.7727]],
		[11, [0.0629, -0.0147, -0.294, -1.18, -2.6687, 5.8292]],
		[22, [0.0747, -0.0212, 0.0962, 0.7138, -1.5341, -2.7981]],
	])('agrees with kaldi in frame %i', (frame, expected) => {
		const { values } = voiceFeatures(signal);

		const bands = [0, 5, 20, 40, 60, 79].map(
			(band) => values[frame * VOICE_MEL_BANDS + band],
		);

		expected.forEach((value, index) => {
			expect(bands[index]).toBeCloseTo(value, 2);
		});
	});

	it('gives a frame every 10 ms that a whole window fits in', () => {
		expect(voiceFeatures(signal).frames).toBe(23);
	});

	it('gives no frame for a clip shorter than one window', () => {
		expect(voiceFeatures(new Float32Array(399)).frames).toBe(0);
	});
});
