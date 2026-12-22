/**
 * The LLM vendor registry: the one place that knows everything vendor-specific
 * about transcript post-processing, chapter generation, and the advanced
 * context agents.
 *
 * The layers are deliberate. {@link LlmProvider} is the bottom: a single
 * `complete(prompt, maxTokens, options)` call whose implementations differ only
 * in wire format. This module is the top: for each vendor it names the label,
 * the shipped base URL, the pricing page, the model catalog link, the rate
 * table, which settings fields hold that vendor's key and model, and how to
 * construct its provider. Everything above (settings UI, cost model, factory,
 * migrations) reads a descriptor instead of branching on the provider id, so
 * adding a vendor is one entry here rather than an edit in nine files.
 *
 * The registry is typed as `Record<LlmProviderId, LlmVendorDescriptor>`, which
 * makes a missing vendor a compile error instead of a silent fall-through to
 * OpenAI - the behaviour every hand-written `else` branch used to have.
 * @module transcription/llm/vendors
 */

import {
	LLM_PROVIDER_IDS,
	MISTRAL_LOW_REASONING_EFFORT,
} from '../../constants';
import {
	ENGINE_IDS,
	EngineLabel,
	engineAccess,
	missingModelMessage,
	type EngineId,
} from '../../providers/providers';
import type {
	AudioRecorderSettings,
	LlmProviderId,
	PrimitiveSettingKey,
} from '../../settings/settingsSchema';
import {
	AnthropicLlmProvider,
	GeminiLlmProvider,
	OpenAiCompatibleLlmProvider,
	type LlmConfig,
	type LlmProvider,
	type LlmVendorIdentity,
} from './LlmProvider';
import { GEMINI_TEXT_TOKEN_RATES } from '../providers/geminiRates';

/**
 * A text-billed LLM rate: USD per million input and output tokens. Lives here
 * rather than in the cost model so a vendor's rates sit next to the vendor.
 */
export interface LlmRate {
	input: number;
	output: number;
}

/**
 * How a vendor's key and model are stored in settings. Which field holds them
 * is a vendor fact (OpenAI and Gemini reuse their transcription keys so a
 * vendor token is entered once; Anthropic has no transcription counterpart and
 * keeps its own), so it belongs to the descriptor rather than to each consumer.
 */
export interface LlmVendorSettingsAccess {
	/** Reads the vendor's API key. */
	apiKey(settings: AudioRecorderSettings): string;
	/** Writes the vendor's API key. */
	setApiKey(settings: AudioRecorderSettings, key: string): void;
	/** Reads the selected model id. */
	model(settings: AudioRecorderSettings): string;
	/** Writes the selected model id. */
	setModel(settings: AudioRecorderSettings, id: string): void;
	/** Reads the saved, user-editable model list. */
	models(settings: AudioRecorderSettings): string[];
	/** Writes the saved model list. */
	setModels(settings: AudioRecorderSettings, ids: string[]): void;
}

/**
 * What post-processing knows about one LLM vendor beyond the provider registry.
 *
 * Everything about the service itself - its endpoint, its key, the catalogue it
 * serves, and the copy of the rows that configure it - belongs to
 * {@link module:providers/providers} and is read from there. What is left here
 * is what only this job knows: what a chat model costs, and which client speaks
 * the vendor's wire format.
 */
export interface LlmVendorDescriptor {
	readonly id: LlmProviderId;
	/** Display label, used in dropdowns and cost-estimate lines. */
	readonly label: EngineLabel;
	/** Public pricing page, linked from the cost estimate. */
	readonly pricingUrl: string;
	/** Error shown when a run is attempted with no key configured. */
	readonly missingKeyMessage: string;
	/** Error shown when a run is attempted with no model picked. */
	readonly missingModelMessage: string;
	/**
	 * Approximate rates by model-id fragment, USD per million tokens. Matched
	 * longest-fragment-first by the cost model, so a more specific entry wins.
	 */
	readonly rates: readonly [string, LlmRate][];
	/** Settings fields holding this vendor's key and model. */
	readonly settings: LlmVendorSettingsAccess;
	/** Builds the provider that talks to this vendor. */
	create(config: LlmConfig): LlmProvider;
}

/**
 * Approximate OpenAI chat rates, USD per million tokens. The GPT-6 family is
 * the current seeded generation; the GPT-5.6, 4.x and o-series entries below
 * it were dropped from the seed list but stay priced because the API still
 * serves them for user-saved model lists.
 */
const OPENAI_RATES: readonly [string, LlmRate][] = [
	['gpt-6.3-astra', { input: 8, output: 40 }],
	['gpt-6-astra', { input: 10, output: 50 }],
	['gpt-6.2-sol', { input: 2, output: 10 }],
	['gpt-6.1-sol', { input: 2, output: 10 }],
	['gpt-6.1-terra', { input: 1, output: 5 }],
	['gpt-6-sol', { input: 2, output: 10 }],
	['gpt-6-luna', { input: 0.1, output: 0.5 }],
	['gpt-5.6-sol', { input: 5, output: 30 }],
	['gpt-5.6-terra', { input: 2, output: 12 }],
	['gpt-5.6-luna', { input: 0.2, output: 1.2 }],
	['gpt-4o-mini', { input: 0.15, output: 0.6 }],
	['gpt-4.1-mini', { input: 0.4, output: 1.6 }],
	['gpt-4.1', { input: 2.0, output: 8.0 }],
	['gpt-4o', { input: 2.5, output: 10 }],
	['o4-mini', { input: 1.1, output: 4.4 }],
];

/**
 * Approximate Anthropic rates, USD per million tokens. The bare
 * `claude-opus-4` fragment prices the $5/$25 Opus 4.5-4.8 tier; the longer
 * `claude-opus-4-1`/`claude-opus-4-0` fragments win the longest-match rule for
 * the legacy $15/$75 models so they do not inherit the cheaper rate. The same
 * rule lets the 5.5 and 5.6 Opus win over the $5/$25 `claude-opus-5` and
 * `claude-fable-5-2` over the $10/$50 `claude-fable-5`, which still prices
 * Fable 5 and 5.1, while `claude-sonnet-5` prices its 5.5 and 5.6 successors,
 * which cost the same. Haiku 5.5 is billed five times higher once a prompt
 * passes 100K tokens; a transcript that long is rare, so the lower tier is
 * stored and such a run costs more than the estimate.
 */
const ANTHROPIC_RATES: readonly [string, LlmRate][] = [
	['claude-fable-5-2', { input: 8, output: 40 }],
	['claude-fable-5', { input: 10, output: 50 }],
	['claude-opus-5-6', { input: 4, output: 20 }],
	['claude-opus-5-5', { input: 4, output: 20 }],
	['claude-opus-5', { input: 5, output: 25 }],
	['claude-sonnet-5', { input: 2, output: 10 }],
	['claude-haiku-5', { input: 0.1, output: 0.5 }],
	['claude-opus-4-1', { input: 15, output: 75 }],
	['claude-opus-4-0', { input: 15, output: 75 }],
	['claude-opus-4', { input: 5, output: 25 }],
	['claude-sonnet-4', { input: 3, output: 15 }],
	['claude-haiku-4', { input: 1, output: 5 }],
];

/**
 * Approximate Mistral chat rates, USD per million tokens. The tiers are priced
 * independently of each other at this vendor, so Large is cheaper than Medium
 * rather than the other way round. `mistral-large-latest` names Large 4, and the
 * dated id still prices Large 3 for lists that saved it.
 */
const MISTRAL_RATES: readonly [string, LlmRate][] = [
	['mistral-medium', { input: 1.5, output: 7.5 }],
	['mistral-small', { input: 0.15, output: 0.6 }],
	['mistral-large', { input: 0.7, output: 2.1 }],
	['mistral-large-2512', { input: 0.5, output: 1.5 }],
];

/**
 * Approximate DeepSeek chat rates, USD per million tokens, at the peak-hour
 * cache-miss price. The vendor bills by time of day as well (01:00-04:00 and
 * 06:00-10:00 UTC on weekdays at this rate, half of it otherwise) and far less
 * on a cache hit; the rate model has no clock, so the peak price is stored as
 * the upper bound and an off-peak run costs about half the estimate.
 */
const DEEPSEEK_RATES: readonly [string, LlmRate][] = [
	['deepseek-flash', { input: 0.3, output: 1.2 }],
	['deepseek-v4-pro', { input: 1.32, output: 3.96 }],
];

/**
 * The half of a vendor that belongs to the service rather than to this job: how
 * it is named, how it is reached, and the catalogue its models come from. Read
 * from the provider registry, so a service that also transcribes declares them
 * once and both uses reach the same fields.
 * @param id - Engine the vendor is the prompt-answering side of
 * @returns That engine's half of the descriptor
 */
function fromRegistry(
	id: EngineId,
): Omit<LlmVendorDescriptor, 'rates' | 'create'> {
	const { engine, account, models } = engineAccess(id);
	if (!engine.llmId) {
		throw new Error(`Engine "${id}" answers no prompts`);
	}
	return {
		id: engine.llmId,
		label: engine.label,
		pricingUrl: engine.pricingUrl,
		missingKeyMessage: account.missingKeyMessage,
		missingModelMessage: missingModelMessage(engine),
		settings: {
			apiKey: account.apiKey,
			setApiKey: account.setApiKey,
			model: models.model,
			setModel: models.setModel,
			models: models.models,
			setModels: models.setModels,
		},
	};
}

/**
 * How a vendor names itself to the client that calls it, taken from the halves
 * the registry already declared so a vendor cannot be labelled one way in the
 * dropdown and accounted another way in the cost model.
 * @param vendor - The registry half of a vendor descriptor
 * @returns Its identity
 */
function vendorIdentity(
	vendor: Omit<LlmVendorDescriptor, 'rates' | 'create'>,
): LlmVendorIdentity {
	return { id: vendor.id, label: vendor.label };
}

/**
 * The ids Mistral Large 4 answers to. The effort it takes is refused by every
 * other Mistral model in one way or another (Small 4 accepts only `none` and
 * `high`, Large 3 does not reason), so it goes to these ids alone.
 * `mistral-large-latest` is the vendor's to move, so this is a first guess: the
 * client drops the field once the endpoint refuses it.
 */
const MISTRAL_LARGE_4_PATTERN = /^mistral-large(?:-latest|-4(?:-.*)?)?$/i;

/**
 * The reasoning control a Mistral model is sent with every request.
 * @param model - Mistral model id
 * @returns The body fields to add, empty for a model that takes none
 */
function mistralReasoningFields(model: string): Record<string, string> {
	return MISTRAL_LARGE_4_PATTERN.test(model.trim())
		? { reasoning_effort: MISTRAL_LOW_REASONING_EFFORT }
		: {};
}

/**
 * The vendors that share the OpenAI-compatible client, resolved once so each
 * can hand that client the identity it answers as.
 */
const OPENAI_VENDOR = fromRegistry(ENGINE_IDS.OPENAI_LLM);
const MISTRAL_VENDOR = fromRegistry(ENGINE_IDS.MISTRAL_LLM);
const DEEPSEEK_VENDOR = fromRegistry(ENGINE_IDS.DEEPSEEK);

/**
 * Every LLM vendor, keyed by its settings id. Insertion order is the order the
 * provider dropdown offers them.
 */
export const LLM_VENDORS: Record<LlmProviderId, LlmVendorDescriptor> = {
	[LLM_PROVIDER_IDS.OPENAI_COMPATIBLE]: {
		...OPENAI_VENDOR,
		rates: OPENAI_RATES,
		create: (config) =>
			new OpenAiCompatibleLlmProvider(
				config,
				vendorIdentity(OPENAI_VENDOR),
			),
	},
	[LLM_PROVIDER_IDS.ANTHROPIC]: {
		...fromRegistry(ENGINE_IDS.ANTHROPIC),
		rates: ANTHROPIC_RATES,
		create: (config) => new AnthropicLlmProvider(config),
	},
	[LLM_PROVIDER_IDS.GEMINI]: {
		...fromRegistry(ENGINE_IDS.GEMINI),
		rates: GEMINI_TEXT_TOKEN_RATES,
		create: (config) => new GeminiLlmProvider(config),
	},
	[LLM_PROVIDER_IDS.MISTRAL]: {
		...MISTRAL_VENDOR,
		rates: MISTRAL_RATES,
		// The chat endpoint is OpenAI-compatible, so the same client speaks it;
		// only the identity it answers as differs, and on that identity hang the
		// rate table the call is priced with and the account the session counter
		// charges it to.
		create: (config) =>
			new OpenAiCompatibleLlmProvider(
				config,
				vendorIdentity(MISTRAL_VENDOR),
				mistralReasoningFields(config.model),
			),
	},
	[LLM_PROVIDER_IDS.DEEPSEEK]: {
		...DEEPSEEK_VENDOR,
		rates: DEEPSEEK_RATES,
		// OpenAI-compatible chat endpoint, the same case as Mistral. The vendor
		// also serves an Anthropic-compatible one, which is not used: one client
		// per wire format is enough.
		create: (config) =>
			new OpenAiCompatibleLlmProvider(
				config,
				vendorIdentity(DEEPSEEK_VENDOR),
			),
	},
};

/** Every vendor id, in the order the provider dropdown offers them. */
export const LLM_VENDOR_IDS = Object.keys(LLM_VENDORS) as LlmProviderId[];

/**
 * The descriptor for a vendor id.
 * @param id - LLM provider id
 */
export function llmVendor(id: LlmProviderId): LlmVendorDescriptor {
	return LLM_VENDORS[id];
}

/**
 * The jobs that drive an LLM. Each one picks its own engine, so a run can
 * summarize with one service and title its chapters with another.
 *
 * Used as a cost-model step id and as a key of {@link LLM_JOBS}; not stored on
 * its own, because each job's engine lives under its own settings key.
 */
export const LlmJobId = {
	/** Cleanup, summary, custom instruction and translation of a transcript. */
	PostProcess: 'postProcess',
	/** The context agents of the two-pass advanced run. */
	ContextAgents: 'contextAgents',
	/** Automatic chapter titling. */
	AutoChapters: 'autoChapters',
	/** Rewriting a dictated quick note before it is inserted. */
	QuickNote: 'quickNote',
} as const;

/** One LLM job (derived from {@link LlmJobId}). */
export type LlmJobId = (typeof LlmJobId)[keyof typeof LlmJobId];

/** Where one job's engine choice is stored. */
export interface LlmJob {
	/**
	 * Settings key the choice lives under, for declaring the control.
	 *
	 * A vendor id is one string, so the key is declared as one that holds a
	 * primitive: that is what lets the load path ask whether the stored value is
	 * still an id any vendor claims without the question being restated per job.
	 */
	readonly key: PrimitiveSettingKey;
	/** The engine the job calls, as the settings currently name it. */
	readonly vendor: (settings: AudioRecorderSettings) => LlmProviderId;
}

/**
 * Every job and the field naming its engine, declared once.
 *
 * Three readers have to agree on that engine: the factory that builds the
 * provider, the ceiling that bounds its answer, and the cost model that prices
 * the call. Each of them used to read `llmProvider` directly, so a job pointed
 * at another engine was dispatched to the post-processing one and merely
 * bounded and priced inconsistently. They read this instead, and the settings
 * declare their rows from the same keys, so a job cannot be configured in one
 * place and run in another.
 */
export const LLM_JOBS: Record<LlmJobId, LlmJob> = {
	[LlmJobId.PostProcess]: {
		key: 'llmProvider',
		vendor: (settings) => settings.llmProvider,
	},
	[LlmJobId.ContextAgents]: {
		key: 'advancedLlmProvider',
		vendor: (settings) => settings.advancedLlmProvider,
	},
	[LlmJobId.AutoChapters]: {
		key: 'chaptersLlmProvider',
		vendor: (settings) => settings.chaptersLlmProvider,
	},
	[LlmJobId.QuickNote]: {
		key: 'quickNoteLlmProvider',
		vendor: (settings) => settings.quickNoteLlmProvider,
	},
};

/**
 * The engine a job calls.
 * @param settings - Plugin settings
 * @param job - The job about to run
 * @returns Its vendor id
 */
export function jobVendorId(
	settings: AudioRecorderSettings,
	job: LlmJobId,
): LlmProviderId {
	return LLM_JOBS[job].vendor(settings);
}

/**
 * The descriptor of the engine a job calls.
 * @param settings - Plugin settings
 * @param job - The job about to run
 * @returns That engine's vendor descriptor
 */
export function jobLlmVendor(
	settings: AudioRecorderSettings,
	job: LlmJobId,
): LlmVendorDescriptor {
	return llmVendor(jobVendorId(settings, job));
}
