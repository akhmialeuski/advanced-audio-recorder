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
import {
	AUTO_LANGUAGE,
	effectiveDiarize,
	effectiveWordTimestamps,
	isProviderAvailableOnPlatform,
	languageNote,
	providerSupportsDictionary,
	type PricedRunView,
	type PricingLink,
	RecordingProbe,
	runCostView,
	RunDraft,
	sessionSpendingText,
	TranscriptionJob,
	type LlmTask,
	type RecordingTranscriber,
	endedByUnload,
	runOutcomeNotice,
	selectedEngineModel,
	type SessionCostTracker,
	TranscriptDestination,
	type TranscriptFileFormat,
	type TranscriptionRunOutcome,
	labelsSpeakers,
	optionHelp,
	optionUnsettable,
} from '../transcription/api';
import { selectedProfile, ProfileKindId } from '../settings/profiles';
import type { SaveProgress } from '../types';
import { transcriptionRetirementNotice } from '../transcription/retirementNotice';
import { type PresetRow, renderPresetRow } from './presetRow';
import { focusPlace, restoreFocus } from './focusAcrossRender';
import { createProgressBar, type ProgressBar } from './progressBar';
import {
	addProfilePicker,
	addTaskProfilePicker,
	type ProfilePicked,
} from './taskProfilePicker';
import {
	ENGINE_PARAM,
	LANGUAGE,
	optionLabel,
} from '../transcription/runOptionTables';

/** Why a run cannot start on a stored engine this platform does not run. */
const ENGINE_UNAVAILABLE =
	'The selected engine is not available on this device. Pick a cloud engine to transcribe here.';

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
 * Transcription dialog for a single audio file.
 */
export class TranscriptionModal extends PluginModal {
	/** The run in flight, which outlives the window while it is minimized. */
	private readonly job: TranscriptionJob;
	/** The run's options, edited by the rows below. */
	private readonly draft: RunDraft;
	/** Measures the recording, for the estimate and for the run. */
	private readonly probe: RecordingProbe;
	private statusEl: HTMLElement | null = null;
	private elapsedEl: HTMLElement | null = null;
	private progressBar: ProgressBar | null = null;
	private configEl: HTMLElement | null = null;
	/** Whether the More options block is expanded; kept across config re-renders. */
	private advancedOpen = false;
	/** Container for the pre-run estimate and the session total lines. */
	private costEstimateEl: HTMLElement | null = null;
	/** Live "cost so far" line while a multi-part run is in flight. */
	private runningCostEl: HTMLElement | null = null;
	private runButton: ButtonComponent | null = null;
	private minimizeButton: ButtonComponent | null = null;
	private secondaryButton: ButtonComponent | null = null;
	private rendered = false;
	private minimized = false;
	/** Per-run settings copy: edited here, never persisted to plugin data. */
	private readonly runSettings: AudioRecorderSettings;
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

	constructor(
		app: App,
		private readonly file: TFile,
		getSettings: () => AudioRecorderSettings,
		private readonly options: TranscriptionModalOptions,
	) {
		super(app);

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

		this.draft = new RunDraft(app, getSettings, () => this.notePath);
		this.runSettings = this.draft.settings;

		this.probe = new RecordingProbe(app.vault, file, () => {
			this.updateCostEstimate();
		});
		this.job = new TranscriptionJob(options.transcriber, {
			onRunningChange: (running) => {
				this.showRunning(running);
			},
			onProgress: ({ percent, description }) => {
				this.statusEl?.setText(description);
				this.progressBar?.setValue(percent);
				this.reportBackgroundProgress();
			},
			onElapsed: (seconds) => {
				this.elapsedEl?.setText(`Elapsed ${formatTimecode(seconds)}`);
			},
			onCostSoFar: (text) => {
				this.runningCostEl?.setText(text);
			},
		});
	}

	/**
	 * The note's path now, which a run may have renamed or moved; the path
	 * from when the dialog opened when it named no file.
	 */
	private get notePath(): string {
		return this.note?.path ?? this.openedNotePath;
	}

	/** Keeps the dialog's changes in the picked preset. */
	private async updatePreset(): Promise<void> {
		const edited = this.draft.editedPreset();
		if (!edited) {
			return;
		}
		await this.options.onPresetUpdated?.(edited.id, edited.body);
		this.draft.settleChanges();
		this.renderConfig();
	}

	/**
	 * Saves the options as they stand as a preset and shows it picked.
	 * @param name - The name the user gave it
	 */
	private async savePreset(name: string): Promise<void> {
		const body = this.draft.presetBody();
		const id = await this.options.onPresetSaved?.(name, body);
		if (id === undefined) {
			return;
		}
		this.draft.adoptSavedPreset(id, body);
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
					if (this.job.running) {
						this.job.cancel();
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
	 * What the row of the engine says under its name. It explains the blocked
	 * run when the stored engine cannot execute here (a local whisper.cpp
	 * selection synced to mobile), so the disabled Transcribe button is
	 * self-evident. An engine that can run says only when its model is being
	 * shut down.
	 */
	private engineNote(): string | undefined {
		return this.isSelectedEngineAvailable()
			? (transcriptionRetirementNotice(this.runSettings) ?? undefined)
			: ENGINE_UNAVAILABLE;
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

		// Whether speaker labels will actually be produced for this run; gates the
		// Include speakers toggle below the same way it gates the toggle itself.
		const diarizes = labelsSpeakers(s);

		// A profile picked here applies to this run and is remembered as the
		// next one's.
		const onPicked: ProfilePicked = (kind, id) => {
			void this.options.onProfileSelected?.(kind, id);
		};

		this.presetRow = renderPresetRow(container, {
			app: this.app,
			settings: s,
			problem: this.draft.problem,
			changed: () => this.draft.changes().map(([param]) => param),
			onUpdate: () => {
				void this.updatePreset();
			},
			onEdit: () => {
				this.options.onEditPresets?.();
			},
			onPick: (id) => {
				this.draft.pick(id);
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
			desc: languageNote(
				s.transcriptionProvider,
				selectedEngineModel(s, s.transcriptionProvider),
			),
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
			addProfilePicker(
				ctx,
				ProfileKindId.Participants,
				profileText.describe(
					'Names saved with this recording, so the Rename speakers dialog suggests them. Profiles are created there.',
					selectedProfile(s, ProfileKindId.Participants),
				),
				onPicked,
			);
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
			desc: this.engineNote(),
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
			desc: optionHelp('diarize', s),
			// Reflect the effective state: a stored "on" from a diarizing engine
			// must read as off here when the chosen engine cannot diarize.
			get: () =>
				effectiveDiarize(
					s.transcriptionProvider,
					s.transcriptionDiarize,
					s,
				),
			set: (v) => (s.transcriptionDiarize = v),
			disabled: optionUnsettable('diarize', s),
			// Re-render so the Include speakers toggle below tracks this one:
			// without diarization there are no speaker labels to include.
			rerender: true,
		});

		addToggle(advancedCtx, {
			name: optionLabel('words'),
			desc: optionHelp('words', s),
			// Reflect what this run will produce: a stored "off" reads as on
			// for an engine that returns the words anyway, and a stored "on"
			// as off for one that never does.
			get: () =>
				effectiveWordTimestamps(
					s.transcriptionProvider,
					s.transcriptionWordTimestamps,
				),
			set: (v) => (s.transcriptionWordTimestamps = v),
			disabled: optionUnsettable('words', s),
		});

		// Advanced settings: a per-run master switch mirroring the settings tab.
		// It reveals the dictionary term biasing and the two-pass mode; off keeps
		// a single plain pass with no biasing. Defaults from the saved setting
		// and, like every dialog control, never persists to plugin data.
		addToggle(advancedCtx, {
			name: optionLabel('advanced'),
			desc: optionHelp('advanced', s),
			get: () => s.transcriptionAdvancedSettingsEnabled,
			set: (v) => (s.transcriptionAdvancedSettingsEnabled = v),
			// Re-render so the dictionary and two-pass controls appear or hide.
			rerender: true,
		});
		if (s.transcriptionAdvancedSettingsEnabled) {
			addProfilePicker(
				advancedCtx,
				ProfileKindId.Dictionary,
				profileText.describe(
					providerSupportsDictionary(s.transcriptionProvider)
						? 'Bias recognition toward a named glossary, or None.'
						: 'The selected engine cannot bias recognition; the dictionary is ignored.',
					selectedProfile(s, ProfileKindId.Dictionary),
				),
				onPicked,
			);

			// Advanced two-pass mode: the sub-toggle under the advanced settings,
			// a per-run override of the saved setting so a pricier context-biased
			// run can be enabled (or skipped) for this file. It reuses the
			// Dictionary terms picked above; the length safeguard stays in the
			// settings tab, so only the on/off decision is per-run here.
			addToggle(advancedCtx, {
				name: optionLabel('twopass'),
				desc: optionHelp('twopass', s),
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
				// Bare while it can be set, so the section stays short: only
				// why it cannot is said.
				desc: diarizes ? undefined : optionHelp('speakers', s),
				get: () => s.transcriptIncludeSpeakers,
				set: (v) => (s.transcriptIncludeSpeakers = v),
				disabled: optionUnsettable('speakers', s),
			});
		}

		addToggle(advancedCtx, {
			name: optionLabel('postprocess'),
			desc: optionHelp('postprocess', s),
			get: () => s.llmPostProcessEnabled,
			set: (v) => {
				s.llmPostProcessEnabled = v;
				this.draft.routeOnTemplateTask();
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
					this.draft.routeOnTemplateTask();
				},
				// Drawn again so the profile row below offers the new task's.
				rerender: true,
			});
			addTaskProfilePicker(
				advancedCtx,
				profileText,
				onPicked,
				this.draft.route,
			);
		}

		if (s.transcriptionAutoChaptersEnabled) {
			addToggle(advancedCtx, {
				name: optionLabel('chapters'),
				desc: optionHelp('chapters', s),
				get: () => s.transcriptionAutoChaptersOnTranscribe,
				set: (v) => (s.transcriptionAutoChaptersOnTranscribe = v),
				// Re-render so the chapter-profile picker below appears or
				// hides in step with the toggle.
				rerender: true,
			});
			if (s.transcriptionAutoChaptersOnTranscribe) {
				// Compact picker whose only description is the line naming the
				// picked guidance's text, so the section does not grow tall.
				addProfilePicker(
					advancedCtx,
					ProfileKindId.ChapterPrompt,
					profileText.status(
						selectedProfile(s, ProfileKindId.ChapterPrompt),
					),
					onPicked,
				);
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
	 * Draws the pre-run estimate and the session total. Reached by every
	 * control that changes a value, and again once the recording is measured.
	 */
	private updateCostEstimate(): void {
		const el = this.costEstimateEl;
		if (!el) {
			return;
		}

		el.empty();
		const view = runCostView(
			this.runSettings,
			this.probe,
			this.options.autoStart === true,
		);
		if (view.status === 'off') {
			return;
		}

		if (view.status === 'measuring') {
			this.probe.start();
			el.createDiv({
				cls: 'aar-transcribe-cost-title',
				text: 'Estimating cost...',
			});
		} else if (view.status === 'priced') {
			this.renderCostEstimate(el, view);
		}

		this.renderSessionTotal(el);
	}

	/** Renders the estimate: a line per part, the total, and pricing links. */
	private renderCostEstimate(el: HTMLElement, view: PricedRunView): void {
		el.createDiv({
			cls: 'aar-transcribe-cost-title',
			text: 'Estimated cost',
		});
		const list = el.createEl('ul', { cls: 'aar-transcribe-cost-list' });
		for (const text of view.lines) {
			list.createEl('li', { text });
		}

		if (view.total !== null) {
			el.createDiv({
				cls: 'aar-transcribe-cost-total',
				text: view.total,
			});
		}
		if (view.hasLlmSteps) {
			el.createDiv({
				cls: 'aar-transcribe-cost-note',
				text: 'The LLM steps above are billed by their own provider, which reports no usage, so their share of the session total is estimated.',
			});
		}

		this.renderPricingLinks(el, view.pricing);
	}

	/**
	 * Renders one "check current pricing" link per provider of the estimate,
	 * replacing a static "verify against your provider" caveat so the link
	 * points at whichever providers this run uses.
	 */
	private renderPricingLinks(
		el: HTMLElement,
		links: readonly PricingLink[],
	): void {
		if (links.length === 0) {
			return;
		}

		const note = el.createDiv({ cls: 'aar-transcribe-cost-note' });
		note.createSpan({
			text: 'Built-in approximate rates. Check current pricing: ',
		});

		links.forEach((link, index) => {
			if (index > 0) {
				note.createSpan({ text: ', ' });
			}
			// Open the pricing page in the browser rather than navigating the
			// Obsidian window, matching the convention used for every other
			// external anchor in the plugin.
			note.createEl('a', {
				text: link.providerName,
				attr: {
					href: link.pricingUrl,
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
		const text = sessionSpendingText(this.options.costTracker);
		if (text === null) {
			return;
		}

		el.createDiv({
			cls: 'aar-transcribe-cost-session-title',
			text: 'Session spending',
		});
		el.createDiv({ cls: 'aar-transcribe-cost-session', text });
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
			this.job.running || !this.isSelectedEngineAvailable(),
		);
	}

	/**
	 * Runs the transcription, updating progress and handling errors.
	 * @param picked - Whether the user started it from the dialog, which
	 *   showed the template and let it be changed; an automatic run is not
	 */
	private async startRun(picked: boolean): Promise<void> {
		if (this.job.running) {
			return;
		}

		// Guard the run itself, not just the option's disabled state: a
		// stored engine that cannot execute here (local whisper.cpp on
		// mobile) stays the selected value, so without this a click would
		// launch a doomed run that only fails with a generic error.
		if (!this.isSelectedEngineAvailable()) {
			new Notice(ENGINE_UNAVAILABLE);
			this.options.onRunSettled?.({
				status: 'failed',
				message: ENGINE_UNAVAILABLE,
			});
			return;
		}

		try {
			const outcome = await this.job.run({
				file: this.file,
				settings: this.runSettings,
				notePath: this.notePath,
				templatePicked: picked,
				durationSeconds: () => this.probe.durationSeconds,
				// Reuse the bytes read for the estimate so a manual run does
				// not read the whole file twice (undefined on an auto-run,
				// which never measures).
				audioBytes: this.probe.bytes ?? undefined,
			});

			// Whatever the run recorded, a failed one included, is in the
			// session line before a follow-up run is priced.
			this.updateCostEstimate();
			this.options.onRunSettled?.(outcome);
			this.showOutcome(outcome);
		} finally {
			this.clearBackgroundProgress();
			// A retry reads the file again.
			this.probe.releaseBytes();
		}
	}

	/**
	 * Tells the user how the run ended, and closes the dialog after one that
	 * finished. A minimized run that did not finish comes back into view,
	 * because a notice alone would leave it unexplained behind a status bar
	 * the user has stopped watching. One the plugin's unload ended does not:
	 * the dialog belongs to a plugin that is gone.
	 * @param outcome - How the run ended
	 */
	private showOutcome(outcome: TranscriptionRunOutcome): void {
		const notice = runOutcomeNotice(outcome);
		if (notice !== null) {
			new Notice(notice);
		}

		if (outcome.status === 'done') {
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

		if (this.minimized && !endedByUnload(outcome)) {
			this.restore();
		}
	}

	/**
	 * Draws the running state: blocks the options and the run button while a
	 * job is in flight and switches the last button between cancel and close.
	 * @param running - Whether a transcription is in progress
	 */
	private showRunning(running: boolean): void {
		// Stays disabled when the selected engine cannot run here, so
		// finishing a run does not re-enable a doomed one.
		this.refreshRunButtonState();
		this.minimizeButton?.setDisabled(!running);
		this.secondaryButton?.setButtonText(running ? 'Cancel' : 'Close');
		this.configEl?.toggleClass('aar-transcribe-options-disabled', running);
	}

	/**
	 * Minimizes the modal while keeping the current transcription running.
	 */
	private minimize(): void {
		if (!this.job.running || this.minimized) {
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
		this.options.backgroundProgress?.show(this.job.progress, () => {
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
		if (this.minimized && this.job.running) {
			return;
		}
		this.job.abandon();
		this.clearBackgroundProgress();
		this.probe.releaseBytes();
		super.onClose();
		this.rendered = false;
	}
}
