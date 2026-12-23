/**
 * Turns the raw recorder stream of one part into the bytes of its final file.
 * @module recording/segmentEncoding
 */

import type { EncodingWorkerClient } from '../audio/EncodingWorkerClient';
import {
	convertBlobToFormatBuffer,
	convertBlobToWavBuffer,
	isOfflineOnlyFormat,
} from '../audio/AudioFormatConverter';
import { FORMAT_WAV } from '../constants';
import type { RecordingSessionConfig } from '../types';

/** What encoding a part needs from the finalizer. */
export interface SegmentEncodingDeps {
	/** Worker to encode in, or null to encode here. */
	readonly workerClient: EncodingWorkerClient | null;
	/** Receives save progress. */
	readonly report: (percent: number, description: string) => void;
}

/**
 * Encodes a recorder stream in the output format of its session. A stream
 * recorded in that format already is passed on as it is.
 * @param blob - The segments of the stream, joined
 * @param session - Session configuration snapshot
 * @param deps - Worker and progress sink
 * @returns The bytes of the final file
 */
export async function encodeSegments(
	blob: Blob,
	session: RecordingSessionConfig,
	{ workerClient, report }: SegmentEncodingDeps,
): Promise<ArrayBuffer> {
	const { outputFormat } = session;

	if (outputFormat === FORMAT_WAV) {
		report(40, 'Assembling audio...');
		return convertBlobToWavBuffer(blob, { workerClient });
	}

	if (!isOfflineOnlyFormat(outputFormat, session.recorderFormat)) {
		return blob.arrayBuffer();
	}

	report(40, 'Encoding audio...');
	// A rate change is logged where it is made. The intermediate is
	// recorded at the device's rate, which the encoders here take.
	const { data } = await convertBlobToFormatBuffer(
		blob,
		outputFormat,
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
