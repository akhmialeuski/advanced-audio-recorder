/**
 * Speaker memory: a person named once is recognized by voice in later
 * recordings. The rename dialog asks it who the speakers are and tells it the
 * names that were applied. Everything runs on the device.
 * @module voices/VoiceMemory
 */

import { TFile, type App, type TAbstractFile } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import type { SpeakerEntry } from '../sidecar/recordingSidecarModel';
import { isAudioFile } from '../utils/audioFile';
import {
	CancellationSource,
	onCancelled,
	throwIfCancelled,
	type CancellationToken,
} from '../utils/cancellation';
import { VoiceEngine } from './VoiceEngine';
import { VoiceStore } from './VoiceStore';
import {
	planVoiceClips,
	VOICE_CLIP_MIN_SAMPLES,
	withVoiceClips,
	type ClipReader,
} from './voiceClips';
import { VoiceModelFiles, type PluginFilePath } from './voiceModelFiles';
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

/** Voices to be learned once the listening that hears them is over. */
interface PromisedLearning {
	/** Cancelled when all of the recording or everyone is forgotten. */
	readonly source: CancellationSource;
	/** The name of each speaker, without the people forgotten meanwhile. */
	readonly names: Map<string, string>;
}

/** Takes people out of what is still to be learned. */
function dropNames(
	{ names }: PromisedLearning,
	dropped: ReadonlySet<string>,
): void {
	names.forEach((given, label) => {
		if (dropped.has(given.trim())) {
			names.delete(label);
		}
	});
}

/** Recognizes and learns the voices of recordings. */
export class VoiceMemory {
	/** The runtime and the model. */
	readonly files: VoiceModelFiles;
	/** The remembered voices. */
	readonly store: VoiceStore;
	/** What is still to be learned, by recording. */
	private readonly promised = new Map<TFile, PromisedLearning>();

	/**
	 * @param app - Obsidian App
	 * @param getSettings - Returns the live settings
	 * @param workerSource - The bundled voice worker, null when the build
	 * carries none
	 * @param resolvePath - Finds a file of the plugin folder
	 * @param unloadToken - Cancelled when the plugin unloads
	 */
	constructor(
		private readonly app: App,
		private readonly getSettings: () => AudioRecorderSettings,
		private readonly workerSource: string | null,
		resolvePath: PluginFilePath,
		private readonly unloadToken: CancellationToken,
	) {
		this.files = new VoiceModelFiles(app, resolvePath);
		this.store = new VoiceStore(app, resolvePath);
	}

	/** Whether speaker memory is switched on. */
	isEnabled(): boolean {
		return this.getSettings().speakerVoiceMemoryEnabled;
	}

	/** Whether the plugin is gone, so nothing may be shown or written. */
	isUnloaded(): boolean {
		return this.unloadToken.isCancelled();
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

		const files = await this.files.read();
		const stops = [token, this.unloadToken];
		stops.forEach(throwIfCancelled);

		const engine = await VoiceEngine.open(this.workerSource, files);
		const detach = stops.map((stop) =>
			onCancelled(stop, () => {
				engine.close();
			}),
		);

		try {
			return await withVoiceClips(this.app, file, async (read) => {
				const heard = new Map<string, VoiceVector>();

				for (const [index, entry] of speakers.entries()) {
					const voice = await this.hear(engine, read, entry);
					if (voice) {
						heard.set(entry.label, voice);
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

	/** Listens to one speaker; null when none of their clips holds a voice. */
	private async hear(
		engine: VoiceEngine,
		read: ClipReader,
		entry: SpeakerEntry,
	): Promise<VoiceVector | null> {
		const vectors: Float32Array[] = [];
		for (const clip of planVoiceClips(entry)) {
			const samples = await read(clip);
			if (samples.length >= VOICE_CLIP_MIN_SAMPLES) {
				vectors.push(await engine.embed(samples));
			}
		}
		return vectors.length > 0 ? averageVoice(vectors) : null;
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
	 * Recognizes speakers of a recording that was just transcribed. Nothing is
	 * learned from it: only names the user applied teach a voice.
	 * @param file - The recording
	 * @param speakers - The speakers asked about
	 * @param onProgress - Told after every speaker
	 * @param token - Stops the listening at once
	 * @returns The name of each speaker recognized, the surest first
	 * @throws Error, in words for the user, when nobody can be recognized
	 */
	async recognizeSpeakers(
		file: TFile,
		speakers: readonly SpeakerEntry[],
		onProgress: ListenProgress,
		token: CancellationToken,
	): Promise<ReadonlyMap<string, string>> {
		if (!(await this.files.complete())) {
			throw new Error(
				'two files are missing. Add them in the plugin settings, ' +
					'under "Manage remembered voices".',
			);
		}
		if ((await this.store.people()).length === 0) {
			throw new Error(
				'nobody is remembered yet. Name the speakers of a recording ' +
					'with "Rename speakers" first.',
			);
		}

		const heard = await this.listen(file, speakers, onProgress, token);
		const matches = [...(await this.recognize(heard))];
		return new Map(
			matches
				.sort(
					([, left], [, right]) => right.similarity - left.similarity,
				)
				.map(([label, { name }]) => [label, name]),
		);
	}

	/**
	 * Follows a recording that was renamed or moved. It is told of everything
	 * renamed in the vault, and reads the voices for a recording alone.
	 * @param file - What was renamed, under its new path
	 * @param oldPath - Path it had
	 */
	followRename(file: TAbstractFile, oldPath: string): void {
		if (!(file instanceof TFile) || !isAudioFile(file)) {
			return;
		}

		this.store
			.renameRecording(oldPath, file.path)
			.catch((error: unknown) => {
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
	 * @returns The names remembered, each once; none once the plugin is gone
	 */
	async learn(
		file: TFile,
		heard: HeardVoices,
		names: ReadonlyMap<string, string>,
	): Promise<string[]> {
		if (this.isUnloaded()) {
			return [];
		}

		const voices = [...heard].flatMap(([label, vector]) => {
			const name = names.get(label)?.trim() ?? '';
			return name === '' ? [] : [{ name, vector }];
		});
		await this.store.learn(file.path, voices);
		return [...new Set(voices.map(({ name }) => name))];
	}

	/**
	 * Learns the voices of a recording once they are heard. Whatever is
	 * forgotten until then stays forgotten, and a later promise for the same
	 * recording takes the place of this one.
	 * @param file - The recording
	 * @param heard - Its voices, still being listened to
	 * @param names - The name of each speaker, '' for one left unnamed
	 * @returns The names remembered, none when it was called off
	 */
	async learnWhenHeard(
		file: TFile,
		heard: Promise<HeardVoices>,
		names: ReadonlyMap<string, string>,
	): Promise<string[]> {
		const promise: PromisedLearning = {
			source: new CancellationSource(),
			names: new Map(names),
		};
		const calledOff = (): boolean =>
			promise.source.token.isCancelled() || this.isUnloaded();

		this.callOff(file);
		this.promised.set(file, promise);

		try {
			const voices = await heard;
			return calledOff()
				? []
				: await this.learn(file, voices, promise.names);
		} catch (error) {
			if (calledOff()) {
				return [];
			}
			throw error;
		} finally {
			if (this.promised.get(file) === promise) {
				this.promised.delete(file);
			}
		}
	}

	/**
	 * Forgets what was learned from a recording under names its speakers no
	 * longer have, and what is still to be. The other speakers' voices stay.
	 * @param file - The recording
	 * @param names - The names given up
	 */
	async forgetNames(file: TFile, names: ReadonlySet<string>): Promise<void> {
		const promise = this.promised.get(file);
		if (promise) {
			dropNames(promise, names);
		}
		if (!this.isUnloaded()) {
			await this.store.forgetNames(file.path, names);
		}
	}

	/**
	 * Forgets everything learned from a recording, and what is still to be.
	 * @param file - The recording
	 */
	async forget(file: TFile): Promise<void> {
		this.callOff(file);
		if (!this.isUnloaded()) {
			await this.store.learn(file.path, []);
		}
	}

	/**
	 * Forgets one person.
	 * @param name - Their name
	 */
	async forgetPerson(name: string): Promise<void> {
		for (const promise of this.promised.values()) {
			dropNames(promise, new Set([name]));
		}
		if (!this.isUnloaded()) {
			await this.store.forget(name);
		}
	}

	/** Forgets everyone. */
	async forgetEveryone(): Promise<void> {
		[...this.promised.keys()].forEach((file) => {
			this.callOff(file);
		});
		if (!this.isUnloaded()) {
			await this.store.clear();
		}
	}

	/** Calls off what is still to be learned from a recording. */
	private callOff(file: TFile): void {
		this.promised.get(file)?.source.cancel();
		this.promised.delete(file);
	}
}
