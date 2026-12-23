/**
 * Measures how long a recording is before a run, which every priced line of
 * the cost estimate is sized by.
 * @module transcription/RecordingProbe
 */

import type { TFile, Vault } from 'obsidian';
import { readAudioMetadata } from '../utils/AudioFileAnalyzer';

/** One measurement of one recording, made at most once. */
export class RecordingProbe {
	/** Length in seconds; null while unknown and when it could not be read. */
	durationSeconds: number | null = null;
	/** Whether the measurement ended, successfully or not. */
	finished = false;
	/**
	 * The bytes read for the measurement, kept so the run can reuse them
	 * instead of reading the whole file a second time.
	 */
	bytes: ArrayBuffer | null = null;
	private started = false;

	/**
	 * @param vault - The vault the recording is read from
	 * @param file - The recording
	 * @param onFinished - Told once, when the measurement ended
	 */
	constructor(
		private readonly vault: Pick<Vault, 'readBinary'>,
		private readonly file: TFile,
		private readonly onFinished: () => void,
	) {}

	/** Starts measuring, unless that was done before. */
	start(): void {
		if (this.started) {
			return;
		}
		this.started = true;
		void this.measure();
	}

	/** Drops the bytes, so a large recording is not held after its run. */
	releaseBytes(): void {
		this.bytes = null;
	}

	/**
	 * Reads the length. The container headers answer for most files and cost
	 * nothing, but a recorder writing live leaves no duration in the segment
	 * it has not finished, which is this plugin's own output - so the read
	 * goes on to the browser rather than giving up on the files the plugin
	 * produces itself. A length none of them could read stays null: priced as
	 * a number it would put a confident zero on every line of the estimate,
	 * which is the one answer worse than no answer.
	 */
	private async measure(): Promise<void> {
		try {
			this.bytes = await this.vault.readBinary(this.file);
			const metadata = await readAudioMetadata(
				this.bytes,
				this.file.path,
			);
			this.durationSeconds = metadata?.durationSeconds ?? null;
		} catch {
			this.durationSeconds = null;
			this.bytes = null;
		}

		this.finished = true;
		this.onFinished();
	}
}
