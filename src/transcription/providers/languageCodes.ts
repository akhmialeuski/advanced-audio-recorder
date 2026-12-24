/**
 * The spelling of language codes, which each engine has its own habits about.
 * @module transcription/providers/languageCodes
 */

/** The region of a code with what stands before it: `en-GB`, `en_uk`. */
const REGION = /[-_].*$/;

/**
 * The language a code names, without its region: `en` for `en-GB`, `en_uk`
 * and ` EN `.
 * @param code - A language code as typed or as an engine reports it, if any
 * @returns The language, or an empty text for no code
 */
export function primaryLanguage(code: string | undefined): string {
	return (code ?? '').trim().toLowerCase().replace(REGION, '');
}

/**
 * The language a code names, as {@link primaryLanguage}, except that `zh-HK`
 * is Cantonese, `yue`, and not the Chinese that `zh` names.
 * @param code - A language code as typed or as an engine reports it, if any
 * @returns The language, or an empty text for no code
 */
export function spokenLanguage(code: string | undefined): string {
	return /^zh[-_]hk$/i.test((code ?? '').trim())
		? 'yue'
		: primaryLanguage(code);
}

/**
 * How many languages a list of codes names. Two regions of one language are
 * one.
 * @param codes - The codes as typed
 * @returns The number of different languages
 */
export function languageCount(codes: readonly string[]): number {
	return new Set(codes.map(spokenLanguage)).size;
}
