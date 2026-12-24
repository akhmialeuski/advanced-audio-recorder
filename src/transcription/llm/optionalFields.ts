/**
 * The one rule for a request field an endpoint may refuse.
 *
 * Which model takes a sampling temperature or a reasoning effort moves with
 * every release, an alias can be pointed at another model, and a Base URL can
 * name any compatible server. So a field the plugin can do without is sent
 * where it is expected to work, a 400 or 422 that names it drops it, and the refusal
 * is remembered. Every LLM client goes through here rather than keeping a rule
 * of its own: when each had one, a refused temperature was renegotiated on the
 * Anthropic client and failed the call on the OpenAI one.
 * @module transcription/llm/optionalFields
 */

import { isRecord } from '../../utils/objects';
import { HttpError } from '../httpClient';

/** A part of a request body the request also works without. */
export interface OptionalField {
	/**
	 * The names a refusal may call the field by. The first identifies it in
	 * the memory of refusals. The wording of a refusal is not documented, so
	 * the body key belongs here beside the name of the value under it.
	 */
	readonly names: readonly [string, ...string[]];
	/**
	 * What a failure says when the endpoint took the field and then rejected
	 * the answer it generated. That is about one answer, so the call is made
	 * again without the field and the next call still carries it.
	 */
	readonly failedAnswerNames?: readonly string[];
	/** What the field adds to the request body. */
	readonly fragment: Readonly<Record<string, unknown>>;
}

/**
 * The statuses an endpoint refuses a parameter with: 400, and the 422 of a
 * server that validates the body first, as Mistral's and FastAPI ones do.
 */
const REFUSAL_STATUSES: ReadonlySet<number> = new Set([400, 422]);

/** Where a refusal names a parameter, and how much of its text the name is. */
interface NamedAt {
	readonly position: number;
	readonly length: number;
}

/**
 * Where a failure names a parameter as the reason for it, or undefined when it
 * is no such refusal. Of two names at one place the longer is the one meant:
 * `output_config.format` is not a refusal of all of `output_config`.
 *
 * Narrow on purpose: a refusal naming the very field just sent. Anything else - a
 * bad key, a rate limit, a model that does not exist - is the caller's answer
 * and is raised as it came, rather than retried in a shape that would fail the
 * same way.
 * @param error - The failure the request threw
 * @param names - The names the parameter goes by
 */
function namedInRefusal(
	error: unknown,
	names: readonly string[],
): NamedAt | undefined {
	if (!(error instanceof HttpError) || !REFUSAL_STATUSES.has(error.status)) {
		return undefined;
	}

	const message = error.message.toLowerCase();
	return names
		.map((name) => ({
			position: message.indexOf(name.toLowerCase()),
			length: name.length,
		}))
		.filter(({ position }) => position >= 0)
		.sort(byPlaceNamed)[0];
}

/** Orders names by where a refusal has them, the longer first at one place. */
function byPlaceNamed(a: NamedAt, b: NamedAt): number {
	return a.position - b.position || b.length - a.length;
}

/**
 * Whether a failure is the endpoint saying it does not take this parameter.
 * @param error - The failure the request threw
 * @param name - The parameter name that request carried
 */
export function refusesParam(error: unknown, name: string): boolean {
	return namedInRefusal(error, [name]) !== undefined;
}

/**
 * The field a failure refuses. A refusal may mention a second field to explain
 * itself, as in "temperature is not supported with this reasoning effort", so
 * the one named first is taken as the one refused.
 * @param error - The failure the request threw
 * @param fields - The optional fields that request carried
 */
function refusedField(
	error: unknown,
	fields: readonly OptionalField[],
): OptionalField | undefined {
	return fields
		.flatMap((field) => {
			const named = namedInRefusal(error, field.names);
			return named ? [{ field, ...named }] : [];
		})
		.sort(byPlaceNamed)[0]?.field;
}

/**
 * The field whose answer the endpoint generated and rejected, if that is what
 * the failure says.
 * @param error - The failure the request threw
 * @param fields - The optional fields that request carried
 */
function failedAnswerField(
	error: unknown,
	fields: readonly OptionalField[],
): OptionalField | undefined {
	return fields.find(
		({ failedAnswerNames = [] }) =>
			namedInRefusal(error, failedAnswerNames) !== undefined,
	);
}

/**
 * The fragments of several fields as one. Two fields may live under one body
 * key, as Anthropic's effort and answer format do under `output_config`, so
 * objects under the same key are joined rather than the last one kept.
 * @param fields - The fields a request carries
 */
function joinedFragment(
	fields: readonly OptionalField[],
): Record<string, unknown> {
	const joined: Record<string, unknown> = {};
	for (const [key, value] of fields.flatMap(({ fragment }) =>
		Object.entries(fragment),
	)) {
		const present = joined[key];
		joined[key] =
			isRecord(present) && isRecord(value)
				? { ...present, ...value }
				: value;
	}
	return joined;
}

/**
 * Sends requests with their optional fields, and remembers the refused ones.
 *
 * What an endpoint takes is a fact about the endpoint and not about the call,
 * so a client keeps one of these for its lifetime: the advanced two-pass mode
 * drives six agent calls through one client, and asking anew on each would pay
 * the refused request six times over. An answer the endpoint generated and
 * rejected says nothing about the endpoint, so it is forgotten with the call.
 */
export class OptionalFieldNegotiator {
	private readonly refused = new Set<string>();

	/**
	 * Sends a request, again without a field each time one is refused.
	 * @param fields - The optional fields this call would like to send
	 * @param send - Sends the request with the given addition to its body
	 * @returns What the request answered
	 */
	async send<T>(
		fields: readonly OptionalField[],
		send: (fragment: Record<string, unknown>) => Promise<T>,
	): Promise<T> {
		const dropped = new Set<string>();

		// Each field can be refused at most once, so the last attempt is the
		// one that carries none of the fields still in question.
		for (;;) {
			const sent = fields.filter(
				({ names: [id] }) => !this.refused.has(id) && !dropped.has(id),
			);

			try {
				return await send(joinedFragment(sent));
			} catch (error) {
				const failed = failedAnswerField(error, sent);
				const refused = failed ?? refusedField(error, sent);
				if (!refused) {
					throw error;
				}

				(failed ? dropped : this.refused).add(refused.names[0]);
			}
		}
	}
}
