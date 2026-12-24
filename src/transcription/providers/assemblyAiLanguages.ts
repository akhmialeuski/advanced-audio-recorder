/**
 * How AssemblyAI is told the language of a recording, or its languages.
 *
 * The fields exclude one another: `language_code` names one language,
 * `language_codes` several the model then switches between, and
 * `language_detection` lets it choose one, optionally among those expected.
 * See https://www.assemblyai.com/docs/pre-recorded-audio/select-the-speech-model
 * @module transcription/providers/assemblyAiLanguages
 */

import { spokenLanguage } from './languageCodes';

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

/** The regional codes the endpoint knows, by their usual spelling. */
const REGIONAL_CODES: ReadonlyMap<string, string> = new Map([
	['en-au', 'en_au'],
	['en-gb', 'en_uk'],
	['en-uk', 'en_uk'],
	['en-us', 'en_us'],
	['de-ch', 'de_ch'],
]);

/** The languages of the flagship. Any other one needs Universal-2. */
const FLAGSHIP_LANGUAGES: ReadonlySet<string> = new Set(
	(
		'en es fr de it pt af ar yue ca da nl et fi gl he hi ja ko zh mr no nn ' +
		'fa ro ru sv tr ur vi xh zu'
	).split(' '),
);

/**
 * The language a code names, as the model lists it. Cantonese is a language of
 * its own on the flagship alone: Universal-2 knows one Chinese, `zh`.
 * @param model - The model the settings select
 * @param code - The code as typed
 */
function modelLanguage(model: string, code: string): string {
	const language = spokenLanguage(code);
	return language === 'yue' && isAssemblyAiUniversal2(model)
		? 'zh'
		: language;
}

/**
 * A code as the endpoint spells it: a region it does not list is left out,
 * because it refuses `pl_pl` where it knows `pl`.
 * @param model - The model the settings select
 * @param code - The code as typed
 */
function assemblyAiCode(model: string, code: string): string {
	return (
		REGIONAL_CODES.get(code.trim().toLowerCase().replace('_', '-')) ??
		modelLanguage(model, code)
	);
}

/** The languages of a list of codes, each once and without its region. */
function withoutRegions(model: string, codes: readonly string[]): string[] {
	return [...new Set(codes.map((code) => modelLanguage(model, code)))];
}

/**
 * Whether the model can switch between these languages. Universal-2 does so
 * only between English and one other.
 * @param model - The model the settings select
 * @param codes - The languages of the recording
 */
export function assemblyAiSwitchesBetween(
	model: string,
	codes: readonly string[],
): boolean {
	const languages = withoutRegions(model, codes);
	return isAssemblyAiUniversal2(model)
		? languages.length === 2 && languages.includes('en')
		: languages.every((language) => FLAGSHIP_LANGUAGES.has(language));
}

/**
 * The language fields of a job. A list the model cannot switch between is
 * given as the languages to expect, so detection picks one of them, on
 * Universal-2 when the flagship does not cover it.
 * @param model - The model the settings select
 * @param language - The one language of the recording, when it is known
 * @param languages - Its languages, when several are configured
 */
export function assemblyAiLanguageFields(
	model: string,
	language: string | undefined,
	languages: readonly string[] | undefined,
): Record<string, unknown> {
	const expected = withoutRegions(model, languages ?? []);
	if (expected.length > 1) {
		return assemblyAiSwitchesBetween(model, expected)
			? { language_codes: expected }
			: {
					language_detection: true,
					language_detection_options: {
						expected_languages: expected,
					},
				};
	}

	return language
		? { language_code: assemblyAiCode(model, language) }
		: { language_detection: true };
}
