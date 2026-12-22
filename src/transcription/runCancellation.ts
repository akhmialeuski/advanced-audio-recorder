/**
 * How a transcription run ends when it is cancelled: one error, and the two
 * questions every step of the run asks about it. The service, the part runner
 * and the advanced second pass all read them from here.
 * @module transcription/runCancellation
 */

import type { CancellationToken } from '../utils/cancellation';

/** Raised when a run is cancelled. */
export class TranscriptionCancelledError extends Error {
	constructor() {
		super('Transcription cancelled');
		this.name = 'TranscriptionCancelledError';
	}
}

/**
 * Stops a run between two steps once it was cancelled.
 * @param token - Cancellation for the run
 * @throws TranscriptionCancelledError when the run was cancelled
 */
export function throwIfRunCancelled(token: CancellationToken): void {
	if (token.isCancelled()) {
		throw new TranscriptionCancelledError();
	}
}

/**
 * Re-raises the run's own cancellation when this failure is it.
 *
 * A cancel does not reach a catch in one shape. A step that checked the
 * token between calls throws {@link TranscriptionCancelledError}; a
 * request the abort reached first throws the transport's own failure; a
 * spend refused before it started throws the platform's AbortError. Every
 * step that has to tell a cancel from a genuine failure needs the same
 * two questions asked in the same order, and each of them used to ask
 * them for itself: the one that asked only the first read the user's own
 * Cancel as a broken post-processing pass, told them the pass had failed,
 * and saved the transcript they had just cancelled.
 * @param error - What the step failed with
 * @param token - Cancellation for the run the step belongs to
 * @throws TranscriptionCancelledError when this failure is the cancel
 */
export function rethrowIfRunCancelled(
	error: unknown,
	token: CancellationToken,
): void {
	if (error instanceof TranscriptionCancelledError) {
		throw error;
	}
	throwIfRunCancelled(token);
}
