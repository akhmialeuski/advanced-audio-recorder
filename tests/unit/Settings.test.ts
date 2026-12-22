/**
 */

/**
 * Unit tests for Settings module.
 * @module tests/unit/Settings.test
 */

import {
	type AudioRecorderSettings,
	type AudioRecorderSettingsInput,
	DEFAULT_SETTINGS,
	type OutputMode,
	type TrackAudioSources,
	shippedProfiles,
} from 'src/settings/settingsSchema';
import {
	mergeSettings,
	mergeSettingsAsync,
	serializeSettings,
} from 'src/settings/settingsSerialization';
import type { Profile } from 'src/settings/profiles';
import {
	LANGUAGE_LESSON_CLEANUP_PROFILE_ID,
	LANGUAGE_LESSON_PRESET_ID,
	MODEL_SEED_GENERATION,
	LLM_PROVIDER_IDS,
	TRANSCRIPTION_PROVIDER_IDS,
} from 'src/constants';
import { fullyPopulatedSettings } from '../helpers/settingsFixtures';
import { partial } from '../helpers/doubles';
import { mediaDevice } from '../helpers/mediaMocks';

/** The dictionary profiles of a merged config, in stored order. */
function dictionaryProfiles(settings: AudioRecorderSettings): Profile[] {
	return settings.profiles.filter((profile) => profile.kind === 'dictionary');
}

describe('Settings', () => {
	describe('DEFAULT_SETTINGS', () => {
		it.each([
			{ key: 'recordingFormat', value: 'webm' },
			{ key: 'saveFolder', value: '' },
			{ key: 'saveNearActiveFile', value: false },
			{ key: 'activeFileSubfolder', value: '' },
			{ key: 'filePrefix', value: 'recording' },
			{
				key: 'fileNameTemplate',
				value: '{{prefix}}-{{source}}-{{timestamp}}',
			},
			{ key: 'startStopHotkey', value: '' },
			{ key: 'pauseHotkey', value: '' },
			{ key: 'resumeHotkey', value: '' },
			{ key: 'audioDeviceId', value: '' },
			{ key: 'sampleRate', value: 44100 },
			{ key: 'bitrate', value: 128000 },
			{ key: 'recordingChannels', value: 'source' },
			{ key: 'enableMultiTrack', value: false },
			{ key: 'maxTracks', value: 2 },
			{ key: 'outputMode', value: 'single' },
			{ key: 'useSourceNamesForTracks', value: true },
			{ key: 'debug', value: false },
			{ key: 'showReleaseNotes', value: true },
			// Nothing has been announced in a fresh config, which is what
			// keeps a first install from being greeted with the history.
			{ key: 'lastReleaseNotesVersion', value: '' },
			{ key: 'insertAtOriginalPosition', value: false },
			{ key: 'autoSplitEnabled', value: false },
			{ key: 'splitChunkMinutes', value: 15 },
			{ key: 'splitPartSuffix', value: 'part' },
			{ key: 'deleteSourceAfterSplit', value: false },
		] satisfies { key: keyof AudioRecorderSettings; value: unknown }[])(
			'defaults $key to $value',
			({ key, value }) => {
				expect(DEFAULT_SETTINGS[key]).toBe(value);
			},
		);

		it('starts with no track audio sources configured', () => {
			expect(DEFAULT_SETTINGS.trackAudioSources).toBeInstanceOf(Map);
			expect(DEFAULT_SETTINGS.trackAudioSources.size).toBe(0);
		});

		it('is a complete AudioRecorderSettings object', () => {
			const expectedKeys: (keyof AudioRecorderSettings)[] = [
				'recordingFormat',
				'saveFolder',
				'saveNearActiveFile',
				'activeFileSubfolder',
				'filePrefix',
				'fileNameTemplate',
				'startStopHotkey',
				'pauseHotkey',
				'resumeHotkey',
				'audioDeviceId',
				'sampleRate',
				'bitrate',
				'enableMultiTrack',
				'maxTracks',
				'outputMode',
				'useSourceNamesForTracks',
				'trackAudioSources',
				'debug',
				'insertAtOriginalPosition',
				'deleteSourceAfterConversion',
				'conversionLinkAction',
				'autoSplitEnabled',
				'splitChunkMinutes',
				'splitPartSuffix',
				'deleteSourceAfterSplit',
			];

			expectedKeys.forEach((key) => {
				expect(DEFAULT_SETTINGS).toHaveProperty(key);
			});
		});

		it.each([
			['chapterPrompt'],
			['llmCleanup'],
			['llmSummary'],
			['llmCustom'],
		] as const)('seeds one selected default %s profile', (kind) => {
			const profiles = DEFAULT_SETTINGS.profiles.filter(
				(profile) =>
					profile.kind === kind && profile.name === 'Default',
			);
			expect(profiles).toHaveLength(1);
			expect(profiles[0]?.name).toBe('Default');
			expect(profiles[0]?.body.length).toBeGreaterThan(0);
			// The selection points at the seeded profile so the prompt applies
			// out of the box, and the id is a stable literal (not a uuid).
			expect(DEFAULT_SETTINGS.selectedProfileIds[kind]).toBe(
				profiles[0]?.id,
			);
		});

		it('seeds no glossary and no roster, which only a user can write', () => {
			expect(
				DEFAULT_SETTINGS.profiles.filter(
					(profile) =>
						profile.kind === 'dictionary' ||
						profile.kind === 'participants',
				),
			).toEqual([]);
			expect(DEFAULT_SETTINGS.selectedProfileIds.dictionary).toBe('');
			expect(DEFAULT_SETTINGS.selectedProfileIds.participants).toBe('');
		});

		it('ships the language lesson cleanup profile beside the default, not in use', () => {
			const lesson = DEFAULT_SETTINGS.profiles.find(
				(profile) => profile.id === LANGUAGE_LESSON_CLEANUP_PROFILE_ID,
			);
			expect(lesson).toMatchObject({
				kind: 'llmCleanup',
				name: 'Language lesson',
			});
			// The prompt names no language: which ones a lesson holds is the
			// transcript's to say.
			expect(lesson?.body).not.toMatch(/Polish|Ukrainian|Belarusian/);
			expect(DEFAULT_SETTINGS.selectedProfileIds.llmCleanup).not.toBe(
				LANGUAGE_LESSON_CLEANUP_PROFILE_ID,
			);
			expect(DEFAULT_SETTINGS.shippedProfileIds).toEqual(
				shippedProfiles().map((profile) => profile.id),
			);
		});

		// DeepSeek reasons before it answers and counts that against the
		// limit, so it starts at the vendor's own default for that mode.
		it('starts DeepSeek at 64000 output tokens and every other engine at 4096', () => {
			expect(DEFAULT_SETTINGS).toMatchObject({
				llmDeepSeekMaxTokens: 64000,
				llmOpenAiMaxTokens: 4096,
				llmAnthropicMaxTokens: 4096,
				geminiMaxTokens: 4096,
				llmMistralMaxTokens: 4096,
			});
		});

		it('ships the language lesson preset, which names no language and is not in use', () => {
			const preset = DEFAULT_SETTINGS.profiles.find(
				(profile) => profile.id === LANGUAGE_LESSON_PRESET_ID,
			);

			expect(preset).toMatchObject({
				kind: 'runPreset',
				name: 'Language lesson',
				body: 'engine: gemini\ndiarize: on\npostprocess: on\ntask: cleanup\ncleanup: Language lesson',
			});
			expect(DEFAULT_SETTINGS.selectedProfileIds.runPreset).toBe('');
		});
	});

	describe('profiles shipped after the first release', () => {
		const lessonIn = (settings: AudioRecorderSettings): Profile[] =>
			settings.profiles.filter(
				(profile) => profile.id === LANGUAGE_LESSON_CLEANUP_PROFILE_ID,
			);
		const storedProfile: Profile = {
			id: 'mine',
			kind: 'llmCleanup',
			name: 'Interviews',
			body: 'Keep the questions.',
		};

		it('gives a config saved before the profile existed one copy of it', () => {
			const merged = mergeSettings({ profiles: [storedProfile] });

			expect(lessonIn(merged)).toHaveLength(1);
			expect(merged.profiles[0]).toEqual(storedProfile);
			expect(merged.shippedProfileIds).toEqual(
				shippedProfiles().map((profile) => profile.id),
			);
		});

		it('gives an install that already holds the cleanup profile the preset, once', () => {
			const merged = mergeSettings({
				profiles: [storedProfile],
				shippedProfileIds: [LANGUAGE_LESSON_CLEANUP_PROFILE_ID],
			});

			expect(
				merged.profiles.filter(
					(profile) => profile.id === LANGUAGE_LESSON_PRESET_ID,
				),
			).toHaveLength(1);
			expect(mergeSettings(merged).profiles).toHaveLength(
				merged.profiles.length,
			);
		});

		it('does not bring back a shipped profile the user deleted', () => {
			const merged = mergeSettings({
				profiles: [storedProfile],
				shippedProfileIds: [LANGUAGE_LESSON_CLEANUP_PROFILE_ID],
			});

			expect(lessonIn(merged)).toEqual([]);
		});

		it('gives an install that predates the note templates each preset once', () => {
			const edited: Profile = {
				id: 'shipped-llm-template-daily-sync',
				kind: 'llmTemplate',
				name: 'Daily sync',
				body: 'My own sync.',
			};
			const merged = mergeSettings({
				profiles: [storedProfile, edited],
				shippedProfileIds: [
					LANGUAGE_LESSON_CLEANUP_PROFILE_ID,
					'shipped-llm-template-daily-sync',
				],
			});
			const ids = merged.profiles.map((profile) => profile.id);

			// The one the user edited is kept as it is, the lesson profile
			// they deleted stays deleted, and the rest arrive.
			expect(merged.profiles).toContainEqual(edited);
			expect(ids).not.toContain(LANGUAGE_LESSON_CLEANUP_PROFILE_ID);
			expect(ids).toEqual(
				expect.arrayContaining([
					'shipped-llm-custom-action-items',
					'shipped-llm-template-architecture',
					'shipped-llm-template-lecture',
					'shipped-llm-template-interview',
					'shipped-llm-template-one-on-one',
				]),
			);
			expect(merged.selectedProfileIds.llmTemplate).toBe('');
		});

		it('does not bring back a preset the user deleted on the next load', () => {
			const first = mergeSettings({ profiles: [storedProfile] });
			const kept = first.profiles.filter(
				(profile) => profile.id !== 'shipped-llm-template-lecture',
			);

			const next = mergeSettings({
				profiles: kept,
				shippedProfileIds: first.shippedProfileIds,
			});

			expect(next.profiles.map((profile) => profile.id)).not.toContain(
				'shipped-llm-template-lecture',
			);
		});

		it('starts a fresh install with exactly one copy', () => {
			expect(lessonIn(mergeSettings({}))).toHaveLength(1);
		});

		it('numbers the name when the user already holds it', () => {
			const merged = mergeSettings({
				profiles: [{ ...storedProfile, name: 'Language lesson' }],
			});

			expect(lessonIn(merged).map((profile) => profile.name)).toEqual([
				'Language lesson 2',
			]);
		});
	});

	describe('mergeSettings', () => {
		// The shipped preset is completed on load, so its text is the one
		// field that grows; everything else is the defaults.
		const withoutPresetText = (
			from: AudioRecorderSettings,
		): AudioRecorderSettings => ({
			...from,
			profiles: from.profiles.map((profile) => ({
				...profile,
				body: profile.kind === 'runPreset' ? '' : profile.body,
			})),
		});

		it('returns the defaults for an install with nothing stored', () => {
			expect(withoutPresetText(mergeSettings(null))).toEqual(
				withoutPresetText(DEFAULT_SETTINGS),
			);
		});

		it('returns the defaults, on the engine of its time, for an empty stored file', () => {
			expect(withoutPresetText(mergeSettings({}))).toEqual({
				...withoutPresetText(DEFAULT_SETTINGS),
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
				quickNoteTranscriptionProvider:
					TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
			});
		});

		describe('the transcription engine of a new install and of a stored file', () => {
			const { DEEPGRAM, GEMINI, WHISPER_API } =
				TRANSCRIPTION_PROVIDER_IDS;

			it.each([
				{ name: 'nothing stored', stored: null, engine: DEEPGRAM },
				{ name: 'an empty object', stored: {}, engine: WHISPER_API },
				{
					// Written before the engine was a setting of its own, or
					// saved with only what the user changed.
					name: 'a file that names no engine',
					stored: {
						transcriptionEnabled: true,
						whisperApiKey: 'sk-1',
						whisperApiModel: 'whisper-1',
					},
					engine: WHISPER_API,
				},
				{
					name: 'a file that names the Whisper API',
					stored: { transcriptionProvider: WHISPER_API },
					engine: WHISPER_API,
				},
				{
					name: 'a file that names another engine',
					stored: { transcriptionProvider: GEMINI },
					engine: GEMINI,
				},
			] satisfies {
				name: string;
				stored: AudioRecorderSettingsInput | null;
				engine: string;
			}[])('runs $name on $engine', ({ stored, engine }) => {
				const merged = mergeSettings(stored);

				expect(merged.transcriptionProvider).toBe(engine);
				expect(merged.quickNoteTranscriptionProvider).toBe(engine);
			});

			it('keeps the recordings on the Whisper API when only quick notes name an engine', () => {
				const merged = mergeSettings({
					quickNoteTranscriptionProvider: GEMINI,
				});

				expect(merged.transcriptionProvider).toBe(WHISPER_API);
				expect(merged.quickNoteTranscriptionProvider).toBe(GEMINI);
			});

			it.each([
				{
					name: 'a stored file that names no engine',
					base: {},
					engine: WHISPER_API,
				},
				{
					name: 'a stored file that names one',
					base: { transcriptionProvider: GEMINI },
					engine: GEMINI,
				},
			])(
				'completes a preset that omits the engine with the one of $name',
				({ base, engine }) => {
					const merged = mergeSettings({
						...base,
						profiles: [
							{
								id: 'p',
								kind: 'runPreset' as const,
								name: 'P',
								body: 'diarize: on',
							},
						],
					});

					expect(
						merged.profiles.find(({ id }) => id === 'p')?.body,
					).toContain(`engine: ${engine}`);
				},
			);

			it('stores the engine of a new install, so the next load reads it back', () => {
				const stored = serializeSettings(mergeSettings(null));

				expect(mergeSettings(stored).transcriptionProvider).toBe(
					DEEPGRAM,
				);
			});
		});

		// A preset states its whole run. One stored before an option existed
		// left that option to the settings, so the run it made changed when
		// they did; on load it is given the option as its run has it today.
		describe('a preset stored before it stated every option', () => {
			const stored = {
				transcriptionEnabled: true,
				transcriptionProvider: 'deepgram' as const,
				transcriptionLanguage: 'de',
				transcriptDestination: 'both' as const,
				profiles: [
					{
						id: 'old',
						kind: 'runPreset' as const,
						name: 'Old',
						body: '# lessons\nengine: gemini\ndiarize: on',
					},
					{
						id: 'noted',
						kind: 'runPreset' as const,
						name: 'Noted',
						body: 'engine: gemini',
						sourcePath: 'Presets/Noted.md',
					},
				],
			};
			const bodyOf = (id: string): string =>
				mergeSettings(stored).profiles.find(
					(profile) => profile.id === id,
				)?.body ?? '';

			it('keeps its lines and states the rest as the settings have it', () => {
				const lines = bodyOf('old').split('\n');

				expect(lines.slice(0, 3)).toEqual([
					'# lessons',
					'engine: gemini',
					'diarize: on',
				]);
				expect(lines).toEqual(
					expect.arrayContaining([
						'language: de',
						'destination: both',
						`model: ${DEFAULT_SETTINGS.geminiModel}`,
						'words: off',
						'heading: ## Transcript',
					]),
				);
			});

			it('is completed the same way each time it loads', () => {
				const once = mergeSettings(stored);

				expect(mergeSettings(once).profiles).toEqual(once.profiles);
			});

			it('leaves a preset read from a note to the note', () => {
				expect(bodyOf('noted')).toBe('engine: gemini');
			});

			// A language stored before its row checked it is one a run now
			// refuses: written into the preset, it made a preset that read
			// before the upgrade refuse to read after it.
			it('leaves to the settings a language the run would refuse', () => {
				const body =
					mergeSettings({
						...stored,
						transcriptionLanguage: 'Polish',
					}).profiles.find((profile) => profile.id === 'old')?.body ??
					'';

				expect(body).not.toContain('language:');
				expect(body).toContain('destination: both');
			});

			it('does not write into the profiles the defaults hold', () => {
				mergeSettings({});

				expect(
					DEFAULT_SETTINGS.profiles.find(
						(profile) => profile.kind === 'runPreset',
					)?.body,
				).not.toContain('language:');
			});
		});

		it('overrides specific settings while keeping defaults', () => {
			const partial: Partial<AudioRecorderSettings> = {
				recordingFormat: 'ogg',
				sampleRate: 48000,
			};

			const result = mergeSettings(partial);

			expect(result.recordingFormat).toBe('ogg');
			expect(result.sampleRate).toBe(48000);
			expect(result.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
			expect(result.debug).toBe(DEFAULT_SETTINGS.debug);
		});

		it.each([
			{ name: 'source', stored: 'source', expected: 'source' },
			{ name: 'mono-left', stored: 'mono-left', expected: 'mono-left' },
			{
				name: 'mono-right',
				stored: 'mono-right',
				expected: 'mono-right',
			},
			{ name: 'mono-mix', stored: 'mono-mix', expected: 'mono-mix' },
			{
				name: 'an unknown mode, normalised',
				stored: 'stereo-wide',
				expected: 'source',
			},
			{
				name: 'an empty string, normalised',
				stored: '',
				expected: 'source',
			},
		])(
			'reads a stored channel mode of $name as $expected',
			({ stored, expected }) => {
				const result = mergeSettings({
					recordingChannels:
						stored as AudioRecorderSettings['recordingChannels'],
				});

				expect(result.recordingChannels).toBe(expected);
			},
		);

		it.each([
			{
				name: 'a known anchor',
				stored: 'bottom-left',
				expected: 'bottom-left',
			},
			{
				name: 'an unknown anchor, normalised',
				stored: 'middle',
				expected: 'top-center',
			},
			{
				name: 'a missing anchor',
				stored: undefined,
				expected: 'top-center',
			},
		])(
			'reads a stored banner position of $name as $expected',
			({ stored, expected }) => {
				const result = mergeSettings({
					mobileRecordingBannerPosition:
						stored as AudioRecorderSettings['mobileRecordingBannerPosition'],
				});

				expect(result.mobileRecordingBannerPosition).toBe(expected);
			},
		);

		it('merges track audio sources', () => {
			const trackSources: TrackAudioSources = new Map([
				[1, { deviceId: 'device-id-1', channelMode: 'source' }],
				[2, { deviceId: 'device-id-2', channelMode: 'source' }],
			]);

			const result = mergeSettings({ trackAudioSources: trackSources });

			expect(result.trackAudioSources.get(1)?.deviceId).toBe(
				'device-id-1',
			);
			expect(result.trackAudioSources.get(2)?.deviceId).toBe(
				'device-id-2',
			);
		});

		it('normalizes serialized track audio sources into a Map', () => {
			const result = mergeSettings({
				trackAudioSources: { 1: 'device-id-1', 2: 'device-id-2' },
			});

			expect(result.trackAudioSources).toBeInstanceOf(Map);
			expect(result.trackAudioSources.get(1)?.deviceId).toBe(
				'device-id-1',
			);
			expect(result.trackAudioSources.get(2)?.deviceId).toBe(
				'device-id-2',
			);
		});

		it('defaults legacy string track sources to the source channel mode', () => {
			const result = mergeSettings({
				trackAudioSources: { 1: 'device-id-1' },
			});

			expect(result.trackAudioSources.get(1)?.channelMode).toBe('source');
		});

		it('keeps a stored per-track channel mode', () => {
			const result = mergeSettings({
				trackAudioSources: {
					1: { deviceId: 'device-id-1', channelMode: 'mono-left' },
				},
			});

			expect(result.trackAudioSources.get(1)?.channelMode).toBe(
				'mono-left',
			);
		});

		it('normalizes a missing or invalid per-track channel mode', () => {
			const result = mergeSettings({
				trackAudioSources: {
					1: { deviceId: 'device-id-1' },
					2: { deviceId: 'device-id-2', channelMode: 'quad' },
				},
			});

			expect(result.trackAudioSources.get(1)?.channelMode).toBe('source');
			expect(result.trackAudioSources.get(2)?.channelMode).toBe('source');
		});

		it('normalizes channel modes of Map-form track sources', () => {
			// A Map built by pre-channel-mode plugin code lacks the field
			const legacyMap = partial<
				AudioRecorderSettings['trackAudioSources']
			>(new Map([[1, { deviceId: 'device-id-1' }]]));

			const result = mergeSettings({ trackAudioSources: legacyMap });

			expect(result.trackAudioSources.get(1)?.channelMode).toBe('source');
		});

		it('handles output mode changes', () => {
			const modes: OutputMode[] = ['single', 'multiple'];

			modes.forEach((mode) => {
				const result = mergeSettings({ outputMode: mode });
				expect(result.outputMode).toBe(mode);
			});
		});

		it('preserves all user settings when fully specified', () => {
			const fullSettings = fullyPopulatedSettings();

			const result = mergeSettings(fullSettings);

			// The flat device fields are platform-scoped now: they migrate
			// into the desktop branch and stay mirrored as the active values.
			expect(result).toEqual({
				...fullSettings,
				perPlatform: {
					desktop: {
						audioDeviceId: fullSettings.audioDeviceId,
						recordingChannels: fullSettings.recordingChannels,
						trackAudioSources: fullSettings.trackAudioSources,
					},
					mobile: {
						audioDeviceId: '',
						recordingChannels: 'source',
						trackAudioSources: new Map(),
					},
				},
			});
		});

		it('does not modify the default settings object', () => {
			const originalDefaults = { ...DEFAULT_SETTINGS };

			mergeSettings({ recordingFormat: 'wav' });

			expect(DEFAULT_SETTINGS).toEqual(originalDefaults);
		});

		it('migrates a legacy llmApiKey/llmModel onto the Anthropic vendor fields', () => {
			// Pre-rework data held one flat key and model for the stored provider.
			const legacy = partial<AudioRecorderSettingsInput>({
				llmProvider: LLM_PROVIDER_IDS.ANTHROPIC,
				chaptersLlmProvider: LLM_PROVIDER_IDS.ANTHROPIC,
				advancedLlmProvider: LLM_PROVIDER_IDS.ANTHROPIC,
				llmApiKey: 'ak-legacy',
				llmModel: 'claude-legacy',
			});

			const result = mergeSettings(legacy);

			expect(result.anthropicApiKey).toBe('ak-legacy');
			expect(result.llmAnthropicModel).toBe('claude-legacy');
			// The superseded flat fields must not linger in the merged object.
			const record = result as unknown as Record<string, unknown>;
			expect(record.llmApiKey).toBeUndefined();
			expect(record.llmModel).toBeUndefined();
		});

		it('maps a legacy OpenAI llmApiKey onto the shared Whisper/OpenAI key', () => {
			const result = mergeSettings({
				llmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
				llmApiKey: 'sk-legacy',
				llmModel: 'gpt-legacy',
			});

			expect(result.whisperApiKey).toBe('sk-legacy');
			expect(result.llmOpenAiModel).toBe('gpt-legacy');
		});

		it('does not overwrite a vendor key that is already set', () => {
			const result = mergeSettings({
				llmProvider: LLM_PROVIDER_IDS.GEMINI,
				geminiApiKey: 'gm-current',
				llmApiKey: 'gm-legacy',
			});

			expect(result.geminiApiKey).toBe('gm-current');
		});

		it('migrates a legacy single dictionary into one seeded General profile', () => {
			// Pre-profiles data held one flat dictionary string.
			const legacy = partial<AudioRecorderSettingsInput>({
				transcriptionDictionary: 'Foo\nBar',
			});

			const result = mergeSettings(legacy);

			const glossaries = dictionaryProfiles(result);
			expect(glossaries).toHaveLength(1);
			const profile = glossaries[0];
			expect(profile?.name).toBe('General');
			expect(profile?.body).toBe('Foo\nBar');
			expect(result.selectedProfileIds.dictionary).toBe(profile?.id);
			// The superseded flat field must not linger in the merged object.
			const record = result as unknown as Record<string, unknown>;
			expect(record.transcriptionDictionary).toBeUndefined();
		});

		it('does not seed a profile from an empty legacy dictionary', () => {
			const result = mergeSettings({
				transcriptionDictionary: '   \n\t',
			});

			expect(dictionaryProfiles(result)).toEqual([]);
			expect(result.selectedProfileIds.dictionary).toBe('');
		});

		it('leaves existing profiles untouched when a legacy dictionary is present', () => {
			const result = mergeSettings({
				transcriptionDictionary: 'Legacy',
				transcriptionDictionaryProfiles: [
					{ id: 'keep', name: 'Kept', terms: 'X' },
				],
				transcriptionDictionaryProfileId: 'keep',
			});

			expect(dictionaryProfiles(result)).toEqual([
				{ id: 'keep', kind: 'dictionary', name: 'Kept', body: 'X' },
			]);
			expect(result.selectedProfileIds.dictionary).toBe('keep');
			const record = result as unknown as Record<string, unknown>;
			expect(record.transcriptionDictionary).toBeUndefined();
		});

		it('ignores a non-string legacy dictionary instead of throwing on load', () => {
			// A hand-edited or corrupted data.json can hold a non-string where
			// the old schema expected text. Reading it as a string would throw on
			// .trim() and, through the load-time fallback, reset every setting.
			const corrupt = partial<AudioRecorderSettingsInput>({
				transcriptionDictionary: 123,
			});

			const result = mergeSettings(corrupt);

			expect(dictionaryProfiles(result)).toEqual([]);
			const record = result as unknown as Record<string, unknown>;
			expect(record.transcriptionDictionary).toBeUndefined();
		});

		it('ignores a non-string legacy LLM key and model instead of throwing', () => {
			const corrupt = partial<AudioRecorderSettingsInput>({
				llmProvider: LLM_PROVIDER_IDS.GEMINI,
				llmApiKey: 42,
				llmModel: { nested: true },
			});

			const result = mergeSettings(corrupt);

			// Nothing is migrated from the malformed fields, and they are dropped.
			expect(result.geminiApiKey).toBe('');
			const record = result as unknown as Record<string, unknown>;
			expect(record.llmApiKey).toBeUndefined();
			expect(record.llmModel).toBeUndefined();
		});

		it('skips the LLM migration for an unknown stored provider without throwing', () => {
			// An unrecognized provider id names no vendor descriptor; the
			// migration must not dereference the absent descriptor and crash the
			// whole load.
			const corrupt = partial<AudioRecorderSettingsInput>({
				llmProvider: 'no-such-vendor',
				llmApiKey: 'k',
				llmModel: 'm',
				filePrefix: 'kept',
			});

			const result = mergeSettings(corrupt);

			// The rest of the config still loads, and the superseded flat fields
			// are dropped rather than persisted again.
			expect(result.filePrefix).toBe('kept');
			const record = result as unknown as Record<string, unknown>;
			expect(record.llmApiKey).toBeUndefined();
			expect(record.llmModel).toBeUndefined();
		});

		it('points every job at an engine that exists', () => {
			// The three fields naming a job's engine are read from disk, which
			// is not type-checked, and every reader resolves the id against a
			// registry that has no entry for one no vendor claims. Answered at
			// the field rather than inside the transcribe dialog.
			const corrupt = partial<AudioRecorderSettingsInput>({
				llmProvider: 'no-such-vendor',
				chaptersLlmProvider: 'also-gone',
				advancedLlmProvider: LLM_PROVIDER_IDS.GEMINI,
			});

			const result = mergeSettings(corrupt);

			expect(result.llmProvider).toBe(DEFAULT_SETTINGS.llmProvider);
			expect(result.chaptersLlmProvider).toBe(
				DEFAULT_SETTINGS.chaptersLlmProvider,
			);
			// A claimed id is a deliberate choice and is left alone.
			expect(result.advancedLlmProvider).toBe(LLM_PROVIDER_IDS.GEMINI);
		});

		it('points transcription at an engine that exists', () => {
			const corrupt = partial<AudioRecorderSettingsInput>({
				transcriptionProvider: 'no-such-engine',
			});

			const result = mergeSettings(corrupt);

			expect(result.transcriptionProvider).toBe(
				TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
			);
		});

		it('inherits a job engine from a stored provider only while it exists', () => {
			// A config saved before the jobs picked their own engine keeps the
			// behaviour it had by starting all three on the one it named - but
			// only where that one names an engine at all.
			const result = mergeSettings({
				llmProvider: LLM_PROVIDER_IDS.ANTHROPIC,
			});

			expect(result.chaptersLlmProvider).toBe(LLM_PROVIDER_IDS.ANTHROPIC);
			expect(result.advancedLlmProvider).toBe(LLM_PROVIDER_IDS.ANTHROPIC);
		});

		it('starts quick notes on the engine post-processing already uses', () => {
			// Quick notes arrived after the engine choice was split per job. A
			// stored config holds a key for the post-processing engine and may
			// hold none for the shipped default, so the new job starts there.
			const upgraded = mergeSettings({
				llmProvider: LLM_PROVIDER_IDS.ANTHROPIC,
			});
			const chosen = mergeSettings({
				llmProvider: LLM_PROVIDER_IDS.ANTHROPIC,
				quickNoteLlmProvider: LLM_PROVIDER_IDS.GEMINI,
			});

			expect(upgraded.quickNoteLlmProvider).toBe(
				LLM_PROVIDER_IDS.ANTHROPIC,
			);
			expect(chosen.quickNoteLlmProvider).toBe(LLM_PROVIDER_IDS.GEMINI);
		});

		it('starts quick notes on the engine recordings are transcribed with', () => {
			// Dictation used to be transcribed by the recordings' engine. A
			// stored config holds a key for that one and may hold none for the
			// shipped default, so dictation keeps the engine it had.
			const upgraded = mergeSettings({
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			});
			const chosen = mergeSettings({
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
				quickNoteTranscriptionProvider:
					TRANSCRIPTION_PROVIDER_IDS.GEMINI,
			});
			const gone = mergeSettings({
				quickNoteTranscriptionProvider:
					'gone' as AudioRecorderSettings['quickNoteTranscriptionProvider'],
			});

			expect(upgraded.quickNoteTranscriptionProvider).toBe(
				TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			);
			expect(chosen.quickNoteTranscriptionProvider).toBe(
				TRANSCRIPTION_PROVIDER_IDS.GEMINI,
			);
			expect(gone.quickNoteTranscriptionProvider).toBe(
				TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
			);
		});

		it('keeps quick notes off, with no profile selected, on a fresh install', () => {
			const fresh = mergeSettings({});

			expect(fresh.quickNotesEnabled).toBe(false);
			expect(fresh.selectedProfileIds.quickNote).toBe('');
		});

		it('enables the advanced master switch on upgrade for a config with a dictionary profile', () => {
			// A release that had profiles but not the advanced switch stored no
			// flag; without the migration it would merge to the false default and
			// silently stop biasing the selected profile.
			const result = mergeSettings({
				transcriptionDictionaryProfiles: [
					{ id: 'p1', name: 'Standup', terms: 'gRPC' },
				],
				transcriptionDictionaryProfileId: 'p1',
			});

			expect(result.transcriptionAdvancedSettingsEnabled).toBe(true);
			expect(result.selectedProfileIds.dictionary).toBe('p1');
		});

		it('enables the advanced master switch when migrating a legacy flat dictionary', () => {
			// The legacy string is seeded into a profile, so the biasing it drove
			// before the switch existed must keep working after the upgrade.
			const result = mergeSettings({
				transcriptionDictionary: 'Foo\nBar',
			});

			expect(result.transcriptionAdvancedSettingsEnabled).toBe(true);
			expect(dictionaryProfiles(result)).toHaveLength(1);
		});

		it('respects a stored advanced master switch left off', () => {
			// A config that already stored the flag made a deliberate choice; the
			// migration must not flip it on just because a profile exists.
			const result = mergeSettings({
				transcriptionAdvancedSettingsEnabled: false,
				transcriptionDictionaryProfiles: [
					{ id: 'p1', name: 'Standup', terms: 'gRPC' },
				],
				transcriptionDictionaryProfileId: 'p1',
			});

			expect(result.transcriptionAdvancedSettingsEnabled).toBe(false);
		});

		it('leaves the advanced master switch off for a fresh install', () => {
			const result = mergeSettings({});

			expect(result.transcriptionAdvancedSettingsEnabled).toBe(false);
		});

		it('handles boolean settings correctly', () => {
			const result1 = mergeSettings({ debug: true });
			const result2 = mergeSettings({ enableMultiTrack: true });

			expect(result1.debug).toBe(true);
			expect(result2.enableMultiTrack).toBe(true);
		});

		it('handles numeric settings correctly', () => {
			const result = mergeSettings({
				sampleRate: 96000,
				bitrate: 320000,
				maxTracks: 8,
			});

			expect(result.sampleRate).toBe(96000);
			expect(result.bitrate).toBe(320000);
			expect(result.maxTracks).toBe(8);
		});

		describe('model catalogues and their selection', () => {
			// The catalogue is the picker: a run uses the selected id and the
			// settings show the list it came from, so an id held outside its
			// list is a selection nobody can see or change.
			it('takes a selection missing from its catalogue into the list', () => {
				const result = mergeSettings({
					whisperApiModel: 'whisper-custom',
					whisperApiModels: ['whisper-1'],
					modelSeedGeneration: MODEL_SEED_GENERATION,
				});

				expect(result.whisperApiModel).toBe('whisper-custom');
				expect(result.whisperApiModels).toContain('whisper-custom');
			});

			it('picks the first saved id when nothing is selected', () => {
				const result = mergeSettings({
					deepgramModel: '',
					deepgramModels: ['nova-3', 'nova-2'],
					modelSeedGeneration: MODEL_SEED_GENERATION,
				});

				expect(result.deepgramModel).toBe('nova-3');
			});

			it('leaves an emptied catalogue empty rather than inventing an id', () => {
				// An empty catalogue is a state the list itself offers, and a
				// run refuses it by name; guessing an id here would run the
				// wrong model instead.
				const result = mergeSettings({
					geminiModel: '',
					geminiModels: [],
					modelSeedGeneration: MODEL_SEED_GENERATION,
				});

				expect(result.geminiModel).toBe('');
				expect(result.geminiModels).toEqual([]);
			});

			it('trims a hand-edited selection to the id it names', () => {
				const result = mergeSettings({
					llmAnthropicModel: '  claude-sonnet-5  ',
					llmAnthropicModels: ['claude-sonnet-5'],
					modelSeedGeneration: MODEL_SEED_GENERATION,
				});

				expect(result.llmAnthropicModel).toBe('claude-sonnet-5');
				expect(result.llmAnthropicModels).toEqual(['claude-sonnet-5']);
			});
		});
	});

	describe('Type definitions', () => {
		it('OutputMode should only accept valid values', () => {
			const validModes: OutputMode[] = ['single', 'multiple'];
			expect(validModes).toHaveLength(2);
		});

		it('TrackAudioSources should map numbers to device IDs', () => {
			const sources: TrackAudioSources = new Map([
				[1, { deviceId: 'device-1', channelMode: 'source' }],
				[2, { deviceId: 'device-2', channelMode: 'source' }],
				[3, { deviceId: 'device-3', channelMode: 'source' }],
			]);

			expect(sources.size).toBe(3);
			expect(sources.get(1)?.deviceId).toBe('device-1');
		});
	});
});

describe('mergeSettingsAsync', () => {
	const mockEnumerateDevices = jest.fn();
	const mockGetUserMedia = jest.fn();

	beforeEach(() => {
		Object.defineProperty(global, 'navigator', {
			value: {
				mediaDevices: {
					enumerateDevices: mockEnumerateDevices,
					getUserMedia: mockGetUserMedia,
				},
			},
			writable: true,
		});
	});

	it('autoes-select default device when audioDeviceId is empty', async () => {
		const devices: MediaDeviceInfo[] = [
			mediaDevice('default', 'Default - Microphone'),
		] as MediaDeviceInfo[];

		mockGetUserMedia.mockResolvedValue({ getTracks: () => [] });
		mockEnumerateDevices.mockResolvedValue(devices);

		const result = await mergeSettingsAsync({});

		expect(result.audioDeviceId).toBe('default');
	});

	it('autoes-select default device when audioDeviceId is whitespace', async () => {
		const devices: MediaDeviceInfo[] = [
			mediaDevice('default', 'Default - Microphone'),
		] as MediaDeviceInfo[];

		mockGetUserMedia.mockResolvedValue({ getTracks: () => [] });
		mockEnumerateDevices.mockResolvedValue(devices);

		const result = await mergeSettingsAsync({ audioDeviceId: '   ' });

		expect(result.audioDeviceId).toBe('default');
	});

	it('keeps existing device ID when already set', async () => {
		const devices: MediaDeviceInfo[] = [
			mediaDevice('default', 'Default - Microphone'),
		] as MediaDeviceInfo[];

		mockGetUserMedia.mockResolvedValue({ getTracks: () => [] });
		mockEnumerateDevices.mockResolvedValue(devices);

		const result = await mergeSettingsAsync({
			audioDeviceId: 'my-custom-device',
		});

		expect(result.audioDeviceId).toBe('my-custom-device');
	});

	it('leaves audioDeviceId empty when no default device available', async () => {
		mockGetUserMedia.mockRejectedValue(new Error('Permission denied'));

		const result = await mergeSettingsAsync({});

		expect(result.audioDeviceId).toBe('');
	});

	it('preserves other settings while auto-selecting device', async () => {
		const devices: MediaDeviceInfo[] = [
			mediaDevice('default', 'Default - Microphone'),
		] as MediaDeviceInfo[];

		mockGetUserMedia.mockResolvedValue({ getTracks: () => [] });
		mockEnumerateDevices.mockResolvedValue(devices);

		const result = await mergeSettingsAsync({
			recordingFormat: 'wav',
			sampleRate: 48000,
		});

		expect(result.audioDeviceId).toBe('default');
		expect(result.recordingFormat).toBe('wav');
		expect(result.sampleRate).toBe(48000);
		expect(result.filePrefix).toBe(DEFAULT_SETTINGS.filePrefix);
	});
});
