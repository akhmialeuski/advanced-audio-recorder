/**
 * Mistral as an LLM vendor, driven through the settings, the factory and the
 * OpenAI-compatible client on the wire. Mistral Large 4 and Mistral 5 always
 * reason, which changes both what a request has to ask for and the shape the
 * answer comes in, while the other Mistral models refuse the effort it takes.
 * @module tests/integration/mistralVendor.test
 */

import { LLM_PROVIDER_IDS } from 'src/constants';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { createLlmProvider } from 'src/transcription/factories';
import type { LlmPrompt } from 'src/transcription/llmPostProcess';
import { jsonBody } from '../helpers/assertions';
import { captureRequests, queueResponses } from '../helpers/network';

const PROMPT: LlmPrompt = { system: 'Clean up.', user: 'uh so we agreed' };

/**
 * Sends one prompt to a Mistral model.
 * @param content - The message content the endpoint answers with
 * @param model - Model picked in the settings; the shipped default if omitted
 * @returns The answer read out of the response, and the body that was sent
 */
async function ask(
	content: unknown,
	model?: string,
): Promise<{ text: string; body: Record<string, unknown> }> {
	const settings = mergeSettings({
		llmProvider: LLM_PROVIDER_IDS.MISTRAL,
		mistralApiKey: 'mistral-key',
		...(model === undefined ? {} : { llmMistralModel: model }),
	});
	const sent = captureRequests({
		text: JSON.stringify({ choices: [{ message: { content } }] }),
	});
	const { text } = await createLlmProvider(settings).complete(PROMPT, 1024);

	expect(sent).toHaveLength(1);
	return { text, body: jsonBody<Record<string, unknown>>(sent[0]) };
}

describe('Mistral LLM vendor', () => {
	it('asks the default model for the lowest effort and reads its answer past the reasoning', async () => {
		const { text, body } = await ask([
			{ type: 'thinking', thinking: [{ type: 'text', text: 'Hmm.' }] },
			{ type: 'text', text: 'So we agreed.' },
		]);

		expect(body.model).toBe('mistral-large-latest');
		expect(body.reasoning_effort).toBe('low');
		expect(text).toBe('So we agreed.');
	});

	it.each([
		'mistral-large-4',
		'mistral-large-4-0',
		'mistral-5-flash',
		'mistral-5-0-flash',
		'mistral-5-nano',
		'mistral-5-0-nano',
	])('sends the lowest effort to %s, which always reasons', async (model) => {
		const { body } = await ask('ok', model);

		expect(body.reasoning_effort).toBe('low');
	});

	it.each([
		'mistral-small-latest',
		'mistral-medium-latest',
		'mistral-large-2512',
	])('sends no effort to %s, which refuses it', async (model) => {
		const { text, body } = await ask('So we agreed.', model);

		expect(body).not.toHaveProperty('reasoning_effort');
		expect(text).toBe('So we agreed.');
	});

	// `mistral-large-latest` is an alias Mistral can move to a model that takes
	// no such effort, and every prompt on the default model would then fail.
	it('drops the effort once the endpoint refuses it, and does not ask again', async () => {
		const sent = queueResponses([
			{
				status: 400,
				text: "reasoning_effort 'low' is not supported by this model",
			},
			{
				text: JSON.stringify({
					choices: [{ message: { content: 'So we agreed.' } }],
				}),
			},
		]);
		const provider = createLlmProvider(
			mergeSettings({
				llmProvider: LLM_PROVIDER_IDS.MISTRAL,
				mistralApiKey: 'mistral-key',
			}),
		);

		const first = await provider.complete(PROMPT, 1024);
		const second = await provider.complete(PROMPT, 1024);

		expect([first.text, second.text]).toEqual([
			'So we agreed.',
			'So we agreed.',
		]);
		expect(
			sent.map(
				(request) =>
					jsonBody<Record<string, unknown>>(request).reasoning_effort,
			),
		).toEqual(['low', undefined, undefined]);
	});

	it('raises a refusal that names no field it sent', async () => {
		const sent = queueResponses([{ status: 400, text: 'model not found' }]);
		const provider = createLlmProvider(
			mergeSettings({
				llmProvider: LLM_PROVIDER_IDS.MISTRAL,
				mistralApiKey: 'mistral-key',
			}),
		);

		await expect(provider.complete(PROMPT, 1024)).rejects.toThrow(
			'model not found',
		);
		expect(sent).toHaveLength(1);
	});
});
