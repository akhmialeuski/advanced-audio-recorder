/**
 * How each wire format is asked for an answer of a given shape.
 *
 * Every one is an optional field: a model or a compatible server may not know
 * it, and the prompt asks for the same JSON in words, so a refusal costs one
 * extra request and the tolerant reading of the answer takes over.
 * @module transcription/llm/answerFormat
 */

import {
	type AnswerSchema,
	type AnswerShape,
	strictJsonSchema,
} from './answerSchema';
import type { ChatControls, GenerationOptions } from './chatControls';
import type { OptionalField } from './optionalFields';

/**
 * What a refusal may call the field, over all the servers that speak one of
 * these formats.
 */
const ANSWER_FORMAT_NAMES = [
	'response_format',
	'response format',
	'output_config.format',
	'responseJsonSchema',
	'response_json_schema',
	'responseMimeType',
	'response_mime_type',
	'schema',
	'json_object',
	'json mode',
	'structured output',
] as const;

/** How Groq reports an answer it generated and rejected against the schema. */
const FAILED_ANSWER_NAMES = [
	'failed to generate json',
	'failed to validate json',
	'does not match the expected schema',
] as const;

/** Builds the part of a request body that asks for a shape. */
type AnswerFragment = (shape: AnswerShape) => Record<string, unknown>;

/**
 * The field a fragment travels as, when the call asks for a shape.
 * @param options - What the caller asked for
 * @param fragment - Writes the shape in the vendor's format
 * @param names - What a refusal may call it
 */
function answerField(
	options: GenerationOptions | undefined,
	fragment: AnswerFragment,
	names: OptionalField['names'] = ANSWER_FORMAT_NAMES,
): OptionalField[] {
	return options?.answer
		? [
				{
					names,
					failedAnswerNames: FAILED_ANSWER_NAMES,
					fragment: fragment(options.answer),
				},
			]
		: [];
}

/**
 * The schema mode of Chat Completions, which OpenAI and Mistral share.
 * See https://developers.openai.com/api/docs/guides/structured-outputs and
 * https://docs.mistral.ai/inference/conversations/structured-output/custom
 */
export const jsonSchemaAnswer: ChatControls = (options) =>
	answerField(options, ({ name, schema }) => ({
		response_format: {
			type: 'json_schema',
			json_schema: {
				name,
				strict: true,
				schema: strictJsonSchema(schema),
			},
		},
	}));

/**
 * The JSON mode of Chat Completions, for DeepSeek, which has no schema mode.
 * It requires the word "json" in the prompt, which asks for it anyway.
 * See https://api-docs.deepseek.com/guides/json_mode/
 */
export const jsonObjectAnswer: ChatControls = (options) =>
	answerField(options, () => ({ response_format: { type: 'json_object' } }));

/**
 * The fields of several controls, as one.
 * @param controls - The controls to ask in turn
 */
export function combinedControls(
	...controls: readonly ChatControls[]
): ChatControls {
	return (options) => controls.flatMap((control) => control(options));
}

/**
 * Gemini's `generationConfig` fields for a shape.
 * See https://ai.google.dev/gemini-api/docs/generate-content/structured-output
 * @param options - What the caller asked for
 */
export function geminiAnswerField(
	options: GenerationOptions | undefined,
): OptionalField[] {
	return answerField(options, ({ schema }) => ({
		responseMimeType: 'application/json',
		responseJsonSchema: strictJsonSchema(schema),
	}));
}

/** The key {@link closedItems} ends each object of a list with. */
const ITEM_END_KEY = '_end_of_item';

/**
 * The schema with a short last key in every object of a list. Claude models
 * after 5.5 may stop a list at its first item when the item ends in free text,
 * and Anthropic's remedy is a short required key after it. The readers take
 * the keys they know, so this one is dropped with any other.
 * See https://platform.claude.com/docs/en/build-with-claude/structured-outputs/troubleshooting#an-array-stops-after-its-first-item
 * @param schema - The schema a caller asked for
 */
function closedItems(schema: AnswerSchema): AnswerSchema {
	if (schema.type === 'array') {
		const items = closedItems(schema.items);
		return {
			type: 'array',
			items:
				items.type === 'object'
					? {
							type: 'object',
							properties: {
								...items.properties,
								[ITEM_END_KEY]: { type: 'integer' },
							},
						}
					: items,
		};
	}

	if (schema.type === 'object') {
		return {
			type: 'object',
			properties: Object.fromEntries(
				Object.entries(schema.properties).map(([key, value]) => [
					key,
					closedItems(value),
				]),
			),
		};
	}

	return schema;
}

/**
 * Anthropic's `output_config.format` for a shape. The body key is shared with
 * the reasoning effort, so a refusal may name that alone.
 * See https://platform.claude.com/docs/en/build-with-claude/structured-outputs
 * @param options - What the caller asked for
 */
export function anthropicAnswerField(
	options: GenerationOptions | undefined,
): OptionalField[] {
	return answerField(
		options,
		({ schema }) => ({
			output_config: {
				format: {
					type: 'json_schema',
					schema: strictJsonSchema(closedItems(schema)),
				},
			},
		}),
		[...ANSWER_FORMAT_NAMES, 'output_config'],
	);
}
