/**
 * What the transcription requests of a run cost together.
 * @module transcription/runCost
 */

import type { TranscriptionProviderId } from '../settings/settingsSchema';
import { costFromUsage, resolveEnginePricing, sumUsage } from './costs';
import type { BilledRunFeatures } from './providers/engines';
import type { TranscriptionUsage } from './TranscriptTypes';

/** The model a run asked an engine for, and what else its price depends on. */
export interface BilledRequest {
	readonly engineId: TranscriptionProviderId;
	readonly model: string;
	readonly features: BilledRunFeatures;
}

/**
 * The cost of a run's requests, each at the rate of the model that served it.
 *
 * A service may hand a request to another model than the one asked for (see
 * {@link TranscriptionUsage.model}). One it names that has no rate here is
 * billed as the model asked for, which is the closest figure there is.
 * @param request - What the run asked for
 * @param usages - What each request reported, undefined where it did not
 * @returns The cost, or null when a rate is missing or nothing was reported
 */
export function transcriptionRunCost(
	{ engineId, model, features }: BilledRequest,
	usages: readonly (TranscriptionUsage | undefined)[],
): number | null {
	const pricingOf = (
		served: string,
	): ReturnType<typeof resolveEnginePricing> =>
		resolveEnginePricing(engineId, served, features);

	const reported = usages.filter((usage) => usage !== undefined);
	const servedBy = new Set(reported.map((usage) => usage.model ?? model));
	// A run that reported nothing still has the price of an engine that is free.
	const models = servedBy.size > 0 ? [...servedBy] : [model];

	let total: number | null = null;
	for (const served of models) {
		const pricing = pricingOf(served) ?? pricingOf(model);
		if (pricing === null) {
			return null;
		}
		const cost = costFromUsage(
			pricing,
			sumUsage(
				reported.filter((usage) => (usage.model ?? model) === served),
			),
		);
		total = cost === null ? total : (total ?? 0) + cost;
	}

	return total;
}
