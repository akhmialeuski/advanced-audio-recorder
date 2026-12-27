/**
 * A setting of a few whole numbers, stepped with minus and plus.
 *
 * Obsidian 1.16.2 has a control for it, which a phone can work without its
 * keyboard. The published typings do not list it yet, and an app that does not
 * know the type draws a row with no control at all, so both facts are kept in
 * this module.
 * @module obsidian/stepperControl
 */

import { requireApiVersion } from 'obsidian';
import type { SettingControl } from 'obsidian';

/** The number control, which the stepper shares its declaration with. */
type NumberControl = Extract<SettingControl, { type: 'number' }>;

/** The first app that has the control. */
const STEPPER_SINCE = '1.16.2';

/**
 * Declares a number as a stepper, or as a number field in an app without one.
 *
 * It is for a range a person walks in a few presses, as the stepper takes no
 * typed value. A wide range stays a number field.
 * @param control - The setting's key and its bounds
 */
export function stepperControl(
	control: Omit<NumberControl, 'type'>,
): NumberControl {
	const type = requireApiVersion(STEPPER_SINCE) ? 'stepper' : 'number';

	return { ...control, type: type as 'number' };
}
