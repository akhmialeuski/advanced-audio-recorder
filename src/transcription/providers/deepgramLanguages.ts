/**
 * How Deepgram is told the language of a recording, or its languages.
 * @module transcription/providers/deepgramLanguages
 */

import { primaryLanguage } from './languageCodes';
import type { TranscribeOptions } from './TranscriptionProvider';

/** The Nova-3 ids of the general model, the one that takes language hints. */
const GENERAL_NOVA_3 = /^nova-3(-general)?$/i;

/**
 * The languages of Nova-3's multilingual mode, which are also the ones it
 * takes as a hint. It transcribes no other, and the endpoint refuses the whole
 * request over a hint it does not know. Nova-3 knows more languages than
 * these, Urdu for one, but only as the single language of a request.
 * See https://developers.deepgram.com/docs/nova-3-language-prompting
 */
const HINTED_LANGUAGES: ReadonlySet<string> = new Set(
	(
		'af ar be bn bs bg ca zh hr cs da nl en et fi fr gl de el gu he hi hu ' +
		'id it ja kn ko lv lt mk ms mr no fa pl pt ro ru sr sk sl es sv tl ta ' +
		'te th tr uk vi xh zu'
	).split(' '),
);

/**
 * Whether a model writes each language of a recording as spoken and takes
 * hints about which to expect. Nova-2 and the medical Nova-3 switch only
 * between a few languages and take no hints, so a list would be lost on them.
 * @param model - A Deepgram model id
 */
export function deepgramReadsLanguageList(model: string): boolean {
	return GENERAL_NOVA_3.test(model.trim());
}

/**
 * Whether the model's multilingual mode transcribes all of these languages.
 * @param model - A Deepgram model id
 * @param languages - The languages of the recording
 */
export function deepgramCoversLanguages(
	model: string,
	languages: readonly string[],
): boolean {
	return (
		deepgramReadsLanguageList(model) &&
		languages.every((code) => HINTED_LANGUAGES.has(primaryLanguage(code)))
	);
}

/**
 * What a request says about the language of the recording: the languages it
 * switches between, the one it is in, or that it is to be detected.
 * @param options - The language of the run, or its languages when the model
 *   covers all of them, see {@link deepgramCoversLanguages}
 * @returns The query parameters, in order
 */
export function deepgramLanguageParams({
	language,
	languages,
}: Pick<TranscribeOptions, 'language' | 'languages'>): [
	name: string,
	value: string,
][] {
	if (languages) {
		return [
			['language', 'multi'],
			...languages.map((code): [string, string] => [
				'language_hint',
				code,
			]),
		];
	}

	return [language ? ['language', language] : ['detect_language', 'true']];
}
