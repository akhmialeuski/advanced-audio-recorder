/**
 * What the user is told about settings found in the plugin folder that may be
 * somebody else's.
 *
 * Settings decide where recordings and transcripts are sent, whose account
 * they are sent to, and which command runs on this computer. Whoever answers
 * has to see those values first.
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
	const keys = Object.values(ACCOUNTS)
		.filter((account) => account.apiKey(settings) !== '')
		.map((account) => account.keyFieldName);
	// With a shell as the program, the model file is the script it runs.
	const command = [
		settings.localWhisperBinaryPath,
		settings.localWhisperModelPath,
		settings.localWhisperExtraArgs,
	]
		.filter((part) => part !== '')
		.join(' ');

	return [
		'The plugin folder holds settings that were not saved by this installation. They can be yours, or come with a vault somebody else made.',
		addresses.length > 0 &&
			`They send audio, text and API keys to: ${[...new Set(addresses)].join(', ')}.`,
		keys.length > 0 &&
			`They bring their own keys, so recordings go to the accounts of: ${keys.join(', ')}.`,
		settings.localWhisperBinaryPath !== '' &&
			`They run this program: ${command}.`,
		'Import them only if you trust them. Otherwise the plugin starts with the default settings, and the found ones stay in data.json.bak in the plugin folder.',
	]
		.filter((part) => part !== false)
		.join(' ');
}
