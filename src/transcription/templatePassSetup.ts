/**
 * What a note template pass needs beyond the transcript, the same for a run
 * that builds the note while transcribing and for Structure transcript, which
 * applies a template later: the post-processing engine it calls, the glossary
 * it keeps the spelling of, and what each tells the user when the template
 * gives it nothing to call with. Both build their pass from here, so a change
 * to which engine a template calls, or how a failed template is reported,
 * reaches both.
 * @module transcription/templatePassSetup
 */

import { vendorMaxTokens } from '../providers/providers';
import { resolveDictionaryTermList } from '../settings/profileResolution';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import type { LlmProviderId } from '../settings/settingsSchema';
import type { TemplateRenderError } from '../templates/TemplateEngine';
import type { LlmProvider } from './llm/LlmProvider';
import type { LlmCostSink } from './llm/llmStep';
import { jobVendorId, LlmJobId } from './llm/vendors';
import type { TemplatePassRequest } from './templatePass';

/** How a pass reaches an LLM: the factory and where spending is counted. */
export interface TemplatePassEngine {
	readonly createLlm: (
		settings: AudioRecorderSettings,
		vendorId: LlmProviderId,
	) => LlmProvider;
	readonly costSink: LlmCostSink | undefined;
}

/**
 * The part of a pass's request that comes from the run's settings: the
 * post-processing engine, its token limit, the cost sink and the glossary.
 * @param settings - The run's settings
 * @param engine - How the pass reaches an LLM
 */
export function templatePassCalls(
	settings: AudioRecorderSettings,
	engine: TemplatePassEngine,
): Pick<TemplatePassRequest, 'glossary' | 'llm' | 'maxTokens' | 'costSink'> {
	const vendorId = jobVendorId(settings, LlmJobId.PostProcess);
	return {
		glossary: resolveDictionaryTermList(settings),
		llm: engine.createLlm(settings, vendorId),
		maxTokens: vendorMaxTokens(settings, vendorId),
		costSink: engine.costSink,
	};
}

/**
 * Whether a template has no text to apply, as its Templater commands may
 * leave it. Applied, it would insert an empty heading and record a template.
 * @param template - The template's text
 */
export function isEmptyTemplate(template: { readonly body: string }): boolean {
	return template.body.trim() === '';
}

/**
 * The sentence for a template that came out empty, before what the caller
 * did instead.
 * @param name - The template's name
 */
export function templateCameOutEmpty(name: string): string {
	return `The note template "${name}" came out empty`;
}

/**
 * The sentence for a template that could not be rendered, before what the
 * caller did instead.
 * @param name - The template's name
 * @param error - Why, with where in the template
 */
export function templateNotRendered(
	name: string,
	error: TemplateRenderError,
): string {
	return `The note template "${name}" could not be rendered (${error.message})`;
}
