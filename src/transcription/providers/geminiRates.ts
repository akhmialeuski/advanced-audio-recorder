/**
 * Gemini's published rates, in the one table both registries derive from.
 *
 * The same model is billed on two paths: as a transcription engine, where the
 * audio the request carries is priced apart from its text, and as a
 * post-processing vendor, where every input token is text. That is two shapes
 * of the same fact, and while each registry held its own copy the two drifted
 * silently - a model added to one appeared in the other at no rate at all, and
 * the only symptom was a wrong number in the spending counter.
 *
 * The transcription shape is the wider of the two, so it is the one stored, and
 * the text shape is derived from it. Adding a model means adding a row here.
 * @module transcription/providers/geminiRates
 */

/**
 * A token-billed rate: USD per million audio-input, text-input, and output
 * tokens.
 */
export interface TokenRate {
	audioInput: number;
	textInput: number;
	output: number;
}

/** A text-billed rate: USD per million input and output tokens. */
export interface TextTokenRate {
	input: number;
	output: number;
}

/**
 * Approximate Gemini rates by model-id fragment. On 2.5 Flash-Lite audio
 * input is billed higher than text input, so the two are kept apart; every
 * other model here bills all input modalities at one rate.
 *
 * 3.6 and 3.8 Flash are stored at the $1.50 / $7.50 Google charges from January
 * 1, 2027, twice their promotional rate until then, so an estimate made before
 * that date is an upper bound rather than half the bill.
 *
 * An id Google routes to another model is priced as the model that serves it,
 * because that is the rate it is billed at: `gemini-3.5-flash` as 3.6 Flash,
 * `gemini-3.7-flash` as 3.8 Flash and, since December 1, 2026,
 * `gemini-2.5-flash` as 3.5 Flash-Lite and `gemini-2.5-pro` as 3.8 Flash.
 */
export const GEMINI_TOKEN_RATES: readonly [string, TokenRate][] = [
	['gemini-4-carbon', { audioInput: 4, textInput: 4, output: 20 }],
	['gemini-4-argon', { audioInput: 4, textInput: 4, output: 20 }],
	['gemini-4-neon', { audioInput: 3, textInput: 3, output: 15 }],
	['gemini-helium', { audioInput: 1.5, textInput: 1.5, output: 7.5 }],
	['gemini-4-hydrogen', { audioInput: 1.5, textInput: 1.5, output: 7.5 }],
	['gemini-3.8-flash', { audioInput: 1.5, textInput: 1.5, output: 7.5 }],
	['gemini-3.7-flash', { audioInput: 1.5, textInput: 1.5, output: 7.5 }],
	['gemini-3.6-flash', { audioInput: 1.5, textInput: 1.5, output: 7.5 }],
	['gemini-3.5-flash', { audioInput: 1.5, textInput: 1.5, output: 7.5 }],
	['gemini-3.5-flash-lite', { audioInput: 0.3, textInput: 0.3, output: 2.5 }],
	['gemini-2.5-flash-lite', { audioInput: 0.3, textInput: 0.1, output: 0.4 }],
	['gemini-2.5-flash', { audioInput: 0.3, textInput: 0.3, output: 2.5 }],
	['gemini-2.5-pro', { audioInput: 1.5, textInput: 1.5, output: 7.5 }],
];

/**
 * The same rates seen by the post-processing side, where the whole prompt is
 * text: the text-input rate applies to every input token, and the output rate
 * is unchanged.
 */
export const GEMINI_TEXT_TOKEN_RATES: readonly [string, TextTokenRate][] =
	GEMINI_TOKEN_RATES.map(([model, rate]): [string, TextTokenRate] => [
		model,
		{ input: rate.textInput, output: rate.output },
	]);
