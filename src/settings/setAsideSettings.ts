/**
 * What the user is told about settings found in the plugin folder that may be
 * somebody else's.
 *
 * Settings decide where recordings and transcripts are sent, whose account
 * they are sent to, and which command runs on this computer. Whoever answers
 * has to see those values first, and apart from the words of the plugin,
 * because whoever made the file can write sentences into them.
 * @module settings/setAsideSettings
 */

import { ACCOUNTS } from '../providers/providers';
import { DEFAULT_SETTINGS, type AudioRecorderSettings } from './settingsSchema';
import { mergeSettings } from './settingsSerialization';

const INTRODUCTION =
	'The plugin folder holds settings that were not saved by this installation. They can be yours, or come with a vault somebody else made.';

const ADVICE =
	'Import them only if you trust them. Otherwise the plugin starts with the default settings, and the found ones stay in data.json.bak in the plugin folder.';

/**
 * Words the question whether found settings are to be imported.
 * @param found - The settings as they are stored
 * @returns The content of the dialog, every value in an element of its own
 * @throws When a field of the settings is not of the type it has to be
 */
export function setAsideSettingsMessage(
	found: Partial<AudioRecorderSettings>,
): DocumentFragment {
	const settings = mergeSettings(found);
	refuseDamagedFields(settings);

	return createFragment((fragment) => {
		fragment.createEl('p', { text: INTRODUCTION });

		const list = fragment.createEl('ul');
		for (const [text, values] of factsOf(settings)) {
			if (values.length > 0) {
				const item = list.createEl('li', { text });
				for (const value of values) {
					item.append(
						' ',
						createEl('code', {
							cls: 'aar-found-setting',
							text: value,
						}),
					);
				}
			}
		}

		fragment.createEl('p', { text: ADVICE });
	});
}

/**
 * Refuses settings with a field whose type is not the one its default has.
 * Completing settings copies most fields as they are, and whatever reads such a
 * field fails later, when the settings are already in use.
 * @param settings - The found settings, completed
 * @throws When there is such a field
 */
function refuseDamagedFields(settings: AudioRecorderSettings): void {
	for (const [name, standard] of Object.entries(DEFAULT_SETTINGS)) {
		const value: unknown = settings[name as keyof AudioRecorderSettings];
		if (kindOf(value) !== kindOf(standard)) {
			throw new TypeError(`${name} is ${kindOf(value)}`);
		}
	}
}

/** The type of a value, with null and arrays told from other objects. */
function kindOf(value: unknown): string {
	if (value === null) {
		return 'null';
	}
	return Array.isArray(value) ? 'array' : typeof value;
}

/**
 * What the settings would do that the user has to know of.
 * @param settings - The found settings, completed
 * @returns Each fact in the plugin's words, with the values it is about
 */
function factsOf(settings: AudioRecorderSettings): [string, string[]][] {
	const accounts = Object.values(ACCOUNTS);

	const addresses = accounts
		.filter(
			(account) => account.baseUrl(settings) !== account.defaultBaseUrl,
		)
		.map((account) => account.baseUrl(settings));

	const keys = accounts
		.filter((account) => account.apiKey(settings) !== '')
		.map((account) => account.keyFieldName);

	// With a shell as the program, the model file is the script it runs.
	const command =
		settings.localWhisperBinaryPath === ''
			? []
			: [
					settings.localWhisperBinaryPath,
					settings.localWhisperModelPath,
					settings.localWhisperExtraArgs,
				];

	const facts: [string, string[]][] = [
		['They send audio, text and API keys to:', [...new Set(addresses)]],
		[
			'They bring their own keys, so recordings go to the accounts of:',
			keys,
		],
		['They run this program:', command],
	];

	return facts.map(([text, values]) => [
		text,
		values.filter((value) => value !== ''),
	]);
}
