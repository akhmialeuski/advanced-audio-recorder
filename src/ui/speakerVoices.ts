/**
 * Speaker memory as the rename dialog uses it: the row that tells how the
 * listening is going, the names it suggests, and the voices remembered once
 * names are applied. The dialog stays usable throughout, and a failure here
 * is told without standing in the way of a rename.
 * @module ui/speakerVoices
 */

import { Notice, type Setting, type TFile } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { errorMessage } from '../errors';
import type { SpeakerEntry } from '../sidecar/recordingSidecarModel';
import { CancellationSource } from '../utils/cancellation';
import type { HeardVoices, VoiceMemory } from '../voices/VoiceMemory';
import type { VoiceMatch } from '../voices/voiceMatch';

/** Logs a failure with the recording it concerns. */
function warn(what: string, file: TFile, error: unknown): void {
	console.warn(`${PLUGIN_LOG_PREFIX} ${what} (${file.path}):`, error);
}

/** Logs a failure and tells it. */
function report(what: string, file: TFile, error: unknown): void {
	warn(what, file, error);
	new Notice(`${what}: ${errorMessage(error)}`);
}

/** Listens to the speakers of one recording for one open dialog. */
export class SpeakerVoices {
	private readonly listening = new CancellationSource();
	/** The voices, being listened to; null until the listening starts. */
	private heard: Promise<HeardVoices> | null = null;
	/** Set once names were applied: they need the voices after the close. */
	private remembering = false;

	/**
	 * @param memory - The speaker memory
	 * @param file - The recording
	 * @param status - The row that tells how it is going
	 */
	constructor(
		private readonly memory: VoiceMemory,
		private readonly file: TFile,
		private readonly status: Setting,
	) {}

	/**
	 * Listens to the speakers and tells whom it recognized.
	 * @param speakers - The recording's roster
	 * @param suggest - Takes each speaker recognized
	 */
	async recognize(
		speakers: readonly SpeakerEntry[],
		suggest: (label: string, match: VoiceMatch) => void,
	): Promise<void> {
		try {
			if (!(await this.memory.files.complete())) {
				this.status.setDesc(
					'Two files are missing. Add them in the plugin settings, ' +
						'under "Manage remembered voices".',
				);
				return;
			}

			this.status.setDesc('Listening to the speakers.');
			this.heard = this.memory.listen(
				this.file,
				speakers,
				(done, total) => {
					this.status.setDesc(
						`Listening to the speakers: ${String(done)} of ${String(total)}.`,
					);
				},
				this.listening.token,
			);
			const matches = await this.memory.recognize(await this.heard);

			matches.forEach((match, label) => {
				suggest(label, match);
			});
			this.status.setDesc(
				matches.size === 0
					? 'No voice was recognized. The names you apply are remembered.'
					: `Recognized by voice: ${String(matches.size)} of ${String(speakers.length)}. Check the names before you apply them.`,
			);
		} catch (error) {
			if (
				!this.listening.token.isCancelled() &&
				!this.memory.isUnloaded()
			) {
				warn('The speakers could not be listened to', this.file, error);
				this.status.setDesc(
					`The speakers could not be listened to: ${errorMessage(error)}`,
				);
			}
		}
	}

	/**
	 * Remembers the voices under the names applied. The dialog may close at
	 * once: a listening still in progress is finished for it.
	 * @param names - The name each speaker has now, by label
	 */
	async remember(names: Readonly<Record<string, string>>): Promise<void> {
		if (!this.heard) {
			return;
		}

		this.remembering = true;
		try {
			const remembered = await this.memory.learnWhenHeard(
				this.file,
				this.heard,
				new Map(Object.entries(names)),
			);
			if (remembered.length > 0 && !this.memory.isUnloaded()) {
				new Notice(`Voices remembered: ${remembered.join(', ')}.`);
			}
		} catch (error) {
			report('The voices were not remembered', this.file, error);
		}
	}

	/** Stops the listening, unless applied names still wait for it. */
	dialogClosed(): void {
		if (!this.remembering) {
			this.listening.cancel();
		}
	}
}
