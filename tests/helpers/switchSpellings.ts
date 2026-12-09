/**
 * Every way a run reads a switch on, and off: each word cliArgs accepts, as
 * written and in two other cases, since a switch is matched without regard
 * to case. Read from cliArgs, so a word added there is tested everywhere a
 * switch is read.
 * @module tests/helpers/switchSpellings
 */

import { OFF_WORDS, ON_WORDS } from 'src/obsidian/cliArgs';

/**
 * A word as written, in capitals, and with only its first letter a capital.
 * @param words - The words a switch accepts
 */
function spellings(words: ReadonlySet<string>): string[] {
	return [...words].flatMap((word) => [
		word,
		word.toUpperCase(),
		word.charAt(0).toUpperCase() + word.slice(1),
	]);
}

/** Every spelling a run reads a switch on with. */
export const ON_SPELLINGS: readonly string[] = spellings(ON_WORDS);

/** Every spelling a run reads a switch off with. */
export const OFF_SPELLINGS: readonly string[] = spellings(OFF_WORDS);
