/**
 * Tests the declared model retirements: which use of which engine each one
 * ends, that only the vendor's own endpoint is meant, and what the user is told
 * before and after the day.
 * @module tests/unit/modelRetirements.test
 */

import {
	isRetired,
	type Retirement,
	retirementMessage,
	retirementOf,
	RETIREMENTS,
	selectedModelRetirement,
} from 'src/providers/modelRetirements';
import { ENGINE_IDS, type EngineId } from 'src/providers/providers';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { defined } from '../helpers/assertions';

const OPENAI = 'https://api.openai.com/v1';

/** The retirement of a Whisper API use against an endpoint. */
const whisperAt = (
	whisperApiBaseUrl: string,
	model = 'whisper-1',
	translatesSpeech = false,
): Retirement | undefined =>
	retirementOf(mergeSettings({ whisperApiBaseUrl }), {
		engine: ENGINE_IDS.WHISPER_API,
		model,
		translatesSpeech,
	});

describe('retirementOf', () => {
	it.each([
		{ name: "OpenAI's endpoint", url: OPENAI },
		{ name: 'a trailing slash', url: `${OPENAI}/` },
		{ name: 'a cleared base URL, which is the default one', url: '' },
		{
			name: 'an OpenAI data-residency region',
			url: 'https://eu.api.openai.com/v1',
		},
	])('ends whisper-1 on $name', ({ url }) => {
		expect(whisperAt(url)).toMatchObject({
			name: 'whisper-1',
			date: '2027-02-26',
		});
	});

	it.each([
		{ name: 'Groq', url: 'https://api.groq.com/openai/v1' },
		{ name: 'a local server', url: 'http://localhost:8080/v1' },
		{
			name: 'an Azure resource',
			url: 'https://mine.openai.azure.com/openai/v1',
		},
		{ name: 'a lookalike host', url: 'https://notapi.openai.com.lan/v1' },
		{ name: 'an address that does not parse', url: 'api.openai.com' },
	])('leaves whisper-1 and its translations alone on $name', ({ url }) => {
		expect(whisperAt(url)).toBeUndefined();
		expect(whisperAt(url, 'whisper-1', true)).toBeUndefined();
	});

	it('ends speech translation whatever model asks for it', () => {
		expect(whisperAt(OPENAI, 'custom-whisper', true)).toMatchObject({
			name: 'speech translation',
			date: '2027-02-26',
		});
	});

	it('leaves transcription with another model at OpenAI alone', () => {
		expect(whisperAt(OPENAI, 'custom-whisper')).toBeUndefined();
	});

	it.each([
		{ model: 'voxtral-mini-latest', date: '2027-04-30' },
		{ model: 'voxtral-mini-2602', date: '2027-04-30' },
		{ model: 'voxtral-mini-transcribe-latest', date: undefined },
	])('answers $date for $model', ({ model, date }) => {
		const settings = mergeSettings({ voxtralModel: model });

		expect(
			selectedModelRetirement(settings, ENGINE_IDS.VOXTRAL)?.date,
		).toBe(date);
	});

	it.each<{
		engine: EngineId;
		field: 'llmOpenAiModel' | 'llmMistralModel' | 'geminiModel';
		model: string;
		date: string;
	}>([
		{
			engine: ENGINE_IDS.OPENAI_LLM,
			field: 'llmOpenAiModel',
			model: 'gpt-4o-mini',
			date: '2027-01-14',
		},
		{
			engine: ENGINE_IDS.OPENAI_LLM,
			field: 'llmOpenAiModel',
			model: 'o4-mini',
			date: '2026-10-23',
		},
		{
			engine: ENGINE_IDS.MISTRAL_LLM,
			field: 'llmMistralModel',
			model: 'mistral-medium-latest',
			date: '2027-04-30',
		},
		{
			engine: ENGINE_IDS.GEMINI,
			field: 'geminiModel',
			model: 'gemini-2.0-flash',
			date: '2026-06-01',
		},
	])(
		'ends $model, which an earlier version offered',
		({ engine, field, model, date }) => {
			expect(
				selectedModelRetirement(
					mergeSettings({ [field]: model }),
					engine,
				)?.date,
			).toBe(date);
		},
	);

	it('sends nobody from a model that goes to one that goes too', () => {
		const gone = RETIREMENTS.flatMap(({ retires }) =>
			'model' in retires ? [retires.model] : [],
		);

		for (const { instead } of RETIREMENTS) {
			expect(
				gone.filter((id) => instead.split(/[ ,]/).includes(id)),
			).toEqual([]);
		}
	});

	it("ends voxtral-mini-latest on Mistral's European host too", () => {
		const settings = mergeSettings({
			voxtralModel: 'voxtral-mini-latest',
			mistralBaseUrl: 'https://api.eu.mistral.ai/v1',
		});

		expect(
			selectedModelRetirement(settings, ENGINE_IDS.VOXTRAL)?.date,
		).toBe('2027-04-30');
	});

	it('has nothing to say about the engine that is reached over no account', () => {
		expect(
			selectedModelRetirement(
				mergeSettings({}),
				ENGINE_IDS.LOCAL_WHISPER,
			),
		).toBeUndefined();
	});
});

describe('the declared rows', () => {
	it.each(RETIREMENTS.map((retirement) => ({ retirement })))(
		'give $retirement.name a real calendar day',
		({ retirement }) => {
			expect(new Date(retirement.date).toISOString()).toBe(
				`${retirement.date}T00:00:00.000Z`,
			);
		},
	);
});

describe('retirementMessage', () => {
	const whisper = defined(whisperAt(OPENAI));

	it('names the day and the way out while there is time', () => {
		const message = retirementMessage(whisper, new Date(2026, 11, 22));

		expect(message).toContain(
			'OpenAI shuts down whisper-1 on February 26, 2027.',
		);
		expect(message).toContain('Deepgram');
	});

	it('says the model is gone once the day is over', () => {
		const message = retirementMessage(whisper, new Date(2027, 1, 27));

		expect(message).toContain(
			'OpenAI shut down whisper-1 on February 26, 2027, so it no longer works.',
		);
		expect(message).toContain('Deepgram');
	});

	it('counts the day itself as one it still works', () => {
		expect(isRetired(whisper, new Date(2027, 1, 26, 23, 59))).toBe(false);
		expect(isRetired(whisper, new Date(2027, 1, 27, 0, 0))).toBe(true);
	});
});
