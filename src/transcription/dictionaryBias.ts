/**
 * Plans how the custom transcription dictionary is applied for the selected
 * engine, honoring each provider's biasing mechanism and hard request limits.
 * Support is not uniform and is not even uniform within one engine: Deepgram
 * Nova-3 biases with keyterm prompting (at most {@link DEEPGRAM_KEYTERM_LIMIT}
 * terms and {@link DEEPGRAM_KEYTERM_TOKEN_LIMIT} tokens in aggregate), Nova-2
 * and older bias with keyword boosting (at most {@link DEEPGRAM_KEYWORDS_LIMIT}
 * terms), Deepgram's hosted Whisper models support neither, and the Whisper
 * prompt used by the OpenAI API and local whisper.cpp is bounded by a
 * ~{@link WHISPER_PROMPT_TOKEN_LIMIT} token window. This module holds the
 * limits and the term-window primitives; each engine descriptor composes them
 * into its own plan (see `planDictionaryBias` in providers/engines), so the
 * service applies exactly the terms it tells the user about and no provider
 * silently drops, over-sends, or over-tokenizes terms in a way the engine
 * would reject.
 * @module transcription/dictionaryBias
 */

import { dedupeTerms } from './dictionary';

/**
 * Deepgram accepts at most this many keyterms in a single pre-recorded request
 * (Nova-3 keyterm prompting). Entries beyond it make the request invalid.
 */
export const DEEPGRAM_KEYTERM_LIMIT = 100;

/**
 * Deepgram also rejects a Nova-3 request whose keyterms exceed this many tokens
 * in aggregate, independently of the entry count: a handful of long multi-word
 * terms can breach it well before {@link DEEPGRAM_KEYTERM_LIMIT} entries.
 */
export const DEEPGRAM_KEYTERM_TOKEN_LIMIT = 500;

/**
 * Deepgram accepts at most this many keywords in a single pre-recorded request
 * (Nova-2 and older keyword boosting). This mirrors the keyterm entry limit but
 * is a distinct provider limit, so it is named separately.
 */
export const DEEPGRAM_KEYWORDS_LIMIT = 100;

/**
 * How many context_bias entries one Voxtral request is sent. Transcribe 2
 * accepts no more, and entries beyond it are dropped by the endpoint rather than
 * merely ignored, so the list is trimmed before it is sent. Transcribe 3
 * documents no count, but its entries share the context window with the audio
 * and a request over that window is refused whole, so the same bound holds.
 */
export const VOXTRAL_CONTEXT_BIAS_LIMIT = 100;

/**
 * How many words AssemblyAI's `keyterms_prompt` carries in one request on its
 * flagship model. Every word of a phrase counts toward it.
 */
export const ASSEMBLYAI_KEYTERM_WORD_LIMIT = 1000;

/** The same budget on Universal-2, which carries a fifth of it. */
export const ASSEMBLYAI_UNIVERSAL_2_KEYTERM_WORD_LIMIT = 200;

/** The longest phrase `keyterms_prompt` takes, in words. */
export const ASSEMBLYAI_KEYTERM_PHRASE_WORDS = 6;

/** Model-id fragment naming the AssemblyAI model with the smaller budget. */
export const ASSEMBLYAI_UNIVERSAL_2 = 'universal-2';

/**
 * Whether an AssemblyAI model id names Universal-2, whose limits, languages
 * and prices differ from the flagship's.
 * @param model - An AssemblyAI model id
 */
export function isAssemblyAiUniversal2(model: string): boolean {
	return model.trim().toLowerCase().includes(ASSEMBLYAI_UNIVERSAL_2);
}

/** An encoded entry left with nothing but the separators it was made of. */
const ONLY_UNDERSCORES = /^_+$/;

/**
 * Whisper (the OpenAI API and local whisper.cpp) only considers the last ~224
 * tokens of the prompt, so terms beyond that window are silently ignored. The
 * dictionary prompt is bounded to this many tokens.
 */
export const WHISPER_PROMPT_TOKEN_LIMIT = 224;

/** Separator used to join dictionary terms into a single prompt string. */
export const DICTIONARY_JOIN_SEPARATOR = ', ';

/** Reused encoder for the UTF-8 byte count behind {@link tokenUpperBound}. */
const UTF8_ENCODER = new TextEncoder();

/**
 * How a Deepgram model biases recognition. The values are Deepgram's own query
 * parameter names, so terms are appended under the member itself.
 */
export const DeepgramBiasMechanism = {
	/** Nova-3 keyterm prompting. */
	Keyterm: 'keyterm',
	/** Nova-2 and older keyword boosting. */
	Keywords: 'keywords',
} as const;

/**
 * One biasing mechanism, or null for a model that cannot bias (derived from
 * {@link DeepgramBiasMechanism}).
 */
export type DeepgramBiasMechanism =
	(typeof DeepgramBiasMechanism)[keyof typeof DeepgramBiasMechanism] | null;

/**
 * Why some dictionary terms were left out of a run, when any were. The two
 * Deepgram entry caps are distinct reasons rather than one shared
 * "term-limit": they are separate provider limits on separate mechanisms
 * (Nova-3 keyterm prompting vs. Nova-2-and-older keyword boosting), so one
 * reason would have to name a single constant and would misreport the other
 * cap the moment the two values diverge.
 */
export type DictionaryOmissionReason =
	| 'model-unsupported'
	| 'keyterm-limit'
	| 'keywords-limit'
	| 'keyterm-token-budget'
	| 'context-bias-limit'
	| 'keyterms-prompt-limit'
	| 'prompt-window';

/** The terms actually applied for a run and any that were left out. */
export interface DictionaryBiasPlan {
	/** Terms sent to the provider, already within its mechanism and limits. */
	applied: string[];
	/** Terms dropped because the engine or its limit could not carry them. */
	omitted: string[];
	/** Why terms were dropped; set only when {@link omitted} is non-empty. */
	reason?: DictionaryOmissionReason;
}

/**
 * Deepgram's biasing mechanism for a model id. Nova-3 uses keyterm prompting;
 * Nova-2, Nova, Enhanced, and Base use keyword boosting; the hosted Whisper
 * models support neither, so they cannot bias at all.
 *
 * The family is read case-insensitively, the way `matchRate` in
 * providers/engines already reads an id for pricing. The model catalogue is
 * user-editable and its add-model dialog only trims what is typed, so a
 * `Nova-3` copied out of Deepgram's own documentation is an ordinary entry;
 * matching it literally would hand it the default branch, bias it under an
 * older generation's query param, and trim the dictionary by a cap that model
 * never had.
 * @param model - Deepgram model id (e.g. "nova-3", "nova-2-meeting", "whisper")
 * @returns The query param to send terms under, or null when the model cannot bias
 */
export function deepgramBiasMechanism(model: string): DeepgramBiasMechanism {
	const normalized = model.toLowerCase();
	if (normalized.startsWith('nova-3')) {
		return DeepgramBiasMechanism.Keyterm;
	}
	// Hosted Whisper on Deepgram accepts neither keyterm nor keywords, so a
	// dictionary would be silently ignored (or reject the request).
	if (normalized.startsWith('whisper')) {
		return null;
	}
	// Nova-2 and older (Nova, Enhanced, Base) use keyword boosting.
	return DeepgramBiasMechanism.Keywords;
}

/**
 * A safe upper bound on the number of tokens {@link text} produces in the
 * byte-level BPE tokenizers Whisper and Deepgram use. Such a tokenizer starts
 * from the raw UTF-8 bytes and only ever merges them, so a text can never
 * tokenize into more tokens than it has bytes; the byte count therefore never
 * undershoots the real token count. A four-characters-per-token average would
 * undershoot for short abbreviations, punctuation-heavy terms, and non-Latin
 * scripts (a Cyrillic character is two bytes and often more than one token),
 * which would mark a glossary as fitting a window it actually overflows. This
 * deliberately over-estimates for plain Latin text instead: the only cost is
 * that a few extra terms are reported as omitted, which the user is told about,
 * rather than silently dropped or rejected by the engine.
 * @param text - The text to measure
 * @returns Byte length of the UTF-8 encoding, an upper bound on the token count
 */
export function tokenUpperBound(text: string): number {
	return UTF8_ENCODER.encode(text).length;
}

/**
 * The longest prefix of {@link terms} whose aggregate token upper bound stays
 * within {@link tokenBudget} and whose length stays within {@link maxCount}.
 * When {@link withSeparators} is true the join separator between terms counts
 * toward the budget, because the Whisper prompt is one joined string; when
 * false each term is measured on its own, because Deepgram sends each keyterm as
 * a separate query param. UTF-8 byte length is additive, so the running sum
 * equals the byte length of the joined prompt exactly.
 * @param terms - Parsed dictionary terms, in priority order
 * @param tokenBudget - Aggregate token upper bound the prefix must stay within
 * @param withSeparators - Whether the inter-term separator counts toward the budget
 * @param maxCount - Maximum number of terms to keep (defaults to no count limit)
 * @returns The prefix of terms that fits both bounds
 */
function termsWithinBudget(
	terms: string[],
	tokenBudget: number,
	withSeparators: boolean,
	maxCount = Number.POSITIVE_INFINITY,
): string[] {
	const separatorTokens = withSeparators
		? tokenUpperBound(DICTIONARY_JOIN_SEPARATOR)
		: 0;
	const applied: string[] = [];
	let tokens = 0;
	for (const term of terms) {
		if (applied.length >= maxCount) {
			break;
		}
		const next =
			tokens +
			(applied.length ? separatorTokens : 0) +
			tokenUpperBound(term);
		if (next > tokenBudget) {
			break;
		}
		applied.push(term);
		tokens = next;
	}
	return applied;
}

/**
 * The leading dictionary terms that fit inside the Whisper prompt window,
 * measured against the same comma join the providers send. Terms are added in
 * priority order until the next one would exceed the window; the rest are left
 * out. Idempotent, so a provider can re-apply it defensively on an already
 * bounded list without changing the result.
 * @param terms - Parsed dictionary terms, in priority order
 * @returns The prefix of terms that fits the prompt window
 */
export function termsWithinWhisperPrompt(terms: string[]): string[] {
	return termsWithinBudget(terms, WHISPER_PROMPT_TOKEN_LIMIT, true);
}

/**
 * The value a Whisper-family engine should send in its single prompt slot.
 *
 * Both engines that have such a slot answer the same three questions in the
 * same order, and both used to answer them in their own words. The advanced
 * second pass supplies a full bias sentence that already folds the relevant
 * terms in, so it takes the slot whenever it is present - only one prompt can
 * be sent. Otherwise the dictionary is bounded to the ~224-token window Whisper
 * reads and joined the way the window was measured. Nothing to say leaves the
 * slot empty rather than sending a blank prompt.
 *
 * The service applies the same bound and warns about the terms it dropped; this
 * keeps a directly used provider safe, and the bound is idempotent so applying
 * it twice changes nothing.
 * @param options - The run's bias sentence and dictionary, if it has either
 * @returns The prompt to send, or undefined when there is nothing to send
 */
export function whisperPromptValue(options: {
	biasPrompt?: string | undefined;
	dictionary?: string[] | undefined;
}): string | undefined {
	const biasPrompt = options.biasPrompt?.trim();
	if (biasPrompt) {
		return biasPrompt;
	}
	if (!options.dictionary?.length) {
		return undefined;
	}
	const terms = termsWithinWhisperPrompt(options.dictionary);
	return terms.length ? terms.join(DICTIONARY_JOIN_SEPARATOR) : undefined;
}

/**
 * The leading dictionary terms that fit Deepgram's Nova-3 keyterm limits: at
 * most {@link DEEPGRAM_KEYTERM_LIMIT} entries and {@link DEEPGRAM_KEYTERM_TOKEN_LIMIT}
 * tokens in aggregate. Keyterms are separate query params, so the separator does
 * not count toward the token budget. Idempotent for defensive re-application.
 * @param terms - Parsed dictionary terms, in priority order
 * @returns The prefix of terms that fits both keyterm limits
 */
export function termsWithinDeepgramKeyterm(terms: string[]): string[] {
	return termsWithinBudget(
		terms,
		DEEPGRAM_KEYTERM_TOKEN_LIMIT,
		false,
		DEEPGRAM_KEYTERM_LIMIT,
	);
}

/**
 * Model ids of Voxtral Transcribe 3 and later: the dated 3.x ids, and the
 * "transcribe-latest" aliases, which name that family. `voxtral-mini-latest`
 * is not one of them; it stays on Transcribe 2.
 */
const VOXTRAL_TRANSCRIBE_3 = /-transcribe-(?:latest|3)(?:-|$)/;

/**
 * Whether a Voxtral model id names Transcribe 3 or later, which takes phrases
 * in `context_bias` and less audio in one request than Transcribe 2.
 * @param model - The selected Voxtral model id
 * @returns True for the Transcribe 3 family
 */
export function isVoxtralTranscribe3(model: string): boolean {
	return VOXTRAL_TRANSCRIBE_3.test(model.trim().toLowerCase());
}

/**
 * One dictionary term as `context_bias` takes it, or '' when it carries nothing
 * the endpoint could bias toward.
 *
 * Voxtral Transcribe 3 takes a phrase as it is written: its guide says spaces,
 * commas and other punctuation are accepted and sends `Alder Creek Design`.
 * The guide of Transcribe 2 documents no pattern and writes every multi-word
 * entry with its words joined by underscores (`affordable_health_care`), so
 * that is what that model is sent.
 *
 * A term made only of separators biases nothing and would spend one of the
 * hundred entries; it alone is dropped. Trimming the underscores off every
 * entry instead would rewrite one that carries them on purpose, turning a
 * glossary's `__init__` into `init` while the notice still shows the user the
 * spelling they typed.
 * @param model - The selected Voxtral model id
 * @param term - One parsed dictionary term
 * @returns The entry to send, or '' when the term encodes to nothing usable
 */
function contextBiasEntry(model: string, term: string): string {
	const encoded = term.trim().replace(/[,\s]+/g, '_');
	if (!encoded || ONLY_UNDERSCORES.test(encoded)) {
		return '';
	}
	return isVoxtralTranscribe3(model)
		? term.trim().replace(/\s+/g, ' ')
		: encoded;
}

/**
 * The dictionary terms Voxtral's `context_bias` can carry, in the form it takes
 * them.
 *
 * De-duplication runs after the encoding because two terms that differed only
 * in spacing become the same entry once joined.
 *
 * The encoding lives at the wire rather than in the plan, so the notice keeps
 * showing the user the spelling they typed. Idempotent, so a provider can
 * re-apply it defensively on an already bounded list without changing it.
 * @param model - The selected Voxtral model id
 * @param terms - Parsed dictionary terms, in priority order
 * @returns The entries to send, within the request limit
 */
export function voxtralContextBiasTerms(
	model: string,
	terms: string[],
): string[] {
	const encoded = terms
		.map((term) => contextBiasEntry(model, term))
		.filter((entry) => entry.length > 0);
	return dedupeTerms(encoded).slice(0, VOXTRAL_CONTEXT_BIAS_LIMIT);
}

/**
 * The leading dictionary terms whose entries fit Voxtral's `context_bias` cap,
 * in the spelling the user typed.
 *
 * The cap counts entries on the wire, and the encoding is what decides how many
 * entries a list of terms becomes: two terms differing only in spacing or
 * punctuation collapse into one, and a term of separators alone becomes none.
 * Counting raw terms instead reported a number the request never carried, so
 * the plan measures what {@link voxtralContextBiasTerms} will actually send
 * while still handing back the spellings the notice shows.
 *
 * A term that costs no new entry is kept rather than dropped: the entry already
 * on the list biases recognition toward it too. Idempotent, so re-applying it
 * to an already bounded list changes nothing.
 * @param model - The selected Voxtral model id
 * @param terms - Parsed dictionary terms, in priority order
 * @returns The prefix of terms whose entries fit the request limit
 */
export function termsWithinVoxtralContextBias(
	model: string,
	terms: string[],
): string[] {
	const entries = new Set<string>();
	const applied: string[] = [];

	for (const term of terms) {
		const entry = contextBiasEntry(model, term).toLowerCase();
		if (entry && !entries.has(entry)) {
			if (entries.size === VOXTRAL_CONTEXT_BIAS_LIMIT) {
				break;
			}
			entries.add(entry);
		}
		applied.push(term);
	}

	return applied;
}

/**
 * The dictionary terms AssemblyAI's `keyterms_prompt` can carry on a model, in
 * priority order.
 *
 * Two limits apply and they drop terms differently. A phrase longer than
 * {@link ASSEMBLYAI_KEYTERM_PHRASE_WORDS} words can never be sent, so it is
 * passed over and the terms after it are still considered. The word budget is
 * spent in order, so the first term that does not fit ends the list: sending a
 * shorter, lower-priority term in its place would reorder the user's list.
 *
 * Idempotent, so the provider re-applies it to an already bounded list
 * without changing it.
 * @param model - The selected AssemblyAI model id
 * @param terms - Parsed dictionary terms, in priority order
 * @returns The terms to send, within both limits
 */
export function termsWithinAssemblyAiKeyterms(
	model: string,
	terms: string[],
): string[] {
	const budget = isAssemblyAiUniversal2(model)
		? ASSEMBLYAI_UNIVERSAL_2_KEYTERM_WORD_LIMIT
		: ASSEMBLYAI_KEYTERM_WORD_LIMIT;
	const applied: string[] = [];
	let words = 0;

	for (const term of terms) {
		const length = term.trim().split(/\s+/).length;
		if (length > ASSEMBLYAI_KEYTERM_PHRASE_WORDS) {
			continue;
		}
		if (words + length > budget) {
			break;
		}
		words += length;
		applied.push(term);
	}

	return applied;
}

/**
 * The sentence shown for each reason terms were dropped, given how many were
 * sent and how many there were. A table keyed by the reason rather than a
 * branch per reason, so a new reason cannot be added without its sentence.
 */
const OMISSION_MESSAGES: Record<
	DictionaryOmissionReason,
	(sent: number, total: number) => string
> = {
	'model-unsupported': () =>
		'Custom dictionary was not applied: the selected Deepgram model ' +
		'does not support biasing. Choose a Nova model to bias recognition.',
	'keyterm-limit': (sent, total) =>
		`Custom dictionary: only the first ${sent} of ${total} ` +
		`terms were sent (Deepgram accepts at most ${DEEPGRAM_KEYTERM_LIMIT} keyterms per request).`,
	'keywords-limit': (sent, total) =>
		`Custom dictionary: only the first ${sent} of ${total} ` +
		`terms were sent (this Deepgram model accepts at most ${DEEPGRAM_KEYWORDS_LIMIT} keywords per request).`,
	'keyterm-token-budget': (sent, total) =>
		`Custom dictionary: only the first ${sent} of ${total} ` +
		`terms were sent (Deepgram limits keyterms to ${DEEPGRAM_KEYTERM_TOKEN_LIMIT} tokens in total). ` +
		'Shorten or remove long multi-word terms.',
	'context-bias-limit': (sent, total) =>
		`Custom dictionary: only the first ${sent} of ${total} ` +
		`terms were sent (a Voxtral request carries at most ${VOXTRAL_CONTEXT_BIAS_LIMIT} context bias terms).`,
	'keyterms-prompt-limit': (sent, total) =>
		`Custom dictionary: only ${sent} of ${total} terms were sent ` +
		`(AssemblyAI takes phrases of at most ${ASSEMBLYAI_KEYTERM_PHRASE_WORDS} words, and ` +
		`${ASSEMBLYAI_KEYTERM_WORD_LIMIT} words in total, or ${ASSEMBLYAI_UNIVERSAL_2_KEYTERM_WORD_LIMIT} on Universal-2).`,
	'prompt-window': (sent, total) =>
		`Custom dictionary: only ${sent} of ${total} terms fit ` +
		'the transcription prompt; the rest were left out. Shorten the dictionary.',
};

/**
 * A user-facing explanation of the dropped terms, or null when every term was
 * applied. Kept next to the plan so the message and the cap can never diverge.
 * @param plan - The biasing plan produced by {@link planDictionaryBias}
 * @returns A sentence to show as a notice, or null when nothing was dropped
 */
export function describeDictionaryOmission(
	plan: DictionaryBiasPlan,
): string | null {
	if (!plan.omitted.length || !plan.reason) {
		return null;
	}
	return OMISSION_MESSAGES[plan.reason](
		plan.applied.length,
		plan.applied.length + plan.omitted.length,
	);
}
