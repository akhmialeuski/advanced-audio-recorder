/**
 * Reads the segments of a track back for a decoder, and writes what it decoded
 * in the format the recording is saved in.
 *
 * A decoder takes the whole container at once, so unlike the paths that only
 * move bytes (see {@link module:recording/assembledFile}) these hold the
 * recording in memory.
 * @module recording/segmentTranscoding
 */

import type { App } from 'obsidian';
import {
	convertBlobToFormatBuffer,
	convertBlobToWavBuffer,
} from '../audio/AudioFormatConverter';
import type { EncodingWorkerClient } from '../audio/EncodingWorkerClient';
import { audioMimeForExtension } from '../audio/formatRegistry';
import { assembleWavFromPcmSegmentFiles } from '../audio/WavEncoder';
import { FORMAT_WAV } from '../constants';
import type { RecordingSessionConfig, RecordingTarget } from '../types';

/**
 * Reads segment files sequentially and accumulates them into one
 * Blob. Appending each segment to a growing Blob (a lazy
 * concatenation in Chromium) keeps at most one raw segment buffer
 * alive at a time, instead of fanning out every read at once and
 * holding the whole recording as ArrayBuffers.
 * @param segmentPaths - Segment files in capture order
 * @param type - MIME type for the resulting Blob
 * @param app - Obsidian App instance
 * @returns Concatenated segment data
 */
export async function readSegmentsAsBlob(
	segmentPaths: readonly string[],
	type: string,
	app: App,
): Promise<Blob> {
	let blob = new Blob([], { type });
	for (const path of segmentPaths) {
		const segment = await app.vault.adapter.readBinary(path);
		blob = new Blob([blob, segment], { type });
	}
	return blob;
}

/**
 * Puts raw PCM segments into a WAV container, which is what the decoder of the
 * Web Audio mix can read.
 * @param target - Recording target with its buffers flushed
 * @param app - Obsidian App instance
 * @returns The track as one WAV
 */
export async function pcmSegmentsAsWavBlob(
	target: RecordingTarget,
	app: App,
): Promise<Blob> {
	const bytes = await assembleWavFromPcmSegmentFiles(
		target.segmentPaths,
		target.pcmChannels,
		target.pcmSampleRate,
		app,
		target.pcmFormat,
	);
	return new Blob([bytes], { type: audioMimeForExtension(FORMAT_WAV) });
}

/**
 * Decodes a recorder stream and encodes it in the session's output format.
 * @param blob - The whole recorder stream
 * @param session - The session it was recorded in
 * @param workerClient - Worker the encoders run in, if there is one
 * @param report - Reports save progress
 * @returns The bytes of the finished file
 */
export async function transcodeRecording(
	blob: Blob,
	session: Pick<RecordingSessionConfig, 'outputFormat' | 'bitrate'>,
	workerClient: EncodingWorkerClient | null,
	report: (percent: number, description: string) => void,
): Promise<ArrayBuffer> {
	if (session.outputFormat === FORMAT_WAV) {
		report(40, 'Assembling audio...');
		return convertBlobToWavBuffer(blob, { workerClient });
	}
	// Offline-only format: decode intermediate blob, re-encode to target
	report(40, 'Encoding audio...');
	// A rate change is logged where it is made. The intermediate is
	// recorded at the device's rate, which the encoders here take.
	const { data } = await convertBlobToFormatBuffer(
		blob,
		session.outputFormat,
		session.bitrate,
		(percent) => {
			report(40 + Math.round(percent * 0.2), 'Encoding audio...');
		},
		// The intermediate blob was recorded at the session
		// bitrate, so a codec-matching remux preserves it
		{ allowRemux: true, workerClient },
	);
	return data;
}
