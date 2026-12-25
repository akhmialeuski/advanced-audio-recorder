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
import type { SpeakerNameEntry } from '../speakers/speakerRename';
import { CancellationSource } from '../utils/cancellation';
import type { HeardVoices, VoiceMemory } from '../voices/VoiceMemory';
import type { VoiceMatch } from '../voices/voiceMatch';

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
			if (!this.listening.token.isCancelled()) {
				this.warn('The speakers could not be listened to', error);
				this.status.setDesc(
					`The speakers could not be listened to: ${errorMessage(error)}`,
				);
			}
		}
	}

	/**
	 * Remembers the voices under the names applied. The dialog may close at
	 * once: a listening still in progress is finished for it.
	 * @param entries - The names applied, by speaker label
	 */
	async remember(entries: readonly SpeakerNameEntry[]): Promise<void> {
		if (!this.heard) {
			return;
		}

		this.remembering = true;
		try {
			const names = await this.memory.learn(
				this.file,
				await this.heard,
				new Map(entries.map(({ label, name }) => [label, name])),
			);
			if (names.length > 0) {
				new Notice(`Voices remembered: ${names.join(', ')}.`);
			}
		} catch (error) {
			this.warn('The voices were not remembered', error);
			new Notice(
				`The voices were not remembered: ${errorMessage(error)}`,
			);
		}
	}

	/** Forgets what was learned from this recording, its names being undone. */
	async forget(): Promise<void> {
		try {
			await this.memory.store.learn(this.file.path, []);
		} catch (error) {
			this.warn('The voices were not forgotten', error);
			new Notice(`The voices were not forgotten: ${errorMessage(error)}`);
		}
	}

	/** Stops the listening, unless applied names still wait for it. */
	dialogClosed(): void {
		if (!this.remembering) {
			this.listening.cancel();
		}
	}

	/** Logs a failure with the recording it concerns. */
	private warn(what: string, error: unknown): void {
		console.warn(
			`${PLUGIN_LOG_PREFIX} ${what} (${this.file.path}):`,
			error,
		);
	}
}
