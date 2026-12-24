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
	isOfflineOnlyFormat,
} from '../audio/AudioFormatConverter';
import type { EncodingWorkerClient } from '../audio/EncodingWorkerClient';
import { audioMimeForExtension } from '../audio/formatRegistry';
import { wavPiecesFromPcmSegmentFiles } from '../audio/WavEncoder';
import { FORMAT_WAV } from '../constants';
import type { RecordingSessionConfig, RecordingTarget } from '../types';
import { segmentPieces, writeAssembledFile } from './assembledFile';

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
 * @returns The track as one WAV, or null when its segments hold no sample
 */
export async function pcmSegmentsAsWavBlob(
	target: RecordingTarget,
	app: App,
): Promise<Blob | null> {
	const pieces: ArrayBuffer[] = [];
	for await (const piece of wavPiecesFromPcmSegmentFiles(
		target.segmentPaths,
		{
			channels: target.pcmChannels,
			sampleRate: target.pcmSampleRate,
			format: target.pcmFormat,
		},
		app,
	)) {
		pieces.push(piece);
	}

	return pieces.length > 0
		? new Blob(pieces, { type: audioMimeForExtension(FORMAT_WAV) })
		: null;
}

/**
 * Decodes a recorder stream and encodes it in the session's output format.
 * @param blob - The whole recorder stream
 * @param session - The session it was recorded in
 * @param workerClient - Worker the encoders run in, if there is one
 * @param report - Reports save progress
 * @returns The bytes of the finished file
 */
async function transcodeRecording(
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

/** Where a recorder stream is written, and how. */
export interface SegmentFileOptions {
	/**
	 * Chooses the path of the final file. Asked when the audio is ready to be
	 * written, since the folder may be renamed during a long encode.
	 */
	readonly resolvePath: () => Promise<string>;
	/** Tag of the device writing the file. */
	readonly device: string;
	/** Session configuration snapshot. */
	readonly session: RecordingSessionConfig;
	/** Worker to encode in, or null to encode here. */
	readonly workerClient: EncodingWorkerClient | null;
	/** Receives save progress. */
	readonly report: (percent: number, description: string) => void;
}

/**
 * Writes the segments of a recorder stream into one file in the output format
 * of the session.
 * @param app - The Obsidian App instance
 * @param segmentPaths - Segment files in capture order
 * @param options - Final path, session, worker and progress sink
 * @returns Path of the file, or null, with no file written, when the segments
 *   hold no data
 */
export async function writeSegmentsToFile(
	app: App,
	segmentPaths: readonly string[],
	{ resolvePath, device, session, workerClient, report }: SegmentFileOptions,
): Promise<string | null> {
	const { outputFormat, recorderFormat } = session;

	if (
		outputFormat !== FORMAT_WAV &&
		!isOfflineOnlyFormat(outputFormat, recorderFormat)
	) {
		// Recorded in the format it is saved in, so its bytes go to the file
		// as they are and never have to be in memory together
		report(60, 'Writing file...');
		return writeAssembledFile(
			app,
			{ path: await resolvePath(), device },
			segmentPieces(segmentPaths, app),
		);
	}

	const blob = await readSegmentsAsBlob(
		segmentPaths,
		session.recorderMimeType,
		app,
	);
	if (blob.size === 0) {
		return null;
	}

	const output = await transcodeRecording(
		blob,
		session,
		workerClient,
		report,
	);
	report(60, 'Writing file...');
	const path = await resolvePath();
	await app.vault.createBinary(path, output);

	return path;
}
