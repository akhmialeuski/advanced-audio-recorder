/**
 * Main-thread side of the voice worker: opens it with the model files, asks
 * for one vector at a time, and releases the worker and the hundred megabytes
 * it holds when the listening is over.
 * @module voices/VoiceEngine
 */

import type { VoiceModelContents } from './voiceModelFiles';
import type { VoiceWorkerRequest, VoiceWorkerResponse } from './voiceWorker';

/** The answer to a request, or the failure to pass on. */
interface PendingAnswer {
	readonly resolve: (response: VoiceWorkerResponse) => void;
	readonly reject: (error: Error) => void;
}

/** A request without the id the engine gives it. */
type VoiceWorkerAsk = VoiceWorkerRequest extends infer Request
	? Request extends VoiceWorkerRequest
		? Omit<Request, 'id'>
		: never
	: never;

/** A running voice model. */
export class VoiceEngine {
	private readonly url: string;
	private readonly worker: Worker;
	private readonly pending = new Map<number, PendingAnswer>();
	private nextId = 1;
	/** Why the worker was stopped, once it was. */
	private closed: Error | null = null;

	private constructor(source: string) {
		this.url = URL.createObjectURL(
			new Blob([source], { type: 'application/javascript' }),
		);
		this.worker = new Worker(this.url);
		this.worker.onmessage = (event: MessageEvent): void => {
			this.answer(event.data as VoiceWorkerResponse);
		};
		this.worker.onerror = (event: ErrorEvent): void => {
			this.close(new Error(`Voice worker failed: ${event.message}`));
		};
	}

	/**
	 * Starts the worker and loads the model into it.
	 * @param source - The bundled worker script
	 * @param files - The runtime and the model, handed over to the worker
	 * @returns The engine, ready for clips
	 */
	static async open(
		source: string,
		files: VoiceModelContents,
	): Promise<VoiceEngine> {
		const engine = new VoiceEngine(source);
		try {
			await engine.ask({ kind: 'open', ...files }, [
				files.runtime,
				files.model,
			]);
			return engine;
		} catch (error) {
			engine.close();
			throw error;
		}
	}

	/**
	 * Computes the voice vector of a clip.
	 * @param samples - Mono speech at 16 kHz
	 * @returns The vector as the model gives it, of any length
	 */
	async embed(samples: Float32Array): Promise<Float32Array> {
		const response = await this.ask({ kind: 'embed', samples });
		return response.kind === 'vector'
			? response.vector
			: new Float32Array(0);
	}

	/**
	 * Stops the worker. Whatever still waits on it is rejected.
	 * @param reason - Why, for those still waiting
	 */
	close(reason = new Error('Voice recognition was stopped')): void {
		this.closed ??= reason;
		this.worker.terminate();
		URL.revokeObjectURL(this.url);
		for (const { reject } of this.pending.values()) {
			reject(reason);
		}
		this.pending.clear();
	}

	/** Sends one request and waits for its answer. */
	private ask(
		request: VoiceWorkerAsk,
		transfer: Transferable[] = [],
	): Promise<VoiceWorkerResponse> {
		if (this.closed) {
			return Promise.reject(this.closed);
		}
		const id = this.nextId++;
		return new Promise((resolve, reject) => {
			this.pending.set(id, { resolve, reject });
			this.worker.postMessage({ id, ...request }, transfer);
		});
	}

	/** Settles the request a response belongs to. */
	private answer(response: VoiceWorkerResponse): void {
		const pending = this.pending.get(response.id);
		this.pending.delete(response.id);
		if (response.kind === 'error') {
			pending?.reject(new Error(response.message));
			return;
		}
		pending?.resolve(response);
	}
}
