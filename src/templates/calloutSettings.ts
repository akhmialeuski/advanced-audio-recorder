/**
 * Writing what a template asks for in a callout of its own.
 *
 * A part and `{{transcript}}` take the same three settings for it:
 * `callout="quote"` names the callout's type, `callout=true` takes a note,
 * and `title` and `folded` shape it. They are declared here once, read here
 * once and checked here once, so the two can never take them differently.
 * A part of the callout format is a callout already and takes `title` and
 * `folded` as its own settings instead.
 * @module templates/calloutSettings
 */

import { renderCallout } from './partRenderers';
import {
	type PartSetting,
	acceptedSettings,
	booleanSetting,
	textOrBooleanSetting,
	textSetting,
} from './partSettings';

/** The settings that put what a call writes in a callout. */
export const CALLOUT_SETTINGS: readonly PartSetting[] = [
	textOrBooleanSetting('callout'),
	textSetting('title'),
	booleanSetting('folded'),
];

/** The settings that shape the callout, and mean nothing without one. */
const CALLOUT_SHAPE: readonly string[] = ['title', 'folded'];

/**
 * Text in a callout when the settings ask for one, as it is otherwise. Only
 * the values the check accepts are read, as for every setting.
 * @param text - What goes in the callout
 * @param given - The call's settings as the template gave them
 */
export function inCallout(
	text: string,
	given: Readonly<Record<string, unknown>>,
): string {
	const settings = acceptedSettings(CALLOUT_SETTINGS, given);
	const callout = settings['callout'];
	if (callout === undefined || callout === false) {
		return text;
	}
	return renderCallout(text, {
		options: {
			type: typeof callout === 'string' ? callout : 'note',
			title: settings['title'],
			folded: settings['folded'],
		},
	});
}

/**
 * What is wrong with shaping a callout a call does not ask for: `title` or
 * `folded` without `callout`. Each message follows the call's name.
 * @param given - The names of the settings the call gives
 */
export function calloutShapeProblems(given: ReadonlySet<string>): string[] {
	if (given.has('callout')) {
		return [];
	}
	return CALLOUT_SHAPE.filter((name) => given.has(name)).map(
		(name) =>
			`has ${name} but no callout; add callout="quote" or leave ${name} out.`,
	);
}
