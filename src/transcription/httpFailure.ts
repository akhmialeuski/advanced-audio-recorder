/**
 * What a failed HTTP response means to the run: the guidance the user reads,
 * whether sending the same request again could succeed, and how long to wait
 * before it. One reading of the status, the headers and the whole body, so the
 * three answers cannot disagree.
 * @module transcription/httpFailure
 */

import { MS_PER_SECOND } from '../constants';
import { isRecord } from '../utils/objects';

/** Bad request, the status some endpoints also refuse a rate limit with. */
const HTTP_BAD_REQUEST = 400;

/** Authentication failed (bad or missing key). */
const HTTP_UNAUTHORIZED = 401;

/** Payment required - always a billing/quota problem. */
const HTTP_PAYMENT_REQUIRED = 402;

/** Forbidden (the key lacks access). */
const HTTP_FORBIDDEN = 403;

/** Too many requests (rate limited). */
const HTTP_TOO_MANY_REQUESTS = 429;

/** Refused for legal reasons, such as the caller's country. */
const HTTP_LEGAL_REASONS = 451;

/** Lowest 5xx server-error status. */
const HTTP_SERVER_ERROR_MIN = 500;

/**
 * Statuses whose body says why the account or the request was refused. On any
 * other one the words come from somewhere else: the page of a gateway links to
 * its billing, and a 422 can echo the transcript it was sent.
 */
const WORDED_REFUSALS: ReadonlySet<number> = new Set([
	HTTP_BAD_REQUEST,
	HTTP_UNAUTHORIZED,
	HTTP_FORBIDDEN,
	HTTP_TOO_MANY_REQUESTS,
	HTTP_LEGAL_REASONS,
]);

/** Header the pause before the next attempt travels in, by RFC 9110. */
const RETRY_AFTER_HEADER = 'retry-after';

/** Header OpenAI's services state the same pause in, exact to a millisecond. */
const RETRY_AFTER_MS_HEADER = 'retry-after-ms';

/**
 * Header a vendor states its own retry decision in. Anthropic documents it:
 * see https://platform.claude.com/docs/en/api/errors
 */
const SHOULD_RETRY_HEADER = 'x-should-retry';

/** Type of the Google error detail that names the wait. */
const GOOGLE_RETRY_INFO = 'google.rpc.RetryInfo';

/** Type of the Google error detail that names the exceeded quotas. */
const GOOGLE_QUOTA_FAILURE = 'google.rpc.QuotaFailure';

/**
 * What the id of a Gemini quota counted per day contains, as in
 * `GenerateRequestsPerDayPerProjectPerModel-FreeTier`. Google sends a
 * `retryDelay` of a second with it all the same, and the quota is back only
 * the next day.
 */
const GOOGLE_DAILY_QUOTA = 'PerDay';

/**
 * Body substrings that only a spent account or a reached spend limit sends.
 *
 * Kept apart from {@link BILLING_WORDS}, because these decide on their own:
 * OpenAI and Anthropic send most of them on a 429, some under the same error
 * type as an ordinary rate limit.
 */
const SPENT_ACCOUNT_MARKERS = [
	// OpenAI: https://developers.openai.com/api/docs/guides/error-codes
	'insufficient_quota',
	'credit_balance_exhausted',
	'spend_limit_exceeded',
	'usage_limit_exceeded',
	// Anthropic: the tier's cap by its code, and a limit the user set, whose
	// 400 has only its message.
	// https://platform.claude.com/docs/en/api/rate-limits
	'enforced_spend_limit_reached',
	'reached your specified api usage limits',
	'reached your specified workspace api usage limits',
	'credit balance',
	// Deepgram
	'insufficient_credits',
	'insufficient credits',
	// Gemini
	'prepayment credits are depleted',
	'monthly spending cap',
];

/**
 * Words that point at the account when nothing says it is a rate limit.
 *
 * Weak evidence, because a rate limit is worded with them too: Gemini's
 * per-minute limit reads "You exceeded your current quota, please check your
 * plan and billing details", and Groq's links to its billing page.
 */
const BILLING_WORDS = ['quota', 'billing'];

/** Body substrings that name a rate limit, whatever else the body says. */
const RATE_LIMIT_MARKERS = [
	'rate limit',
	'rate_limit',
	'too many requests',
	// Cerebras: "Tokens per minute limit exceeded", under the code
	// `token_quota_exceeded`.
	'per minute limit',
	// Google's status for every quota, per minute or per day.
	'resource_exhausted',
];

/**
 * How a provider words one request larger than the whole limit per minute.
 * OpenAI sends it as a 429, Groq as a 413.
 */
const OVERSIZED_REQUEST = 'request too large';

/**
 * Body substrings that signal the service does not serve the caller's country.
 *
 * A refusal no key, no model, and no retry can fix, and one the provider states
 * plainly while the status code does not: Gemini answers 400 with
 * `FAILED_PRECONDITION` and "User location is not supported for the API use",
 * which reads as a malformed request unless the body is looked at.
 */
const REGION_BODY_MARKERS = [
	// Gemini's own wording is "User location is not supported for the API use",
	// which this shorter fragment already covers: the match is a substring test,
	// so a longer phrase beside it could never be the one that fires.
	'location is not supported',
	'country, region, or territory not supported',
	'unsupported_country_region_territory',
];

/** The parts of a failed response the decision is read from. */
export interface FailedResponse {
	readonly status: number;
	readonly headers: Record<string, string>;
	/** The whole body: an excerpt loses the details behind a long message. */
	readonly text: string;
}

/** What one HTTP failure is, as far as the run is concerned. */
export interface HttpFailure {
	/** Human-readable guidance, or '' when none applies. */
	readonly hint: string;
	/** Whether sending the same request again could succeed. */
	readonly retryable: boolean;
	/** The pause the provider asked for, when it named one. */
	readonly retryAfterMs?: number | undefined;
}

/** What the status and the body alone say about a failure. */
type FailureKind = Pick<HttpFailure, 'hint' | 'retryable'>;

/**
 * Decides what a failure is: what to tell the user, whether the run should try
 * the same request again, and after how long.
 *
 * The answers come from the same branches on purpose. The plugin already
 * recognised a rate limit well enough to advise waiting and retrying; deciding
 * separately whether to retry would be a second reading of the same response,
 * free to disagree with the first. So the branch that says "wait a moment and
 * try again" is the branch that says the run may.
 *
 * A provider that says not to retry is taken at its word. One that says to
 * retry changes nothing: what is left out here is a bad key, a spent account
 * or a malformed request, which fail the same way every time.
 * @param response - The non-2xx response
 */
export function classifyHttpFailure(response: FailedResponse): HttpFailure {
	const details = googleErrorDetails(response.text);
	const { hint, retryable } = failureKind(response, details);
	return {
		hint,
		retryable:
			retryable &&
			readHeader(response.headers, SHOULD_RETRY_HEADER)?.trim() !==
				'false',
		retryAfterMs:
			headerWaitMs(response.headers) ?? googleRetryDelayMs(details),
	};
}

/**
 * Whether the refusal is a rate limit, which passes.
 *
 * One request larger than the whole limit per minute never passes, however long
 * the run waits, whether it is refused with a 413 or a 429. On a bad request
 * the wording alone tells a rate limit.
 * @param status - The response status
 * @param lower - The body of a {@link WORDED_REFUSALS} status, lowercased
 */
function isRateLimit(status: number, lower: string): boolean {
	return (
		(status === HTTP_TOO_MANY_REQUESTS &&
			!lower.includes(OVERSIZED_REQUEST)) ||
		(status === HTTP_BAD_REQUEST && includesAny(lower, RATE_LIMIT_MARKERS))
	);
}

/**
 * Names the failure from its status and body.
 *
 * The hint is provider-neutral: it matches OpenAI `insufficient_quota`,
 * Anthropic "credit balance is too low", and Deepgram `INSUFFICIENT_CREDITS`
 * alike.
 * @param response - The non-2xx response
 * @param details - The Google error details of its body, if any
 */
function failureKind(
	{ status, text }: FailedResponse,
	details: readonly Record<string, unknown>[],
): FailureKind {
	const lower = WORDED_REFUSALS.has(status) ? text.toLowerCase() : '';

	// Before the billing and auth branches: a region refusal arrives on a
	// status those branches would otherwise claim, and it is neither.
	if (includesAny(lower, REGION_BODY_MARKERS)) {
		// Two ways out, and the second is the one a user in a blocked country
		// already relies on: the same page holds the endpoint, so a request can
		// be sent somewhere that does serve them.
		return {
			hint:
				'This provider does not serve your region. Under Engines, either ' +
				'pick a different engine for this job, or point this one at an ' +
				'endpoint that serves you via its Base URL.',
			retryable: false,
		};
	}

	// A quota that ran out arrives shaped like a rate limit and is fixed by
	// nothing a retry can do, so this branch stands ahead of that one.
	if (isSpent(status, lower, details)) {
		return {
			hint:
				'Out of API quota or credit. Check the provider plan and billing ' +
				'details - a chat subscription (e.g. ChatGPT Plus) does not include ' +
				'API credit.',
			retryable: false,
		};
	}

	if (status === HTTP_UNAUTHORIZED || status === HTTP_FORBIDDEN) {
		return {
			hint:
				'Authentication failed. Check that the API key is correct and ' +
				'authorized for this provider.',
			retryable: false,
		};
	}

	if (isRateLimit(status, lower)) {
		return {
			hint: 'Rate limit reached. Wait a moment and try again.',
			retryable: true,
		};
	}

	if (status >= HTTP_SERVER_ERROR_MIN) {
		return {
			hint: 'The provider had a server error. Try again shortly.',
			retryable: true,
		};
	}

	return { hint: '', retryable: false };
}

/**
 * Whether the credit or the quota behind the key is used up for longer than a
 * run can wait.
 * @param status - HTTP status code
 * @param lower - The body of a {@link WORDED_REFUSALS} status, lowercased
 * @param details - The Google error details of the body, if any
 */
function isSpent(
	status: number,
	lower: string,
	details: readonly Record<string, unknown>[],
): boolean {
	return (
		status === HTTP_PAYMENT_REQUIRED ||
		namesDailyQuota(details) ||
		includesAny(lower, SPENT_ACCOUNT_MARKERS) ||
		(includesAny(lower, BILLING_WORDS) &&
			!includesAny(lower, RATE_LIMIT_MARKERS))
	);
}

/** Whether a text contains at least one of the markers. */
function includesAny(text: string, markers: readonly string[]): boolean {
	return markers.some((marker) => text.includes(marker));
}

/**
 * The machine-readable details a Google API puts beside its message, empty for
 * any other body. See https://google.aip.dev/193
 * @param body - The response body
 */
function googleErrorDetails(body: string): Record<string, unknown>[] {
	let parsed: unknown;
	try {
		parsed = JSON.parse(body);
	} catch {
		return [];
	}
	// Gemini's OpenAI-compatible endpoint wraps the same envelope in a list.
	const envelope: unknown = Array.isArray(parsed) ? parsed[0] : parsed;
	const error = isRecord(envelope) ? envelope.error : undefined;
	return isRecord(error) ? records(error.details) : [];
}

/** The records of a value that should be a list of them. */
function records(value: unknown): Record<string, unknown>[] {
	return Array.isArray(value) ? value.filter(isRecord) : [];
}

/**
 * The details of one type.
 * @param details - The Google error details of a body
 * @param type - The type, without the host its `@type` starts with
 */
function detailsOfType(
	details: readonly Record<string, unknown>[],
	type: string,
): Record<string, unknown>[] {
	return details.filter(
		(detail) => detail['@type'] === `type.googleapis.com/${type}`,
	);
}

/**
 * Whether an exceeded Google quota is one counted per day.
 * @param details - The Google error details of a body
 */
function namesDailyQuota(details: readonly Record<string, unknown>[]): boolean {
	return detailsOfType(details, GOOGLE_QUOTA_FAILURE)
		.flatMap((failure) => records(failure.violations))
		.some(
			({ quotaId }) =>
				typeof quotaId === 'string' &&
				quotaId.includes(GOOGLE_DAILY_QUOTA),
		);
}

/**
 * The wait a Google error names in its body, which is the only place Gemini
 * states it: a protobuf duration in JSON, such as `"1s"` or `"31.5s"`.
 * @param details - The Google error details of a body
 * @returns The wait in milliseconds, or undefined when none is named
 */
function googleRetryDelayMs(
	details: readonly Record<string, unknown>[],
): number | undefined {
	const delay = detailsOfType(details, GOOGLE_RETRY_INFO)[0]?.retryDelay;
	const seconds =
		typeof delay === 'string'
			? Number(/^(\d+(?:\.\d+)?)s$/.exec(delay)?.[1])
			: Number.NaN;
	return seconds > 0 ? seconds * MS_PER_SECOND : undefined;
}

/**
 * Reads a header whatever case the server sent its name in.
 * @param headers - The response headers as they arrived
 * @param name - The header's name, in any case
 */
export function readHeader(
	headers: Record<string, string>,
	name: string,
): string | undefined {
	const lower = name.toLowerCase();
	return Object.entries(headers).find(
		([key]) => key.toLowerCase() === lower,
	)?.[1];
}

/**
 * The number a header holds, or undefined when it holds none above zero.
 * @param raw - The header's value
 */
function positiveNumber(raw: string | undefined): number | undefined {
	const value = Number(raw?.trim());
	return Number.isFinite(value) && value > 0 ? value : undefined;
}

/**
 * Reads the pause a provider asked for in its headers, in milliseconds.
 *
 * `retry-after-ms` is the exact one, and OpenAI's own clients read it first.
 * `Retry-After` stands in when it is missing or names no pause. That header
 * comes in two forms by specification: a whole number of seconds, or an HTTP
 * date to wait until. A date already in the past means the wait is over, which
 * is the same as having asked for nothing.
 * @param headers - The response headers as they arrived
 * @returns The requested pause, or undefined when none was named
 */
function headerWaitMs(headers: Record<string, string>): number | undefined {
	const exactMs = positiveNumber(readHeader(headers, RETRY_AFTER_MS_HEADER));
	if (exactMs !== undefined) {
		return exactMs;
	}

	const raw = readHeader(headers, RETRY_AFTER_HEADER);
	if (!raw) {
		return undefined;
	}

	const seconds = positiveNumber(raw);
	if (seconds !== undefined) {
		return seconds * MS_PER_SECOND;
	}

	const until = Date.parse(raw);
	if (Number.isNaN(until)) {
		return undefined;
	}

	const wait = until - Date.now();
	return wait > 0 ? wait : undefined;
}
