/**
 * Tests for the main-thread side of the voice worker: requests get their own
 * answers, and however it ends, nobody is left waiting and the worker is gone.
 * @module tests/unit/VoiceEngine.test
 */

import { VoiceEngine } from 'src/voices/VoiceEngine';
import { at } from '../helpers/assertions';
import { installVoiceWorker } from '../helpers/voiceDoubles';

const contents = (): { runtime: ArrayBuffer; model: ArrayBuffer } => ({
	runtime: new ArrayBuffer(1),
	model: new ArrayBuffer(2),
});

describe('VoiceEngine', () => {
	it('opens the model and answers each clip with its own vector', async () => {
		installVoiceWorker((request) =>
			request.kind === 'open'
				? { id: request.id, kind: 'opened' }
				: { id: request.id, kind: 'vector', vector: request.samples },
		);
		const engine = await VoiceEngine.open('script', contents());

		const vectors = await Promise.all([
			engine.embed(Float32Array.of(1)),
			engine.embed(Float32Array.of(2)),
		]);

		expect(vectors).toEqual([Float32Array.of(1), Float32Array.of(2)]);
	});

	it('stops the worker when the model does not open', async () => {
		const workers = installVoiceWorker(({ id }) => ({
			id,
			kind: 'error',
			message: 'bad model',
		}));

		await expect(VoiceEngine.open('script', contents())).rejects.toThrow(
			'bad model',
		);

		expect(at(workers, 0).terminate).toHaveBeenCalledTimes(1);
	});

	it('fails the opening when the worker itself fails', async () => {
		const workers = installVoiceWorker(() => null);
		const opening = VoiceEngine.open('script', contents());

		at(workers, 0).crash('no script');

		await expect(opening).rejects.toThrow('Voice worker failed: no script');
	});

	it('rejects whoever waits and whoever asks after a close', async () => {
		installVoiceWorker((request) =>
			request.kind === 'open' ? { id: request.id, kind: 'opened' } : null,
		);
		const engine = await VoiceEngine.open('script', contents());
		const waiting = engine.embed(Float32Array.of(1));

		engine.close();

		await expect(waiting).rejects.toThrow('was stopped');
		await expect(engine.embed(Float32Array.of(1))).rejects.toThrow(
			'was stopped',
		);
	});
});
