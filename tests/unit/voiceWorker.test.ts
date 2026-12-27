/**
 * Tests for the voice worker's answers, with ONNX Runtime recorded.
 * @module tests/unit/voiceWorker.test
 */

import * as ort from 'onnxruntime-web/wasm';
import { VOICE_MEL_BANDS } from 'src/voices/voiceFeatures';
import { globals, partial } from '../helpers/doubles';

jest.mock('onnxruntime-web/wasm', () => ({
	env: { wasm: {} },
	InferenceSession: { create: jest.fn() },
	Tensor: jest.fn((type: string, data: Float32Array, dims: number[]) => ({
		type,
		data,
		dims,
	})),
}));

const run = jest.fn();

/** The worker module, with no model opened yet. */
async function createSut(): Promise<
	(typeof import('src/voices/voiceWorker'))['handleVoiceMessage']
> {
	let sut!: (typeof import('src/voices/voiceWorker'))['handleVoiceMessage'];
	await jest.isolateModulesAsync(async () => {
		jest.doMock('onnxruntime-web/wasm', () => ort);
		sut = (await import('src/voices/voiceWorker')).handleVoiceMessage;
	});
	return sut;
}

const open = {
	id: 1,
	kind: 'open',
	runtime: new ArrayBuffer(1),
	model: new ArrayBuffer(2),
} as const;

beforeEach(() => {
	run.mockResolvedValue({ embs: { data: Float32Array.of(3, 4) } });
	jest.mocked(ort.InferenceSession.create).mockResolvedValue(
		partial<ort.InferenceSession>({
			inputNames: ['feats'],
			outputNames: ['embs'],
			run,
		}),
	);
});

describe('handleVoiceMessage', () => {
	it('opens the model on the runtime it was given, on one thread', async () => {
		const sut = await createSut();

		const answer = await sut(open);

		expect(answer).toEqual({ id: 1, kind: 'opened' });
		expect(ort.env.wasm.wasmBinary).toBe(open.runtime);
		expect(ort.env.wasm.numThreads).toBe(1);
	});

	it('answers a clip with the vector the model gives', async () => {
		const sut = await createSut();
		await sut(open);

		const answer = await sut({
			id: 2,
			kind: 'embed',
			samples: new Float32Array(560),
		});

		expect(answer).toEqual({
			id: 2,
			kind: 'vector',
			vector: Float32Array.of(3, 4),
		});
		expect(run).toHaveBeenCalledWith({
			feats: expect.objectContaining({ dims: [1, 2, VOICE_MEL_BANDS] }),
		});
	});

	it('answers a clip sent before the model with an error', async () => {
		const sut = await createSut();

		const answer = await sut({
			id: 2,
			kind: 'embed',
			samples: new Float32Array(560),
		});

		expect(answer).toEqual({
			id: 2,
			kind: 'error',
			message: 'The voice model is not loaded',
		});
	});

	it('answers a clip too short for one frame with an error', async () => {
		const sut = await createSut();
		await sut(open);

		const answer = await sut({
			id: 2,
			kind: 'embed',
			samples: new Float32Array(10),
		});

		expect(answer).toEqual({
			id: 2,
			kind: 'error',
			message: 'The clip is too short to hold a voice',
		});
	});
});

describe('the worker scope', () => {
	it('posts the answer to every message', async () => {
		const scope = globals();
		const posted = jest
			.spyOn(globalThis, 'postMessage')
			.mockImplementation(() => undefined);
		scope.importScripts = (): void => undefined;
		await createSut();
		delete scope.importScripts;

		globalThis.onmessage?.call(
			partial<never>({}),
			new MessageEvent('message', { data: open }),
		);
		await new Promise((resolve) => setTimeout(resolve));
		globalThis.onmessage = null;

		expect(posted).toHaveBeenCalledWith({ id: 1, kind: 'opened' });
	});
});
