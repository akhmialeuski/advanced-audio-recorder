/**
 * Unit tests for the cost of a run whose requests more than one model served.
 * @module tests/unit/runCost.test
 */

import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import {
	type BilledRequest,
	transcriptionRunCost,
} from 'src/transcription/runCost';

/**
 * A plain AssemblyAI run.
 * @param model - The model it asked for
 */
const asked = (model: string): BilledRequest => ({
	engineId: TRANSCRIPTION_PROVIDER_IDS.ASSEMBLYAI,
	model,
	features: { diarize: false, biased: false },
});

const HOUR = { audioSeconds: 3600 };

describe('transcriptionRunCost', () => {
	it('adds the requests up, each at the rate of the model that served it', () => {
		const cost = transcriptionRunCost(asked('assemblyai-stt-3-7'), [
			HOUR,
			{ ...HOUR, model: 'universal-2' },
			undefined,
		]);

		expect(cost).toBeCloseTo(0.21 + 0.15, 10);
	});

	it('gives no figure for a run part of which has no rate', () => {
		const cost = transcriptionRunCost(asked('made-up'), [
			HOUR,
			{ ...HOUR, model: 'universal-2' },
		]);

		expect(cost).toBeNull();
	});
});
