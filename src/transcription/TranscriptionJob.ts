/**
 * One transcription at a time, as a surface follows it: whether it runs, how
 * far it is, how long it has taken, what it has cost so far, and the cancel.
 * It knows nothing of the window that shows this, so it can be tested without
 * one, and a window that is minimized or reopened keeps the same job.
 * @module transcription/TranscriptionJob
 */

import type { SaveProgress } from '../types';
import { CancellationSource } from '../utils/cancellation';
import { formatUsd } from './costs';
import type {
	RecordingTranscriber,
	RecordingTranscriptionRequest,
	TranscriptionRunOutcome,
} from './RecordingTranscriber';
import type { TranscribeRunCost } from './TranscriptionService';

/** Status label shown before the engine reports a finer-grained stage. */
const DEFAULT_TRANSCRIBE_LABEL = 'Transcribing...';

/** How often the elapsed time is reported, in milliseconds. */
const ELAPSED_INTERVAL_MS = 1000;

/** What a job tells the surface that shows it. */
export interface TranscriptionJobEvents {
	/** The job started, or ended whichever way it did. */
	onRunningChange(running: boolean): void;
	/** How far the job is, in percent and in words. */
	onProgress(progress: SaveProgress): void;
	/** Whole seconds since the job started, at its start and every second. */
	onElapsed(seconds: number): void;
	/** What the parts finished so far cost, '' while there is no figure. */
	onCostSoFar(text: string): void;
}

/** A run as the surface describes it; what follows it is the job's own. */
export type TranscriptionJobRequest = Omit<
	RecordingTranscriptionRequest,
	'token' | 'onProgress' | 'onCost'
>;

/** Runs transcriptions, at most one at a time. */
export class TranscriptionJob {
	/**
	 * The run's cancellation, replaced whenever a run starts, so a cancel of
	 * a previous attempt cannot leave the next one starting out cancelled.
	 */
	private cancellation = new CancellationSource();
	private active = false;
	private latest: SaveProgress = {
		percent: 0,
		description: DEFAULT_TRANSCRIBE_LABEL,
	};
	/** Interval of the elapsed-time reports, null when stopped. */
	private timer: number | null = null;

	/**
	 * @param transcriber - Runs the transcription with the plugin's services
	 * @param events - The surface that shows the job
	 */
	constructor(
		private readonly transcriber: Pick<RecordingTranscriber, 'transcribe'>,
		private readonly events: TranscriptionJobEvents,
	) {}

	/** Whether a transcription is in flight. */
	get running(): boolean {
		return this.active;
	}

	/** The progress reported last. */
	get progress(): SaveProgress {
		return this.latest;
	}

	/**
	 * Runs one transcription. The settings are copied, so a control changed
	 * while the run is in flight cannot change it.
	 * @param request - The run
	 * @returns How it ended
	 * @throws Error when a run is already in flight; ask {@link running}
	 */
	async run(
		request: TranscriptionJobRequest,
	): Promise<TranscriptionRunOutcome> {
		if (this.active) {
			throw new Error('A transcription is already running.');
		}

		const settings = { ...request.settings };
		this.active = true;
		this.cancellation = new CancellationSource();

		this.startTimer();
		this.events.onRunningChange(true);
		this.report(0, DEFAULT_TRANSCRIBE_LABEL);
		this.events.onCostSoFar('');

		try {
			return await this.transcriber.transcribe({
				...request,
				settings,
				token: this.cancellation.token,
				onProgress: (fraction, label) => {
					this.report(fraction, label);
				},
				onCost: (cost) => {
					if (settings.transcriptionShowCostEstimates) {
						this.reportCost(cost);
					}
				},
			});
		} finally {
			this.active = false;
			this.stopTimer();
			this.events.onRunningChange(false);
		}
	}

	/**
	 * Cancels the run in flight: flags the token the run checks between parts
	 * and aborts the current request where the transport supports it.
	 */
	cancel(): void {
		this.cancellation.cancel();
	}

	/** Ends the job with the surface that showed it. */
	abandon(): void {
		if (this.active) {
			this.cancel();
		}
		this.stopTimer();
	}

	private report(fraction: number, description: string): void {
		// The bars that show it bring the number into 0..100 themselves.
		this.latest = { percent: fraction * 100, description };
		this.events.onProgress(this.latest);
	}

	/** Reports the cost so far, once the finished parts priced to something. */
	private reportCost({ usd }: TranscribeRunCost): void {
		if (usd !== null && usd > 0) {
			this.events.onCostSoFar(`Cost so far: ~${formatUsd(usd)}`);
		}
	}

	private startTimer(): void {
		const startedAt = Date.now();
		const tick = (): void => {
			this.events.onElapsed(Math.floor((Date.now() - startedAt) / 1000));
		};
		this.stopTimer();
		tick();
		this.timer = window.setInterval(tick, ELAPSED_INTERVAL_MS);
	}

	private stopTimer(): void {
		if (this.timer !== null) {
			window.clearInterval(this.timer);
			this.timer = null;
		}
	}
}
