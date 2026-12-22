/**
 * Transcribes one part of a run, whatever it takes: waits out a temporary
 * refusal, asks again for an answer whose timecodes leave the part, splits a
 * part whose answer overran the output limit, and records what could not be
 * recovered beside the parts that could.
 *
 * Every request here may be billed, so each outcome is accounted in one of
 * three places: the part's result, the discarded usage, or a failure.
 * @module transcription/partRunner
 */

import {
	MS_PER_SECOND,
	PLUGIN_LOG_PREFIX,
	TRANSCRIBE_RETRY_BASE_DELAY_MS,
	TRANSCRIBE_RETRY_MAX_ATTEMPTS,
	TRANSCRIBE_RETRY_MAX_DELAY_MS,
} from '../constants';
import { errorMessage } from '../errors';
import type { CancellationToken } from '../utils/cancellation';
import { delay, formatTimecode } from '../utils/TimeUtils';
import type { PassResult } from './advanced/AdvancedTwoPassRunner';
import { ownStartSeconds, type PreparedPayload } from './audioPrep';
import { HttpError } from './httpClient';
import type { PartFailure } from './partFailure';
import {
	judgePartTimeline,
	timelineFaultMessage,
	trimToPart,
	type PartSpan,
	type SecondAttempt,
	type TimelineFault,
} from './partTimeline';
import type {
	AudioPayload,
	TranscribeOptions,
	TranscriptionProvider,
} from './providers/TranscriptionProvider';
import type { WhisperResult } from './providers/whisperResponse';
import {
	rethrowIfRunCancelled,
	throwIfRunCancelled,
	TranscriptionCancelledError,
} from './runCancellation';
import { TranscriptTruncatedError } from './transcriptionErrors';
import { buildTranscript } from './transcriptModel';
import type { TranscriptSegment, TranscriptionUsage } from './TranscriptTypes';

/** One part of a run, and everywhere its outcome is recorded. */
export interface PartRun {
	/** The active transcription provider. */
	readonly provider: TranscriptionProvider;
	/** The prepared part to transcribe. */
	readonly prepared: PreparedPayload;
	/** Per-request provider options (language, diarize, bias). */
	readonly providerOptions: TranscribeOptions;
	/** Cancellation for the run this part belongs to. */
	readonly token: CancellationToken;
	/** Human label for the part ('' for a single indivisible job). */
	readonly label: string;
	/**
	 * Where the recording's last part ends, in seconds, or undefined when the
	 * parts carry no measured end. Tells a part that ends the recording from
	 * one that ends mid-conversation.
	 */
	readonly recordingEndSeconds: number | undefined;
	/** Accumulates successful per-part transcripts (mutated). */
	readonly results: PassResult[];
	/** Accumulates recoverable per-part failures (mutated). */
	readonly failedParts: PartFailure[];
	/**
	 * Accumulates usage from billed-but-discarded truncated attempts, so their
	 * cost is counted even though their transcript is thrown away and retried
	 * (mutated).
	 */
	readonly discardedUsage: TranscriptionUsage[];
	/**
	 * Reports that the part is waiting before being sent again, so the dialog
	 * says the run is still working rather than sitting on a frozen line.
	 * @param waitMs - How long the run is about to wait
	 * @param label - The part that is waiting. Passed rather than captured,
	 *   because a subdivided piece carries its parent's callback and does not
	 *   share its label
	 */
	onRetryWait(waitMs: number, label: string): void;
}

/**
 * How long to wait before sending a part again, or null when it should not be
 * sent again at all.
 *
 * Retrying was designed around one situation - a model that truncated its own
 * answer, where the point is to send smaller input - and the far more common
 * class of failure had no place in it: the temporary refusals that come with
 * every paid endpoint. A rate limit is temporary by definition and clears in
 * seconds, and the plugin already told the user so while doing nothing about it
 * itself.
 *
 * What the provider asks for beats any guess, so `Retry-After` wins when it
 * arrives. A provider asking for longer than the run is willing to sit out is
 * telling the user to come back later rather than to wait, so the part is
 * reported missing instead of freezing the run on a dialog that says nothing is
 * happening.
 * @param error - What the attempt failed with
 * @param attempt - Which attempt just failed, counting from one
 * @returns The pause in milliseconds, or null to stop trying
 */
function retryWaitMs(error: unknown, attempt: number): number | null {
	if (attempt >= TRANSCRIBE_RETRY_MAX_ATTEMPTS) {
		return null;
	}
	if (!(error instanceof HttpError) || !error.retryable) {
		return null;
	}
	const advised = error.retryAfterMs;
	if (advised !== undefined) {
		return advised <= TRANSCRIBE_RETRY_MAX_DELAY_MS ? advised : null;
	}
	return Math.min(
		TRANSCRIBE_RETRY_BASE_DELAY_MS * 2 ** (attempt - 1),
		TRANSCRIBE_RETRY_MAX_DELAY_MS,
	);
}

/**
 * Whether a buffer was transferred away, which leaves it empty for good.
 *
 * Read through the ES2024 `detached` property, typed here because the plugin
 * compiles against ES2022. A runtime without the property answers false, which
 * leaves the send to go ahead exactly as it did before the check existed.
 * @param buffer - The bytes about to be sent
 * @returns True when the buffer was detached
 */
function isDetached(buffer: ArrayBuffer): boolean {
	return (
		(buffer as ArrayBuffer & { readonly detached?: boolean }).detached ===
		true
	);
}

/**
 * Refuses to send audio that something has already used up.
 *
 * A part is sent more than once - again after a refusal the run waits out, and
 * again for the advanced second pass - and the browser's decoder empties any
 * buffer it is handed. Audio decoded inside a provider was exactly that: the
 * retry after a 503 found the bytes gone, and the run reported a decode
 * failure instead of the refusal it had been waiting out (issue #136).
 * Preparation now does every decode once, from bytes nothing reads again, so
 * this cannot happen on the shipping path; asked anyway because the failure
 * it stands guard over is a paid upload of nothing, or an error naming the
 * wrong cause, and both are far easier to fix when they say what they are.
 * @param payload - The part about to be sent
 * @param label - The part, as the run names it ('' for a single-part run)
 * @throws When the part's bytes were detached before the send
 */
function assertUnconsumed(payload: AudioPayload, label: string): void {
	if (isDetached(payload.data)) {
		throw new Error(
			`The audio for ${label || 'the recording'} was used up before it ` +
				'could be sent. This is a defect in the plugin; please report it.',
		);
	}
}

/**
 * The part as its answer is judged, or null when the answer is taken as it
 * is: the engine measures its timecodes on the audio, or the part's end was
 * never measured, as on the whole-file path.
 * @param part - The part being transcribed
 * @returns Its length and whether it ends the recording
 */
function estimatedSpan(part: PartRun): PartSpan | null {
	const { prepared, recordingEndSeconds } = part;
	if (
		!part.provider.capabilities.estimatesTimecodes ||
		prepared.endSeconds === undefined
	) {
		return null;
	}
	return {
		durationSeconds: prepared.endSeconds - prepared.offsetSeconds,
		isLast:
			recordingEndSeconds === undefined ||
			prepared.endSeconds >= recordingEndSeconds,
	};
}

/**
 * An answer with every line ending inside the part it was sent for. The line
 * the part's end cut off is kept, ending where the part ends.
 * @param result - The answer kept for the part
 * @param span - The part, when its timecodes are the model's estimate
 * @returns The answer, trimmed to the part when there is a span to trim to
 */
function fittedToPart<T extends { segments: TranscriptSegment[] }>(
	result: T,
	span: PartSpan | null,
): T {
	return span
		? {
				...result,
				segments: trimToPart(result.segments, span.durationSeconds),
			}
		: result;
}

/**
 * The payload a provider is lent for a part: its bytes, and what the plan
 * knows about the stretch they cover.
 * @param prepared - The planned part
 * @param data - Its bytes, materialized
 * @returns The payload
 */
function payloadOf(prepared: PreparedPayload, data: ArrayBuffer): AudioPayload {
	const { contentType, filename, offsetSeconds, endSeconds, clip } = prepared;
	return {
		data,
		contentType,
		filename,
		offsetSeconds,
		...(endSeconds === undefined
			? {}
			: { durationSeconds: endSeconds - offsetSeconds }),
		...(clip ? { clip } : {}),
	};
}

/**
 * Where a transcribed part sits among its neighbours: what the pass needs to
 * join it to the part before it.
 * @param prepared - The planned part
 * @returns Its lead-in and its end, each when the plan has one
 */
function placeOf(
	prepared: PreparedPayload,
): Pick<PassResult, 'leadInSeconds' | 'endSeconds'> {
	const { leadInSeconds, endSeconds } = prepared;
	return {
		...(leadInSeconds === undefined ? {} : { leadInSeconds }),
		...(endSeconds === undefined ? {} : { endSeconds }),
	};
}

/**
 * Transcribes one prepared part, pushing its stitched result or, on failure,
 * recording the failure so the surrounding parts are still kept. When a
 * provider truncates the part because its output token budget was exhausted
 * ({@link TranscriptTruncatedError}), the part is split into smaller pieces
 * and each is transcribed in turn, recovering a dense stretch that overran
 * the cap instead of losing it; only when the part is already at the minimum
 * length (subdivision yields nothing) does it count as a failure. A part with
 * an empty label is a single indivisible job and fails the whole run.
 * @param part - The part to transcribe and everything it reports into
 */
export async function runPart(part: PartRun): Promise<void> {
	const { prepared, token } = part;
	throwIfRunCancelled(token);
	// Materialize this payload's bytes only now, so a multi-chunk job never
	// holds more than one chunk's WAV in memory at a time.
	const payload = payloadOf(prepared, await prepared.createData());
	try {
		const answer = await answerWithinPart(part, payload);
		part.results.push(passResult(prepared, answer));
	} catch (error) {
		// A cancel aborts the whole run; never salvage past it. An abort
		// of the in-flight request surfaces as a transport error, so map
		// it back to the cancellation the user asked for.
		rethrowIfRunCancelled(error, token);
		if (
			error instanceof TranscriptTruncatedError &&
			(await runInPieces(part, error))
		) {
			return;
		}
		recordFailure(part, error);
	}
}

/**
 * The answer of one part, with its timecodes held to the part.
 *
 * An estimating model's timecodes drift from one request to the next, so the
 * same part sent once more usually comes back inside it. The rejected answer
 * was billed all the same, so its usage stays in the run's total.
 * @param part - The part being transcribed
 * @param payload - Its materialized bytes
 * @returns The answer kept for the part
 */
async function answerWithinPart(
	part: PartRun,
	payload: AudioPayload,
): Promise<WhisperResult> {
	const first = await sendWithRetries(part, payload);
	const span = estimatedSpan(part);
	const firstFault = span && judgePartTimeline(first.segments, span);
	if (!span || !firstFault) {
		return fittedToPart(first, span);
	}
	console.warn(
		`${PLUGIN_LOG_PREFIX} ${part.label || 'The audio'} came back ` +
			'with timecodes that do not fit the part; sending it again.',
	);
	if (first.usage) {
		part.discardedUsage.push(first.usage);
	}
	const { answer, retryFailure } = await askAgain(part, payload, first);
	const fault = judgePartTimeline(answer.segments, span);
	if (fault) {
		const attempt: SecondAttempt =
			retryFailure === undefined ? { firstFault } : { retryFailure };
		part.failedParts.push(timelineFailure(part, span, fault, attempt));
	}
	return fittedToPart(answer, span);
}

/**
 * The record of a part whose kept answer does not fit it. What fits is kept,
 * and the part is recorded as incomplete so the note says so and a top-up can
 * ask for it again.
 * @param part - The part
 * @param span - Its length and place in the recording
 * @param fault - What is wrong with the kept answer
 * @param attempt - How the two requests ended
 */
function timelineFailure(
	part: PartRun,
	span: PartSpan,
	fault: TimelineFault,
	attempt: SecondAttempt,
): PartFailure {
	const { label, prepared, provider } = part;
	return {
		label: label || partTimeLabel(prepared),
		message: timelineFaultMessage(fault, span, provider.label, attempt),
		startSeconds: ownStartSeconds(prepared),
		endSeconds: prepared.offsetSeconds + span.durationSeconds,
	};
}

/**
 * Sends a part once more after its first answer left its bounds.
 *
 * A cancel ends the run. Any other failure leaves the first answer, whose
 * lines inside the part were billed and are kept rather than lost with the
 * part. That includes an answer cut off at the output limit: splitting the
 * part would send it twice more for an answer already in hand, so only the
 * cut-off request's usage is counted. The first answer's usage is already
 * counted with the discarded requests, so it is not carried again.
 * @param part - The part being transcribed
 * @param payload - Its materialized bytes
 * @param rejected - The first answer
 * @returns The answer to keep, and why sending again failed when it did
 */
async function askAgain(
	part: PartRun,
	payload: AudioPayload,
	rejected: WhisperResult,
): Promise<{ answer: WhisperResult; retryFailure?: string }> {
	try {
		return { answer: await sendWithRetries(part, payload) };
	} catch (error) {
		rethrowIfRunCancelled(error, part.token);
		if (error instanceof TranscriptTruncatedError && error.usage) {
			part.discardedUsage.push(error.usage);
		}
		return {
			answer: {
				segments: rejected.segments,
				language: rejected.language,
			},
			retryFailure: errorMessage(error),
		};
	}
}

/**
 * What a transcribed part leaves in the pass.
 * @param prepared - The planned part
 * @param answer - The answer kept for it
 */
function passResult(
	prepared: PreparedPayload,
	answer: WhisperResult,
): PassResult {
	return {
		offsetSeconds: prepared.offsetSeconds,
		...placeOf(prepared),
		transcript: buildTranscript(answer.segments, {
			language: answer.language,
		}),
		// Carried per part so the run's cost sums what the provider
		// actually reported billing for, across chunks and retries.
		...(answer.usage ? { usage: answer.usage } : {}),
		...(answer.rewritten === undefined
			? {}
			: { rewritten: answer.rewritten }),
	};
}

/**
 * Retries a part that overran the provider's output token budget as smaller
 * pieces, which keeps each piece's output under the cap, so a dense stretch
 * is recovered rather than discarded. Each retry is a real (and, on a paid
 * API, billed) request, so the subdivision is logged: the recursion is bounded
 * only by the MIN_SUBDIVIDE_SECONDS floor, so a consistently dense part can
 * fan out into several extra requests.
 * @param part - The part whose answer was cut
 * @param error - The cut answer
 * @returns False when the part is too short to split
 */
async function runInPieces(
	part: PartRun,
	error: TranscriptTruncatedError,
): Promise<boolean> {
	// The truncated request was already billed, so account its reported usage
	// before discarding the transcript and retrying; otherwise the run total
	// omits every truncated ancestor.
	if (error.usage) {
		part.discardedUsage.push(error.usage);
	}
	const name = part.label || 'The audio';
	const pieces = part.prepared.subdivide?.() ?? [];
	if (pieces.length === 0) {
		// At the minimum subdividable length a further split would cost
		// more requests than it saves, so stop here and let the part be
		// reported (or fail the run, for a single indivisible job).
		console.debug(
			`${PLUGIN_LOG_PREFIX} ${name} still ` +
				'overran the output token limit at the minimum segment ' +
				'length; reporting it without subdividing further.',
		);
		return false;
	}
	console.debug(
		`${PLUGIN_LOG_PREFIX} ${name} overran ` +
			'the output token limit; retrying as ' +
			`${String(pieces.length)} smaller pieces.`,
	);
	for (const piece of pieces) {
		await runPart({
			...part,
			prepared: piece,
			label: partTimeLabel(piece),
		});
	}
	return true;
}

/**
 * Records a part that could not be transcribed, or fails the run with it.
 *
 * A single indivisible job has nothing to keep, so it fails the run. A
 * labelled part (one of several, or a subdivision) records the failure and
 * carries on: discarding a completed - and, on a paid API, already billed -
 * part because another part hit a provider limit would throw away good work.
 * @param part - The part that failed
 * @param error - What it failed with
 */
function recordFailure(part: PartRun, error: unknown): void {
	const { label, prepared } = part;
	const message = errorMessage(error);
	if (!label) {
		throw error;
	}
	// The bounds come from the payload rather than the label: a
	// label is prose for the user, and asking for exactly this part
	// again needs the numbers the plan produced.
	part.failedParts.push({
		label,
		message,
		startSeconds: ownStartSeconds(prepared),
		...(prepared.endSeconds === undefined
			? {}
			: { endSeconds: prepared.endSeconds }),
	});
}

/**
 * Sends one part, trying again while the refusal is a temporary one.
 *
 * The pause is interruptible, because a Cancel pressed while the run is
 * waiting must end it there rather than after the wait it was already
 * regretting.
 * @param part - The part being transcribed
 * @param payload - Its materialized bytes
 * @returns What the provider answered
 */
async function sendWithRetries(
	part: PartRun,
	payload: AudioPayload,
): Promise<WhisperResult> {
	for (let attempt = 1; ; attempt++) {
		assertUnconsumed(payload, part.label);
		try {
			return await part.provider.transcribe(
				payload,
				part.providerOptions,
			);
		} catch (error) {
			const waitMs = retryWaitMs(error, attempt);
			if (waitMs === null) {
				throw error;
			}
			// The refusal is only ever shown as a passing progress line,
			// and the error a run ends with is the last attempt's. Written
			// here so the cause that started the retries is on record even
			// when a later attempt fails differently - which is how a 503
			// once hid behind an unrelated decode error.
			console.warn(
				`${PLUGIN_LOG_PREFIX} ${part.label || 'The audio'} was ` +
					`refused on attempt ${String(attempt)}; sending it ` +
					`again in ${String(Math.ceil(waitMs / MS_PER_SECOND))}s.`,
				error,
			);
			part.onRetryWait(waitMs, part.label);
			try {
				await delay(waitMs, part.token.signal);
			} catch {
				// The only thing that ends the pause early is the cancel.
				throw new TranscriptionCancelledError();
			}
			throwIfRunCancelled(part.token);
		}
	}
}

/**
 * Labels a part by its span on the timeline, e.g. "the 7:30-15:00 segment", so
 * a salvage warning names which stretch is missing rather than an opaque part
 * number that no longer maps to the split.
 * @param part - The prepared part
 * @returns A human label for the part's time range
 */
function partTimeLabel(part: PreparedPayload): string {
	const ownStart = ownStartSeconds(part);
	const reference = part.endSeconds ?? ownStart;
	const start = formatTimecode(ownStart, reference);
	if (part.endSeconds === undefined) {
		return `the segment at ${start}`;
	}
	return `the ${start}-${formatTimecode(part.endSeconds, reference)} segment`;
}

/**
 * Labels a top-level part for progress and salvage messages. A part whose
 * span is known (the decode path stamps {@link PreparedPayload.endSeconds})
 * is named by its timeline range, matching how a subdivided part is named so
 * the incomplete-transcription warning never mixes a "part N of M" label with
 * a timecode span. Only when the span was never measured (no endSeconds) does
 * it fall back to the ordinal position.
 * @param part - The prepared top-level part
 * @param index - Zero-based position of the part
 * @param count - Total number of top-level parts
 * @returns A human label for the part
 */
export function describePart(
	part: PreparedPayload,
	index: number,
	count: number,
): string {
	return part.endSeconds === undefined
		? `part ${String(index + 1)} of ${String(count)}`
		: partTimeLabel(part);
}
