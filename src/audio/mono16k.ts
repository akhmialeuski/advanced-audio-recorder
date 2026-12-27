/**
 * Decoded sound as speech models take it: one channel at 16 kHz.
 *
 * The resampling stays with the OfflineAudioContext rather than moving to
 * mediabunny's resampler, which interpolates linearly with no low-pass filter
 * in front, so taking 48 kHz down to 16 kHz through it folds what lies above
 * 8 kHz back into the band speech recognition listens to. Which engine's
 * resampler is the better one is a measurement nobody has made here, and
 * swapping one for the other changes the audio every engine transcribes and
 * every voice is recognized by, so the one the uploads were always built with
 * is kept.
 * @module audio/mono16k
 */

import { TRANSCRIBE_SAMPLE_RATE } from '../constants';

/**
 * Mixes decoded audio down to one channel and resamples it to 16 kHz.
 * @param buffer - The decoded audio
 * @returns The samples, none for audio of no length
 */
export async function renderMono16k(
	buffer: AudioBuffer,
): Promise<Float32Array> {
	const frameCount = Math.round(buffer.duration * TRANSCRIBE_SAMPLE_RATE);
	if (!Number.isFinite(frameCount) || frameCount <= 0) {
		return new Float32Array(0);
	}

	const offline = new OfflineAudioContext(
		1,
		frameCount,
		TRANSCRIBE_SAMPLE_RATE,
	);
	const source = offline.createBufferSource();
	source.buffer = buffer;
	source.connect(offline.destination);
	source.start();

	const rendered = await offline.startRendering();
	return rendered.getChannelData(0);
}
