/**
 * What the OpenAI and DeepSeek clients ask of a model's generation, driven
 * through the settings, the factory and the client on the wire.
 *
 * Most of their models reason by default, billed and counted against the output limit,
 * and OpenAI refuses a temperature while a model reasons. The context agents
 * pin one, so on the default model every agent failed with a console warning.
 * @module tests/integration/chatGenerationControls.test
 */

import { LLM_PROVIDER_IDS } from 'src/constants';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { createLlmProvider } from 'src/transcription/factories';
import type {
	LlmCompleteOptions,
	LlmProvider,
} from 'src/transcription/llm/LlmProvider';
import type { LlmPrompt } from 'src/transcription/llmPostProcess';
import { jsonBody } from '../helpers/assertions';
import { captureRequests, queueResponses } from '../helpers/network';
import type { MockRequestUrlParam } from '../mocks/obsidian';

const PROMPT: LlmPrompt = { system: 'List the names.', user: 'transcript' };

const OK = {
	text: JSON.stringify({ choices: [{ message: { content: 'ok' } }] }),
};

/** What a context agent asks for. */
const AGENT: LlmCompleteOptions = { temperature: 0, skipReasoning: true };

/**
 * The client the settings select for a model.
 * @param model - Model id; a DeepSeek one selects that vendor
 */
function clientFor(model: string): LlmProvider {
	const overrides: Partial<AudioRecorderSettings> = model.startsWith(
		'deepseek',
	)
		? {
				llmProvider: LLM_PROVIDER_IDS.DEEPSEEK,
				llmDeepSeekModel: model,
			}
		: {
				llmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
				llmOpenAiModel: model,
			};
	return createLlmProvider(
		mergeSettings({
			...overrides,
			whisperApiKey: 'key',
			deepSeekApiKey: 'key',
		}),
	);
}

/**
 * The generation controls each captured request carried.
 * @param sent - The requests a capture recorded
 */
function controlsOf(
	sent: MockRequestUrlParam[],
): { effort: unknown; temperature: unknown }[] {
	return sent.map((request) => {
		const body = jsonBody<Record<string, unknown>>(request);
		return {
			effort: body.reasoning_effort,
			temperature: body.temperature,
		};
	});
}

describe('the generation controls of a chat request', () => {
	it.each([
		{ model: 'gpt-6.1-terra' },
		{ model: 'gpt-6-luna' },
		{ model: 'gpt-6.3-astra' },
		{ model: 'gpt-5' },
		{ model: 'gpt-5.5' },
		{ model: 'deepseek-flash' },
		{ model: 'deepseek-v4-pro' },
	])('asks $model for a low effort in a rewrite', async ({ model }) => {
		const sent = captureRequests(OK);

		await clientFor(model).complete(PROMPT, 4096);

		expect(controlsOf(sent)).toEqual([
			{ effort: 'low', temperature: undefined },
		]);
	});

	it.each([
		{ model: 'gpt-6.1-terra' },
		{ model: 'gpt-6.1-terra-2026-10-06' },
		{ model: 'gpt-6-sol' },
		{ model: 'gpt-6-luna' },
		{ model: 'gpt-5.6-sol' },
		{ model: 'gpt-5.5' },
		{ model: 'gpt-5.4' },
		{ model: 'gpt-5.4-mini' },
		{ model: 'gpt-5.2' },
		{ model: 'gpt-5.1' },
		{ model: 'deepseek-flash' },
		{ model: 'deepseek-v4-pro' },
	])(
		'turns reasoning off on $model for an agent, which leaves the temperature usable',
		async ({ model }) => {
			const sent = captureRequests(OK);

			await clientFor(model).complete(PROMPT, 4096, AGENT);

			expect(controlsOf(sent)).toEqual([
				{ effort: 'none', temperature: 0 },
			]);
		},
	);

	it.each([
		{ model: 'gpt-5.1' },
		{ model: 'gpt-5.2' },
		{ model: 'gpt-5.4' },
		{ model: 'gpt-5.4-mini' },
	])(
		'leaves $model, which reasons only when asked, without reasoning in a rewrite',
		async ({ model }) => {
			const sent = captureRequests(OK);

			await clientFor(model).complete(PROMPT, 4096);

			expect(controlsOf(sent)).toEqual([
				{ effort: 'none', temperature: undefined },
			]);
		},
	);

	it.each([
		{ model: 'gpt-6-astra' },
		{ model: 'gpt-6.3-astra' },
		{ model: 'gpt-6.1-sol' },
		{ model: 'gpt-6.2-sol' },
	])(
		'asks $model, which always reasons, for a low effort and no temperature',
		async ({ model }) => {
			const sent = captureRequests(OK);

			await clientFor(model).complete(PROMPT, 4096, AGENT);

			expect(controlsOf(sent)).toEqual([
				{ effort: 'low', temperature: undefined },
			]);
		},
	);

	it.each([
		{ model: 'gpt-4o-mini' },
		{ model: 'llama-3.3-70b' },
		{ model: 'deepseek-r1:8b' },
	])(
		'sends $model the temperature alone, since its reasoning is not documented',
		async ({ model }) => {
			const sent = captureRequests(OK);

			await clientFor(model).complete(PROMPT, 4096, AGENT);

			expect(controlsOf(sent)).toEqual([
				{ effort: undefined, temperature: 0 },
			]);
		},
	);
});

describe('a control the endpoint refuses', () => {
	// OpenAI words it in both ways, for the field and for its value
	it.each([
		"Unsupported parameter: 'temperature' is not supported with this model.",
		"Unsupported value: 'temperature' does not support 0 with this model. Only the default (1) value is supported.",
	])('drops a temperature refused as "%s" for good', async (text) => {
		const sent = queueResponses([{ status: 400, text }, OK]);
		const client = clientFor('my-reasoning-model');

		const first = await client.complete(PROMPT, 4096, AGENT);
		await client.complete(PROMPT, 4096, AGENT);

		expect(first.text).toBe('ok');
		expect(controlsOf(sent).map(({ temperature }) => temperature)).toEqual([
			0,
			undefined,
			undefined,
		]);
	});

	// DeepSeek and servers that check the body against a schema answer 422.
	it.each([
		{ status: 400, text: 'Unknown argument: reasoning_effort' },
		{
			status: 422,
			text: '{"detail":[{"type":"extra_forbidden","loc":["body","reasoning_effort"]}]}',
		},
	])(
		'drops the effort on a server that refuses it with $status',
		async (refusal) => {
			const sent = queueResponses([refusal, OK]);

			await clientFor('gpt-6.1-terra').complete(PROMPT, 4096, AGENT);

			expect(controlsOf(sent)).toEqual([
				{ effort: 'none', temperature: 0 },
				{ effort: undefined, temperature: 0 },
			]);
		},
	);

	it('raises a refusal that names nothing it sent', async () => {
		const sent = queueResponses([
			{ status: 422, text: 'messages: field required' },
		]);

		await expect(
			clientFor('gpt-6.1-terra').complete(PROMPT, 4096, AGENT),
		).rejects.toThrow('422');
		expect(sent).toHaveLength(1);
	});

	// The message explains the refusal by the other field, which must stay.
	it('drops only the field the refusal names first', async () => {
		const sent = queueResponses([
			{
				status: 400,
				text: "'temperature' is not supported with this reasoning_effort",
			},
			OK,
		]);

		await clientFor('gpt-6.1-terra').complete(PROMPT, 4096, AGENT);

		expect(controlsOf(sent)[1]).toEqual({
			effort: 'none',
			temperature: undefined,
		});
	});

	it('settles the limit name and a refused control in one call', async () => {
		const sent = queueResponses([
			{ status: 400, text: "'temperature' is not supported" },
			{ status: 400, text: "'max_tokens' is not supported" },
			OK,
		]);

		await clientFor('gpt-6.1-terra').complete(PROMPT, 4096, AGENT);

		expect(jsonBody<Record<string, unknown>>(sent[2])).toMatchObject({
			max_completion_tokens: 4096,
			reasoning_effort: 'none',
		});
		expect(controlsOf(sent)[2]?.temperature).toBeUndefined();
	});
});
