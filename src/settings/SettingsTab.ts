/**
 * Settings tab for the Audio Recorder plugin.
 *
 * The tab itself is described as data in
 * {@link module:settings/settingsDefinitions}; what lives here is everything
 * that tree needs from the plugin. Obsidian renders the tree, indexes it for
 * the settings search and re-renders it on `update()`; the tab supplies two
 * things. The value hooks: `getControlValue`/`setControlValue` are how
 * every control reads and writes, routed through `plugin.saveSettingsInBackground()` so a
 * Map-valued setting survives, the per-platform write-back happens, and the
 * recording manager and player registrar hear about the change. And the
 * handlers the declarations call into - the list edits, the diagnostics
 * actions, and the few bodies no control type covers.
 * @module settings/SettingsTab
 */

import {
	App,
	DropdownComponent,
	Notice,
	PluginSettingTab,
	Setting,
	debounce,
	setIcon,
} from 'obsidian';
import type { Plugin, TFile } from 'obsidian';
import type { SettingDefinitionItem } from 'obsidian';
import {
	CONTROL_WRITE_EFFECTS,
	LAYOUT_TRACK_FIELDS,
	buildSettingsDefinitions,
	collectControlKeys,
	collectDebouncedControlKeys,
	controlValue,
	parseProfileControlKey,
	parseTrackControlKey,
	type TrackControlField,
	type ProfileCatalogue,
} from './settingsDefinitions';
import {
	TrackProcessingMode,
	TrackSourceKind,
	normalizeTrackProcessingMode,
	normalizeTrackSourceKind,
	type AudioRecorderSettings,
} from './settingsSchema';
import {
	getSupportedSampleRates,
	buildMimeType,
	effectiveBitrate,
	listFormatAvailability,
	resolveEffectiveOutputFormat,
	type FormatAvailabilityEntry,
} from '../audio/AudioCapabilityDetector';
import { AUDIO_FORMAT_IDS } from '../audio/formatRegistry';
import { recordingBitrateFormat } from '../audio/AudioFormatConverter';
import { isOfflineEncodingSupported } from '../audio/AudioEncoder';
import { ChannelMode, normalizeChannelMode } from '../audio/downmix';
import { normalizePcmSampleFormat } from '../audio/pcm';
import { PCM_SAMPLE_FORMAT_LABELS } from './labels';
import {
	audioDeviceApi,
	channelSelectionAvailable,
	deviceOptionLabel,
	getAudioInputDeviceSnapshot,
	recordingEncodingFor,
	type AudioInputDeviceSnapshot,
} from '../recording/AudioStreamHandler';
import { getEncoderDescription } from '../ui/formatDescriptions';
import { MemoryRecorder } from '../recording/MemoryRecorder';
import { DOCS_URL, FORMAT_WAV } from '../constants';
import { SystemDiagnostics } from '../diagnostics/SystemDiagnostics';
import { SystemInfoModal } from '../diagnostics/SystemInfoModal';
import { renderLocalWhisperSettings } from './sections/transcriptionEngineSection';
import {
	isNoteBacked,
	addProfile,
	copyProfile,
	createProfile,
	findProfile,
	freeProfileName,
	moveProfile,
	profileNameRejection,
	profilesOfKind,
	removeAndReselectProfile,
	selectedProfileId,
	setSelectedProfileId,
	NEW_PROFILE_NAME,
	type Profile,
	ProfileKindId,
} from './profiles';
import {
	PROFILE_KINDS,
	type ProfileKind,
	profileKind,
	type TemplateDialect,
} from './profileKinds';
import { ProfileTextChoice, ProfileTextSource } from './ProfileTextSource';
import {
	presetForm,
	presetOptionOf,
	presetProblem,
	readPresetControl,
	writePresetControl,
} from './presetControls';
import { followProfileInPresets } from '../transcription/presetEdit';
import { presetBodyOf } from '../transcription/runPreset';
import { appendTextToNote, readNoteContent } from './ProfileNoteStore';
import { isTemplateFile, noteFields } from './presetFile';
import { ConfirmModal } from '../ui/ConfirmModal';
import { ProfileNameModal } from '../ui/ProfileNameModal';
import {
	closeSettings,
	closeSettingsPage,
} from '../obsidian/settingsNavigation';
import type { EngineId } from '../providers/providers';
import {
	applyEngineSettingsField,
	engineFieldOf,
	engineSettingsStore,
	type EngineSettingsStore,
} from '../providers/engineSettings';
import { ModelIdModal } from '../ui/ModelIdModal';
import { fillBitrateDropdown } from './settingControls';
import type { SettingsSectionContext } from './settingControls';
import { BITRATE_ROW_DESC } from './sections/outputFormatSection';
import {
	isMultiTrackCaptureSupported,
	isPcmWavCaptureSupported,
} from '../platform/capabilities';
import { effectiveWordTimestamps } from '../transcription/providers/capabilities';
import { errorMessage } from '../errors';
import { describeCheck } from '../templates/templateAnalysis';
import { TemplateVariablesModal } from '../ui/TemplateVariablesModal';

/** Debounce delay for saving text settings, in milliseconds. */
const TEXT_SETTING_SAVE_DEBOUNCE_MS = 500;

/** Duration of the diagnostics test recording, in milliseconds. */
const TEST_RECORDING_DURATION_MS = 5000;

/**
 * Plugin interface for settings tab.
 */
export interface AudioRecorderPluginInterface extends Plugin {
	settings: AudioRecorderSettings;
	/**
	 * Saves the settings and reports a failure itself. Resolves once the save
	 * has ended either way, so a page is drawn again from the live settings.
	 */
	saveSettingsInBackground(): Promise<void>;
}

const EMPTY_DEVICE_SNAPSHOT: AudioInputDeviceSnapshot = {
	enumerationSucceeded: false,
	devices: [],
	channelLimits: new Map(),
};

/** Fields that hold a caret, which a redraw of the tab would throw out. */
const TEXT_FIELD_SELECTOR =
	'textarea, input:not([type="checkbox"], [type="range"], [type="color"])';

/** A field of a profile its page edits as text. */
type ProfileTextField = 'body' | 'routeTag' | 'routeFolder';

/**
 * What the rows of a track show for a field nobody has set. A track placed
 * nowhere in particular sits at the centre, at the level it was captured at.
 */
const UNSET_TRACK_FIELDS: Readonly<Record<TrackControlField, string | number>> =
	{
		deviceId: '',
		channelMode: ChannelMode.Source,
		processing: TrackProcessingMode.Global,
		kind: TrackSourceKind.InputDevice,
		gainDb: 0,
		pan: 0,
	};

/** Marks a row drawn by hand that runs an action when clicked. */
const CLICKABLE_ROW_CLASS = 'aar-setting-clickable-row';

/**
 * The Source choice a row's value names, read as typed text when it names
 * none: the row offers no other values, and typed text stores nothing.
 * @param value - The value the Source row produced
 */
function profileTextChoiceOf(value: unknown): ProfileTextChoice {
	return (Object.values(ProfileTextChoice) as unknown[]).includes(value)
		? (value as ProfileTextChoice)
		: ProfileTextChoice.Typed;
}

/**
 * The note template a profile holds, with the dialect it is checked in: its
 * body for a kind whose body is a template, and for a preset kept as a
 * template file the file's text, which is a note template. Null for a
 * profile that holds none.
 * @param kind - The kind of the profile
 * @param profile - The profile
 */
function checkedTemplate(
	kind: ProfileKind,
	profile: Profile,
): { template: TemplateDialect; text: string } | null {
	if (kind.template) {
		return { template: kind.template, text: profile.body };
	}
	const template = profileKind(ProfileKindId.LlmTemplate).template;
	return isTemplateFile(profile) && template
		? { template, text: profile.noteTemplate }
		: null;
}

/**
 * Settings tab for the Audio Recorder plugin.
 */
export class AudioRecorderSettingTab extends PluginSettingTab {
	plugin: AudioRecorderPluginInterface;
	private readonly testRecorder = new MemoryRecorder();
	private testAudioElement: HTMLAudioElement | null = null;
	/**
	 * Device-change listener active while the settings tab is open.
	 * Registered via addEventListener so other consumers of the event
	 * are not overwritten, and removed in hide() so the handler cannot
	 * outlive the tab (or the plugin).
	 */
	private deviceChangeHandler: (() => void) | null = null;
	/**
	 * Maximum capture channels per device id (null = unknown), read
	 * from device capabilities without opening the microphone. Channel
	 * selectors consult this to grey themselves out for devices that
	 * positively report a single channel.
	 */
	private deviceSnapshot: AudioInputDeviceSnapshot = EMPTY_DEVICE_SNAPSHOT;
	/**
	 * The device list the tree was last built from, as a comparable string. A
	 * re-render enumerates again, so only a real change asks for another one.
	 */
	private deviceSignature = '';
	/**
	 * Latest device refresh generation; older async results are discarded.
	 *
	 * This is also what stops a result landing on a tab that has been left:
	 * `hide()` bumps the generation, so everything in flight at that moment is
	 * already stale by the time it resolves. A second "is the tab shown" flag
	 * beside it would be the same guard written twice, and the two could
	 * disagree.
	 */
	private deviceRefreshGeneration = 0;
	/** Latest format-availability probe; older async results are discarded. */
	private formatAvailabilityGeneration = 0;
	/**
	 * Debounced settings save shared by the text fields, which fire
	 * onChange on every keystroke and would otherwise rewrite data.json
	 * per character. Toggles, dropdowns, and sliders save directly.
	 */
	private readonly saveTextSettingDebounced = debounce(
		(): Promise<void> => this.saveTextEdits(),
		TEXT_SETTING_SAVE_DEBOUNCE_MS,
		true,
	);

	/**
	 * Text and numbers typed and not on disk yet, by field: how to write each
	 * into the live settings again. Settings that arrive from outside replace
	 * the object they were typed into, and with it the edits. A save that
	 * failed leaves them here.
	 */
	private readonly unsavedText = new Map<string, () => void>();

	/** The text field a redraw is waiting for the user to leave. */
	private redrawWaitsFor: Element | null = null;

	/**
	 * Draws the tab again shortly after a text field was left. Not at once: a
	 * field is often left by clicking another control, and a redraw between
	 * the press and the release of that click would swallow it.
	 */
	private readonly redrawSoon = debounce(
		() => {
			this.redraw();
		},
		TEXT_SETTING_SAVE_DEBOUNCE_MS,
		true,
	);

	/**
	 * The Template variables row of each profile page on screen, by profile id,
	 * kept as the row was drawn. A profile page is drawn in an element of its
	 * own beside the tab's, so the row is held rather than looked up in the DOM.
	 */
	private readonly templateCheckRows = new Map<string, Setting>();

	/**
	 * Checks a template body again once typing pauses and writes the result
	 * into that profile's Template variables row. The row is changed in place
	 * rather than the page read again, because a redraw would take the focus
	 * and the caret out of the text area being typed in.
	 */
	private readonly recheckTemplateDebounced = debounce(
		(id: string, body: string, template: TemplateDialect) => {
			this.templateCheckRows
				.get(id)
				?.setDesc(
					describeCheck(template.check(body, this.plugin.settings)),
				);
		},
		TEXT_SETTING_SAVE_DEBOUNCE_MS,
		true,
	);

	/**
	 * Keys whose control is a text field, collected from the definition tree on
	 * every build. Their writes are debounced: a text control fires a change per
	 * keystroke, and each one would otherwise rewrite data.json.
	 */
	private debouncedControlKeys: ReadonlySet<string> = new Set();

	/** Keys whose control is a number field, collected the same way. */
	private numberControlKeys: ReadonlySet<string> = new Set();

	/**
	 * What each number field on screen shows. Obsidian writes a number field
	 * whenever it is left, edited or not, and one still waiting for its redraw
	 * shows a value of the settings that were replaced.
	 */
	private readonly shownNumbers = new Map<string, unknown>();

	/**
	 * Base control keys addressing the body of a profile. A profile is an entry
	 * in a stored list rather than a settings property, so the key its page
	 * carries names the field here and the profile by id.
	 */
	private readonly profileAccess = new Map<string, ProfileKindId>();
	/** Which text field of a profile each key of {@link profileAccess} edits. */
	private readonly profileTextFields = new Map<string, ProfileTextField>();

	/**
	 * Base control keys addressing the note a profile's body is read from,
	 * resolved to the profile the same way a body key is.
	 */
	private readonly profileNotes = new Map<string, ProfileKindId>();

	/**
	 * Base control keys addressing a profile's Source row, resolved to the
	 * profile the same way a body key is.
	 */
	private readonly profileChoices = new Map<string, ProfileKindId>();

	/**
	 * Where each profile's text comes from, and what its Source row is set to.
	 * One for the tab, because a switch to a note that is not picked yet is
	 * state of these pages until the settings close.
	 */
	private readonly profileText = new ProfileTextSource(this.app.vault);

	/**
	 * Base control keys addressing whether a profile is the selected one. The
	 * row is a toggle per profile, so the value is a comparison against the
	 * stored selection rather than a field of the profile.
	 */
	private readonly profileSelections = new Map<string, ProfileKindId>();

	/**
	 * Creates a new AudioRecorderSettingTab.
	 * @param app - The Obsidian App instance
	 * @param plugin - The plugin instance
	 */
	constructor(app: App, plugin: AudioRecorderPluginInterface) {
		super(app, plugin);
		this.plugin = plugin;
	}

	/**
	 * The tab's definition tree, which Obsidian renders, indexes for the
	 * settings search, and reads and writes values through. Rebuilt on every
	 * call, which is every `update()`, and noting which of its controls are
	 * text fields so their writes can be debounced.
	 * @returns The definitions, in render order
	 */
	override getSettingDefinitions(): SettingDefinitionItem[] {
		const definitions = buildSettingsDefinitions({
			settings: this.plugin.settings,
			sampleRates: getSupportedSampleRates(),
			outputFormat: {
				renderFormatRow: (setting): void => {
					this.renderFormatRow(setting);
				},
				renderBitrateRow: (setting): void => {
					this.renderBitrateRow(setting);
				},
				renderSummaryRow: (setting): void => {
					this.renderSummaryRow(setting);
				},
			},
			renderDocumentationLink: (host): void => {
				// The tab's "it reached the screen" signal, which is why this
				// row stays first and stays a render row. Nothing else says
				// so: getSettingDefinitions() also runs once at plugin load to
				// index the settings search, so enumerating there would leave
				// a device listener open on a tab nobody opened. A render
				// callback runs only when rows are actually drawn, which is
				// exactly the question being asked.
				this.ensureDeviceWatch();
				this.renderDocumentationLink(host);
			},
			devices: {
				enumerated: this.deviceSnapshot.enumerationSucceeded,
				inputs: Object.fromEntries(
					this.deviceSnapshot.devices.map((device) => [
						device.deviceId,
						deviceOptionLabel(device),
					]),
				),
				channelSelectable: (deviceId): boolean => {
					if (!deviceId) {
						return false;
					}
					const { enumerationSucceeded, channelLimits } =
						this.deviceSnapshot;
					// An enumeration that failed says nothing about the device,
					// so the choice stays open rather than silently locked.
					return (
						!enumerationSucceeded ||
						(channelLimits.has(deviceId) &&
							channelSelectionAvailable(
								channelLimits.get(deviceId),
							))
					);
				},
			},
			// Every kind of profile is built the same way, from the one list
			// that describes them, so a kind added there arrives with the same
			// rules rather than with a block of its own here.
			profiles: PROFILE_KINDS.map((kind) => this.profileCatalogue(kind)),
			transcriptionBlocks: {
				renderLocalWhisperFields: (host): void => {
					this.renderTranscriptionBlock(
						host,
						renderLocalWhisperSettings,
					);
				},
				// One mechanism for every catalogue: the page names the engine
				// it belongs to and that engine's own store performs the edit,
				// so the tab needs no idea which provider or which capability
				// asked, and never writes half of one.
				addModel: (engine): void => {
					new ModelIdModal(this.app, (id) => {
						void this.engineSettings(engine).addModel(id);
					}).open();
				},
				removeModel: (engine, model): void => {
					void this.engineSettings(engine).removeModel(model);
				},
				selectModel: (engine, model): void => {
					void this.engineSettings(engine).selectModel(model);
				},
			},
			diagnostics: {
				startTestRecording: (rowEl): void => {
					void this.runTestRecording(rowEl);
				},
				releaseTestRecording: (): void => {
					this.cleanupTestRecording();
				},
				showSystemInfo: (): void => {
					void SystemDiagnostics.collect(
						this.plugin.settings,
						this.app,
					).then((data) => {
						new SystemInfoModal(this.app, data).open();
					});
				},
			},
		});

		this.debouncedControlKeys = collectDebouncedControlKeys(definitions);
		this.numberControlKeys = collectControlKeys(
			definitions,
			new Set(['number']),
		);

		return definitions;
	}

	/**
	 * Reads a control that addresses a profile: a row of a preset's form, a
	 * profile's text, note or source choice, its selection toggle, or the
	 * picker of its kind.
	 * @param key - The control key
	 * @returns The value, wrapped so that an empty one is still an answer; or
	 *   undefined for a key no profile answers
	 */
	private profileControlValue(key: string): { value: unknown } | undefined {
		return (
			this.profileBodyValue(key) ??
			this.profileSourceValue(key) ??
			this.profileSelectionValue(key)
		);
	}

	/**
	 * Reads a row of a preset's form, or a text field of a profile.
	 * @param key - The control key
	 * @returns The value, or undefined for any other key
	 */
	private profileBodyValue(key: string): { value: unknown } | undefined {
		const option = this.presetOptionFor(key);
		if (option) {
			return {
				value: readPresetControl(
					this.plugin.settings,
					option.preset?.body ?? '',
					option.param,
				),
			};
		}
		const field = this.profileTextFieldFor(key);
		// A profile deleted while its page was open leaves the controls of
		// that page standing until the page is torn down; an empty body is
		// what they read then.
		return field ? { value: field.profile?.[field.name] ?? '' } : undefined;
	}

	/**
	 * Reads where a profile's text comes from: its note, or the choice
	 * between typed text and a note.
	 * @param key - The control key
	 * @returns The value, or undefined for any other key
	 */
	private profileSourceValue(key: string): { value: unknown } | undefined {
		const source = this.profileFieldFor(key, this.profileNotes);
		if (source) {
			return { value: source.profile?.sourcePath ?? '' };
		}
		const choice = this.profileFieldFor(key, this.profileChoices);
		if (!choice) {
			return undefined;
		}
		return {
			value: choice.profile
				? this.profileText.choice(choice.profile)
				: ProfileTextChoice.Typed,
		};
	}

	/**
	 * Reads which profile of a kind is in use: a profile's own toggle, or the
	 * picker of its kind.
	 * @param key - The control key
	 * @returns The value, or undefined for any other key
	 */
	private profileSelectionValue(key: string): { value: unknown } | undefined {
		const selection = this.profileSelectionFor(key);
		if (selection) {
			return {
				value:
					selectedProfileId(this.plugin.settings, selection.kind) ===
					selection.id,
			};
		}
		const picker = this.profileSelections.get(key);
		// The catalogue's own dropdown, which names a kind rather than one
		// profile of it. A stale stored id reads as None, so the row never
		// shows an option the list no longer offers.
		return picker
			? { value: selectedProfileId(this.plugin.settings, picker) }
			: undefined;
	}

	/**
	 * Reads a control's value. Obsidian calls this on every render of a control
	 * definition, and at no other time, so the value is what the row shows.
	 * @param key - The settings key the control is bound to
	 * @returns The stored value
	 */
	override getControlValue(key: string): unknown {
		const value = this.readControlValue(key);
		if (this.numberControlKeys.has(key)) {
			this.shownNumbers.set(key, value);
		}

		return value;
	}

	/**
	 * Reads the setting a control is bound to.
	 * @param key - The settings key the control is bound to
	 * @returns The value for the control to show
	 */
	private readControlValue(key: string): unknown {
		const profileValue = this.profileControlValue(key);
		if (profileValue) {
			return profileValue.value;
		}

		const track = parseTrackControlKey(key);
		if (track) {
			const source = this.plugin.settings.trackAudioSources.get(
				track.track,
			);
			return source?.[track.field] ?? UNSET_TRACK_FIELDS[track.field];
		}

		return this.storedControlValue(key);
	}

	/**
	 * Reads a setting stored under the control's own key.
	 * @param key - The settings key
	 * @returns The value for the control to show
	 */
	private storedControlValue(key: string): unknown {
		const stored = (
			this.plugin.settings as unknown as Record<string, unknown>
		)[key];
		// A feature switched on where the platform cannot honour it reads as
		// off, so the control never claims a result this device cannot give.
		// The stored value is left alone, so the setting survives a sync back
		// to a device that can. The system-audio pairing answers here for the
		// same reason and to the same fact: it opens two captures at once,
		// which is the ability the multi-track switch needs as well.
		if (key === 'enableMultiTrack' || key === 'includeSystemAudio') {
			return stored === true && isMultiTrackCaptureSupported();
		}
		// The same rule with an engine in the platform's place, and the row
		// needs it for a reason the switch above never had: an engine that
		// returns per-word timing whether it is asked or not. Left as stored,
		// that row showed a disabled switch turned off directly beneath a
		// sentence saying the words come back on every run. The stored value
		// is untouched here too, so the choice is still there on an engine
		// that reads it.
		if (key === 'transcriptionWordTimestamps') {
			return effectiveWordTimestamps(
				this.plugin.settings.transcriptionProvider,
				stored === true,
			);
		}
		// A dropdown over a numeric setting reads it as the option value it
		// offers, which is that number written out.
		return controlValue.read(key, stored);
	}

	/**
	 * Persists a control's value.
	 *
	 * The inherited implementation writes `plugin.settings[key]` and then calls
	 * `plugin.saveData(settings)`, which is wrong for this plugin three times
	 * over: the settings hold a Map that JSON would flatten to `{}`, the device
	 * fields have to be written back into their per-platform branch, and the
	 * recording manager and the player registrar have to be told that settings
	 * changed. `saveSettingsInBackground()` is what does all three, so every write goes
	 * through it.
	 *
	 * A number field left as it was drawn is no edit, and nothing is written:
	 * the setting may hold a newer value that the field does not show yet. An
	 * edited number is saved at once, and kept like typed text until it is on
	 * disk.
	 * @param key - The settings key the control is bound to
	 * @param value - The value the control produced
	 */
	override setControlValue(
		key: string,
		value: unknown,
	): void | Promise<void> {
		if (this.numberControlKeys.has(key)) {
			if (
				value === this.shownNumbers.get(key) &&
				!this.unsavedText.has(key)
			) {
				return;
			}

			this.shownNumbers.set(key, value);
			this.unsavedText.set(key, () => {
				void this.setControlValue(key, value);
			});
		}

		return this.writeControlValue(key, value);
	}

	/**
	 * Writes the setting a control is bound to, and saves it.
	 * @param key - The settings key the control is bound to
	 * @param value - The value the control produced
	 */
	private writeControlValue(
		key: string,
		value: unknown,
	): void | Promise<void> {
		const profileWrite = this.writeProfileControl(key, value);
		if (profileWrite) {
			return profileWrite.saved;
		}

		const track = parseTrackControlKey(key);
		if (track) {
			this.writeTrackSource(track.track, track.field, value);
			// The rows of the Output format section are built from the channel
			// layout the session will have, which a track's own fields move as
			// surely as the three keys marked reshapesTree do. This branch
			// returns before the effects table is consulted, so the same
			// rebuild is asked for here.
			return LAYOUT_TRACK_FIELDS.has(track.field)
				? this.commit()
				: this.plugin.saveSettingsInBackground();
		}

		return this.writeStoredControl(key, value);
	}

	/**
	 * Writes a control that addresses a profile, the counterpart of
	 * {@link profileControlValue}.
	 * @param key - The control key
	 * @param value - The value the control produced
	 * @returns The save to wait for, wrapped so that none is still an answer;
	 *   or undefined for a key no profile answers
	 */
	private writeProfileControl(
		key: string,
		value: unknown,
	): { saved: void | Promise<void> } | undefined {
		const option = this.presetOptionFor(key);
		if (option) {
			return { saved: this.writePresetOption(key, option, value) };
		}

		const field = this.profileTextFieldFor(key);
		if (field) {
			return { saved: this.writeProfileText(key, field, String(value)) };
		}

		return (
			this.writeProfileSource(key, value) ??
			this.writeProfileSelection(key, value)
		);
	}

	/**
	 * Writes where a profile's text comes from: its note, or the choice
	 * between typed text and a note.
	 * @param key - The control key
	 * @param value - The value the control produced
	 * @returns The save to wait for, or undefined for any other key
	 */
	private writeProfileSource(
		key: string,
		value: unknown,
	): { saved: Promise<void> } | undefined {
		const source = this.profileFieldFor(key, this.profileNotes);
		if (source) {
			return {
				saved: source.profile
					? this.bindProfileNote(source.profile, String(value))
					: this.commit(),
			};
		}

		const choice = this.profileFieldFor(key, this.profileChoices);
		return choice
			? { saved: this.writeProfileChoice(choice.profile, value) }
			: undefined;
	}

	/**
	 * Switches a profile between typed text and a note.
	 * @param profile - The profile, undefined when it is gone
	 * @param value - The choice the Source row produced
	 */
	private writeProfileChoice(
		profile: Profile | undefined,
		value: unknown,
	): Promise<void> {
		const chosen = profileTextChoiceOf(value);
		const note =
			profile && chosen === ProfileTextChoice.Typed
				? this.profileText.note(profile)
				: null;

		if (profile && note) {
			return this.detachProfileNote(profile, note);
		}

		if (profile && this.profileText.choose(profile, chosen)) {
			return this.commit();
		}

		// Nothing stored changed, but the page trades its fields and its
		// Source line. Drawn after this write returns, as every other
		// redraw is, so the renderer finishes the change it is handling.
		return Promise.resolve().then(() => {
			this.update();
		});
	}

	/**
	 * Writes which profile of a kind is in use: a profile's own toggle, or the
	 * picker of its kind.
	 * @param key - The control key
	 * @param value - The value the control produced
	 * @returns The save to wait for, or undefined for any other key
	 */
	private writeProfileSelection(
		key: string,
		value: unknown,
	): { saved: Promise<void> } | undefined {
		const selection = this.profileSelectionFor(key);
		if (selection) {
			this.toggleProfile(selection, value === true);
			// Every entry of the catalogue says whether it is the one in use,
			// so the tree is read again rather than re-evaluated in place.
			return { saved: this.commit() };
		}

		const picker = this.profileSelections.get(key);
		if (!picker) {
			return undefined;
		}

		// The dropdown picks among the kind's profiles, so it writes the
		// same selection the per-profile toggle does; '' is its None.
		setSelectedProfileId(this.plugin.settings, picker, String(value));
		return { saved: this.commit() };
	}

	/**
	 * Turns the use of one profile on or off.
	 * @param selection - The profile's kind and id
	 * @param on - Whether the profile is to be the one in use
	 */
	private toggleProfile(
		selection: { kind: ProfileKindId; id: string },
		on: boolean,
	): void {
		const settings = this.plugin.settings;
		// Off means "no default of this kind", which is what the run-time
		// resolver reads as None. Turning another profile on moves the
		// selection; turning this one off only clears its own.
		if (on) {
			setSelectedProfileId(settings, selection.kind, selection.id);
		} else if (
			selectedProfileId(settings, selection.kind) === selection.id
		) {
			setSelectedProfileId(settings, selection.kind, '');
		}
	}

	/**
	 * Writes a setting stored under the control's own key.
	 * @param key - The settings key
	 * @param value - The value the control produced
	 */
	private writeStoredControl(
		key: string,
		value: unknown,
	): void | Promise<void> {
		const effect = CONTROL_WRITE_EFFECTS[key];
		const settings = this.plugin.settings as unknown as Record<
			string,
			unknown
		>;
		const stored = controlValue.write(key, value, settings[key]);

		// A field an engine owns is written by that engine rather than into the
		// settings object behind its back, so a row on an engine's page and an
		// edit from a dialog go through the same writer and the same rules -
		// among them that a catalogue always offers the id it names.
		const engineField = engineFieldOf(key);
		if (engineField) {
			applyEngineSettingsField(this.plugin.settings, engineField, stored);
		} else {
			settings[key] = stored;
		}

		if (this.debouncedControlKeys.has(key)) {
			// A text field changes on every keystroke. The value is live in
			// memory either way; only the write to disk waits.
			this.saveControlTextLater(key, value);
			return;
		}

		const saved = this.plugin.saveSettingsInBackground();
		if (!effect?.reshapesTree) {
			return saved;
		}

		// The rows this write changed are the rows already on screen, holding
		// something else now, so they are read again rather than re-evaluated.
		return saved.then(() => {
			this.update();
		});
	}

	/**
	 * Schedules a new check of a profile's body, for a kind whose body is a
	 * template, so the row under it follows the text as it is typed.
	 * @param profile - The profile whose body changed
	 */
	private recheckTemplate(profile: Profile): void {
		const template = profileKind(profile.kind).template;
		if (template) {
			this.recheckTemplateDebounced(profile.id, profile.body, template);
		}
	}

	/**
	 * Makes a profile's Template variables row open the list of variables on a
	 * click, and keeps the row until the framework drops it, so a check made
	 * while typing is written into it.
	 * @param kind - The kind of the profile
	 * @param id - The profile the row belongs to
	 * @param setting - The row the framework built
	 * @returns Forgets the row when the framework tears it down
	 */
	private renderTemplateCheck(
		kind: ProfileKind,
		id: string,
		setting: Setting,
	): () => void {
		setting.settingEl.addClass(CLICKABLE_ROW_CLASS);
		setting.settingEl.addEventListener('click', () => {
			this.showTemplateVariables(kind, id);
		});
		setIcon(setting.controlEl.createSpan(), 'chevron-right');
		this.templateCheckRows.set(id, setting);
		return (): void => {
			this.templateCheckRows.delete(id);
		};
	}

	/**
	 * Opens the list of what a profile's body can name, with its problems.
	 * Nothing opens for a profile deleted while its page was open.
	 * @param kind - The kind of the profile
	 * @param id - The profile whose body is listed
	 */
	private showTemplateVariables(kind: ProfileKind, id: string): void {
		const profile = findProfile(
			profilesOfKind(this.plugin.settings.profiles, kind.id),
			id,
		);
		const checked = profile ? checkedTemplate(kind, profile) : null;
		if (!profile || !checked) {
			return;
		}
		new TemplateVariablesModal(this.app, {
			subject: profile.name,
			variables: checked.template.variables,
			helpers: checked.template.helpers(),
			problems: checked.template.check(
				checked.text,
				this.plugin.settings,
			),
		}).open();
	}

	/**
	 * What a catalogue entry says of the template a profile holds: its
	 * problems, or '' for a profile that holds none.
	 * @param kind - The kind of the profile
	 * @param profile - The profile
	 * @param settings - The settings the template is checked against
	 */
	private templateCheck(
		kind: ProfileKind,
		profile: Profile,
		settings: AudioRecorderSettings,
	): string {
		const checked = checkedTemplate(kind, profile);
		return checked
			? describeCheck(checked.template.check(checked.text, settings))
			: '';
	}

	private getCompressionDescription(format: string): string {
		const encoder = getEncoderDescription(format);
		if (format === FORMAT_WAV) {
			// The width is named only where the capture is what decides it.
			// Where WAV goes through a compressed intermediate, the encoder
			// states the width and the setting above has no say in it, so
			// reporting the setting's value here would be a claim about the
			// file that the file does not honour.
			const depth = isPcmWavCaptureSupported()
				? ` at ${PCM_SAMPLE_FORMAT_LABELS[normalizePcmSampleFormat(this.plugin.settings.recordingBitDepth)]}`
				: '';
			return `Uncompressed WAV${depth} (larger size). Encoder: ${encoder}.`;
		}
		if (
			isOfflineEncodingSupported(format) &&
			!this.isMediaRecorderFormat(format)
		) {
			return `Compressed audio via offline encoding. Encoder: ${encoder}.`;
		}
		return `Compressed audio (smaller size; saved directly from recorder output). Encoder: ${encoder}.`;
	}

	private isMediaRecorderFormat(format: string): boolean {
		if (typeof MediaRecorder === 'undefined') {
			return false;
		}
		return MediaRecorder.isTypeSupported(buildMimeType(format));
	}

	/**
	 * Writes a text field of a profile as it is typed, checking a template
	 * again when its body changed.
	 * @param key - The control key the text came from
	 * @param field - The profile, undefined when it is gone, and the field
	 * @param text - The text typed
	 */
	private writeProfileText(
		key: string,
		field: { profile: Profile | undefined; name: ProfileTextField },
		text: string,
	): void {
		if (field.profile) {
			field.profile[field.name] = text;
			if (field.name === 'body') {
				this.recheckTemplate(field.profile);
			}
		}
		// The body is a text area, so this fires per keystroke: the value is
		// live in memory either way, only the write to disk waits.
		this.saveControlTextLater(key, text);
	}

	/**
	 * Saves text typed into a control once the typing pauses.
	 * @param key - The control key
	 * @param value - The value the control produced, already written
	 */
	private saveControlTextLater(key: string, value: unknown): void {
		this.saveTextLater(key, () => {
			void this.setControlValue(key, value);
		});
	}

	/**
	 * Saves text once the typing pauses, and keeps how to write it again until
	 * it is saved.
	 * @param field - Names the field, so its latest text replaces the earlier
	 * @param write - Writes the text into the live settings
	 */
	private saveTextLater(field: string, write: () => void): void {
		this.unsavedText.set(field, write);
		this.saveTextSettingDebounced();
	}

	/**
	 * Saves text waiting for the typing to pause, without the pause.
	 * @returns Settles once the save has ended, or null when none was waiting
	 */
	saveTextNow(): Promise<void> | null {
		return this.saveTextSettingDebounced.run() ?? null;
	}

	/**
	 * Saves the text typed so far, unless another save has already taken it to
	 * the disk.
	 */
	private async saveTextEdits(): Promise<void> {
		if (this.unsavedText.size > 0) {
			await this.plugin.saveSettingsInBackground();
		}
	}

	/**
	 * Takes note of the text a save is about to write. The text counts as
	 * unsaved until the save says that it reached the disk, and a field typed
	 * into meanwhile holds another edit, which stays unsaved.
	 * @returns To be called once the text is on disk
	 */
	startTextSave(): () => void {
		const saving = [...this.unsavedText];

		return () => {
			for (const [field, write] of saving) {
				if (this.unsavedText.get(field) === write) {
					this.unsavedText.delete(field);
				}
			}
		};
	}

	/**
	 * Writes the text not on disk yet into the live settings, and saves it
	 * after the usual pause. Called once a load replaced them.
	 */
	restoreTextEdits(): void {
		const edits = [...this.unsavedText];
		for (const [field, write] of edits) {
			write();
			// Writing registers the text as a new edit. It is the same one, and
			// a save already waiting has to be able to say that it is on disk.
			this.unsavedText.set(field, write);
		}

		if (edits.length > 0) {
			this.saveTextSettingDebounced();
		}
	}

	/**
	 * Draws the tab again for settings that changed outside it. While a text
	 * field has the focus the redraw waits until the user leaves it, because
	 * drawing it again would take the caret and the text not committed yet.
	 */
	redraw(): void {
		const { activeElement } = this.containerEl.ownerDocument;
		if (!activeElement?.matches(TEXT_FIELD_SELECTOR)) {
			this.update();
			return;
		}

		if (this.redrawWaitsFor === activeElement) {
			return;
		}

		this.redrawWaitsFor = activeElement;
		activeElement.addEventListener(
			'blur',
			() => {
				this.redrawWaitsFor = null;
				this.redrawSoon();
			},
			{ once: true },
		);
	}

	/**
	 * Draws the tab again, unless a redraw is waiting for the text field in
	 * use. Obsidian calls this itself once the plugin has reloaded settings
	 * that arrived, and would take the field away under the caret; leaving the
	 * field draws the tab.
	 */
	override update(): void {
		const { activeElement } = this.containerEl.ownerDocument;
		if (
			this.redrawWaitsFor !== null &&
			this.redrawWaitsFor === activeElement
		) {
			return;
		}

		super.update();
	}

	/**
	 * The preset a row of a preset's form edits, and which of its options.
	 * @param key - The control key to resolve
	 * @returns The option and the preset, undefined when it is gone; or
	 *   undefined for a key no preset's form answers
	 */
	private presetOptionFor(
		key: string,
	): { param: string; preset: Profile | undefined } | undefined {
		const parsed = presetOptionOf(key);
		if (!parsed) {
			return undefined;
		}
		const profile = findProfile(this.plugin.settings.profiles, parsed.id);
		return {
			param: parsed.param,
			preset:
				profile?.kind === ProfileKindId.RunPreset ? profile : undefined,
		};
	}

	/**
	 * Writes one option of a preset from its row. A typed row waits for the
	 * typing to stop before it reaches the disk; any other row is saved and
	 * the page read again, since an engine picked changes the models the row
	 * under it offers.
	 * @param key - The control key of the row
	 * @param option - The option and its preset
	 * @param value - What the row's control produced
	 */
	private writePresetOption(
		key: string,
		option: { param: string; preset: Profile | undefined },
		value: unknown,
	): void | Promise<void> {
		const typed =
			option.preset !== undefined &&
			writePresetControl(
				this.plugin.settings,
				option.preset,
				option.param,
				value,
			);
		if (typed) {
			this.saveControlTextLater(key, value);
			return;
		}

		return this.commit();
	}

	/**
	 * The profile a text control edits, and which of its text fields.
	 * @param key - The control key to resolve
	 * @returns The profile, undefined when it is gone, and the field; or
	 *   undefined for a key no profile text answers
	 */
	private profileTextFieldFor(
		key: string,
	): { profile: Profile | undefined; name: ProfileTextField } | undefined {
		const field = this.profileFieldFor(key, this.profileAccess);
		const name = this.profileTextFields.get(
			parseProfileControlKey(key)?.base ?? '',
		);
		return field && name ? { ...field, name } : undefined;
	}

	/**
	 * The profile whose field a control key addresses. The key names the kind
	 * the field belongs to and the profile it belongs to, so a row on one
	 * profile's page can never write to another's.
	 * @param key - The control key to resolve
	 * @param access - Base keys of the field being asked about, by kind
	 * @returns The profile, or undefined for any other key. The `profile` is
	 * undefined when the key addresses a kind that no longer holds this id.
	 */
	private profileFieldFor(
		key: string,
		access: ReadonlyMap<string, ProfileKindId>,
	): { profile: Profile | undefined } | undefined {
		const parsed = parseProfileControlKey(key);
		const kind = parsed && access.get(parsed.base);
		if (!parsed || !kind) {
			return undefined;
		}
		const profile = findProfile(this.plugin.settings.profiles, parsed.id);
		return { profile: profile?.kind === kind ? profile : undefined };
	}

	/**
	 * The profile a selection toggle addresses.
	 * @param key - The control key to resolve
	 * @returns The kind and the id the toggle speaks for, or undefined for any
	 * other key
	 */
	private profileSelectionFor(
		key: string,
	): { kind: ProfileKindId; id: string } | undefined {
		const parsed = parseProfileControlKey(key);
		const kind = parsed && this.profileSelections.get(parsed.base);
		if (!parsed || !kind) {
			return undefined;
		}
		return { kind, id: parsed.id };
	}

	/**
	 * Writes one field of a track's audio source. The sources live in a Map
	 * keyed by track number, so a control key addresses an entry rather than a
	 * settings property; a device track left without a device drops the entry
	 * entirely, whether the device was cleared or the source kind moved off
	 * the system output.
	 * @param track - The track number the control belongs to
	 * @param field - Which half of the source the control writes
	 * @param value - The value the control produced
	 */
	private writeTrackSource(
		track: number,
		field: TrackControlField,
		value: unknown,
	): void {
		const sources = this.plugin.settings.trackAudioSources;
		const current = sources.get(track);
		if (field === 'kind') {
			// The one field that configures a track by itself: choosing the
			// system output is the whole configuration of such a track, and
			// there is no device to bind it to.
			const kind = normalizeTrackSourceKind(value);
			if (kind === TrackSourceKind.InputDevice && !current?.deviceId) {
				// A device track without a device is the unconfigured state,
				// and an unconfigured track has no entry - the same rule the
				// device dropdown applies when it is cleared. Written anyway,
				// the entry is one capture skips, the settings validator
				// refuses, and data.json carries for good.
				sources.delete(track);
				return;
			}
			// The track it already was, or the empty one the source row is
			// allowed to bring into being on its own. Said as one fallback
			// rather than as a field-by-field default ahead of a spread,
			// which reads as two assignments the spread then discards.
			sources.set(track, {
				...(current ?? {
					deviceId: '',
					channelMode: ChannelMode.Source,
				}),
				kind,
			});
			return;
		}
		if (field !== 'deviceId') {
			if (!current) {
				// No device on this track: there is nothing to bind a layout
				// or a place in the mix to.
				return;
			}
			sources.set(track, {
				...current,
				// Every remaining field but one holds a number; the two that
				// hold a named value are coerced by their own normalizer, so
				// a hand-edited or stale value cannot reach the capture.
				...(field === 'channelMode'
					? { channelMode: normalizeChannelMode(value) }
					: field === 'processing'
						? { processing: normalizeTrackProcessingMode(value) }
						: { [field]: Number(value) }),
			});
			return;
		}
		const deviceId = String(value);
		if (!deviceId) {
			sources.delete(track);
			return;
		}
		// Keep the track's channel layout and its place in the mix across a
		// device swap.
		sources.set(track, {
			...current,
			deviceId,
			channelMode: current?.channelMode ?? ChannelMode.Source,
		});
	}

	/**
	 * One profile catalogue for the definitions: the kind's copy, the control
	 * keys its rows bind to, and the add, rename and remove edits, all over the
	 * list the kind names. Every kind goes through here, so they cannot drift.
	 * @param kind - The kind of profile being described
	 */
	private profileCatalogue(kind: ProfileKind): ProfileCatalogue {
		const kindId = kind.id;
		const isPreset = kindId === ProfileKindId.RunPreset;
		const ofKind = (): Profile[] =>
			profilesOfKind(this.plugin.settings.profiles, kindId);

		this.profileAccess.set(kind.bodyKey, kindId);
		this.profileTextFields.set(kind.bodyKey, 'body');
		if (kind.routes) {
			this.profileAccess.set(kind.routeTagKey, kindId);
			this.profileTextFields.set(kind.routeTagKey, 'routeTag');
			this.profileAccess.set(kind.routeFolderKey, kindId);
			this.profileTextFields.set(kind.routeFolderKey, 'routeFolder');
		}

		this.profileNotes.set(kind.noteKey, kindId);
		this.profileChoices.set(kind.choiceKey, kindId);
		this.profileSelections.set(kind.selectionKey, kindId);

		const rejection = (id: string, name: string): string | undefined =>
			profileNameRejection(
				this.plugin.settings.profiles,
				kindId,
				id,
				name,
			);

		return {
			section: kind.section,
			heading: kind.heading,
			selectorDesc: kind.catalogueDesc,
			bodyName: kind.bodyName,
			bodyDesc: kind.bodyDesc,
			selectionName: kind.selectionName,
			selectionDesc: kind.selectionDesc,
			selectedId: (settings) => selectedProfileId(settings, kindId),
			selectionKey: kind.selectionKey,
			choiceKey: kind.choiceKey,
			sourceChoices: ProfileTextSource.choicesFor(kindId),
			bodyKey: kind.bodyKey,
			noteKey: kind.noteKey,
			sourcePath: (id) => findProfile(ofKind(), id)?.sourcePath ?? '',
			readsNote: (id) => {
				const profile = findProfile(ofKind(), id);
				return (
					profile !== undefined &&
					this.profileText.choice(profile) !== ProfileTextChoice.Typed
				);
			},
			sourceRejection: (path) =>
				path === '' ||
				this.app.vault.getFileByPath(path)?.extension === 'md'
					? undefined
					: 'No note at this path.',
			openSource: (id): void => {
				const profile = findProfile(ofKind(), id);
				if (profile === undefined || !isNoteBacked(profile)) {
					return;
				}
				const note = this.profileText.note(profile);
				if (!note) {
					new Notice(
						`${this.profileText.missingNote(profile.name, profile.sourcePath)}.`,
					);
					return;
				}
				closeSettings(this.app);
				// Opened as the file the path resolves to. As link text, a '#',
				// '^' or '|' in the note's name would be read as link syntax, and
				// a link that resolves to nothing creates an empty note.
				void this.app.workspace.getLeaf('tab').openFile(note);
			},
			// A note gone from the vault leaves the body it was last read into,
			// and the entry and the page say which text that is.
			entries: (settings) =>
				profilesOfKind(settings.profiles, kindId).map((profile) => ({
					id: profile.id,
					name: profile.name,
					summary: this.profileText.summary(
						profile,
						profile.id === selectedProfileId(settings, kindId),
					),
					status: this.profileText.status(profile),
					templateCheck: this.templateCheck(kind, profile, settings),
					templateFile:
						this.profileText.choice(profile) ===
						ProfileTextChoice.TemplateFile,
				})),
			visible: kind.visible,
			templated: kind.template !== undefined,
			routes: kind.routes === true,
			routeTagKey: kind.routeTagKey,
			routeFolderKey: kind.routeFolderKey,
			renderTemplateCheck: (id, setting) =>
				this.renderTemplateCheck(kind, id, setting),
			noneLabel: kind.noneLabel,
			catalogueValue: kind.catalogueValue,
			optionKey: kind.optionKey,
			form: (id) => {
				const profile = findProfile(ofKind(), id);
				return isPreset
					? presetForm(this.plugin.settings, profile, (shown) =>
							this.profileText.choice(shown),
						)
					: [];
			},
			problem: (id) =>
				isPreset
					? presetProblem(
							this.plugin.settings,
							findProfile(ofKind(), id)?.body ?? '',
						)
					: '',
			duplicate: (id): void => {
				const profile = findProfile(ofKind(), id);
				if (!profile) {
					return;
				}
				const settings = this.plugin.settings;
				settings.profiles = addProfile(
					settings.profiles,
					copyProfile(
						profile,
						freeProfileName(ofKind(), `${profile.name} copy`),
					),
				);
				void this.commit().then(() => {
					closeSettingsPage(this.app);
				});
			},
			add: (): void => {
				const settings = this.plugin.settings;
				const created = createProfile(
					kindId,
					freeProfileName(ofKind(), NEW_PROFILE_NAME),
					// A preset states its whole run, so a new one starts as
					// the run the settings make and is changed from there.
					isPreset ? presetBodyOf(settings) : '',
				);
				// Asked of the catalogue as it stands, before the new profile
				// joins it: what decides whether the profile is adopted is
				// whether there was anything to use in the first place.
				const hadNothingToUse =
					ofKind().length === 0 &&
					selectedProfileId(settings, kindId) === '';
				settings.profiles = addProfile(settings.profiles, created);
				// Adding a profile must not silently change which one a run
				// uses; only a catalogue with nothing usable selected adopts it.
				if (hadNothingToUse) {
					setSelectedProfileId(settings, kindId, created.id);
				}
				void this.commit();
			},
			rename: (id): void => {
				const profile = findProfile(ofKind(), id);
				if (!profile) {
					return;
				}

				new ProfileNameModal(this.app, {
					title: 'Rename profile',
					confirmText: 'Rename',
					initial: profile.name,
					rejection: (name) => rejection(id, name),
					onSubmit: (name) => {
						// Found again: settings that arrived while the dialog
						// was open hold a profile object of their own.
						const renamed = findProfile(ofKind(), id);
						if (!renamed) {
							return;
						}

						// A preset names a profile by its name, so the ones
						// naming this one follow it to the new name.
						followProfileInPresets(
							this.plugin.settings.profiles,
							kindId,
							renamed.name,
							name,
						);
						renamed.name = name;

						void this.commit().then(() => {
							// The page is addressed by the name it just lost,
							// so it cannot stay open on it.
							closeSettingsPage(this.app);
						});
					},
				}).open();
			},
			reorder: (from, to): void => {
				const settings = this.plugin.settings;
				const profiles = settings.profiles;
				const moved = moveProfile(profiles, kindId, from, to);
				// A drop that changes nothing - the same position, or an index
				// the list does not hold - is not a write.
				if (
					moved.every((profile, index) => profile === profiles[index])
				) {
					return;
				}
				settings.profiles = moved;
				void this.commit();
			},
			remove: (id): void => {
				const profile = findProfile(ofKind(), id);
				if (!profile) {
					return;
				}
				removeAndReselectProfile(
					this.plugin.settings,
					kindId,
					profile.id,
				);
				// A preset naming the profile names none from here on, as
				// the settings do; left as it was, it could not be applied.
				followProfileInPresets(
					this.plugin.settings.profiles,
					kindId,
					profile.name,
					null,
				);
				void this.commit().then(() => {
					// Deleted from its own page, which the framework addresses
					// by a name that resolves to nothing now.
					closeSettingsPage(this.app);
				});
			},
		};
	}

	/**
	 * One engine's own settings store, bound to this tab's way of persisting: a
	 * change is written by the engine that owns the fields, saved, and the tree
	 * read again, because an engine's entry says what it is configured with.
	 * @param id - The engine being configured
	 */
	private engineSettings(id: EngineId): EngineSettingsStore {
		return engineSettingsStore(
			id,
			() => this.plugin.settings,
			() => this.commit(),
		);
	}

	/**
	 * Points a profile at the note its Note row names, and saves. The save reads
	 * the note into the body, and the tree is read again because the page trades
	 * its editor for the note and the entry counts what the note holds.
	 *
	 * A note whose text would take the place of text typed for the profile is
	 * asked about first, because that text exists nowhere else once the note is
	 * read. Nothing is stored while the question is open, and nothing for a note
	 * that cannot be read, since its text cannot be weighed against the typed
	 * text.
	 * @param profile - The profile whose Note row was edited
	 * @param path - The note's vault path, or '' when the row was emptied
	 * @returns Resolves once the change is saved, or once the question is open
	 */
	private async bindProfileNote(
		profile: Profile,
		path: string,
	): Promise<void> {
		const note = path === '' ? null : this.app.vault.getFileByPath(path);
		const noteText =
			note === null
				? ''
				: await this.readRowNote(profile, note, 'so it was not picked');
		if (noteText === null) {
			// The field holds the path just picked. Drawn again, the page
			// holds what is stored.
			this.update();
			return;
		}

		// Settings that arrived during the read hold a profile object of their
		// own, which is the one to point at the note and to ask about.
		const live = this.liveProfile(profile.id);
		if (!live) {
			this.update();
			return;
		}

		const question =
			note === null
				? null
				: this.profileText.typedTextQuestion(live, path, noteText);
		if (note === null || question === null) {
			this.profileText.bindNote(live, path);
			return this.commit();
		}

		// The field holds the path just picked. Drawn again, the page holds
		// what is stored, which is what stays when the question is cancelled.
		this.update();

		new ConfirmModal(this.app, {
			title: question.title,
			message: question.message,
			confirmText: question.confirmText,
			onConfirm: () => {
				void this.bindAskedNote(
					profile.id,
					note,
					question.moveIntoNote,
				);
			},
		}).open();
	}

	/**
	 * Points a profile at a note after a question about it was answered. The
	 * profile is found again by its id, before the text is moved and after:
	 * settings that arrive meanwhile hold a profile object of their own, with
	 * the text to move.
	 * @param id - The profile
	 * @param note - The note
	 * @param moveText - Whether the typed text goes into the note first
	 */
	private async bindAskedNote(
		id: string,
		note: TFile,
		moveText: boolean,
	): Promise<void> {
		const typed = this.liveProfile(id);
		if (typed && moveText && !isNoteBacked(typed)) {
			try {
				await appendTextToNote(this.app.vault, note, typed.body);
			} catch (error) {
				// Pointed at the note without the text, the profile would lose
				// it, so it stays as it is.
				new Notice(
					`The typed text was not added to ${note.path}: ${errorMessage(error)}`,
				);
				return;
			}
		}

		const profile = this.liveProfile(id);
		if (profile) {
			this.profileText.bindNote(profile, note.path);
			await this.commit();
		}
	}

	/**
	 * Detaches a profile from its note on a choice of typed text, and saves.
	 * The text the note holds becomes the typed text, so the note is read now:
	 * the body holds the text of the last vault event, which trails an edit the
	 * editor has not saved yet. A note that cannot be read leaves that text.
	 * @param profile - The profile whose Source row was set to typed text
	 * @param note - The note the profile is read from
	 * @returns Resolves once the change is saved
	 */
	private async detachProfileNote(
		profile: Profile,
		note: TFile,
	): Promise<void> {
		const text = await this.readRowNote(
			profile,
			note,
			'so the typed text is the text last read from it',
		);

		// Settings that arrived during the read hold a profile of their own.
		const live = this.liveProfile(profile.id);
		if (!live) {
			this.update();
			return;
		}

		if (text !== null) {
			// A template file's options become the typed options; its note
			// template stays in the file, which the preset no longer reads.
			live.body = text;
		}
		this.profileText.choose(live, ProfileTextChoice.Typed);
		return this.commit();
	}

	/**
	 * A profile of the settings in use now. Whatever a row awaited may have
	 * outlasted the settings it was drawn over, and a change made to a profile
	 * of those would be saved nowhere.
	 * @param id - The profile
	 */
	private liveProfile(id: string): Profile | undefined {
		return findProfile(this.plugin.settings.profiles, id);
	}

	/**
	 * The text of a note a profile row is about to act on, read as it stands
	 * now. A note that cannot be read is reported in a notice finished with
	 * what that means for the row.
	 * @param profile - The profile the note is read for
	 * @param note - The note to read
	 * @param consequence - What the failed read means, e.g. "so it was not picked"
	 * @returns The body the profile reads from the note: its text below its
	 *   frontmatter, or a template file's options; null when unread
	 */
	private async readRowNote(
		profile: Profile,
		note: TFile,
		consequence: string,
	): Promise<string | null> {
		try {
			return noteFields(profile, await readNoteContent(this.app, note))
				.body;
		} catch (error) {
			const message = errorMessage(error);
			new Notice(
				`${note.path} could not be read, ${consequence}: ${message}`,
			);
			return null;
		}
	}

	/**
	 * Persists a change and reads the definition tree again.
	 *
	 * What every edit that moves what other rows *show* needs, as opposed to
	 * whether they show: a model put to work, a profile added, renamed, or
	 * removed, a recording format that rewrites the summary beneath it. The
	 * rows are the same rows holding something else, which no predicate
	 * expresses, so they are read again rather than re-evaluated in place.
	 */
	private commit(): Promise<void> {
		return this.plugin.saveSettingsInBackground().then(() => {
			this.update();
		});
	}

	/**
	 * Renders one transcription block that is not a definition yet, into the row
	 * its section keeps for it. A reveal inside the block redraws the block,
	 * which is confined to that row.
	 * @param host - The row element the block is rendered into
	 * @param render - Draws the block into the section context it is given
	 */
	private renderTranscriptionBlock(
		host: HTMLElement,
		render: (ctx: SettingsSectionContext) => void,
	): void {
		const { plugin } = this;
		const draw = (): void => {
			host.empty();
			render({
				containerEl: host,
				// Asked per use: a reload replaces the settings under a block
				// that is still on screen.
				get settings(): AudioRecorderSettings {
					return plugin.settings;
				},
				save: () => this.plugin.saveSettingsInBackground(),
				rerender: draw,
				saveDebounced: (field, write) => {
					this.saveTextLater(field, write);
				},
			});
		};

		draw();
	}

	/**
	 * Starts watching the audio inputs while the tab is on screen. The device
	 * rows are built from the last enumeration, so the tab enumerates once per
	 * open and again whenever the system reports a change.
	 */
	private ensureDeviceWatch(): void {
		// Absent outside a secure context and in some embedded WebViews. This
		// runs from the first row the tab renders, so reading through it
		// unguarded took the whole tab down - every setting, including the ones
		// that have nothing to do with audio devices. Without a device list
		// there is nothing to watch; the rows below still report that the
		// enumeration failed.
		const devices = audioDeviceApi();
		if (devices && !this.deviceChangeHandler) {
			this.deviceChangeHandler = (): void => {
				void this.refreshDeviceList();
			};
			devices.addEventListener('devicechange', this.deviceChangeHandler);
		}
		void this.refreshDeviceList();
	}

	/**
	 * Fills the recording-format row. The format list is rendered from the
	 * registry at once and the options this device cannot record are blocked by
	 * an asynchronous encoder probe, which no control type expresses.
	 * @param setting - The row to fill
	 */
	private renderFormatRow(setting: Setting): void {
		setting.addDropdown((dropdown) => {
			for (const format of AUDIO_FORMAT_IDS) {
				dropdown.addOption(format, format.toUpperCase());
			}
			// A stored format outside the registry (hand-edited or from a
			// future version) still needs an option so setValue holds it.
			const stored = this.plugin.settings.recordingFormat;
			if (!AUDIO_FORMAT_IDS.some((format) => format === stored)) {
				dropdown.addOption(stored, stored.toUpperCase());
			}
			dropdown.setValue(stored);
			dropdown.onChange(async (value) => {
				this.plugin.settings.recordingFormat = value;
				// The summary row reads this, and the format list may need a
				// fallback note, so the tree is rebuilt rather than patched.
				await this.commit();
			});
			void this.applyFormatAvailability(dropdown, setting.descEl);
		});
	}

	/**
	 * Fills the bitrate row. Which bitrates a recording can use depends on the
	 * format and the sample rate chosen above it, and which of those the
	 * device's own encoder accepts is settled by an asynchronous probe, so
	 * neither a fixed option map nor a whole-control disable expresses it.
	 * @param setting - The row to fill
	 */
	private renderBitrateRow(setting: Setting): void {
		const settings = this.plugin.settings;
		// The format the stored bitrate is really spent on, which for a
		// lossless target is the intermediate the recorder writes rather than
		// the container the file ends up in - a FLAC recording is captured as
		// Opus at this rate and losslessly wrapped afterwards, so the values
		// on offer are the ones that codec reaches and the note names it.
		//
		// Null means the capture is raw PCM, or that nothing can be recorded
		// in this format here at all. The definition's visible predicate hides
		// the row in that case, but the renderer draws every row before
		// applying it, so the predicate alone still left a desktop WAV install
		// running ten encoder probes and holding a live callback able to write
		// settings.bitrate for a row nobody can see.
		const encodedAt = recordingBitrateFormat(settings.recordingFormat);
		if (encodedAt === null) {
			return;
		}

		setting.addDropdown((dropdown) => {
			// The stored value is left alone: drawing a row is not an edit,
			// and the summary line below reads the same effectiveBitrate this
			// selects with, so the two agree without one writing for the other.
			// The same counter the format probe is guarded by, which hide()
			// bumps: an answer arriving after the tab was left must not write
			// into a tree nobody is looking at.
			const generation = this.formatAvailabilityGeneration;

			// The file the recording will really produce: the rate the
			// encoder writes at, which is the device's own rather than the
			// requested one, and the layout the capture has. The summary
			// line and the session snapshot read the same answer, so a floor
			// that moves with the rate lands on one value everywhere; asked
			// at the requested rate, the row offered 24 kbps for MP3 while
			// the line beneath it said 32.
			const encoding = recordingEncodingFor(settings);

			fillBitrateDropdown(dropdown, {
				format: encodedAt,
				sampleRate: encoding.sampleRate,
				numberOfChannels: encoding.numberOfChannels,
				selected: settings.bitrate,
				isStale: () => this.formatAvailabilityGeneration !== generation,
				// The encoder's answer arrives after the row is on screen. A
				// rate it refuses is one the recording would fail on, so the
				// move it forces is a real edit and is saved as one.
				//
				// Saved through commit, which redraws the tab, rather than
				// through saveSettings alone: the summary line beneath reads
				// this value, and patching it in place would put its wording
				// in a second place able to drift from renderSummaryRow. The
				// redraw is paid at most once per configuration, because the
				// value it writes is one the encoder accepts and the next
				// fill has nothing left to move.
				onSettled: (bitrate) => {
					// The probe answered for settings a reload has replaced;
					// the redraw that follows asks again for the new ones.
					if (this.plugin.settings !== settings) {
						return;
					}
					settings.bitrate = bitrate;
					void this.commit();
				},
				// Which values are on offer changes with the format, the sample
				// rate and the encoder, so the row says what decided them
				// rather than leaving a shorter list unexplained.
				onNote: (note) => {
					setting.setDesc(`${BITRATE_ROW_DESC} ${note}`);
				},
			});

			dropdown.onChange(async (value) => {
				this.plugin.settings.bitrate = parseInt(value, 10);
				// The summary row beneath reads this, so the tree is rebuilt
				// rather than patched.
				await this.commit();
			});
		});
	}

	/**
	 * Fills the row that summarises the effective output, which is derived from
	 * the format and bitrate rows rather than stored.
	 * @param setting - The row to fill
	 */
	private renderSummaryRow(setting: Setting): void {
		const settings = this.plugin.settings;
		const format = settings.recordingFormat;
		// Read through the same function the row above offers from, so one
		// stored value cannot be shown here as a different rate.
		const encodedAt = recordingBitrateFormat(format);
		let rate = '';
		if (encodedAt !== null) {
			// The bitrate encoding will really use, not the one on file: a
			// value left behind by a format change is lifted to that format's
			// floor before it reaches an encoder, silently, so the line has
			// to say so.
			const kbps = Math.round(
				effectiveBitrate(
					encodedAt,
					settings.bitrate,
					recordingEncodingFor(settings).sampleRate,
				) / 1000,
			);
			// A lossless target is not captured losslessly, so the rate alone
			// would read as the bitrate of the finished file, which is not a
			// choice anyone made. The codec it is really spent on is named
			// instead, which is the only place a FLAC recording says that its
			// audio went through Opus first.
			rate =
				encodedAt === format
					? `, ${String(kbps)} kbps`
					: `, ${String(kbps)} kbps captured as ${encodedAt.toUpperCase()}`;
		}
		setting.descEl
			.createDiv()
			.setText(
				`Output: ${format.toUpperCase()}${rate}. ${this.getCompressionDescription(format)}`,
			);
	}

	/**
	 * Renders a compact callout at the top of the settings tab linking to the
	 * full online documentation, so the per-feature guides and use-case
	 * walkthroughs are one click away instead of requiring the user to find
	 * them in the GitHub repository.
	 * @param containerEl - The settings container element
	 */
	private renderDocumentationLink(containerEl: HTMLElement): void {
		const callout = containerEl.createDiv({ cls: 'aar-doc-callout' });
		const icon = callout.createSpan({ cls: 'aar-doc-callout-icon' });
		setIcon(icon, 'book-open');

		const body = callout.createDiv({ cls: 'aar-doc-callout-body' });
		body.createSpan({
			text:
				'New here or stuck on a setting? The full guides, setup ' +
				'walkthroughs, and use cases live in the docs. ',
		});
		const link = body.createEl('a', {
			text: 'Open the documentation',
			cls: 'aar-doc-callout-link',
			attr: {
				href: DOCS_URL,
				target: '_blank',
				rel: 'noopener',
			},
		});
		link.setAttribute(
			'aria-label',
			'Open the documentation in your browser',
		);
	}

	/**
	 * Applies the probed per-format recordability to the format
	 * dropdown: unavailable formats are blocked (visible but
	 * unselectable) and every option gets its accurate label. When the
	 * STORED format itself is blocked (a synced or stale preference),
	 * a note under the setting names the format recordings will fall
	 * back to, so the disabled selection never reads as "this is what
	 * you will get". Async because encoder support is probed for real;
	 * guarded by the display generation so a probe that resolves after
	 * the tab re-rendered or closed never touches stale controls.
	 * @param dropdown - The recording-format dropdown to annotate
	 * @param descEl - The setting's description element for the note
	 */
	private async applyFormatAvailability(
		dropdown: DropdownComponent,
		descEl: HTMLElement,
	): Promise<void> {
		const generation = ++this.formatAvailabilityGeneration;
		// Asked about the audio these settings will produce, not the codec
		// alone: a merged multi-track MP4 is encoded by mediabunny after the
		// mix, at a rate the platform AAC encoder may not take. The codec
		// alone said yes and the recording failed at its end.
		const encoding = recordingEncodingFor(this.plugin.settings);
		let entries: FormatAvailabilityEntry[];
		try {
			entries = await listFormatAvailability(encoding);
		} catch {
			// Probing failed entirely: leave the options selectable, the
			// recording-start validation still guards the session
			return;
		}
		if (generation !== this.formatAvailabilityGeneration) {
			return;
		}
		for (const option of Array.from(dropdown.selectEl.options)) {
			const entry = entries.find(
				(candidate) => candidate.format === option.value,
			);
			if (!entry) {
				continue;
			}
			option.disabled = !entry.available;
			option.textContent = !entry.available
				? `${entry.format.toUpperCase()} (not supported on this device)`
				: entry.direct
					? entry.format.toUpperCase()
					: `${entry.format.toUpperCase()} (offline)`;
		}

		const stored = this.plugin.settings.recordingFormat;
		const storedEntry = entries.find((entry) => entry.format === stored);
		descEl.querySelector('.aar-format-fallback-note')?.remove();
		if (!storedEntry || storedEntry.available) {
			return;
		}
		// Built detached with createDiv, then appended to descEl below so the
		// note lands in the setting's own window (including a settings popout);
		// appendChild adopts the detached node into descEl's document.
		const note = createDiv({ cls: 'aar-format-fallback-note' });
		try {
			const effective = await resolveEffectiveOutputFormat(
				stored,
				encoding,
			);
			note.textContent = `${storedEntry.reason} Recordings are saved as ${effective.format.toUpperCase()} instead.`;
		} catch {
			note.textContent = `${storedEntry.reason} Select a different format.`;
		}
		if (generation !== this.formatAvailabilityGeneration) {
			return;
		}
		descEl.appendChild(note);
	}

	/**
	 * Re-reads the audio inputs and asks for a re-render when they changed.
	 *
	 * The device-bound rows are declarations built from the last snapshot, so
	 * there is nothing to patch in place: either the list is the one the tree
	 * was built from, or the tree is stale and the framework rebuilds it.
	 */
	private async refreshDeviceList(): Promise<void> {
		const generation = ++this.deviceRefreshGeneration;
		const snapshot = await getAudioInputDeviceSnapshot();
		if (generation !== this.deviceRefreshGeneration) {
			return;
		}
		this.deviceSnapshot = snapshot;
		// Compared by content, because a render enumerates again and an
		// unconditional re-render would never settle.
		const signature = snapshot.devices
			.map((device) => `${device.deviceId}:${device.label}`)
			.join('|');
		if (signature === this.deviceSignature) {
			return;
		}
		this.deviceSignature = signature;
		this.update();
	}

	/**
	 * Runs a short test recording and plays back the result. The
	 * microphone stream is released in a finally block so an error in
	 * recorder setup (or the tab being hidden during the wait) can
	 * never leave the device captured.
	 * @param container - DOM element to append playback controls to
	 */
	private async runTestRecording(container: HTMLElement): Promise<void> {
		try {
			this.cleanupTestRecording();

			const result = await this.testRecorder.record(
				this.plugin.settings,
				TEST_RECORDING_DURATION_MS,
				() => {
					this.showTestStatus(
						container,
						'\u25CF Recording... (5 seconds)',
						false,
						'aar-test-recording',
					);
				},
			);

			if (result.kind === 'cancelled') {
				// The tab was hidden during the wait: cleanup already
				// discarded the recorder and the result has nowhere to go
				return;
			}
			if (result.kind === 'unsupported') {
				this.showTestStatus(
					container,
					`Format "${this.plugin.settings.recordingFormat}" is not supported in this browser.`,
					true,
				);
				return;
			}
			if (result.kind === 'empty') {
				this.showTestStatus(
					container,
					'Test recording produced no data. Try a different format or device.',
					true,
				);
				return;
			}

			const url = URL.createObjectURL(result.blob);

			this.showTestStatus(
				container,
				'\u2714 Test recording complete. Listen below:',
				false,
				'aar-test-success',
			);

			this.testAudioElement = container.createEl('audio', {
				attr: { controls: 'true', src: url },
			});
			this.testAudioElement.addClass('aar-test-audio');
		} catch (error) {
			const message = errorMessage(error);
			this.showTestStatus(
				container,
				`Test recording failed: ${message}`,
				true,
			);
		}
	}

	/**
	 * Displays test status message in the container.
	 */
	private showTestStatus(
		container: HTMLElement,
		message: string,
		isError: boolean,
		extraClass?: string,
	): void {
		const existingStatus = container.querySelector('.aar-test-status');
		if (existingStatus) {
			existingStatus.remove();
		}
		const existingAudio = container.querySelector('.aar-test-audio');
		if (existingAudio) {
			// Revoke the element's blob URL before dropping it: repeated
			// test recordings would otherwise leak one blob per rerun
			// until the settings tab is closed
			const src = existingAudio.getAttribute('src');
			if (src?.startsWith('blob:')) {
				URL.revokeObjectURL(src);
			}
			if (existingAudio === this.testAudioElement) {
				this.testAudioElement = null;
			}
			existingAudio.remove();
		}

		const statusEl = container.createDiv({ cls: 'aar-test-status' });
		statusEl.setText(message);
		if (isError) {
			statusEl.addClass('aar-test-error');
		}
		if (extraClass) {
			statusEl.addClass(extraClass);
		}
	}

	/**
	 * Removes test recording resources.
	 */
	private cleanupTestRecording(): void {
		this.testRecorder.cancel();

		if (this.testAudioElement) {
			const src = this.testAudioElement.src;
			if (src.startsWith('blob:')) {
				URL.revokeObjectURL(src);
			}
			this.testAudioElement.remove();
			this.testAudioElement = null;
		}
	}

	/**
	 * Cleans up test recording resources when settings tab is hidden,
	 * flushes a pending debounced text-setting save, and detaches the
	 * device-change listener the documentation row registered.
	 */
	override hide(): void {
		// Invalidate every in-flight enumeration and probe before
		// detaching controls.
		this.deviceRefreshGeneration++;
		this.formatAvailabilityGeneration++;
		void this.saveTextNow();

		// A switch to a note that was never picked stored nothing, so the
		// next visit opens the page on the text it really applies.
		this.profileText.forgetChoices();
		this.cleanupTestRecording();

		const devices = audioDeviceApi();
		if (devices && this.deviceChangeHandler) {
			devices.removeEventListener(
				'devicechange',
				this.deviceChangeHandler,
			);
		}
		this.deviceChangeHandler = null;

		// Obsidian's own teardown, which runs the cleanup every render row
		// returned.
		super.hide();
	}
}
