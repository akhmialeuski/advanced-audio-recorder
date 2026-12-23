/**
 * What each client does with an answer that is not the whole answer. Only the
 * output limit used to be read, so a cleanup a filter or an overloaded service
 * stopped half way was saved over the transcript.
 * @module tests/unit/llmAnswerEnding.test
 */

import { AnswerEnding } from 'src/transcription/answerEnding';
import {
	AnthropicLlmProvider,
	GeminiLlmProvider,
	OpenAiCompatibleLlmProvider,
	type LlmCompletion,
	type LlmProvider,
} from 'src/transcription/llm/LlmProvider';
import { LlmIncompleteAnswerError } from 'src/transcription/llm/llmResponse';
import { OPENAI_IDENTITY } from '../helpers/llmDoubles';
import { captureRequests } from '../helpers/network';
import { outcomeOf, type Outcome } from '../helpers/async';

const CONFIG = { baseUrl: 'https://llm.example', apiKey: 'k', model: 'm' };

/** The start of an answer, which reads as the whole of one. */
const PARTIAL = 'So we agreed';

/** Each wire format: its client, and a response that ended for a reason. */
const FORMATS = {
	openAi: {
		client: (): LlmProvider =>
			new OpenAiCompatibleLlmProvider(CONFIG, OPENAI_IDENTITY),
		body: (reason: string): object => ({
			choices: [{ finish_reason: reason, message: { content: PARTIAL } }],
			usage: { prompt_tokens: 900, completion_tokens: 40 },
		}),
	},
	anthropic: {
		client: (): LlmProvider => new AnthropicLlmProvider(CONFIG),
		body: (reason: string): object => ({
			stop_reason: reason,
			content: [{ type: 'text', text: PARTIAL }],
			usage: { input_tokens: 900, output_tokens: 40 },
		}),
	},
	gemini: {
		client: (): LlmProvider => new GeminiLlmProvider(CONFIG),
		body: (reason: string): object => ({
			candidates: [
				{
					finishReason: reason,
					content: { parts: [{ text: PARTIAL }] },
				},
			],
			usageMetadata: { promptTokenCount: 900, candidatesTokenCount: 40 },
		}),
	},
} as const;

type Format = keyof typeof FORMATS;

/**
 * Completes a prompt against one fixed response.
 * @param format - The wire format answering
 * @param body - The response body
 */
function answer(format: Format, body: object): Promise<Outcome<LlmCompletion>> {
	captureRequests({ text: JSON.stringify(body) });
	return outcomeOf(
		FORMATS[format].client().complete({ system: 's', user: 'u' }, 4096),
	);
}

const {
	ContextWindow,
	Interrupted,
	OutputLimit,
	Refused,
	RequestLimit,
	SchemaUnmet,
} = AnswerEnding;

describe('an answer that did not end on its own', () => {
	it.each([
		{ format: 'openAi', reason: 'length', ending: OutputLimit },
		{ format: 'openAi', reason: 'model_length', ending: ContextWindow },
		{ format: 'openAi', reason: 'content_filter', ending: Refused },
		{ format: 'openAi', reason: 'error', ending: Interrupted },
		{
			format: 'openAi',
			reason: 'insufficient_system_resource',
			ending: Interrupted,
		},
		{ format: 'openAi', reason: 'aborted', ending: Interrupted },
		{ format: 'anthropic', reason: 'max_tokens', ending: OutputLimit },
		{
			format: 'anthropic',
			reason: 'model_context_window_exceeded',
			ending: ContextWindow,
		},
		{ format: 'anthropic', reason: 'refusal', ending: Refused },
		{ format: 'anthropic', reason: 'pause_turn', ending: Interrupted },
		{
			format: 'anthropic',
			reason: 'schema_enforcement_failed',
			ending: SchemaUnmet,
		},
		{ format: 'gemini', reason: 'MAX_TOKENS', ending: OutputLimit },
		{ format: 'gemini', reason: 'CONTINUATION', ending: RequestLimit },
		{ format: 'gemini', reason: 'SAFETY', ending: Refused },
		{ format: 'gemini', reason: 'LANGUAGE', ending: Refused },
		{ format: 'gemini', reason: 'OTHER', ending: Interrupted },
		{ format: 'gemini', reason: 'MALFORMED_RESPONSE', ending: Interrupted },
	] satisfies { format: Format; reason: string; ending: AnswerEnding }[])(
		'is refused as $ending when $format stops with $reason, with its usage',
		async ({ format, reason, ending }) => {
			const outcome = await answer(format, FORMATS[format].body(reason));

			expect(outcome).toEqual({
				error: expect.any(LlmIncompleteAnswerError),
			});
			expect(outcome).toEqual({
				error: expect.objectContaining({
					ending,
					usage: { inputTokens: 900, outputTokens: 40 },
				}),
			});
		},
	);

	it.each([
		{ format: 'openAi', reason: 'stop' },
		{ format: 'openAi', reason: 'a_later_name' },
		{ format: 'anthropic', reason: 'end_turn' },
		{ format: 'anthropic', reason: 'a_later_name' },
		{ format: 'gemini', reason: 'STOP' },
		{ format: 'gemini', reason: 'A_LATER_NAME' },
	] satisfies { format: Format; reason: string }[])(
		'is not assumed when $format stops with $reason',
		async ({ format, reason }) => {
			const outcome = await answer(format, FORMATS[format].body(reason));

			expect(outcome).toEqual({
				value: expect.objectContaining({ text: PARTIAL }),
			});
		},
	);

	it('is not assumed from an empty refusal field', async () => {
		const outcome = await answer('openAi', {
			choices: [{ message: { content: PARTIAL, refusal: '' } }],
		});

		expect(outcome).toEqual({ value: { text: PARTIAL } });
	});

	// A gateway can answer 200 with a body that is no response object. It names
	// no ending, so it is read as an answer with no text, as it always was.
	it.each([
		{ format: 'openAi' },
		{ format: 'anthropic' },
		{ format: 'gemini' },
	] satisfies { format: Format }[])(
		'is not assumed from a $format body that is no object',
		async ({ format }) => {
			expect(await answer(format, [])).toEqual({ value: { text: '' } });
		},
	);

	it.each([
		{
			name: 'an OpenAI refusal in its own words',
			format: 'openAi',
			body: {
				choices: [
					{
						finish_reason: 'stop',
						message: {
							content: null,
							refusal: 'I cannot do that.',
						},
					},
				],
			},
			message:
				/declined to answer \(I cannot do that\.\)\. Change the prompt/,
		},
		{
			name: 'an Anthropic refusal by its category',
			format: 'anthropic',
			body: {
				stop_reason: 'refusal',
				stop_details: { type: 'refusal', category: 'cyber' },
				content: [],
			},
			message: /declined to answer \(cyber\)/,
		},
		{
			name: 'a full context window without advising a higher limit',
			format: 'anthropic',
			body: { stop_reason: 'model_context_window_exceeded', content: [] },
			message: /context window.*Use a shorter recording/,
		},
		{
			name: 'the limit of one request without advising a higher one',
			format: 'gemini',
			body: { candidates: [{ finishReason: 'CONTINUATION' }] },
			message:
				/^(?!.*Max output tokens).*in one request.*Use a shorter recording/,
		},
		{
			name: 'an interruption with the advice to try again',
			format: 'openAi',
			body: { choices: [{ finish_reason: 'aborted' }] },
			message: /broke off .* \(aborted\)\. Try again/,
		},
	] satisfies {
		name: string;
		format: Format;
		body: object;
		message: RegExp;
	}[])('explains $name', async ({ format, body, message }) => {
		expect(await answer(format, body)).toEqual({
			error: expect.objectContaining({
				message: expect.stringMatching(message),
			}),
		});
	});

	it.each([
		{ ending: OutputLimit, billed: true },
		{ ending: ContextWindow, billed: true },
		{ ending: RequestLimit, billed: true },
		{ ending: Refused, billed: false },
		{ ending: Interrupted, billed: false },
	])(
		'counts as billed: $billed when it ended as $ending without usage',
		({ ending, billed }) => {
			expect(new LlmIncompleteAnswerError('', {}, ending).billed).toBe(
				billed,
			);
		},
	);
});
