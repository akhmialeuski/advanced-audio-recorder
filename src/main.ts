/**
 * Advanced Audio Recorder plugin for Obsidian.
 * @module main
 */

import { Notice, Plugin, normalizePath } from 'obsidian';
import type { TFile } from 'obsidian';
import { RecordingStatus } from './types';
import type { RecordingSaveResult } from './types';
import {
	PLUGIN_LOG_PREFIX,
	RECORDING_PANEL_PLACED_KEY,
	RECORDING_PANEL_VIEW_TYPE,
} from './constants';
import type { AudioRecorderSettings } from './settings/settingsSchema';
import {
	addProfile,
	createProfile,
	findProfile,
	ProfileKindId,
	setSelectedProfileId,
} from './settings/profiles';
import {
	BackgroundSave,
	SAVING_BLOCKED_NOTICE,
} from './settings/BackgroundSave';
import { SettingsFile } from './settings/SettingsFile';
import { setAsideSettingsMessage } from './settings/setAsideSettings';
import { confirmAction } from './ui/ConfirmModal';
import { AudioRecorderSettingTab } from './settings/SettingsTab';
import { isPresetTemplateId } from './settings/presetFile';
import { keychainDeviceId, resolveApiKeys } from './settings/apiKeySecrets';
import { RecordingManager } from './recording/RecordingManager';
import {
	savesInProgress,
	type RecordingSaveState,
} from './recording/RecordingSaveQueue';
import { detectSilentChannel } from './recording/silentChannelDetector';
import type { ChannelMode } from './audio/downmix';
import { ConversionModal } from './ui/ConversionModal';
import { SessionJournal, JOURNAL_FILE_NAME } from './recording/SessionJournal';
import type { JournalSession } from './recording/SessionJournal';
import {
	collectRecoverableSessions,
	recoverSession,
	discardSession,
	type DiscardResult,
	type RecoveryResult,
} from './recording/RecoveryService';
import { RecoveryModal } from './ui/RecoveryModal';
import { EncodingWorkerClient } from './audio/EncodingWorkerClient';
import { encodingWorkerScript } from './audio/audioEngine';
import { VoiceMemory } from './voices/VoiceMemory';
import { dictionaryTermsAction } from './ui/DictionaryTermsModal';
import { ContextMenu, type MenuFamilies } from './actions/ContextMenu';
import type { ActionServices } from './actions/core/actionServices';
import type { SessionServices } from './actions/session/sessionActions';
import {
	ActionRegistry,
	type RegisteredFamily,
} from './actions/core/ActionRegistry';
import { fileActionFamily } from './actions/file/fileActions';
import type { FileContext } from './actions/file/FileContext';
import { sessionActionFamily } from './actions/session/sessionActions';
import { transcriptActionFamily } from './actions/transcript/transcriptActions';
import { playbackActionFamily } from './actions/playback/playbackActions';
import { positionActionFamily } from './actions/position/positionActions';
import { folderActionFamily } from './actions/folder/folderActions';
import { searchActionFamily } from './actions/search/searchActions';
import { helpActionFamily } from './actions/help/helpActions';
import { ActionTargetModal } from './ui/ActionTargetModal';
import { EnhancedPlayerRegistrar } from './player/EnhancedPlayerRegistrar';
import { MediaKindStore, MEDIA_KIND_STORE_FILE } from './player/MediaKindStore';
import { RecordingSidecarStore } from './sidecar/RecordingSidecarStore';
import { AutoChapterService } from './chapters/AutoChapterService';
import { RecordingMarkerModal } from './ui/MarkerModal';
import { showActionNotice, type ActionNotice } from './obsidian/actionNotice';
import { onLayoutReadyWhileLoaded } from './obsidian/layoutReady';
import { watchAppBackground } from './obsidian/appBackground';
import { finishBeforeQuit, RunningWork } from './obsidian/quitTasks';
import { openPluginSettings } from './obsidian/settingsNavigation';
import { quickNotesAvailable } from './settings/settingsSchema';
import { QuickNoteController } from './quicknotes/QuickNoteController';
import { dictationAnchorField } from './quicknotes/dictationAnchor';
import { MemoryRecorder } from './recording/MemoryRecorder';
import { TranscriptionService } from './transcription/TranscriptionService';
import { ProfileNoteStore } from './settings/ProfileNoteStore';
import {
	cliCommands,
	registerCliCommands,
	type CliHost,
} from './obsidian/cliCommands';
import { TranscriptionModal } from './ui/TranscriptionModal';
import type { TranscriptionModalOptions } from './ui/TranscriptionModal';
import {
	isProviderAvailableOnPlatform,
	RecordingTranscriber,
	SessionCostTracker,
} from './transcription/api';
import type { MarkerKind } from './markers/markerModel';
import type { PlaybackControlsState } from './player/playbackControls';
import { CancellationSource } from './utils/cancellation';
import { QueueCoordinator } from './transcription/QueueCoordinator';
import { QueueRunner } from './transcription/QueueRunner';
import {
	TranscriptionQueue,
	TRANSCRIPTION_QUEUE_FILE,
} from './transcription/TranscriptionQueue';
import { QUEUE_ASSUMED_RECORDING_SECONDS } from './constants';
import { releaseNotesSince } from './release/releaseNotes';
import { RecordingSurfaces } from './ui/RecordingSurfaces';
import { ReleaseNotesModal } from './ui/ReleaseNotesModal';
import {
	RecordingPanelView,
	type RecordingPanelHost,
} from './panel/RecordingPanelView';
import { probeDurationSeconds } from './utils/AudioFileAnalyzer';
import { DurationCache } from './utils/durationCache';
import { RecordingsBase } from './bases/RecordingsBase';

/** How many recordings the recordings list keeps the length of. */
const RECORDING_LENGTHS_KEPT = 5000;

interface SilentChannelSuggestion {
	file: TFile;
	keepMode: ChannelMode;
	silentSide: 'left' | 'right';
}

/**
 * Advanced Audio Recorder plugin for Obsidian.
 */
export default class AudioRecorderPlugin extends Plugin {
	// Obsidian 1.13 declares `settings?: unknown` on the base Plugin; narrow it
	// to the plugin's own type. Assigned in onload via loadSettings().
	declare settings: AudioRecorderSettings;
	private recordingManager!: RecordingManager;
	/** Shows the recorder's state in the status bar, ribbon and banner. */
	private surfaces!: RecordingSurfaces;
	private quickNotes!: QuickNoteController;
	private contextMenu!: ContextMenu;
	private playerRegistrar!: EnhancedPlayerRegistrar;
	private autoChapterService!: AutoChapterService;
	/** Shared per-recording sidecar store (markers + transcript data). */
	private sidecarStore!: RecordingSidecarStore;
	/** Runs a recording's transcription for the dialog and the queue alike. */
	private recordingTranscriber!: RecordingTranscriber;
	/** The list of all recordings in Obsidian Bases. */
	private recordingsBase!: RecordingsBase;
	private journal!: SessionJournal;
	private encodingWorker: EncodingWorkerClient | null = null;
	/** Recognizes speakers named before by their voices. */
	voiceMemory!: VoiceMemory;
	/**
	 * Session-wide per-engine transcription spending. Lives on the plugin
	 * (transcription services are per-run) so the running totals survive
	 * across dialogs until Obsidian restarts.
	 */
	private readonly transcriptionCostTracker = new SessionCostTracker();

	/**
	 * Keeps the bodies of note-backed profiles in step with their notes. Built
	 * with the plugin, so every path into a save finds it there.
	 */
	private readonly profileNotes = new ProfileNoteStore(
		this.app,
		() => this.settings,
		() => this.saveSettingsInBackground(),
	);

	/** Settings saves in progress, which the app waits for when it closes. */
	private readonly settingsSaves = new RunningWork();

	/** Saves the settings where nobody waits to hear that it failed. */
	private readonly backgroundSave = new BackgroundSave(() =>
		this.persistSettings(),
	);

	/**
	 * The queue of recordings to transcribe. Built on load so a queue a
	 * previous session left can be offered back, and so the folder menu has
	 * something to queue into.
	 *
	 * Nullable rather than asserted, because it is built well into onload and
	 * the actions that read it are registered before it.
	 */
	private transcriptionQueue: QueueCoordinator | null = null;

	/** Current actionable silent-channel notice, replaced per save. */
	private silentChannelNotice: ActionNotice | null = null;
	/** Invalidates an older asynchronous analysis when a newer save starts. */
	private silentChannelSuggestionGeneration = 0;
	/**
	 * Whether Obsidian has unloaded this plugin, or is unloading it. Work
	 * already in flight when that happens must not reach back into the UI it
	 * tore down.
	 */
	private unloaded = false;
	/**
	 * The settings tab, kept so a change made in Obsidian's keychain page can
	 * refresh what the tab reports about each engine's key.
	 */
	private settingTab: AudioRecorderSettingTab | null = null;
	/**
	 * data.json and its backup: what may be read from them, and when they may
	 * be written. Kept for the life of the plugin, because it remembers a
	 * failed read and which keychain secrets this instance wrote.
	 */
	private readonly settingsFile = new SettingsFile({
		app: this.app,
		resolvePath: (fileName) => this.getPluginFilePath(fileName),
		loadData: () => this.loadData(),
		saveData: (data) => this.saveData(data),
		getSettings: () => this.settings,
		setSettings: (settings) => {
			this.settings = settings;
			// Text typed and not on disk yet went into the settings replaced
			// here. Put back at once, it is in whatever is written next.
			this.settingTab?.restoreTextEdits();
			this.settingTab?.redrawFieldOnceLeft();
		},
		isUnloaded: () => this.unloaded,
	});

	/** Settles once the user answered about found settings, if asked. */
	private setAsideAnswered: Promise<void> = Promise.resolve();

	/** Cancelled when the plugin unloads, to end the runs that outlive it. */
	private readonly unloading = new CancellationSource();

	/**
	 * Called when the plugin is loaded.
	 */
	override async onload(): Promise<void> {
		await this.loadSettings();

		// Obsidian can unload a plugin whose load is still waiting for the disk.
		// Its cleanups have run by then, so anything built or registered from
		// here on would never be released. This is the only await of the load.
		if (this.unloaded) {
			return;
		}

		// Each object below hands its release to releaseOnUnload where it is
		// built, so a load that fails partway releases what it got to and
		// nothing else. Obsidian runs the releases last registered first.
		this.profileNotes.register(this);

		// A key edited, linked, or deleted in Obsidian's keychain page changes
		// what a run is sent with, without anything of this plugin being
		// saved. The keys are resolved again, in place, so every reader of the
		// live settings sees the change at once. 'changed' is fired by
		// SecretStorage.setSecret and by the Keychain page in Obsidian 1.14.4
		// but is not part of the public typings. If it stops firing, keys are
		// still resolved on every load and every save, only not live.
		this.registerEvent(
			this.app.secretStorage.on('changed', () => {
				this.onKeychainChanged();
			}),
		);

		// Offload streaming conversions to a Web Worker when the build
		// injected its source; everything falls back to the main thread.
		// The worker runs the one engine script ahead of its own code.
		this.encodingWorker = new EncodingWorkerClient(
			encodingWorkerScript(
				typeof __ENCODING_WORKER_SOURCE__ === 'string'
					? __ENCODING_WORKER_SOURCE__
					: null,
			),
		);
		// Built first and so released last. A save still converting then falls
		// back to the main thread.
		this.releaseOnUnload(() => {
			this.encodingWorker?.terminate();
			this.encodingWorker = null;
		});

		// Every run that calls a paid engine or an LLM carries this token, a
		// minimized one and one started from a dialog left open included.
		this.releaseOnUnload(() => {
			this.unloading.cancel();
		});

		// Built from file paths alone: nothing is read until a dialog asks.
		this.voiceMemory = new VoiceMemory(
			this.app,
			() => this.settings,
			typeof __VOICE_WORKER_SOURCE__ === 'string'
				? __VOICE_WORKER_SOURCE__
				: null,
			(fileName) => this.getPluginFilePath(fileName),
			this.unloading.token,
		);

		this.journal = new SessionJournal(
			this.getPluginFilePath(JOURNAL_FILE_NAME),
			this.app,
			keychainDeviceId(this.app),
		);

		// One sidecar store owns every `<recording>.markers.json`: markers and
		// transcript data live in the same document, so a single cache and
		// serialized write chain keep the two sections from clobbering each
		// other. It is shared by recording (which writes live markers at
		// stop), the player registrar (which reads/edits them), auto
		// chapters, transcription, and the rename dialog.
		this.sidecarStore = new RecordingSidecarStore(this.app);

		// Auto chapters write into the same store; the player registrar is
		// created later, so the refresh closure resolves it lazily.
		this.autoChapterService = new AutoChapterService(
			this.app,
			this.sidecarStore,
			(path) => {
				this.playerRegistrar.reloadMarkersFor(path);
			},
			// Chapter generation bills the LLM provider, so its estimated cost
			// joins the same session counter the transcription runs report to.
			{
				costSink: this.transcriptionCostTracker,
				unloadToken: this.unloading.token,
			},
		);

		this.recordingTranscriber = new RecordingTranscriber({
			app: this.app,
			termsAction: dictionaryTermsAction(this),
			sidecar: this.sidecarStore,
			recognizeSpeakers: (...asked) =>
				this.voiceMemory.recognizeSpeakers(...asked),
			costs: this.transcriptionCostTracker,
			unloadToken: this.unloading.token,
			generateChapters: async (
				file,
				transcript,
				settings,
				notePath,
				signal,
			) => {
				await this.autoChapterService.generate(file, transcript, {
					signal,
					runSettings: settings,
					...(notePath === '' ? {} : { notePath }),
				});
			},
		});
		this.surfaces = new RecordingSurfaces({
			plugin: this,
			pluginName: this.manifest.name,
			isUnloaded: () => this.unloaded,
			releaseOnUnload: (release) => {
				this.releaseOnUnload(release);
			},
			getSettings: () => this.settings,
			recorder: () => this.recordingManager,
			quickNote: () => this.quickNotes,
			openMarkerModal: () => {
				this.openMarkerModal();
			},
			onBannerAnchorChange: (anchor) => {
				this.settings.mobileRecordingBannerPosition = anchor;
				void this.saveSettingsInBackground();
			},
			onRecordingStateChange: () => {
				this.forEachRecordingPanel((panel) => {
					panel.refreshRecordingState();
				});
			},
		});

		this.recordingManager = new RecordingManager(
			this.app,
			this.settings,
			(status: RecordingStatus) => {
				this.surfaces.showRecording(status);
			},
			this.sidecarStore,
			this.journal,
			(result: RecordingSaveResult) => {
				this.handleRecordingSaved(result);
			},
			() => this.encodingWorker,
			// The mirror of the quick note's own refusal: two captures of one
			// microphone would record the same speech twice.
			() =>
				this.quickNotes.getStatus() === RecordingStatus.Recording
					? 'Stop the quick note before starting a recording.'
					: null,
			(saves: RecordingSaveState) => {
				this.surfaces.showSaves(saves);
			},
		);

		this.releaseOnUnload(() => {
			this.recordingManager.cleanup();
		});

		this.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				this.recordingManager.followRename(oldPath, file.path);
				this.voiceMemory.followRename(file, oldPath);
			}),
		);

		this.releaseOnUnload(() => {
			this.withdrawSilentChannelNotice();
		});

		// Every Markdown editor carries the field a dictation anchors its text
		// in, so the anchor follows the edits made while it is transcribed.
		this.registerEditorExtension(dictationAnchorField);

		this.quickNotes = new QuickNoteController({
			app: this.app,
			getSettings: () => this.settings,
			recorder: new MemoryRecorder(),
			// Its own service rather than the dialog's: a dictation reports
			// to the same session total, and nothing else about it is shared.
			dictate: (audio, options) =>
				new TranscriptionService(this.app, () => this.settings, {
					costSink: this.transcriptionCostTracker,
				}).dictate(audio, options),
			costs: this.transcriptionCostTracker,
			recordingActive: () => this.recordingManager.isSessionActive(),
			onStatusChange: (status, progress) => {
				this.surfaces.showQuickNote(status, progress);
			},
		});
		// A dictation has nowhere to go once the plugin is gone, so its
		// microphone is closed and its run cancelled rather than finished.
		this.releaseOnUnload(() => {
			this.quickNotes.cancel();
		});

		this.settingTab = new AudioRecorderSettingTab(this.app, this);
		this.addSettingTab(this.settingTab);

		const registry = new ActionRegistry(this, (targets, describe, run) => {
			new ActionTargetModal(this.app, targets, describe, run).open();
		});
		// The recorder's own command-line commands first, then one per action,
		// all under the registry's one check that no two share an id.
		registry.addCliCommands(
			cliCommands(this.createCliHost(), this.manifest.id),
		);
		const menuFamilies = this.registerCommands(registry);
		// The desktop command line, where the app has one. Reports whether it
		// registered, which is what the CLI-less platforms answer.
		registerCliCommands(this, registry.cliCommands());

		this.surfaces.addRecorderButton();
		// After the recorder's own button, so the two sit side by side with
		// the recorder first whenever quick notes are on.
		this.applyQuickNoteSettings();
		this.surfaces.addStatusBar();

		this.contextMenu = new ContextMenu(
			this,
			this.createActionServices(),
			registry,
			menuFamilies,
		);
		this.contextMenu.register();

		// The panel is built by Obsidian whenever it opens one, including on
		// startup for a panel the saved layout restores, so the factory is
		// registered before the layout is.
		this.registerView(
			RECORDING_PANEL_VIEW_TYPE,
			(leaf) =>
				new RecordingPanelView(
					leaf,
					this.createRecordingPanelHost(registry, menuFamilies.file),
				),
		);

		this.recordingsBase = this.createRecordingsBase();
		this.recordingsBase.register();
		this.releaseOnUnload(() => {
			this.recordingsBase.release();
		});

		// The queue outlives a session, so it is built before anything can
		// queue into it and offered back once the workspace is up.
		const queue = new TranscriptionQueue(
			this.getPluginFilePath(TRANSCRIPTION_QUEUE_FILE),
			this.app,
		);
		// The queue is losable but not worth losing a change to: whatever the
		// last state change was, it goes to disk before the plugin does.
		this.releaseOnUnload(() => {
			void queue.close();
		});

		this.transcriptionQueue = new QueueCoordinator({
			app: this.app,
			queue,
			runner: new QueueRunner({
				app: this.app,
				queue,
				getSettings: () => this.settings,
				transcriber: this.recordingTranscriber,
				// The same assumed length the dialog prices the queue with, so
				// what a finished run is recorded at cannot contradict what
				// the user was quoted for it.
				assumedSecondsPerRecording: QUEUE_ASSUMED_RECORDING_SECONDS,
			}),
			getSettings: () => this.settings,
			assumedSecondsPerRecording: QUEUE_ASSUMED_RECORDING_SECONDS,
		});

		// Held as a local, since the coordinator these closures stop and resume
		// is the one built right here.
		const coordinator = this.transcriptionQueue;
		// Registered after the flush and so run before it: what goes to disk is
		// the queue as the stop left it. A drain holds the app and the settings
		// reader, so without this it went on calling a paid engine and writing
		// transcripts into a vault the plugin had already been removed from.
		this.releaseOnUnload(() => {
			coordinator.stop();
		});

		// Offered once the workspace is up, so the prompt lands on a window
		// the user can see rather than during load.
		onLayoutReadyWhileLoaded(this, this.app, () => {
			void coordinator.resumeIfPending();
		});

		watchAppBackground(this, {
			onLeave: () => {
				this.recordingManager.secureForBackground();
			},
			onReturn: () => {
				this.recordingManager.checkAfterBackground();
			},
		});

		finishBeforeQuit(this, this.app, [
			{
				name: 'recording',
				finish: () => this.recordingManager.secureForQuit(),
			},
			{
				name: 'settings',
				// Text first: its save is one of those waited for
				finish: () => {
					void this.settingTab?.saveTextNow();
					return this.settingsSaves.settled();
				},
			},
			{
				name: 'transcription queue',
				finish: () => queue.pendingFlush(),
			},
		]);

		// Media kinds persist across sessions so the first open of a note
		// never repeats a file's probe (and the embed upgrade behind it)
		const mediaKindStore = new MediaKindStore(
			this.app,
			this.getPluginFilePath(MEDIA_KIND_STORE_FILE),
		);

		this.playerRegistrar = new EnhancedPlayerRegistrar(
			this,
			this.app,
			() => this.settings,
			this.sidecarStore,
			mediaKindStore,
		);
		// Before register() below, which can fail with Obsidian's own embeds
		// already overridden.
		this.releaseOnUnload(() => {
			this.playerRegistrar.dispose();
		});

		this.playerRegistrar.subscribePlayback((state) => {
			this.surfaces.showPlayback(state);
		});

		this.playerRegistrar.register();

		// Recovery runs after the workspace is ready so plugin load is
		// never delayed; a failure here must not break the plugin
		onLayoutReadyWhileLoaded(this, this.app, () => {
			void this.greetUser();
		});
	}

	/**
	 * Says everything the plugin has to say on a start, once the workspace is
	 * up.
	 */
	private async greetUser(): Promise<void> {
		if (this.settingsFile.setAsideSettings) {
			// Before anything else: what follows opens dialogs of its own, and
			// saves, which wait for the answer.
			this.setAsideAnswered = this.askAboutSetAsideSettings(
				this.settingsFile.setAsideSettings,
			);
			await this.setAsideAnswered;
			if (this.unloaded) {
				return;
			}
		}

		// Announced before the recovery check rather than after it: both
		// can open a dialog, and a recording the app lost is the one the
		// user has to answer first, so it belongs on top of the stack.
		this.announceReleaseNotes();
		void this.checkForInterruptedSessions();
		void this.placeRecordingPanel();
	}

	/**
	 * Asks whether settings found in the folder the plugin was installed into
	 * are to be used, and acts on the answer. Closing the dialog is a no.
	 * @param found - The settings found
	 */
	private async askAboutSetAsideSettings(
		found: Partial<AudioRecorderSettings>,
	): Promise<void> {
		let message: DocumentFragment;
		try {
			message = setAsideSettingsMessage(found);
		} catch (error) {
			// They cannot be completed, so they cannot be imported either
			console.error(
				`${PLUGIN_LOG_PREFIX} The found settings cannot be read:`,
				error,
			);
			new Notice(
				'The settings found in the plugin folder are damaged and are not used.',
			);
			await this.declineSetAsideSettings();
			return;
		}

		const wanted = await confirmAction(this.app, {
			title: 'Import the settings found in this vault?',
			message,
			confirmText: 'Import settings',
		});
		if (this.unloaded) {
			return;
		}

		await (wanted
			? this.importSetAsideSettings()
			: this.declineSetAsideSettings());
	}

	/** Runs the session on the defaults and keeps the found settings aside. */
	private async declineSetAsideSettings(): Promise<void> {
		if (await this.settingsFile.declineSetAside()) {
			await this.saveSettingsInBackground();
			return;
		}

		new Notice(
			'The found settings could not be copied to data.json.bak. To keep them, nothing is saved until Obsidian is restarted, and the question is asked again then.',
			0,
		);
	}

	/** Runs the session on the found settings, or says why it does not. */
	private async importSetAsideSettings(): Promise<void> {
		let imported: boolean;
		try {
			imported = await this.settingsFile.importSetAside();
		} catch (error) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Importing the found settings failed:`,
				error,
			);
			new Notice('The found settings could not be imported.');
			return;
		}

		if (!imported) {
			new Notice(
				'The settings on disk changed meanwhile. The found ones were not imported.',
			);
			return;
		}

		// The session runs on the found settings from here on, so a failure
		// below must not read as if they had been turned down.
		try {
			await this.profileNotes.reconcile();
			this.applySettings();
			this.redrawSettings();
		} catch (error) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Applying the imported settings failed:`,
				error,
			);
			new Notice(
				'The found settings are imported, but not all of them could be applied. Restart Obsidian.',
			);
		}
	}

	/**
	 * Runs once, when the user enables the plugin deliberately - an install, or
	 * a re-enable - rather than on every start.
	 *
	 * It is the one moment Obsidian says a plugin may engage with the user, and
	 * the Settings dialog is already open on Community plugins when it comes.
	 * Switching it to this plugin's own tab puts the documentation callout and
	 * the three rows a first recording needs (input, format, save folder) in
	 * front of them, instead of leaving a freshly enabled recorder to be found.
	 */
	override onUserEnable(): void {
		// The settings would come up in front of a question about found ones,
		// and show the defaults it may be about to replace.
		void this.setAsideAnswered.then(() => {
			if (!this.unloaded) {
				openPluginSettings(this.app, this.manifest.id);
			}
		});
	}

	/**
	 * What the CLI's own commands are allowed to ask of the plugin.
	 *
	 * A port rather than the plugin itself: a command line reaches a running
	 * app from outside it, and what it may do here is these few things. Every
	 * other command is an action, and reaches the plugin through the services
	 * every action is given.
	 * @returns The host the CLI commands are built over
	 */
	private createCliHost(): CliHost {
		return {
			recordingStatus: (): RecordingStatus =>
				this.recordingManager.getStatus(),
			startRecording: (): Promise<string | null> =>
				this.recordingManager.startRecording(),
			stopRecording: (untilSaved: boolean): Promise<string | null> =>
				this.recordingManager.stopRecording({ untilSaved }),
			recordingSaves: (): number =>
				savesInProgress(this.recordingManager.getSaveState()),
			recordingFormat: (): string => this.settings.recordingFormat,
			playback: () => this.playerRegistrar.currentPlaybackState(),
		};
	}

	/**
	 * Says that a recovery is mixing tracks, for as long as it runs. The mix
	 * decodes and encodes the whole session while the recovery dialog shows
	 * nothing, and before it existed a recovery only moved files. A session
	 * that merges nothing is recovered without a word, as before.
	 * @param session - The session about to be recovered
	 * @returns The notice to hide once the recovery ends, or null
	 */
	private announceRecoveryMix(session: JournalSession): Notice | null {
		return session.mergedFileBaseName === undefined
			? null
			: new Notice(
					'Recovering audio and mixing the tracks into one file. A long recording can take a few minutes.',
					0,
				);
	}

	/**
	 * Recovers one interrupted session and says what came of it.
	 *
	 * recoverSession writes the journal back when it is done, and that write
	 * can fail on a read-only or full vault: the tracks are then reported as
	 * not recovered, which is what the next launch finds.
	 * @param session - The session the user chose to recover
	 * @returns What is left of it to answer again, or null
	 */
	private async recoverInterrupted(
		session: JournalSession,
	): Promise<JournalSession | null> {
		const mixing = this.announceRecoveryMix(session);

		const { recoveredPaths, failedTracks, mergeFailed, remaining } =
			await recoverSession(session, this.journal, this.app).catch(
				(error: unknown): RecoveryResult => {
					console.error(
						`${PLUGIN_LOG_PREFIX} Failed to recover session:`,
						session.sessionId,
						error,
					);
					return {
						recoveredPaths: [],
						failedTracks: session.tracks.map(
							(track) => track.fileBaseName,
						),
						mergeFailed: false,
						remaining: session,
					};
				},
			);

		mixing?.hide();

		if (recoveredPaths.length > 0) {
			new Notice(
				`Recovered ${String(recoveredPaths.length)} audio file(s): ${recoveredPaths.join(', ')}`,
			);
		}

		if (failedTracks.length > 0) {
			new Notice(
				`Could not recover ${String(failedTracks.length)} track(s); their temporary files were kept for the next attempt.`,
			);
		}

		if (mergeFailed) {
			new Notice(
				'Could not mix the recovered tracks into one file. Each track was saved as its own file.',
			);
		}

		return remaining;
	}

	/**
	 * Discards one interrupted session and says whether its files are gone. A
	 * session that could not be discarded names every file it still has.
	 * @param session - The session the user chose to discard
	 * @returns What is left of it to answer again, or null
	 */
	private async discardInterrupted(
		session: JournalSession,
	): Promise<JournalSession | null> {
		const { failedPaths, remaining } = await discardSession(
			session,
			this.journal,
			this.app,
		).catch((error: unknown): DiscardResult => {
			console.error(
				`${PLUGIN_LOG_PREFIX} Failed to discard session:`,
				session.sessionId,
				error,
			);
			return {
				failedPaths: session.tracks.flatMap(
					(track) => track.segmentPaths,
				),
				remaining: session,
			};
		});

		new Notice(
			failedPaths.length > 0
				? `Some temporary recording files could not be removed: ${failedPaths.join(', ')}`
				: 'Temporary recording files were discarded.',
		);
		return remaining;
	}

	/**
	 * Offers recovery for recording sessions that died mid-recording
	 * (crash, power loss, plugin unload). Sessions whose temporary
	 * files vanished self-clear silently; everything else opens the
	 * recovery modal.
	 */
	private async checkForInterruptedSessions(): Promise<void> {
		try {
			const sessions = await collectRecoverableSessions(
				this.journal,
				this.app,
			);

			// The journal keeps the sessions for the next launch, so a check that
			// ends after the plugin is gone has nothing to offer.
			if (this.unloaded || sessions.length === 0) {
				return;
			}

			new RecoveryModal(this.app, sessions, {
				onRecover: (session) => this.recoverInterrupted(session),
				onDiscard: (session) => this.discardInterrupted(session),
			}).open();
		} catch (error) {
			console.error(`${PLUGIN_LOG_PREFIX} Recovery check failed:`, error);
		}
	}

	/**
	 * Hands Obsidian the release of something the load just built, for it to
	 * run when it unloads the plugin, a plugin whose load failed included.
	 *
	 * Obsidian runs these before onunload, last registered first. Whichever
	 * comes first marks the plugin unloaded, because the recorder's stop
	 * sequence is asynchronous: disabling the plugin mid-save leaves its status
	 * and saved-recording callbacks in flight, and both of them reach back into
	 * UI Obsidian has already detached.
	 *
	 * A release that throws is reported and the rest still run. Obsidian stops
	 * at the first one that throws, which would leave a microphone open for a
	 * fault in something unrelated.
	 * @param release - Undoes what was just built
	 */
	private releaseOnUnload(release: () => void): void {
		this.register(() => {
			this.unloaded = true;
			try {
				release();
			} catch (error) {
				console.error(
					`${PLUGIN_LOG_PREFIX} Releasing a resource on unload failed:`,
					error,
				);
			}
		});
	}

	/**
	 * Called when the plugin is unloaded, after everything the load registered
	 * was released. Nothing is released here: a load that never got as far as
	 * building something has nothing to release (see
	 * {@link AudioRecorderPlugin.releaseOnUnload}). The status bar item and the
	 * ribbon icon are Obsidian's to remove.
	 */
	override onunload(): void {
		// For an unload that lands while the settings are still loading, when
		// no release is registered yet and onload has to be told to stop.
		this.unloaded = true;
	}

	/**
	 * Loads the settings from disk into {@link AudioRecorderPlugin.settings}.
	 */
	async loadSettings(): Promise<void> {
		await this.settingsFile.load();
	}

	/**
	 * Answers a change in Obsidian's keychain: a secret added, edited, or
	 * deleted, here or through another plugin. Usually only the runtime keys
	 * move and nothing is written; the settings tab is read again so each
	 * engine's entry reports the key it now has.
	 *
	 * A secret deleted before its move was confirmed is the exception. Its
	 * plain-text copy is dropped and data.json written at once, because the
	 * next start would otherwise take the deletion for a lost write and store
	 * the key again. Not while saving is blocked: nothing on disk can change
	 * then, and the copy stays until a session that can write.
	 */
	private onKeychainChanged(): void {
		resolveApiKeys(this.settings, this.app.secretStorage);
		if (this.settingsFile.forgetDeletedKeyMoves()) {
			void this.saveSettingsInBackground();
		}
		this.redrawSettings();
	}

	/**
	 * Draws the settings tab again from the live settings, for a change made
	 * outside it, so an open page shows the values as they now are.
	 */
	redrawSettings(): void {
		this.settingTab?.update();
	}

	/**
	 * Saves the settings for a caller that waits and reports a failure in its
	 * own words, which the rejection is for. Every other caller uses
	 * {@link AudioRecorderPlugin.saveSettingsInBackground}.
	 */
	async saveSettings(): Promise<void> {
		if (!(await this.persistSettings())) {
			new Notice(SAVING_BLOCKED_NOTICE);
		}
	}

	/**
	 * Saves the settings for a caller that does not report a failure. The
	 * failure is logged and shown here, once until a save goes through.
	 * @returns Resolves once the save has ended, and never rejects
	 */
	saveSettingsInBackground(): Promise<void> {
		return this.backgroundSave.run();
	}

	/**
	 * Writes the settings and puts them into effect. A dialog left open can
	 * still ask for it after the plugin was unloaded, and is refused: another
	 * instance may own the files by then. A save already under way finishes
	 * its write.
	 * @returns False while saving is blocked, which the user has to be told
	 */
	private persistSettings(): Promise<boolean> {
		return this.settingsSaves.track(this.writeSettings());
	}

	/** Does the work of {@link AudioRecorderPlugin.persistSettings}. */
	private async writeSettings(): Promise<boolean> {
		if (this.unloaded) {
			return true;
		}

		// First, because the change being saved may be a newly linked secret:
		// the key it names is what every subsystem told below has to see.
		resolveApiKeys(this.settings, this.app.secretStorage);

		// A note just picked for a profile is read before anything is written
		// or redrawn, so the save carries its text and the tab shows it.
		await this.profileNotes.reconcile();

		const typedTextSaved = this.settingTab?.startTextSave();
		try {
			const written = await this.settingsFile.write();
			if (written) {
				this.backgroundSave.saved();
				typedTextSaved?.();
			}

			// A write refused because the plugin was unloaded while it waited
			// is nothing to tell the user about.
			return written || this.unloaded;
		} finally {
			// Whether or not they reached the disk: the change is in the live
			// settings already, and a subsystem not told of it would run the
			// session on other settings than the rest.
			this.applySettings();
		}
	}

	/**
	 * Puts the live settings into effect everywhere. The one way there, for a
	 * change saved here and for one that arrived from outside, so a subsystem
	 * added to one cannot be missed by the other.
	 *
	 * Work still going when the plugin unloaded stops here: the subsystems are
	 * released, and a quick note button added now would stay in the ribbon.
	 */
	private applySettings(): void {
		if (this.unloaded) {
			return;
		}

		this.recordingManager.updateSettings(this.settings);
		this.applyQuickNoteSettings();
		// The banner switch and position apply to a recording in progress
		this.surfaces.renderBanner();
		// Apply player-affecting changes (enable toggle, waveform, etc.)
		// to open embeds immediately, without re-opening the note
		this.playerRegistrar.refresh();
		this.refreshRecordingPanels();
	}

	/**
	 * Called by Obsidian when data.json changes externally (sync,
	 * manual edit) while the plugin is loaded. Reloads settings so the
	 * stale in-memory copy does not overwrite the external change on
	 * the next save.
	 *
	 * Text typed into the settings tab and not on disk yet outlives the
	 * reload: it is written into the settings that arrived. A save that falls
	 * due while the file is read waits for them.
	 *
	 * Obsidian draws the settings tab again once this has ended, except for
	 * the control in use, which the tab draws again once it is left.
	 */
	override async onExternalSettingsChange(): Promise<void> {
		await this.loadSettings();

		// The bodies that arrived were cached on another device and may be
		// older than the notes here. Read again, and not written back: writing
		// would send data.json straight back to the device it came from.
		await this.profileNotes.reconcile();

		this.applySettings();
	}

	/**
	 * Offers the quick note while it is available and withdraws it otherwise,
	 * at once rather than on the next start. Switching the feature off also
	 * discards a dictation under way, since its button and its command are
	 * about to disappear from under it.
	 */
	private applyQuickNoteSettings(): void {
		const available = quickNotesAvailable(this.settings);
		if (!available) {
			this.quickNotes.cancel();
		}
		this.surfaces.offerQuickNote(available);
	}

	/**
	 * Resolves the vault-relative path of a file in the plugin folder.
	 * @param fileName - File name inside the plugin folder
	 * @returns File path, or null when the plugin directory is unknown
	 */
	private getPluginFilePath(fileName: string): string | null {
		const pluginDir = this.manifest.dir;
		if (!pluginDir) {
			return null;
		}
		return normalizePath(`${pluginDir}/${fileName}`);
	}

	/**
	 * Builds the shared services injected into every plugin action.
	 * The player registrar is created after the context menu, so the
	 * primer closure resolves it lazily when a processing run finishes.
	 */
	private createActionServices(): ActionServices {
		return {
			app: this.app,
			getSettings: () => this.settings,
			saveSettings: () => this.saveSettings(),
			saveSettingsInBackground: () => this.saveSettingsInBackground(),
			redrawSettings: () => {
				this.redrawSettings();
			},
			createTranscriptionModalOptions: () =>
				this.createTranscriptionModalOptions(),
			primeForEnhancement: (paths) =>
				this.playerRegistrar.primeSavedRecordingsForEnhancement(paths),
			getWorkerClient: () => this.encodingWorker,
			// Read through the field rather than captured, because the queue is
			// built after these services are: a menu entry acts long after
			// load, and there is nothing to act on before it finished.
			transcriptionQueue: this.createQueuePort(),
			onMarkersChanged: (path) => {
				this.playerRegistrar.reloadMarkersFor(path);
			},
			autoChapters: this.autoChapterService,
			recordingSidecar: this.sidecarStore,
			transcriber: this.recordingTranscriber,
			transcriptionCosts: this.transcriptionCostTracker,
			unloadToken: this.unloading.token,
			voiceMemory: this.voiceMemory,
		};
	}

	/**
	 * The transcription queue as the actions drive it. Read through the field
	 * rather than captured, because the queue is built after the services
	 * are: a menu entry acts long after load, and a load that stopped before
	 * the queue was built leaves every entry answering as an empty queue
	 * rather than dereferencing a field that was never assigned.
	 * @returns The queue port
	 */
	private createQueuePort(): ActionServices['transcriptionQueue'] {
		const queue = (): QueueCoordinator | null => this.transcriptionQueue;
		return {
			queueFolder: async (folder) => {
				await queue()?.queueFolder(folder);
			},
			open: () => {
				queue()?.open();
			},
			enqueueFolder: async (folder) =>
				(await queue()?.enqueueFolder(folder)) ?? {
					found: 0,
					added: 0,
				},
			status: async () =>
				(await queue()?.status()) ?? {
					entries: [],
					paused: false,
					running: false,
				},
			start: () => {
				queue()?.start();
			},
			pause: () => {
				queue()?.pause();
			},
			clear: () => {
				queue()?.clear();
			},
			remove: (path) => queue()?.remove(path) ?? false,
		};
	}

	/**
	 * Registers every plugin action through the action registry, which puts
	 * each on the palette, the Hotkeys settings and the command line at once.
	 * The families differ only in the target they resolve - the recordings of
	 * what is active, a point of a recording, the recording session, the
	 * playback that is running - so a feature added to a family reaches every
	 * surface without another line here.
	 * @param registry - The registry to add the families to
	 * @returns The registered families the context menus render
	 */
	private registerCommands(registry: ActionRegistry): MenuFamilies {
		// Each resolver runs on every palette check, so the services are
		// built once here; they read live state through their closures.
		const services = this.createActionServices();
		registry.add(sessionActionFamily(this.createSessionServices()));

		const file = registry.add(fileActionFamily(services));
		// A transcript action acts on a selection inside a transcript line,
		// which the active editor's selection resolves to (or does not).
		const transcript = registry.add(transcriptActionFamily(services));

		// The player registrar is created after this method runs, so the
		// resolvers reach it through the field it later fills. They pull the
		// live playback rather than reusing the snapshot the status bar was
		// last pushed: a command has to act on the playback as it stands, and
		// a pushed snapshot only describes it as of the last media event.
		const playback = (): PlaybackControlsState | null =>
			this.playerRegistrar.currentPlaybackState();
		registry.add(playbackActionFamily(playback));

		const position = registry.add(positionActionFamily(services, playback));
		const folder = registry.add(folderActionFamily(services));

		// A vault-wide search is bound to no file and no playback, so its
		// context always resolves and the command is always offered.
		registry.add(
			searchActionFamily({
				openMarkerSearch: () => this.playerRegistrar.openMarkerSearch(),
				markerHits: () => this.playerRegistrar.markerHits(),
				transcriptionQueue: services.transcriptionQueue,
				openRecordingPanel: () => this.openRecordingPanel(),
				openRecordingsBase: () => this.recordingsBase.open(),
			}),
		);

		// Asked for deliberately rather than met after an update, so it shows
		// every release the bundle carries notes for instead of only the ones
		// since the last announcement.
		registry.add(
			helpActionFamily({
				showReleaseNotes: () => {
					new ReleaseNotesModal(
						this.app,
						releaseNotesSince(''),
					).open();
				},
			}),
		);

		return { file, transcript, position, folder };
	}

	/**
	 * What the recording panel is built over: the same services and file
	 * actions the menus use, the recorder for its start/stop button, and a
	 * length reader that stays on the cheap readers and answers null instead
	 * of raising a notice, since the panel reads a length nobody asked for.
	 * @param registry - The registry the file actions were registered with
	 * @param fileActions - The file actions as it registered them
	 * @returns The host every panel instance shares
	 */
	private createRecordingPanelHost(
		registry: ActionRegistry,
		fileActions: RegisteredFamily<FileContext>,
	): RecordingPanelHost {
		return {
			displayName: this.manifest.name,
			services: this.createActionServices(),
			registry,
			fileActions,
			recording: this.recordingManager,
			readDuration: (file) => probeDurationSeconds(this.app, file),
			openSettings: () => {
				openPluginSettings(this.app, this.manifest.id);
			},
			openTranscriptionQueue: () => {
				this.transcriptionQueue?.open();
			},
		};
	}

	/**
	 * The recordings list of Bases. Its lengths are kept for every open base
	 * together, because Bases builds a view anew whenever a base is opened.
	 * @returns The list, not registered yet
	 */
	private createRecordingsBase(): RecordingsBase {
		const durations = new DurationCache(
			(file) => probeDurationSeconds(this.app, file),
			RECORDING_LENGTHS_KEPT,
		);
		return new RecordingsBase(this, {
			app: this.app,
			sidecar: this.sidecarStore,
			readDuration: (file) => durations.read(file),
			recordingsFolder: () => this.settings.saveFolder,
		});
	}

	/**
	 * Puts the recording panel in the right sidebar the first time the plugin
	 * runs with it on this device, without switching to it. After that the
	 * saved layout owns the panel: it stays wherever the user moved it, and a
	 * user who closed it opens it again from the palette rather than finding
	 * it back on every start.
	 *
	 * That it was placed is kept in the app's local storage rather than in
	 * data.json. The layout is per device, and data.json is synced: a flag
	 * there would keep the panel off a phone or a second computer because it
	 * was placed on the first one.
	 */
	private async placeRecordingPanel(): Promise<void> {
		if (this.app.loadLocalStorage(RECORDING_PANEL_PLACED_KEY) !== null) {
			return;
		}
		try {
			await this.app.workspace.ensureSideLeaf(
				RECORDING_PANEL_VIEW_TYPE,
				'right',
				{ active: false, reveal: false },
			);
			this.app.saveLocalStorage(RECORDING_PANEL_PLACED_KEY, true);
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Placing the recording panel failed:`,
				error,
			);
		}
	}

	/**
	 * Shows the recording panel, opening it in the right sidebar when it is
	 * not open anywhere.
	 */
	private async openRecordingPanel(): Promise<void> {
		// Finds an open panel before it creates one, and reveals it.
		await this.app.workspace.ensureSideLeaf(
			RECORDING_PANEL_VIEW_TYPE,
			'right',
			{ active: true, reveal: true },
		);
	}

	/**
	 * Shows what changed when the running version is not the one whose notes
	 * were last announced.
	 *
	 * The version is recorded whether or not the dialog opens. A user who
	 * turned the dialog off is therefore not shown two releases at once when
	 * they turn it back on, and an install that has announced nothing yet -
	 * a first install, or a config written before this field existed - starts
	 * from the version it is running rather than from the whole history.
	 */
	private announceReleaseNotes(): void {
		if (this.settingsFile.savingBlocked) {
			// Recording the version would be refused and would report that
			// refusal as a Notice, which says nothing about what the user was
			// doing. The unreadable settings file is reported on its own.
			return;
		}

		const current = this.manifest.version;
		const announced = this.settings.lastReleaseNotesVersion;
		if (announced === current) {
			return;
		}

		this.settings.lastReleaseNotesVersion = current;
		// Through the shared save rather than a bare saveData, although this
		// writes one bookkeeping field. Everything else that save does is
		// either wanted here or costs nothing: the backup stays in step with
		// data.json, the player refresh returns without touching an embed when
		// no player setting moved, and the profile-note read is idempotent and
		// swallows its own failures. A second persistence path would drift
		// from this one the first time the shared one gains a step.
		void this.saveSettingsInBackground();

		if (announced === '' || !this.settings.showReleaseNotes) {
			return;
		}

		const notes = releaseNotesSince(announced);
		if (notes === '') {
			// An update with nothing on record to say about it: a build from
			// between releases, or a version so old its entry has since been
			// pruned. A dialog saying nothing is worse than no dialog.
			return;
		}

		new ReleaseNotesModal(this.app, notes).open();
	}

	/**
	 * Builds the services injected into every recording-session action.
	 * The recorder is handed over as the narrow port the actions declare,
	 * so their definitions never reach into the manager itself.
	 * @returns Session services for the action registry
	 */
	private createSessionServices(): SessionServices {
		return {
			app: this.app,
			getSettings: () => this.settings,
			saveSettings: () => this.saveSettings(),
			recording: this.recordingManager,
			quickNote: this.quickNotes,
			openMarkerModal: (kind) => {
				this.openMarkerModal(kind);
			},
		};
	}

	/**
	 * Transcribe-on-save hook: when enabled, transcribes the first saved
	 * audio file (`audioPaths[0]`). The transcript is targeted at the same
	 * note the recording embed was inserted into (`result.notePath`), so the
	 * timecode links resolve there even if the user navigated to another note
	 * before the async job ran.
	 *
	 * Only the first file is transcribed by design: a multi-track session
	 * produces several tracks of the same audio (transcribing each would be
	 * redundant and multiply API cost), and an auto-split session would
	 * otherwise fire one transcription request per part. For those cases the
	 * user transcribes the desired file explicitly via the context menu or
	 * the "Transcribe audio" command.
	 * @param result - The saved audio paths and the note the links landed in
	 */
	private handleRecordingSaved(result: RecordingSaveResult): void {
		if (this.unloaded) {
			return;
		}
		this.playerRegistrar.primeSavedRecordingsForEnhancement(
			result.audioPaths,
		);

		// Fire-and-forget lopsided-stereo check; failures never touch the
		// stop sequence and are contained at this orchestration boundary.
		void this.maybeSuggestMonoConversion(result).catch((error: unknown) => {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Silent-channel suggestion failed:`,
				error,
			);
		});

		if (
			!this.settings.transcriptionEnabled ||
			!this.settings.transcribeOnSave ||
			result.audioPaths.length === 0
		) {
			return;
		}
		// A synced desktop config may select an engine this platform
		// cannot run (local whisper.cpp on mobile): auto-starting would
		// pop a doomed transcription after every recording.
		if (
			!isProviderAvailableOnPlatform(this.settings.transcriptionProvider)
		) {
			new Notice(
				'Transcription was skipped: the selected engine is not available on this device. Pick a cloud engine in settings.',
			);
			return;
		}
		const [firstAudioPath] = result.audioPaths;
		if (!firstAudioPath) {
			return;
		}
		const file = this.app.vault.getFileByPath(firstAudioPath);
		if (!file) {
			return;
		}
		// A save runs in the background, so it can finish while the next
		// recording captures. A dialog opened over that session would take its
		// focus, and the Escape meant to clear it would cancel the run.
		this.openTranscription(
			file,
			result.notePath ?? undefined,
			this.recordingManager.isSessionActive(),
		);
	}

	/**
	 * Opens the transcription dialog on a file and starts it there.
	 *
	 * A transcription this plugin starts on its own after a recording goes
	 * through here rather than in the background: the user gets visible
	 * progress and a cancel button for what can be a long, paid job. The
	 * command line's transcribe opens the same dialog the same way, through
	 * its action. The dialog reports its own errors and writes the
	 * configured outputs, with a file fallback when the note is not editable.
	 * @param file - The audio file to transcribe
	 * @param notePath - Note the transcript's links should resolve in, where
	 *   the caller knows one; the dialog picks the active note otherwise
	 * @param startMinimized - Runs minimized from the start, reporting in the
	 *   status bar, while something else holds the user's attention
	 */
	private openTranscription(
		file: TFile,
		notePath: string | undefined,
		startMinimized: boolean,
	): void {
		new TranscriptionModal(this.app, file, () => this.settings, {
			...this.createTranscriptionModalOptions(),
			autoStart: true,
			startMinimized,
			notePath,
		}).open();
	}

	/**
	 * Checks a freshly saved recording for the lopsided-stereo pattern
	 * (one silent channel, a single mic through a dual-input interface)
	 * and, when found, shows a Notice offering a one-click conversion to
	 * mono that keeps the channel with audio. One file per output track is
	 * inspected (the first part for auto-split), sequentially to bound peak
	 * decode memory. Gated by the setting; a no-op when disabled or when
	 * nothing lopsided is found.
	 * @param result - The saved audio paths
	 */
	private async maybeSuggestMonoConversion(
		result: RecordingSaveResult,
	): Promise<void> {
		const generation = this.withdrawSilentChannelNotice();
		if (
			!this.settings.detectSilentChannelOnSave ||
			result.audioPaths.length === 0
		) {
			return;
		}

		const perTrackPaths = result.trackFiles
			?.map((group) => group.files[0])
			.filter((path): path is string => Boolean(path));
		const candidates = Array.from(
			new Set(
				perTrackPaths && perTrackPaths.length > 0
					? perTrackPaths
					: result.audioPaths.slice(0, 1),
			),
		);

		const suggestions: SilentChannelSuggestion[] = [];
		for (const path of candidates) {
			if (generation !== this.silentChannelSuggestionGeneration) {
				return;
			}
			const file = this.app.vault.getFileByPath(path);
			if (!file) {
				continue;
			}
			const detection = await detectSilentChannel(this.app, file, {
				knownDurationSeconds: result.durationSeconds,
			});
			if (detection) {
				suggestions.push({
					file,
					keepMode: detection.keepMode,
					silentSide:
						detection.silentChannel === 1 ? 'right' : 'left',
				});
			}
		}

		if (
			generation !== this.silentChannelSuggestionGeneration ||
			!this.settings.detectSilentChannelOnSave ||
			suggestions.length === 0
		) {
			return;
		}

		this.showSilentChannelNotice(suggestions);
	}

	/**
	 * Takes the silent-channel notice down and calls off an analysis that
	 * would raise another one.
	 * @returns The generation a new analysis runs as
	 */
	private withdrawSilentChannelNotice(): number {
		this.silentChannelNotice?.hide();
		this.silentChannelNotice = null;
		return ++this.silentChannelSuggestionGeneration;
	}

	/**
	 * Shows the actionable lopsided-stereo Notice. Its button opens the
	 * conversion dialog preset to the channel that carries audio, so the
	 * user confirms format/links and runs it. A press takes the notice down,
	 * so it comes back for the recordings that are left.
	 * @param suggestions - Lopsided files and the channel each should keep
	 */
	private showSilentChannelNotice(
		suggestions: readonly SilentChannelSuggestion[],
	): void {
		this.silentChannelNotice?.hide();
		this.silentChannelNotice = null;

		const [first, ...others] = suggestions;
		if (!first) {
			return;
		}
		const several = others.length > 0;

		this.silentChannelNotice = showActionNotice(
			several
				? `${String(suggestions.length)} recordings have a silent channel.`
				: `The ${first.silentSide} channel of "${first.file.name}" is silent.`,
			suggestions.map((suggestion) => ({
				label: several
					? `Convert ${suggestion.file.name}`
					: 'Convert to mono',
				run: () => {
					this.showSilentChannelNotice(
						suggestions.filter((other) => other !== suggestion),
					);
					this.openMonoConversion(
						suggestion.file,
						suggestion.keepMode,
					);
				},
			})),
			0,
		);
	}

	/**
	 * Opens the conversion dialog preset to the given channel mode and
	 * primes the converted file for the enhanced player. Extracted so
	 * the silent-channel prompt's action is testable without the Notice.
	 * @param file - The file to convert
	 * @param keepMode - Channel mode to preselect in the dialog
	 */
	private openMonoConversion(file: TFile, keepMode: ChannelMode): void {
		new ConversionModal(this.app, file, () => this.settings, {
			onConverted: (convertedPath) => {
				this.playerRegistrar.primeSavedRecordingsForEnhancement([
					convertedPath,
				]);
			},
			getWorkerClient: () => this.encodingWorker,
			initialChannelMode: keepMode,
		}).open();
	}

	/**
	 * What the Transcribe dialog asks of the plugin about presets: keeping
	 * one saved or changed there, and opening them where they are edited.
	 * @returns The callbacks
	 */
	private presetCallbacks(): Pick<
		TranscriptionModalOptions,
		'onPresetSaved' | 'onPresetUpdated' | 'onEditPresets'
	> {
		return {
			// A preset saved in the dialog is the one the next dialog opens
			// on, as the one picked there is.
			onPresetSaved: async (name: string, body: string) => {
				const preset = createProfile(
					ProfileKindId.RunPreset,
					name,
					body,
				);

				this.settings.profiles = addProfile(
					this.settings.profiles,
					preset,
				);
				setSelectedProfileId(
					this.settings,
					ProfileKindId.RunPreset,
					preset.id,
				);

				await this.saveSettingsInBackground();
				return preset.id;
			},
			onPresetUpdated: async (id: string, body: string) => {
				const preset = findProfile(this.settings.profiles, id);
				if (preset?.kind !== ProfileKindId.RunPreset) {
					return;
				}
				preset.body = body;
				await this.saveSettingsInBackground();
			},
			onEditPresets: () => {
				openPluginSettings(this.app, this.manifest.id);
			},
		};
	}

	/**
	 * Creates modal options that let a minimized transcription report progress
	 * in this plugin's status bar.
	 * @returns Transcription modal options
	 */
	private createTranscriptionModalOptions(): TranscriptionModalOptions {
		return {
			// Remember the run's profile choices so they default next time and
			// apply to what runs from the settings rather than from the dialog:
			// transcribe-on-save, and the after-transcription chapters.
			onProfileSelected: async (
				kind: ProfileKindId,
				profileId: string,
			) => {
				// The note template a preset's template file carries lives
				// for the run that picked the preset. Kept, it would read as
				// none and push out the template the settings had.
				if (isPresetTemplateId(profileId)) {
					return;
				}
				setSelectedProfileId(this.settings, kind, profileId);
				await this.saveSettingsInBackground();
			},
			...this.presetCallbacks(),
			transcriber: this.recordingTranscriber,
			costTracker: this.transcriptionCostTracker,
			backgroundProgress: this.surfaces.backgroundProgress(),
		};
	}

	/**
	 * Captures a marker at the current recording position and opens the
	 * naming modal. No-op when a marker cannot be dropped right now.
	 * @param preselectKind - Marker kind fixed by the invoking command;
	 *   defaults to the kind last chosen in the modal
	 */
	private openMarkerModal(preselectKind?: MarkerKind): void {
		const handle = this.recordingManager.captureMarkerDraft(preselectKind);
		if (!handle) {
			return;
		}
		new RecordingMarkerModal(this.app, handle).open();
	}

	/**
	 * Runs something against every open recording panel. A panel the saved
	 * layout restored stays a placeholder until its tab is first shown, and
	 * there is no view to reach yet, so those are skipped.
	 * @param apply - What to do with each panel
	 */
	private forEachRecordingPanel(
		apply: (panel: RecordingPanelView) => void,
	): void {
		for (const leaf of this.app.workspace.getLeavesOfType(
			RECORDING_PANEL_VIEW_TYPE,
		)) {
			if (leaf.view instanceof RecordingPanelView) {
				apply(leaf.view);
			}
		}
	}

	/**
	 * Redraws the open recording panels after the settings changed: the
	 * actions they list and the switches they show are gated by settings,
	 * which none of the events a panel listens to carries.
	 */
	private refreshRecordingPanels(): void {
		this.forEachRecordingPanel((panel) => {
			void panel.refresh();
		});
	}
}
