/**
 * The passes a transcription run makes over its prepared parts: what each part
 * is sent with, what came back or was lost, and what all of it cost.
 *
 * A recording and a dictation both send their parts through here, and so do
 * the first and second pass of the advanced mode, so labels, salvage of the
 * parts that failed and billing cannot differ between them.
 * @module transcription/runPasses
 */

import type { AudioRecorderSettings } from '../settings/settingsSchema';
import type { CancellationToken } from '../utils/cancellation';
import { runBounded } from '../utils/workerPool';
import type { PreparedPayload } from './audioPrep';
import { selectedEngineModel, sumUsage } from './costs';
import type { PartFailure } from './partFailure';
import { describePart, type PassResult, runPart } from './partRunner';
import { joinSeams } from './partSeams';
import type { BilledRunFeatures } from './providers/engines';
import type {
	TranscribeOptions,
	TranscriptionProvider,
} from './providers/TranscriptionProvider';
import { retryWaitLabel } from './retryPolicy';
import { throwIfRunCancelled } from './runCancellation';
import { transcriptionRunCost } from './runCost';
import { stitchChunks } from './transcriptModel';
import type { Transcript, TranscriptionUsage } from './TranscriptTypes';

/** Reports how far a run is: fraction 0..1 and a short stage label. */
export type RunProgress = (fraction: number, label: string) => void;

/**
 * Cost summary of a (partial or finished) transcription run, computed
 * from what the provider actually reported billing for.
 */
export interface TranscribeRunCost {
	/** Engine that ran. */
	engineId: string;
	/**
	 * Cost in USD, or null when it could not be priced (no built-in rate
	 * for the model, or the provider reported no billable usage).
	 */
	usd: number | null;
	/** Summed usage every completed part reported. */
	usage: TranscriptionUsage;
}

/**
 * What a transcription pass needs that does not change between the two passes
 * of a run: the parts, the engine, the cancellation, and where progress, cost
 * and discarded usage are reported.
 */
interface PassContext {
	readonly payloads: readonly PreparedPayload[];
	/**
	 * Where the recording's last part ends, in seconds, or undefined when the
	 * parts carry no measured end. Taken from the whole plan, because a top-up
	 * sends only some of its parts and the last of those need not end the
	 * recording.
	 */
	readonly recordingEndSeconds: number | undefined;
	readonly partCount: number;
	readonly provider: TranscriptionProvider;
	readonly token: CancellationToken;
	readonly discardedUsage: TranscriptionUsage[];
	readonly onProgress?: RunProgress | undefined;
	readonly onCost?: ((cost: TranscribeRunCost) => void) | undefined;
	readonly runCost: () => TranscribeRunCost;
}

/** One pass over the parts: what it sends and where its outcome goes. */
export interface PassPlan {
	/** Provider options this pass sends. */
	readonly options: TranscribeOptions;
	/** Where this pass's transcribed parts accumulate (mutated). */
	readonly results: PassResult[];
	/** Where this pass's failures accumulate (mutated). */
	readonly failed: PartFailure[];
	/** Progress this pass starts from, as a fraction of the run. */
	readonly progressBase: number;
	/** Progress this pass may consume. */
	readonly progressSpan: number;
	/** How the stage is named while this pass runs. */
	readonly verb: string;
}

/** A pass while it runs. */
interface PassRun extends PassPlan {
	/** The pass's progress so far, as a fraction of the run. */
	readonly progress: () => number;
}

/**
 * Everything a run's passes record against the parts it sends: what each pass
 * transcribed, what it lost, and the context both passes share, whose
 * `runCost` sums every billed request of the run.
 */
export interface RunLedger {
	readonly context: PassContext;
	/** Parts the first pass transcribed, which are the fallback transcript. */
	readonly results: PassResult[];
	/** Parts the first pass could not transcribe. */
	readonly failedParts: PartFailure[];
	/**
	 * Billed results of the advanced second pass. Kept apart from the first
	 * pass's results but summed into the same run cost, since both passes are
	 * real - and on a paid API, billed - requests.
	 */
	readonly secondPassResults: PassResult[];
}

/** The run a ledger is opened for. */
export interface LedgerRun extends Pick<PassContext, 'onProgress' | 'onCost'> {
	/** The run's settings snapshot. */
	readonly settings: AudioRecorderSettings;
	/** The engine every part is sent to. */
	readonly provider: TranscriptionProvider;
	/** Cancellation for the run. */
	readonly token: CancellationToken;
}

/**
 * How much audio a run sends, which is what the engine bills it for.
 *
 * Measured from the parts themselves rather than from the stretches a
 * restricted run asked for, because the two are not the same thing: a part is
 * sent whole, so a plan that has since grown coarser - a larger chunk size, an
 * engine that takes the recording in one request - sends more than was asked
 * for and is charged for all of it. Sizing the estimate by the request instead
 * quoted a top-up at the minutes it wanted rather than the minutes it sent.
 *
 * Null as soon as one part carries no measured end, which is the whole-file
 * path: its duration is never measured, so the honest answer is that this run
 * does not know how much it sent, and the estimate that depends on it says it
 * could not be priced rather than naming a figure that is short.
 * @param payloads - The parts the run will send, after any restriction
 * @returns Their total length in seconds, or null when a part has no bounds
 */
export function sentSeconds(
	payloads: readonly PreparedPayload[],
): number | null {
	let total = 0;
	for (const payload of payloads) {
		if (payload.endSeconds === undefined) {
			return null;
		}
		total += Math.max(0, payload.endSeconds - payload.offsetSeconds);
	}
	return total;
}

/**
 * Opens the ledger a run's passes record into, priced by one rule so every
 * per-part update and the final result use the same rate for the same
 * engine and model.
 * @param run - The run the ledger is kept for
 * @param plan - Every part the recording prepared to
 * @param payloads - The parts of the plan the run sends
 * @param billed - What the run asks of the engine that its price depends on
 * @returns An empty ledger over those parts
 */
export function openLedger(
	run: LedgerRun,
	plan: readonly PreparedPayload[],
	payloads: readonly PreparedPayload[],
	billed: BilledRunFeatures,
): RunLedger {
	const { settings, provider, token, onProgress, onCost } = run;
	const results: PassResult[] = [];
	const secondPassResults: PassResult[] = [];

	// Usage from requests that were billed but whose transcript was
	// discarded (a truncated Gemini part that gets subdivided and
	// retried): kept apart from `results` so it counts toward the cost
	// without being mistaken for a successful part in the failure check.
	const discardedUsage: TranscriptionUsage[] = [];

	const engineId = settings.transcriptionProvider;
	const asked = {
		engineId,
		model: selectedEngineModel(settings, engineId),
		features: billed,
	};

	const runCost = (): TranscribeRunCost => {
		const usages = [
			...results.map((entry) => entry.usage),
			...secondPassResults.map((entry) => entry.usage),
			...discardedUsage,
		];
		return {
			engineId,
			usd: transcriptionRunCost(asked, usages),
			usage: sumUsage(usages),
		};
	};

	return {
		context: {
			payloads,
			recordingEndSeconds: plan.at(-1)?.endSeconds,
			partCount: payloads.length,
			provider,
			token,
			discardedUsage,
			onProgress,
			onCost,
			runCost,
		},
		results,
		failedParts: [],
		secondPassResults,
	};
}

/**
 * Transcribes every prepared part once with the given options, reporting
 * progress inside [progressBase, progressBase + span).
 *
 * Both passes go through here, so their labels, their per-part salvage and
 * their billing cannot diverge - which matters because the second pass is
 * only ever adopted when it succeeded on every part.
 * @param context - What does not change between the two passes
 * @param plan - What this pass sends and where its outcome goes
 */
export async function transcribePass(
	context: PassContext,
	plan: PassPlan,
): Promise<void> {
	const { partCount, provider } = context;
	const { results, failed, progressBase, progressSpan } = plan;

	// Progress counts the parts that are done, since with several in
	// flight the one that started last says nothing about how far the
	// pass has got.
	let done = 0;
	const pass: PassRun = {
		...plan,
		progress: () => progressBase + (done / partCount) * progressSpan,
	};

	// A part that failed unbilled is recorded and ends no run, so a part
	// having ended does not mean that anything was charged. A cost without
	// usage is estimated over all the audio, so none is reported before
	// something was answered or billed.
	const reportCost = (): void => {
		if (results.length > 0 || context.discardedUsage.length > 0) {
			context.onCost?.(context.runCost());
		}
	};

	await runBounded(
		partCount,
		provider.capabilities.maxParallelRequests,
		async (index) => {
			try {
				await sendPart(context, pass, index);
				done++;
			} finally {
				// Also when the run ends here: a failed run has no result to
				// carry what its answers were billed for.
				reportCost();
			}
		},
	);

	// Parts answered out of order go back in timeline order, and parts
	// sent with the end of the one before them are joined on it: their
	// speakers renamed to match and the shared stretch kept once.
	results.splice(0, results.length, ...joinSeams(results));

	// Failures arrive in the order their requests ended too, and the
	// warning names the parts and quotes the first of them.
	failed.sort((a, b) => a.startSeconds - b.startSeconds);
}

/**
 * Transcribes the part at one position of a pass.
 * @param context - What does not change between the two passes
 * @param pass - The pass the part belongs to
 * @param index - Zero-based position of the part
 */
async function sendPart(
	context: PassContext,
	pass: PassRun,
	index: number,
): Promise<void> {
	const { partCount, token } = context;
	throwIfRunCancelled(token);
	const payload = context.payloads[index];
	if (!payload) {
		return;
	}

	const partLabel =
		partCount > 1 ? describePart(payload, index, partCount) : '';
	context.onProgress?.(
		pass.progress(),
		partLabel ? `${pass.verb} ${partLabel}...` : `${pass.verb}...`,
	);

	await runPart({
		provider: context.provider,
		prepared: payload,
		providerOptions: pass.options,
		token,
		label: partLabel,
		recordingEndSeconds: context.recordingEndSeconds,
		results: pass.results,
		failedParts: pass.failed,
		discardedUsage: context.discardedUsage,
		onRetryWait: (waitMs, label) => {
			// A pause is the run still working, and a progress line
			// that stopped moving reads as a hang.
			context.onProgress?.(
				pass.progress(),
				retryWaitLabel(label || 'the audio', waitMs),
			);
		},
	});
}

/**
 * Stitches the first pass back onto the recording's timeline, or refuses
 * when there is nothing honest to return.
 * @param ledger - What the first pass recorded
 * @param token - Cancellation for the run
 * @param sourcePath - What the transcript says it was made from
 * @returns The stitched transcript
 * @throws When every part failed, or when the run was cancelled
 */
export function stitchFirstPass(
	ledger: RunLedger,
	token: CancellationToken,
	sourcePath: string,
): Transcript {
	// Every part failed: there is no transcript to keep, so surface the
	// first failure (named like the per-part error) rather than writing
	// nothing and reporting a hollow success.
	if (ledger.results.length === 0) {
		const first = ledger.failedParts[0];
		throw new Error(
			first
				? `${first.message} (while transcribing ${first.label})`
				: 'Transcription produced no output.',
		);
	}

	// Honor a cancel pressed during the final (or only) request: requestUrl
	// cannot abort it, but a cancelled run must not silently write output.
	// Without this, single-request jobs (whole-file Deepgram, a sub-limit
	// Whisper upload, local whisper.cpp) would ignore Cancel and report
	// success, since the per-chunk check only fires before the next chunk.
	throwIfRunCancelled(token);

	return stitchChunks(ledger.results, {
		model: ledger.context.provider.id,
		createdAt: new Date().toISOString(),
		sourcePath,
	});
}
