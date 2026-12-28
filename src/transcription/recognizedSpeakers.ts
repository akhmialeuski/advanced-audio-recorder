/**
 * Finds out by voice who the speakers of a finished run are, before anything
 * is written. The voices belong to the speaker memory; this module knows
 * which speakers to ask it about, and that a run already paid for goes on
 * whatever the answer.
 * @module transcription/recognizedSpeakers
 */

import { Notice, type TFile } from 'obsidian';
import {
	PLUGIN_LOG_PREFIX,
	TRANSCRIBE_CHUNK_PROGRESS_CEILING,
} from '../constants';
import { errorMessage } from '../errors';
import type { SpeakerEntry } from '../sidecar/recordingSidecarModel';
import type { CancellationToken } from '../utils/cancellation';
import { rethrowIfRunCancelled, throwIfRunCancelled } from './runCancellation';
import type { RunProgress } from './runPasses';
import {
	applicableNames,
	confirmedOnly,
	freshRoster,
	type TranscriptionSidecarAccess,
} from './storedSpeakerNames';
import type { Transcript } from './TranscriptTypes';

/**
 * Listens to speakers of a recording and tells who they are.
 * @param file - The recording
 * @param speakers - The speakers asked about
 * @param onProgress - Told after every speaker: how many are done, of how many
 * @param token - Stops the listening at once
 * @returns The name of each speaker recognized, the surest first
 * @throws Error, in words for the user, when nobody can be recognized
 */
export type SpeakerRecognizer = (
	file: TFile,
	speakers: readonly SpeakerEntry[],
	onProgress: (done: number, total: number) => void,
	token: CancellationToken,
) => Promise<ReadonlyMap<string, string>>;

/** The run whose speakers are asked about. */
export interface RecognizedRun {
	readonly file: TFile;
	readonly sidecar: Pick<TranscriptionSidecarAccess, 'getTranscript'>;
	readonly recognize: SpeakerRecognizer;
	readonly token: CancellationToken;
	readonly onProgress?: RunProgress | undefined;
}

/**
 * Asks who the speakers are whom the user has not named. One who was only
 * recognized by an earlier run is asked about again, because the engine may
 * have numbered the speakers another way.
 * @param transcript - The transcript with the engine's labels
 * @param run - The run
 * @returns The names by label, the surest first; null when nobody was asked
 * about or the listening failed, which the user is told
 * @throws TranscriptionCancelledError when the run was cancelled meanwhile
 */
export async function recognizeRunSpeakers(
	transcript: Transcript,
	run: RecognizedRun,
): Promise<ReadonlyMap<string, string> | null> {
	const { file, token } = run;
	try {
		const { speakers: stored } = await run.sidecar.getTranscript(file.path);
		const { names: given } = applicableNames(
			confirmedOnly(stored),
			transcript.speakers,
		);
		const unnamed = freshRoster(transcript).filter(
			({ label }) => given[label] === undefined,
		);
		if (unnamed.length === 0) {
			return null;
		}

		const tell = (done: number, total: number): void => {
			run.onProgress?.(
				TRANSCRIBE_CHUNK_PROGRESS_CEILING,
				`Listening to the speakers: ${String(done)} of ${String(total)}`,
			);
		};
		tell(0, unnamed.length);

		const names = await run.recognize(file, unnamed, tell, token);
		throwIfRunCancelled(token);
		return names;
	} catch (error) {
		rethrowIfRunCancelled(error, token);
		console.warn(
			`${PLUGIN_LOG_PREFIX} The speakers of ${file.path} were not recognized by voice:`,
			error,
		);
		new Notice(
			`The speakers were not recognized by voice: ${errorMessage(error)}`,
		);
		return null;
	}
}
