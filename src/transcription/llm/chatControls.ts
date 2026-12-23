/**
 * The generation controls each vendor's chat models are asked with: how much
 * they may reason, and the sampling temperature.
 *
 * The two are decided together because they exclude each other: a model that
 * reasons refuses a temperature (OpenAI) or ignores it (DeepSeek). Everything
 * here is a first guess the endpoint may turn down, see
 * {@link OptionalFieldNegotiator}, so a pattern names only the ids a vendor
 * documents, and any other id gets no reasoning control at all.
 * @module transcription/llm/chatControls
 */

import type { AnswerShape } from './answerSchema';
import type { OptionalField } from './optionalFields';

/** What a caller can ask of a generation, whichever vendor answers it. */
export interface GenerationOptions {
	/**
	 * Sampling temperature. The advanced transcription context agents pin it
	 * to 0 so the same recording yields the same bias prompt on every run. It
	 * is not sent to a model whose vendor documents that it takes none.
	 */
	temperature?: number;
	/**
	 * Asks for no reasoning at all, where the model documents such a mode, and
	 * for the lowest effort elsewhere. For short extractions, whose small
	 * output limit reasoning would otherwise spend before the answer starts.
	 */
	skipReasoning?: boolean;
	/**
	 * The JSON the answer is read as, for a vendor that can hold the model to
	 * it. The prompt still asks for it in words, for one that cannot.
	 */
	answer?: AnswerShape | undefined;
}

/** Picks the optional fields of one call to an OpenAI-compatible endpoint. */
export type ChatControls = (
	options: GenerationOptions,
) => readonly OptionalField[];

/**
 * The reasoning efforts the plugin asks for. Cleanup, summaries, chapter
 * titles and the context agents gain nothing from reasoning, and it is billed
 * and counted against the same output limit as the answer, while the vendors'
 * own defaults are mostly `medium` (OpenAI) and `high` (DeepSeek, Mistral).
 */
const ReasoningEffort = {
	/** The lowest effort of a model that reasons. */
	Low: 'low',
	/** Reasoning turned off. */
	None: 'none',
} as const;

/** One effort (derived from {@link ReasoningEffort}). */
type ReasoningEffort = (typeof ReasoningEffort)[keyof typeof ReasoningEffort];

/**
 * OpenAI's reasoning generations. GPT-5 and GPT-6 models take `low` and refuse
 * a temperature while they reason.
 * See https://developers.openai.com/api/docs/guides/reasoning
 */
const OPENAI_REASONING_PATTERN = /^gpt-[56](?:[.-]|$)/i;

/**
 * The OpenAI models whose pages list `none` among their efforts, read in
 * December 2026. It is no property of a generation: GPT-6 Astra, GPT-6.1 Sol,
 * GPT-6.2 Sol and GPT-6.3 Astra answer it with a 400.
 */
const OPENAI_NO_REASONING_PATTERN =
	/^gpt-(?:6\.1-terra|6-sol|6-luna|5\.6-(?:sol|terra|luna)|5\.[1245])(?:-|$)/i;

/**
 * The OpenAI models that do not reason unless asked to. Their pages name
 * `none` as the default, so `low` would add reasoning rather than limit it.
 */
const OPENAI_NONE_BY_DEFAULT_PATTERN = /^gpt-5\.[124](?:-|$)/i;

/**
 * The DeepSeek models with a thinking mode, on by default. The chat endpoint
 * documents `none` as the effort that turns it off.
 * See https://api-docs.deepseek.com/guides/thinking_mode
 */
const DEEPSEEK_REASONING_PATTERN = /^deepseek-(?:flash|v4)(?:-|$)/i;

/**
 * The Mistral models that always reason and take `low`: Large 4, and Mistral 5
 * Flash and Nano. The older ones refuse that effort in one way or another
 * (Small 4 accepts only `none` and `high`, Large 3 does not reason), so it goes
 * to these ids alone.
 */
const MISTRAL_REASONING_PATTERN =
	/^mistral-(?:large(?:-latest|-4(?:-.*)?)?|5-(?:0-)?(?:flash|nano))$/i;

/** The caller's temperature as an optional field, when it asked for one. */
export function temperatureField(
	options: GenerationOptions | undefined,
): OptionalField[] {
	const temperature = options?.temperature;
	return temperature === undefined
		? []
		: [{ names: ['temperature'], fragment: { temperature } }];
}

/**
 * The reasoning effort as the chat completions field that carries it.
 * @param effort - The effort to ask for
 */
function effortField(effort: ReasoningEffort): OptionalField {
	return {
		names: ['reasoning_effort'],
		fragment: { reasoning_effort: effort },
	};
}

/**
 * The controls of a model that takes a temperature only while it does not
 * reason.
 * @param effort - The effort to ask for
 * @param options - What the caller asked for
 */
function exclusiveControls(
	effort: ReasoningEffort,
	options: GenerationOptions,
): OptionalField[] {
	return effort === ReasoningEffort.None
		? [effortField(effort), ...temperatureField(options)]
		: [effortField(effort)];
}

/**
 * The controls an OpenAI model is asked with. The account's Base URL may name
 * another server, whose models match no pattern and get the temperature alone.
 * @param model - Model id
 */
export function openAiChatControls(model: string): ChatControls {
	const id = model.trim();
	if (!OPENAI_REASONING_PATTERN.test(id)) {
		return temperatureField;
	}

	const lowest = OPENAI_NO_REASONING_PATTERN.test(id)
		? ReasoningEffort.None
		: ReasoningEffort.Low;
	const usual = OPENAI_NONE_BY_DEFAULT_PATTERN.test(id)
		? ReasoningEffort.None
		: ReasoningEffort.Low;

	return (options) =>
		exclusiveControls(options.skipReasoning ? lowest : usual, options);
}

/**
 * The controls a DeepSeek model is asked with.
 * @param model - Model id
 */
export function deepSeekChatControls(model: string): ChatControls {
	if (!DEEPSEEK_REASONING_PATTERN.test(model.trim())) {
		return temperatureField;
	}
	return (options) =>
		exclusiveControls(
			options.skipReasoning ? ReasoningEffort.None : ReasoningEffort.Low,
			options,
		);
}

/**
 * The controls a Mistral model is asked with. Mistral documents no conflict
 * between the two, so the temperature stays.
 * @param model - Model id
 */
export function mistralChatControls(model: string): ChatControls {
	if (!MISTRAL_REASONING_PATTERN.test(model.trim())) {
		return temperatureField;
	}
	return (options) => [
		effortField(ReasoningEffort.Low),
		...temperatureField(options),
	];
}
