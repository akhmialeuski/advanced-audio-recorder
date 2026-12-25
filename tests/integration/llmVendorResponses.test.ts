/**
 * Runs each LLM vendor's real client over the example answer that vendor
 * publishes, so the text and the token counts are read from a body the plugin's
 * author did not write.
 * @module tests/integration/llmVendorResponses.test
 */

import { LLM_PROVIDER_IDS } from 'src/constants';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { createLlmProvider } from 'src/transcription/factories';
import { captureRequests } from '../helpers/network';
import { vendorBody } from '../helpers/vendorResponses';

describe('the LLM vendors on their documented responses', () => {
	it.each([
		{
			vendor: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
			example: 'openai-chat',
			text: 'Hello! How can I assist you today?',
			usage: { inputTokens: 19, outputTokens: 10 },
		},
		{
			vendor: LLM_PROVIDER_IDS.ANTHROPIC,
			example: 'anthropic-messages',
			text: 'Hello!',
			usage: { inputTokens: 12, outputTokens: 6 },
		},
		{
			vendor: LLM_PROVIDER_IDS.GEMINI,
			example: 'gemini-text',
			text: expect.stringMatching(/^```python\n[\s\S]*```$/) as string,
			usage: { inputTokens: 9, outputTokens: 87 },
		},
		{
			vendor: LLM_PROVIDER_IDS.MISTRAL,
			example: 'mistral-chat',
			text: 'La capitale de la France est **Paris**.',
			usage: { inputTokens: 26, outputTokens: 10 },
		},
		{
			vendor: LLM_PROVIDER_IDS.DEEPSEEK,
			example: 'deepseek-chat',
			text: 'Hello! \u{1F44B} How can I help you today?',
			usage: { inputTokens: 7, outputTokens: 11 },
		},
	])(
		'reads the answer in $example',
		async ({ vendor, example, ...answer }) => {
			captureRequests({ text: JSON.stringify(vendorBody(example)) });
			const settings = mergeSettings({
				llmProvider: vendor,
				whisperApiKey: 'sk-test',
				anthropicApiKey: 'ak-test',
				geminiApiKey: 'gm-test',
				mistralApiKey: 'ml-test',
				deepSeekApiKey: 'ds-test',
			});

			const completion = await createLlmProvider(settings).complete(
				{ system: 'Answer.', user: 'Hello' },
				1024,
			);

			expect(completion).toEqual(answer);
		},
	);
});
