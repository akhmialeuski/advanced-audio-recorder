/**
 * A property of loading the settings: every start of the app writes and reads
 * them again, so what one load settled, the next one has to leave alone.
 * @module tests/integration/settingsMerge.properties.test
 */

import * as fc from 'fast-check';
import { LLM_PROVIDER_IDS, TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { PlatformKind } from 'src/platform/platformKind';
import { PROFILE_KINDS } from 'src/settings/profileKinds';
import {
	DEFAULT_SETTINGS,
	type AudioRecorderSettingsInput,
} from 'src/settings/settingsSchema';
import {
	mergeSettings,
	serializeSettings,
} from 'src/settings/settingsSerialization';
import { expectForAll } from '../helpers/property';

/**
 * Values a stored field can hold: the shipped one, or any other of its type.
 * @param shipped - The default of the field
 * @returns The values
 */
function fieldValues(shipped: unknown): fc.Arbitrary<unknown> {
	const scalars = {
		boolean: fc.boolean(),
		number: fc.integer({ min: -1, max: 1000 }),
		string: fc.string(),
	};
	return fc.oneof(
		fc.constant(shipped),
		scalars[typeof shipped as keyof typeof scalars],
	);
}

/**
 * The flat fields, which a file may hold in any combination. The links to
 * secrets are left out: a linked key is kept out of the file on purpose and
 * comes from the keychain, not from the load.
 */
const flatFields = Object.fromEntries(
	Object.entries(DEFAULT_SETTINGS)
		.filter(
			([key, value]) =>
				['boolean', 'number', 'string'].includes(typeof value) &&
				!key.endsWith('ApiKeySecret'),
		)
		.map(([key, value]) => [key, fieldValues(value)]),
);
const text = fc.string();
const id = fc.constantFrom('', 'a', 'b', 'c');
const llmVendor = fc.constantFrom(...Object.values(LLM_PROVIDER_IDS), 'gone');

/** The fields whose value decides what a load does with others. */
const steeringFields = {
	transcriptionProvider: fc.constantFrom(
		...Object.values(TRANSCRIPTION_PROVIDER_IDS),
		'gone',
	),
	llmProvider: llmVendor,
	advancedLlmProvider: llmVendor,
	chaptersLlmProvider: llmVendor,
	profiles: fc.array(
		fc.record({
			id,
			kind: fc.constantFrom(
				...PROFILE_KINDS.map((kind) => kind.id),
				'gone',
			),
			name: text,
			body: text,
		}),
		{ maxLength: 4 },
	),
	selectedProfileIds: fc.dictionary(
		fc.constantFrom(...PROFILE_KINDS.map((kind) => kind.id)),
		id,
	),
	llmApiKey: text,
	transcriptionDictionary: text,
	transcriptionDictionaryProfiles: fc.array(
		fc.record({ id, name: text, terms: text }),
		{ maxLength: 3 },
	),
};

const stored = fc.record(
	{ ...flatFields, ...steeringFields },
	{ requiredKeys: [] },
) as fc.Arbitrary<AudioRecorderSettingsInput>;

describe('loading the settings', () => {
	it.each(Object.values(PlatformKind))(
		'changes nothing the second time on %s',
		(platform) => {
			expectForAll(stored, (file) => {
				const first = mergeSettings(file, platform);
				const written = JSON.parse(
					JSON.stringify(serializeSettings(first, platform)),
				) as AudioRecorderSettingsInput;

				expect(mergeSettings(written, platform)).toEqual(first);
			});
		},
	);
});
