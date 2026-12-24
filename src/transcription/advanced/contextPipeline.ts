/**
 * LLM-driven context generation for the advanced two-pass transcription mode
 * (the "Whisper: Courtside Edition" method, arXiv:2602.18966). A team of
 * sequential LLM agents mines the first (draft) pass's transcript for the
 * recording's domain context - topic, proper names, domain jargon, and
 * English technical terms/acronyms spoken inside another language - and
 * assembles it into a compact decoding bias for the second pass: one natural
 * sentence in the audio's language with the most valuable tokens last (for
 * prompt-biased engines) and a flat keyterm list (for keyword-biased
 * engines). The LLM never edits transcript text; it only produces a prior,
 * and the final text is still decoded from the audio.
 *
 * Over-correction - biasing toward words that were never spoken - is the
 * method's main failure mode, so candidates are filtered twice: names and
 * jargon must fuzzy-match the draft transcript in code (they are in the
 * audio's language and should appear near-verbatim, allowing for
 * inflection), while English acronyms and user glossary terms - whose whole
 * point is that the draft garbled them ("кубернетис" for "Kubernetes") - are
 * vetted by a decider agent that judges from the draft whether each was
 * plausibly spoken.
 *
 * Every stage is best-effort: a failed agent call degrades that stage rather
 * than failing the pipeline, and the caller treats a null result as "nothing
 * to bias" and keeps the single-pass transcript.
 * @module transcription/advanced/contextPipeline
 */

import { DEFAULT_LLM_MAX_TOKENS, PLUGIN_LOG_PREFIX } from '../../constants';
import { dedupeTerms } from '../dictionary';
import { WHISPER_PROMPT_TOKEN_LIMIT, tokenUpperBound } from '../dictionaryBias';
import type { LlmProvider } from '../llm/LlmProvider';
import { runLlmStep, type LlmCostSink } from '../llm/llmStep';
import { RetryBudget, type RetryObserver } from '../retryPolicy';
import { jobVendorId, LlmJobId } from '../llm/vendors';
import { vendorMaxTokens } from '../../providers/providers';
import type { AudioRecorderSettings } from '../../settings/settingsSchema';
import type { Transcript } from '../TranscriptTypes';
import type { CancellationToken } from '../../utils/cancellation';
import { similarity } from '../../utils/similarity';

/**
 * Minimum similarity for a proper name to count as heard in the draft.
 * Names in the prompt are normalized to their base form while the draft may
 * hold inflected forms ("Иванову" for "Иванов"), so the threshold leaves
 * room for case endings while still rejecting inventions.
 */
export const NAME_MATCH_THRESHOLD = 0.85;

/**
 * Minimum similarity for a domain term to count as heard in the draft.
 * Stricter than names: jargon is drawn from a much larger vocabulary, so a
 * looser match would let the LLM smuggle in plausible-but-unspoken terms.
 */
export const JARGON_MATCH_THRESHOLD = 0.9;

/**
 * Upper bound on the draft-transcript characters fed to each agent. A long
 * meeting is sampled evenly across its whole timeline instead of truncated,
 * so context from the end of the recording still reaches the agents without
 * overflowing the LLM input.
 */
export const CONTEXT_SAMPLE_MAX_CHARS = 12000;

/**
 * Output tokens left to every agent for reasoning, on top of its answer.
 *
 * The agents ask for no reasoning, but some models only go down to a low
 * effort and count it against the same limit, so a limit sized for the answer
 * alone could end before the answer began. As large as the default limit of a
 * whole post-processing pass; what is not used is not billed. The engine's own
 * output limit bounds the sum, because it is where a server with a small
 * context window is told how little room there is.
 */
const CONTEXT_REASONING_TOKENS = DEFAULT_LLM_MAX_TOKENS;

/** Tokens the answer of a list-producing agent may take. */
const CONTEXT_LIST_ANSWER_TOKENS = 512;

/** Tokens the answer of the one-sentence topic agent may take. */
const CONTEXT_TOPIC_ANSWER_TOKENS = 128;

/** Tokens the answer of the sentence-builder agent may take. */
const CONTEXT_SENTENCE_ANSWER_TOKENS = 300;

/**
 * Cap on the terms kept per category after filtering. The prompt window and
 * the provider keyterm limits bound the final output anyway; this only stops
 * a runaway list from a misbehaving model from dominating the pipeline.
 */
const CONTEXT_MAX_TERMS_PER_CATEGORY = 25;

/**
 * Longest candidate line accepted from a list agent. Anything longer is not
 * a term but leaked prose (a refusal, an explanation), so it is dropped.
 */
const MAX_TERM_CHARS = 80;

/**
 * Sampling temperature for every agent call: the same recording should
 * produce the same context (and therefore the same second pass) on every run.
 * A model that takes no temperature is asked without one.
 */
export const CONTEXT_AGENT_TEMPERATURE = 0;

/**
 * Lines that mean "found nothing" rather than being a term themselves
 * (including a bare dash or en/em dash a model may answer with).
 */
const EMPTY_ANSWER_PATTERN =
	/^(none|nothing|empty|n\/a|нет|ничего|-|\u2013|\u2014)\.?$/i;

/** The context mined from the first pass, ready to bias the second. */
export interface GeneratedContext {
	/**
	 * One-sentence topic/domain description in the audio's language. Empty for
	 * keyword-biased engines, where the prompt sentence is not built.
	 */
	topic: string;
	/** Proper names heard in the recording, in base (nominative) form. */
	names: string[];
	/** Domain terms in the audio's language, verified against the draft. */
	jargon: string[];
	/**
	 * English technical terms and acronyms plausibly spoken (possibly
	 * transliterated in the draft), in canonical English spelling.
	 */
	acronyms: string[];
	/**
	 * The decoding-bias sentence: one natural sentence in the audio's
	 * language, most valuable tokens last, within the Whisper prompt window.
	 */
	promptSentence: string;
	/**
	 * Flat term list for keyword-biased engines (Deepgram keyterm), most
	 * valuable first so a trimming request limit drops the least valuable.
	 */
	keyterms: string[];
}

/** Options for {@link generateContext}. */
export interface ContextPipelineOptions {
	/** Language detected on the first pass (ISO code), when known. */
	language?: string | undefined;
	/**
	 * User-curated glossary terms: the run's selected Dictionary profile, the
	 * same terms the single pass biases toward. Candidates like any other, so
	 * the decider drops the ones the draft gives no evidence for and an
	 * off-topic term cannot be injected into a recording that never mentions it.
	 */
	glossary?: string[];
	/**
	 * Whether to build the prompt-bias sentence (the topic and the woven
	 * sentence). True for prompt-biased engines (Whisper, whisper.cpp, Gemini);
	 * false for keyword-biased engines (Deepgram), which read only the keyterm
	 * list, so the topic and sentence agents are skipped rather than run for
	 * output that would be discarded. Defaults to true.
	 */
	buildPromptSentence?: boolean;
	/**
	 * The run's cancellation, whole.
	 *
	 * One object rather than a probe beside a signal: an agent call needs
	 * both halves - the probe to stop before the next call, the signal to end
	 * the one in flight - and two fields is two chances for a caller to pass
	 * one and not the other, which reads as cancelled from one side and
	 * running from the other.
	 */
	token?: CancellationToken | undefined;
	/**
	 * The run's settings, used to price each agent call. Required, so there is
	 * no way to reach the agents without pricing them: an unaccounted branch
	 * here is spending the session total would never show.
	 */
	settings: AudioRecorderSettings;
	/** Extent of the draft the agents read, in seconds, for that pricing. */
	durationSeconds?: number | null;
	/** Where each agent call reports its estimated cost. */
	costSink?: LlmCostSink | undefined;
	/** Follows the pauses before a refused agent call is sent again. */
	retryObserver?: RetryObserver | undefined;
}

/** Raised when the caller's cancellation probe fires between agent calls. */
export class ContextGenerationCancelledError extends Error {
	constructor() {
		super('Context generation cancelled');
		this.name = 'ContextGenerationCancelledError';
	}
}

/**
 * Parses a list-agent reply into clean terms: one term per line, with
 * bullets, numbering, quotes, and trailing separators stripped; blank lines,
 * "none"-style answers, over-long prose lines, and case-insensitive
 * duplicates dropped.
 * @param raw - The agent's raw text reply
 * @returns Clean terms in reply order
 */
export function parseTermList(raw: string): string[] {
	const terms: string[] = [];
	for (const line of raw.split(/\r?\n/)) {
		let term = line.trim();
		// Leading list markers: "-", "*", "•", "1.", "1)", "(1)".
		term = term.replace(/^[-*•]+\s*/, '').replace(/^\(?\d+[.)]\s*/, '');
		// Wrapping quotes or backticks around the whole term.
		term = term.replace(/^["'`«]+/, '').replace(/["'`»]+$/, '');
		// Trailing list separators.
		term = term.replace(/[,;]+$/, '').trim();
		if (!term || term.length > MAX_TERM_CHARS) {
			continue;
		}
		if (EMPTY_ANSWER_PATTERN.test(term)) {
			continue;
		}
		terms.push(term);
	}
	return dedupeTerms(terms);
}

/** Splits text into word tokens (Unicode letters/digits, inner ' . / -). */
function tokenizeWords(text: string): string[] {
	return text.match(/[\p{L}\p{N}]+(?:['./-][\p{L}\p{N}]+)*/gu) ?? [];
}

/**
 * How many places in the text fuzzy-match the term at or above the
 * threshold. A term of N words is compared against every N-word window, so a
 * multi-word name counts as often as a single word. Used both to verify a
 * term was heard (count > 0) and to rank terms by how often they came up.
 * @param term - Candidate term
 * @param textWords - Tokenized draft-transcript words
 * @param threshold - Minimum similarity for a window to count
 * @returns Number of matching windows
 */
export function countFuzzyOccurrences(
	term: string,
	textWords: readonly string[],
	threshold: number,
): number {
	const termWords = tokenizeWords(term);
	if (termWords.length === 0) {
		return 0;
	}
	const joined = termWords.join(' ');
	let count = 0;
	for (let i = 0; i + termWords.length <= textWords.length; i++) {
		const window = textWords.slice(i, i + termWords.length).join(' ');
		if (similarity(joined, window) >= threshold) {
			count++;
		}
	}
	return count;
}

/**
 * Keeps the terms that fuzzy-match the draft transcript, dropping what the
 * LLM listed but the recording gives no evidence for - the code-level
 * decider against the over-correction failure mode. Terms are capped at
 * {@link CONTEXT_MAX_TERMS_PER_CATEGORY}, most frequent first.
 * @param terms - Candidate terms from a list agent
 * @param textWords - Tokenized draft-transcript words
 * @param threshold - Minimum similarity for a term to count as heard
 * @returns Verified terms, most frequent first
 */
export function filterHeardTerms(
	terms: readonly string[],
	textWords: readonly string[],
	threshold: number,
): string[] {
	return terms
		.map((term) => ({
			term,
			count: countFuzzyOccurrences(term, textWords, threshold),
		}))
		.filter((entry) => entry.count > 0)
		.sort((a, b) => b.count - a.count)
		.slice(0, CONTEXT_MAX_TERMS_PER_CATEGORY)
		.map((entry) => entry.term);
}

/**
 * Evenly samples a transcript's segments into at most `maxChars` characters
 * of draft text, so a long meeting contributes context from its whole
 * timeline instead of only its beginning.
 * @param transcript - The first pass's transcript
 * @param maxChars - Upper bound on the sampled characters
 * @returns Newline-joined sampled segment texts
 */
export function condenseTranscript(
	transcript: Transcript,
	maxChars: number,
): string {
	const texts = transcript.segments
		.map((segment) => segment.text.trim())
		.filter((text) => text.length > 0);
	const total = texts.reduce((sum, text) => sum + text.length + 1, 0);
	if (total <= maxChars) {
		return texts.join('\n');
	}
	const keepRatio = maxChars / total;
	const kept: string[] = [];
	let budget = maxChars;
	let accumulator = 0;
	for (const text of texts) {
		accumulator += keepRatio;
		if (accumulator < 1) {
			continue;
		}
		accumulator -= 1;
		if (text.length + 1 > budget) {
			continue;
		}
		kept.push(text);
		budget -= text.length + 1;
	}
	return kept.join('\n');
}

/**
 * Whether a bias sentence fits the Whisper prompt window, measured with the
 * same safe token upper bound the dictionary path uses.
 * @param sentence - Candidate bias sentence
 * @returns True when the sentence is within the window
 */
export function withinPromptWindow(sentence: string): boolean {
	return tokenUpperBound(sentence) <= WHISPER_PROMPT_TOKEN_LIMIT;
}

/**
 * Whether the sentence agent's reply kept every mined term verbatim
 * (case-insensitive). The agent is told to weave in each term with its exact
 * spelling; if it dropped or re-spelled one, prompt-biased engines (Whisper,
 * whisper.cpp, Gemini) - which receive only this sentence - would silently
 * lose that canonical name or acronym, the whole point of the mode. When a
 * term is missing the caller falls back to {@link buildFallbackPrompt}, which
 * lists the terms exactly.
 * @param sentence - The agent's candidate sentence
 * @param terms - The mined terms that must all appear
 * @returns True when every term is a case-insensitive substring of the sentence
 */
export function sentenceRetainsTerms(
	sentence: string,
	terms: readonly string[],
): boolean {
	const haystack = sentence.toLowerCase();
	return terms.every((term) => haystack.includes(term.toLowerCase()));
}

/** Assembles the "<topic>. <terms>." bias prompt from a topic and term list. */
function assemblePrompt(topic: string, terms: readonly string[]): string {
	const parts: string[] = [];
	if (topic) {
		parts.push(topic.endsWith('.') ? topic : `${topic}.`);
	}
	if (terms.length) {
		parts.push(`${terms.join(', ')}.`);
	}
	return parts.join(' ').trim();
}

/**
 * The largest-value suffix of the ascending-value terms whose "<topic>.
 * <terms>." assembly fits the Whisper prompt window, dropping the least
 * valuable terms from the front until it fits. Returns null when nothing fits:
 * an empty assembly, or a topic that overruns the window on its own.
 * @param topic - Topic sentence ('' to fit the terms alone)
 * @param termsAscending - Terms in ascending order of value
 * @returns The fitting term suffix, or null when nothing fits
 */
function largestFittingSuffix(
	topic: string,
	termsAscending: readonly string[],
): string[] | null {
	for (let start = 0; start <= termsAscending.length; start++) {
		const terms = termsAscending.slice(start);
		const prompt = assemblePrompt(topic, terms);
		if (!prompt) {
			return null;
		}
		if (withinPromptWindow(prompt)) {
			return terms;
		}
	}
	return null;
}

/**
 * Fits the topic and ascending-value terms into the Whisper prompt window,
 * returning both the terms that made it in and the assembled prompt. Drops the
 * least valuable terms from the front until it fits, since Whisper weights the
 * last tokens most; if the topic alone overruns the window it is dropped and
 * the terms are kept, because the mined names and acronyms are the second
 * pass's real payoff and must not go down with an oversized topic. Both fields
 * are empty when nothing - not even the topic alone - fits.
 * @param topic - Topic sentence in the audio's language ('' for none)
 * @param termsAscending - Terms in ascending order of value
 * @returns The fitting terms and their assembled prompt
 */
function fitPromptWithinWindow(
	topic: string,
	termsAscending: readonly string[],
): { terms: string[]; prompt: string } {
	const withTopic = largestFittingSuffix(topic, termsAscending);
	if (withTopic !== null) {
		return { terms: withTopic, prompt: assemblePrompt(topic, withTopic) };
	}
	const withoutTopic = largestFittingSuffix('', termsAscending);
	if (withoutTopic !== null) {
		return {
			terms: withoutTopic,
			prompt: assemblePrompt('', withoutTopic),
		};
	}
	return { terms: [], prompt: '' };
}

/**
 * Deterministic bias-prompt assembly used when the sentence agent fails,
 * overruns the prompt window, or drops a mined term: the topic sentence
 * followed by the terms in ascending value order, so the most valuable tokens
 * sit at the end where Whisper weights them most. When the topic alone already
 * overruns the window it is dropped so the valuable terms still survive.
 * @param topic - Topic sentence in the audio's language ('' for none)
 * @param termsAscending - Terms in ascending order of value
 * @returns A prompt within the window, or '' when nothing fits
 */
export function buildFallbackPrompt(
	topic: string,
	termsAscending: readonly string[],
): string {
	return fitPromptWithinWindow(topic, termsAscending).prompt;
}

/** Collapses an agent reply to one clean line (first non-empty line). */
function firstLine(raw: string): string {
	for (const line of raw.split(/\r?\n/)) {
		const cleaned = line
			.trim()
			.replace(/^["'`«]+/, '')
			.replace(/["'`»]+$/, '')
			.trim();
		if (cleaned) {
			return cleaned;
		}
	}
	return '';
}

/** Keeps the candidates the decider echoed, preserving candidate spelling. */
function intersectTerms(
	candidates: readonly string[],
	decided: readonly string[],
): string[] {
	const kept = new Set(decided.map((term) => term.toLowerCase()));
	return candidates.filter((term) => kept.has(term.toLowerCase()));
}

/** Human clause naming the output language for the agent prompts. */
function languageClause(language?: string): string {
	return language
		? `the transcript's language (language code "${language}")`
		: "the transcript's language";
}

const TOPIC_SYSTEM =
	'You analyze a raw, error-prone speech-to-text transcript of a meeting. ' +
	'Reply with exactly one short sentence describing the domain and topic ' +
	'of the conversation - no preamble, no quotes. Write the sentence in ';

const NAMES_SYSTEM =
	'You extract proper names from a raw speech-to-text transcript that may ' +
	'contain recognition errors. List the person, company, team, and product ' +
	'names actually referred to in the transcript, one per line, each in its ' +
	'base dictionary (nominative) form in the language it was spoken. Do not ' +
	'invent names, do not include generic words, and do not add any other ' +
	'text. If there are none, reply with an empty message.';

const JARGON_SYSTEM =
	'You extract professional domain terminology from a raw speech-to-text ' +
	'transcript that may contain recognition errors. List the specialized ' +
	'domain terms that actually occur in the transcript, one per line, each ' +
	'in its base dictionary form in the language it was spoken. Exclude ' +
	'everyday words, exclude English acronyms (they are collected ' +
	'separately), do not invent terms, and do not add any other text. If ' +
	'there are none, reply with an empty message.';

const ACRONYMS_SYSTEM =
	'You recover English technical terms, product names, and acronyms from a ' +
	'raw speech-to-text transcript of a meeting that may be held in another ' +
	'language. The recognizer often garbles them - e.g. "кубернетис" for ' +
	'"Kubernetes" or "си ай си ди" for "CI/CD". List each English term or ' +
	'acronym that was plausibly spoken in the recording, one per line, in ' +
	'its canonical English spelling. Only include terms the transcript gives ' +
	'evidence for; do not add any other text. If there are none, reply with ' +
	'an empty message.';

const DECIDER_SYSTEM =
	'You verify candidate terms against a raw speech-to-text transcript. ' +
	'Keep a candidate only if the transcript gives evidence it was actually ' +
	'spoken - verbatim, inflected, or garbled/transliterated by the ' +
	'recognizer. Drop every candidate the transcript gives no evidence for. ' +
	'Reply with the kept candidates only, one per line, spelled exactly as ' +
	'given, with no other text.';

const SENTENCE_SYSTEM_PREFIX =
	'You write one natural sentence that will be used as a speech ' +
	"recognizer's context prompt. Write the sentence in ";

const SENTENCE_SYSTEM_SUFFIX =
	'. Describe the topic and weave in all the given terms spelled exactly ' +
	'as provided, keeping English terms and acronyms in their canonical ' +
	'English spelling. The terms are listed in ascending order of ' +
	'importance; place the later (more important) ones toward the end of ' +
	'the sentence. Reply with the sentence only - no preamble, no quotes.';

/** A best-effort agent runner: returns the reply, or null when the call failed. */
type AgentRunner = (
	label: string,
	system: string,
	user: string,
	maxTokens: number,
) => Promise<string | null>;

/**
 * Builds the prompt-bias sentence for prompt-biased engines. Only the suffix of
 * the terms that fits the Whisper prompt window can ever reach the engine (the
 * window physically bounds it, whatever the representation), so the sentence
 * agent is asked to weave in - and is checked against - exactly those fitting
 * terms, never the full list that overruns the window: checking against the
 * whole list would reject every sentence once the terms outnumber the window
 * (the common case in a term-dense meeting) and waste the call. The agent's
 * sentence is accepted only when it fits the window and kept every fitting term
 * (a dropped or re-spelled one loses that bias, since prompt-biased engines see
 * only this sentence); otherwise it falls back to the deterministic
 * exact-spelling assembly. When only the topic fits, that topic is already a
 * natural sentence, so it is used directly without spending a sentence call.
 * @param topic - Topic sentence in the audio's language ('' for none)
 * @param keyterms - Mined terms, most valuable first
 * @param language - Detected language, for the sentence-agent language clause
 * @param agent - The pipeline's best-effort agent runner
 * @returns A within-window bias sentence, or '' when nothing fits
 */
async function buildBiasSentence(
	topic: string,
	keyterms: readonly string[],
	language: string | undefined,
	agent: AgentRunner,
): Promise<string> {
	// Whisper weights the last tokens of its prompt most, so order the terms
	// with the most valuable last, then keep only the suffix that fits.
	const termsAscending = [...keyterms].reverse();
	const fit = fitPromptWithinWindow(topic, termsAscending);
	if (!fit.prompt || fit.terms.length === 0) {
		// Nothing fits, or only the topic does (already a natural sentence).
		return fit.prompt;
	}

	const builtRaw = await agent(
		'sentence',
		SENTENCE_SYSTEM_PREFIX +
			languageClause(language) +
			SENTENCE_SYSTEM_SUFFIX,
		`Topic: ${topic || '(unknown)'}\n\nTerms in ascending order of importance:\n${fit.terms.join('\n')}`,
		CONTEXT_SENTENCE_ANSWER_TOKENS,
	);

	const built = firstLine(builtRaw ?? '');
	const accepted =
		Boolean(built) &&
		withinPromptWindow(built) &&
		sentenceRetainsTerms(built, fit.terms);
	return accepted ? built : fit.prompt;
}

/**
 * The output limit of one agent call: room for the answer and for reasoning
 * before it, within what the engine is set to write. Never less than the
 * answer itself, which is all an agent asked for before it was given that room.
 * @param settings - The run's settings
 * @param answerTokens - Tokens the answer may take
 */
function agentMaxTokens(
	settings: AudioRecorderSettings,
	answerTokens: number,
): number {
	const engineLimit = vendorMaxTokens(
		settings,
		jobVendorId(settings, LlmJobId.ContextAgents),
	);

	return Math.max(
		answerTokens,
		Math.min(answerTokens + CONTEXT_REASONING_TOKENS, engineLimit),
	);
}

/**
 * Runs the multi-agent context pipeline over the first pass's transcript: name,
 * jargon, and acronym extraction, code-level and LLM deciders against
 * over-correction, and the keyterm list, plus - only for prompt-biased engines
 * (see {@link ContextPipelineOptions.buildPromptSentence}) - a topic sentence
 * and the woven bias sentence. Sequential LLM calls pinned to temperature 0:
 * three to four for a keyword-biased engine (names, jargon, acronyms, and the
 * decider when there are candidates), four to six for a prompt-biased one (the
 * topic and sentence agents on top).
 *
 * Best-effort by construction: a failed agent degrades its own stage, and a
 * pipeline that finds nothing to bias returns null so the caller keeps the
 * single-pass transcript. Only cancellation escapes as an error
 * ({@link ContextGenerationCancelledError}).
 * @param baseline - The first (draft) pass's transcript
 * @param llm - The configured LLM provider the agents run on
 * @param options - Settings to price by, plus language, glossary,
 *   prompt-sentence, and cancellation options
 * @returns The generated context, or null when there is nothing to bias
 */
export async function generateContext(
	baseline: Transcript,
	llm: LlmProvider,
	options: ContextPipelineOptions,
): Promise<GeneratedContext | null> {
	const sample = condenseTranscript(baseline, CONTEXT_SAMPLE_MAX_CHARS);
	if (!sample.trim()) {
		return null;
	}

	const throwIfCancelled = (): void => {
		if (options.token?.isCancelled()) {
			throw new ContextGenerationCancelledError();
		}
	};

	// The agents run on one engine, so an outage met by one is met by all.
	const retryBudget = new RetryBudget();

	/**
	 * One best-effort agent call: null means the call itself failed (so the
	 * stage can distinguish "errored" from "found nothing" and degrade
	 * accordingly), while cancellation always escapes.
	 */
	const agent = async (
		label: string,
		system: string,
		user: string,
		answerTokens: number,
	): Promise<string | null> => {
		throwIfCancelled();
		try {
			// Every agent call goes through the accounted step, so their spend
			// reaches the session total instead of being invisible after the run.
			return await runLlmStep({
				step: LlmJobId.ContextAgents,
				llm,
				prompt: { system, user },
				maxTokens: agentMaxTokens(options.settings, answerTokens),
				options: {
					temperature: CONTEXT_AGENT_TEMPERATURE,
					skipReasoning: true,
				},
				settings: options.settings,
				durationSeconds: options.durationSeconds ?? null,
				costSink: options.costSink,
				signal: options.token?.signal,
				retryObserver: options.retryObserver,
				retryBudget,
			});
		} catch (error) {
			// A cancel is not a failed agent. The probe above fires only
			// between calls, so the abort of the call in flight arrives here,
			// and reporting it as a provider failure both misled the log and
			// let the run walk on to the next agent before it stopped.
			throwIfCancelled();
			console.warn(
				`${PLUGIN_LOG_PREFIX} Advanced context agent "${label}" failed; continuing without it.`,
				error,
			);
			return null;
		}
	};

	const buildPromptSentence = options.buildPromptSentence ?? true;

	// The name and jargon extractors run first: two consecutive failures mean
	// the LLM itself is unreachable (bad key, network), so stop before burning
	// timeouts on the rest of the team.
	const namesRaw = await agent(
		'names',
		NAMES_SYSTEM,
		sample,
		CONTEXT_LIST_ANSWER_TOKENS,
	);
	const jargonRaw = await agent(
		'jargon',
		JARGON_SYSTEM,
		sample,
		CONTEXT_LIST_ANSWER_TOKENS,
	);

	if (namesRaw === null && jargonRaw === null) {
		return null;
	}

	const acronymsRaw = await agent(
		'acronyms',
		ACRONYMS_SYSTEM,
		sample,
		CONTEXT_LIST_ANSWER_TOKENS,
	);

	// Verify against the same condensed sample the agents read, not the whole
	// transcript: an agent can only faithfully list terms from what it saw, and
	// bounding the corpus keeps the fuzzy sliding-window match off the main
	// thread for a long recording (the sample is capped at
	// CONTEXT_SAMPLE_MAX_CHARS).
	const textWords = tokenizeWords(sample);
	const names = filterHeardTerms(
		parseTermList(namesRaw ?? ''),
		textWords,
		NAME_MATCH_THRESHOLD,
	);
	const jargon = filterHeardTerms(
		parseTermList(jargonRaw ?? ''),
		textWords,
		JARGON_MATCH_THRESHOLD,
	);

	// Acronyms and glossary terms cannot be verified in code - the draft
	// holds their garbled form, not their canonical spelling - so the decider
	// agent vets them against the draft instead.
	const unverified = dedupeTerms([
		...parseTermList(acronymsRaw ?? ''),
		...(options.glossary ?? []),
	]);
	let vetted = unverified;

	if (unverified.length > 0) {
		const decidedRaw = await agent(
			'decider',
			DECIDER_SYSTEM,
			`Transcript:\n${sample}\n\nCandidates:\n${unverified.join('\n')}`,
			CONTEXT_LIST_ANSWER_TOKENS,
		);
		if (decidedRaw !== null) {
			vetted = intersectTerms(unverified, parseTermList(decidedRaw));
		}
		// A failed decider keeps the candidates: losing the acronyms - the
		// mode's main payoff - costs more than the over-correction risk the
		// length safeguard already bounds.
	}

	const acronymCandidates = new Set(
		parseTermList(acronymsRaw ?? '').map((term) => term.toLowerCase()),
	);
	const acronyms = vetted
		.filter((term) => acronymCandidates.has(term.toLowerCase()))
		.slice(0, CONTEXT_MAX_TERMS_PER_CATEGORY);
	const glossaryKept = vetted
		.filter((term) => !acronymCandidates.has(term.toLowerCase()))
		.slice(0, CONTEXT_MAX_TERMS_PER_CATEGORY);

	// Most valuable first: canonical acronyms (the draft's worst errors),
	// then the user's curated glossary, names, and jargon. A keyword-biased
	// engine that trims the list drops the least valuable end.
	const keyterms = dedupeTerms([
		...acronyms,
		...glossaryKept,
		...names,
		...jargon,
	]);

	// The topic and the woven sentence bias only prompt-biased engines; a
	// keyword-biased engine (Deepgram) reads the keyterm list alone, so skip
	// both agents rather than pay for output it would discard.
	let topic = '';
	let promptSentence = '';

	if (buildPromptSentence) {
		const topicRaw = await agent(
			'topic',
			TOPIC_SYSTEM + languageClause(options.language) + '.',
			sample,
			CONTEXT_TOPIC_ANSWER_TOKENS,
		);

		topic = firstLine(topicRaw ?? '');
		promptSentence = await buildBiasSentence(
			topic,
			keyterms,
			options.language,
			agent,
		);
	}

	// Nothing to bias: no keyterms for a keyword engine, and no prompt sentence
	// (nor a topic that yielded one) for a prompt engine.
	if (keyterms.length === 0 && !promptSentence) {
		return null;
	}

	return { topic, names, jargon, acronyms, promptSentence, keyterms };
}
