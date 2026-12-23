/**
 * Quick notes: dictate into the note at the cursor.
 *
 * One press opens the microphone, the next one stops it, and the text lands
 * where the cursor stood when the dictation began, rewritten first by the
 * quick note profile when one is selected. Everything between is the plugin's
 * existing machinery: the capture is the in-memory recorder the settings test
 * uses, the transcription and the rewrite are {@link TranscriptionService}'s
 * dictation run, and the text goes in through the note inserter. This module
 * only sequences them and owns the one state the ribbon button shows.
 *
 * The audio is never written anywhere. It lives in the recorder's chunks and
 * then in one buffer handed to the run, and both are dropped the moment the
 * run is over, whichever way it ends.
 * @module quicknotes/QuickNoteController
 */

import { MarkdownView, Notice } from 'obsidian';
import type { App } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { RecordingStatus } from '../types';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { quickNoteRefusal } from '../settings/settingsAttention';
import {
	CaptureStart,
	type CaptureLiveStats,
	type MemoryRecorder,
} from '../recording/MemoryRecorder';
import { insertTextAtCursor } from '../recording/NoteInserter';
import { DictationAnchor } from './dictationAnchor';
import {
	CancellationSource,
	type CancellationToken,
} from '../utils/cancellation';
import type {
	DictateOptions,
	DictationAudio,
	DictationCharge,
	DictationResult,
} from '../transcription/TranscriptionService';
import { TranscriptionCancelledError } from '../transcription/TranscriptionService';
import type { RunCostSink } from '../transcription/SessionCostTracker';
import type { SaveProgress } from '../types';
import { errorMessage } from '../errors';

/** What the quick note controller needs from the rest of the plugin. */
export interface QuickNoteDeps {
	readonly app: App;
	readonly getSettings: () => AudioRecorderSettings;
	/** The capture the dictation is recorded with. */
	readonly recorder: MemoryRecorder;
	/** Transcribes the dictation, and rewrites it when a profile says so. */
	readonly dictate: (
		audio: DictationAudio,
		options: DictateOptions,
	) => Promise<DictationResult>;
	/** Where the transcription's cost is recorded. */
	readonly costs: RunCostSink;
	/**
	 * Whether a recording session holds the microphone. A dictation is not
	 * started over one: the two would capture the same speech twice, and the
	 * quick note would land in the note the recording's link goes to.
	 */
	readonly recordingActive: () => boolean;
	/**
	 * Told every time the state changes, and every time a stage of the
	 * processing starts, so the ribbon button and the status bar can say what
	 * the dictation is doing.
	 */
	readonly onStatusChange: (
		status: RecordingStatus,
		progress?: SaveProgress,
	) => void;
}

/**
 * Sequences one quick note at a time: idle, recording, then saving while the
 * dictation is transcribed and inserted.
 */
export class QuickNoteController {
	private status: RecordingStatus = RecordingStatus.Idle;
	/** Settles once the microphone open started by the last press is done. */
	private starting: Promise<boolean> = Promise.resolve(false);
	/** Where the dictation's text goes: the cursor it was started at. */
	private anchor: DictationAnchor | null = null;
	/** Cancels the run in flight when the plugin unloads. */
	private run: CancellationSource | null = null;
	/**
	 * Counts the microphone opens, and every cancel. A start still waiting on
	 * the microphone when a cancel, or a newer start, has moved on no longer
	 * owns the state the button shows, and must not reset it.
	 */
	private attempt = 0;

	constructor(private readonly deps: QuickNoteDeps) {}

	/** The state the ribbon button shows. */
	getStatus(): RecordingStatus {
		return this.status;
	}

	/**
	 * What the dictation has recorded so far, or null when it is not
	 * recording, for the live indicators of the status bar.
	 * @returns Elapsed time, recorded bytes and the input level
	 */
	liveStats(): CaptureLiveStats | null {
		return this.deps.recorder.liveStats();
	}

	/**
	 * Starts a dictation, or stops the running one and inserts its text. A
	 * press while the last dictation is still being transcribed only says so.
	 */
	async toggle(): Promise<void> {
		switch (this.status) {
			case RecordingStatus.Idle:
				this.starting = this.start();
				await this.starting;
				return;
			case RecordingStatus.Recording:
				await this.finish();
				return;
			default:
				new Notice('The last quick note is still being transcribed.');
		}
	}

	/**
	 * Discards whatever is under way: closes the microphone and cancels the
	 * run in flight. Called when the plugin unloads and when quick notes are
	 * switched off, neither of which has anywhere left to put the text.
	 *
	 * An idle controller has nothing to discard: start() leaves idle before
	 * its first await, so no open and no run is pending. It stays silent
	 * then, because every settings save asks it to cancel while quick notes
	 * are off, and each state change repaints the status bar.
	 */
	cancel(): void {
		if (this.status === RecordingStatus.Idle) {
			return;
		}
		this.attempt++;
		this.releaseAnchor();
		this.deps.recorder.cancel();
		this.run?.cancel();
		this.run = null;
		this.setStatus(RecordingStatus.Idle);
	}

	/**
	 * Opens the microphone, after checking that the dictation could be
	 * transcribed at all, so a user is never left speaking into a note that
	 * refuses the text afterwards.
	 * @returns Whether the capture is running
	 */
	private async start(): Promise<boolean> {
		const attempt = ++this.attempt;
		const settings = this.deps.getSettings();
		const refusal = quickNoteRefusal(settings);
		if (refusal !== null) {
			new Notice(refusal);
			return false;
		}
		if (this.deps.recordingActive()) {
			new Notice('Stop the recording before dictating a quick note.');
			return false;
		}
		this.releaseAnchor();
		this.anchor = DictationAnchor.place(this.deps.app);
		// Shown before the microphone opens, so a second press during the
		// permission prompt stops this dictation instead of starting another.
		this.setStatus(RecordingStatus.Recording);
		try {
			const started = await this.deps.recorder.start(settings, {
				meter: settings.showInputLevelMeter,
			});
			if (attempt !== this.attempt) {
				return false;
			}
			if (started === CaptureStart.Unsupported) {
				new Notice(
					`Format "${settings.recordingFormat}" cannot be recorded here. Pick another output format.`,
				);
			}
			if (started !== CaptureStart.Started) {
				this.releaseAnchor();
				this.setStatus(RecordingStatus.Idle);
				return false;
			}
			return true;
		} catch (error) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Quick note could not open the microphone:`,
				error,
			);
			if (attempt !== this.attempt) {
				return false;
			}
			new Notice(
				`Quick note could not open the microphone: ${errorMessage(error)}`,
			);
			this.releaseAnchor();
			this.setStatus(RecordingStatus.Idle);
			return false;
		}
	}

	/**
	 * Stops the capture, transcribes it, and inserts the text. The audio is
	 * dropped once this returns, whichever way it ends.
	 */
	private async finish(): Promise<void> {
		// Claimed before anything is awaited: the state is what routes the
		// next press, so a press landing while this one waits must already
		// find the dictation stopping rather than stop the same capture again.
		this.setStatus(RecordingStatus.Saving, {
			percent: 0,
			description: 'Quick note: stopping...',
		});
		// A press that lands while the microphone is still being opened stops
		// the capture that open produces. An open that failed has already put
		// the button back to idle, and there is nothing to stop.
		if (!(await this.starting)) {
			return;
		}
		const run = new CancellationSource();
		this.run = run;

		try {
			const clip = await this.deps.recorder.stop();
			if (clip.kind !== 'recorded') {
				if (clip.kind === 'empty') {
					new Notice('The quick note recorded no audio.');
				}
				return;
			}

			const text = await this.dictateCharged(
				{
					bytes: await clip.blob.arrayBuffer(),
					extension: clip.recorderFormat,
				},
				run,
			);
			await this.deliver(text, run.token);
		} catch (error) {
			if (!(error instanceof TranscriptionCancelledError)) {
				console.error(`${PLUGIN_LOG_PREFIX} Quick note failed:`, error);
				new Notice(`Quick note failed: ${errorMessage(error)}`);
			}
		} finally {
			if (this.run === run) {
				this.run = null;
				this.releaseAnchor();
				this.setStatus(RecordingStatus.Idle);
			}
		}
	}

	/**
	 * Transcribes the dictation and adds what it was charged for to the session
	 * total once, also when it was billed and then failed or was cancelled.
	 * @param audio - The dictated audio
	 * @param run - The run in flight, which may be cancelled meanwhile
	 * @returns The text to insert
	 */
	private async dictateCharged(
		audio: DictationAudio,
		run: CancellationSource,
	): Promise<string> {
		const charges: DictationCharge[] = [];

		try {
			const result = await this.deps.dictate(audio, {
				token: run.token,
				onCharge: (charge) => charges.push(charge),
				onProgress: (fraction, label) => {
					// A cancelled run has handed the state back; a late
					// stage of it must not take it again.
					if (this.run === run) {
						this.setStatus(RecordingStatus.Saving, {
							percent: fraction * 100,
							description: `Quick note: ${label}`,
						});
					}
				},
			});

			return result.text;
		} finally {
			// Each charge is the whole run so far, so the last one is the total.
			const charge = charges.at(-1);
			if (charge) {
				this.deps.costs.recordRun(
					charge.cost,
					charge.settings,
					charge.sentSeconds,
				);
			}
		}
	}

	/**
	 * Puts the text where the dictation was asked for, or on the clipboard
	 * when no note is left to take it, so a paid dictation is never lost for
	 * want of a cursor. Text that lands in a note other than the active one is
	 * named in a notice, because the user is looking somewhere else.
	 * @param text - The text to insert
	 * @param token - Cancellation for the run; a cancelled run inserts nothing
	 */
	private async deliver(
		text: string,
		token: CancellationToken,
	): Promise<void> {
		if (token.isCancelled()) {
			return;
		}
		if (text === '') {
			new Notice('Nothing was recognized in the quick note.');
			return;
		}
		const { app } = this.deps;
		const anchor = this.anchor;
		this.anchor = null;
		const notePath = anchor
			? await anchor.insert(app, text)
			: insertTextAtCursor(app, text);
		if (notePath !== null) {
			const active = app.workspace.getActiveViewOfType(MarkdownView);
			if (active?.file?.path !== notePath) {
				new Notice(`Quick note inserted into ${notePath}.`);
			}
			return;
		}
		// An anchor that took nothing means its note was deleted, which other
		// open notes would make "no note is open" a false thing to say.
		const reason = anchor
			? `Quick note: ${anchor.notePath} no longer exists`
			: 'No note is being edited to take the quick note';
		try {
			await navigator.clipboard.writeText(text);
		} catch (error) {
			// The clipboard refuses a window without focus, and some mobile
			// webviews refuse it outright. The text is the last copy of a paid
			// dictation, so it is put in front of the user rather than lost.
			console.warn(
				`${PLUGIN_LOG_PREFIX} Quick note could not reach the clipboard:`,
				error,
			);
			new Notice(
				`${reason}, and the clipboard refused it. The text: ${text}`,
				0,
			);
			return;
		}
		new Notice(`${reason}, so its text was copied to the clipboard.`);
	}

	/** Drops the anchor of a dictation that ends without inserting. */
	private releaseAnchor(): void {
		this.anchor?.release();
		this.anchor = null;
	}

	/**
	 * Records the state and tells the surfaces that show it.
	 * @param status - The new state
	 * @param progress - The processing stage, while the dictation is processed
	 */
	private setStatus(status: RecordingStatus, progress?: SaveProgress): void {
		this.status = status;
		this.deps.onStatusChange(status, progress);
	}
}
