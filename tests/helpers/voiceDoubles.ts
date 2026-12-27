/**
 * What the speaker memory suites share: a plugin folder kept in memory, and a
 * voice worker that answers with the vector a test chose for each clip.
 * @module tests/helpers/voiceDoubles
 */

import type { App } from 'obsidian';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { CancellationSource } from 'src/utils/cancellation';
import { VoiceMemory } from 'src/voices/VoiceMemory';
import {
	VOICE_MODEL_FILES,
	type PluginFilePath,
} from 'src/voices/voiceModelFiles';
import type {
	VoiceWorkerRequest,
	VoiceWorkerResponse,
} from 'src/voices/voiceWorker';
import { createMockApp } from './createApp';
import { globals } from './doubles';

/** The plugin folder every suite uses. */
export const VOICE_FOLDER = '.obsidian/plugins/aar';

/** Finds a file in it, as the plugin does. */
export const voiceFilePath: PluginFilePath = (fileName) =>
	`${VOICE_FOLDER}/${fileName}`;

/**
 * An app whose adapter keeps files in memory.
 * @param files - What the folder holds, by path
 */
export function appWithFiles(files = new Map<string, string | ArrayBuffer>()): {
	app: App;
	files: Map<string, string | ArrayBuffer>;
} {
	const read = (path: string): Promise<string | ArrayBuffer> => {
		const data = files.get(path);
		return data === undefined
			? Promise.reject(new Error(`missing ${path}`))
			: Promise.resolve(data);
	};
	const write = (path: string, data: string | ArrayBuffer): Promise<void> => {
		files.set(path, data);
		return Promise.resolve();
	};

	const { app } = createMockApp({
		vault: {
			adapter: {
				exists: (path: string) => Promise.resolve(files.has(path)),
				stat: (path: string) => {
					const data = files.get(path);
					return Promise.resolve(
						data instanceof ArrayBuffer
							? { size: data.byteLength }
							: null,
					);
				},
				read,
				readBinary: read,
				write,
				writeBinary: write,
				remove: (path: string) => {
					files.delete(path);
					return Promise.resolve();
				},
			},
		},
	});

	return { app, files };
}

/** One voice worker, with the messages it was sent. */
export interface VoiceWorkerDouble {
	readonly requests: VoiceWorkerRequest[];
	readonly terminate: jest.Mock;
	/** Fails the worker itself, as a script that does not load would. */
	crash(message: string): void;
}

/**
 * Puts a worker in place of the browser's.
 * @param answer - The answer to each request, null to leave it waiting
 * @returns The workers started, in order
 */
export function installVoiceWorker(
	answer: (request: VoiceWorkerRequest) => VoiceWorkerResponse | null,
): VoiceWorkerDouble[] {
	const started: VoiceWorkerDouble[] = [];

	globals().Worker = class implements VoiceWorkerDouble {
		readonly requests: VoiceWorkerRequest[] = [];
		readonly terminate = jest.fn();
		onmessage: ((event: MessageEvent) => void) | null = null;
		onerror: ((event: ErrorEvent) => void) | null = null;

		constructor() {
			started.push(this);
		}

		postMessage(request: VoiceWorkerRequest): void {
			this.requests.push(request);
			const data = answer(request);
			if (data) {
				queueMicrotask(() => {
					this.onmessage?.(new MessageEvent('message', { data }));
				});
			}
		}

		crash(message: string): void {
			this.onerror?.(new ErrorEvent('error', { message }));
		}
	};

	URL.createObjectURL = jest.fn().mockReturnValue('blob:voice');
	URL.revokeObjectURL = jest.fn();

	return started;
}

/**
 * A plugin folder with both recognition files in place. Only their length is
 * looked at before the worker, which these suites replace, so they are empty.
 */
export function modelFilesInPlace(): Map<string, string | ArrayBuffer> {
	return new Map(
		VOICE_MODEL_FILES.map((file) => [
			`${VOICE_FOLDER}/${file.fileName}`,
			new ArrayBuffer(file.bytes),
		]),
	);
}

/**
 * Speaker memory over a plugin folder in memory.
 * @param files - What the folder holds
 * @param enabled - Whether the setting is on
 */
export function voiceMemoryOver(
	files = modelFilesInPlace(),
	enabled = true,
): { app: App; memory: VoiceMemory; unload: CancellationSource } {
	const { app } = appWithFiles(files);
	const unload = new CancellationSource();
	const memory = new VoiceMemory(
		app,
		() => mergeSettings({ speakerVoiceMemoryEnabled: enabled }),
		'script',
		voiceFilePath,
		unload.token,
	);
	return { app, memory, unload };
}
