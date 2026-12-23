/**
 * Public API of the transcription domain for the UI layer. Modals and other
 * presentation code import from here instead of reaching into individual
 * transcription modules, so the domain's internal layout can change without
 * touching the UI.
 * @module transcription/api
 */

export {
	endedByUnload,
	RecordingTranscriber,
	runOutcomeNotice,
} from './RecordingTranscriber';
export type {
	RecordingTranscriptionRequest,
	TranscriptionRunOutcome,
} from './RecordingTranscriber';
export {
	AUTO_LANGUAGE,
	effectiveDiarize,
	effectiveWordTimestamps,
	isProviderAvailableOnPlatform,
	languageNote,
	providerSupportsDictionary,
} from './providers/capabilities';
export { labelsSpeakers, optionHelp, optionUnsettable } from './runOptionHelp';
export { estimateStepCost, formatUsd, selectedEngineModel } from './costs';
export { RecordingProbe } from './RecordingProbe';
export { runCostView, sessionSpendingText } from './runCostView';
export type { PricedRunView, PricingLink } from './runCostView';
export { RunDraft } from './RunDraft';
export { TranscriptionJob } from './TranscriptionJob';
export { SessionCostTracker } from './SessionCostTracker';
export { TranscriptDestination } from './TranscriptTypes';
export type { Transcript, TranscriptFileFormat } from './TranscriptTypes';
export type { LlmTask } from './llmPostProcess';
export { routedNoteOf } from './runFacts';
/**
 * The LLM vendor registry, re-exported for the dialogs that let the user pick
 * the provider and model for one run. They read the descriptor rather than
 * addressing settings fields directly, which is what keeps their pickers in
 * step with the settings tab.
 */
export { LLM_JOBS, LlmJobId, jobLlmVendor, jobVendorId } from './llm/vendors';
export type { LlmVendorDescriptor } from './llm/vendors';
