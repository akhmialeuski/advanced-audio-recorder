/**
 * Speaker memory: a person named once is recognized by voice in later
 * recordings. The rename dialog asks it who the speakers are and tells it the
 * names that were applied. Everything runs on the device.
 * @module voices/VoiceMemory
 */

import type { App, TFile } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import type { SpeakerEntry } from '../sidecar/recordingSidecarModel';
import { onCancelled, type CancellationToken } from '../utils/cancellation';
import { VoiceEngine } from './VoiceEngine';
import { VoiceStore } from './VoiceStore';
import { planVoiceClips, withVoiceClips } from './voiceClips';
import { VoiceModelFiles } from './voiceModelFiles';
import {
	averageVoice,
	matchVoice,
	type VoiceMatch,
	type VoiceVector,
} from './voiceMatch';

/** The voices heard in one recording, by speaker label. */
export type HeardVoices = ReadonlyMap<string, VoiceVector>;

/** How far the listening got: speakers done, of how many. */
export type ListenProgress = (done: number, total: number) => void;

/** Recognizes and learns the voices of recordings. */
export class VoiceMemory {
	/** The runtime and the model. */
	readonly files: VoiceModelFiles;
	/** The remembered voices. */
	readonly store: VoiceStore;

	/**
	 * @param app - Obsidian App
	 * @param getSettings - Returns the live settings
	 * @param workerSource - The bundled voice worker, null when the build
	 * carries none
	 * @param folder - Vault path of the plugin folder, null when unknown
	 * @param unloadToken - Cancelled when the plugin unloads
	 */
	constructor(
		private readonly app: App,
		private readonly getSettings: () => AudioRecorderSettings,
		private readonly workerSource: string | null,
		folder: string | null,
		private readonly unloadToken: CancellationToken,
	) {
		this.files = new VoiceModelFiles(app, folder);
		this.store = new VoiceStore(app, folder);
	}

	/** Whether speaker memory is switched on. */
	isEnabled(): boolean {
		return this.getSettings().speakerVoiceMemoryEnabled;
	}

	/**
	 * Listens to the speakers of a recording.
	 * @param file - The recording
	 * @param speakers - Its roster
	 * @param onProgress - Told after every speaker
	 * @param token - Stops the listening at once
	 * @returns A voice per speaker who talks long enough to have one
	 */
	async listen(
		file: TFile,
		speakers: readonly SpeakerEntry[],
		onProgress: ListenProgress,
		token: CancellationToken,
	): Promise<HeardVoices> {
		if (this.workerSource === null) {
			throw new Error('This build carries no voice worker');
		}

		const engine = await VoiceEngine.open(
			this.workerSource,
			await this.files.read(),
		);
		const detach = [token, this.unloadToken].map((stop) =>
			onCancelled(stop, () => {
				engine.close();
			}),
		);
		try {
			return await withVoiceClips(this.app, file, async (read) => {
				const heard = new Map<string, VoiceVector>();
				for (const [index, entry] of speakers.entries()) {
					const vectors: Float32Array[] = [];
					for (const clip of planVoiceClips(entry)) {
						vectors.push(await engine.embed(await read(clip)));
					}
					if (vectors.length > 0) {
						heard.set(entry.label, averageVoice(vectors));
					}
					onProgress(index + 1, speakers.length);
				}
				return heard;
			});
		} finally {
			detach.forEach((stop) => {
				stop();
			});
			engine.close();
		}
	}

	/**
	 * Finds who the voices belong to.
	 * @param heard - The voices of a recording
	 * @returns The person recognized, by speaker label
	 */
	async recognize(heard: HeardVoices): Promise<Map<string, VoiceMatch>> {
		const people = await this.store.people();
		const matches = new Map<string, VoiceMatch>();
		for (const [label, voice] of heard) {
			const match = matchVoice(voice, people);
			if (match) {
				matches.set(label, match);
			}
		}
		return matches;
	}

	/**
	 * Follows a recording that was renamed or moved.
	 * @param oldPath - Path it had
	 * @param newPath - Path it has
	 */
	followRename(oldPath: string, newPath: string): void {
		this.store.renameRecording(oldPath, newPath).catch((error: unknown) => {
			console.warn(
				`${PLUGIN_LOG_PREFIX} The remembered voices did not follow ${oldPath}:`,
				error,
			);
		});
	}

	/**
	 * Remembers the voices of a recording under the names given to them,
	 * correcting whatever was learned from it before.
	 * @param file - The recording
	 * @param heard - Its voices
	 * @param names - The name of each speaker, '' for one left unnamed
	 * @returns The names remembered, each once
	 */
	async learn(
		file: TFile,
		heard: HeardVoices,
		names: ReadonlyMap<string, string>,
	): Promise<string[]> {
		const voices = [...heard].flatMap(([label, vector]) => {
			const name = names.get(label)?.trim() ?? '';
			return name === '' ? [] : [{ name, vector }];
		});
		await this.store.learn(file.path, voices);
		return [...new Set(voices.map(({ name }) => name))];
	}
}
