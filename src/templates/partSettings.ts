/**
 * The settings a part of a note template takes, declared once.
 *
 * A setting is read in two places: the check of the template as it is typed,
 * and the run that writes the note. When each place judged a value its own
 * way, the two disagreed: the run quietly ignored `folded="true"`, a quoted
 * `max` or a quoted `separate`, while the check said nothing, and each fix
 * covered one setting at a time. Both places now go through this module: the
 * check reports a value its setting does not accept, and the run keeps only
 * the values the check accepts, so neither can let through what the other
 * refuses, for every setting at once.
 * @module templates/partSettings
 */

/** What a setting holds. */
export type SettingKind =
	/** Text in quotes. */
	| { readonly kind: 'text' }
	/** `true` or `false`, without quotes. */
	| { readonly kind: 'boolean' }
	/** A whole number above zero, without quotes. */
	| { readonly kind: 'count' }
	/** One of a closed set of words, in quotes. */
	| { readonly kind: 'choice'; readonly values: readonly string[] };

/** One setting a part takes. */
export type PartSetting = SettingKind & {
	/** Its name, as a template writes it. */
	readonly name: string;
};

/**
 * A text setting.
 * @param name - The setting's name
 */
export function textSetting(name: string): PartSetting {
	return { name, kind: 'text' };
}

/**
 * A true-or-false setting.
 * @param name - The setting's name
 */
export function booleanSetting(name: string): PartSetting {
	return { name, kind: 'boolean' };
}

/**
 * A whole-number setting above zero.
 * @param name - The setting's name
 */
export function countSetting(name: string): PartSetting {
	return { name, kind: 'count' };
}

/**
 * A setting that is one of a closed set of words.
 * @param name - The setting's name
 * @param values - The words it accepts
 */
export function choiceSetting(
	name: string,
	values: readonly string[],
): PartSetting {
	return { name, kind: 'choice', values };
}

/**
 * Words joined for a sentence: `a, b or c`.
 * @param words - The words
 */
export function orList(words: readonly string[]): string {
	return words.join(', ').replace(/, ([^,]*)$/, ' or $1');
}

/**
 * Whether a value is one the setting accepts.
 * @param setting - The setting
 * @param value - The value, as a literal of the template or of a run
 */
export function accepts(setting: PartSetting, value: unknown): boolean {
	switch (setting.kind) {
		case 'text':
			return typeof value === 'string';
		case 'boolean':
			return typeof value === 'boolean';
		case 'count':
			return (
				typeof value === 'number' &&
				Number.isInteger(value) &&
				value > 0
			);
		case 'choice':
			return setting.values.includes(value as string);
	}
}

/**
 * What a setting needs, after the part's name, for a value it refuses.
 * @param setting - The setting
 */
export function settingNeed(setting: PartSetting): string {
	const { name } = setting;
	switch (setting.kind) {
		case 'text':
			return `needs ${name} to be text in quotes, e.g. ${name}="...".`;
		case 'boolean':
			return `needs ${name} to be true or false, without quotes.`;
		case 'count':
			return `needs ${name} to be a whole number, e.g. ${name}=5.`;
		case 'choice':
			return `needs ${name} to be ${orList(setting.values)}.`;
	}
}

/**
 * The values of the settings a part takes that each setting accepts, by
 * name. A setting it does not take, or a value its setting refuses, is left
 * out, so the run reads only what the check lets through.
 * @param settings - The settings the part takes
 * @param given - The settings as the template gave them
 */
export function acceptedSettings(
	settings: readonly PartSetting[],
	given: Readonly<Record<string, unknown>>,
): Record<string, unknown> {
	return Object.fromEntries(
		settings
			.filter(
				(setting) =>
					setting.name in given &&
					accepts(setting, given[setting.name]),
			)
			.map((setting) => [setting.name, given[setting.name]]),
	);
}
