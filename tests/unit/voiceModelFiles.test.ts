/**
 * Tests for the two files speaker memory needs: what is accepted, what counts
 * as in place, and that the runtime named is the one the worker was built with.
 * @module tests/unit/voiceModelFiles.test
 */

import { createHash, webcrypto } from 'node:crypto';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import {
	VOICE_MODEL_FILE,
	VOICE_RUNTIME_FILE,
	VoiceModelFiles,
} from 'src/voices/voiceModelFiles';
import {
	appWithFiles,
	VOICE_FOLDER,
	voiceFilePath,
} from '../helpers/voiceDoubles';

/** The runtime package the worker is bundled from. */
const PACKAGE = path.join(process.cwd(), 'node_modules/onnxruntime-web');

/** The runtime as it is in the package, in a buffer of this realm. */
function runtimeFile(): ArrayBuffer {
	const file = readFileSync(
		path.join(PACKAGE, 'dist/ort-wasm-simd-threaded.wasm'),
	);
	return Uint8Array.from(file).buffer;
}

const RUNTIME_PATH = `${VOICE_FOLDER}/${VOICE_RUNTIME_FILE.fileName}`;
const MODEL_PATH = `${VOICE_FOLDER}/${VOICE_MODEL_FILE.fileName}`;

beforeAll(() => {
	// jsdom has no SubtleCrypto; node's takes only buffers of its own realm
	Object.defineProperty(globalThis.crypto, 'subtle', {
		configurable: true,
		value: {
			digest: (name: string, data: ArrayBuffer) =>
				webcrypto.subtle.digest(name, Buffer.from(data)),
		},
	});
});

describe('the runtime named for download', () => {
	it('is the one of the installed package', () => {
		const { version } = JSON.parse(
			readFileSync(path.join(PACKAGE, 'package.json'), 'utf8'),
		) as { version: string };
		const file = Buffer.from(runtimeFile());

		expect(VOICE_RUNTIME_FILE.url).toContain(`onnxruntime-web@${version}/`);
		expect(VOICE_RUNTIME_FILE.fileName).toContain(version);
		expect(file).toHaveLength(VOICE_RUNTIME_FILE.bytes);
		expect(createHash('sha256').update(file).digest('hex')).toBe(
			VOICE_RUNTIME_FILE.sha256,
		);
	});
});

describe('the model named for download', () => {
	it('is linked at a commit, not at a branch that can change', () => {
		expect(VOICE_MODEL_FILE.url).toMatch(/\/resolve\/[0-9a-f]{40}\//);
	});
});

describe('VoiceModelFiles', () => {
	it('takes a file in by its contents, under its own name', async () => {
		const { app, files } = appWithFiles();
		const sut = new VoiceModelFiles(app, voiceFilePath);

		const added = await sut.add(runtimeFile());

		expect(added).toBe(VOICE_RUNTIME_FILE);
		expect([...files.keys()]).toEqual([RUNTIME_PATH]);
		expect(await sut.has(VOICE_RUNTIME_FILE)).toBe(true);
	});

	it('refuses any other file', async () => {
		const { app, files } = appWithFiles();
		const sut = new VoiceModelFiles(app, voiceFilePath);

		const added = await sut.add(new ArrayBuffer(8));

		expect(added).toBeNull();
		expect(files.size).toBe(0);
	});

	it('is complete once both files are there, whole', async () => {
		const { app, files } = appWithFiles();
		const sut = new VoiceModelFiles(app, voiceFilePath);
		files.set(RUNTIME_PATH, new ArrayBuffer(VOICE_RUNTIME_FILE.bytes));
		files.set(MODEL_PATH, new ArrayBuffer(VOICE_MODEL_FILE.bytes - 1));

		const cutShort = await sut.complete();
		files.set(MODEL_PATH, new ArrayBuffer(VOICE_MODEL_FILE.bytes));

		expect(cutShort).toBe(false);
		expect(await sut.complete()).toBe(true);
	});

	it('reads both files', async () => {
		const runtime = new ArrayBuffer(1);
		const model = new ArrayBuffer(2);
		const { app } = appWithFiles(
			new Map([
				[RUNTIME_PATH, runtime],
				[MODEL_PATH, model],
			]),
		);

		const contents = await new VoiceModelFiles(app, voiceFilePath).read();

		expect(contents.runtime).toBe(runtime);
		expect(contents.model).toBe(model);
	});

	it('has nothing where the plugin folder is unknown', async () => {
		const sut = new VoiceModelFiles(appWithFiles().app, () => null);

		expect(await sut.complete()).toBe(false);
		expect(await sut.add(runtimeFile())).toBeNull();
		await expect(sut.read()).rejects.toThrow('folder is unknown');
	});
});
