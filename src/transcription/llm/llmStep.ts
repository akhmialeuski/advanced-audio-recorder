/**
 * One accounted LLM call.
 *
 * Three places drive the LLM - transcript post-processing, the advanced
 * two-pass context agents, and auto chapters - and each used to call
 * `complete()` directly. That left the spend invisible: nothing outside the
 * pre-run estimate knew a call had happened, and the session counter tracked
 * only the transcription engine. The dialog papered over it with a note saying
 * the LLM steps "are not added to the session total".
 *
 * Running every call through here fixes that at the source: the step names
 * itself, the call is priced, and the result is reported to whatever sink the
 * caller wired in.
 *
 * The price comes from what the vendor reported. OpenAI, Anthropic, and
 * Gemini all return token counts in the same body the text is read from, so a
 * completed call is billed at what it actually cost. The estimate
 * ({@link estimateLlmCallCost}, derived from the same step model the pre-run
 * breakdown uses) is the fallback for a vendor that reported nothing and for a
 * model with no built-in rate, and a call priced that way is marked so the
 * session total can say how much of it is estimated. Pricing is per call, so a
 * step that makes several calls (the context agents) charges each call one
 * member's share rather than the whole team's cost.
 *
 * Error handling stays with the caller on purpose - the three steps want
 * different things from a failure (post-processing falls back to the raw
 * transcript, an agent degrades its own stage, chapters report and stop) - so
 * this wrapper reshapes no error and handles one itself: an answer the model
 * could not fit to the schema is asked for once more without it, and both calls
 * are recorded. The one failure it accounts is an incomplete answer the vendor
 * billed.
 * @module transcription/llm/llmStep
 */

import type { AudioRecorderSettings } from '../../settings/settingsSchema';
import {
	estimateLlmCallCost,
	llmCallCostFromUsage,
	type RunCostStepId,
} from '../costs';
import { signalToken } from '../../utils/cancellation';
import {
	type RetryBudget,
	type RetryObserver,
	sendWithRetries,
} from '../retryPolicy';
import { AnswerEnding } from '../answerEnding';
import { LlmIncompleteAnswerError, type LlmUsage } from './llmResponse';
import type { LlmPrompt } from '../llmPostProcess';
import type {
	LlmCompleteOptions,
	LlmCompletion,
	LlmProvider,
} from './LlmProvider';

/**
 * Receives the estimated cost of each LLM call a run makes. Implemented by the
 * session cost tracker; absent when a caller does not account spending.
 */
export interface LlmCostSink {
	/**
	 * Records one completed LLM call.
	 * @param providerId - The vendor billed for it
	 * @param step - Which billable step made the call
	 * @param usd - Cost in USD, or null when it could not be priced
	 * @param estimated - True when the figure came from the step model rather
	 *   than from token counts the vendor reported
	 */
	recordLlmCall(
		providerId: string,
		step: RunCostStepId,
		usd: number | null,
		estimated: boolean,
	): void;
}

/** What every LLM call of a run is wired to, whichever step makes it. */
export interface LlmCallScope {
	/**
	 * Releases the call when the run it belongs to is cancelled.
	 *
	 * Carried on the request rather than inside {@link LlmStepRequest.options}
	 * so a caller cannot forget it: cancellation used to reach the
	 * transcription request alone, and every LLM step - post-processing, the
	 * context agents, chapter generation - ran to its own five-minute timeout
	 * after the user pressed Cancel, and was billed in full.
	 */
	readonly signal?: AbortSignal | undefined;
	/** Where to report the call's estimated cost. */
	readonly costSink?: LlmCostSink | undefined;
	/** Follows the pauses before a refused call is sent again. */
	readonly retryObserver?: RetryObserver | undefined;
}

/** What one accounted LLM call needs. */
export interface LlmStepRequest extends LlmCallScope {
	/** Which billable step this call belongs to. */
	step: RunCostStepId;
	/** The provider to call. */
	llm: LlmProvider;
	/** System + user prompt. */
	prompt: LlmPrompt;
	/** Maximum output tokens. */
	maxTokens: number;
	/** The run's settings, used to price the step. */
	settings: AudioRecorderSettings;
	/**
	 * Extent of the material the step reads, in seconds, which is what the
	 * cost model sizes the call from. Null when it is not known, in which case
	 * the call is recorded as unpriced rather than as free.
	 */
	durationSeconds: number | null;
	/** Optional generation options. */
	options?: LlmCompleteOptions;
	/** The budget a job of several calls shares between them. */
	retryBudget?: RetryBudget | undefined;
}

/**
 * Completes a prompt and accounts the call. A temporary refusal is sent again
 * by the rule audio parts follow, so a passing rate limit does not lose the
 * clean-up of a transcript already paid for. A refused attempt was not billed
 * and is not recorded.
 *
 * An answer the model could not fit to the schema of the request is asked for
 * once more without the schema: the prompt describes the same JSON, and the
 * reader is tolerant. Both calls were billed and both are recorded.
 * @param request - The call and how to account it
 * @returns The assistant's text
 */
export async function runLlmStep(request: LlmStepRequest): Promise<string> {
	try {
		return await accountedCall(request);
	} catch (error) {
		if (
			!(error instanceof LlmIncompleteAnswerError) ||
			error.ending !== AnswerEnding.SchemaUnmet
		) {
			throw error;
		}
		return accountedCall({
			...request,
			options: { ...request.options, answer: undefined },
		});
	}
}

/**
 * Completes a prompt, waiting out temporary refusals, and records its cost.
 * @param request - The call and how to account it
 * @returns The assistant's text
 */
async function accountedCall(request: LlmStepRequest): Promise<string> {
	// A run cancelled between two calls must not pay for the next one, so the
	// spend is refused before it starts rather than aborted mid-flight.
	request.signal?.throwIfAborted();

	let completion: LlmCompletion;
	try {
		completion = await sendWithRetries(() => complete(request), {
			name: `The ${request.llm.label} request`,
			token: signalToken(request.signal),
			observer: request.retryObserver,
			budget: request.retryBudget,
		});
	} catch (error) {
		// An incomplete answer was generated and may have been billed, though
		// the client refuses it, so it is recorded like a finished one.
		// Any other failure was not billed, and is left to the caller.
		if (error instanceof LlmIncompleteAnswerError && error.billed) {
			recordCall(request, error.usage);
		}
		throw error;
	}

	recordCall(request, completion.usage);
	return completion.text;
}

/**
 * Sends a call once.
 * @param request - The call
 */
function complete(request: LlmStepRequest): Promise<LlmCompletion> {
	return request.llm.complete(
		request.prompt,
		request.maxTokens,
		request.signal
			? { ...request.options, signal: request.signal }
			: request.options,
	);
}

/**
 * Reports one billed call to the sink, when something is accounting.
 *
 * Priced per call, not per step: a step that makes several calls (the
 * context agents) must not charge each call the whole team's cost. Priced
 * only when there is a sink, which is what the optional chaining used to do
 * for free by never evaluating the argument.
 * @param request - The call being accounted
 * @param usage - Token counts the vendor reported, if any
 */
function recordCall(
	request: LlmStepRequest,
	usage: LlmUsage | undefined,
): void {
	if (!request.costSink) {
		return;
	}
	const cost = billedCost(request, usage);
	request.costSink.recordLlmCall(
		request.llm.id,
		request.step,
		cost.usd,
		cost.estimated,
	);
}

/**
 * What to record for one completed call: the vendor's own token counts when
 * it reported any the pricing can use, and the step estimate otherwise.
 * @param request - The call being accounted
 * @param usage - Token counts the vendor reported, if any
 * @returns The cost to record and whether it is an estimate
 */
function billedCost(
	request: LlmStepRequest,
	usage: LlmUsage | undefined,
): { usd: number | null; estimated: boolean } {
	if (usage) {
		const reported = llmCallCostFromUsage(
			request.llm.id,
			request.settings,
			usage,
		);
		if (reported !== null) {
			return { usd: reported, estimated: false };
		}
	}
	return {
		usd: estimateLlmCallCost(
			request.step,
			request.settings,
			request.durationSeconds,
		),
		estimated: true,
	};
}
