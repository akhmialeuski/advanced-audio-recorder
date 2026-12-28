/**
 * The notice a long audio job keeps on screen while nothing else shows it:
 * a conversion or a split whose dialog was closed, or one started from the
 * command line. It carries the job's progress and the Cancel that stops it.
 *
 * Without it a job with no dialog had nowhere to be stopped from. The
 * dialogs' own background notice only said the job went on, and the command
 * line, whose host hands its handler no signal to interrupt it, said nothing
 * until the job was over.
 * @module ui/JobProgressNotice
 */

import { showActionNotice, type ActionNotice } from '../obsidian/actionNotice';
import type { JobProgress } from '../recording/SourceReplacer';
import {
	CancellationSource,
	type CancellationToken,
} from '../utils/cancellation';

/**
 * A notice with a job's progress and a Cancel button, shown until the job's
 * owner hides it.
 */
export class JobProgressNotice {
	/**
	 * Runs a job that has no dialog of its own with the notice on screen for
	 * as long as it runs, so it reports its progress and can be cancelled,
	 * and removes the notice however the job ends.
	 * @param title - What the job is doing, the notice's prefix
	 * @param job - The job, handed its progress callback and cancellation
	 * @returns What the job returned
	 */
	static async around<T>(
		title: string,
		job: (onProgress: JobProgress, token: CancellationToken) => Promise<T>,
	): Promise<T> {
		const cancellation = new CancellationSource();
		const notice = new JobProgressNotice(title, cancellation);
		try {
			return await job((text, fraction) => {
				notice.setProgress(text, fraction);
			}, cancellation.token);
		} finally {
			notice.hide();
		}
	}

	private notice: ActionNotice;
	/** Set once Cancel was pressed, so later progress does not hide it. */
	private cancelling = false;

	/**
	 * Shows the notice.
	 * @param title - What the job is doing, such as `Converting "take.webm"`,
	 *   which every later progress line is prefixed with
	 * @param cancellation - The job's cancellation, which Cancel pulls
	 * @param initialText - What the notice reads before any progress arrives
	 */
	constructor(
		private readonly title: string,
		cancellation: CancellationSource,
		initialText = `${title}...`,
	) {
		// Timeout 0 keeps the notice until the job's owner hides it.
		this.notice = showActionNotice(
			initialText,
			[
				{
					label: 'Cancel',
					run: () => {
						this.cancelling = true;
						// The press took the notice down, and the job still
						// has to wind up: without this one nothing on screen
						// would say so.
						this.notice = showActionNotice(
							`${this.title}: cancelling...`,
							[],
							0,
						);
						cancellation.cancel();
					},
				},
			],
			0,
		);
	}

	/**
	 * Shows the job's latest progress.
	 * @param text - Progress text; an empty string leaves the notice as it is
	 * @param fraction - The share of the work done, 0 to 1, when it is known
	 */
	setProgress(text: string, fraction?: number): void {
		if (text !== '' && !this.cancelling) {
			this.notice.setText(`${this.title}: ${text}`, fraction);
		}
	}

	/** Removes the notice, once the job is over however it ended. */
	hide(): void {
		this.notice.hide();
	}
}
