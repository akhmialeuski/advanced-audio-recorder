/**
 * Unit tests for AudioRecorderSettingTab module.
 * Tests device-change listener lifecycle and test recording cleanup.
 * @module tests/integration/SettingsTab.test
 */

import { App, Notice, Setting } from 'obsidian';
import {
	groupOf,
	listIn,
	pageOf,
	renderDefinitionOf,
	renderThroughFramework,
	rowIn,
	rowOf,
	openSettingTab,
	type DeclarativeFrame,
	type GroupDefinition,
	type RenderDefinition,
	type RowDefinition,
} from '../helpers/declarativeSettings';
import { AudioRecorderSettingTab } from 'src/settings/SettingsTab';
import { SystemDiagnostics } from 'src/diagnostics/SystemDiagnostics';
import {
	DEFAULT_SETTINGS,
	type AudioRecorderSettings,
} from 'src/settings/settingsSchema';
import {
	DOCS_URL,
	MAX_LLM_MAX_TOKENS,
	LLM_PROVIDER_IDS,
	TRANSCRIPTION_PROVIDER_IDS,
} from 'src/constants';
import { PROFILE_KINDS, profileKind } from 'src/settings/profileKinds';
import {
	CHOICES,
	LANGUAGE,
	LANGUAGE_PARAM,
	NUMBERS,
	PROFILES,
	SWITCHES,
	TEXTS,
} from 'src/transcription/runOptionTables';
import type { AudioRecorderPluginInterface } from 'src/settings/SettingsTab';
import { at } from '../helpers/assertions';
import { asMockVault } from '../helpers/obsidianMock';
import {
	setPlatform,
	useDesktopPlatform,
	useMobilePlatform,
} from '../helpers/platform';
import { deferred, tick } from '../helpers/async';
import { allEls, el, maybeEl, textsOf } from '../helpers/dom';
import { SETTING } from '../helpers/selectors';
import {
	__setApiVersion,
	modalInstances,
	noticeMessages,
} from '../mocks/obsidian';
import {
	rowButton,
	rowDescription,
	rowInput,
	rowOptionValues,
	rowSecretId,
	rowSelect,
	rowToggle,
	rowToggleOn,
	settingNames,
	settingRow,
} from '../helpers/settingRows';
import { partial } from '../helpers/doubles';
import { defaultSettings } from '../helpers/settingsFixtures';
import {
	installAudioContextRate,
	mediaDevice,
	type AudioContextDouble,
	type InstalledMock,
} from '../helpers/mediaMocks';
import { closeSettingsPage } from 'src/obsidian/settingsNavigation';
import { listFormatAvailability } from 'src/audio/AudioCapabilityDetector';
import { EngineLabel } from 'src/providers/providers';
import { NO_SPEAKERS, optionHelp } from 'src/transcription/runOptionHelp';

// Mock AudioEncoder to avoid loading mediabunny in jsdom. The async
// probe defaults to "no offline encoder works"; individual tests
// override it to model richer profiles.
jest.mock('src/audio/AudioEncoder', () => ({
	encodeAudioBuffer: jest.fn(),
	isOfflineEncodingSupported: jest.fn((format: string) =>
		['mp3', 'flac', 'wav', 'webm', 'ogg', 'mp4', 'm4a'].includes(format),
	),
	probeOfflineEncodingSupport: jest.fn(() => Promise.resolve(false)),
}));

// Mock SystemDiagnostics: pulled in by the settings tab but exercised
// in its own suite
jest.mock('src/diagnostics/SystemDiagnostics', () => ({
	SystemDiagnostics: { collect: jest.fn() },
}));

/**
 * Confirm callbacks of the model dialogs the tab opened, newest last. The
 * dialog has its own suite; here a test only needs to answer it, which is what
 * a user typing an id and pressing Add does.
 */
const mockModelDialogs: Array<(id: string) => void> = [];

/**
 * Options the profile-name dialog was opened with, newest last. Naming a
 * profile is a dialog with its own suite; here a test only needs to answer it,
 * or to ask what it would say about a name.
 */
interface ProfileNamePrompt {
	title: string;
	confirmText: string;
	initial?: string;
	rejection?: (name: string) => string | undefined;
	onSubmit: (name: string) => void;
}
const mockProfileDialogs: ProfileNamePrompt[] = [];
// The probe itself has its own suite; here only its failure modes matter, so
// the two entry points keep their real behaviour and a test overrides one for
// the case it is about.
jest.mock('src/audio/AudioCapabilityDetector', () => {
	const actual: Record<string, unknown> = jest.requireActual(
		'src/audio/AudioCapabilityDetector',
	);
	return {
		...actual,
		listFormatAvailability: jest.fn(
			actual['listFormatAvailability'] as never,
		),
		resolveEffectiveOutputFormat: jest.fn(
			actual['resolveEffectiveOutputFormat'] as never,
		),
	};
});

jest.mock('src/obsidian/settingsNavigation', () => ({
	...jest.requireActual('src/obsidian/settingsNavigation'),
	closeSettingsPage: jest.fn(),
}));

jest.mock('src/ui/ProfileNameModal', () => ({
	ProfileNameModal: jest
		.fn()
		.mockImplementation((_app: unknown, options: unknown) => {
			mockProfileDialogs.push(options as ProfileNamePrompt);
			return { open: (): void => undefined };
		}),
}));

jest.mock('src/ui/ModelIdModal', () => ({
	ModelIdModal: jest
		.fn()
		.mockImplementation((_app: unknown, onAdd: (id: string) => void) => {
			mockModelDialogs.push(onAdd);
			return { open: (): void => undefined };
		}),
}));

/**
 * Plugin name as the manifest carries it. The tab names its declarative
 * definition from there rather than from a copy of its own.
 */
const PLUGIN_MANIFEST_NAME = 'Advanced Audio Recorder';

/**
 * Names of every setting row rendered under a host, in render order.
 * @param host - Element the settings body was rendered into
 */
const renderedNames = (host: HTMLElement): string[] => settingNames(host);

/**
 * The diagnostics row that owns the test capture, which is the definition
 * holding the cleanup the framework runs before it replaces that row.
 * @param tab - The tab to read the definition from
 */
const testRecordingDefinitionOf = (
	tab: AudioRecorderSettingTab,
): RenderDefinition => {
	return rowOf(
		tab.getSettingDefinitions(),
		'Diagnostics',
		'Test recording',
	) as RenderDefinition;
};

/** One stored profile, as the settings hold it. */
type StoredProfile = AudioRecorderSettings['profiles'][number];

/**
 * A tab over the given settings, with the plugin surface the tab reads: the
 * settings, a save that resolves, and the manifest it names itself by.
 * @param settings - The live settings the tab edits
 * @returns The tab, on whichever Obsidian the surrounding case models
 */
function tabOver(settings: AudioRecorderSettings): AudioRecorderSettingTab {
	return new AudioRecorderSettingTab(
		new App(),
		partial<AudioRecorderPluginInterface>({
			settings,
			saveSettingsInBackground: jest.fn().mockResolvedValue(undefined),
			manifest: {
				id: 'advanced-audio-recorder',
				name: PLUGIN_MANIFEST_NAME,
			},
		}),
	);
}

/** One stored profile of a kind, as the unified model holds it. */
function profileOf(
	kind: StoredProfile['kind'],
	id: string,
	name: string,
	body: string,
): StoredProfile {
	return { id, kind, name, body };
}

/** A dictionary profile with the terms under test. */
function dictionaryProfile(
	id: string,
	name: string,
	body: string,
): StoredProfile {
	return profileOf('dictionary', id, name, body);
}

/** A chapter guidance profile with the prompt under test. */
function chapterProfile(id: string, name: string, body: string): StoredProfile {
	return profileOf('chapterPrompt', id, name, body);
}

/** The glossaries a config holds, which is what these catalogues edit. */
function glossaries(settings: AudioRecorderSettings): StoredProfile[] {
	return settings.profiles.filter((profile) => profile.kind === 'dictionary');
}

describe('AudioRecorderSettingTab', () => {
	let tab: AudioRecorderSettingTab;
	let mockSettings: AudioRecorderSettings;
	let addEventListenerMock: jest.Mock;
	let removeEventListenerMock: jest.Mock;
	let getUserMediaMock: jest.Mock;
	let saveSettingsMock: jest.Mock;
	let mockPlugin: AudioRecorderPluginInterface;

	beforeEach(() => {
		addEventListenerMock = jest.fn();
		removeEventListenerMock = jest.fn();
		getUserMediaMock = jest.fn();
		Object.defineProperty(global, 'navigator', {
			value: {
				mediaDevices: {
					enumerateDevices: jest.fn().mockResolvedValue([]),
					getUserMedia: getUserMediaMock,
					addEventListener: addEventListenerMock,
					removeEventListener: removeEventListenerMock,
				},
			},
			writable: true,
		});

		(global as Record<string, unknown>).MediaRecorder = jest.fn();
		(
			(global as Record<string, unknown>).MediaRecorder as Record<
				string,
				unknown
			>
		).isTypeSupported = jest.fn().mockReturnValue(true);

		mockSettings = defaultSettings();
		saveSettingsMock = jest.fn().mockResolvedValue(undefined);
		mockPlugin = partial<AudioRecorderPluginInterface>({
			settings: mockSettings,
			saveSettingsInBackground: saveSettingsMock,
			manifest: {
				id: 'advanced-audio-recorder',
				name: PLUGIN_MANIFEST_NAME,
			},
		});
		tab = new AudioRecorderSettingTab(new App(), mockPlugin);
	});

	describe('getSettingDefinitions (declarative settings, Obsidian 1.13+)', () => {
		/**
		 * Runs the tab's definition through the framework harness, either into
		 * a fresh row or into the row an earlier render already built, which is
		 * what update() does.
		 * @param existing - Frame from an earlier render
		 */
		const renderDeclaratively = (
			existing?: DeclarativeFrame,
		): DeclarativeFrame =>
			renderThroughFramework(
				renderDefinitionOf(tab.getSettingDefinitions()),
				existing,
			);

		it('declares every section of the tab', () => {
			const defs = tab.getSettingDefinitions();

			// Nothing is rendered by hand any more except the rows no control
			// type covers, so the settings search indexes each setting by its
			// own name rather than through a hand-kept alias list.
			for (const heading of [
				'Audio input',
				'Output format',
				'File storage',
				'Audio splitting',
				'Multi-track recording',
				'Audio player',
				'Transcription',
				'Audio processing & feedback',
				'Audio cleanup defaults',
				'Diagnostics',
			]) {
				expect(groupOf(defs, heading).items).not.toHaveLength(0);
			}
		});

		it('renders the settings body inside the row the framework keeps', () => {
			const frame = renderDeclaratively();

			// The body survives the framework's post-render pass because it
			// lives inside the tracked row: rendering it into the group's list
			// element (or the tab container) leaves the tab blank.
			expect(
				maybeEl(frame.containerEl, SETTING.docCalloutLink),
			).not.toBeNull();
			expect(
				maybeEl(frame.setting.settingEl, SETTING.docCalloutLink),
			).not.toBeNull();
			expect(
				frame.setting.settingEl.classList.contains('aar-settings-root'),
			).toBe(true);
			expect(addEventListenerMock).toHaveBeenCalledWith(
				'devicechange',
				expect.any(Function),
			);
		});

		it('clears the row the framework prefilled with the definition name', () => {
			const frame = renderDeclaratively();

			// The definition's name and description are search metadata, not a
			// row of the tab: the body starts at the documentation callout.
			expect(frame.setting.settingEl.contains(frame.setting.nameEl)).toBe(
				false,
			);
			expect(frame.setting.settingEl.contains(frame.setting.descEl)).toBe(
				false,
			);
			expect(
				frame.setting.settingEl.firstElementChild?.classList.contains(
					'aar-doc-callout',
				),
			).toBe(true);
		});

		it('replaces the body when update() re-renders the same row', () => {
			const frame = renderDeclaratively();

			renderDeclaratively(frame);

			// update() re-runs the render callback against the row it already
			// rendered into; a second copy of the body must not stack up.
			expect(allEls(frame.containerEl, SETTING.docCallout)).toHaveLength(
				1,
			);
		});

		it('reads a control value straight from the live settings', () => {
			mockSettings.debug = true;

			expect(tab.getControlValue('debug')).toBe(true);
		});

		it('keeps the sample rate a number across a dropdown round trip', async () => {
			// A dropdown speaks the option value, which is a string, while
			// this setting is a number: storing the string put "44100" where
			// every consumer expects 44100, and reading the number back
			// matched no option, so the dropdown opened blank. The bitrate was
			// the other half of this pair until its row went imperative.
			await tab.setControlValue('sampleRate', '44100');

			expect(mockSettings.sampleRate).toBe(44100);
			expect(tab.getControlValue('sampleRate')).toBe('44100');
		});

		it.each([
			['llmOpenAiMaxTokens'],
			['llmAnthropicMaxTokens'],
			['geminiMaxTokens'],
		])(
			'stores the ceiling %s declares, which is what the row offers',
			async (key) => {
				// The reported defect: the row showed the ceiling and would not
				// keep it. The value space a number control declares has to
				// contain its own bounds, or the setting cannot be set to them.
				await tab.setControlValue(key, MAX_LLM_MAX_TOKENS);

				expect(mockSettings[key as keyof AudioRecorderSettings]).toBe(
					MAX_LLM_MAX_TOKENS,
				);
				expect(saveSettingsMock).toHaveBeenCalledTimes(1);
			},
		);

		it('stores a budget a current model allows and the old cap refused', async () => {
			// The ceiling was a number this plugin invented, and models moved
			// past it: a service that will write 100000 tokens was refused by
			// the field rather than by the service.
			await tab.setControlValue('llmAnthropicMaxTokens', 100000);

			expect(mockSettings.llmAnthropicMaxTokens).toBe(100000);
		});

		it('writes an engine-owned field through the engine that owns it', async () => {
			// A catalogue and the id picked out of it are one thing, so a write
			// to either comes out consistent: replacing the list around a live
			// selection leaves that selection something the list offers.
			mockSettings.whisperApiModel = 'whisper-large-v3';

			await tab.setControlValue('whisperApiModels', ['whisper-1']);

			expect(mockSettings.whisperApiModels).toEqual([
				'whisper-large-v3',
				'whisper-1',
			]);
			expect(mockSettings.whisperApiModel).toBe('whisper-large-v3');
		});

		it('keeps the stored number when a numeric control produces nothing', async () => {
			await tab.setControlValue('sampleRate', '');

			expect(mockSettings.sampleRate).toBe(DEFAULT_SETTINGS.sampleRate);
		});

		it('persists a control value through the plugin, not through saveData', async () => {
			// The inherited implementation writes plugin.settings[key] and then
			// calls saveData(settings). That would flatten the trackAudioSources
			// Map to {}, skip the per-platform write-back, and leave the
			// recording manager and the player registrar on stale settings.
			await tab.setControlValue('debug', true);

			expect(mockSettings.debug).toBe(true);
			expect(saveSettingsMock).toHaveBeenCalledTimes(1);
		});

		it('asks the framework to re-render when the device list changes', async () => {
			// The device-bound rows are built from the last enumeration, so a
			// changed device list is a changed tree. This is the documented way
			// to react to state the settings tab does not own.
			jest.mocked(
				navigator.mediaDevices.enumerateDevices,
			).mockResolvedValue([mediaDevice('mic-1', 'Built-in microphone')]);
			const updateSpy = jest
				.spyOn(tab, 'update')
				.mockImplementation(() => undefined);

			renderDeclaratively();
			await tick();

			expect(updateSpy).toHaveBeenCalledTimes(1);

			// A render enumerates again; an unchanged list must settle instead
			// of asking for yet another render.
			updateSpy.mockClear();
			renderDeclaratively();
			await tick();

			expect(updateSpy).not.toHaveBeenCalled();
		});

		describe('the channel row for the selected input', () => {
			/**
			 * An input that reports how many channels it can deliver.
			 * @param deviceId - The input's id
			 * @param channelCount - What its capabilities report
			 */
			const inputWithChannels = (
				deviceId: string,
				channelCount: number,
			): MediaDeviceInfo =>
				Object.assign(mediaDevice(deviceId), {
					getCapabilities: () => ({
						channelCount: { max: channelCount },
					}),
				});

			/**
			 * Whether the channel row is locked once the tab has enumerated.
			 * @param devices - What the enumeration answers, or an error
			 */
			const channelRowLocked = async (
				devices: MediaDeviceInfo[] | Error,
			): Promise<boolean> => {
				const enumerate = jest.mocked(
					navigator.mediaDevices.enumerateDevices,
				);
				if (devices instanceof Error) {
					enumerate.mockRejectedValue(devices);
				} else {
					enumerate.mockResolvedValue(devices);
				}

				jest.spyOn(tab, 'update').mockImplementation(() => undefined);
				renderDeclaratively();
				await tick();

				const disabled = rowOf(
					tab.getSettingDefinitions(),
					'Audio input',
					'Recording channels',
				).control?.disabled;

				return typeof disabled === 'function' ? disabled() : false;
			};

			beforeEach(() => {
				mockSettings.audioDeviceId = 'mic-1';
			});

			it('stays open for an input that delivers two channels', async () => {
				expect(
					await channelRowLocked([inputWithChannels('mic-1', 2)]),
				).toBe(false);
			});

			it('locks for an input that delivers one channel', async () => {
				// There is nothing to lay out, so a choice would only mislead.
				expect(
					await channelRowLocked([inputWithChannels('mic-1', 1)]),
				).toBe(true);
			});

			it('locks for an input that is no longer plugged in', async () => {
				expect(
					await channelRowLocked([inputWithChannels('mic-2', 2)]),
				).toBe(true);
			});

			it('stays open when the enumeration failed', async () => {
				// A failed enumeration says nothing about the device, so the
				// choice is left to the user rather than silently locked.
				expect(await channelRowLocked(new Error('denied'))).toBe(false);
			});
		});

		// navigator.mediaDevices is absent outside a secure context and in
		// some embedded WebViews. The device watch runs from the first row the
		// tab renders, so reading it unguarded threw there and emptied the
		// whole tab: every setting, including the ones that have nothing to do
		// with audio devices.
		describe('where the environment exposes no device API', () => {
			beforeEach(() => {
				Object.defineProperty(global, 'navigator', {
					value: {},
					writable: true,
				});
			});

			it('renders the tab instead of failing on its first row', () => {
				const frame = renderDeclaratively();

				expect(
					maybeEl(frame.containerEl, SETTING.docCalloutLink),
				).not.toBeNull();
			});

			it('still declares every section', () => {
				renderDeclaratively();
				const defs = tab.getSettingDefinitions();

				expect(groupOf(defs, 'Audio input').items).not.toHaveLength(0);
				expect(groupOf(defs, 'Transcription').items).not.toHaveLength(
					0,
				);
			});

			it('says the device list could not be read rather than showing an empty one', async () => {
				renderDeclaratively();
				await tick();

				expect(
					rowOf(
						tab.getSettingDefinitions(),
						'Audio input',
						'Input device',
					).desc,
				).toMatch(/could not be read/);
			});

			it('leaves the tab without throwing on the way out', () => {
				renderDeclaratively();

				expect(() => {
					tab.hide();
				}).not.toThrow();
			});
		});
	});

	describe('writes that mean more than storing a value', () => {
		/** Whether the tab asked the framework to read the tree again. */
		let updateSpy: jest.SpyInstance;

		beforeEach(() => {
			updateSpy = jest
				.spyOn(tab, 'update')
				.mockImplementation(() => undefined);
			tab.getSettingDefinitions();
		});

		it('reads the tree again when another profile becomes the default', async () => {
			mockSettings.profiles = [
				dictionaryProfile('a', 'SWIFT', 'vdura-api'),
				dictionaryProfile('b', 'Robot', 'ros2, rclcpp'),
			];
			mockSettings.selectedProfileIds.dictionary = 'a';

			await tab.setControlValue('profile.dictionary.selection#b', true);

			// Every entry of the catalogue says whether it is the one in use,
			// which no visible predicate can express: without reading the tree
			// again both entries keep the answer they were built with.
			expect(mockSettings.selectedProfileIds.dictionary).toBe('b');
			expect(updateSpy).toHaveBeenCalledTimes(1);
		});

		it('runs the chapter catalogue through the same mechanism', async () => {
			mockSettings.profiles = [
				chapterProfile('a', 'Standup', 'by speaker'),
				chapterProfile('b', 'Lecture', 'by topic'),
			];
			mockSettings.selectedProfileIds.chapterPrompt = 'a';

			await tab.setControlValue(
				'profile.chapterPrompt.selection#b',
				true,
			);
			await tab.setControlValue(
				'profile.chapterPrompt.body#b',
				'by chapter',
			);

			// One catalogue, two kinds: the keys differ, the behaviour does not.
			expect(mockSettings.selectedProfileIds.chapterPrompt).toBe('b');
			expect(mockSettings.profiles[1]?.body).toBe('by chapter');
			expect(updateSpy).toHaveBeenCalledTimes(1);
		});

		/**
		 * The Template variables row the open tab drew for the one profile.
		 */
		function templateVariablesRow(): HTMLElement {
			// Drawn by the real update, then watched again, so a redraw
			// caused by what the test does still shows.
			updateSpy.mockRestore();
			openSettingTab(tab);
			updateSpy = jest
				.spyOn(tab, 'update')
				.mockImplementation(() => undefined);
			return settingRow(tab.containerEl, 'Template variables');
		}

		it('checks a prompt as a template on its page and lists its variables', () => {
			mockSettings.transcriptionAutoChaptersEnabled = true;
			mockSettings.profiles = [
				chapterProfile('a', 'Standup', 'Split {{titel}} by speaker'),
			];
			const row = templateVariablesRow();

			row.click();

			expect(el(row, SETTING.description).textContent).toBe(
				'1 problem. Line 1, column 7: Unknown variable "titel".',
			);
			expect(
				at(modalInstances, modalInstances.length - 1).contentEl
					.textContent,
			).toContain('Line 1, column 7: Unknown variable "titel".');
		});

		it('checks a prompt again once typing pauses, in the row that was drawn', async () => {
			mockSettings.transcriptionAutoChaptersEnabled = true;
			mockSettings.profiles = [chapterProfile('a', 'Standup', '')];
			const row = templateVariablesRow();
			// Obsidian draws an open page in an element of its own beside the
			// tab's, so the row is moved out of the tab's element here: the
			// check has to reach it without looking it up there.
			const page = createDiv();
			page.appendChild(row);

			const desc = el(row, SETTING.description);
			jest.useFakeTimers();

			try {
				void tab.setControlValue(
					'profile.chapterPrompt.body#a',
					'Summarize {{titel}}',
				);

				expect(desc.textContent).toBe('No problems found.');

				await jest.advanceTimersByTimeAsync(
					TEXT_SETTING_SAVE_DEBOUNCE_MS,
				);

				expect(desc.textContent).toBe(
					'1 problem. Line 1, column 11: Unknown variable "titel".',
				);
				// Changed in place: the page is not drawn again, so the text
				// area being typed in keeps the focus and the caret.
				expect(updateSpy).not.toHaveBeenCalled();
			} finally {
				page.remove();
			}
		});

		it('writes no check into a row the framework has dropped', async () => {
			mockSettings.transcriptionAutoChaptersEnabled = true;
			mockSettings.profiles = [chapterProfile('a', 'Standup', '')];
			const desc = el(templateVariablesRow(), SETTING.description);
			tab.hide();

			jest.useFakeTimers();
			void tab.setControlValue(
				'profile.chapterPrompt.body#a',
				'Summarize {{titel}}',
			);
			await jest.advanceTimersByTimeAsync(TEXT_SETTING_SAVE_DEBOUNCE_MS);

			expect(desc.textContent).toBe('No problems found.');
		});

		it('checks a note template against the prompt profiles its parts name', () => {
			mockSettings.transcriptionEnabled = true;
			mockSettings.llmPostProcessEnabled = true;
			mockSettings.llmPostProcessTask = 'template';
			mockSettings.profiles = [
				profileOf('llmCustom', 'c', 'Action items', 'Who does what.'),
				profileOf(
					'llmTemplate',
					't',
					'Meeting',
					'{{part "actions" profile="Action items"}}\n{{part "risks" profile="Risks"}}',
				),
			];
			const row = rowIn(
				pageOf(tab.getSettingDefinitions(), 'Meeting'),
				'Template variables',
			);

			const setting = new Setting(createDiv());
			row.render?.(setting);
			setting.settingEl.click();

			expect(row.desc).toBe(
				'1 problem. Line 2, column 1: Part "risks" names the profile "Risks", which no cleanup, summary or custom prompt profile is called.',
			);
			const text = at(modalInstances, modalInstances.length - 1).contentEl
				.textContent;
			expect(text).toContain('{{transcript}}');
			expect(text).toContain('part');
		});

		it('keeps the tag and the folder a note template is applied to', async () => {
			mockSettings.profiles = [
				profileOf('llmTemplate', 't', 'Meeting', ''),
			];
			const page = pageOf(tab.getSettingDefinitions(), 'Meeting');
			const tagKey = rowIn(page, 'Apply to notes tagged').control?.key;
			const folder = rowIn(page, 'Apply to notes in folder').control;
			const folderKey = folder?.key;
			// The vault's own folders are offered, so the rule names one
			// that exists, in its own case.
			expect(folder?.type).toBe('folder');

			await tab.setControlValue(tagKey ?? '', 'meeting');
			await tab.setControlValue(folderKey ?? '', 'Meetings');

			expect(mockSettings.profiles[0]).toMatchObject({
				routeTag: 'meeting',
				routeFolder: 'Meetings',
			});
			expect(tab.getControlValue(tagKey ?? '')).toBe('meeting');
		});

		it('offers the rules on a note template page alone', () => {
			mockSettings.profiles = [
				profileOf('llmTemplate', 't', 'Meeting', ''),
				dictionaryProfile('g', 'Legal', ''),
			];
			/** Whether the group holding the rules is shown on the page. */
			const rulesShown = (name: string): unknown => {
				const group = pageOf(
					tab.getSettingDefinitions(),
					name,
				).items.find(
					(item): item is GroupDefinition =>
						'items' in item &&
						item.items.some(
							(row) =>
								'name' in row &&
								row.name === 'Apply to notes tagged',
						),
				);
				return typeof group?.visible === 'function'
					? group.visible()
					: group?.visible;
			};

			expect(rulesShown('Meeting')).toBe(true);
			expect(rulesShown('Legal')).toBe(false);
		});

		it('lists nothing for a profile deleted while its page was open', () => {
			mockSettings.transcriptionAutoChaptersEnabled = true;
			mockSettings.profiles = [chapterProfile('a', 'Standup', 'x')];
			const row = templateVariablesRow();
			const opened = modalInstances.length;
			mockSettings.profiles = [];

			row.click();

			expect(modalInstances).toHaveLength(opened);
		});

		it.each(PROFILE_KINDS.map((kind) => [kind.heading, kind.selectionKey]))(
			'reads the tree again when %s picks another profile from the dropdown',
			async (_heading, selectionKey) => {
				// The dropdown moves the same selection the per-profile switch
				// does, so it owes the catalogue entry the same refresh. Read
				// from the kinds themselves: a kind that forgot to register the
				// effect showed a stale name on its entry, which is how the
				// participant catalogue came to behave differently from the
				// other two.
				await tab.setControlValue(selectionKey, 'a');

				expect(updateSpy).toHaveBeenCalledTimes(1);
			},
		);

		it.each(['llmProvider', 'chaptersLlmProvider', 'advancedLlmProvider'])(
			'stores %s without touching an endpoint or rebuilding the tree',
			async (key) => {
				mockSettings.whisperApiBaseUrl = 'https://groq.internal/v1';
				mockSettings.anthropicBaseUrl = 'https://claude.internal/v1';

				await tab.setControlValue(key, LLM_PROVIDER_IDS.ANTHROPIC);

				// The endpoint belongs to the provider, not to the use, so the
				// switch reads another provider's field instead of rewriting
				// one. Every service is configured on its own page too, so no
				// row below this one holds the chosen vendor's fields and there
				// is nothing for a rebuild to change.
				expect(mockSettings.whisperApiBaseUrl).toBe(
					'https://groq.internal/v1',
				);
				expect(mockSettings.anthropicBaseUrl).toBe(
					'https://claude.internal/v1',
				);
				expect(
					(mockSettings as unknown as Record<string, unknown>)[key],
				).toBe(LLM_PROVIDER_IDS.ANTHROPIC);
				expect(updateSpy).not.toHaveBeenCalled();
			},
		);

		it('reads the tree again when the engine changes', async () => {
			mockSettings.transcriptionEnabled = true;

			await tab.setControlValue(
				'transcriptionProvider',
				TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			);

			// The model catalogue and the credential fields are another
			// engine's now, in the rows that were already there.
			expect(updateSpy).toHaveBeenCalledTimes(1);
		});

		it.each<[string, string, unknown]>([
			[
				'the layout a single capture is reduced to',
				'recordingChannels',
				'mono-mix',
			],
			['the per-track configuration', 'enableMultiTrack', true],
			[
				'the system output paired with the microphone',
				'includeSystemAudio',
				true,
			],
			['how many tracks it is taken from', 'maxTracks', 2],
			['whether the tracks become one file', 'outputMode', 'multiple'],
		])(
			'reads the tree again when %s decides another channel count',
			async (_case, key, value) => {
				await tab.setControlValue(key, value);

				// The bitrate row offers what this device's encoder accepts
				// for the layout the capture will have, and the format row
				// blocks the formats it cannot write in that layout. Both are
				// the rows already on screen holding another answer, which no
				// visible predicate reaches: the tab went on offering the mono
				// list beside a stereo capture until it was opened afresh.
				expect(updateSpy).toHaveBeenCalledTimes(1);
			},
		);

		it.each<[string, string, unknown]>([
			['its channel layout', 'track.1.channelMode', 'mono-mix'],
			['its place in the mix', 'track.1.pan', 1],
			['the device it records', 'track.1.deviceId', ''],
			['what it records at all', 'track.1.kind', 'system-audio'],
		])(
			'reads the tree again when a track changes %s',
			async (_case, key, value) => {
				await tab.setControlValue('track.1.deviceId', 'mic-1');
				updateSpy.mockClear();

				await tab.setControlValue(key, value);

				// A session described by a track list takes its layout from
				// the widest of its tracks, so these four move the same answer
				// the keys above do. They reach it through the track branch of
				// the write path, which returns before the effects table, so a
				// row of the multi-track page left the bitrate row holding the
				// previous layout's list.
				expect(updateSpy).toHaveBeenCalledTimes(1);
			},
		);

		it.each<[string, string, unknown]>([
			['level in the mix', 'track.1.gainDb', -6],
			['input processing', 'track.1.processing', 'raw'],
		])(
			'stores a track %s without rebuilding the tree',
			async (_case, key, value) => {
				await tab.setControlValue('track.1.deviceId', 'mic-1');
				updateSpy.mockClear();

				await tab.setControlValue(key, value);

				// Neither reaches the channel layout, so neither is worth a
				// pass over the whole tree; the rows they do reveal are
				// governed by predicates the renderer re-evaluates in place.
				expect(updateSpy).not.toHaveBeenCalled();
			},
		);

		it('pops no page when a channel-count write rebuilds the tree', async () => {
			// The multi-track switch is the one of the three that lives on a
			// sub-page. The framework resolves an open page by its name path
			// on every re-render (see module:obsidian/settingsNavigation) and
			// that page is declared whether the switch is on or off, so the
			// rebuild alone leaves the user on it. What would take them off it
			// is the close a renamed or deleted profile needs, and a write
			// that only moves the channel count must not reach for it.
			await tab.setControlValue('enableMultiTrack', true);

			expect(jest.mocked(closeSettingsPage)).not.toHaveBeenCalled();
		});

		it('stores a language code the way the engines receive it', () => {
			// A text control write is debounced, so it returns nothing to await.
			void tab.setControlValue('transcriptionLanguage', '  en  ');

			expect(mockSettings.transcriptionLanguage).toBe('en');
		});

		/** Pause the tab waits for after the last text write before it saves. */
		const TEXT_SETTING_SAVE_DEBOUNCE_MS = 500;

		it('saves a text control once, after the typing pauses', async () => {
			// Every keystroke is a write, so the save waits for a pause. Without
			// letting that pause pass, no test sees the save happen at all.
			jest.useFakeTimers();
			saveSettingsMock.mockClear();
			void tab.setControlValue('transcriptionLanguage', 'e');
			void tab.setControlValue('transcriptionLanguage', 'en');

			expect(saveSettingsMock).toHaveBeenCalledTimes(0);

			await jest.advanceTimersByTimeAsync(TEXT_SETTING_SAVE_DEBOUNCE_MS);

			expect(saveSettingsMock).toHaveBeenCalledTimes(1);
		});

		it('leaves an ordinary value untouched and asks for no re-render', async () => {
			await tab.setControlValue('debug', true);

			expect(mockSettings.debug).toBe(true);
			expect(updateSpy).not.toHaveBeenCalled();
		});
	});

	describe('per-track control keys', () => {
		/** The track's stored source, or undefined when it has none. */
		const sourceOf = (
			track: number,
		): { deviceId: string; channelMode: string } | undefined =>
			mockSettings.trackAudioSources.get(track);

		beforeEach(() => {
			mockSettings.trackAudioSources = new Map();
		});

		it('creates a track source from the device control', async () => {
			// A track's source lives in a Map keyed by track number, so the
			// control key addresses an entry rather than a settings property.
			await tab.setControlValue('track.1.deviceId', 'mic-1');

			expect(sourceOf(1)).toEqual({
				deviceId: 'mic-1',
				channelMode: 'source',
			});
			expect(saveSettingsMock).toHaveBeenCalledTimes(1);
		});

		it('keeps the channel layout and the mix placement across a device swap', async () => {
			await tab.setControlValue('track.1.deviceId', 'mic-1');
			await tab.setControlValue('track.1.channelMode', 'mono-left');
			await tab.setControlValue('track.1.gainDb', -6);
			await tab.setControlValue('track.1.pan', -1);

			await tab.setControlValue('track.1.deviceId', 'iface-1');

			expect(sourceOf(1)).toEqual({
				deviceId: 'iface-1',
				channelMode: 'mono-left',
				gainDb: -6,
				pan: -1,
			});
		});

		// The number control hands back whatever the field held, and a level
		// stored as the string '-6' would multiply the track by nothing.
		it('stores a level and a position as numbers', async () => {
			await tab.setControlValue('track.1.deviceId', 'mic-1');

			await tab.setControlValue('track.1.gainDb', '-6');
			await tab.setControlValue('track.1.pan', '0.5');

			expect(sourceOf(1)).toEqual({
				deviceId: 'mic-1',
				channelMode: 'source',
				gainDb: -6,
				pan: 0.5,
			});
			expect(tab.getControlValue('track.1.gainDb')).toBe(-6);
		});

		it('ignores a placement written to a track with no device', async () => {
			await tab.setControlValue('track.2.gainDb', 12);

			expect(sourceOf(2)).toBeUndefined();
		});

		it('reads an unplaced track as centred, at the level it was captured', () => {
			expect(tab.getControlValue('track.4.gainDb')).toBe(0);
			expect(tab.getControlValue('track.4.pan')).toBe(0);
		});

		it('drops the entry when the device is cleared', async () => {
			await tab.setControlValue('track.1.deviceId', 'mic-1');

			await tab.setControlValue('track.1.deviceId', '');

			expect(sourceOf(1)).toBeUndefined();
		});

		it('ignores a layout written to a track with no device', async () => {
			// There is nothing to bind a layout to, and inventing an entry would
			// make an unconfigured track look configured.
			await tab.setControlValue('track.2.channelMode', 'mono-left');

			expect(sourceOf(2)).toBeUndefined();
		});

		it('reads a track control back out of the Map', async () => {
			await tab.setControlValue('track.3.deviceId', 'mic-1');

			expect(tab.getControlValue('track.3.deviceId')).toBe('mic-1');
			expect(tab.getControlValue('track.3.channelMode')).toBe('source');
		});

		it('reads an unconfigured track as empty', () => {
			expect(tab.getControlValue('track.4.deviceId')).toBe('');
		});

		// The dropdown hands back a named value, and the branch that stores
		// every other non-device field coerces with Number(), which would
		// write NaN over the profile.
		it('stores a processing profile as the name the dropdown gave', async () => {
			await tab.setControlValue('track.1.deviceId', 'mic-1');

			await tab.setControlValue('track.1.processing', 'raw');

			expect(sourceOf(1)).toEqual({
				deviceId: 'mic-1',
				channelMode: 'source',
				processing: 'raw',
			});
			expect(tab.getControlValue('track.1.processing')).toBe('raw');
		});

		it('stores a profile no dropdown offers as the one that changes nothing', async () => {
			await tab.setControlValue('track.1.deviceId', 'mic-1');

			await tab.setControlValue('track.1.processing', 'sideways');

			expect(tab.getControlValue('track.1.processing')).toBe('global');
		});

		it('reads a track that never chose a profile as following the global toggles', () => {
			expect(tab.getControlValue('track.4.processing')).toBe('global');
		});

		// Every other field needs a device to bind to. Choosing the system
		// output is the whole configuration of such a track, so this one
		// creates the entry rather than being dropped for want of a device.
		it('creates a track source from the system-audio choice alone', async () => {
			await tab.setControlValue('track.1.kind', 'system-audio');

			expect(sourceOf(1)).toEqual({
				deviceId: '',
				channelMode: 'source',
				kind: 'system-audio',
			});
			expect(tab.getControlValue('track.1.kind')).toBe('system-audio');
		});

		it('keeps the device when a track is switched back to an input', async () => {
			await tab.setControlValue('track.1.deviceId', 'mic-1');
			await tab.setControlValue('track.1.kind', 'system-audio');

			await tab.setControlValue('track.1.kind', 'input-device');

			expect(sourceOf(1)).toEqual({
				deviceId: 'mic-1',
				channelMode: 'source',
				kind: 'input-device',
			});
		});

		// The mirror of the case above, and the one that has no device to
		// keep. A device track without a device is the unconfigured state,
		// which the device dropdown expresses by dropping the entry; a
		// source row that wrote one anyway left a track behind that capture
		// skips and validateSettings refuses, in data.json for good.
		it('drops a track switched back to an input it never had', async () => {
			await tab.setControlValue('track.1.kind', 'system-audio');

			await tab.setControlValue('track.1.kind', 'input-device');

			expect(sourceOf(1)).toBeUndefined();
		});

		it('reads a track that never chose a source as an input device', () => {
			expect(tab.getControlValue('track.4.kind')).toBe('input-device');
		});
	});

	describe('opening the tab', () => {
		it('renders the devices an enumeration finds while the tab is open', async () => {
			jest.mocked(
				navigator.mediaDevices.enumerateDevices,
			).mockResolvedValue([mediaDevice('mic-1', 'Desk microphone')]);

			openSettingTab(tab);
			await tick();

			// The enumeration is asynchronous, so the first pass has no devices
			// and the result is what asks for the second. Nothing else gates
			// that: a flag saying the tab is shown would only be a second copy
			// of the generation check, able to disagree with it.
			expect(textsOf(tab.containerEl, 'option')).toContain(
				'Desk microphone',
			);
		});

		// The input that carries the far side of a call is the one a user has
		// to find, and its own name rarely says what it does.
		it('marks an input that carries the system output', async () => {
			jest.mocked(
				navigator.mediaDevices.enumerateDevices,
			).mockResolvedValue([
				mediaDevice('mix-1', 'Stereo Mix (Realtek(R) Audio)'),
				mediaDevice('mic-1', 'Desk microphone'),
			]);

			openSettingTab(tab);
			await tick();

			const options = textsOf(tab.containerEl, 'option');

			expect(options).toContain(
				'Stereo Mix (Realtek(R) Audio) (system audio)',
			);
			expect(options).toContain('Desk microphone');
		});

		it('drops an enumeration that lands after the tab was left', async () => {
			let answer = (): void => undefined;
			jest.mocked(
				navigator.mediaDevices.enumerateDevices,
			).mockImplementation(
				() =>
					new Promise((resolve) => {
						answer = (): void => {
							resolve([
								mediaDevice('late-mic', 'Arrived after hide'),
							]);
						};
					}),
			);

			openSettingTab(tab);
			tab.hide();
			const afterHide = tab.containerEl.innerHTML;

			answer();
			await tick();

			// hide() bumps the refresh generation, which is the whole guard:
			// re-rendering here would rebuild a tab nobody is looking at.
			expect(tab.containerEl.innerHTML).toBe(afterHide);
		});

		it('renders the whole body into the tab container', () => {
			openSettingTab(tab);

			const names = renderedNames(tab.containerEl);
			expect(names).toContain('Input device');
			expect(names).toContain('Recording format');
			expect(names).toContain('Debug mode');
			expect(
				maybeEl(tab.containerEl, SETTING.docCalloutLink),
			).not.toBeNull();
		});

		it('puts every row the tree declares on screen', () => {
			// The framework renders what the tree declares, so a row whose
			// predicate holds has to reach the tab. Rows with a render callback
			// are left out: their DOM is their own, and the ones hosting a
			// hand-built block clear the name away.
			mockSettings.transcriptionEnabled = true;
			mockSettings.llmPostProcessEnabled = true;
			mockSettings.enableMultiTrack = true;
			const shows = (entry: {
				visible?: boolean | (() => boolean);
			}): boolean =>
				typeof entry.visible === 'function'
					? entry.visible()
					: entry.visible !== false;
			const declared: string[] = [];
			const walk = (
				entries: ReadonlyArray<RowDefinition | GroupDefinition>,
			): void => {
				for (const entry of entries) {
					if (!shows(entry)) {
						continue;
					}
					if ('type' in entry) {
						if (entry.heading) {
							declared.push(entry.heading);
						}
						walk(entry.items);
						continue;
					}
					if (!entry.render) {
						declared.push(entry.name);
					}
				}
			};
			walk(
				tab.getSettingDefinitions() as unknown as ReadonlyArray<
					RowDefinition | GroupDefinition
				>,
			);
			expect(declared.length).toBeGreaterThan(50);

			openSettingTab(tab);

			const rendered = new Set(renderedNames(tab.containerEl));
			expect(
				declared.filter((name) => !rendered.has(name)),
			).toStrictEqual([]);
		});

		it('puts a saved model to work when its row is clicked', async () => {
			mockSettings.transcriptionEnabled = true;
			mockSettings.whisperApiModels = ['whisper-1', 'whisper-large-v3'];
			mockSettings.whisperApiModel = 'whisper-1';
			openSettingTab(tab);

			settingRow(tab.containerEl, 'whisper-large-v3').click();
			await tick();

			expect(mockSettings.whisperApiModel).toBe('whisper-large-v3');
		});

		it('collects the system report when System info is clicked', () => {
			jest.mocked(SystemDiagnostics.collect).mockReturnValue(
				new Promise(() => undefined),
			);
			openSettingTab(tab);

			settingRow(tab.containerEl, 'System info').click();

			expect(SystemDiagnostics.collect).toHaveBeenCalledWith(
				mockSettings,
				tab.app,
			);
		});

		it('starts a test capture from the Test recording row', () => {
			getUserMediaMock.mockReturnValue(new Promise(() => undefined));
			openSettingTab(tab);

			rowButton(
				settingRow(tab.containerEl, 'Test recording'),
				'Start test',
			).click();

			expect(getUserMediaMock).toHaveBeenCalledTimes(1);
		});

		it('hosts the sections still rendered by hand in a row of their own', () => {
			openSettingTab(tab);

			const host = el(tab.containerEl, SETTING.root);
			const link = el(host, SETTING.docCalloutLink);

			// A link with no text or no href is a row the user cannot use.
			expect(link.textContent).not.toBe('');
			expect(link.getAttribute('href')).toMatch(/^https?:\/\//);
		});

		it('renders the tab once more when the device list changes', async () => {
			jest.mocked(
				navigator.mediaDevices.enumerateDevices,
			).mockResolvedValue([mediaDevice('mic-1', 'Built-in microphone')]);

			openSettingTab(tab);
			await tick();

			const names = renderedNames(tab.containerEl);
			expect(
				names.filter((name) => name === 'Input device'),
			).toHaveLength(1);
			expect(allEls(tab.containerEl, SETTING.docCallout)).toHaveLength(1);
		});

		it('renders again after hide(), the way reopening the tab does', () => {
			openSettingTab(tab);
			tab.hide();
			openSettingTab(tab);

			expect(allEls(tab.containerEl, SETTING.docCallout)).toHaveLength(1);
			expect(renderedNames(tab.containerEl)).toContain('Input device');
		});
	});

	describe('documentation link', () => {
		it('renders a documentation callout linking to the docs', () => {
			openSettingTab(tab);

			const link = el<HTMLAnchorElement>(
				tab.containerEl,
				SETTING.docCalloutLink,
			);
			expect(link.getAttribute('href')).toBe(DOCS_URL);
		});

		it('opens the documentation link in a new tab safely', () => {
			openSettingTab(tab);

			const link = el<HTMLAnchorElement>(
				tab.containerEl,
				SETTING.docCalloutLink,
			);
			// New tab plus rel=noopener so the docs page cannot reach back
			// into the Obsidian window via window.opener.
			expect(link.getAttribute('target')).toBe('_blank');
			expect(link.getAttribute('rel')).toBe('noopener');
		});

		it('renders the callout only once however often the tab opens', () => {
			openSettingTab(tab);
			openSettingTab(tab);

			// Opening renders the tab afresh, so a second opening must not
			// stack duplicate callouts.
			expect(allEls(tab.containerEl, SETTING.docCallout)).toHaveLength(1);
		});
	});

	describe('device-change listener lifecycle', () => {
		it('registers the listener via addEventListener, not assignment', () => {
			openSettingTab(tab);

			expect(addEventListenerMock).toHaveBeenCalledTimes(1);
			expect(addEventListenerMock).toHaveBeenCalledWith(
				'devicechange',
				expect.any(Function),
			);
			// Other plugins' ondevicechange assignment must stay untouched
			expect(
				(navigator.mediaDevices as { ondevicechange?: unknown })
					.ondevicechange,
			).toBeUndefined();
		});

		it('registers only once across repeated openings', () => {
			openSettingTab(tab);
			openSettingTab(tab);
			openSettingTab(tab);

			expect(addEventListenerMock).toHaveBeenCalledTimes(1);
		});

		it('removes the listener in hide()', () => {
			openSettingTab(tab);
			const handler = addEventListenerMock.mock.calls[0][1] as () => void;

			tab.hide();

			expect(removeEventListenerMock).toHaveBeenCalledWith(
				'devicechange',
				handler,
			);
		});

		it('registers again when the tab opens after hide()', () => {
			openSettingTab(tab);
			tab.hide();
			openSettingTab(tab);

			expect(addEventListenerMock).toHaveBeenCalledTimes(2);
			expect(removeEventListenerMock).toHaveBeenCalledTimes(1);
		});

		it('does not remove anything when hidden without being opened', () => {
			tab.hide();

			expect(removeEventListenerMock).not.toHaveBeenCalled();
		});
	});

	describe('test recording resource safety', () => {
		interface RecorderMock {
			state: string;
			start: jest.Mock;
			stop: jest.Mock;
			ondataavailable: ((event: { data: Blob }) => void) | null;
			addEventListener: jest.Mock;
		}

		const createRecorderMock = (): RecorderMock => {
			const stopListeners: Array<() => void> = [];
			const recorder: RecorderMock = {
				state: 'recording',
				start: jest.fn(),
				stop: jest.fn(() => {
					recorder.state = 'inactive';
					stopListeners.forEach((listener) => listener());
				}),
				ondataavailable: null,
				addEventListener: jest.fn(
					(event: string, handler: () => void) => {
						if (event === 'stop') {
							stopListeners.push(handler);
						}
					},
				),
			};
			return recorder;
		};

		/**
		 * Runs a tab's test recording into a container, the way its "Start
		 * test" button does.
		 * @param target - The tab whose recorder runs
		 * @param container - Element the status and playback land in
		 */
		const runTestOn = (
			target: AudioRecorderSettingTab,
			container: HTMLElement,
		): Promise<void> =>
			(
				target as unknown as {
					runTestRecording(c: HTMLElement): Promise<void>;
				}
			).runTestRecording(container);

		const runTest = (container: HTMLElement): Promise<void> =>
			runTestOn(tab, container);

		/**
		 * Installs a MediaRecorder the test drives by hand.
		 * @param recorder - The recorder every construction returns
		 */
		const installRecorder = (recorder: RecorderMock): void => {
			const constructor = partial<
				jest.Mock & { isTypeSupported: jest.Mock }
			>(jest.fn(() => recorder));
			constructor.isTypeSupported = jest.fn().mockReturnValue(true);
			(global as Record<string, unknown>).MediaRecorder = constructor;
		};

		/**
		 * Drives one capture to a finished playback element.
		 * @param target - The tab whose recorder runs
		 * @param container - Element the playback element lands in
		 */
		const recordUntilPlayback = async (
			target: AudioRecorderSettingTab,
			container: HTMLElement,
		): Promise<void> => {
			const recorder = createRecorderMock();
			installRecorder(recorder);
			jest.useFakeTimers();
			const testPromise = runTestOn(target, container);
			await jest.advanceTimersByTimeAsync(0);

			recorder.ondataavailable?.({ data: new Blob(['audio-data']) });
			await jest.advanceTimersByTimeAsync(5000);
			await testPromise;
		};

		let trackStop: jest.Mock;

		beforeEach(() => {
			trackStop = jest.fn();
			getUserMediaMock.mockResolvedValue({
				getTracks: () => [{ stop: trackStop }],
			});
			global.URL.createObjectURL = jest
				.fn()
				.mockReturnValue('blob:test-url');
			global.URL.revokeObjectURL = jest.fn();
		});

		it('stops the stream when MediaRecorder creation fails', async () => {
			(global as Record<string, unknown>).MediaRecorder = jest.fn(() => {
				throw new Error('mimeType not supported');
			});
			(
				(global as Record<string, unknown>).MediaRecorder as Record<
					string,
					unknown
				>
			).isTypeSupported = jest.fn().mockReturnValue(true);

			await runTest(tab.containerEl);

			expect(trackStop).toHaveBeenCalled();
			expect(
				el(tab.containerEl, SETTING.testStatus).textContent,
			).toContain('Test recording failed');
		});

		it('stops the stream and bail out when hidden mid-recording', async () => {
			const recorder = createRecorderMock();
			(global as Record<string, unknown>).MediaRecorder = jest.fn(
				() => recorder,
			);
			(
				(global as Record<string, unknown>).MediaRecorder as Record<
					string,
					unknown
				>
			).isTypeSupported = jest.fn().mockReturnValue(true);

			jest.useFakeTimers();
			const testPromise = runTest(tab.containerEl);
			// Let getUserMedia resolve and the recorder start
			await jest.advanceTimersByTimeAsync(0);
			expect(recorder.start).toHaveBeenCalled();

			// User leaves the settings tab during the 5 s wait
			tab.hide();
			expect(recorder.stop).toHaveBeenCalled();

			await jest.advanceTimersByTimeAsync(5000);
			await testPromise;

			expect(trackStop).toHaveBeenCalled();
			expect(URL.createObjectURL).not.toHaveBeenCalled();
			expect(maybeEl(tab.containerEl, SETTING.testAudio)).toBeNull();
		});

		it('stops the stream and attach playback on success', async () => {
			const recorder = createRecorderMock();
			(global as Record<string, unknown>).MediaRecorder = jest.fn(
				() => recorder,
			);
			(
				(global as Record<string, unknown>).MediaRecorder as Record<
					string,
					unknown
				>
			).isTypeSupported = jest.fn().mockReturnValue(true);

			jest.useFakeTimers();
			const testPromise = runTest(tab.containerEl);
			await jest.advanceTimersByTimeAsync(0);

			recorder.ondataavailable?.({ data: new Blob(['audio-data']) });

			await jest.advanceTimersByTimeAsync(5000);
			await testPromise;

			expect(recorder.stop).toHaveBeenCalled();
			expect(trackStop).toHaveBeenCalled();
			expect(URL.createObjectURL).toHaveBeenCalled();
			expect(
				el(tab.containerEl, SETTING.testAudio).getAttribute('src'),
			).toBe('blob:test-url');
		});

		it('names the format when this device cannot record it', async () => {
			mockSettings.recordingFormat = 'aiff';
			installRecorder(createRecorderMock());
			(
				(global as Record<string, unknown>).MediaRecorder as Record<
					string,
					unknown
				>
			).isTypeSupported = jest.fn().mockReturnValue(false);

			await runTest(tab.containerEl);

			// A failed capture has to say which format failed, or the only
			// reading left is "the microphone is broken".
			const status = el(tab.containerEl, SETTING.testStatus);
			expect(status.textContent).toContain('aiff');
			expect(status.classList.contains('aar-test-error')).toBe(true);
			expect(URL.createObjectURL).not.toHaveBeenCalled();
		});

		it('reports a capture that produced no audio', async () => {
			const recorder = createRecorderMock();
			installRecorder(recorder);

			jest.useFakeTimers();
			const testPromise = runTest(tab.containerEl);
			await jest.advanceTimersByTimeAsync(0);
			// The recorder ran and stopped without ever delivering a chunk,
			// which is a silent device rather than a failure to start.
			await jest.advanceTimersByTimeAsync(5000);
			await testPromise;

			const status = el(tab.containerEl, SETTING.testStatus);
			expect(status.textContent).toContain('no data');
			expect(status.classList.contains('aar-test-error')).toBe(true);
			expect(maybeEl(tab.containerEl, SETTING.testAudio)).toBeNull();
		});

		it('revokes the previous playback when the test is run again', async () => {
			const container = tab.containerEl;
			await recordUntilPlayback(tab, container);
			jest.mocked(URL.createObjectURL).mockReturnValue('blob:second');

			await recordUntilPlayback(tab, container);

			// Each rerun replaces the playback element; without revoking the
			// one it replaces, a session leaks a blob per run.
			expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-url');
			expect(allEls(container, SETTING.testAudio)).toHaveLength(1);
		});

		it('releases the finished playback when update() re-renders the row', async () => {
			const definition = testRecordingDefinitionOf(tab);
			const frame = renderThroughFramework(definition);
			await recordUntilPlayback(tab, frame.setting.settingEl);
			expect(
				maybeEl(frame.setting.settingEl, SETTING.testAudio),
			).not.toBeNull();

			renderThroughFramework(definition, frame);

			// The framework runs the render definition's cleanup before it
			// renders the row again, so the playback element leaves with the
			// body it belonged to instead of outliving it detached, holding a
			// blob URL until the tab is closed.
			expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-url');
			expect(maybeEl(frame.containerEl, SETTING.testAudio)).toBeNull();
		});

		it('releases the finished playback when the tab renders again', async () => {
			openSettingTab(tab);
			await recordUntilPlayback(tab, tab.containerEl);

			tab.update();

			// update() releases the rows it is replacing before it renders the
			// tree again, so the blob URL goes with the row that held it.
			expect(URL.revokeObjectURL).toHaveBeenCalledWith('blob:test-url');
			expect(maybeEl(tab.containerEl, SETTING.testAudio)).toBeNull();
		});
	});

	describe('editing the native lists', () => {
		/** The collection on the page of that name, with its edit affordances. */
		const listOf = (
			pageName: string,
		): {
			items: Array<{ name: string; desc?: string }>;
			addItem?: { action: () => void };
			onDelete?: (index: number) => void;
		} =>
			listIn(
				pageOf(tab.getSettingDefinitions(), pageName),
			) as unknown as {
				items: Array<{ name: string; desc?: string }>;
				addItem?: { action: () => void };
				onDelete?: (index: number) => void;
			};

		/** Opens the add dialog of a list and answers it with an id. */
		const addThrough = async (
			heading: string,
			id: string,
		): Promise<void> => {
			listOf(heading).addItem?.action();
			const confirm = mockModelDialogs[mockModelDialogs.length - 1];
			if (!confirm) {
				throw new Error(`"${heading}" opened no dialog`);
			}
			confirm(id);
			await tick();
		};

		beforeEach(() => {
			mockModelDialogs.length = 0;
			mockSettings.transcriptionEnabled = true;
			mockSettings.transcriptionProvider =
				TRANSCRIPTION_PROVIDER_IDS.WHISPER_API;
		});

		it('adds a model through the dialog and puts it in use', async () => {
			mockSettings.whisperApiModels = ['whisper-1'];
			mockSettings.whisperApiModel = 'whisper-1';

			await addThrough(EngineLabel.WhisperApi, 'whisper-large-v3');

			expect(mockSettings.whisperApiModels).toContain('whisper-large-v3');
			// A model is added to be used, so the addition is also the selection.
			expect(mockSettings.whisperApiModel).toBe('whisper-large-v3');
			expect(saveSettingsMock).toHaveBeenCalledTimes(1);
		});

		it('moves the selection off a model it deletes', async () => {
			mockSettings.whisperApiModels = ['whisper-1', 'whisper-large-v3'];
			mockSettings.whisperApiModel = 'whisper-1';

			listOf(EngineLabel.WhisperApi).onDelete?.(0);
			await tick();

			expect(mockSettings.whisperApiModels).toEqual(['whisper-large-v3']);
			expect(mockSettings.whisperApiModel).toBe('whisper-large-v3');
		});

		it('leaves the selection alone when another model is deleted', async () => {
			mockSettings.whisperApiModels = ['whisper-1', 'whisper-large-v3'];
			mockSettings.whisperApiModel = 'whisper-1';

			listOf(EngineLabel.WhisperApi).onDelete?.(1);
			await tick();

			expect(mockSettings.whisperApiModels).toEqual(['whisper-1']);
			expect(mockSettings.whisperApiModel).toBe('whisper-1');
		});

		it('ignores a delete for a position the list no longer has', async () => {
			mockSettings.whisperApiModels = ['whisper-1'];

			listOf(EngineLabel.WhisperApi).onDelete?.(4);
			await tick();

			expect(mockSettings.whisperApiModels).toEqual(['whisper-1']);
			expect(saveSettingsMock).not.toHaveBeenCalled();
		});

		it('marks which saved model is the one in use', () => {
			mockSettings.whisperApiModels = ['whisper-1', 'whisper-large-v3'];
			mockSettings.whisperApiModel = 'whisper-large-v3';

			expect(listOf(EngineLabel.WhisperApi).items).toEqual([
				expect.objectContaining({ name: 'whisper-1' }),
				expect.objectContaining({
					name: 'whisper-large-v3',
					desc: 'In use',
				}),
			]);
		});

		it('adds an LLM model to the vendor in use', async () => {
			mockSettings.llmPostProcessEnabled = true;
			mockSettings.llmProvider = LLM_PROVIDER_IDS.OPENAI_COMPATIBLE;
			mockSettings.llmOpenAiModels = ['gpt-4o-mini'];

			await addThrough(EngineLabel.OpenAi, 'gpt-4o');

			expect(mockSettings.llmOpenAiModels).toContain('gpt-4o');
			expect(mockSettings.llmOpenAiModel).toBe('gpt-4o');
		});

		it('deletes an LLM model through the same list', async () => {
			mockSettings.llmPostProcessEnabled = true;
			mockSettings.llmProvider = LLM_PROVIDER_IDS.OPENAI_COMPATIBLE;
			mockSettings.llmOpenAiModels = ['gpt-4o-mini', 'gpt-4o'];
			mockSettings.llmOpenAiModel = 'gpt-4o';

			listOf(EngineLabel.OpenAi).onDelete?.(1);
			await tick();

			expect(mockSettings.llmOpenAiModels).toEqual(['gpt-4o-mini']);
			expect(mockSettings.llmOpenAiModel).toBe('gpt-4o-mini');
		});

		it('deletes the id the row stands for, not the one at its position', async () => {
			// The rows were built from the catalogue as it stood; the edit runs
			// against it as it stands. Between the two the list can move - a
			// second window, a config reloaded from disk, a selection
			// reconciled into the list - and a position then names a different
			// id than the row the user clicked.
			mockSettings.whisperApiModels = ['whisper-1', 'whisper-large-v3'];
			mockSettings.whisperApiModel = 'whisper-1';
			const onDelete = listOf(EngineLabel.WhisperApi).onDelete;
			mockSettings.whisperApiModels = [
				'whisper-large-v3-turbo',
				'whisper-1',
				'whisper-large-v3',
			];

			onDelete?.(1);
			await tick();

			expect(mockSettings.whisperApiModels).toEqual([
				'whisper-large-v3-turbo',
				'whisper-1',
			]);
		});

		it('picks the profile in use through the catalogue dropdown', async () => {
			mockSettings.profiles = [
				dictionaryProfile('a', 'SWIFT', 'vdura-api'),
				dictionaryProfile('b', 'Robot', 'ros2'),
			];
			mockSettings.selectedProfileIds = {
				...DEFAULT_SETTINGS.selectedProfileIds,
				dictionary: 'a',
			};
			tab.getSettingDefinitions();
			const key = 'profile.dictionary.selection';
			expect(tab.getControlValue(key)).toBe('a');

			await tab.setControlValue(key, 'b');

			// The dropdown and the per-profile toggle move the same selection,
			// which is the one a run reads; a key of its own here would be a
			// second answer to which profile is in use.
			expect(mockSettings.selectedProfileIds.dictionary).toBe('b');
			expect(tab.getControlValue(key)).toBe('b');
			expect(
				(mockSettings as unknown as Record<string, unknown>)[key],
			).toBeUndefined();
		});

		it('reads None from the catalogue dropdown for a selection that is gone', async () => {
			mockSettings.profiles = [dictionaryProfile('a', 'SWIFT', 'x')];
			mockSettings.selectedProfileIds = {
				...DEFAULT_SETTINGS.selectedProfileIds,
				dictionary: 'gone',
			};
			tab.getSettingDefinitions();
			const key = 'profile.dictionary.selection';

			expect(tab.getControlValue(key)).toBe('');

			await tab.setControlValue(key, '');

			expect(mockSettings.selectedProfileIds.dictionary).toBe('');
		});

		it('names the profile in use on the entry that opens the catalogue', () => {
			mockSettings.profiles = [
				chapterProfile('c1', 'Agenda', 'by agenda'),
				chapterProfile('c2', 'Lecture', 'by topic'),
			];
			mockSettings.selectedProfileIds = {
				...DEFAULT_SETTINGS.selectedProfileIds,
				chapterPrompt: 'c2',
			};
			mockSettings.transcriptionAutoChaptersEnabled = true;

			const page = pageOf(
				tab.getSettingDefinitions(),
				'Chapter guidance profiles',
			);

			// The entry is read without opening it, so it has to say which
			// profile a generation would actually run with.
			const shown = page.displayValue;
			expect(typeof shown === 'function' ? shown() : shown).toBe(
				'Lecture',
			);
		});

		it('offers the prompt catalogue of the task in hand, and no other', () => {
			// Three catalogues, one task: the prompts of the task being run
			// are the ones to choose between, and the other two would only be
			// prompts that do nothing.
			mockSettings.llmPostProcessEnabled = true;
			mockSettings.llmPostProcessTask = 'summary';

			const definitions = tab.getSettingDefinitions();
			const shown = (heading: string): boolean => {
				const visible = pageOf(definitions, heading).visible;
				// A page may declare its visibility as a fixed answer or as a
				// predicate; a catalogue's is a predicate over the settings.
				return typeof visible === 'function'
					? visible()
					: visible !== false;
			};

			expect(shown('Summary prompt profiles')).toBe(true);
			expect(shown('Cleanup prompt profiles')).toBe(false);
			expect(shown('Custom instruction profiles')).toBe(false);
		});

		it('edits a prompt profile through the keys of its own page', async () => {
			mockSettings.llmPostProcessEnabled = true;
			mockSettings.llmPostProcessTask = 'cleanup';
			tab.getSettingDefinitions();
			const seeded = mockSettings.profiles.find(
				(profile) => profile.kind === 'llmCleanup',
			);

			await tab.setControlValue(
				`profile.llmCleanup.body#${seeded?.id ?? ''}`,
				'Fix the punctuation, nothing else.',
			);

			// A prompt is a profile body like any other, so the catalogue that
			// edits a glossary edits this with the same keys.
			expect(
				tab.getControlValue(
					`profile.llmCleanup.body#${seeded?.id ?? ''}`,
				),
			).toBe('Fix the punctuation, nothing else.');
		});

		it('adds the first dictionary profile and adopts it', async () => {
			mockSettings.profiles = [];

			listOf('Dictionary profiles').addItem?.action();
			await tick();

			const profiles = glossaries(mockSettings);
			expect(profiles).toHaveLength(1);
			// Nothing usable was selected, so the first one becomes the default.
			expect(mockSettings.selectedProfileIds.dictionary).toBe(
				profiles[0]?.id,
			);
		});

		it('numbers a further profile and leaves the default alone', async () => {
			mockSettings.profiles = [];

			listOf('Dictionary profiles').addItem?.action();
			await tick();
			const first = mockSettings.selectedProfileIds.dictionary;
			listOf('Dictionary profiles').addItem?.action();
			await tick();

			// Names identify a profile's page, so a second one cannot repeat
			// the first one's name; and adding a glossary must not silently
			// change which one a run uses.
			expect(
				glossaries(mockSettings).map((profile) => profile.name),
			).toEqual(['New profile', 'New profile 2']);
			expect(mockSettings.selectedProfileIds.dictionary).toBe(first);
		});

		it('edits a profile through the keys of its own page', async () => {
			listOf('Dictionary profiles').addItem?.action();
			listOf('Dictionary profiles').addItem?.action();
			await tick();
			const [first, second] = glossaries(mockSettings);
			const bodyKey = (id: string): string =>
				`profile.dictionary.body#${id}`;

			await tab.setControlValue(
				bodyKey(second?.id ?? ''),
				'Kubernetes, kubectl',
			);

			// A row on one profile's page can never write to another's.
			expect(second?.body).toBe('Kubernetes, kubectl');
			expect(first?.body).toBe('');
			expect(tab.getControlValue(bodyKey(second?.id ?? ''))).toBe(
				'Kubernetes, kubectl',
			);
		});

		it('moves the default through the toggle on a profile page', async () => {
			listOf('Dictionary profiles').addItem?.action();
			listOf('Dictionary profiles').addItem?.action();
			await tick();
			const [, second] = glossaries(mockSettings);
			const key = `profile.dictionary.selection#${second?.id ?? ''}`;
			expect(tab.getControlValue(key)).toBe(false);

			await tab.setControlValue(key, true);

			expect(mockSettings.selectedProfileIds.dictionary).toBe(second?.id);
			expect(tab.getControlValue(key)).toBe(true);
		});

		it('clears the default when a profile stops being it', async () => {
			listOf('Dictionary profiles').addItem?.action();
			await tick();
			const [only] = glossaries(mockSettings);
			const key = `profile.dictionary.selection#${only?.id ?? ''}`;

			await tab.setControlValue(key, false);

			// Off means "no default of this kind", which the run-time resolver
			// reads as None.
			expect(mockSettings.selectedProfileIds.dictionary).toBe('');
		});

		it('deletes a profile from its own page', async () => {
			listOf('Dictionary profiles').addItem?.action();
			listOf('Dictionary profiles').addItem?.action();
			await tick();
			const [first] = glossaries(mockSettings);

			rowIn(
				pageOf(tab.getSettingDefinitions(), 'New profile'),
				'Delete profile',
			).action?.(createDiv(), 0);
			await tick();

			expect(
				glossaries(mockSettings).map((profile) => profile.id),
			).not.toContain(first?.id);
		});

		it('reads a body key of a profile that is gone as empty', async () => {
			listOf('Dictionary profiles').addItem?.action();
			await tick();

			// A profile deleted while its page was open leaves that page's
			// controls standing until the page is torn down.
			expect(tab.getControlValue('profile.dictionary.body#gone')).toBe(
				'',
			);
		});

		describe('a profile whose body is read from a note', () => {
			const NOTE = 'Glossaries/Standup.md';
			const sourceKey = (id: string): string =>
				`profile.dictionary.note#${id}`;
			const profilePage = (): GroupDefinition =>
				pageOf(tab.getSettingDefinitions(), 'New profile');
			const shown = (predicate: unknown): boolean =>
				typeof predicate === 'function'
					? (predicate as () => boolean)()
					: predicate !== false;

			/** Adds one glossary and puts the note it can be pointed at in the vault. */
			const glossaryAndNote = async (): Promise<StoredProfile> => {
				listOf('Dictionary profiles').addItem?.action();
				await tick();
				asMockVault(tab.app.vault).seed([
					{ path: NOTE, content: '- Kubernetes' },
					{ path: 'audio/rec.wav', data: new ArrayBuffer(4) },
				]);
				return at(glossaries(mockSettings), 0);
			};

			it('binds the profile to a note and detaches it again', async () => {
				const profile = await glossaryAndNote();
				saveSettingsMock.mockClear();

				await tab.setControlValue(sourceKey(profile.id), NOTE);

				expect(profile.sourcePath).toBe(NOTE);
				expect(tab.getControlValue(sourceKey(profile.id))).toBe(NOTE);
				// The save is what reads the note into the body.
				expect(saveSettingsMock).toHaveBeenCalledTimes(1);

				await tab.setControlValue(sourceKey(profile.id), '');

				expect('sourcePath' in profile).toBe(false);
				expect(tab.getControlValue(sourceKey(profile.id))).toBe('');
			});

			/** A glossary, and its note held back while it is being read. */
			const readingNote = async (): Promise<{
				profile: StoredProfile;
				note: ReturnType<typeof deferred<string>>;
			}> => {
				const profile = await glossaryAndNote();
				const note = deferred<string>();
				asMockVault(tab.app.vault).read.mockReturnValueOnce(
					note.promise,
				);
				return { profile, note };
			};

			/**
			 * Replaces the settings by a copy, the way a reload does.
			 * @param change - What the copy says differently of each profile
			 */
			const arrive = (
				change: Partial<StoredProfile> = {},
			): AudioRecorderSettings => {
				const arrived = {
					...mockSettings,
					profiles: mockSettings.profiles.map((stored) => ({
						...stored,
						...change,
					})),
				};
				tab.plugin.settings = arrived;
				return arrived;
			};

			it('points the profile of settings that arrived while the note was read', async () => {
				const { profile, note } = await readingNote();

				const picking = tab.setControlValue(
					sourceKey(profile.id),
					NOTE,
				);
				const arrived = arrive();
				note.resolve('- Kubernetes');
				await picking;

				expect(at(glossaries(arrived), 0).sourcePath).toBe(NOTE);
				expect(profile.sourcePath).toBeUndefined();
			});

			it('detaches the profile of settings that arrived while the note was read', async () => {
				const { profile, note } = await readingNote();
				profile.sourcePath = NOTE;

				const choosing = tab.setControlValue(
					`profile.dictionary.choice#${profile.id}`,
					'typed',
				);
				const arrived = arrive();
				note.resolve('- Helm');
				await choosing;

				expect(at(glossaries(arrived), 0)).toMatchObject({
					body: '- Helm',
				});
				expect(at(glossaries(arrived), 0).sourcePath).toBeUndefined();
				expect(profile.sourcePath).toBe(NOTE);
			});

			it.each([
				{ row: 'note', value: NOTE, from: undefined },
				{ row: 'choice', value: 'typed', from: NOTE },
			])(
				'saves nothing when the profile is gone once its $row row has read the note',
				async ({ row, value, from }) => {
					const { profile, note } = await readingNote();
					if (from) {
						profile.sourcePath = from;
					}
					saveSettingsMock.mockClear();

					const change = tab.setControlValue(
						`profile.dictionary.${row}#${profile.id}`,
						value,
					);
					tab.plugin.settings = { ...mockSettings, profiles: [] };
					note.resolve('- Helm');
					await change;

					expect(profile.sourcePath).toBe(from);
					expect(saveSettingsMock).not.toHaveBeenCalled();
				},
			);

			it('picks no note it cannot read, and says so', async () => {
				// Unread, the note cannot be weighed against the typed text.
				const profile = await glossaryAndNote();
				asMockVault(tab.app.vault).read.mockRejectedValueOnce(
					new Error('EACCES'),
				);
				saveSettingsMock.mockClear();

				await tab.setControlValue(sourceKey(profile.id), NOTE);

				expect(profile.sourcePath).toBeUndefined();
				expect(saveSettingsMock).not.toHaveBeenCalled();
				expect(noticeMessages()).toContain(
					`${NOTE} could not be read, so it was not picked: EACCES`,
				);
			});

			it('trades the body editor for the note on the profile page', async () => {
				const profile = await glossaryAndNote();
				const bodyBlock = (): GroupDefinition | undefined =>
					(profilePage().items as GroupDefinition[]).find((group) =>
						group.items.some(
							(item) => (item as RowDefinition).name === 'Terms',
						),
					);

				expect(shown(bodyBlock()?.visible)).toBe(true);
				expect(shown(rowIn(profilePage(), 'Open note').visible)).toBe(
					false,
				);

				await tab.setControlValue(sourceKey(profile.id), NOTE);

				expect(shown(bodyBlock()?.visible)).toBe(false);
				expect(shown(rowIn(profilePage(), 'Open note').visible)).toBe(
					true,
				);
			});

			describe('a note picked for a profile with typed text', () => {
				const PICKED = 'Glossaries/Ops.md';
				const TYPED_TERMS = '- Helm';

				/** Types terms for a glossary, then picks a note holding the text. */
				const pickOverTyped = async (
					noteText: string,
				): Promise<StoredProfile> => {
					const profile = await glossaryAndNote();
					asMockVault(tab.app.vault).seed([
						{ path: PICKED, content: noteText },
					]);
					profile.body = TYPED_TERMS;
					saveSettingsMock.mockClear();
					await tab.setControlValue(sourceKey(profile.id), PICKED);
					return profile;
				};

				/** Answers the question the pick opened with one of its buttons. */
				const answer = async (button: string): Promise<void> => {
					rowButton(
						at(modalInstances, modalInstances.length - 1).modalEl,
						button,
					).click();
					await tick();
				};

				it('asks before the note replaces the typed text, and stores nothing until then', async () => {
					const profile = await pickOverTyped('- Argo');

					expect(profile.sourcePath).toBeUndefined();
					expect(saveSettingsMock).not.toHaveBeenCalled();

					await answer('Use the note');

					expect(profile.sourcePath).toBe(PICKED);
					expect(saveSettingsMock).toHaveBeenCalledTimes(1);
				});

				it('points the profile of settings that arrived while the question was open', async () => {
					await pickOverTyped('- Argo');
					const arrived = {
						...mockSettings,
						profiles: mockSettings.profiles.map((stored) => ({
							...stored,
						})),
					};
					tab.plugin.settings = arrived;

					await answer('Use the note');

					expect(at(glossaries(arrived), 0).sourcePath).toBe(PICKED);
				});

				it('asks about the text of settings that arrived while the note was read', async () => {
					const { profile, note } = await readingNote();

					const picking = tab.setControlValue(
						sourceKey(profile.id),
						NOTE,
					);
					const arrived = arrive({ body: TYPED_TERMS });
					note.resolve('- Kubernetes');
					await picking;

					expect(
						at(glossaries(arrived), 0).sourcePath,
					).toBeUndefined();

					await answer('Use the note');

					expect(at(glossaries(arrived), 0).sourcePath).toBe(NOTE);
				});

				it('moves the text of settings that arrived while the question was open', async () => {
					await pickOverTyped('');

					const arrived = {
						...mockSettings,
						profiles: mockSettings.profiles.map((stored) => ({
							...stored,
							body:
								stored.body === TYPED_TERMS
									? '- Synced'
									: stored.body,
						})),
					};

					tab.plugin.settings = arrived;

					await answer('Move text');

					const note = tab.app.vault.getFileByPath(PICKED);
					expect(note && (await tab.app.vault.read(note))).toBe(
						'- Synced\n',
					);
					expect(at(glossaries(arrived), 0).sourcePath).toBe(PICKED);
				});

				it('points nothing at the note when the profile is gone by the answer', async () => {
					const profile = await pickOverTyped('- Argo');
					tab.plugin.settings = { ...mockSettings, profiles: [] };

					await answer('Use the note');

					expect(profile.sourcePath).toBeUndefined();
				});

				it('keeps the typed text when the question is cancelled', async () => {
					const profile = await pickOverTyped('- Argo');

					await answer('Cancel');

					expect(profile.sourcePath).toBeUndefined();
					expect(profile.body).toBe(TYPED_TERMS);
					expect(saveSettingsMock).not.toHaveBeenCalled();
				});

				it('moves the typed text into an empty note before the profile reads it', async () => {
					const profile = await pickOverTyped(
						'---\ntags: [ops]\n---\n',
					);

					await answer('Move text');

					const note = tab.app.vault.getFileByPath(PICKED);
					expect(note && (await tab.app.vault.read(note))).toBe(
						`---\ntags: [ops]\n---\n${TYPED_TERMS}\n`,
					);
					expect(profile.sourcePath).toBe(PICKED);
				});

				it('stays on the typed text when that text cannot be added to the note', async () => {
					const profile = await pickOverTyped('');
					asMockVault(tab.app.vault).process.mockRejectedValueOnce(
						new Error('EACCES'),
					);

					await answer('Move text');

					expect(profile.sourcePath).toBeUndefined();
					expect(noticeMessages()).toContain(
						`The typed text was not added to ${PICKED}: EACCES`,
					);
				});
			});

			describe('the Source row', () => {
				const choiceKey = (id: string): string =>
					`profile.dictionary.choice#${id}`;
				const sourceDesc = (): unknown =>
					rowIn(profilePage(), 'Source').desc;
				const TYPED = 'Uses the text typed in the settings.';

				it('reads where the text comes from, and names it', async () => {
					const profile = await glossaryAndNote();

					expect(tab.getControlValue(choiceKey(profile.id))).toBe(
						'typed',
					);
					expect(sourceDesc()).toBe(TYPED);

					await tab.setControlValue(sourceKey(profile.id), NOTE);

					expect(tab.getControlValue(choiceKey(profile.id))).toBe(
						'note',
					);
					expect(sourceDesc()).toBe(`Uses the text of ${NOTE}.`);
					expect(
						(profilePage() as { displayValue?: unknown })
							.displayValue,
					).toBe('In use, note, no terms');
				});

				it('switches the page to a note before one is picked, storing nothing', async () => {
					const profile = await glossaryAndNote();
					saveSettingsMock.mockClear();

					await tab.setControlValue(choiceKey(profile.id), 'note');

					expect(profile.sourcePath).toBeUndefined();
					expect(saveSettingsMock).not.toHaveBeenCalled();
					expect(shown(rowIn(profilePage(), 'Note').visible)).toBe(
						true,
					);
					// The typed text still applies, and the page says so.
					expect(sourceDesc()).toBe(`No note picked yet. ${TYPED}`);

					// Nothing was stored, so leaving the settings forgets it.
					tab.hide();

					expect(tab.getControlValue(choiceKey(profile.id))).toBe(
						'typed',
					);
				});

				it('detaches the note on a switch back to typed text', async () => {
					const profile = await glossaryAndNote();
					await tab.setControlValue(sourceKey(profile.id), NOTE);
					saveSettingsMock.mockClear();

					await tab.setControlValue(choiceKey(profile.id), 'typed');

					expect('sourcePath' in profile).toBe(false);
					expect(saveSettingsMock).toHaveBeenCalledTimes(1);
					expect(shown(rowIn(profilePage(), 'Note').visible)).toBe(
						false,
					);
				});

				/** A glossary bound to the note, its body the text last read from it. */
				const boundGlossary = async (
					lastRead: string,
				): Promise<StoredProfile> => {
					const profile = await glossaryAndNote();
					await tab.setControlValue(sourceKey(profile.id), NOTE);
					profile.body = lastRead;
					return profile;
				};

				it('keeps the text the note holds now as the typed text on a switch back', async () => {
					// The body is the text of the last vault event, and the note
					// has changed since.
					const profile = await boundGlossary('- Stale');

					await tab.setControlValue(choiceKey(profile.id), 'typed');

					expect(profile.body).toBe('- Kubernetes');
				});

				it('keeps the text last read on a switch back to a note it cannot read, and says so', async () => {
					const profile = await boundGlossary('- Stale');
					asMockVault(tab.app.vault).read.mockRejectedValueOnce(
						new Error('EBUSY'),
					);

					await tab.setControlValue(choiceKey(profile.id), 'typed');

					expect('sourcePath' in profile).toBe(false);
					expect(profile.body).toBe('- Stale');
					expect(noticeMessages()).toContain(
						`${NOTE} could not be read, so the typed text is the text last read from it: EBUSY`,
					);
				});

				it('changes nothing stored when the choice repeats what is stored', async () => {
					const profile = await glossaryAndNote();
					saveSettingsMock.mockClear();

					await tab.setControlValue(choiceKey(profile.id), 'typed');
					await tab.setControlValue(sourceKey(profile.id), NOTE);
					await tab.setControlValue(choiceKey(profile.id), 'note');

					expect(profile.sourcePath).toBe(NOTE);
					// Only the pick of the note itself was a save.
					expect(saveSettingsMock).toHaveBeenCalledTimes(1);
				});

				it('takes no choice for a profile deleted while its page was open', async () => {
					await glossaryAndNote();

					await tab.setControlValue(choiceKey('gone'), 'note');

					expect(tab.getControlValue(choiceKey('gone'))).toBe(
						'typed',
					);
				});

				it('stays on a note when the path is cleared', async () => {
					const profile = await glossaryAndNote();
					await tab.setControlValue(sourceKey(profile.id), NOTE);

					await tab.setControlValue(sourceKey(profile.id), '');

					// Emptying the field is not choosing typed text.
					expect(tab.getControlValue(choiceKey(profile.id))).toBe(
						'note',
					);
					expect(sourceDesc()).toBe(`No note picked yet. ${TYPED}`);
				});

				it('trades the fields and the line on the rendered page', async () => {
					mockSettings.transcriptionEnabled = true;
					mockSettings.transcriptionAdvancedSettingsEnabled = true;
					mockSettings.profiles = [
						dictionaryProfile('g1', 'Standup', ''),
					];
					const renderedTab = tabOver(mockSettings);
					openSettingTab(renderedTab);
					const hidden = (row: HTMLElement): boolean => {
						for (
							let el: HTMLElement | null = row;
							el;
							el = el.parentElement
						) {
							if (el.style.display === 'none') {
								return true;
							}
						}
						return false;
					};
					const row = (name: string): HTMLElement =>
						settingRow(renderedTab.containerEl, name);
					expect(hidden(row('Source'))).toBe(false);
					expect(hidden(row('Terms'))).toBe(false);
					expect(hidden(row('Note'))).toBe(true);

					const select = rowSelect(row('Source'));
					select.value = 'note';
					select.dispatchEvent(new Event('change'));
					await tick();

					expect(hidden(row('Terms'))).toBe(true);
					expect(hidden(row('Note'))).toBe(false);
					expect(rowDescription(row('Source'))).toBe(
						`No note picked yet. ${TYPED}`,
					);
				});
			});

			it('stores only a path that names a note', async () => {
				await glossaryAndNote();
				const validate = rowIn(profilePage(), 'Note').control
					?.validate as (value: string) => string | undefined;

				expect(validate(NOTE)).toBeUndefined();
				expect(validate('')).toBeUndefined();
				expect(validate('Glossaries/Stand')).toBe(
					'No note at this path.',
				);
				expect(validate('audio/rec.wav')).toBe('No note at this path.');
			});

			it('says on the entry when the note is gone', async () => {
				const profile = await glossaryAndNote();
				await tab.setControlValue(sourceKey(profile.id), NOTE);

				asMockVault(tab.app.vault).forget(NOTE);

				expect(
					(profilePage() as { displayValue?: unknown }).displayValue,
				).toBe('In use, note missing, no terms');
			});

			it('opens the note file itself in a tab of its own and leaves the settings', async () => {
				const profile = await glossaryAndNote();
				// As link text this path would name "Glossaries/C", because a '#'
				// starts a heading there.
				const hashNote = 'Glossaries/C# terms.md';
				const note = at(
					asMockVault(tab.app.vault).seed([
						{ path: hashNote, content: '- LINQ' },
					]),
					0,
				);
				const close = jest.fn();
				tab.app.setting = { close };
				await tab.setControlValue(sourceKey(profile.id), hashNote);

				rowIn(profilePage(), 'Open note').action?.(createDiv(), 0);

				expect(close).toHaveBeenCalledTimes(1);
				expect(tab.app.workspace.getLeaf).toHaveBeenCalledWith('tab');
				expect(
					tab.app.workspace.getLeaf('tab').openFile,
				).toHaveBeenCalledWith(note);
			});

			it('opens nothing for a note that is gone, and says so', async () => {
				const profile = await glossaryAndNote();
				await tab.setControlValue(sourceKey(profile.id), NOTE);
				asMockVault(tab.app.vault).forget(NOTE);

				rowIn(profilePage(), 'Open note').action?.(createDiv(), 0);

				expect(tab.app.workspace.getLeaf).not.toHaveBeenCalled();
				expect(Notice).toHaveBeenCalledWith(
					`The note of profile "New profile" (${NOTE}) is missing.`,
				);
			});

			it('opens nothing for a profile typed into the settings', async () => {
				await glossaryAndNote();

				rowIn(profilePage(), 'Open note').action?.(createDiv(), 0);

				expect(tab.app.workspace.getLeaf).not.toHaveBeenCalled();
				expect(Notice).not.toHaveBeenCalledWith(
					expect.stringContaining('is missing'),
				);
			});

			it('writes no path for a profile deleted while its page was open', async () => {
				const profile = await glossaryAndNote();

				await tab.setControlValue(sourceKey('gone'), NOTE);

				expect(profile.sourcePath).toBeUndefined();
				expect(tab.getControlValue(sourceKey('gone'))).toBe('');
			});
		});

		it('offers no model list for the engine that serves none', () => {
			// The local engine runs a binary against a file on disk, so its
			// page holds the paths and no catalogue at all.
			const page = pageOf(
				tab.getSettingDefinitions(),
				EngineLabel.LocalWhisper,
			);
			const [block] = page.items as GroupDefinition[];

			expect((block?.items ?? []).map((item) => item.name ?? '')).toEqual(
				['whisper.cpp binary path', 'Model path', 'Extra arguments'],
			);
		});
	});

	describe('section-scoped re-rendering', () => {
		/** display() plus the async capability load and device fills. */
		async function renderAndSettle(): Promise<void> {
			openSettingTab(tab);
			await tick();
		}

		/** Toggles the named setting the way a click would. */
		function toggleSetting(name: string): void {
			rowToggle(settingRow(tab.containerEl, name)).click();
		}

		it('redraws only its own section when a reveal toggle flips', async () => {
			await renderAndSettle();
			const enumerateCalls = jest.mocked(
				navigator.mediaDevices.enumerateDevices,
			).mock.calls.length;

			// "Save near active file" reveals one row inside the storage
			// section. Sending it through the tab-wide rerender would rebuild
			// every row and restart the device enumeration behind the input
			// dropdowns, which no storage setting can affect.
			toggleSetting('Save recordings near active file');
			await tick();

			expect(mockSettings.saveNearActiveFile).toBe(true);
			expect(
				jest.mocked(navigator.mediaDevices.enumerateDevices).mock.calls,
			).toHaveLength(enumerateCalls);
		});

		it('reveals the newly applicable row in the redrawn section', async () => {
			await renderAndSettle();

			toggleSetting('Save recordings near active file');
			await tick();

			const names = renderedNames(tab.containerEl);
			expect(names).toContain('Active file subfolder');
			// The section is redrawn, not appended to.
			expect(
				names.filter((n) => n === 'Save recordings near active file'),
			).toHaveLength(1);
		});

		it('keeps the sections it did not redraw on screen', async () => {
			await renderAndSettle();

			toggleSetting('Save recordings near active file');
			await tick();

			const names = renderedNames(tab.containerEl);
			expect(names).toContain('File prefix');
			expect(names).toContain('Enhanced audio player');
			expect(names).toContain('Debug mode');
		});
	});

	// The switch is live on the one engine that reads the request, and the
	// three others decide per-word timing for themselves. Seeded from storage,
	// the row then showed a position its own description contradicted: on
	// Deepgram, a disabled switch turned off directly beneath a sentence
	// saying the words come back on every run. What the row shows is what the
	// run will produce, which is what the per-run dialog has always shown.
	describe('the word-timestamp row against the engine that decides it', () => {
		/** Whether the word-timestamp switch is rendered on. */
		function wordTimestampsOn(): boolean {
			return rowToggleOn(
				settingRow(tab.containerEl, 'Word-level timestamps'),
			);
		}

		beforeEach(() => {
			mockSettings.transcriptionEnabled = true;
			// A preset's page has a row of the same name for the preset's own
			// choice; these tests read the row of the settings.
			mockSettings.profiles = mockSettings.profiles.filter(
				(profile) => profile.kind !== 'runPreset',
			);
		});

		it('shows the switch on for an engine that always returns the words', () => {
			mockSettings.transcriptionProvider =
				TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM;
			mockSettings.transcriptionWordTimestamps = false;

			openSettingTab(tab);

			expect(wordTimestampsOn()).toBe(true);
		});

		it('shows the switch off for an engine that never returns them', () => {
			mockSettings.transcriptionProvider =
				TRANSCRIPTION_PROVIDER_IDS.GEMINI;
			mockSettings.transcriptionWordTimestamps = true;

			openSettingTab(tab);

			expect(wordTimestampsOn()).toBe(false);
		});

		it('shows the stored choice on the engine that reads the request', () => {
			mockSettings.transcriptionProvider =
				TRANSCRIPTION_PROVIDER_IDS.WHISPER_API;
			mockSettings.transcriptionWordTimestamps = true;

			openSettingTab(tab);

			expect(wordTimestampsOn()).toBe(true);
		});

		// What the engine does is not an answer to what the user asked for, so
		// the choice waits where they left it rather than being rewritten by
		// the engine that was selected in the meantime.
		it('leaves the stored choice alone whatever the engine does with it', () => {
			mockSettings.transcriptionProvider =
				TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM;
			mockSettings.transcriptionWordTimestamps = false;

			openSettingTab(tab);

			expect(mockSettings.transcriptionWordTimestamps).toBe(false);
		});
	});

	// The speaker rows say whether a run produces labels, a sentence built
	// once per read of the tree. Turning diarization on left Include speakers
	// enabled and still saying that nothing produces labels.
	it('reads the speaker rows again when diarization is switched', async () => {
		mockSettings.transcriptionEnabled = true;
		mockSettings.transcriptionProvider =
			TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM;
		mockSettings.transcriptionDiarize = false;
		mockSettings.profiles = mockSettings.profiles.filter(
			(profile) => profile.kind !== 'runPreset',
		);
		openSettingTab(tab);
		const speakers = (): string =>
			rowDescription(settingRow(tab.containerEl, 'Include speakers'));
		expect(speakers()).toBe(NO_SPEAKERS);

		rowToggle(settingRow(tab.containerEl, 'Speaker diarization')).click();
		await tick();

		expect(mockSettings.transcriptionDiarize).toBe(true);
		expect(speakers()).toBe(optionHelp('speakers', mockSettings));
		expect(speakers()).not.toBe(NO_SPEAKERS);
	});

	describe('platform gating of the settings UI', () => {
		afterEach(() => {
			useDesktopPlatform();
		});

		/** A rendered setting row, by its displayed name. */
		function rowNamed(name: string): HTMLElement {
			return settingRow(tab.containerEl, name);
		}

		/** Whether a row is rendered dimmed (blocked on this platform). */
		function rowDimmed(name: string): boolean {
			return rowNamed(name).classList.contains('aar-setting-disabled');
		}

		/** The row's dropdown, when its control is one. */
		function dropdownIn(name: string): HTMLSelectElement {
			return rowSelect(rowNamed(name));
		}

		it('keeps the hardware rows interactive on desktop', () => {
			openSettingTab(tab);

			expect(rowDimmed('Input device')).toBe(false);
			expect(rowDimmed('Sample rate')).toBe(false);
			expect(rowDimmed('Split recordings automatically')).toBe(false);
			expect(rowDimmed('Enable multi-track recording')).toBe(false);
			expect(dropdownIn('Input device').disabled).toBe(false);
			expect(dropdownIn('Sample rate').disabled).toBe(false);
		});

		it('blocks device, sample-rate, and channel selection on mobile', () => {
			setPlatform({ isMobile: true });
			const defs = tab.getSettingDefinitions();
			const disabledOf = (name: string): boolean => {
				const disabled = rowOf(defs, 'Audio input', name).control
					?.disabled;
				return typeof disabled === 'function'
					? disabled()
					: disabled === true;
			};

			expect(disabledOf('Input device')).toBe(true);
			expect(disabledOf('Sample rate')).toBe(true);
			expect(disabledOf('Recording channels')).toBe(true);
		});

		// A switch synced from a desktop where the feature works reads as OFF
		// here, so the toggle never claims a result this device cannot give.
		// The stored value is left alone so it survives the sync back.
		it('shows multi-track recording switched off where the platform cannot honour it', () => {
			mockSettings.enableMultiTrack = true;
			setPlatform({ isMobile: true });

			openSettingTab(tab);

			expect(rowToggleOn(rowNamed('Enable multi-track recording'))).toBe(
				false,
			);
			// Left alone in storage, so a sync back to a desktop restores it
			expect(mockSettings.enableMultiTrack).toBe(true);
		});

		// Auto-split is honoured on every platform: a mobile session already
		// rotates parts at the buffer boundary, and the setting only moves
		// that boundary, which is also what bounds a crash's loss there.
		it('shows automatic splitting switched on for a mobile device', () => {
			mockSettings.autoSplitEnabled = true;
			setPlatform({ isMobile: true });

			openSettingTab(tab);

			expect(
				rowToggleOn(rowNamed('Split recordings automatically')),
			).toBe(true);
		});

		it.each([
			{
				name: 'multi-track recording',
				row: 'Enable multi-track recording',
				key: 'enableMultiTrack' as const,
			},
			{
				name: 'automatic splitting',
				row: 'Split recordings automatically',
				key: 'autoSplitEnabled' as const,
			},
		])('shows $name switched on where it does work', ({ row, key }) => {
			mockSettings[key] = true;

			openSettingTab(tab);

			expect(rowToggleOn(rowNamed(row))).toBe(true);
		});

		it('blocks recording formats the device cannot produce (iOS profile)', async () => {
			// iOS WKWebView: MediaRecorder records audio/mp4 only; with no
			// working offline encoders, everything unrecordable is blocked.
			setPlatform({ isMobile: true });
			(
				(global as Record<string, unknown>).MediaRecorder as {
					isTypeSupported: jest.Mock;
				}
			).isTypeSupported.mockImplementation(
				(type: string) => type === 'audio/mp4',
			);
			openSettingTab(tab);
			// The availability probe is async: let it annotate the options
			await tick();

			const options = new Map(
				Array.from(dropdownIn('Recording format').options).map(
					(option) => [option.value, option.disabled],
				),
			);
			expect(options.get('mp4')).toBe(false);
			// m4a IS an mp4 container: recordable via the canonical
			// audio/mp4 MIME and saved with the .m4a extension
			expect(options.get('m4a')).toBe(false);
			// WAV still works: recorded via the mp4 intermediate, encoded
			// by the plugin's own WAV writer
			expect(options.get('wav')).toBe(false);
			for (const format of ['webm', 'ogg', 'mp3', 'flac', 'aac']) {
				expect(options.get(format)).toBe(true);
			}
		});

		it('names the fallback format when the stored format is blocked (iOS profile)', async () => {
			// The plugin default (webm) synced onto an iOS-like device:
			// the note must say what recordings actually produce
			setPlatform({ isMobile: true });
			mockSettings.recordingFormat = 'webm';
			(
				(global as Record<string, unknown>).MediaRecorder as {
					isTypeSupported: jest.Mock;
				}
			).isTypeSupported.mockImplementation(
				(type: string) => type === 'audio/mp4',
			);
			openSettingTab(tab);
			await tick();

			const note = el(
				rowNamed('Recording format'),
				SETTING.formatFallbackNote,
			);
			// The reason names the audio that was asked about, so a user can
			// tell a missing encoder from a rate or layout it refuses.
			expect(note.textContent).toContain(
				'The format "webm" cannot be encoded at 44.1 kHz with 2 channels on this device.',
			);
			expect(note.textContent).toContain('saved as MP4 instead');
		});

		it('keeps every recordable format selectable on a permissive desktop profile', async () => {
			openSettingTab(tab);
			await tick();

			const options = Array.from(dropdownIn('Recording format').options);
			expect(options.length).toBeGreaterThan(0);
			for (const option of options) {
				expect(option.disabled).toBe(false);
			}
			expect(
				maybeEl(
					rowNamed('Recording format'),
					SETTING.formatFallbackNote,
				),
			).toBeNull();
		});
	});
});

describe('AudioRecorderSettingTab profile catalogues', () => {
	let tab: AudioRecorderSettingTab;
	let mockSettings: AudioRecorderSettings;
	let saveSettings: jest.Mock;

	/** Every item in the definition tree, flattened depth-first. */
	function everyItem(items: readonly unknown[]): Record<string, unknown>[] {
		const found: Record<string, unknown>[] = [];
		for (const item of items) {
			const entry = item as Record<string, unknown>;
			found.push(entry);
			if (Array.isArray(entry['items'])) {
				found.push(...everyItem(entry['items'] as unknown[]));
			}
		}
		return found;
	}

	/**
	 * The action of the named row on the page of the named profile.
	 * @param profileName - The profile whose page holds the row
	 * @param rowName - The row's name
	 * @returns The action the row runs when pressed
	 */
	function profileAction(profileName: string, rowName: string): () => void {
		const page = everyItem(tab.getSettingDefinitions()).find(
			(item) => item['name'] === profileName && 'items' in item,
		);
		if (!page) {
			throw new Error(`No page for the profile "${profileName}"`);
		}
		const row = everyItem(page['items'] as unknown[]).find(
			(item) => item['name'] === rowName,
		);
		if (!row || typeof row['action'] !== 'function') {
			throw new Error(`No "${rowName}" action on "${profileName}"`);
		}
		return row['action'] as () => void;
	}

	/** The most recent profile-name dialog. */
	function lastPrompt(): ProfileNamePrompt {
		return at(mockProfileDialogs, mockProfileDialogs.length - 1);
	}

	beforeEach(() => {
		mockProfileDialogs.length = 0;

		mockSettings = defaultSettings();
		mockSettings.profiles = [
			dictionaryProfile('a', 'Legal', 'tort'),
			dictionaryProfile('b', 'Medical', 'triage'),
		];
		mockSettings.selectedProfileIds = {
			...DEFAULT_SETTINGS.selectedProfileIds,
			dictionary: 'a',
		};

		saveSettings = jest.fn().mockResolvedValue(undefined);
		tab = new AudioRecorderSettingTab(
			new App(),
			partial<AudioRecorderPluginInterface>({
				settings: mockSettings,
				saveSettingsInBackground: saveSettings,
				manifest: {
					id: 'advanced-audio-recorder',
					name: PLUGIN_MANIFEST_NAME,
				},
			}),
		);
	});

	it('offers the current name when renaming, so it can be edited', () => {
		profileAction('Legal', 'Rename profile')();

		expect(lastPrompt().initial).toBe('Legal');
		expect(lastPrompt().confirmText).toBe('Rename');
	});

	it('renames the profile of settings that arrived while the dialog was open', async () => {
		profileAction('Legal', 'Rename profile')();
		const arrived = {
			...mockSettings,
			profiles: mockSettings.profiles.map((profile) => ({ ...profile })),
		};
		tab.plugin.settings = arrived;

		lastPrompt().onSubmit('Contracts');
		await tick();

		expect(at(glossaries(arrived), 0).name).toBe('Contracts');
	});

	it('leaves the settings alone when the profile being renamed is gone by then', async () => {
		profileAction('Legal', 'Rename profile')();
		tab.plugin.settings = { ...mockSettings, profiles: [] };

		lastPrompt().onSubmit('Contracts');
		await tick();

		expect(saveSettings).not.toHaveBeenCalled();
	});

	it('stores the new name and leaves the page it just renamed', async () => {
		// The title above the page is written as it opens, so staying on it
		// would show the old name.
		profileAction('Legal', 'Rename profile')();

		lastPrompt().onSubmit('Contracts');
		await tick();

		expect(at(glossaries(mockSettings), 0).name).toBe('Contracts');
		expect(saveSettings).toHaveBeenCalledTimes(1);
		expect(jest.mocked(closeSettingsPage)).toHaveBeenCalledTimes(1);
	});

	it.each([
		{
			name: 'an empty name',
			candidate: '',
			expected: 'Give the profile a name.',
		},
		{
			name: 'a name another profile already uses',
			candidate: 'Medical',
			expected: 'Another profile already uses this name.',
		},
	])('refuses $name', ({ candidate, expected }) => {
		profileAction('Legal', 'Rename profile')();

		expect(lastPrompt().rejection?.(candidate)).toBe(expected);
	});

	it('accepts a profile keeping the name it already has', () => {
		// Opening rename and pressing Rename unchanged is not a clash with
		// itself.
		profileAction('Legal', 'Rename profile')();

		expect(lastPrompt().rejection?.('Legal')).toBeUndefined();
	});

	it('deletes the profile and leaves its page', async () => {
		profileAction('Medical', 'Delete profile')();
		await tick();

		expect(glossaries(mockSettings).map((profile) => profile.name)).toEqual(
			['Legal'],
		);
		expect(jest.mocked(closeSettingsPage)).toHaveBeenCalledTimes(1);
	});

	it('moves the selection off a profile it deletes', async () => {
		profileAction('Legal', 'Delete profile')();
		await tick();

		expect(mockSettings.selectedProfileIds.dictionary).toBe('b');
	});

	describe('a transcription preset', () => {
		/** The row key of one option of the preset under test. */
		const optionKey = (param: string, id = 'p'): string =>
			`profile.runPreset.option.${param}#${id}`;

		/** The preset under test, as stored. */
		const lesson = (): StoredProfile =>
			at(
				mockSettings.profiles.filter(
					(profile) => profile.kind === 'runPreset',
				),
				0,
			);

		/** The names of the rows on a profile's page. */
		const rowNames = (profileName: string): unknown[] => {
			const page = everyItem(tab.getSettingDefinitions()).find(
				(item) => item['name'] === profileName && 'items' in item,
			);
			return everyItem((page?.['items'] ?? []) as unknown[]).map(
				(item) => item['name'],
			);
		};

		beforeEach(() => {
			mockSettings.transcriptionEnabled = true;
			mockSettings.profiles = [
				...mockSettings.profiles,
				profileOf('llmCleanup', 'c', 'Lessons', 'Clean it.'),
				profileOf(
					'runPreset',
					'p',
					'Lesson',
					'engine: gemini\ndictionary: Legal\ncleanup: Lessons',
				),
			];
		});

		it('shows the options as rows on its page, and its text no longer', () => {
			expect(rowNames('Lesson')).toEqual(
				expect.arrayContaining([
					'Transcription engine',
					'Transcription model',
					'Language',
					'Speaker diarization',
					'Post-processing engine',
					'Chapter guidance profile',
				]),
			);
		});

		/** Every row of the tree with a control, by its control key. */
		const namesByKey = (): Map<string, string[]> => {
			const names = new Map<string, string[]>();
			for (const item of everyItem(tab.getSettingDefinitions())) {
				const control = item['control'] as { key?: string } | undefined;
				if (control?.key !== undefined) {
					names.set(control.key, [
						...(names.get(control.key) ?? []),
						String(item['name']),
					]);
				}
			}
			return names;
		};

		// The option tables are the one place an option is declared, its
		// name included: a row that retyped it drifted, so the preset page
		// called a switch one thing and the settings page another.
		it('names every option as the settings rows that set the same setting', () => {
			const names = namesByKey();
			const options = [
				LANGUAGE,
				...CHOICES,
				...SWITCHES,
				...TEXTS,
				...NUMBERS,
			];
			const named = options.map((option) => ({
				param: option.param,
				names: [
					...new Set([
						...(names.get(option.setting) ?? []),
						...(names.get(optionKey(option.param)) ?? []),
					]),
				],
			}));

			expect(named).toEqual(
				options.map((option) => ({
					param: option.param,
					names: [option.label],
				})),
			);
		});

		it('names every profile picker as the settings name the profile it picks', () => {
			const names = namesByKey();
			const named = PROFILES.map((option) => ({
				param: option.param,
				names: [
					...new Set([
						...(names.get(profileKind(option.kind).selectionKey) ??
							[]),
						...(names.get(optionKey(option.param)) ?? []),
					]),
				],
			}));

			expect(named).toEqual(
				PROFILES.map((option) => ({
					param: option.param,
					names: [profileKind(option.kind).selectionName],
				})),
			);
		});

		it('refuses on its Language row what the settings Language row refuses', () => {
			const validators = everyItem(tab.getSettingDefinitions())
				.map(
					(item) =>
						item['control'] as { key?: string; validate?: unknown },
				)
				.filter(
					(control) =>
						control?.key === LANGUAGE.setting ||
						control?.key === optionKey(LANGUAGE_PARAM),
				)
				.map(
					(control) => control.validate as (value: string) => unknown,
				);

			expect(validators).toHaveLength(2);
			for (const validate of validators) {
				expect(validate('polish')).toEqual(expect.any(String));
				expect(validate('pl uk')).toEqual(expect.any(String));
				expect(validate('pl, uk')).toBeUndefined();
			}
		});

		it('keeps the pages of the other kinds as they were', () => {
			expect(rowNames('Legal')).not.toContain('Transcription engine');
		});

		it('reads an option through its row, as the control shows it', () => {
			expect(tab.getControlValue(optionKey('engine'))).toBe('gemini');
			expect(tab.getControlValue(optionKey('dictionary'))).toBe('Legal');
			expect(tab.getControlValue(optionKey('diarize'))).toBe(false);
		});

		it('reads the row of a preset that is gone as the settings have it', () => {
			expect(tab.getControlValue(optionKey('engine', 'gone'))).toBe(
				mockSettings.transcriptionProvider,
			);
			expect(tab.getControlValue(optionKey('diarize', 'gone'))).toBe(
				false,
			);
		});

		it('writes a switch into the text of the preset and saves', async () => {
			await tab.setControlValue(optionKey('diarize'), true);

			expect(lesson().body.split('\n')).toContain('diarize: on');
			expect(saveSettings).toHaveBeenCalledTimes(1);
		});

		it('takes the model of an engine picked on its row', async () => {
			mockSettings.deepgramModel = 'nova-x';

			await tab.setControlValue(optionKey('engine'), 'deepgram');

			expect(lesson().body.split('\n')).toEqual(
				expect.arrayContaining(['engine: deepgram', 'model: nova-x']),
			);
		});

		it('keeps typed text at once and leaves the write to disk for later', () => {
			void tab.setControlValue(optionKey('language'), 'pl, uk');

			expect(lesson().body.split('\n')).toContain('language: pl, uk');
			expect(saveSettings).not.toHaveBeenCalled();
		});

		it('saves nothing new into a preset that is gone', async () => {
			const before = lesson().body;

			await tab.setControlValue(optionKey('diarize', 'gone'), true);

			expect(lesson().body).toBe(before);
		});

		// A preset names a profile by its name: renamed under it, the
		// profile left the preset unable to run.
		it('follows a profile it names to the name the profile is given', async () => {
			profileAction('Legal', 'Rename profile')();
			lastPrompt().onSubmit('Contracts');
			await tick();

			expect(lesson().body.split('\n')).toContain(
				'dictionary: Contracts',
			);
			expect(tab.getControlValue(optionKey('dictionary'))).toBe(
				'Contracts',
			);
		});

		it('names none once a profile it names is deleted', async () => {
			profileAction('Legal', 'Delete profile')();
			await tick();

			expect(lesson().body.split('\n')).toContain('dictionary: none');
			expect(tab.getControlValue(optionKey('engine'))).toBe('gemini');
		});

		it('copies itself under a free name and leaves its page', async () => {
			profileAction('Lesson', 'Duplicate profile')();
			await tick();

			const presets = mockSettings.profiles.filter(
				(profile) => profile.kind === 'runPreset',
			);
			expect(presets.map((profile) => profile.name)).toEqual([
				'Lesson',
				'Lesson copy',
			]);
			expect(at(presets, 1).body).toBe(lesson().body);
			expect(at(presets, 1).id).not.toBe('p');
			expect(jest.mocked(closeSettingsPage)).toHaveBeenCalledTimes(1);
		});

		it('copies a profile of any kind', async () => {
			profileAction('Legal', 'Duplicate profile')();
			await tick();

			expect(
				glossaries(mockSettings).map((profile) => profile.name),
			).toContain('Legal copy');
		});

		it('starts a new preset as the whole run the settings make', async () => {
			mockSettings.transcriptionLanguage = 'de';
			const page = everyItem(tab.getSettingDefinitions()).find(
				(item) =>
					item['name'] === 'Transcription presets' && 'items' in item,
			);
			const list = everyItem((page?.['items'] ?? []) as unknown[]).find(
				(item) => item['type'] === 'list',
			);

			(list?.['addItem'] as { action: () => void }).action();
			await tick();

			const added = at(
				mockSettings.profiles.filter(
					(profile) => profile.kind === 'runPreset',
				),
				1,
			);
			expect(added.body.split('\n')).toEqual(
				expect.arrayContaining([
					'language: de',
					`engine: ${mockSettings.transcriptionProvider}`,
					'diarize: off',
					'dictionary: Legal',
				]),
			);
		});

		it('calls picking no preset the default of the general settings', () => {
			const picker = everyItem(tab.getSettingDefinitions()).find(
				(item) => item['name'] === 'Default preset',
			);

			expect(
				(picker?.['control'] as { options: Record<string, string> })
					.options[''],
			).toBe('Default (general settings)');
		});

		describe('kept as a template file', () => {
			const FILE = 'Templates/Daily sync.md';
			const choiceKey = 'profile.runPreset.choice#p';
			const fileKey = 'profile.runPreset.note#p';
			const lessonPage = (): GroupDefinition =>
				pageOf(tab.getSettingDefinitions(), 'Lesson');

			beforeEach(() => {
				asMockVault(tab.app.vault).seed([
					{
						path: FILE,
						content:
							'---\naar:\n  engine: deepgram\n---\n# {{nosuchvariable}}\n',
					},
				]);
			});

			/** The preset, switched to a template file and pointed at it. */
			const pickFile = async (): Promise<StoredProfile> => {
				// The tree declares the keys the rows are written through.
				tab.getSettingDefinitions();
				await tab.setControlValue(choiceKey, 'templateFile');
				await tab.setControlValue(fileKey, FILE);
				return lesson();
			};

			it('is offered on the Source row, and names the file it reads', async () => {
				const source = rowIn(lessonPage(), 'Source');
				expect(
					(source.control as { options: Record<string, string> })
						.options,
				).toEqual({
					typed: 'Typed text',
					note: 'Note',
					templateFile: 'Template file',
				});

				const preset = await pickFile();

				expect(tab.getControlValue(choiceKey)).toBe('templateFile');
				expect(preset.sourcePath).toBe(FILE);
				expect(rowIn(lessonPage(), 'Source').desc).toBe(
					`Uses the options and the note template of ${FILE}.`,
				);
			});

			// A copy is the same kind of preset as its original: a template
			// file preset copied must still read its file and its template.
			it('copies the preset as a template file preset, reading the same file', async () => {
				const preset = await pickFile();
				preset.noteTemplate = '# {{title}}\n';

				profileAction('Lesson', 'Duplicate profile')();
				await tick();

				const copy = at(
					mockSettings.profiles.filter(
						(profile) => profile.name === 'Lesson copy',
					),
					0,
				);
				expect(copy).toMatchObject({
					kind: 'runPreset',
					sourcePath: FILE,
					noteTemplate: '# {{title}}\n',
					body: preset.body,
				});
				expect(copy.id).not.toBe(preset.id);
			});

			it('checks the note template of the file as any note template is checked', async () => {
				const preset = await pickFile();
				// What the store reads into the preset as the file is read.
				preset.noteTemplate = '# {{nosuchvariable}}\n';

				const row = rowIn(lessonPage(), 'Template variables');

				expect(row.desc).toEqual(
					expect.stringContaining('nosuchvariable'),
				);
			});

			it('keeps the options of the file as typed options on a switch back to typed text', async () => {
				const preset = await pickFile();
				preset.noteTemplate = '# {{title}}\n';

				await tab.setControlValue(choiceKey, 'typed');

				expect(preset.body).toBe('engine: deepgram');
				expect('noteTemplate' in preset).toBe(false);
				expect('sourcePath' in preset).toBe(false);
			});

			it('saves the preset without the file on a switch to a note', async () => {
				const preset = await pickFile();
				saveSettings.mockClear();

				await tab.setControlValue(choiceKey, 'note');

				expect(saveSettings).toHaveBeenCalledTimes(1);
				expect('sourcePath' in preset).toBe(false);
				expect(tab.getControlValue(choiceKey)).toBe('note');
			});

			it('keeps the typed options in force, and shows them no form, until a file is picked', async () => {
				tab.getSettingDefinitions();
				saveSettings.mockClear();

				await tab.setControlValue(choiceKey, 'templateFile');

				expect(saveSettings).not.toHaveBeenCalled();
				expect('noteTemplate' in lesson()).toBe(false);
				expect(tab.getControlValue(choiceKey)).toBe('templateFile');
				expect(rowIn(lessonPage(), 'Source').desc).toBe(
					'No template file picked yet. Uses the options typed in the settings.',
				);
				expect(rowNames('Lesson')).not.toContain(
					'Transcription engine',
				);
				expect(rowNames('Lesson')).toContain('Template file');
			});

			it('reads a Source value the row does not offer as typed text', async () => {
				const preset = await pickFile();

				await tab.setControlValue(choiceKey, 'clipboard');

				expect(tab.getControlValue(choiceKey)).toBe('typed');
				expect('sourcePath' in preset).toBe(false);
			});

			it('leaves its options to the file, whatever a row of its page is set to', async () => {
				const preset = await pickFile();
				const body = preset.body;

				await tab.setControlValue(optionKey('engine'), 'gemini');

				expect(preset.body).toBe(body);
			});
		});

		it('keeps the presets in a block of their own, counted on the entry', () => {
			const block = everyItem(tab.getSettingDefinitions()).find(
				(item) => item['heading'] === 'Presets',
			);
			const entries = (block?.['items'] ?? []) as Array<
				Record<string, unknown>
			>;
			const catalogue = entries.find(
				(item) => item['name'] === 'Transcription presets',
			);

			expect(entries.map((item) => item['name'])).toEqual([
				'Default preset',
				'Transcription presets',
			]);
			expect((catalogue?.['displayValue'] as () => string)()).toBe(
				'1 preset',
			);
		});
	});

	/**
	 * The reorder handler of one catalogue's list, as the framework calls it
	 * after a drag. Named by catalogue, since the tab declares one list per
	 * kind of profile and they all carry the handler.
	 * @param heading - The catalogue's page name, e.g. "Dictionary profiles"
	 * @returns The handler declared on that catalogue's list
	 */
	function reorderProfiles(
		heading: string,
	): (from: number, to: number) => void {
		const page = everyItem(tab.getSettingDefinitions()).find(
			(item) => item['name'] === heading && 'items' in item,
		);
		if (!page) {
			throw new Error(`No catalogue page called "${heading}"`);
		}
		const list = everyItem(page['items'] as unknown[]).find(
			(item) => item['type'] === 'list',
		);
		if (!list || typeof list['onReorder'] !== 'function') {
			throw new Error(`No reorderable list under "${heading}"`);
		}
		return list['onReorder'] as (from: number, to: number) => void;
	}

	it('stores the order a profile was dragged into', async () => {
		reorderProfiles('Dictionary profiles')(1, 0);
		await tick();

		expect(glossaries(mockSettings).map((profile) => profile.name)).toEqual(
			['Medical', 'Legal'],
		);
		expect(saveSettings).toHaveBeenCalledTimes(1);
	});

	it('leaves the selection on the profile that was in use', async () => {
		// The order is presentation; which profile a run applies is not.
		reorderProfiles('Dictionary profiles')(1, 0);
		await tick();

		expect(mockSettings.selectedProfileIds.dictionary).toBe('a');
	});

	it.each([
		{ name: 'a drop on the same position', from: 1, to: 1 },
		{ name: 'an index the list does not hold', from: 4, to: 0 },
	])('writes nothing for $name', async ({ from, to }) => {
		reorderProfiles('Dictionary profiles')(from, to);
		await tick();

		expect(glossaries(mockSettings).map((profile) => profile.name)).toEqual(
			['Legal', 'Medical'],
		);
		expect(saveSettings).not.toHaveBeenCalled();
	});

	it.each([
		{ name: 'renaming', row: 'Rename profile' },
		{ name: 'deleting', row: 'Delete profile' },
	])('does nothing when $name a profile that is already gone', ({ row }) => {
		// The page can still be open on a profile a sync just removed.
		const act = profileAction('Medical', row);
		mockSettings.profiles = [at(glossaries(mockSettings), 0)];

		expect(act).not.toThrow();
		expect(mockProfileDialogs).toHaveLength(0);
		expect(saveSettings).not.toHaveBeenCalled();
	});
});

describe('AudioRecorderSettingTab describing the recording formats', () => {
	let tab: AudioRecorderSettingTab;
	let mockSettings: AudioRecorderSettings;

	/** The compression note the tab writes for a format. */
	function describeFormat(format: string): string {
		return (
			tab as unknown as {
				getCompressionDescription: (format: string) => string;
			}
		).getCompressionDescription(format);
	}

	beforeEach(() => {
		mockSettings = defaultSettings();
		tab = tabOver(mockSettings);
		(global as Record<string, unknown>).MediaRecorder = {
			isTypeSupported: jest.fn(() => false),
		};
	});

	it('says WAV is uncompressed, since its size is what surprises people', () => {
		expect(describeFormat('wav')).toContain('Uncompressed WAV');
	});

	it('says a format the recorder cannot produce goes through the encoder', () => {
		expect(describeFormat('mp3')).toContain('offline encoding');
	});

	it('says a format the recorder produces is saved straight out of it', () => {
		(
			(global as Record<string, unknown>).MediaRecorder as {
				isTypeSupported: jest.Mock;
			}
		).isTypeSupported = jest.fn(() => true);

		expect(describeFormat('webm')).toContain('directly from recorder');
	});

	it('treats every format as offline where MediaRecorder does not exist', () => {
		// Obsidian on a platform without MediaRecorder still opens settings;
		// the note must not throw on the missing global.
		const previous = (global as Record<string, unknown>).MediaRecorder;
		delete (global as Record<string, unknown>).MediaRecorder;
		try {
			expect(describeFormat('mp3')).toContain('offline encoding');
		} finally {
			(global as Record<string, unknown>).MediaRecorder = previous;
		}
	});
});

describe('AudioRecorderSettingTab probing the output rows', () => {
	let tab: AudioRecorderSettingTab;
	let mockSettings: AudioRecorderSettings;
	/** The device a case is running on, restored after it. */
	let device: InstalledMock<AudioContextDouble> | null = null;

	/** The dropdown the format row rendered, and the description beside it. */
	function formatRow(): {
		dropdown: HTMLSelectElement;
		descEl: HTMLElement;
	} {
		openSettingTab(tab);
		const row = settingRow(tab.containerEl, 'Recording format');
		return {
			dropdown: rowSelect(row),
			descEl: el(row, SETTING.description),
		};
	}

	/** The dropdown the bitrate row rendered. */
	function bitrateRow(): HTMLSelectElement {
		openSettingTab(tab);
		return rowSelect(settingRow(tab.containerEl, 'Audio bitrate'));
	}

	/**
	 * Renders the bitrate row and lets its encoder probe answer.
	 * @returns The dropdown, once blocking has been applied
	 */
	async function probedBitrateRow(): Promise<HTMLSelectElement> {
		const dropdown = bitrateRow();
		await tick();
		return dropdown;
	}

	/** The description the bitrate row is currently showing. */
	function bitrateDescription(): string {
		return (
			el(
				settingRow(tab.containerEl, 'Audio bitrate'),
				SETTING.description,
			).textContent ?? ''
		);
	}

	/**
	 * One channel, which every mono recording mode hands the encoder. Declared
	 * here rather than imported from the downmix module: this file sits at the
	 * unit layer's cap of four src imports, which `scripts/layer-check.mjs`
	 * enforces.
	 */
	const MONO_CHANNEL_COUNT = 1;

	/**
	 * Scripts a platform encoder that takes everything from one rate upward,
	 * which is the shape of the AAC encoders that refuse the low end. The
	 * floor is answered per layout, because that is how those encoders answer
	 * it: two channels in one frame need more bits than one, so a rate a mono
	 * capture reaches is refused for the same capture in stereo.
	 * @param lowest - The lowest bitrate the encoder accepts, in bps
	 * @param lowestInStereo - The same for a two-channel capture, where this
	 *   encoder puts its floor higher
	 */
	function acceptBitratesFrom(
		lowest: number,
		lowestInStereo: number = lowest,
	): void {
		const { probeOfflineEncodingSupport } = jest.requireMock<
			typeof import('src/audio/AudioEncoder')
		>('src/audio/AudioEncoder');

		jest.mocked(probeOfflineEncodingSupport).mockImplementation(
			(
				_format: string,
				quality?: { bitrate?: number; numberOfChannels?: number },
			) =>
				Promise.resolve(
					(quality?.bitrate ?? 0) >=
						(quality?.numberOfChannels === MONO_CHANNEL_COUNT
							? lowest
							: lowestInStereo),
				),
		);
	}

	/**
	 * The bitrates the row is offering now, read without drawing the tab
	 * again: what a write left on screen is the whole question in the cases
	 * below.
	 */
	function shownBitrates(): string[] {
		return rowOptionValues(settingRow(tab.containerEl, 'Audio bitrate'));
	}

	/**
	 * Narrows what this browser claims to record. The suite's default accepts
	 * every type, which no real browser does and which decides whether a
	 * lossless target is captured through an intermediate or written itself.
	 * @param mimeType - The only MIME type MediaRecorder answers yes to
	 */
	function recordsOnly(mimeType: string): void {
		(
			(global as Record<string, unknown>).MediaRecorder as {
				isTypeSupported: jest.Mock;
			}
		).isTypeSupported.mockImplementation(
			(candidate: string) => candidate === mimeType,
		);
	}

	/** The text the output summary row rendered. */
	function summaryText(): string {
		openSettingTab(tab);
		const row = settingRow(tab.containerEl, 'Output summary');
		return el(row, SETTING.description).textContent ?? '';
	}

	beforeEach(() => {
		Object.defineProperty(global, 'navigator', {
			value: {
				mediaDevices: {
					enumerateDevices: jest.fn().mockResolvedValue([]),
					getUserMedia: jest.fn(),
					addEventListener: jest.fn(),
					removeEventListener: jest.fn(),
				},
			},
			writable: true,
		});

		(global as Record<string, unknown>).MediaRecorder = jest.fn();
		(
			(global as Record<string, unknown>).MediaRecorder as Record<
				string,
				unknown
			>
		).isTypeSupported = jest.fn().mockReturnValue(true);

		mockSettings = defaultSettings();
		// clearMocks keeps an implementation a test installed, and the probe
		// answer is what half the cases below set up.
		jest.mocked(
			jest.requireMock<typeof import('src/audio/AudioEncoder')>(
				'src/audio/AudioEncoder',
			).probeOfflineEncodingSupport,
		).mockImplementation(() => Promise.resolve(false));

		// Whether there is an encoder to ask at all is set the same way, by the
		// one case about an environment that has none.
		jest.mocked(
			jest.requireMock<typeof import('src/audio/AudioEncoder')>(
				'src/audio/AudioEncoder',
			).isOfflineEncodingSupported,
		).mockImplementation((format: string) =>
			['mp3', 'flac', 'wav', 'webm', 'ogg', 'mp4', 'm4a'].includes(
				format,
			),
		);

		tab = tabOver(mockSettings);
		device = null;
	});

	afterEach(() => {
		// A device rate one case installed must not decide the next one's
		// list; without the global the rows are cut at the requested rate.
		device?.restore();
	});

	it('leaves every format selectable when the probe itself fails', async () => {
		// A failed probe says nothing about the device. Blocking everything
		// would leave the user unable to pick any format at all; the
		// recording-start validation still catches a bad one.
		jest.mocked(listFormatAvailability).mockRejectedValueOnce(
			new Error('probe failed'),
		);

		const { dropdown, descEl } = formatRow();
		await tick();

		for (const option of Array.from(dropdown.options)) {
			expect(option.disabled).toBe(false);
		}
		expect(maybeEl(descEl, SETTING.formatFallbackNote)).toBeNull();
	});

	it('offers a stored format the registry does not know, so it stays selected', async () => {
		// A hand-edited config, or one from a newer version: without an
		// option for it the dropdown would silently show something else.
		mockSettings.recordingFormat = 'aiff';

		const { dropdown } = formatRow();
		await tick();

		expect(dropdown.value).toBe('aiff');
		expect(
			Array.from(dropdown.options).map((option) => option.value),
		).toContain('aiff');
	});

	it('stores the format the user picks', async () => {
		const { dropdown } = formatRow();

		dropdown.value = 'ogg';
		dropdown.dispatchEvent(new Event('change'));
		await tick();

		expect(mockSettings.recordingFormat).toBe('ogg');
	});

	it('offers only the bitrates the format and rate reach', () => {
		// MP3 at 44.1 kHz is MPEG-1 Layer III, whose table starts at 32 kbps.
		// A row offering 24 would promise a file LAME writes at 32 anyway.
		mockSettings.recordingFormat = 'mp3';
		mockSettings.sampleRate = 44100;

		const values = Array.from(bitrateRow().options).map(
			(option) => option.value,
		);

		expect(values).not.toContain('24000');
		expect(values[0]).toBe('32000');
	});

	it('offers the low rates once the device encodes at a rate that reaches them', () => {
		// The MPEG-2 tables, which MP3 uses below 32 kHz, start at 8 kbps.
		// It is the device's own rate that decides, because that is the rate
		// an offline encode runs at whatever the settings ask for.
		device = installAudioContextRate(22050);
		mockSettings.recordingFormat = 'mp3';
		mockSettings.sampleRate = 22050;

		expect(
			Array.from(bitrateRow().options).map((option) => option.value),
		).toContain('24000');
	});

	it('cuts the row at the rate the encoder writes at, not the one requested', () => {
		// 22.05 kHz in the settings is a 48 kHz file on this device, where
		// MP3 is MPEG-1 and starts at 32 kbps. Asked at the requested rate,
		// the row offered 24 kbps while the summary line beneath it, which
		// asks at the device rate, said 32: two answers for one stored value.
		device = installAudioContextRate(48000);
		mockSettings.recordingFormat = 'mp3';
		mockSettings.sampleRate = 22050;
		mockSettings.bitrate = 24000;

		const row = bitrateRow();

		expect(
			Array.from(row.options).map((option) => option.value),
		).not.toContain('24000');
		expect(row.value).toBe('32000');
		expect(summaryText()).toContain('MP3, 32 kbps');
	});

	it('lifts a stored bitrate the chosen format cannot write', () => {
		// What a format change leaves behind: the value is stored apart from
		// the format, so 24000 survives a move from WebM to MP3. The row shows
		// the rate MP3 will really write, and the summary line reads the same
		// function, so drawing the tab does not have to write the value back.
		mockSettings.recordingFormat = 'mp3';
		mockSettings.sampleRate = 44100;
		mockSettings.bitrate = 24000;

		expect(bitrateRow().value).toBe('32000');
		expect(summaryText()).toContain('MP3, 32 kbps');
	});

	it('does not rewrite the stored bitrate just by drawing the row', () => {
		// Rendering is not an edit. Writing the snapped value back left the
		// object holding a number the user never picked, which the next
		// unrelated save then put on disk.
		mockSettings.recordingFormat = 'mp3';
		mockSettings.sampleRate = 44100;
		mockSettings.bitrate = 24000;

		bitrateRow();

		expect(mockSettings.bitrate).toBe(24000);
	});

	it('does not move the bitrate of settings that arrived during the probe', async () => {
		// The answer is about the format that was replaced.
		acceptBitratesFrom(64000);
		mockSettings.recordingFormat = 'm4a';
		mockSettings.bitrate = 24000;
		bitrateRow();
		const arrived = { ...mockSettings, recordingFormat: 'webm' };
		tab.plugin.settings = arrived;

		await tick();

		expect(arrived.bitrate).toBe(24000);
	});

	it('stores a picked bitrate in settings that arrived under the open row', async () => {
		const dropdown = await probedBitrateRow();
		const arrived = { ...mockSettings };
		tab.plugin.settings = arrived;

		dropdown.value = '192000';
		dropdown.dispatchEvent(new Event('change'));
		await tick();

		expect(arrived.bitrate).toBe(192000);
	});

	it('offers only the bitrates this device can encode', async () => {
		// The AAC case: WebCodecs hands the limit to the platform encoder, so
		// only a probe can say where it lies. The values it refuses leave the
		// list rather than sitting in it dimmed, because a dimmed option a
		// select is already on stays selected and stays shown.
		acceptBitratesFrom(64000);
		mockSettings.recordingFormat = 'm4a';

		const dropdown = await probedBitrateRow();

		expect(
			Array.from(dropdown.options).map((option) => option.value),
		).toEqual([
			'64000',
			'96000',
			'128000',
			'160000',
			'192000',
			'256000',
			'320000',
		]);
	});

	it('moves the selection onto a rate the encoder accepts', async () => {
		acceptBitratesFrom(96000);
		mockSettings.recordingFormat = 'm4a';
		mockSettings.bitrate = 24000;

		expect((await probedBitrateRow()).value).toBe('96000');
		expect(mockSettings.bitrate).toBe(96000);
	});

	it('offers the stereo list the moment the channel row moves to it', async () => {
		// The row is filled from the layout the capture will have, and three
		// settings decide that layout from outside the row. Written without
		// the tree being read again, the tab kept offering the mono list for a
		// stereo capture until the settings tab was opened afresh, so the user
		// was picking among rates this encoder refuses.
		acceptBitratesFrom(32000, 96000);
		mockSettings.recordingFormat = 'm4a';
		mockSettings.recordingChannels = 'mono-mix';

		await probedBitrateRow();
		const inMono = shownBitrates();
		const channels = rowSelect(
			settingRow(tab.containerEl, 'Recording channels'),
		);
		channels.value = 'source';
		channels.dispatchEvent(new Event('change'));
		await tick();

		expect(inMono).toContain('32000');
		expect(shownBitrates()).not.toContain('32000');
		expect(at(shownBitrates(), 0)).toBe('96000');
	});

	it('says what narrowed the list once the encoder has answered', async () => {
		// The row is the only place a missing value is accounted for, so it
		// names what removed it rather than leaving a shorter list unexplained.
		acceptBitratesFrom(64000);
		mockSettings.recordingFormat = 'm4a';

		await probedBitrateRow();

		expect(bitrateDescription()).toContain(
			'The encoder on this device accepts only the values listed.',
		);
	});

	it('names the codec range that removed the values below it', async () => {
		// MP3 at 44.1 kHz is MPEG-1 Layer III, which has no table under
		// 32 kbps, and the row says so instead of silently starting there.
		mockSettings.recordingFormat = 'mp3';
		mockSettings.sampleRate = 44100;

		await probedBitrateRow();

		expect(bitrateDescription()).toContain(
			'MP3 at 44.1 kHz reaches 32-320 kbps.',
		);
	});

	it('sends the user to the format when the encoder accepts none of the rates', async () => {
		// The state the module-level probe mock produces, and the one a
		// Windows install reports for AAC at 22.05 kHz. No bitrate would
		// help, so the row keeps the codec's range to show and says what has
		// to change; the format row and the session start ask the same
		// question and answer it by falling back.
		mockSettings.recordingFormat = 'm4a';

		const dropdown = await probedBitrateRow();

		expect(Array.from(dropdown.options)).toHaveLength(10);
		expect(bitrateDescription()).toContain(
			'The encoder on this device cannot write AAC at 44.1 kHz.',
		);
		expect(bitrateDescription()).toContain('use WebM or OGG');
	});

	it('asks the encoder nothing for a format that carries no bitrate', async () => {
		// The renderer draws every row and applies the visible predicate
		// afterwards, so hiding the row left a WAV install still running a
		// probe per candidate rate and still holding a callback able to write
		// settings.bitrate for a row nobody can see.
		mockSettings.recordingFormat = 'wav';
		const { probeOfflineEncodingSupport } = jest.requireMock<
			typeof import('src/audio/AudioEncoder')
		>('src/audio/AudioEncoder');
		const asked = jest.mocked(probeOfflineEncodingSupport);

		openSettingTab(tab);
		asked.mockClear();
		await tick();

		expect(
			asked.mock.calls.filter(
				([, quality]) => quality?.bitrate !== undefined,
			),
		).toEqual([]);
	});

	it('keeps itself for FLAC, which is captured lossily whatever the file is', async () => {
		// A FLAC recording is Opus at this rate wrapped losslessly once the
		// session stops, because no MediaRecorder writes FLAC. Hiding the row
		// on the strength of the container left a user who had picked 24 kbps
		// for speech with a lossless file of 24 kbps audio, no control over
		// it, and nothing on screen that said so.
		useDesktopPlatform();
		recordsOnly('audio/webm');
		mockSettings.recordingFormat = 'flac';
		mockSettings.bitrate = 24000;

		openSettingTab(tab);
		await tick();

		expect(settingRow(tab.containerEl, 'Audio bitrate').style.display).toBe(
			'',
		);
		expect(summaryText()).toContain('24 kbps captured as WEBM');
	});

	it('keeps itself for WAV where the platform cannot capture PCM', async () => {
		// Mobile records WAV through the same compressed intermediate and
		// decodes it at the stop, so the rate decides what the samples hold.
		useMobilePlatform();
		recordsOnly('audio/webm');
		mockSettings.recordingFormat = 'wav';

		openSettingTab(tab);
		await tick();

		expect(settingRow(tab.containerEl, 'Audio bitrate').style.display).toBe(
			'',
		);
		expect(summaryText()).toContain('kbps captured as WEBM');
	});

	it('hides itself for WAV captured as raw PCM', async () => {
		// Direct PCM capture encodes nothing, so the row described something
		// the file does not carry: it offered "24 kbps" beside an
		// uncompressed recording, and the summary line beneath repeated it.
		useDesktopPlatform();
		mockSettings.recordingFormat = 'wav';

		openSettingTab(tab);
		await tick();

		expect(settingRow(tab.containerEl, 'Audio bitrate').style.display).toBe(
			'none',
		);
		expect(summaryText()).toContain('Output: WAV.');
		expect(summaryText()).not.toContain('kbps');
	});

	it('hides itself for a lossless container the browser records directly', async () => {
		// A browser that wrote FLAC itself would ignore the rate the way its
		// encoder does, so there would be nothing for the row to offer.
		useDesktopPlatform();
		recordsOnly('audio/flac');
		mockSettings.recordingFormat = 'flac';

		openSettingTab(tab);
		await tick();

		expect(settingRow(tab.containerEl, 'Audio bitrate').style.display).toBe(
			'none',
		);
		expect(summaryText()).not.toContain('kbps');
	});

	it('rewrites the summary as soon as the bitrate changes', async () => {
		// The bitrate row used to be a declared control with no reshapesTree,
		// so the line beneath it kept announcing the previous value until
		// something else rebuilt the tree.
		const dropdown = bitrateRow();

		dropdown.value = '192000';
		dropdown.dispatchEvent(new Event('change'));
		await tick();

		expect(mockSettings.bitrate).toBe(192000);
		expect(
			el(
				settingRow(tab.containerEl, 'Output summary'),
				SETTING.description,
			).textContent,
		).toContain('192 kbps');
	});

	it('summarises the bitrate encoding will use, not the one on file', () => {
		// The summary read the stored number, so it kept announcing 24 kbps
		// for a file LAME had already written at 32.
		mockSettings.recordingFormat = 'mp3';
		mockSettings.sampleRate = 44100;
		mockSettings.bitrate = 24000;

		expect(summaryText()).toContain('MP3, 32 kbps');
	});

	it('says only that the format is unusable when no fallback can be worked out', async () => {
		const { listFormatAvailability, resolveEffectiveOutputFormat } =
			jest.requireMock<
				typeof import('src/audio/AudioCapabilityDetector')
			>('src/audio/AudioCapabilityDetector');

		jest.mocked(listFormatAvailability).mockResolvedValueOnce([
			{
				format: 'webm',
				available: false,
				reason: 'This device cannot record WEBM.',
				direct: false,
			},
		]);
		jest.mocked(resolveEffectiveOutputFormat).mockRejectedValueOnce(
			new Error('nothing works here'),
		);

		mockSettings.recordingFormat = 'webm';

		const { descEl } = formatRow();
		await tick();

		expect(el(descEl, SETTING.formatFallbackNote).textContent).toBe(
			'This device cannot record WEBM. Select a different format.',
		);
	});
});

describe('AudioRecorderSettingTab linking a keychain secret', () => {
	/**
	 * A tab over default settings, its save a spy, and the tree's re-reads
	 * counted.
	 * @param fields - Settings that differ from the defaults
	 */
	function createSut(fields: Partial<AudioRecorderSettings> = {}): {
		tab: AudioRecorderSettingTab;
		settings: AudioRecorderSettings;
		saveSettings: jest.Mock;
		update: jest.SpyInstance;
	} {
		const settings = { ...defaultSettings(), ...fields };
		const saveSettings = jest.fn().mockResolvedValue(undefined);

		const tab = new AudioRecorderSettingTab(
			new App(),
			partial<AudioRecorderPluginInterface>({
				settings,
				saveSettingsInBackground: saveSettings,
				manifest: {
					id: 'advanced-audio-recorder',
					name: PLUGIN_MANIFEST_NAME,
				},
			}),
		);

		tab.getSettingDefinitions();
		const update = jest.spyOn(tab, 'update');

		return { tab, settings, saveSettings, update };
	}

	it('shows the linked secret on the key row', () => {
		const { tab } = createSut({
			transcriptionEnabled: true,
			deepgramApiKeySecret: 'deepgram-api-key',
		});

		openSettingTab(tab);

		expect(
			rowSecretId(settingRow(tab.containerEl, 'Deepgram API key')),
		).toBe('deepgram-api-key');
	});

	it('reads the linked ID, never the key, as the control value', () => {
		const { tab } = createSut({
			deepgramApiKey: 'dg-resolved',
			deepgramApiKeySecret: 'deepgram-api-key',
		});

		expect(tab.getControlValue('deepgramApiKeySecret')).toBe(
			'deepgram-api-key',
		);
	});

	it('stores a picked secret and saves once', async () => {
		const { tab, settings, saveSettings } = createSut();

		await tab.setControlValue('deepgramApiKeySecret', 'deepgram-api-key');

		expect(settings.deepgramApiKeySecret).toBe('deepgram-api-key');
		expect(saveSettings).toHaveBeenCalledTimes(1);
	});

	it('reads the tree again, so the engine entries report the key it brings', async () => {
		const { tab, update } = createSut();

		await tab.setControlValue('deepgramApiKeySecret', 'deepgram-api-key');

		expect(update).toHaveBeenCalledTimes(1);
	});

	it('stores an unlinked secret as no link and drops the key it resolved to', async () => {
		const { tab, settings } = createSut({
			deepgramApiKey: 'dg-resolved',
			deepgramApiKeySecret: 'deepgram-api-key',
		});

		await tab.setControlValue('deepgramApiKeySecret', null);

		expect(settings.deepgramApiKeySecret).toBe('');
		expect(settings.deepgramApiKey).toBe('');
	});
});

describe('AudioRecorderSettingTab text typed while settings arrive', () => {
	/** The open tab over the given settings, on a desktop. */
	function createSut(
		settings: AudioRecorderSettings,
	): AudioRecorderSettingTab {
		useDesktopPlatform();
		const tab = tabOver(settings);
		openSettingTab(tab);
		return tab;
	}

	it.each([
		{
			name: 'a declared field',
			row: 'File prefix',
			stored: (settings: AudioRecorderSettings) => settings.filePrefix,
		},
		{
			name: 'a field of the local engine',
			row: 'Model path',
			stored: (settings: AudioRecorderSettings) =>
				settings.localWhisperModelPath,
		},
	])('is written again into them from $name', ({ row, stored }) => {
		const tab = createSut({
			...defaultSettings(),
			transcriptionEnabled: true,
		});
		const input = rowInput(settingRow(tab.containerEl, row));
		input.value = 'typed';
		input.dispatchEvent(new Event('input'));
		const arrived = defaultSettings();

		tab.plugin.settings = arrived;
		tab.restoreTextEdits();
		tab.hide();

		expect(stored(arrived)).toBe('typed');
		expect(tab.plugin.saveSettingsInBackground).toHaveBeenCalledTimes(1);
	});

	it.each(['1.16.1', '1.16.2'])(
		'is written again into them from a number in Obsidian %s',
		async (app) => {
			__setApiVersion(app);
			const tab = createSut({
				...defaultSettings(),
				enableMultiTrack: true,
			});
			await tab.setControlValue('maxTracks', 3);
			const arrived = defaultSettings();

			tab.plugin.settings = arrived;
			tab.restoreTextEdits();

			expect(arrived.maxTracks).toBe(3);
		},
	);

	it('stays unsaved when it was typed during an earlier save', async () => {
		const tab = createSut(defaultSettings());
		await tab.setControlValue('filePrefix', 'first');
		const textSaved = tab.startTextSave();
		await tab.setControlValue('filePrefix', 'second');
		textSaved();
		const arrived = defaultSettings();

		tab.plugin.settings = arrived;
		tab.restoreTextEdits();

		expect(arrived.filePrefix).toBe('second');
	});

	it('is not written again once it is on disk', async () => {
		const tab = createSut(defaultSettings());
		await tab.setControlValue('filePrefix', 'typed');
		tab.startTextSave()();
		const arrived = { ...defaultSettings(), filePrefix: 'synced' };

		tab.plugin.settings = arrived;
		tab.restoreTextEdits();
		tab.hide();

		expect(arrived.filePrefix).toBe('synced');
		expect(tab.plugin.saveSettingsInBackground).not.toHaveBeenCalled();
	});

	it('counts as saved when the save was asked for before they arrived', async () => {
		const tab = createSut(defaultSettings());
		await tab.setControlValue('filePrefix', 'typed');
		const textSaved = tab.startTextSave();

		tab.plugin.settings = defaultSettings();
		tab.restoreTextEdits();
		textSaved();
		tab.hide();

		expect(tab.plugin.saveSettingsInBackground).not.toHaveBeenCalled();
	});
});
