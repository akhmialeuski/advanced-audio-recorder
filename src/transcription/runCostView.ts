/**
 * What the transcribe dialog says about money before a run: the estimate of
 * the run as it is set up, and what the session has spent. Data in, sentences
 * out, so the dialog only draws them.
 * @module transcription/runCostView
 */

import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	buildCostEstimate,
	costEstimateNeedsDuration,
	CostEstimateUnpricedReason,
	formatUsd,
	type CostEstimate,
	type CostEstimateLine,
} from './costs';
import type { SessionCostTracker } from './SessionCostTracker';

/** A provider's public pricing page. */
export interface PricingLink {
	readonly providerName: string;
	readonly pricingUrl: string;
}

/** The estimate of a run that could be priced, or explained line by line. */
export interface PricedRunView {
	readonly status: 'priced';
	/** One sentence per billable step. */
	readonly lines: readonly string[];
	/** The run's forecast, null when nothing in it was priced. */
	readonly total: string | null;
	/** Whether LLM steps follow the transcription. */
	readonly hasLlmSteps: boolean;
	/** The pricing page of each provider involved, once each. */
	readonly pricing: readonly PricingLink[];
}

/** What to show for the estimate. */
export type RunCostView =
	/** Cost estimates are off: nothing about money is shown. */
	| { readonly status: 'off' }
	/** The estimate waits for the recording to be measured. */
	| { readonly status: 'measuring' }
	/** An automatic run, which is not held up to be priced. */
	| { readonly status: 'skipped' }
	| PricedRunView;

/** What is known of the recording's length. */
export interface MeasuredLength {
	readonly finished: boolean;
	readonly durationSeconds: number | null;
}

/**
 * What the estimate shows for a run as it is set up now. Asks for the
 * recording to be measured only when a priced line needs its length, so a
 * disabled estimate or a free local run never reads the file, and an
 * automatic run - which reads the file to transcribe at once - never holds
 * two copies of it.
 * @param settings - The run's settings
 * @param length - What is known of the recording's length
 * @param automatic - Whether the run starts by itself
 */
export function runCostView(
	settings: AudioRecorderSettings,
	length: MeasuredLength,
	automatic: boolean,
): RunCostView {
	if (!settings.transcriptionShowCostEstimates) {
		return { status: 'off' };
	}
	if (automatic && !length.finished) {
		return { status: 'skipped' };
	}
	if (!length.finished && costEstimateNeedsDuration(settings)) {
		return { status: 'measuring' };
	}
	return pricedView(buildCostEstimate(settings, length.durationSeconds));
}

/** Words the estimate of a run. */
function pricedView(estimate: CostEstimate): PricedRunView {
	const { totalUsd, lines } = estimate;
	const suffix = estimate.hasUnpriced ? ' (excludes unpriced parts)' : '';

	return {
		status: 'priced',
		lines: lines.map(costLineText),
		// Named as this run's forecast because it sits directly above the
		// session total, which is a different quantity: an unlabelled
		// "estimated total" beside an accumulated one reads as a broken
		// calculation rather than as two answers to two questions.
		total:
			totalUsd === null
				? null
				: `Estimated total for this run: ~${formatUsd(totalUsd)}${suffix}`,
		// Every line past the transcription one is an LLM step.
		hasLlmSteps: lines.length > 1,
		pricing: pricingLinks(lines),
	};
}

/** One line of the estimate: the step, who bills it and its cost. */
function costLineText(line: CostEstimateLine): string {
	const model = line.model ? ` (${line.model})` : '';
	return `${line.label} - ${line.providerName}${model}: ${costText(line)}`;
}

/**
 * The cost of one line: the amount for a priced one, "no API cost" for the
 * free local engine, or a short reason when it could not be priced (unknown
 * model, or the duration could not be read).
 */
function costText(line: CostEstimateLine): string {
	if (line.free) {
		return 'no API cost';
	}
	if (line.usd !== null) {
		return `~${formatUsd(line.usd)}`;
	}
	return line.reason === CostEstimateUnpricedReason.NoDuration
		? 'estimate unavailable (duration unreadable)'
		: 'no built-in rate';
}

/** One link per distinct pricing page, in the order of the lines. */
function pricingLinks(lines: readonly CostEstimateLine[]): PricingLink[] {
	const links = new Map<string, PricingLink>();
	for (const { pricingUrl, providerName } of lines) {
		if (pricingUrl && !links.has(pricingUrl)) {
			links.set(pricingUrl, { providerName, pricingUrl });
		}
	}
	return [...links.values()];
}

/** The counters of the session total the dialog reads. */
export type SessionSpending = Pick<
	SessionCostTracker,
	'hasEntries' | 'unpricedRuns' | 'estimatedRuns' | 'totalUsd'
>;

/**
 * What the session has spent, and how much of that is not a measurement: an
 * estimate presented as one is the thing the counter exists to avoid.
 * @param tracker - The session total
 * @returns The sentence, or null before anything was recorded
 */
export function sessionSpendingText(
	tracker: SessionSpending | undefined,
): string | null {
	if (!tracker?.hasEntries()) {
		return null;
	}
	const notes = [
		countNote(tracker.unpricedRuns(), 'run', 'not priced'),
		countNote(tracker.estimatedRuns(), 'step', 'estimated'),
	].filter((note) => note !== null);
	const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
	return `Spent this session: ~${formatUsd(tracker.totalUsd())}${suffix}`;
}

/** "2 runs not priced", or null for none. */
function countNote(count: number, noun: string, what: string): string | null {
	return count > 0
		? `${String(count)} ${noun}${count > 1 ? 's' : ''} ${what}`
		: null;
}
