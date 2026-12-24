/**
 * How the wanted shape of an answer travels to each LLM vendor, and what
 * happens where a server refuses it. The prompt alone asked for JSON before,
 * so a model was free to answer in any other shape.
 * @module tests/integration/structuredAnswers.test
 */

import { LLM_PROVIDER_IDS } from 'src/constants';
import type { LlmProviderId } from 'src/settings/settingsSchema';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { createLlmProvider } from 'src/transcription/factories';
import { type AnswerShape, objectOf } from 'src/transcription/llm/answerSchema';
import type {
	LlmCompleteOptions,
	LlmProvider,
} from 'src/transcription/llm/LlmProvider';
import { at, jsonBody } from '../helpers/assertions';
import { captureRequests, queueResponses } from '../helpers/network';

const SHAPE: AnswerShape = {
	name: 'steps',
	schema: objectOf([
		[
			'steps',
			{
				type: 'array',
				items: objectOf([
					['at', { type: 'integer' }],
					['text', { type: 'string' }],
				]),
			},
		],
	]),
};

/**
 * The JSON Schema {@link SHAPE} is expected to become.
 * @param extra - Keys a vendor adds to every item
 */
function stepsSchema(extra: Record<string, object> = {}): object {
	const properties = {
		at: { type: 'integer' },
		text: { type: 'string' },
		...extra,
	};
	return {
		type: 'object',
		properties: {
			steps: {
				type: 'array',
				items: {
					type: 'object',
					properties,
					required: Object.keys(properties),
					additionalProperties: false,
				},
			},
		},
		required: ['steps'],
		additionalProperties: false,
	};
}

/** An answer every wire format reads as `{}`. */
const ANSWER = {
	status: 200,
	text: JSON.stringify({
		choices: [{ finish_reason: 'stop', message: { content: '{}' } }],
		candidates: [
			{ finishReason: 'STOP', content: { parts: [{ text: '{}' }] } },
		],
		stop_reason: 'end_turn',
		content: [{ type: 'text', text: '{}' }],
	}),
};

/**
 * The client a vendor's settings build.
 * @param llmProvider - The vendor
 */
function client(llmProvider: LlmProviderId): LlmProvider {
	return createLlmProvider(
		mergeSettings({
			llmProvider,
			whisperApiKey: 'k',
			anthropicApiKey: 'k',
			geminiApiKey: 'k',
			mistralApiKey: 'k',
			deepSeekApiKey: 'k',
		}),
	);
}

/**
 * Asks a client for the steps.
 * @param llm - The client
 * @param options - Options besides the shape
 */
function askForSteps(
	llm: LlmProvider,
	options: LlmCompleteOptions = {},
): Promise<unknown> {
	return llm.complete({ system: 's', user: 'u' }, 512, {
		...options,
		answer: SHAPE,
	});
}

const CHAT_SCHEMA = {
	response_format: {
		type: 'json_schema',
		json_schema: { name: 'steps', strict: true, schema: stepsSchema() },
	},
};

describe('the shape of an answer on the wire', () => {
	it.each([
		{ vendor: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE, fields: CHAT_SCHEMA },
		{ vendor: LLM_PROVIDER_IDS.MISTRAL, fields: CHAT_SCHEMA },
		{
			vendor: LLM_PROVIDER_IDS.DEEPSEEK,
			fields: { response_format: { type: 'json_object' } },
		},
		{
			vendor: LLM_PROVIDER_IDS.GEMINI,
			fields: {
				generationConfig: expect.objectContaining({
					responseMimeType: 'application/json',
					responseJsonSchema: stepsSchema(),
				}),
			},
		},
		{
			// Beside the effort, which shares the body key; and every item ends
			// in a short key, without which Claude may stop after the first.
			vendor: LLM_PROVIDER_IDS.ANTHROPIC,
			fields: {
				output_config: {
					effort: 'low',
					format: {
						type: 'json_schema',
						schema: stepsSchema({
							_end_of_item: { type: 'integer' },
						}),
					},
				},
			},
		},
	])('is written in the format of $vendor', async ({ vendor, fields }) => {
		const sent = captureRequests(ANSWER);

		await askForSteps(client(vendor));

		expect(jsonBody(at(sent, 0))).toMatchObject(fields);
	});

	it('is left out of a call that wants plain text', async () => {
		const sent = captureRequests(ANSWER);

		await client(LLM_PROVIDER_IDS.OPENAI_COMPATIBLE).complete(
			{ system: 's', user: 'u' },
			512,
		);

		expect(jsonBody(at(sent, 0))).not.toHaveProperty('response_format');
	});
});

describe('a server that refuses the shape', () => {
	it.each([
		{ status: 400, message: "'response_format.type' must be 'text'" },
		{ status: 400, message: 'This model does not support json_schema' },
		{ status: 422, message: 'body.response_format: extra not permitted' },
	])(
		'is asked again without it after $status: $message',
		async ({ status, message }) => {
			const sent = queueResponses([
				{ status, text: JSON.stringify({ error: { message } }) },
				ANSWER,
			]);
			const llm = client(LLM_PROVIDER_IDS.OPENAI_COMPATIBLE);

			await askForSteps(llm, { temperature: 0 });
			await askForSteps(llm, { temperature: 0 });

			expect(
				sent.map(
					(param) =>
						'response_format' in
						jsonBody<Record<string, unknown>>(param),
				),
			).toEqual([true, false, false]);
		},
	);

	it.each([
		'Failed to validate JSON',
		'Failed to generate JSON',
		'Generated JSON does not match the expected schema. Please adjust your prompt.',
	])(
		'is asked with it again on the next call after one failed answer: %s',
		async (message) => {
			const sent = queueResponses([
				{ status: 400, text: JSON.stringify({ error: { message } }) },
				ANSWER,
				ANSWER,
			]);
			const llm = client(LLM_PROVIDER_IDS.OPENAI_COMPATIBLE);

			await askForSteps(llm);
			await askForSteps(llm);

			expect(
				sent.map(
					(param) =>
						'response_format' in
						jsonBody<Record<string, unknown>>(param),
				),
			).toEqual([true, false, true]);
		},
	);

	it('keeps the reasoning effort Claude takes when only the format is refused', async () => {
		const sent = queueResponses([
			{
				status: 400,
				text: JSON.stringify({
					error: {
						message:
							'output_config.format: Schema is too complex for compilation.',
					},
				}),
			},
			ANSWER,
		]);

		await askForSteps(client(LLM_PROVIDER_IDS.ANTHROPIC));

		expect(jsonBody(at(sent, 1))).toMatchObject({
			output_config: { effort: 'low' },
		});
		expect(jsonBody(at(sent, 1))).not.toHaveProperty(
			'output_config.format',
		);
	});
});
