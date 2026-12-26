/**
 * The voices remembered so far, in a file of their own in the plugin folder.
 *
 * A voice vector identifies a person, which makes it biometric data. It is
 * kept out of data.json on purpose: Obsidian Sync carries that file to every
 * device and its server, and does not carry this one. No sound is stored,
 * only the vectors, and each names the recording it came from, so correcting
 * a name in that recording corrects what was learned from it.
 *
 * A copy is kept beside the file, because months of recordings taught what it
 * holds and a write cut short would lose all of it.
 * @module voices/VoiceStore
 */

import type { App } from 'obsidian';
import { VOICE_MODEL_FILE, type PluginFilePath } from './voiceModelFiles';
import type { KnownVoice, VoiceVector } from './voiceMatch';
import { BACKUP_SUFFIX, JsonBackup } from '../utils/jsonBackup';
import { isRecord } from '../utils/objects';

/** The store's file name inside the plugin folder. */
export const VOICE_STORE_FILE = 'speaker-voices.json';

/** Samples kept per person; the oldest gives way to a new one. */
export const VOICE_SAMPLES_PER_PERSON = 10;

/** Decimals a vector is written with; more changes no comparison. */
const VECTOR_DECIMALS = 4;

/** One voice heard in one recording, and whose it is. */
export interface VoiceSample {
	readonly name: string;
	/** Vault path of the recording. */
	readonly recording: string;
	readonly vector: VoiceVector;
}

/** What the file holds. */
interface StoredVoices {
	/** SHA-256 of the model the vectors come from. */
	readonly model?: unknown;
	readonly samples: readonly unknown[];
}

/** Whether a value read from disk is the store's content. */
function isStoredVoices(value: unknown): value is StoredVoices {
	return isRecord(value) && Array.isArray(value.samples);
}

/** Whether a value read from disk is a sample. */
function isSample(value: unknown): value is VoiceSample {
	return (
		isRecord(value) &&
		typeof value.name === 'string' &&
		typeof value.recording === 'string' &&
		Array.isArray(value.vector) &&
		value.vector.every((entry) => typeof entry === 'number')
	);
}

/** Drops the oldest samples of everyone who has too many. */
function withinLimit(samples: readonly VoiceSample[]): VoiceSample[] {
	const kept = new Map<string, number>();
	return [...samples]
		.reverse()
		.filter(({ name }) => {
			const count = (kept.get(name) ?? 0) + 1;
			kept.set(name, count);
			return count <= VOICE_SAMPLES_PER_PERSON;
		})
		.reverse();
}

/** Remembered voices, read on first use and written on every change. */
export class VoiceStore {
	/** The last change; the next one waits for it, so none is lost. */
	private lastChange: Promise<void> = Promise.resolve();

	/** Vault path of the file, null when the plugin folder is unknown. */
	private readonly path: string | null;
	/** The copy, read when the file is damaged. */
	private readonly backup: JsonBackup;

	/**
	 * @param app - Obsidian App
	 * @param resolvePath - Finds a file of the plugin folder
	 */
	constructor(
		private readonly app: App,
		resolvePath: PluginFilePath,
	) {
		this.path = resolvePath(VOICE_STORE_FILE);
		this.backup = new JsonBackup(app, 'remembered voices', () =>
			resolvePath(`${VOICE_STORE_FILE}${BACKUP_SUFFIX}`),
		);
	}

	/**
	 * Everyone remembered, by name.
	 * @throws Error when the file is there and neither it nor its copy reads
	 */
	async people(): Promise<KnownVoice[]> {
		await this.lastChange.catch(() => undefined);
		const byName = new Map<string, VoiceVector[]>();
		for (const { name, vector } of await this.read()) {
			byName.set(name, [...(byName.get(name) ?? []), vector]);
		}
		return [...byName]
			.map(([name, vectors]) => ({ name, vectors }))
			.sort((left, right) => left.name.localeCompare(right.name));
	}

	/**
	 * Remembers the voices of one recording, in place of whatever was learned
	 * from it before.
	 * @param recording - Vault path of the recording
	 * @param voices - Its named speakers, none to forget the recording
	 */
	async learn(
		recording: string,
		voices: readonly Omit<VoiceSample, 'recording'>[],
	): Promise<void> {
		await this.change((samples) => [
			...samples.filter((sample) => sample.recording !== recording),
			...voices.map(({ name, vector }) => ({ name, recording, vector })),
		]);
	}

	/**
	 * Forgets one person.
	 * @param name - Their name
	 */
	async forget(name: string): Promise<void> {
		await this.change((samples) =>
			samples.filter((sample) => sample.name !== name),
		);
	}

	/**
	 * Forgets people as they were heard in one recording.
	 * @param recording - Vault path of the recording
	 * @param names - Their names
	 */
	async forgetNames(
		recording: string,
		names: ReadonlySet<string>,
	): Promise<void> {
		await this.change((samples) =>
			samples.filter(
				(sample) =>
					sample.recording !== recording || !names.has(sample.name),
			),
		);
	}

	/**
	 * Follows a recording to its new path.
	 * @param oldPath - Path it had
	 * @param newPath - Path it has
	 */
	async renameRecording(oldPath: string, newPath: string): Promise<void> {
		await this.change((samples) =>
			samples.map((sample) =>
				sample.recording === oldPath
					? { ...sample, recording: newPath }
					: sample,
			),
		);
	}

	/** Forgets everyone, by removing the copy and the file, readable or not. */
	async clear(): Promise<void> {
		await this.queue(async () => {
			const { path } = this;
			await this.backup.remove();
			if (path !== null && (await this.app.vault.adapter.exists(path))) {
				await this.app.vault.adapter.remove(path);
			}
		});
	}

	/** Changes the samples, and writes them only when that changed any. */
	private change(
		edit: (samples: VoiceSample[]) => VoiceSample[],
	): Promise<void> {
		return this.queue(async () => {
			const before = await this.read();
			const after = withinLimit(edit(before));
			if (JSON.stringify(after) !== JSON.stringify(before)) {
				await this.write(after);
			}
		});
	}

	/** Runs a step after the ones before it, however they ended. */
	private queue(step: () => Promise<void>): Promise<void> {
		const next = this.lastChange.catch(() => undefined).then(step);
		this.lastChange = next;
		return next;
	}

	/**
	 * Reads the samples. Those of another model are left behind: its vectors
	 * mean nothing to this one.
	 */
	private async read(): Promise<VoiceSample[]> {
		const { path } = this;
		if (path === null || !(await this.app.vault.adapter.exists(path))) {
			return [];
		}

		const stored = await this.readStored(path);
		return stored.model === VOICE_MODEL_FILE.sha256
			? stored.samples.filter(isSample)
			: [];
	}

	/** Reads the file, or its copy when the file is damaged. */
	private async readStored(path: string): Promise<StoredVoices> {
		try {
			const stored: unknown = JSON.parse(
				await this.app.vault.adapter.read(path),
			);
			if (!isStoredVoices(stored)) {
				throw new Error(`${path} does not hold remembered voices`);
			}
			return stored;
		} catch (error) {
			const copy = await this.backup.read();
			if (!isStoredVoices(copy)) {
				throw error;
			}
			return copy;
		}
	}

	/** Writes the samples, then their copy. */
	private async write(samples: readonly VoiceSample[]): Promise<void> {
		if (this.path === null) {
			return;
		}

		const content: StoredVoices = {
			model: VOICE_MODEL_FILE.sha256,
			samples: samples.map((sample) => ({
				...sample,
				vector: sample.vector.map((value) =>
					Number(value.toFixed(VECTOR_DECIMALS)),
				),
			})),
		};
		await this.app.vault.adapter.write(this.path, JSON.stringify(content));
		await this.backup.write(content);
	}
}
