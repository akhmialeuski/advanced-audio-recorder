/**
 * The two files voice recognition needs and the plugin does not carry: the
 * ONNX Runtime WebAssembly and the voice model, 41 MB together.
 *
 * The user downloads them and hands them over here. The plugin does not fetch
 * them itself because Obsidian's developer policies forbid a plugin to
 * install its dependencies. Each is accepted by its SHA-256 alone, so what
 * runs is exactly the file this version was tested with, whatever it is
 * called on disk.
 * @module voices/voiceModelFiles
 */

import type { App } from 'obsidian';

/** One file to download. */
export interface VoiceModelFile {
	/** What the file is, as the dialog names it. */
	readonly title: string;
	/** Its name in the plugin folder, unique to its version. */
	readonly fileName: string;
	/** Where to download it: a version that cannot change under the hash. */
	readonly url: string;
	/** Its SHA-256, in lowercase hexadecimal. */
	readonly sha256: string;
	/** Its length. */
	readonly bytes: number;
}

/**
 * The runtime. The version is the onnxruntime-web dependency's: its script is
 * in the voice worker and drives only the WebAssembly released with it.
 */
export const VOICE_RUNTIME_FILE: VoiceModelFile = {
	title: 'ONNX Runtime 1.31.1',
	fileName: 'onnxruntime-1.31.1.wasm',
	url: 'https://cdn.jsdelivr.net/npm/onnxruntime-web@1.31.1/dist/ort-wasm-simd-threaded.wasm',
	sha256: '4b884c203b0fa48d057be3332c65513ff85aa3c5bddd6946acc0fab7ecda001d',
	bytes: 14848852,
};

/** WeSpeaker's ResNet34 trained on VoxCeleb, licensed CC BY 4.0. */
export const VOICE_MODEL_FILE: VoiceModelFile = {
	title: 'Voice model (WeSpeaker ResNet34)',
	fileName: 'wespeaker-voxceleb-resnet34-lm.onnx',
	url: 'https://huggingface.co/csukuangfj/speaker-embedding-models/resolve/7829dca2f727a909e19d85983779c16db91a8f98/wespeaker_en_voxceleb_resnet34_LM.onnx?download=true',
	sha256: 'ce2c5db3fb2c438f1d58de35577c951bc27ea0d41ef74968de4a480a1a59e39b',
	bytes: 26530589,
};

/** Everything that has to be there before a voice can be recognized. */
export const VOICE_MODEL_FILES: readonly VoiceModelFile[] = [
	VOICE_RUNTIME_FILE,
	VOICE_MODEL_FILE,
];

/** The files' contents, as the voice worker takes them. */
export interface VoiceModelContents {
	readonly runtime: ArrayBuffer;
	readonly model: ArrayBuffer;
}

/**
 * Finds a file of the plugin folder: its vault path, or null when the folder
 * is unknown.
 */
export type PluginFilePath = (fileName: string) => string | null;

/** SHA-256 of some bytes, in lowercase hexadecimal. */
async function sha256(data: ArrayBuffer): Promise<string> {
	const digest = await crypto.subtle.digest('SHA-256', data);
	return Array.from(new Uint8Array(digest), (byte) =>
		byte.toString(16).padStart(2, '0'),
	).join('');
}

/** The voice model files in the plugin folder. */
export class VoiceModelFiles {
	/**
	 * @param app - Obsidian App
	 * @param resolvePath - Finds a file of the plugin folder
	 */
	constructor(
		private readonly app: App,
		private readonly resolvePath: PluginFilePath,
	) {}

	/**
	 * Whether one of the files is in place, whole.
	 * @param file - The file asked about
	 */
	async has(file: VoiceModelFile): Promise<boolean> {
		const path = this.resolvePath(file.fileName);
		if (path === null) {
			return false;
		}
		const stat = await this.app.vault.adapter.stat(path);
		return stat?.size === file.bytes;
	}

	/** Whether every file is in place. */
	async complete(): Promise<boolean> {
		const present = await Promise.all(
			VOICE_MODEL_FILES.map((file) => this.has(file)),
		);
		return present.every(Boolean);
	}

	/**
	 * Takes a downloaded file in, if it is one of the two.
	 * @param data - The file's contents
	 * @returns Which file it was, or null when it is neither
	 */
	async add(data: ArrayBuffer): Promise<VoiceModelFile | null> {
		const hash = await sha256(data);
		const file = VOICE_MODEL_FILES.find((known) => known.sha256 === hash);
		const path = file ? this.resolvePath(file.fileName) : null;
		if (!file || path === null) {
			return null;
		}
		await this.app.vault.adapter.writeBinary(path, data);
		return file;
	}

	/** Reads both files. */
	async read(): Promise<VoiceModelContents> {
		const [runtime, model] = await Promise.all([
			this.readOne(VOICE_RUNTIME_FILE),
			this.readOne(VOICE_MODEL_FILE),
		]);
		return { runtime, model };
	}

	/** Reads one of the files. */
	private async readOne(file: VoiceModelFile): Promise<ArrayBuffer> {
		const path = this.resolvePath(file.fileName);
		if (path === null) {
			throw new Error('The plugin folder is unknown');
		}
		return this.app.vault.adapter.readBinary(path);
	}
}
