/**
 * Tests for the pure model-list helpers backing the engine model picker:
 * trimming, de-duplicated add, remove, and ensuring the selected id is always
 * present so the dropdown can show the current value. Also pins that the
 * settings defaults seed the lists and that user-saved lists survive a merge.
 * @module tests/unit/modelList.test
 */

import {
	addModelToList,
	ensureSelectedInList,
	normalizeModelId,
	removeModelFromList,
} from 'src/settings/modelList';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import { MODEL_SEED_GENERATION } from 'src/constants';
import { mergeSettings } from 'src/settings/settingsSerialization';
import {
	DEEPGRAM_MODEL_SUGGESTIONS,
	GEMINI_MODEL_SUGGESTIONS,
	LLM_ANTHROPIC_MODEL_SUGGESTIONS,
	LLM_OPENAI_MODEL_SUGGESTIONS,
	WHISPER_API_MODEL_SUGGESTIONS,
} from 'src/constants';

describe('normalizeModelId', () => {
	it('trims surrounding whitespace', () => {
		expect(normalizeModelId('  nova-3  ')).toBe('nova-3');
		expect(normalizeModelId('')).toBe('');
	});
});

describe('addModelToList', () => {
	it('appends a trimmed, new model id', () => {
		expect(addModelToList(['a'], '  b ')).toEqual(['a', 'b']);
	});

	it('ignores an empty id', () => {
		expect(addModelToList(['a'], '   ')).toEqual(['a']);
	});

	it('does not duplicate an existing id', () => {
		expect(addModelToList(['a', 'b'], 'b')).toEqual(['a', 'b']);
	});

	it('returns a new array (no in-place mutation)', () => {
		const original = ['a'];
		const result = addModelToList(original, 'b');
		expect(result).not.toBe(original);
		expect(original).toEqual(['a']);
	});
});

describe('removeModelFromList', () => {
	it('removes the matching id', () => {
		expect(removeModelFromList(['a', 'b', 'c'], 'b')).toEqual(['a', 'c']);
	});

	it('leaves the list unchanged when the id is absent', () => {
		expect(removeModelFromList(['a', 'b'], 'z')).toEqual(['a', 'b']);
	});
});

describe('ensureSelectedInList', () => {
	it('prepends a selected id missing from the list', () => {
		expect(ensureSelectedInList(['a', 'b'], 'custom')).toEqual([
			'custom',
			'a',
			'b',
		]);
	});

	it('leaves the list unchanged when the selection is present', () => {
		expect(ensureSelectedInList(['a', 'b'], 'b')).toEqual(['a', 'b']);
	});

	it('ignores an empty selection', () => {
		expect(ensureSelectedInList(['a'], '   ')).toEqual(['a']);
	});
});

describe('model list settings defaults', () => {
	it('seeds the picker lists from the built-in suggestions', () => {
		expect(DEFAULT_SETTINGS.whisperApiModels).toEqual(
			WHISPER_API_MODEL_SUGGESTIONS,
		);
		expect(DEFAULT_SETTINGS.deepgramModels).toEqual(
			DEEPGRAM_MODEL_SUGGESTIONS,
		);
		expect(DEFAULT_SETTINGS.geminiModels).toEqual(GEMINI_MODEL_SUGGESTIONS);
		expect(DEFAULT_SETTINGS.llmOpenAiModels).toEqual(
			LLM_OPENAI_MODEL_SUGGESTIONS,
		);
		expect(DEFAULT_SETTINGS.llmAnthropicModels).toEqual(
			LLM_ANTHROPIC_MODEL_SUGGESTIONS,
		);
	});

	it('selects a default model that is present in its own seed list', () => {
		// A default outside its list would surface only through the
		// ensureSelectedInList fallback; the seeds should stay consistent.
		expect(WHISPER_API_MODEL_SUGGESTIONS).toContain(
			DEFAULT_SETTINGS.whisperApiModel,
		);
		expect(DEEPGRAM_MODEL_SUGGESTIONS).toContain(
			DEFAULT_SETTINGS.deepgramModel,
		);
		expect(GEMINI_MODEL_SUGGESTIONS).toContain(
			DEFAULT_SETTINGS.geminiModel,
		);
		expect(LLM_OPENAI_MODEL_SUGGESTIONS).toContain(
			DEFAULT_SETTINGS.llmOpenAiModel,
		);
		expect(LLM_ANTHROPIC_MODEL_SUGGESTIONS).toContain(
			DEFAULT_SETTINGS.llmAnthropicModel,
		);
	});

	it('keeps a user-saved model list through a merge', () => {
		// The list is the user's: ids they added survive, and the shipped ones
		// are topped up once per seed generation rather than on every load.
		const merged = mergeSettings({
			deepgramModels: ['nova-3', 'my-model'],
			modelSeedGeneration: MODEL_SEED_GENERATION,
		});

		expect(merged.deepgramModels).toEqual(['nova-3', 'my-model']);
	});

	it('tops a saved list up with the ids this version ships', () => {
		const merged = mergeSettings({ deepgramModels: ['my-model'] });

		expect(merged.deepgramModels).toEqual(
			expect.arrayContaining(['my-model', 'nova-3']),
		);
		expect(merged.modelSeedGeneration).toBe(MODEL_SEED_GENERATION);
	});

	it('offers the current models to a list saved on the July seeds, keeping its choice', () => {
		// A config written by the previous release: the July seeds as they were
		// shipped, and the defaults of that release still selected.
		const merged = mergeSettings({
			modelSeedGeneration: 2,
			llmAnthropicModels: [
				'claude-opus-4-8',
				'claude-sonnet-5',
				'claude-haiku-4-5',
				'claude-fable-5',
			],
			llmAnthropicModel: 'claude-opus-4-8',
			geminiModels: ['gemini-3.5-flash', 'gemini-2.0-flash'],
			geminiModel: 'gemini-3.5-flash',
		});

		expect(merged.llmAnthropicModels).toEqual([
			'claude-opus-4-8',
			'claude-sonnet-5',
			'claude-haiku-4-5',
			'claude-fable-5',
			...LLM_ANTHROPIC_MODEL_SUGGESTIONS,
		]);

		expect(merged.geminiModels).toEqual(
			expect.arrayContaining([
				'gemini-3.5-flash',
				'gemini-helium',
				'gemini-4-carbon',
			]),
		);

		// The top-up offers ids; the model a user runs on is theirs to move.
		expect(merged.llmAnthropicModel).toBe('claude-opus-4-8');
		expect(merged.geminiModel).toBe('gemini-3.5-flash');
	});

	it('offers the current models to a list saved on the October seeds, keeping its choice', () => {
		const october = {
			modelSeedGeneration: 3,
			llmOpenAiModels: ['gpt-6.1-sol', 'gpt-6-astra', 'gpt-6-luna'],
			llmOpenAiModel: 'gpt-6.1-sol',
			geminiModels: ['gemini-3.8-flash', 'gemini-4-argon'],
			geminiModel: 'gemini-3.8-flash',
		};

		const merged = mergeSettings(october);

		expect(merged.llmOpenAiModels).toContain('gpt-6.1-terra');
		expect(merged.geminiModels).toEqual(
			expect.arrayContaining(['gemini-helium', 'gemini-4-carbon']),
		);
		expect(merged.llmAnthropicModels).toContain('claude-fable-5-2');
		expect(merged.llmOpenAiModel).toBe(october.llmOpenAiModel);
		expect(merged.geminiModel).toBe(october.geminiModel);
	});

	it('offers the current models to a list saved on the November seeds, keeping its choice', () => {
		const november = {
			modelSeedGeneration: 4,
			llmAnthropicModels: ['claude-opus-5-5', 'claude-fable-5-2'],
			llmAnthropicModel: 'claude-opus-5-5',
			geminiModels: ['gemini-4-hydrogen', 'gemini-4-carbon'],
			geminiModel: 'gemini-4-hydrogen',
			llmMistralModels: ['mistral-medium-latest'],
			llmMistralModel: 'mistral-medium-latest',
		};

		const merged = mergeSettings(november);

		expect(merged.llmAnthropicModels).toEqual(
			expect.arrayContaining(['claude-opus-5-6', 'claude-sonnet-5-6']),
		);
		expect(merged.llmOpenAiModels).toEqual(
			expect.arrayContaining(['gpt-6.2-sol', 'gpt-6.3-astra']),
		);
		expect(merged.geminiModels).toEqual(
			expect.arrayContaining(['gemini-4-hydrogen', 'gemini-helium']),
		);
		expect(merged.llmMistralModels).toContain('mistral-large-latest');

		expect(merged.llmAnthropicModel).toBe(november.llmAnthropicModel);
		expect(merged.geminiModel).toBe(november.geminiModel);
		expect(merged.llmMistralModel).toBe(november.llmMistralModel);
	});

	it('offers the newer Mistral models to a list saved before them, keeping its choice', () => {
		const saved = {
			modelSeedGeneration: 6,
			voxtralModels: ['voxtral-mini-latest'],
			voxtralModel: 'voxtral-mini-latest',
			llmMistralModels: ['mistral-large-latest'],
			llmMistralModel: 'mistral-large-latest',
		};

		const merged = mergeSettings(saved);

		expect(merged.voxtralModels).toEqual([
			'voxtral-mini-latest',
			'voxtral-mini-transcribe-latest',
			'voxtral-mini-transcribe-3-1',
			'voxtral-small-transcribe-3-1',
		]);
		expect(merged.llmMistralModels).toEqual([
			'mistral-large-latest',
			'mistral-small-latest',
			'mistral-5-flash',
			'mistral-5-nano',
		]);

		expect(merged.voxtralModel).toBe(saved.voxtralModel);
		expect(merged.llmMistralModel).toBe(saved.llmMistralModel);
	});
});
