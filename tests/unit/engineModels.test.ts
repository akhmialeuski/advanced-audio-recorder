/**
 * Tests for the one reading of which engine a job's model belongs to, which
 * both the preset form and a preset laid under typed arguments keep "an
 * engine keeps one model" by.
 * @module tests/unit/engineModels.test
 */

import {
	modelEngineId,
	modelsSharingEngine,
} from 'src/transcription/engineModels';
import { MODELS, type ModelOption } from 'src/transcription/runOptionTables';
import { mergeSettings } from 'src/settings/settingsSerialization';

const LIVE = mergeSettings({
	transcriptionProvider: 'deepgram',
	llmProvider: 'anthropic',
	chaptersLlmProvider: 'anthropic',
	advancedLlmProvider: 'mistral',
});

/**
 * The model option of a parameter.
 * @param param - The parameter
 */
function model(param: string): ModelOption {
	const found = MODELS.find((option) => option.param === param);
	if (!found) {
		throw new Error(`No model parameter ${param}`);
	}
	return found;
}

describe('modelEngineId', () => {
	it('is the engine stated beside the model, else the one the settings name', () => {
		const anthropic = modelEngineId(model('chaptersmodel'), LIVE, {});
		const mistral = modelEngineId(model('agentsmodel'), LIVE, {});

		expect(anthropic).not.toBe(mistral);
		expect(modelEngineId(model('llmmodel'), LIVE, {})).toBe(anthropic);
		expect(modelEngineId(model('llmmodel'), LIVE, { llm: 'mistral' })).toBe(
			mistral,
		);
	});

	it('is empty for an engine there is none of', () => {
		expect(modelEngineId(model('llmmodel'), LIVE, { llm: 'nope' })).toBe(
			'',
		);
	});
});

describe('modelsSharingEngine', () => {
	it('names the other jobs on the same engine, and only them', () => {
		expect(
			modelsSharingEngine(model('llmmodel'), LIVE, {}).map(
				(o) => o.param,
			),
		).toEqual(['chaptersmodel']);
	});

	it('follows an engine stated for another job', () => {
		expect(
			modelsSharingEngine(model('llmmodel'), LIVE, {
				agentsllm: 'anthropic',
			}).map((o) => o.param),
		).toEqual(['chaptersmodel', 'agentsmodel']);
	});
});
