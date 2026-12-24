/**
 * The shape an answer is asked for in, described once for every vendor.
 *
 * It holds only what every vendor's schema subset can say: text, whole
 * numbers, lists and objects whose keys are all required. A limit on the
 * number of items, for one, is left to the prompt, because Anthropic refuses
 * the keyword. How a request carries the shape is in
 * {@link module:transcription/llm/answerFormat}.
 * @module transcription/llm/answerSchema
 */

/** One value of an answer. */
export type AnswerSchema =
	| { readonly type: 'string' | 'integer' }
	| { readonly type: 'array'; readonly items: AnswerSchema }
	| ObjectSchema;

/** An object with exactly these keys. */
export interface ObjectSchema {
	readonly type: 'object';
	readonly properties: Readonly<Record<string, AnswerSchema>>;
}

/**
 * A whole answer. Always an object, because OpenAI takes no other root and
 * DeepSeek's JSON mode writes no other.
 */
export interface AnswerShape {
	/** Names the schema to a vendor that asks for a name. */
	readonly name: string;
	readonly schema: ObjectSchema;
}

/** A text. */
export const TEXT: AnswerSchema = { type: 'string' };

/** A list of texts. */
export const TEXT_LIST: AnswerSchema = { type: 'array', items: TEXT };

/**
 * An object with the given keys, in the order given.
 * @param fields - Every key with its value's schema
 */
export function objectOf(
	fields: Iterable<readonly [string, AnswerSchema]>,
): ObjectSchema {
	return { type: 'object', properties: Object.fromEntries(fields) };
}

/**
 * The schema as JSON Schema, in the strict form OpenAI, Anthropic and Mistral
 * require and Gemini accepts: every key required and no other allowed.
 * @param schema - The value to describe
 */
export function strictJsonSchema(
	schema: AnswerSchema,
): Record<string, unknown> {
	switch (schema.type) {
		case 'array':
			return { type: 'array', items: strictJsonSchema(schema.items) };
		case 'object':
			return {
				type: 'object',
				properties: Object.fromEntries(
					Object.entries(schema.properties).map(([key, value]) => [
						key,
						strictJsonSchema(value),
					]),
				),
				required: Object.keys(schema.properties),
				additionalProperties: false,
			};
		default:
			return { type: schema.type };
	}
}
