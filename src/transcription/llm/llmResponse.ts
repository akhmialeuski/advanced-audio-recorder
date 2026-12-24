/**
 * Pure extractors that pull the assistant text, and the token counts the
 * vendor billed, out of an OpenAI-style chat completion, an Anthropic
 * Messages response, or a Gemini generateContent response. Kept separate from
 * the network code so the response handling is unit tested.
 * @module transcription/llm/llmResponse
 */

import { isRecord } from '../../utils/objects';
import { AnswerEnding } from '../answerEnding';
import {
	geminiCandidateText,
	geminiEnding,
	geminiFinishReason,
	geminiPromptBlockReason,
	geminiUsage,
} from '../providers/geminiShared';

/**
 * How an OpenAI-style choice ended, by its `finish_reason`. One table for the
 * vendors that share the format, whose own names do not collide.
 */
const OPENAI_ENDINGS: ReadonlyMap<unknown, AnswerEnding> = new Map([
	['length', AnswerEnding.OutputLimit],
	['content_filter', AnswerEnding.Refused],
	// Mistral
	['model_length', AnswerEnding.ContextWindow],
	['error', AnswerEnding.Interrupted],
	// DeepSeek
	['insufficient_system_resource', AnswerEnding.Interrupted],
	['aborted', AnswerEnding.Interrupted],
]);

/**
 * How an Anthropic message ended, by its `stop_reason`.
 * See https://platform.claude.com/docs/en/build-with-claude/handling-stop-reasons
 */
const ANTHROPIC_ENDINGS: ReadonlyMap<unknown, AnswerEnding> = new Map([
	['max_tokens', AnswerEnding.OutputLimit],
	['model_context_window_exceeded', AnswerEnding.ContextWindow],
	['refusal', AnswerEnding.Refused],
	['pause_turn', AnswerEnding.Interrupted],
	['schema_enforcement_failed', AnswerEnding.SchemaUnmet],
]);

/**
 * The refusal categories Anthropic bills even when the model wrote nothing.
 * Every refusal reports usage, billed or not, and no field says which applies.
 * See https://platform.claude.com/docs/en/build-with-claude/refusals-and-fallback/pricing
 */
const ANTHROPIC_BILLED_REFUSALS: ReadonlySet<unknown> = new Set([
	'bio',
	'frontier_llm',
	'reasoning_extraction',
]);

/** How one response ended, read out of its vendor's wire format. */
export interface AnswerReading {
	readonly ending: AnswerEnding;
	/** The vendor's own word for the ending, for the message. */
	readonly reason?: string | undefined;
	/** What the vendor billed, empty when it billed or reported nothing. */
	readonly usage: LlmUsage;
	/** Reasoning tokens of the answer, when the vendor reported them. */
	readonly reasoningTokens?: number | undefined;
}

/** Whose limit an answer stopped at, and how large it was. */
export interface OutputLimit {
	/** The engine's name, as the user knows it. */
	readonly label: string;
	/** The output token limit the request carried. */
	readonly maxTokens: number;
}

/**
 * An answer that is not the whole answer, whatever ended it early. Its text
 * reads as a finished one, so every LLM client refuses it with an error of
 * this class, and no caller can put a part of an answer in place of the text
 * it was asked to work on.
 */
export class LlmIncompleteAnswerError extends Error {
	/**
	 * What the vendor billed for the refused answer, absent when it reported
	 * nothing, as the usage of a finished completion is.
	 */
	readonly usage: LlmUsage | undefined;

	/**
	 * @param message - What happened and what to do about it
	 * @param usage - What the vendor billed for the answer
	 * @param ending - How the answer ended
	 */
	constructor(
		message: string,
		usage: LlmUsage,
		readonly ending: AnswerEnding,
	) {
		super(message);
		this.name = 'LlmIncompleteAnswerError';
		this.usage = Object.keys(usage).length > 0 ? usage : undefined;
	}

	/**
	 * Whether the answer belongs in the cost total. One cut at a limit was
	 * generated and billed in full, reported or not. One that was refused or
	 * broken off may have cost nothing, so only reported usage is charged and
	 * no estimate is made up for it.
	 */
	get billed(): boolean {
		return (
			this.usage !== undefined ||
			this.ending === AnswerEnding.OutputLimit ||
			this.ending === AnswerEnding.ContextWindow ||
			this.ending === AnswerEnding.RequestLimit
		);
	}
}

/**
 * An answer the vendor cut at its output token limit. Such an answer is the
 * start of the text and reads as the whole of it: a cleanup cut this way
 * replaced an hour-long transcript with its first nine minutes.
 *
 * The message names the engine, the limit and where it is set, and the counts
 * the vendor reported ride along, so a caller that knows how long the answer
 * should have been can say how large the limit has to be.
 */
export class LlmAnswerTruncatedError extends LlmIncompleteAnswerError {
	/** Tokens of the prompt, when the vendor reported them. */
	readonly inputTokens: number | undefined;

	constructor(
		limit: OutputLimit,
		usage: LlmUsage,
		/**
		 * Tokens of the limit the model spent on reasoning before it answered,
		 * when the vendor reported them. They count against the same limit:
		 * `deepseek-flash` spent 17 552 of 50 000 on one cleanup.
		 */
		readonly reasoningTokens: number | undefined,
	) {
		super(
			`${limit.label} stopped at its output token limit of ` +
				`${String(limit.maxTokens)}` +
				(reasoningTokens
					? `, ${String(reasoningTokens)} of them spent on reasoning`
					: '') +
				', so the answer is incomplete. Raise Max output tokens on ' +
				`the ${limit.label} page under Engines, or choose a model ` +
				'with a larger output limit.',
			usage,
			AnswerEnding.OutputLimit,
		);

		this.name = 'LlmAnswerTruncatedError';
		this.inputTokens = usage.inputTokens;
	}
}

/**
 * What happened to an answer that ended in each of these ways and what to do
 * about it, for the engine named and the vendor's own reason. The output limit
 * is not here: {@link LlmAnswerTruncatedError} words it with its numbers.
 */
const INCOMPLETE_MESSAGES: Readonly<
	Record<
		Exclude<AnswerEnding, 'complete' | 'outputLimit'>,
		(engine: string, reason: string) => string
	>
> = {
	[AnswerEnding.ContextWindow]: (engine) =>
		`${engine} filled the model's context window before it finished, so ` +
		'the answer is incomplete. Use a shorter recording, or choose a ' +
		'model with a larger context window.',
	[AnswerEnding.RequestLimit]: (engine) =>
		`${engine} reached the most it writes in one request, so the answer ` +
		'is incomplete. Use a shorter recording, or choose another model.',
	[AnswerEnding.Refused]: (engine, reason) =>
		`${engine} blocked the request or declined to answer${reason}. ` +
		'Change the prompt, or choose another model.',
	[AnswerEnding.SchemaUnmet]: (engine, reason) =>
		`${engine} could not write its answer in the format it was asked ` +
		`for${reason}. Try again, or choose another model.`,
	[AnswerEnding.Interrupted]: (engine, reason) =>
		`${engine} broke off before the answer was finished${reason}. ` +
		'Try again, or choose another model.',
};

/**
 * Refuses an answer that did not end on its own.
 * @param reading - How the answer ended
 * @param limit - The limit the request carried, and whose it is
 * @throws {LlmIncompleteAnswerError} When the answer is not complete
 */
export function assertAnswerComplete(
	reading: AnswerReading,
	limit: OutputLimit,
): void {
	const { ending, usage } = reading;
	if (ending === AnswerEnding.Complete) {
		return;
	}
	if (ending === AnswerEnding.OutputLimit) {
		throw new LlmAnswerTruncatedError(
			limit,
			usage,
			reading.reasoningTokens,
		);
	}

	const reason = reading.reason ? ` (${reading.reason})` : '';
	throw new LlmIncompleteAnswerError(
		INCOMPLETE_MESSAGES[ending](limit.label, reason),
		usage,
		ending,
	);
}

/**
 * The first choice of an OpenAI Chat Completions response.
 * @param body - Parsed JSON response
 */
function firstOpenAiChoice(body: unknown): Record<string, unknown> | undefined {
	// Array.isArray narrows the element to `any`; pin it back to `unknown`
	// so the record guard below stays type-safe.
	const first: unknown =
		isRecord(body) && Array.isArray(body.choices)
			? body.choices[0]
			: undefined;
	return isRecord(first) ? first : undefined;
}

/**
 * The refusal a message carries in place of an answer. OpenAI sends it with an
 * ordinary `stop`, so the finish reason alone would not show it.
 * @param choice - The first choice of the response
 */
function openAiRefusal(
	choice: Record<string, unknown> | undefined,
): string | undefined {
	const message = choice?.message;
	return isRecord(message) && typeof message.refusal === 'string'
		? message.refusal.trim() || undefined
		: undefined;
}

/**
 * The reasoning tokens an OpenAI-style response breaks out of its completion.
 * @param body - Parsed JSON response
 */
function openAiReasoningTokens(body: unknown): number | undefined {
	const usage = isRecord(body) ? body.usage : undefined;
	const details = isRecord(usage)
		? usage.completion_tokens_details
		: undefined;
	return isRecord(details) ? tokenCount(details.reasoning_tokens) : undefined;
}

/**
 * Reads how an OpenAI Chat Completions answer ended.
 * @param body - Parsed JSON response
 */
export function readOpenAiEnding(body: unknown): AnswerReading {
	const choice = firstOpenAiChoice(body);
	const refusal = openAiRefusal(choice);
	return {
		ending: refusal
			? AnswerEnding.Refused
			: (OPENAI_ENDINGS.get(choice?.finish_reason) ??
				AnswerEnding.Complete),
		reason: refusal ?? textOrUndefined(choice?.finish_reason),
		usage: extractOpenAiUsage(body),
		reasoningTokens: openAiReasoningTokens(body),
	};
}

/**
 * What Anthropic bills for a refusal: nothing when it came before any output,
 * outside the categories billed regardless.
 * @param category - The refusal's category
 * @param usage - The counts the response reported
 */
function billedForRefusal(category: unknown, usage: LlmUsage): LlmUsage {
	return usage.outputTokens === 0 && !ANTHROPIC_BILLED_REFUSALS.has(category)
		? {}
		: usage;
}

/**
 * Reads how an Anthropic Messages answer ended. A refusal is explained by its
 * category, when it names one.
 * @param body - Parsed JSON response
 */
export function readAnthropicEnding(body: unknown): AnswerReading {
	const message = isRecord(body) ? body : {};
	const usage = extractAnthropicUsage(body);
	const stop = message.stop_reason;
	const ending = ANTHROPIC_ENDINGS.get(stop) ?? AnswerEnding.Complete;

	if (ending !== AnswerEnding.Refused) {
		return { ending, reason: textOrUndefined(stop), usage };
	}

	const details = message.stop_details;
	const category = isRecord(details) ? details.category : undefined;

	return {
		ending,
		reason: textOrUndefined(category),
		usage: billedForRefusal(category, usage),
	};
}

/**
 * Reads how a Gemini `generateContent` answer ended. A prompt blocked before
 * anything was generated has no candidate and names its reason elsewhere.
 * Gemini counts its thinking against the output limit, as
 * `thoughtsTokenCount`.
 * @param body - Parsed JSON response
 */
export function readGeminiEnding(body: unknown): AnswerReading {
	const blocked = geminiPromptBlockReason(body);
	return {
		ending: blocked ? AnswerEnding.Refused : geminiEnding(body),
		reason: blocked ?? geminiFinishReason(body),
		usage: extractGeminiUsage(body),
		reasoningTokens: geminiUsage(body).thoughtsTokenCount,
	};
}

/** The value when it is a string, or undefined. */
function textOrUndefined(value: unknown): string | undefined {
	return typeof value === 'string' ? value : undefined;
}

/**
 * Joins the `text` chunks of a content list, leaving out the reasoning and any
 * other chunk that is not part of the answer.
 * @param chunks - The content list of a message
 * @returns The combined text, trimmed
 */
function joinTextChunks(chunks: readonly unknown[]): string {
	return chunks
		.map((chunk) =>
			isRecord(chunk) &&
			chunk.type === 'text' &&
			typeof chunk.text === 'string'
				? chunk.text
				: '',
		)
		.join('')
		.trim();
}

/**
 * Extracts the assistant message text from an OpenAI Chat Completions
 * (`chat/completions`) response. The content is a string, or a list of chunks
 * where the model reasoned before it answered, as Mistral Large 4 always does.
 * @param body - Parsed JSON response
 * @returns The message content, or empty string when absent
 */
export function extractOpenAiText(body: unknown): string {
	const message = firstOpenAiChoice(body)?.message;
	const content: unknown = isRecord(message) ? message.content : undefined;
	if (Array.isArray(content)) {
		return joinTextChunks(content);
	}

	return typeof content === 'string' ? content.trim() : '';
}

/**
 * Extracts the text from an Anthropic Messages response by concatenating
 * the `text` blocks in `content`.
 * @param body - Parsed JSON response
 * @returns The combined text, or empty string when absent
 */
export function extractAnthropicText(body: unknown): string {
	if (!isRecord(body)) {
		return '';
	}
	const content = body.content;
	if (!Array.isArray(content)) {
		return '';
	}
	return joinTextChunks(content);
}

/**
 * Extracts the text from a Gemini `generateContent` response by concatenating
 * the `text` parts of the first candidate.
 * @param body - Parsed JSON response
 * @returns The combined text, or empty string when absent
 */
export function extractGeminiText(body: unknown): string {
	return geminiCandidateText(body).trim();
}

/**
 * Token counts a vendor reported for one completion. Every field is optional:
 * a vendor that reports nothing yields an empty object, which is what tells a
 * caller to fall back to an estimate rather than bill a false zero.
 */
export interface LlmUsage {
	/** Prompt tokens the vendor billed. */
	inputTokens?: number;
	/**
	 * Every token billed at the output rate, reasoning included.
	 *
	 * One total rather than a total and a reasoning breakdown, because the
	 * vendors disagree about which of the two their own reasoning count is:
	 * OpenAI reports it inside `completion_tokens`, Gemini reports it beside
	 * `candidatesTokenCount` and bills their sum. A caller holding both fields
	 * cannot combine them without knowing which vendor it is talking to, and
	 * the extractor that read the response already does. So each extractor
	 * normalises to this one number and nothing downstream adds anything to it.
	 */
	outputTokens?: number;
}

/** Reads a finite non-negative token count, or undefined. */
function tokenCount(value: unknown): number | undefined {
	return typeof value === 'number' && Number.isFinite(value) && value >= 0
		? value
		: undefined;
}

/**
 * Extracts the token counts from an OpenAI Chat Completions response. The
 * body was parsed for the text anyway; nothing extra is requested for this.
 * @param body - Parsed JSON response
 * @returns What the vendor reported, empty when it reported nothing
 */
export function extractOpenAiUsage(body: unknown): LlmUsage {
	if (!isRecord(body) || !isRecord(body.usage)) {
		return {};
	}
	const usage = body.usage;
	// `completion_tokens` is already the whole output charge: OpenAI documents
	// reasoning tokens as billed as output tokens and reports them as a
	// breakdown of that total under `completion_tokens_details`, not beside it.
	// Reading the breakdown out and adding it back would bill a reasoning
	// model's thinking twice, which on those models is most of the charge.
	return dropUndefined({
		inputTokens: tokenCount(usage.prompt_tokens),
		outputTokens: tokenCount(usage.completion_tokens),
	});
}

/**
 * Extracts the token counts from an Anthropic Messages response.
 * @param body - Parsed JSON response
 * @returns What the vendor reported, empty when it reported nothing
 */
export function extractAnthropicUsage(body: unknown): LlmUsage {
	if (!isRecord(body) || !isRecord(body.usage)) {
		return {};
	}
	return dropUndefined({
		inputTokens: tokenCount(body.usage.input_tokens),
		outputTokens: tokenCount(body.usage.output_tokens),
	});
}

/**
 * Drops the fields the vendor did not report, so an absent count stays
 * absent rather than becoming an explicit undefined the pricing would have
 * to tell apart from a real zero.
 * @param counts - Counts read from a response, with the gaps still in them
 * @returns The same counts with the missing ones removed
 */
function dropUndefined(counts: {
	inputTokens: number | undefined;
	outputTokens: number | undefined;
}): LlmUsage {
	return {
		...(counts.inputTokens === undefined
			? {}
			: { inputTokens: counts.inputTokens }),
		...(counts.outputTokens === undefined
			? {}
			: { outputTokens: counts.outputTokens }),
	};
}

/**
 * Maps Gemini's `usageMetadata` onto the billing counts.
 *
 * Gemini bills thinking on top of the candidates rather than inside them, so
 * the two are added here, in the one place that knows it is reading a Gemini
 * response. The same addition on an OpenAI body would charge the reasoning
 * twice, which is why it lives in the extractor and not in the pricing.
 * @param body - Parsed JSON response
 * @returns What the vendor reported, empty when it reported nothing
 */
export function extractGeminiUsage(body: unknown): LlmUsage {
	const counts = geminiUsage(body);
	const output =
		counts.candidatesTokenCount === undefined &&
		counts.thoughtsTokenCount === undefined
			? undefined
			: (counts.candidatesTokenCount ?? 0) +
				(counts.thoughtsTokenCount ?? 0);
	return dropUndefined({
		inputTokens: counts.promptTokenCount,
		outputTokens: output,
	});
}
