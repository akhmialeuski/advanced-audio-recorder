/**
 * How a generated answer ended, in one vocabulary for every vendor.
 *
 * Each wire format names its stops differently and adds new ones, and a stop
 * nobody mapped hands the caller half an answer that reads as the whole of it.
 * Each format therefore has one table from its own names to these, and a name
 * no table knows counts as {@link AnswerEnding.Complete}: a new name for an
 * ordinary stop must not make every answer of a vendor fail.
 * @module transcription/answerEnding
 */

/** How a generated answer ended. */
export const AnswerEnding = {
	/** The model finished on its own. */
	Complete: 'complete',
	/** Cut at the output token limit the request carried. */
	OutputLimit: 'outputLimit',
	/**
	 * Cut because prompt and answer together filled the model's context
	 * window. Apart from the output limit because raising that limit, the
	 * advice the other one gives, cannot help here.
	 */
	ContextWindow: 'contextWindow',
	/**
	 * Cut at the most the service writes in one request. Apart from the output
	 * limit because no setting of the user raises it.
	 */
	RequestLimit: 'requestLimit',
	/** Declined by the model or withheld by a content filter. */
	Refused: 'refused',
	/** Broken off by the service, so asking again may work. */
	Interrupted: 'interrupted',
	/**
	 * Given up because the model could not fit its answer to the schema the
	 * request carried. The same request without the schema may work.
	 */
	SchemaUnmet: 'schemaUnmet',
} as const;

/** How a generated answer ended (derived from {@link AnswerEnding}). */
export type AnswerEnding = (typeof AnswerEnding)[keyof typeof AnswerEnding];
