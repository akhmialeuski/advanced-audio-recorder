/**
 * Turns speech into the features a voice model reads: 80 log mel filter bank
 * energies per 10 ms frame, computed the way Kaldi computes them, with the
 * mean of every band over the clip taken away.
 *
 * The model was trained on exactly these numbers, so every constant here is
 * part of its contract and none of them is a matter of taste: a different
 * window or band edge does not fail, it quietly makes every voice look less
 * like itself. tests/unit/voiceFeatures.test.ts compares them with the
 * reference implementation's.
 *
 * Pure and free of the DOM: it runs inside the voice worker.
 * @module voices/voiceFeatures
 */

/** Sample rate of the speech the model was trained on, in hertz. */
export const VOICE_SAMPLE_RATE = 16000;

/** Mel bands per frame. */
export const VOICE_MEL_BANDS = 80;

/** Samples in one 25 ms frame. */
const FRAME_LENGTH = 400;

/** Samples between two frames: 10 ms. */
const FRAME_SHIFT = 160;

/** Points of the transform: the power of two that holds one frame. */
const FFT_SIZE = 512;

/** Lower edge of the first band, in hertz. */
const LOW_FREQUENCY = 20;

/** How much of the previous sample each sample is reduced by. */
const PREEMPHASIS = 0.97;

/** Full scale of 16-bit audio, which the energies are expressed in. */
const INT16_SCALE = 32768;

/** Smallest energy the logarithm is taken of: the float32 epsilon. */
const ENERGY_FLOOR = 1.1920928955078125e-7;

/** Features of one clip, frame after frame. */
export interface VoiceFeatures {
	/** Number of frames. */
	readonly frames: number;
	/** {@link VOICE_MEL_BANDS} values per frame, frames one after another. */
	readonly values: Float32Array;
}

/** One triangular band: the spectrum bins it covers and their weights. */
interface MelBand {
	readonly firstBin: number;
	readonly weights: readonly number[];
}

/** Hertz on the mel scale. */
function mel(frequency: number): number {
	return 1127 * Math.log(1 + frequency / 700);
}

/** The bands, evenly spaced on the mel scale up to half the sample rate. */
function melBands(): MelBand[] {
	const low = mel(LOW_FREQUENCY);
	const step = (mel(VOICE_SAMPLE_RATE / 2) - low) / (VOICE_MEL_BANDS + 1);

	return Array.from({ length: VOICE_MEL_BANDS }, (_, band) => {
		const left = low + band * step;
		const right = left + 2 * step;
		const weights: number[] = [];
		let firstBin = 0;

		for (let bin = 0; bin < FFT_SIZE / 2; bin++) {
			const position = mel((bin * VOICE_SAMPLE_RATE) / FFT_SIZE);
			if (position <= left || position >= right) {
				continue;
			}
			if (weights.length === 0) {
				firstBin = bin;
			}
			weights.push(Math.min(position - left, right - position) / step);
		}

		return { firstBin, weights };
	});
}

/**
 * Transforms a frame in place, radix two.
 * @param re - Real parts, {@link FFT_SIZE} of them
 * @param im - Imaginary parts
 */
function transform(re: Float64Array, im: Float64Array): void {
	const size = re.length;

	for (let i = 1, j = 0; i < size; i++) {
		let bit = size >> 1;
		for (; j & bit; bit >>= 1) {
			j ^= bit;
		}
		j ^= bit;
		if (i < j) {
			[re[i], re[j]] = [re[j] as number, re[i] as number];
			[im[i], im[j]] = [im[j] as number, im[i] as number];
		}
	}

	for (let length = 2; length <= size; length <<= 1) {
		const angle = (-2 * Math.PI) / length;
		const half = length >> 1;

		for (let offset = 0; offset < half; offset++) {
			const cos = Math.cos(angle * offset);
			const sin = Math.sin(angle * offset);

			for (let a = offset; a < size; a += length) {
				const b = a + half;
				const bRe = re[b] as number;
				const bIm = im[b] as number;
				const tRe = bRe * cos - bIm * sin;
				const tIm = bRe * sin + bIm * cos;

				re[b] = (re[a] as number) - tRe;
				im[b] = (im[a] as number) - tIm;
				re[a] = (re[a] as number) + tRe;
				im[a] = (im[a] as number) + tIm;
			}
		}
	}
}

/**
 * Loads one frame for the transform: offset removed, high frequencies lifted,
 * and the edges faded with a Hamming window.
 * @param samples - The clip
 * @param start - First sample of the frame
 * @param re - Where the frame goes; the rest is zeroed
 */
function loadFrame(
	samples: Float32Array,
	start: number,
	re: Float64Array,
): void {
	const frame = samples.subarray(start, start + FRAME_LENGTH);
	const offset = frame.reduce((sum, value) => sum + value, 0) / FRAME_LENGTH;

	re.fill(0);
	// The first sample has none before it and is its own predecessor
	let previous = (frame[0] as number) - offset;
	frame.forEach((value, index) => {
		const centred = value - offset;
		const window =
			0.54 - 0.46 * Math.cos((2 * Math.PI * index) / (FRAME_LENGTH - 1));
		re[index] = (centred - PREEMPHASIS * previous) * INT16_SCALE * window;
		previous = centred;
	});
}

/**
 * Takes the clip's mean out of every band, which removes what the microphone
 * and the room add to a voice and leaves what changes in it.
 * @param values - The features, changed in place
 * @param frames - Number of frames
 */
function removeBandMeans(values: Float32Array, frames: number): void {
	for (let band = 0; band < VOICE_MEL_BANDS; band++) {
		let sum = 0;
		for (let i = band; i < values.length; i += VOICE_MEL_BANDS) {
			sum += values[i] as number;
		}
		for (let i = band; i < values.length; i += VOICE_MEL_BANDS) {
			values[i] = (values[i] as number) - sum / frames;
		}
	}
}

/**
 * Computes the features of a clip.
 * @param samples - Mono speech at {@link VOICE_SAMPLE_RATE}, in -1..1
 * @returns The features; no frames when the clip is shorter than one
 */
export function voiceFeatures(samples: Float32Array): VoiceFeatures {
	const frames = Math.max(
		0,
		1 + Math.floor((samples.length - FRAME_LENGTH) / FRAME_SHIFT),
	);
	const values = new Float32Array(frames * VOICE_MEL_BANDS);
	const bands = melBands();
	const re = new Float64Array(FFT_SIZE);
	const im = new Float64Array(FFT_SIZE);

	for (let frame = 0; frame < frames; frame++) {
		loadFrame(samples, frame * FRAME_SHIFT, re);
		im.fill(0);
		transform(re, im);

		bands.forEach(({ firstBin, weights }, band) => {
			const energy = weights.reduce((sum, weight, index) => {
				const bin = firstBin + index;
				const power =
					(re[bin] as number) ** 2 + (im[bin] as number) ** 2;
				return sum + weight * power;
			}, 0);
			values[frame * VOICE_MEL_BANDS + band] = Math.log(
				Math.max(energy, ENERGY_FLOOR),
			);
		});
	}

	removeBandMeans(values, frames);
	return { frames, values };
}
