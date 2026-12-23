/**
 * Shared transcription error types that the pipeline reacts to by type rather
 * than by matching message text. Kept provider-neutral so both the provider
 * implementations that throw them and the orchestrating service that catches
 * them depend on this module, not on each other.
 * @module transcription/transcriptionErrors
 */

import type { TranscriptionUsage } from './TranscriptTypes';

/**
 * An answer the run cannot use, though the provider may have billed it: cut
 * off, refused, or broken off before it was finished. The {@link usage} it
 * reported rides on the error, so the orchestrator counts the discarded
 * request toward the run's cost.
 */
export class TranscriptIncompleteError extends Error {
	/** Usage the discarded request reported, when any. */
	readonly usage?: TranscriptionUsage | undefined;

	constructor(message: string, usage?: TranscriptionUsage) {
		super(message);
		this.name = 'TranscriptIncompleteError';
		this.usage = usage;
	}
}

/**
 * Thrown when a provider stopped because it hit its output token limit, so the
 * returned transcript is incomplete. The orchestrator treats this as
 * recoverable: transcribing the same audio in smaller pieces keeps each part's
 * output under the cap. The message is provider-supplied and already names the
 * reported token usage, so it can be surfaced unchanged when subdivision is no
 * longer possible.
 */
export class TranscriptTruncatedError extends TranscriptIncompleteError {
	constructor(message: string, usage?: TranscriptionUsage) {
		super(message, usage);
		this.name = 'TranscriptTruncatedError';
	}
}

/**
 * What a failed request was billed for all the same, as a list to add to the
 * run's discarded usage: empty when the error carries none.
 * @param error - What the request failed with
 */
export function billedUsageOf(error: unknown): TranscriptionUsage[] {
	return error instanceof TranscriptIncompleteError && error.usage
		? [error.usage]
		: [];
}
