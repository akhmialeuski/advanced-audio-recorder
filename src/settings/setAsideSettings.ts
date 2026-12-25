/**
 * What the user is told about settings that were in the plugin folder before
 * the plugin was installed.
 *
 * Settings decide where recordings and transcripts are sent, with the keys of
 * this vault, and which program runs on this computer. Whoever answers has to
 * see those values first.
 * @module settings/setAsideSettings
 */

import { ACCOUNTS } from '../providers/providers';
import type { AudioRecorderSettings } from './settingsSchema';
import { mergeSettings } from './settingsSerialization';

/**
 * Words the question whether found settings are to be imported.
 * @param found - The settings as they are stored
 * @returns The text of the dialog
 */
export function setAsideSettingsMessage(
	found: Partial<AudioRecorderSettings>,
): string {
	const settings = mergeSettings(found);
	const addresses = Object.values(ACCOUNTS)
		.filter(
			(account) => account.baseUrl(settings) !== account.defaultBaseUrl,
		)
		.map((account) => account.baseUrl(settings))
		.filter((address) => address !== '');
	const program = settings.localWhisperBinaryPath;

	return [
		'The plugin folder held settings before the plugin was installed. They can be yours, or come with a vault somebody else made.',
		addresses.length > 0 &&
			`They send audio, text and API keys to: ${[...new Set(addresses)].join(', ')}.`,
		program !== '' && `They run this program: ${program}.`,
		'Import them only if you trust them. Otherwise the plugin starts with the default settings, and the found ones stay in data.json.bak in the plugin folder.',
	]
		.filter((part) => part !== false)
		.join(' ');
}
