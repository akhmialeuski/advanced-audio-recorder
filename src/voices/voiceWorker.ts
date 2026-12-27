/**
 * Web Worker entry that turns speech into voice vectors with ONNX Runtime.
 * One clip is about a second of computing, so it never runs on the UI thread.
 *
 * The runtime's WebAssembly and the model arrive in the first message: the
 * plugin carries neither (see voices/voiceModelFiles), only the small script
 * that drives them. Bundled on its own by esbuild and injected into the main
 * bundle as source text, like the encoding worker.
 * @module voices/voiceWorker
 */

import * as ort from 'onnxruntime-web/wasm';
import { errorMessage } from '../errors';
import { VOICE_MEL_BANDS, voiceFeatures } from './voiceFeatures';

/** What the client sends: the files once, then one clip at a time. */
export type VoiceWorkerRequest =
	| {
			readonly id: number;
			readonly kind: 'open';
			readonly runtime: ArrayBuffer;
			readonly model: ArrayBuffer;
	  }
	| {
			readonly id: number;
			readonly kind: 'embed';
			/** Mono speech at 16 kHz. */
			readonly samples: Float32Array;
	  };

/** What the worker answers each request with. */
export type VoiceWorkerResponse =
	| { readonly id: number; readonly kind: 'opened' }
	| {
			readonly id: number;
			readonly kind: 'vector';
			readonly vector: Float32Array;
	  }
	| { readonly id: number; readonly kind: 'error'; readonly message: string };

/** The model, once a request opened it. */
let session: ort.InferenceSession | null = null;

/**
 * Starts the runtime and loads the model.
 * @param runtime - The runtime's WebAssembly
 * @param model - The voice model, as ONNX
 */
async function openSession(
	runtime: ArrayBuffer,
	model: ArrayBuffer,
): Promise<ort.InferenceSession> {
	// More threads need shared memory, which a page has only when it is
	// cross-origin isolated, and Obsidian's is not
	ort.env.wasm.numThreads = 1;
	ort.env.wasm.wasmBinary = runtime;
	return ort.InferenceSession.create(new Uint8Array(model), {
		executionProviders: ['wasm'],
	});
}

/**
 * Computes the voice vector of one clip.
 * @param model - The opened model
 * @param samples - Mono speech at 16 kHz
 */
async function embed(
	model: ort.InferenceSession,
	samples: Float32Array,
): Promise<Float32Array> {
	const { frames, values } = voiceFeatures(samples);
	if (frames === 0) {
		throw new Error('The clip is too short to hold a voice');
	}

	const [input] = model.inputNames;
	const [output] = model.outputNames;
	const results = await model.run({
		[input as string]: new ort.Tensor('float32', values, [
			1,
			frames,
			VOICE_MEL_BANDS,
		]),
	});
	return Float32Array.from(results[output as string]?.data as Float32Array);
}

/**
 * Answers one message.
 * @param request - The message
 * @returns The answer; a failure is an answer too
 */
export async function handleVoiceMessage(
	request: VoiceWorkerRequest,
): Promise<VoiceWorkerResponse> {
	const { id } = request;
	try {
		if (request.kind === 'open') {
			session = await openSession(request.runtime, request.model);
			return { id, kind: 'opened' };
		}
		if (!session) {
			throw new Error('The voice model is not loaded');
		}
		return {
			id,
			kind: 'vector',
			vector: await embed(session, request.samples),
		};
	} catch (error) {
		return { id, kind: 'error', message: errorMessage(error) };
	}
}

// Worker glue: only active inside a dedicated worker scope, as in
// audio/encodingWorker.
declare const self:
	| {
			onmessage: ((event: MessageEvent) => void) | null;
			postMessage: (message: unknown) => void;
			importScripts?: (...urls: string[]) => void;
	  }
	| undefined;

if (typeof self !== 'undefined' && typeof self.importScripts === 'function') {
	self.onmessage = (event: MessageEvent): void => {
		void handleVoiceMessage(event.data as VoiceWorkerRequest).then(
			(response) => {
				self.postMessage(response);
			},
		);
	};
}
