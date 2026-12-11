/**
 * Modal that configures and runs transcription for a single audio file.
 * Language, the participant profile and the destination are shown up front;
 * every other option sits in a collapsed More options block. The per-run options
 * (engine, language, diarization, the participant profile a diarized run
 * stores with the recording, destination, file format, in-note
 * toggles, the advanced settings that reveal the dictionary and two-pass mode,
 * and LLM post-processing) default from settings and can be overridden here for
 * this run only - the saved settings are never mutated. Shows progress and allows cancellation; the detailed
 * in-note templates (heading, timestamp/speaker/line format) remain in the
 * settings tab and are applied as configured there.
 * @module ui/TranscriptionModal
 */

import { MarkdownView, Notice } from 'obsidian';
import type { App, ButtonComponent, TFile } from 'obsidian';
import { PluginModal } from './PluginModal';
import type {
	AudioRecorderSettings,
	TranscriptionProviderId,
} from '../settings/settingsSchema';
import {
	LLM_TASK_OPTIONS,
	TRANSCRIPT_DESTINATION_OPTIONS,
	TRANSCRIPT_FILE_FORMAT_OPTIONS,
	TRANSCRIPTION_PROVIDER_OPTIONS,
} from '../settings/labels';
import {
	addDropdown,
	addText,
	addToggle,
	type SettingsSectionContext,
} from '../settings/settingControls';
import { ProfileTextSource } from '../settings/ProfileTextSource';
import { formatTimecode } from '../utils/TimeUtils';
import { readAudioMetadata } from '../utils/AudioFileAnalyzer';
import {
	AUTO_LANGUAGE,
	buildCostEstimate,
	costEstimateNeedsDuration,
	diarizationUnavailableNote,
	effectiveDiarize,
	effectiveWordTimestamps,
	effectiveTranscriptDestination,
	formatUsd,
	isProviderAvailableOnPlatform,
	languageNote,
	providerSupportsDiarization,
	wordTimestampsNote,
	wordTimestampsSelectable,
	providerSupportsDictionary,
	CostEstimateUnpricedReason,
	type CostEstimate,
	type CostEstimateLine,
	type LlmTask,
	type RecordingTranscriber,
	runOutcomeNotice,
	type SessionCostTracker,
	TranscriptDestination,
	type TranscriptFileFormat,
	type TranscriptionRunOutcome,
	writesTemplateNote,
	routedNoteOf,
} from '../transcription/api';
import {
	routeTemplate,
	type TemplateRoute,
} from '../templates/templateRouting';
import { CancellationSource } from '../utils/cancellation';
import {
	profilesOfKind,
	selectedProfile,
	selectedProfileId,
	setSelectedProfileId,
	ProfileKindId,
} from '../settings/profiles';
import type { SaveProgress } from '../types';
import { presetBodyOf, settingsWithPreset } from '../transcription/runPreset';
import { withCarriedTemplates } from '../settings/presetFile';
import { type PresetRow, renderPresetRow } from './presetRow';
import {
	changedRunOptions,
	withPresetOptions,
} from '../transcription/presetEdit';
import { focusPlace, restoreFocus } from './focusAcrossRender';
import { createProgressBar, type ProgressBar } from './progressBar';
import { addTaskProfilePicker } from './taskProfilePicker';
import {
	ENGINE_PARAM,
	LANGUAGE,
	optionLabel,
} from '../transcription/runOptionTables';
import { profileKind } from '../settings/profileKinds';
import { runOptionName } from '../settings/presetForm';

/** Default status label shown before the engine reports a finer-grained stage. */
const DEFAULT_TRANSCRIBE_LABEL = 'Transcribing...';

/**
 * Callbacks used when the modal is minimized while transcription continues.
 */
export type TranscriptionBackgroundProgressCallbacks = {
	/** Shows or updates the status-bar progress entry. */
	show: (progress: SaveProgress, restore: () => void) => void;
	/** Removes the status-bar progress entry owned by this modal. */
	clear: () => void;
};

/**
 * Options for a transcription modal instance.
 */
export type TranscriptionModalOptions = {
	autoStart?: boolean;
	/**
	 * Minimizes the dialog as soon as an automatic run has started, so it
	 * reports through the background progress instead of opening over what
	 * the user is doing. Only meaningful together with `autoStart`.
	 */
	startMinimized?: boolean;
	notePath?: string | undefined;
	backgroundProgress?: TranscriptionBackgroundProgressCallbacks;
	/**
	 * Persists the run's choice of profile for one kind, so it defaults next
	 * time and reaches whatever runs from the plugin settings rather than from
	 * this dialog's copy: transcribe-on-save, and the after-transcription
	 * chapter generation. One callback for every kind, because the dialog's
	 * pickers differ in nothing but the kind they pick.
	 */
	onProfileSelected?: (kind: ProfileKindId, id: string) => Promise<void>;
	/**
	 * Saves the options of the run as a new preset and answers its id, so the
	 * dialog shows it picked. Absent where nothing can keep one, and the
	 * button then saves nothing.
	 */
	onPresetSaved?: (name: string, body: string) => Promise<string>;
	/**
	 * Keeps the options changed in the dialog in the preset picked there, as
	 * its new text. Absent where nothing can keep one.
	 */
	onPresetUpdated?: (id: string, body: string) => Promise<void>;
	/** Opens the presets where they are edited. */
	onEditPresets?: () => void;
	/**
	 * Runs the transcription with the plugin's services: the sidecar store,
	 * the session total and the chapters that follow a run. The dialog only
	 * shows what the run does.
	 */
	transcriber: Pick<RecordingTranscriber, 'transcribe'>;
	/**
	 * The session total the run reports to, read here to show the spending
	 * so far beside the estimate.
	 */
	costTracker?: SessionCostTracker | undefined;
	/**
	 * Told how each run ended, for a caller that waits on the dialog it
	 * opened - the command line, which answers only once the run is over.
	 */
	onRunSettled?: (outcome: TranscriptionRunOutcome) => void;
};

/**
 * Formats the cost value of one estimate line: the amount for a priced
 * line, "no API cost" for the free local engine, or a short reason when it
 * could not be priced (unknown model, or the duration could not be read).
 * @param line - One line of the combined cost estimate
 */
function formatCostLine(line: CostEstimateLine): string {
	if (line.free) {
		return 'no API cost';
	}
	if (line.usd !== null) {
		return `~${formatUsd(line.usd)}`;
	}
	return line.reason === CostEstimateUnpricedReason.NoDuration
		? 'estimate unavailable (duration unreadable)'
		: 'no built-in rate';
}

/**
 * Transcription dialog for a single audio file.
 */
export class TranscriptionModal extends PluginModal {
	/**
	 * The run's cancellation, replaced whenever a run starts. One object
	 * answers both halves of a cancel - the flag the run checks between parts
	 * and the signal its requests abort on - so the two cannot disagree. Held
	 * non-null and rebuilt in setRunning, which makes "a running job can be
	 * cancelled" true by construction rather than by ordering.
	 */
	private cancellation = new CancellationSource();
	private statusEl: HTMLElement | null = null;
	private elapsedEl: HTMLElement | null = null;
	/** Interval handle for the live elapsed-time counter (null when stopped). */
	private elapsedTimer: number | null = null;
	/** Wall-clock start of the current run, in ms, for the elapsed counter. */
	private runStartedAt = 0;
	private progressBar: ProgressBar | null = null;
	private configEl: HTMLElement | null = null;
	/** Whether the More options block is expanded; kept across config re-renders. */
	private advancedOpen = false;
	/** Container for the pre-run estimate and the session total lines. */
	private costEstimateEl: HTMLElement | null = null;
	/** Live "cost so far" line while a multi-part run is in flight. */
	private runningCostEl: HTMLElement | null = null;
	/** Probed audio duration in seconds; null when unknown/unreadable. */
	private durationSeconds: number | null = null;
	/**
	 * Bytes read to probe the duration, kept so the run itself can reuse them
	 * instead of reading the whole file a second time. Released once the run
	 * consumes them or the dialog closes.
	 */
	private probedBytes: ArrayBuffer | null = null;
	/** True once the duration probe was kicked off (guards a single probe). */
	private probeStarted = false;
	/** True once the duration probe finished (successfully or not). */
	private probeFinished = false;
	private runButton: ButtonComponent | null = null;
	private minimizeButton: ButtonComponent | null = null;
	private secondaryButton: ButtonComponent | null = null;
	private rendered = false;
	private minimized = false;
	private lastProgress: SaveProgress = {
		percent: 0,
		description: DEFAULT_TRANSCRIBE_LABEL,
	};
	/** Per-run settings copy: edited here, never persisted to plugin data. */
	private readonly runSettings: AudioRecorderSettings;
	/** Why the picked preset could not be applied, shown on its row. */
	private presetProblem: string | null = null;
	/**
	 * The run as the picked preset left it, which a change in the dialog is
	 * told from; and that preset's whole run as text, before the dialog
	 * fitted it to the note at hand, which is what a preset saved from here
	 * starts from.
	 */
	private pickedSettings: AudioRecorderSettings;
	private pickedBody = '';
	/** The Preset row, refreshed when an option below it changes. */
	private presetRow: PresetRow | null = null;
	/**
	 * Note the transcript is inserted into and timecode links are built
	 * against - resolved once at construction so the run targets the right
	 * note even if the active pane changes before it starts. Kept as the
	 * file, which Obsidian carries through a rename: a run's Templater
	 * commands may rename or move it, and a run started again after a cancel
	 * must find it where they left it.
	 */
	private readonly note: TFile | null;
	/** The note's path when the dialog opened; '' for none. */
	private readonly openedNotePath: string;
	/**
	 * Which template the note calls for, and why. Routed again on every
	 * preset pick, since a preset starts the run's options over, and once
	 * when the run comes to write a template note.
	 */
	private route: TemplateRoute | undefined;

	constructor(
		app: App,
		private readonly file: TFile,
		private readonly getSettings: () => AudioRecorderSettings,
		private readonly options: TranscriptionModalOptions,
	) {
		super(app);
		// Shallow copy is enough: every option edited here is a primitive.
		this.runSettings = { ...getSettings() };
		this.pickedSettings = this.runSettings;
		// Prefer an explicit note (transcribe-on-save passes the note the
		// recording embed was inserted into); otherwise the active Markdown
		// note. When neither exists (e.g. the audio file itself is the active
		// pane, as with the command), in-note insertion cannot work, so an
		// in-note-only destination is downgraded to a file up front instead of
		// always falling back with a misleading "could not insert" notice.
		this.openedNotePath =
			this.options.notePath ??
			app.workspace.getActiveViewOfType(MarkdownView)?.file?.path ??
			'';
		this.note = app.vault.getFileByPath(this.openedNotePath);
		// The dialog opens on the preset picked last, as it opens on the
		// profiles picked last.
		this.pickPreset(
			selectedProfileId(this.runSettings, ProfileKindId.RunPreset),
		);
	}

	/**
	 * The note's path now, which a run may have renamed or moved; the path
	 * from when the dialog opened when it named no file.
	 */
	private get notePath(): string {
		return this.note?.path ?? this.openedNotePath;
	}

	/**
	 * Starts the run's options over from the plugin's settings with a preset
	 * laid over them, so picking a second preset does not keep what the first
	 * one set. The copy is refilled rather than replaced, because the rows
	 * already rendered write into it.
	 * @param presetId - Id of the preset, '' for none
	 */
	private pickPreset(presetId: string): void {
		const { settings, problem } = settingsWithPreset(
			this.getSettings(),
			presetId,
		);
		this.presetProblem = problem;
		this.pickedBody = presetBodyOf(settings);
		Object.assign(this.runSettings, settings);
		this.runSettings.transcriptDestination = effectiveTranscriptDestination(
			this.runSettings.transcriptDestination,
			this.notePath !== '',
			writesTemplateNote(this.runSettings),
		);
		this.route = this.routeTemplate();
		this.pickedSettings = { ...this.runSettings };
	}

	/**
	 * The options changed in the dialog since the preset was picked, each
	 * with the value it has now.
	 */
	private changedOptions(): [param: string, value: string][] {
		return changedRunOptions(this.pickedSettings, this.runSettings);
	}

	/**
	 * The picked preset's run with the dialog's changes over it, as text.
	 * What the dialog itself fitted to the note at hand - a destination that
	 * needs a note, the template the note calls for - is no change of the
	 * user's and stays out of it.
	 */
	private presetBodyNow(): string {
		return withPresetOptions(
			this.getSettings(),
			this.pickedBody,
			this.changedOptions(),
		);
	}

	/**
	 * Keeps the dialog's changes in the picked preset, and counts changes
	 * from there on. The changes are laid over the preset's own text, so its
	 * remarks and the order of its lines stay as they were written.
	 */
	private async updatePreset(): Promise<void> {
		const live = this.getSettings();
		const preset = selectedProfile(
			this.runSettings,
			ProfileKindId.RunPreset,
		);
		if (!preset) {
			return;
		}
		await this.options.onPresetUpdated?.(
			preset.id,
			withPresetOptions(live, preset.body, this.changedOptions()),
		);
		this.runSettings.profiles = withCarriedTemplates(
			this.getSettings().profiles,
			this.runSettings.profiles,
		);
		this.pickedBody = this.presetBodyNow();
		this.pickedSettings = { ...this.runSettings };
		this.renderConfig();
	}

	/**
	 * Selects for the run the template its note calls for, so the dialog
	 * shows it before the run and a pick there overrides it.
	 * @returns What chose it; undefined for a run without a template
	 */
	private routeTemplate(): TemplateRoute | undefined {
		if (!writesTemplateNote(this.runSettings)) {
			return undefined;
		}
		const route = routeTemplate(
			this.runSettings,
			routedNoteOf(this.app, this.notePath),
		);
		setSelectedProfileId(
			this.runSettings,
			ProfileKindId.LlmTemplate,
			route.templateId,
		);
		return route;
	}

	/**
	 * Routes the run once it comes to write a template note, after the dialog
	 * opened on a task that wrote none, and never again after that, so a
	 * template picked in the dialog is not overwritten by the note's rules.
	 */
	private routeOnTemplateTask(): void {
		if (this.route === undefined) {
			this.route = this.routeTemplate();
			// The note's template is the dialog's fitting, not a change of
			// the user's, so it is no difference from the preset picked.
			this.pickedSettings.selectedProfileIds = {
				...this.pickedSettings.selectedProfileIds,
				[ProfileKindId.LlmTemplate]: selectedProfileId(
					this.runSettings,
					ProfileKindId.LlmTemplate,
				),
			};
		}
	}

	/**
	 * Saves the options as they stand as a preset and shows it picked.
	 * @param name - The name the user gave it
	 */
	private async savePreset(name: string): Promise<void> {
		const body = this.presetBodyNow();
		const id = await this.options.onPresetSaved?.(name, body);
		if (id === undefined) {
			return;
		}
		this.runSettings.profiles = withCarriedTemplates(
			this.getSettings().profiles,
			this.runSettings.profiles,
		);
		setSelectedProfileId(this.runSettings, ProfileKindId.RunPreset, id);
		this.pickedBody = body;
		this.pickedSettings = { ...this.runSettings };
		this.renderConfig();
	}

	override onOpen(): void {
		if (this.rendered) {
			this.minimized = false;
			this.clearBackgroundProgress();
			return;
		}

		const { contentEl } = this;
		contentEl.empty();
		this.setDialogTitle('Transcribe audio');
		this.renderSource(this.file);

		this.configEl = contentEl.createDiv({ cls: 'aar-transcribe-options' });
		this.renderConfig();

		// Pre-run cost estimate and session total; refreshed whenever a control
		// changes a value, on every config re-render, and when the duration
		// probe finishes. The probe is kicked off lazily from
		// updateCostEstimate only when a priced line actually needs the
		// duration, so a disabled estimate, a free local run, or an auto-run
		// never reads the whole file for nothing.
		this.costEstimateEl = contentEl.createDiv({
			cls: 'aar-transcribe-cost',
		});
		this.updateCostEstimate();

		this.statusEl = contentEl.createDiv({ cls: 'aar-modal-status' });
		this.statusEl.setText('Ready.');
		this.progressBar = createProgressBar(
			contentEl,
			'aar-transcribe-progress',
			'Transcription progress',
		);
		// Live elapsed-time counter; hidden until a run starts so an idle dialog
		// shows no stray "0:00".
		this.elapsedEl = contentEl.createDiv({ cls: 'aar-transcribe-elapsed' });
		// Live cumulative cost while a multi-part run is in flight.
		this.runningCostEl = contentEl.createDiv({
			cls: 'aar-transcribe-cost-running',
		});

		this.renderActions(
			{
				text: 'Transcribe',
				cta: true,
				ref: (button) => {
					this.runButton = button;
				},
				onClick: () => this.startRun(true),
			},
			{
				text: 'Minimize',
				disabled: true,
				ref: (button) => {
					this.minimizeButton = button;
				},
				onClick: () => {
					this.minimize();
				},
			},
			{
				text: 'Close',
				ref: (button) => {
					this.secondaryButton = button;
				},
				onClick: () => {
					if (this.busy) {
						this.cancelRun();
					} else {
						this.close();
					}
				},
			},
		);

		this.rendered = true;
		// The first renderConfig() ran before the button existed; set its
		// initial state now so a stored unavailable engine reads as blocked.
		this.refreshRunButtonState();

		if (this.options.autoStart) {
			// Auto-run for the transcribe-on-save hook: the modal still shows
			// progress and offers cancel, so an automatic run stays visible and
			// interruptible instead of being a silent background job.
			// Nobody saw or chose its template, so the run routes it again
			// and names it once it is over.
			void this.startRun(false);
			// The run is busy from its first synchronous step, so the dialog
			// closes in the same task it opened in and is never painted.
			if (this.options.startMinimized) {
				this.minimize();
			}
		}
	}

	/**
	 * Renders the editable per-run option controls into the config container.
	 * Re-invoked when an option that reveals or hides others changes.
	 */
	private renderConfig(): void {
		const container = this.configEl;
		if (!container) {
			return;
		}
		const focus = focusPlace(container);
		container.empty();
		const s = this.runSettings;
		const profileText = new ProfileTextSource(this.app.vault);
		const ctx: SettingsSectionContext = {
			containerEl: container,
			settings: s,
			// Per-run dialog: options are not persisted to plugin data.
			save: () => Promise.resolve(),
			rerender: () => {
				this.renderConfig();
			},
			saveDebounced: () => {
				/* no debounced persistence in the dialog */
			},
			// Every control here writes into the run snapshot the estimate is
			// computed from, and the dialog persists nothing, so the two hooks
			// that would otherwise be the refresh point are no-ops. Re-pricing
			// therefore hangs off the one hook every control passes through,
			// instead of a `rerender` flag each price-affecting control has to
			// remember - which the LLM task and the two-pass toggle did not.
			onValueChanged: () => {
				this.updateCostEstimate();
				this.presetRow?.refresh();
			},
		};

		const canDiarize = providerSupportsDiarization(
			s.transcriptionProvider,
			s,
		);
		// Whether speaker labels will actually be produced for this run; gates the
		// Include speakers toggle below the same way it gates the toggle itself.
		const diarizes = effectiveDiarize(
			s.transcriptionProvider,
			s.transcriptionDiarize,
			s,
		);
		this.presetRow = renderPresetRow(container, {
			app: this.app,
			settings: s,
			problem: this.presetProblem,
			changed: () => this.changedOptions().map(([param]) => param),
			onUpdate: () => {
				void this.updatePreset();
			},
			onEdit: () => {
				this.options.onEditPresets?.();
			},
			onPick: (id) => {
				this.pickPreset(id);
				void this.options.onProfileSelected?.(
					ProfileKindId.RunPreset,
					id,
				);
				this.renderConfig();
			},
			onSave: (name) => {
				void this.savePreset(name);
			},
		});
		addText(ctx, {
			name: LANGUAGE.label,
			// The same sentence the settings tab shows, so one engine cannot be
			// described two ways: on an engine that detects the language itself
			// it says the request drops the code and that auto chapters still
			// read it, which is also why the row is not disabled there.
			desc: languageNote(s.transcriptionProvider),
			get: () => s.transcriptionLanguage,
			set: (v) => (s.transcriptionLanguage = v.trim() || AUTO_LANGUAGE),
			// Refused as the settings refuse it, rather than sent to the
			// engine for this run.
			validate: LANGUAGE.reject,
		});
		if (diarizes) {
			// Only meaningful with diarization: the roster this profile fills is
			// written alongside the speakers the run detects, and there are none
			// without it.
			const speakerProfiles = profilesOfKind(
				s.profiles,
				ProfileKindId.Participants,
			);
			// A stored id whose profile was removed reads as None here.
			const selectedSpeakerProfileId = selectedProfileId(
				s,
				ProfileKindId.Participants,
			);
			addDropdown(ctx, {
				name: runOptionName('participants'),
				desc: profileText.describe(
					'Names saved with this recording, so the Rename speakers dialog suggests them. Profiles are created there.',
					selectedProfile(s, ProfileKindId.Participants),
				),
				options: [
					{
						value: '',
						label: profileKind(ProfileKindId.Participants)
							.noneLabel,
					},
					...speakerProfiles.map((profile) => ({
						value: profile.id,
						label: profile.name,
					})),
				],
				get: () => selectedSpeakerProfileId,
				set: (v) => {
					// Affects this run (runSettings clone); persist as the
					// remembered choice for the next dialog and transcribe-on-save.
					setSelectedProfileId(s, ProfileKindId.Participants, v);
					void this.options.onProfileSelected?.(
						ProfileKindId.Participants,
						v,
					);
				},
				// Re-render so the line naming the picked roster's text follows
				// the pick.
				rerender: true,
			});
		}
		addDropdown(ctx, {
			name: optionLabel('destination'),
			options: TRANSCRIPT_DESTINATION_OPTIONS,
			get: () => s.transcriptDestination,
			set: (v) => (s.transcriptDestination = v as TranscriptDestination),
			rerender: true,
		});
		// Everything past the three rows most runs touch sits in a collapsed
		// native <details> block, so the dialog stays short enough to reach
		// Transcribe without scrolling. Its open state survives the re-renders
		// the controls inside trigger, and it opens by itself when the stored
		// engine cannot run here, so the reason Transcribe is blocked is shown.
		const advancedEl = container.createEl('details', {
			cls: 'aar-transcribe-advanced',
		});
		advancedEl.open =
			this.advancedOpen || !this.isSelectedEngineAvailable();
		advancedEl.createEl('summary', {
			cls: 'aar-transcribe-advanced-summary',
			// Not "Advanced": that word already names the Advanced settings
			// switch this block holds, which in turn reveals the two-pass mode.
			text: 'More options',
		});
		advancedEl.addEventListener('toggle', () => {
			this.advancedOpen = advancedEl.open;
		});
		const advancedCtx: SettingsSectionContext = {
			...ctx,
			containerEl: advancedEl,
		};
		addDropdown(advancedCtx, {
			name: optionLabel(ENGINE_PARAM),
			// Explain the blocked run when the stored engine cannot execute
			// here (a local whisper.cpp selection synced to mobile), so the
			// disabled Transcribe button below is self-evident.
			desc: this.isSelectedEngineAvailable()
				? undefined
				: 'The selected engine is not available on this device. Pick a cloud engine to transcribe here.',
			// Engines the platform cannot run stay listed but blocked,
			// matching the settings tab.
			options: TRANSCRIPTION_PROVIDER_OPTIONS.map((option) => ({
				...option,
				disabled: !isProviderAvailableOnPlatform(option.value),
			})),
			get: () => s.transcriptionProvider,
			set: (v) =>
				(s.transcriptionProvider = v as TranscriptionProviderId),
			// Re-render so the diarization toggle reflects the new engine's
			// capabilities (enabled only when the engine can diarize).
			rerender: true,
		});
		addToggle(advancedCtx, {
			name: optionLabel('diarize'),
			desc: canDiarize
				? 'Request speaker labels (providers detect the speaker count automatically).'
				: diarizationUnavailableNote(s.transcriptionProvider),
			// Reflect the effective state: a stored "on" from a diarizing engine
			// must read as off here when the chosen engine cannot diarize.
			get: () =>
				effectiveDiarize(
					s.transcriptionProvider,
					s.transcriptionDiarize,
					s,
				),
			set: (v) => (s.transcriptionDiarize = v),
			disabled: !canDiarize,
			// Re-render so the Include speakers toggle below tracks this one:
			// without diarization there are no speaker labels to include.
			rerender: true,
		});
		addToggle(advancedCtx, {
			name: optionLabel('words'),
			desc: wordTimestampsNote(s.transcriptionProvider),
			// Reflect what this run will produce: a stored "off" reads as on
			// for an engine that returns the words anyway, and a stored "on"
			// as off for one that never does.
			get: () =>
				effectiveWordTimestamps(
					s.transcriptionProvider,
					s.transcriptionWordTimestamps,
				),
			set: (v) => (s.transcriptionWordTimestamps = v),
			disabled: !wordTimestampsSelectable(s.transcriptionProvider),
		});

		// Advanced settings: a per-run master switch mirroring the settings tab.
		// It reveals the dictionary term biasing and the two-pass mode; off keeps
		// a single plain pass with no biasing. Defaults from the saved setting
		// and, like every dialog control, never persists to plugin data.
		addToggle(advancedCtx, {
			name: optionLabel('advanced'),
			desc: 'Reveal the dictionary and the experimental two-pass mode for this run. Off keeps a single plain pass with no term biasing.',
			get: () => s.transcriptionAdvancedSettingsEnabled,
			set: (v) => (s.transcriptionAdvancedSettingsEnabled = v),
			// Re-render so the dictionary and two-pass controls appear or hide.
			rerender: true,
		});
		if (s.transcriptionAdvancedSettingsEnabled) {
			const profiles = profilesOfKind(
				s.profiles,
				ProfileKindId.Dictionary,
			);
			// A stored id whose profile was removed reads as None here.
			const selectedDictionaryProfileId = selectedProfileId(
				s,
				ProfileKindId.Dictionary,
			);
			addDropdown(advancedCtx, {
				name: runOptionName('dictionary'),
				desc: profileText.describe(
					providerSupportsDictionary(s.transcriptionProvider)
						? 'Bias recognition toward a named glossary, or None.'
						: 'The selected engine cannot bias recognition; the dictionary is ignored.',
					selectedProfile(s, ProfileKindId.Dictionary),
				),
				options: [
					{
						value: '',
						label: profileKind(ProfileKindId.Dictionary).noneLabel,
					},
					...profiles.map((profile) => ({
						value: profile.id,
						label: profile.name,
					})),
				],
				get: () => selectedDictionaryProfileId,
				set: (v) => {
					// Affects this run (runSettings clone); persist as the
					// remembered choice for the next dialog and transcribe-on-save.
					setSelectedProfileId(s, ProfileKindId.Dictionary, v);
					void this.options.onProfileSelected?.(
						ProfileKindId.Dictionary,
						v,
					);
				},
				// Re-render so the line naming the picked glossary's text
				// follows the pick.
				rerender: true,
			});

			// Advanced two-pass mode: the sub-toggle under the advanced settings,
			// a per-run override of the saved setting so a pricier context-biased
			// run can be enabled (or skipped) for this file. It reuses the
			// Dictionary terms picked above; the length safeguard stays in the
			// settings tab, so only the on/off decision is per-run here.
			addToggle(advancedCtx, {
				name: optionLabel('twopass'),
				desc: 'Transcribe twice and bias the second pass with LLM-generated context (names, jargon, English acronyms), reusing the Dictionary terms above. Roughly 2x the engine cost plus LLM calls. The length safeguard stays in settings.',
				get: () => s.transcriptionAdvancedEnabled,
				set: (v) => (s.transcriptionAdvancedEnabled = v),
			});
		}

		if (s.transcriptDestination !== TranscriptDestination.Note) {
			addDropdown(advancedCtx, {
				name: optionLabel('format'),
				options: TRANSCRIPT_FILE_FORMAT_OPTIONS,
				get: () => s.transcriptFileFormat,
				set: (v) =>
					(s.transcriptFileFormat = v as TranscriptFileFormat),
			});
		}
		// In-note formatting applies only when the transcript Markdown is
		// rendered into the note (note/both). For file/link only the sidecar
		// file is produced, so these toggles would have no effect.
		if (
			s.transcriptDestination === TranscriptDestination.Note ||
			s.transcriptDestination === TranscriptDestination.Both
		) {
			addToggle(advancedCtx, {
				name: optionLabel('timestamps'),
				get: () => s.transcriptIncludeTimestamps,
				set: (v) => (s.transcriptIncludeTimestamps = v),
			});
			addToggle(advancedCtx, {
				name: optionLabel('speakers'),
				desc: diarizes
					? undefined
					: 'Available only with speaker diarization.',
				get: () => s.transcriptIncludeSpeakers,
				set: (v) => (s.transcriptIncludeSpeakers = v),
				disabled: !diarizes,
			});
		}

		addToggle(advancedCtx, {
			name: optionLabel('postprocess'),
			desc: 'Clean up, summarize, or apply a custom instruction with an LLM.',
			get: () => s.llmPostProcessEnabled,
			set: (v) => {
				s.llmPostProcessEnabled = v;
				this.routeOnTemplateTask();
			},
			rerender: true,
		});
		if (s.llmPostProcessEnabled) {
			// The dialog offers only the task. The LLM engine and model are
			// per run as well, but a run takes them from its preset or from
			// llm= and llmmodel=, and the endpoint and key behind them stay in
			// the settings, since a key cannot be entered safely in a
			// transient dialog.
			addDropdown(advancedCtx, {
				name: optionLabel('task'),
				options: LLM_TASK_OPTIONS,
				get: () => s.llmPostProcessTask,
				set: (v) => {
					s.llmPostProcessTask = v as LlmTask;
					this.routeOnTemplateTask();
				},
				// Drawn again so the profile row below offers the new task's.
				rerender: true,
			});
			addTaskProfilePicker(
				advancedCtx,
				profileText,
				(kind, id) => {
					// Affects this run and is remembered as the next one's.
					void this.options.onProfileSelected?.(kind, id);
				},
				this.route,
			);
		}
		if (s.transcriptionAutoChaptersEnabled) {
			addToggle(advancedCtx, {
				name: optionLabel('chapters'),
				desc: 'After transcribing, ask the LLM to add titled chapters to the enhanced player.',
				get: () => s.transcriptionAutoChaptersOnTranscribe,
				set: (v) => (s.transcriptionAutoChaptersOnTranscribe = v),
				// Re-render so the chapter-profile picker below appears or
				// hides in step with the toggle.
				rerender: true,
			});
			if (s.transcriptionAutoChaptersOnTranscribe) {
				const chapterProfiles = profilesOfKind(
					s.profiles,
					ProfileKindId.ChapterPrompt,
				);
				// A stored id whose profile was removed reads as None here.
				const selectedChapterProfileId = selectedProfileId(
					s,
					ProfileKindId.ChapterPrompt,
				);
				// Compact picker whose only description is the line naming the
				// picked guidance's text, so the section does not grow tall.
				addDropdown(advancedCtx, {
					name: runOptionName('guidance'),
					desc: profileText.status(
						selectedProfile(s, ProfileKindId.ChapterPrompt),
					),
					options: [
						{ value: '', label: 'None (base prompt)' },
						...chapterProfiles.map((profile) => ({
							value: profile.id,
							label: profile.name,
						})),
					],
					get: () => selectedChapterProfileId,
					set: (v) => {
						// Affects this run and, persisted, the after-transcription
						// generation which reads the plugin settings.
						setSelectedProfileId(s, ProfileKindId.ChapterPrompt, v);
						void this.options.onProfileSelected?.(
							ProfileKindId.ChapterPrompt,
							v,
						);
					},
					rerender: true,
				});
			}
		}
		restoreFocus(container, focus);
		// Re-evaluated on every rerender (the Engine dropdown triggers one),
		// so the Transcribe button tracks the freshly selected engine.
		this.refreshRunButtonState();
		// The estimate is computed from the whole snapshot, so it is drawn on
		// the first render and on any re-render; a control that changes a value
		// without reshaping the config refreshes it through onValueChanged.
		this.updateCostEstimate();
	}

	/**
	 * Kicks off the duration probe at most once. Only called when a priced
	 * estimate line actually needs the duration, so a disabled estimate or a
	 * free local run never triggers a read.
	 */
	private maybeProbeDuration(): void {
		if (this.probeStarted) {
			return;
		}
		this.probeStarted = true;
		void this.probeDuration();
	}

	/**
	 * Reads the audio duration and refreshes the estimate once it resolves.
	 *
	 * Every priced line is sized by the duration, so a file whose duration
	 * cannot be read shows no estimate at all. The container headers answer for
	 * most files and cost nothing, but a recorder writing live leaves no
	 * duration in the segment it has not finished, which is this plugin's own
	 * output - so the read goes on to the browser rather than giving up on the
	 * files the plugin produces itself. A length none of them could read stays
	 * null and is shown as unavailable: priced as a number it would put a
	 * confident zero on every line of the breakdown, which is the one answer
	 * worse than no answer. Failure still leaves the duration unknown; the
	 * estimate degrades instead of blocking the dialog.
	 */
	private async probeDuration(): Promise<void> {
		try {
			const bytes = await this.app.vault.readBinary(this.file);
			// Keep the bytes so the imminent run reuses them rather than reading
			// the whole file again.
			this.probedBytes = bytes;
			const metadata = await readAudioMetadata(bytes, this.file.path);
			this.durationSeconds = metadata?.durationSeconds ?? null;
		} catch {
			this.durationSeconds = null;
			this.probedBytes = null;
		}
		this.probeFinished = true;
		this.updateCostEstimate();
	}

	/**
	 * Renders the combined pre-run estimate (transcription plus any
	 * post-processing pass) and the running session total. Hidden entirely
	 * when cost estimates are off. The audio probe is deferred to here and
	 * started only when a priced line needs the duration, so a disabled
	 * estimate, a free local run, or an auto-run never reads the whole file
	 * just to price it - and an auto-run, which immediately reads the file to
	 * transcribe, never holds two copies at once.
	 */
	private updateCostEstimate(): void {
		const el = this.costEstimateEl;
		if (!el) {
			return;
		}
		el.empty();
		const s = this.runSettings;
		if (!s.transcriptionShowCostEstimates) {
			return;
		}
		if (
			costEstimateNeedsDuration(s) &&
			!this.probeFinished &&
			!this.options.autoStart
		) {
			this.maybeProbeDuration();
			el.createDiv({
				cls: 'aar-transcribe-cost-title',
				text: 'Estimating cost...',
			});
		} else if (!this.options.autoStart || this.probeFinished) {
			this.renderCostEstimate(
				el,
				buildCostEstimate(s, this.durationSeconds),
			);
		}
		this.renderSessionTotal(el);
	}

	/** Renders the estimate breakdown: a line per part, the total, and pricing links. */
	private renderCostEstimate(el: HTMLElement, estimate: CostEstimate): void {
		el.createDiv({
			cls: 'aar-transcribe-cost-title',
			text: 'Estimated cost',
		});
		const list = el.createEl('ul', { cls: 'aar-transcribe-cost-list' });
		for (const line of estimate.lines) {
			const model = line.model ? ` (${line.model})` : '';
			list.createEl('li', {
				text: `${line.label} - ${line.providerName}${model}: ${formatCostLine(line)}`,
			});
		}
		if (estimate.totalUsd !== null) {
			const suffix = estimate.hasUnpriced
				? ' (excludes unpriced parts)'
				: '';
			// Named as this run's forecast because it sits directly above the
			// session total, which is a different quantity: an unlabelled
			// "estimated total" beside an accumulated one reads as a broken
			// calculation rather than as two answers to two questions.
			el.createDiv({
				cls: 'aar-transcribe-cost-total',
				text: `Estimated total for this run: ~${formatUsd(estimate.totalUsd)}${suffix}`,
			});
		}
		// Every line past the transcription one is an LLM step (context agents,
		// post-processing, chapters), billed by the LLM provider, which reports
		// no usage. They are priced from the same step model both here and when
		// they run, and they do reach the session total - so the only caveat
		// left is that their share of it is an estimate rather than a
		// provider-reported figure.
		if (estimate.lines.length > 1) {
			el.createDiv({
				cls: 'aar-transcribe-cost-note',
				text: 'The LLM steps above are billed by their own provider, which reports no usage, so their share of the session total is estimated.',
			});
		}
		this.renderPricingLinks(el, estimate);
	}

	/**
	 * Renders one "check current pricing" link per distinct provider the
	 * estimate involves, replacing a static "verify against your provider"
	 * caveat so the link points at whichever providers this run uses.
	 */
	private renderPricingLinks(el: HTMLElement, estimate: CostEstimate): void {
		// Collect distinct providers as a definite-URL shape so the anchor below
		// needs no fallback for a possibly-missing href.
		const seen = new Set<string>();
		const linked: { providerName: string; pricingUrl: string }[] = [];
		for (const line of estimate.lines) {
			if (!line.pricingUrl || seen.has(line.pricingUrl)) {
				continue;
			}
			seen.add(line.pricingUrl);
			linked.push({
				providerName: line.providerName,
				pricingUrl: line.pricingUrl,
			});
		}
		if (linked.length === 0) {
			return;
		}
		const note = el.createDiv({ cls: 'aar-transcribe-cost-note' });
		note.createSpan({
			text: 'Built-in approximate rates. Check current pricing: ',
		});
		linked.forEach((provider, index) => {
			if (index > 0) {
				note.createSpan({ text: ', ' });
			}
			// Open the pricing page in the browser rather than navigating the
			// Obsidian window, matching the convention used for every other
			// external anchor in the plugin.
			note.createEl('a', {
				text: provider.providerName,
				attr: {
					href: provider.pricingUrl,
					target: '_blank',
					rel: 'noopener',
				},
			});
		});
		note.createSpan({ text: '.' });
	}

	/**
	 * Renders the running per-session spending, set under its own heading so it
	 * reads as a second figure rather than as the tail of the estimate above it:
	 * the two cover different spans and are never meant to be subtracted.
	 */
	private renderSessionTotal(el: HTMLElement): void {
		const tracker = this.options.costTracker;
		if (!tracker?.hasEntries()) {
			return;
		}
		const notes: string[] = [];
		const unpriced = tracker.unpricedRuns();
		if (unpriced > 0) {
			notes.push(
				`${String(unpriced)} run${unpriced > 1 ? 's' : ''} not priced`,
			);
		}
		// Most of the total is now what the vendors themselves reported, so
		// the line says how much of it is not: an estimate presented as a
		// measurement is the thing this counter exists to avoid.
		const estimated = tracker.estimatedRuns();
		if (estimated > 0) {
			notes.push(
				`${String(estimated)} step${estimated > 1 ? 's' : ''} estimated`,
			);
		}
		const suffix = notes.length > 0 ? ` (${notes.join(', ')})` : '';
		el.createDiv({
			cls: 'aar-transcribe-cost-session-title',
			text: 'Session spending',
		});
		el.createDiv({
			cls: 'aar-transcribe-cost-session',
			text: `Spent this session: ~${formatUsd(tracker.totalUsd())}${suffix}`,
		});
		el.createDiv({
			cls: 'aar-transcribe-cost-note',
			text: 'Everything priced since Obsidian started; this run is not counted yet.',
		});
	}

	/**
	 * Whether the engine selected for this run can execute on this
	 * platform. A stored engine synced from another platform (local
	 * whisper.cpp on mobile) stays visible but cannot transcribe here.
	 * @returns True when the selected engine is usable on this platform
	 */
	private isSelectedEngineAvailable(): boolean {
		return isProviderAvailableOnPlatform(
			this.runSettings.transcriptionProvider,
		);
	}

	/**
	 * Disables the Transcribe button while a run is in flight or when the
	 * selected engine cannot run on this platform, so a stored engine
	 * synced from another device cannot be launched into a doomed run.
	 */
	private refreshRunButtonState(): void {
		this.runButton?.setDisabled(
			this.busy || !this.isSelectedEngineAvailable(),
		);
	}

	/**
	 * Runs the transcription, updating progress and handling errors.
	 * @param picked - Whether the user started it from the dialog, which
	 *   showed the template and let it be changed; an automatic run is not
	 */
	private async startRun(picked: boolean): Promise<void> {
		if (this.busy) {
			return;
		}
		// Guard the run itself, not just the option's disabled state: a
		// stored engine that cannot execute here (local whisper.cpp on
		// mobile) stays the selected value, so without this a click would
		// launch a doomed run that only fails with a generic error.
		if (!this.isSelectedEngineAvailable()) {
			const message =
				'The selected engine is not available on this device. Pick a cloud engine to transcribe here.';
			new Notice(message);
			this.options.onRunSettled?.({ status: 'failed', message });
			return;
		}
		this.setRunning(true);
		this.updateProgress(0, DEFAULT_TRANSCRIBE_LABEL);
		// Snapshot the options so a control toggled mid-run cannot change an
		// in-flight job; edits only affect the next attempt after a failure.
		const settings = { ...this.runSettings };
		this.runningCostEl?.setText('');
		try {
			const outcome = await this.options.transcriber.transcribe({
				file: this.file,
				settings,
				notePath: this.notePath,
				templatePicked: picked,
				durationSeconds: () => this.durationSeconds,
				// Reuse the bytes read for the estimate probe so a manual run
				// does not read the whole file twice (undefined on an auto-run,
				// which never probes).
				audioBytes: this.probedBytes ?? undefined,
				// Releases the run from the request in flight at once.
				token: this.cancellation.token,
				onProgress: (fraction, label) => {
					this.updateProgress(fraction, label);
				},
				onCost: (cost) => {
					// Live spending line: only when the parts completed so
					// far actually priced to something.
					if (
						settings.transcriptionShowCostEstimates &&
						cost.usd !== null &&
						cost.usd > 0
					) {
						this.runningCostEl?.setText(
							`Cost so far: ~${formatUsd(cost.usd)}`,
						);
					}
				},
			});
			// Whatever the run recorded, a failed one included, is in the
			// session line before a follow-up run is priced.
			this.updateCostEstimate();
			this.options.onRunSettled?.(outcome);
			this.showOutcome(outcome);
		} finally {
			if (this.busy) {
				this.setRunning(false);
			}
			this.clearBackgroundProgress();
			// The run consumed the probe bytes (or failed); drop the reference so
			// a large recording is not held after the run. A retry re-reads.
			this.probedBytes = null;
		}
	}

	/**
	 * Tells the user how the run ended, and closes the dialog after one that
	 * finished. A minimized run that did not finish comes back into view,
	 * because a notice alone would leave it unexplained behind a status bar
	 * the user has stopped watching.
	 * @param outcome - How the run ended
	 */
	private showOutcome(outcome: TranscriptionRunOutcome): void {
		const notice = runOutcomeNotice(outcome);
		if (notice !== null) {
			new Notice(notice);
		}
		if (outcome.status === 'done') {
			this.setRunning(false);
			this.clearBackgroundProgress();
			if (this.minimized) {
				this.minimized = false;
				this.contentEl.empty();
				this.rendered = false;
			} else {
				this.close();
			}
			return;
		}
		this.statusEl?.setText(
			outcome.status === 'cancelled'
				? 'Cancelled.'
				: `Failed: ${outcome.message}`,
		);
		if (this.minimized) {
			this.restore();
		}
	}

	/**
	 * Cancels the in-flight run: flags the cooperative token and aborts the
	 * current HTTP request where the transport supports it.
	 */
	private cancelRun(): void {
		this.cancellation.cancel();
	}

	/**
	 * Toggles the running state: disables the config and run button while a
	 * job is in flight and switches the secondary button between cancel and
	 * close.
	 * @param running - Whether a transcription is in progress
	 */
	private setRunning(running: boolean): void {
		this.busy = running;
		if (running) {
			// A fresh source per run, so a cancel from a previous attempt
			// cannot leave this one starting out already cancelled.
			this.cancellation = new CancellationSource();
			this.startElapsedTimer();
		} else {
			this.stopElapsedTimer();
		}
		// Also stays disabled when the selected engine cannot run here, so
		// finishing a run does not re-enable a doomed one.
		this.runButton?.setDisabled(
			running || !this.isSelectedEngineAvailable(),
		);
		this.minimizeButton?.setDisabled(!running);
		this.secondaryButton?.setButtonText(running ? 'Cancel' : 'Close');
		this.configEl?.toggleClass('aar-transcribe-options-disabled', running);
	}

	/**
	 * Starts the live elapsed-time counter, ticking once a second. The same
	 * element is reused across minimize/restore, so the counter keeps running
	 * visually while the job continues.
	 */
	private startElapsedTimer(): void {
		this.runStartedAt = Date.now();
		this.renderElapsed();
		if (this.elapsedTimer !== null) {
			window.clearInterval(this.elapsedTimer);
		}
		this.elapsedTimer = window.setInterval(() => {
			this.renderElapsed();
		}, 1000);
	}

	/** Stops the elapsed-time counter, leaving the final value on screen. */
	private stopElapsedTimer(): void {
		if (this.elapsedTimer !== null) {
			window.clearInterval(this.elapsedTimer);
			this.elapsedTimer = null;
		}
	}

	/** Writes the elapsed time since the run started as mm:ss (or h:mm:ss). */
	private renderElapsed(): void {
		if (!this.elapsedEl) {
			return;
		}
		const seconds = Math.floor((Date.now() - this.runStartedAt) / 1000);
		this.elapsedEl.setText(`Elapsed ${formatTimecode(seconds)}`);
	}

	/**
	 * Updates the progress bar and status label.
	 */
	private updateProgress(fraction: number, label: string): void {
		this.statusEl?.setText(label);
		if (this.progressBar) {
			// Both bars that show it bring the number into 0..100 themselves
			const percent = fraction * 100;
			this.lastProgress = { percent, description: label };
			this.progressBar.setValue(percent);
			this.reportBackgroundProgress();
		}
	}

	/**
	 * Minimizes the modal while keeping the current transcription running.
	 */
	private minimize(): void {
		if (!this.busy || this.minimized) {
			return;
		}
		this.minimized = true;
		this.reportBackgroundProgress();
		this.close();
	}

	/**
	 * Restores a minimized modal.
	 */
	private restore(): void {
		if (!this.minimized) {
			return;
		}
		this.minimized = false;
		this.clearBackgroundProgress();
		this.open();
	}

	/**
	 * Publishes the latest progress to the status bar while minimized.
	 */
	private reportBackgroundProgress(): void {
		if (!this.minimized) {
			return;
		}
		this.options.backgroundProgress?.show(this.lastProgress, () => {
			this.restore();
		});
	}

	/**
	 * Clears this modal's background progress entry.
	 */
	private clearBackgroundProgress(): void {
		this.options.backgroundProgress?.clear();
	}

	override onClose(): void {
		if (this.minimized && this.busy) {
			return;
		}
		if (this.busy) {
			this.cancelRun();
		}
		this.stopElapsedTimer();
		this.clearBackgroundProgress();
		// Release any bytes cached for the estimate probe on close.
		this.probedBytes = null;
		super.onClose();
		this.rendered = false;
	}
}
