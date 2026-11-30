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
	/** Text in quotes, or `true` or `false` without quotes. */
	| { readonly kind: 'textOrBoolean' }
	/**
	 * `true` or `false`, or a Markdown heading level from 1 to
	 * {@link MAX_HEADING_LEVEL}, without quotes.
	 */
	| { readonly kind: 'headingLevel' }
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
 * A setting that is text, or true or false: `callout="quote"` names the
 * callout, `callout=true` asks for the plain one.
 * @param name - The setting's name
 */
export function textOrBooleanSetting(name: string): PartSetting {
	return { name, kind: 'textOrBoolean' };
}

/** The deepest heading Markdown has. */
export const MAX_HEADING_LEVEL = 6;

/**
 * A setting that is true or false, or the level of a heading: `chapters=true`
 * takes the default level, `chapters=2` names one.
 * @param name - The setting's name
 */
export function headingLevelSetting(name: string): PartSetting {
	return { name, kind: 'headingLevel' };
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

/** Whether a value is of each kind but a choice, which names its values. */
const HOLDS: Readonly<
	Record<Exclude<SettingKind['kind'], 'choice'>, (value: unknown) => boolean>
> = {
	text: (value) => typeof value === 'string',
	boolean: (value) => typeof value === 'boolean',
	textOrBoolean: (value) =>
		typeof value === 'string' || typeof value === 'boolean',
	count: (value) =>
		typeof value === 'number' && Number.isInteger(value) && value > 0,
	headingLevel: (value) =>
		typeof value === 'boolean' ||
		(typeof value === 'number' &&
			Number.isInteger(value) &&
			value >= 1 &&
			value <= MAX_HEADING_LEVEL),
};

/**
 * Whether a value is one the setting accepts.
 * @param setting - The setting
 * @param value - The value, as a literal of the template or of a run
 */
export function accepts(setting: PartSetting, value: unknown): boolean {
	return setting.kind === 'choice'
		? setting.values.includes(value as string)
		: HOLDS[setting.kind](value);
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
		case 'textOrBoolean':
			return `needs ${name} to be text in quotes, or true or false without quotes.`;
		case 'count':
			return `needs ${name} to be a whole number, e.g. ${name}=5.`;
		case 'headingLevel':
			return `needs ${name} to be true, false or a heading level from 1 to ${String(MAX_HEADING_LEVEL)}, without quotes.`;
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

/**
 * The settings given a value they refuse, among the literal settings of a
 * call: the one judgement the checks of parts and of the transcript make. A
 * setting given as an expression, undefined here, is left to the run.
 * @param settings - The settings the call takes
 * @param given - The call's settings written as literals, by name
 */
export function refusedSettings(
	settings: readonly PartSetting[],
	given: Readonly<Record<string, unknown>>,
): PartSetting[] {
	return settings.filter(
		(setting) =>
			given[setting.name] !== undefined &&
			!accepts(setting, given[setting.name]),
	);
}
