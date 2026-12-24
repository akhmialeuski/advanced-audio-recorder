/**
 * Everything outside the notes that shows what the recorder is doing: the
 * status bar, the recorder's and the quick note's ribbon buttons, the mobile
 * banner, and the notice that stands in for the status bar where there is
 * none. The plugin reports each change of state here once, and which surface
 * shows it, and what gives way to what, is decided here.
 * @module ui/RecordingSurfaces
 */

import { Notice } from 'obsidian';
import type { Plugin } from 'obsidian';
import { isRecordingBannerSupported } from '../platform/capabilities';
import type { PlaybackControlsState } from '../player/playbackControls';
import type { QuickNoteController } from '../quicknotes/QuickNoteController';
import type { RecordingManager } from '../recording/RecordingManager';
import {
	IDLE_SAVE_STATE,
	savesInProgress,
	type RecordingSaveState,
} from '../recording/RecordingSaveQueue';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	RecordingStatus,
	type RecordingControls,
	type SaveProgress,
} from '../types';
import {
	RecordingBanner,
	type RecordingBannerCallbacks,
} from './RecordingBanner';
import {
	ICON_MIC,
	ICON_QUICK_NOTE,
	QUICK_NOTE_GLYPHS,
	recorderRibbonTooltip,
	RIBBON_HIDDEN_CLASS,
	updateRecorderRibbonTooltip,
	updateRibbonIcon,
} from './RibbonIcon';
import {
	initializeStatusBar,
	renderPlaybackStatusBar,
	renderQuickNoteStatusBar,
	renderRecordingSaveStatusBar,
	renderTranscriptionStatusBar,
	updateRecordingLiveStats,
	updateStatusBar,
	type RecordingLiveOptions,
} from './StatusBar';
import type { TranscriptionBackgroundProgressCallbacks } from './TranscriptionModal';

/** Accessible label for the status-bar action that reopens a minimized transcription. */
const RESTORE_TRANSCRIPTION_LABEL = 'Restore transcription window';

/** Refresh interval, in ms, for the live recording stats and meter. */
const LIVE_STATS_INTERVAL_MS = 200;

/** A minimized transcription, which the status bar stands in for. */
interface BackgroundTranscription {
	readonly progress: SaveProgress;
	/** Brings its window back. */
	readonly restore: () => void;
}

/** What the quick note is doing. */
interface QuickNoteState {
	readonly status: RecordingStatus;
	/** The processing stage, while the dictation is processed. */
	readonly progress?: SaveProgress | undefined;
}

/** Everything that may want the one status bar item at the same time. */
export interface StatusBarState {
	/** What the capture is doing. */
	readonly recording: RecordingStatus;
	readonly quickNote: QuickNoteState;
	/** What the background saves of stopped recordings are doing. */
	readonly saves: RecordingSaveState;
	/** Active enhanced-player playback, null when nothing plays. */
	readonly playback: PlaybackControlsState | null;
	/** Minimized transcriptions, the one updated last at the end. */
	readonly transcriptions: readonly BackgroundTranscription[];
}

/** The one thing the status bar shows. */
export type StatusBarSubject =
	| { readonly kind: 'recording'; readonly status: RecordingStatus }
	| { readonly kind: 'quickNote'; readonly quickNote: QuickNoteState }
	| { readonly kind: 'saves'; readonly saves: RecordingSaveState }
	| { readonly kind: 'playback'; readonly playback: PlaybackControlsState }
	| {
			readonly kind: 'transcription';
			readonly transcription: BackgroundTranscription;
	  }
	| { readonly kind: 'nothing' };

/**
 * Decides which of the things going on the status bar shows. What the user is
 * speaking into comes first, a recording before a dictation, then the save of
 * what was just recorded, then playback, and last a transcription left to run
 * in the background.
 * @param state - Everything going on
 */
export function statusBarSubject(state: StatusBarState): StatusBarSubject {
	const { recording, quickNote, saves, playback, transcriptions } = state;

	if (recording !== RecordingStatus.Idle) {
		return { kind: 'recording', status: recording };
	}
	if (quickNote.status !== RecordingStatus.Idle) {
		return { kind: 'quickNote', quickNote };
	}
	if (saves.status !== RecordingStatus.Idle) {
		return { kind: 'saves', saves };
	}
	if (playback) {
		return { kind: 'playback', playback };
	}

	const transcription = transcriptions.at(-1);
	return transcription
		? { kind: 'transcription', transcription }
		: { kind: 'nothing' };
}

/** Whether a capture holds the microphone, running or paused. */
function isCapturing(status: RecordingStatus): boolean {
	return (
		status === RecordingStatus.Recording ||
		status === RecordingStatus.Paused
	);
}

/** What the surfaces need of the plugin. */
export interface RecordingSurfacesHost {
	/** Where the buttons, the status bar item and the timer are registered. */
	readonly plugin: Pick<
		Plugin,
		'addRibbonIcon' | 'addStatusBarItem' | 'registerInterval'
	>;
	/** The plugin's name from its manifest. */
	readonly pluginName: string;
	/**
	 * Whether the plugin is gone, or going. Work in flight reports here after
	 * that, for surfaces Obsidian has already taken away.
	 */
	readonly isUnloaded: () => boolean;
	/** Registers what takes a surface down when the plugin unloads. */
	readonly releaseOnUnload: (release: () => void) => void;
	readonly getSettings: () => AudioRecorderSettings;
	/** The recorder, built after the surfaces it reports to. */
	readonly recorder: () => Pick<
		RecordingManager,
		| 'toggleRecording'
		| 'togglePauseResume'
		| 'stopRecording'
		| 'getStatus'
		| 'getElapsedMs'
		| 'getRecordedBytes'
		| 'getInputLevel'
	>;
	/** The quick note, built after the surfaces it reports to. */
	readonly quickNote: () => Pick<
		QuickNoteController,
		'toggle' | 'liveStats' | 'getStatus'
	>;
	/** Captures a marker at the current position and asks for its name. */
	readonly openMarkerModal: () => void;
	/** Keeps the edge the user dragged the banner to. */
	readonly onBannerAnchorChange: RecordingBannerCallbacks['onAnchorChange'];
	/** Told once the capture or its saves changed, for the open panels. */
	readonly onRecordingStateChange: () => void;
}

/** Shows the recorder's state wherever the app has a place for it. */
export class RecordingSurfaces {
	private readonly banner: RecordingBanner;
	private statusBarItem: HTMLElement | null = null;
	private recorderButton: HTMLElement | null = null;
	/**
	 * The quick note button, registered the first time quick notes are on and
	 * hidden while they are off.
	 */
	private quickNoteButton: HTMLElement | null = null;
	/**
	 * Where a quick note says what it is doing on a platform with no status
	 * bar, which is where the recording banner stands in for it.
	 */
	private quickNoteNotice: Notice | null = null;
	private recording: RecordingStatus = RecordingStatus.Idle;
	private quickNote: QuickNoteState = { status: RecordingStatus.Idle };
	private saves: RecordingSaveState = IDLE_SAVE_STATE;
	private playback: PlaybackControlsState | null = null;
	/**
	 * Minimized transcriptions by their reporter, in the order they were last
	 * updated, so clearing the one shown falls back to the one before it
	 * instead of blanking the bar.
	 */
	private readonly transcriptions = new Map<
		TranscriptionBackgroundProgressCallbacks,
		BackgroundTranscription
	>();

	/** @param host - What the surfaces need of the plugin */
	constructor(private readonly host: RecordingSurfacesHost) {
		this.banner = new RecordingBanner({
			onStop: () => {
				void host.recorder().stopRecording();
			},
			onAnchorChange: host.onBannerAnchorChange,
		});

		host.releaseOnUnload(() => {
			this.banner.hide();
		});
		host.releaseOnUnload(() => {
			this.hideQuickNoteNotice();
		});
	}

	/**
	 * Adds the recorder's ribbon button. Named after the plugin, because
	 * Obsidian's own Audio recorder puts a button with the same job in the
	 * same ribbon under the tooltip "Start/stop recording", and the ribbon's
	 * context menu, where a button is hidden, lists every button by exactly
	 * that text. The name comes from the manifest so it cannot drift from the
	 * one Obsidian shows everywhere else.
	 */
	addRecorderButton(): void {
		this.recorderButton = this.host.plugin.addRibbonIcon(
			ICON_MIC,
			recorderRibbonTooltip(this.host.pluginName, 0),
			() => {
				void this.host.recorder().toggleRecording();
			},
		);
	}

	/**
	 * Shows the quick note button while quick notes are available and hides it
	 * otherwise.
	 *
	 * The button is registered once, the first time the feature is on, and
	 * hidden rather than removed afterwards. The plugin API has no way to take
	 * a ribbon action back short of unloading: detaching the element left its
	 * registration in the ribbon, and every switch back on added another.
	 * @param available - Whether quick notes are on and usable here
	 */
	offerQuickNote(available: boolean): void {
		if (available && !this.quickNoteButton) {
			// Named after the plugin for the reason the recorder's button is.
			this.quickNoteButton = this.host.plugin.addRibbonIcon(
				ICON_QUICK_NOTE,
				`${this.host.pluginName}: start/stop quick note`,
				() => {
					void this.host.quickNote().toggle();
				},
			);
			updateRibbonIcon(
				this.quickNoteButton,
				this.host.quickNote().getStatus(),
				QUICK_NOTE_GLYPHS,
			);
		}
		this.quickNoteButton?.toggleClass(RIBBON_HIDDEN_CLASS, !available);
	}

	/**
	 * Adds the status bar item, and the timer that refreshes the live
	 * indicators a few times a second so the clock and meter stay smooth
	 * without the bar being rendered again.
	 */
	addStatusBar(): void {
		this.statusBarItem = this.host.plugin.addStatusBarItem();
		initializeStatusBar(this.statusBarItem);
		this.host.plugin.registerInterval(
			window.setInterval(() => {
				this.pumpLiveStats();
			}, LIVE_STATS_INTERVAL_MS),
		);
	}

	/**
	 * Shows a new state of the capture on every surface.
	 * @param status - What the capture does now
	 */
	showRecording(status: RecordingStatus): void {
		if (this.host.isUnloaded()) {
			return;
		}
		this.recording = status;
		this.renderStatusBar();
		updateRibbonIcon(this.recorderButton, status);
		this.renderBanner();
		this.host.onRecordingStateChange();
	}

	/**
	 * Shows the background saves: in the status bar while nothing is being
	 * recorded, and in the tooltip of the recorder's button, since its icon
	 * shows only the capture.
	 * @param saves - What the saves are doing now
	 */
	showSaves(saves: RecordingSaveState): void {
		if (this.host.isUnloaded()) {
			return;
		}
		this.saves = saves;
		this.renderStatusBar();
		updateRecorderRibbonTooltip(
			this.recorderButton,
			this.host.pluginName,
			savesInProgress(saves),
		);
		this.host.onRecordingStateChange();
	}

	/**
	 * Shows what the quick note is doing: on its ribbon button, in the status
	 * bar the way a recording shows itself there, and, where there is no
	 * status bar, in a notice that follows each stage.
	 * @param status - Recording while it captures, Saving while processed
	 * @param progress - The processing stage, while it is processed
	 */
	showQuickNote(
		status: RecordingStatus,
		progress: SaveProgress | undefined,
	): void {
		if (this.host.isUnloaded()) {
			return;
		}
		this.quickNote = { status, progress };
		updateRibbonIcon(this.quickNoteButton, status, QUICK_NOTE_GLYPHS);
		this.renderStatusBar();
		if (isRecordingBannerSupported()) {
			this.renderQuickNoteNotice();
		}
	}

	/**
	 * Shows the playback of the enhanced player. A snapshot arrives on every
	 * timeupdate, so rendering it while recording would rebuild the recording
	 * controls between their own updates and flicker the stats. It is kept,
	 * and shown once the recording goes idle.
	 * @param playback - The playback now, null when it ended
	 */
	showPlayback(playback: PlaybackControlsState | null): void {
		this.playback = playback;
		if (this.recording === RecordingStatus.Idle) {
			this.renderStatusBar();
		}
	}

	/**
	 * Opens a place for one transcription dialog to report to while it is
	 * minimized.
	 * @returns What the dialog reports through
	 */
	backgroundProgress(): TranscriptionBackgroundProgressCallbacks {
		const reporter: TranscriptionBackgroundProgressCallbacks = {
			show: (progress, restore) => {
				// Put in again so the job updated last sorts last and is the
				// one shown, even when several are minimized.
				this.transcriptions.delete(reporter);
				this.transcriptions.set(reporter, { progress, restore });
				this.renderStatusBar();
			},
			clear: () => {
				if (this.transcriptions.delete(reporter)) {
					this.renderStatusBar();
				}
			},
		};
		return reporter;
	}

	/**
	 * Shows the mobile banner while a recording is active and the user wants
	 * it, at the anchor the settings name, and hides it otherwise. Called for
	 * a change of the settings as well, so it applies to a recording in
	 * progress.
	 */
	renderBanner(): void {
		const settings = this.host.getSettings();
		if (
			isCapturing(this.recording) &&
			isRecordingBannerSupported() &&
			settings.mobileRecordingBanner
		) {
			this.banner.show(
				this.recording === RecordingStatus.Paused,
				settings.mobileRecordingBannerPosition,
			);
		} else {
			this.banner.hide();
		}
	}

	/** Draws what {@link statusBarSubject} picks. */
	private renderStatusBar(): void {
		// Releasing the player ends its playback, and a minimized transcription
		// outlives the plugin. Both report here, for an item that is gone.
		if (this.host.isUnloaded()) {
			return;
		}

		const bar = this.statusBarItem;
		const subject = statusBarSubject({
			recording: this.recording,
			quickNote: this.quickNote,
			saves: this.saves,
			playback: this.playback,
			transcriptions: [...this.transcriptions.values()],
		});

		switch (subject.kind) {
			case 'quickNote':
				renderQuickNoteStatusBar(
					bar,
					subject.quickNote.status,
					subject.quickNote.progress,
					() => {
						void this.host.quickNote().toggle();
					},
					this.liveOptions(),
				);
				break;
			case 'saves':
				renderRecordingSaveStatusBar(bar, subject.saves);
				break;
			case 'playback':
				renderPlaybackStatusBar(bar, subject.playback);
				break;
			case 'transcription':
				renderTranscriptionStatusBar(
					bar,
					subject.transcription.progress,
					{
						onActivate: subject.transcription.restore,
						activationLabel: RESTORE_TRANSCRIPTION_LABEL,
					},
				);
				break;
			default:
				updateStatusBar(
					bar,
					this.recording,
					undefined,
					this.recordingControls(),
					this.liveOptions(),
				);
		}
	}

	/** Which live indicators the user wants beside a capture. */
	private liveOptions(): RecordingLiveOptions {
		const settings = this.host.getSettings();
		return {
			showStats: settings.showRecordingStats,
			showMeter: settings.showInputLevelMeter,
		};
	}

	/** The buttons beside a capture, undefined while there is none. */
	private recordingControls(): RecordingControls | undefined {
		if (!isCapturing(this.recording)) {
			return undefined;
		}
		return {
			onPauseResume: () => {
				this.host.recorder().togglePauseResume();
			},
			onStop: () => {
				void this.host.recorder().stopRecording();
			},
			isPaused: this.recording === RecordingStatus.Paused,
			// Only offered when markers are enabled, since they are surfaced
			// solely by the enhanced player; absent hides the status-bar button
			onAddMarker: this.host.getSettings().playerEnableMarkers
				? () => {
						this.host.openMarkerModal();
					}
				: undefined,
		};
	}

	/** Keeps the quick note's notice in step with its stage. */
	private renderQuickNoteNotice(): void {
		const { status, progress } = this.quickNote;
		if (status === RecordingStatus.Idle) {
			this.hideQuickNoteNotice();
			return;
		}

		// A processing stage always arrives with its progress, and recording
		// is the one state that carries none.
		const message = progress
			? progress.description
			: 'Quick note: recording. Run the command again to stop.';

		if (this.quickNoteNotice) {
			this.quickNoteNotice.setMessage(message);
		} else {
			this.quickNoteNotice = new Notice(message, 0);
		}
	}

	/** Takes down the notice a quick note reports its stages in. */
	private hideQuickNoteNotice(): void {
		this.quickNoteNotice?.hide();
		this.quickNoteNotice = null;
	}

	/**
	 * Pushes live elapsed time, recorded size, and input level to the status
	 * bar and mobile banner while a recording is active, or those of a
	 * dictation while there is one.
	 */
	private pumpLiveStats(): void {
		const recorder = this.host.recorder();
		const status = recorder.getStatus();
		if (!isCapturing(status)) {
			const dictation = this.host.quickNote().liveStats();
			if (dictation) {
				updateRecordingLiveStats(this.statusBarItem, dictation);
			}
			return;
		}

		const elapsedMs = recorder.getElapsedMs();
		updateRecordingLiveStats(this.statusBarItem, {
			elapsedMs,
			bytes: recorder.getRecordedBytes(),
			level: recorder.getInputLevel(),
		});
		this.banner.update(elapsedMs, status === RecordingStatus.Paused);
	}
}
