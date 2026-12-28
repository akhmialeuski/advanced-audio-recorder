/**
 * One recording's transcription run, whichever surface started it: the
 * dialog, the queue or the command line. The pipeline in runTranscription
 * turns audio into written transcripts; this is the policy around it that
 * every surface owes the user alike. An engine this device cannot run is
 * refused before anything is read, what the engine billed reaches the session
 * total even when the run fails after it, the chapters the settings ask for
 * follow a finished run, and the run ends in one typed outcome instead of an
 * exception each surface has to interpret on its own.
 * @module transcription/RecordingTranscriber
 */

import type { App, TFile } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { errorMessage } from '../errors';
import {
	autoChaptersAfterTranscribe,
	type AudioRecorderSettings,
} from '../settings/settingsSchema';
import { joinCancellations } from '../utils/cancellation';
import type { LlmCostSink } from './llm/llmStep';
import { unavailableEngineRefusal } from './providers/capabilities';
import type { SpeakerRecognizer } from './recognizedSpeakers';
import {
	transcribeFile,
	type TranscriptOutputSidecar,
} from './runTranscription';
import { formatUsd } from './costs';
import type { RunCostSink, SessionCostTracker } from './SessionCostTracker';
import {
	TranscriptionCancelledError,
	type CancellationToken,
	type TranscribeRunCost,
	type TranscribeRunResult,
} from './TranscriptionService';
import { effectiveTranscriptDestination } from './transcriptOutput';
import { writesTemplateNote } from './llmPostProcess';
import { type RoutedRun, routeRunTemplate } from './templateRouteRun';
import type { TermsAction } from './termsOffer';
import type { Transcript, TranscriptDestination } from './TranscriptTypes';

/**
 * The plugin's services a run writes into. Assembled once, so no surface can
 * start a run that forgets one of them: a run without the sidecar store
 * leaves outputs that survive no rename and parts that are never offered
 * again, and a run without the cost sink spends money the session total
 * never shows.
 */
export interface RecordingTranscriberServices {
	readonly app: App;
	/**
	 * Builds the button a finished run's notice offers for the terms its
	 * note template collected; without it, none is offered.
	 */
	readonly termsAction?: TermsAction | undefined;
	/** Re-applies stored speaker names and registers what a run wrote. */
	readonly sidecar: TranscriptOutputSidecar;
	/**
	 * Recognizes speakers by voice for the runs whose settings ask for it;
	 * without it, speakers keep the engine's labels.
	 */
	readonly recognizeSpeakers?: SpeakerRecognizer | undefined;
	/**
	 * The session total: the engine's run and the run's LLM steps alike are
	 * recorded into it, and a finished run reports what it has come to.
	 */
	readonly costs: RunCostSink &
		LlmCostSink &
		Pick<SessionCostTracker, 'totalUsd'>;
	/**
	 * Cancelled when the plugin unloads. It ends every run in flight and
	 * refuses later ones: a minimized run has no dialog to be cancelled from,
	 * and a dialog left open can still start one.
	 */
	readonly unloadToken?: CancellationToken | undefined;
	/**
	 * Generates chapters from a finished run's transcript under the run's own
	 * settings, which hold the guidance the run picked, ending the paid call
	 * when the signal aborts. Never rejects: every outcome is told to the
	 * user through notices.
	 */
	readonly generateChapters: (
		file: TFile,
		transcript: Transcript,
		settings: AudioRecorderSettings,
		notePath: string,
		signal?: AbortSignal,
	) => Promise<void>;
}

/** One run, as the surface that starts it describes it. */
export interface RecordingTranscriptionRequest {
	readonly file: TFile;
	/**
	 * The run's settings, taken once by the caller, so a control changed while
	 * the run is in flight cannot change it.
	 */
	readonly settings: AudioRecorderSettings;
	/** The note the transcript goes into and its links resolve in, '' for none. */
	readonly notePath: string;
	/**
	 * How long the recording is, for the estimate a run falls back to when the
	 * engine reported no usage to price. Read when the run is recorded rather
	 * than when it starts, because the dialog may still be measuring the
	 * recording when the run begins.
	 */
	readonly durationSeconds: () => number | null;
	/** The recording's bytes, when the caller has already read them. */
	readonly audioBytes?: ArrayBuffer | undefined;
	readonly token?: CancellationToken | undefined;
	readonly onProgress?:
		((fraction: number, label: string) => void) | undefined;
	/** The run's cost so far, after each part the engine finished. */
	readonly onCost?: ((cost: TranscribeRunCost) => void) | undefined;
	/**
	 * Whether the run's note template was picked for it, as the dialog does,
	 * rather than left for the note to call for.
	 */
	readonly templatePicked?: boolean | undefined;
}

/** How one run ended. */
export type TranscriptionRunOutcome =
	| {
			/** The transcript was written. */
			readonly status: 'done';
			/**
			 * The destination the run was given. With no note to write into,
			 * a run writes every destination as a file beside the recording.
			 */
			readonly destination: TranscriptDestination;
			/** The note it went into or links resolve in, '' for none. */
			readonly notePath: string;
			/** How many parts the engine failed on and left out. */
			readonly missingParts: number;
			/** What the session total recorded for the run, null for nothing. */
			readonly usd: number | null;
			/** What the session has spent, this run included. */
			readonly sessionTotalUsd: number;
			/**
			 * The chapters generated after the run, settled once they are
			 * written or have failed, null when the settings ask for none. A
			 * surface the user waits on leaves them to finish in the
			 * background; the queue waits for them, so its paid calls stay
			 * one at a time.
			 */
			readonly chapters: Promise<void> | null;
	  }
	| {
			/** The run was cancelled. */
			readonly status: 'cancelled';
			/** Set when the plugin's unload ended it rather than the user. */
			readonly unloaded?: true;
	  }
	| {
			/** The run could not start or failed. */
			readonly status: 'failed';
			/** What went wrong, in a sentence for the user. */
			readonly message: string;
	  };

/**
 * Runs a recording's transcription with the plugin's services.
 */
export class RecordingTranscriber {
	/**
	 * @param services - What every run writes into
	 */
	constructor(private readonly services: RecordingTranscriberServices) {}

	/**
	 * Transcribes one recording and writes what the settings ask for. Never
	 * throws: every way a run can end is an outcome.
	 * @param request - The run
	 * @returns How it ended
	 */
	async transcribe(
		request: RecordingTranscriptionRequest,
	): Promise<TranscriptionRunOutcome> {
		if (this.services.unloadToken?.isCancelled()) {
			return this.cancelled();
		}

		const { token, detach } = joinCancellations(
			request.token,
			this.services.unloadToken,
		);
		try {
			return await this.run(request, token);
		} finally {
			detach();
		}
	}

	/** A cancelled run's outcome, telling the unload from the user. */
	private cancelled(): TranscriptionRunOutcome {
		return this.services.unloadToken?.isCancelled()
			? { status: 'cancelled', unloaded: true }
			: { status: 'cancelled' };
	}

	/**
	 * Transcribes one recording under the run's joined cancellation.
	 * @param request - The run
	 * @param token - Cancelled by the surface that started it or the unload
	 * @returns How it ended
	 */
	private async run(
		request: RecordingTranscriptionRequest,
		token: CancellationToken,
	): Promise<TranscriptionRunOutcome> {
		const { file } = request;

		// With no note to insert into, the note alone can only fall back to a
		// file after an insert that was bound to fail, and the notice would
		// blame the user for it.
		const routed = this.routed(request);
		const settings: AudioRecorderSettings = {
			...routed.settings,
			transcriptDestination: effectiveTranscriptDestination(
				request.settings.transcriptDestination,
				request.notePath !== '',
				writesTemplateNote(request.settings),
			),
		};

		const refusal = unavailableEngineRefusal(
			settings.transcriptionProvider,
		);
		if (refusal) {
			return { status: 'failed', message: refusal };
		}

		// The last cumulative cost the run reported, kept so a run the engine
		// already billed is still counted when it fails afterwards: a
		// transcript write refused by a read-only vault, or a cancel after
		// some parts had come back.
		let lastCost: TranscribeRunCost | null = null;
		let result: TranscribeRunResult;

		try {
			result = await transcribeFile(
				this.services.app,
				() => settings,
				file,
				{
					notePathForLinks: request.notePath,
					token,
					sidecar: this.services.sidecar,
					recognizeSpeakers: this.services.recognizeSpeakers,
					termsAction: this.services.termsAction,
					audioBytes: request.audioBytes,
					onProgress: request.onProgress,
					onCost: (cost) => {
						lastCost = cost;
						request.onCost?.(cost);
					},
				},
				// The run's LLM steps (context agents, post-processing) bill the
				// LLM provider, which reports no usage, so they report their
				// estimated cost to the same session total as they happen.
				{ costSink: this.services.costs },
			);
		} catch (error) {
			if (lastCost) {
				this.record(lastCost, request);
			}
			if (error instanceof TranscriptionCancelledError) {
				return this.cancelled();
			}
			console.warn(
				`${PLUGIN_LOG_PREFIX} Transcription of ${file.path} failed:`,
				error,
			);
			return { status: 'failed', message: errorMessage(error) };
		}

		const usd = this.record(result.cost, request);
		// Where the note is now: a note template's Templater commands may
		// have renamed or moved it.
		const { notePath } = result;

		// Only a template that wrote the note is named: the template step
		// keeps the raw transcript when it fails, and says so itself.
		if (result.noteTemplate !== undefined) {
			routed.announce();
		}

		// Started on the fresh in-memory transcript and handed back rather
		// than awaited: the chapters report their own progress and errors
		// through notices. The surface's cancellation still reaches the paid
		// call, and the chapter service answers to the unload itself.
		const chapters = autoChaptersAfterTranscribe(settings)
			? this.services.generateChapters(
					file,
					result.transcript,
					settings,
					notePath,
					request.token?.signal,
				)
			: null;

		return {
			status: 'done',
			destination: settings.transcriptDestination,
			notePath,
			missingParts: result.missingParts.length,
			usd,
			sessionTotalUsd: this.services.costs.totalUsd(),
			chapters,
		};
	}

	/**
	 * The run's settings with the template its note calls for, unless one
	 * was picked for it.
	 * @param request - The run
	 */
	private routed(request: RecordingTranscriptionRequest): RoutedRun {
		return request.templatePicked === true
			? { settings: request.settings, announce: () => undefined }
			: routeRunTemplate(
					this.services.app,
					request.settings,
					request.notePath,
				);
	}

	/**
	 * Adds what the engine reported to the session total. The run's LLM steps
	 * have reported themselves already, so adding them here would count them
	 * twice. Which runs are counted and at what figure is the cost sink's
	 * rule, the same one the top-up of failed parts follows.
	 * @param cost - What the engine reported
	 * @param request - The run, for its settings and length
	 * @returns The USD recorded, or null when the run is not counted
	 */
	private record(
		cost: TranscribeRunCost,
		request: RecordingTranscriptionRequest,
	): number | null {
		return this.services.costs.recordRun(
			cost,
			request.settings,
			request.durationSeconds(),
		);
	}
}

/**
 * Whether the plugin's unload ended a run, rather than the user or a failure.
 * @param outcome - How the run ended
 */
export function endedByUnload(outcome: TranscriptionRunOutcome): boolean {
	return outcome.status === 'cancelled' && outcome.unloaded === true;
}

/**
 * What the user is told in the app about how a run ended, the same from every
 * surface that runs one where the user waits on it: what a finished run cost,
 * or that it was cancelled or failed. A finished run the session total did not
 * count says nothing here, because the transcript notice already said where it
 * went.
 * @param outcome - How the run ended
 * @returns The notice, or null for none
 */
export function runOutcomeNotice(
	outcome: TranscriptionRunOutcome,
): string | null {
	switch (outcome.status) {
		case 'done':
			return outcome.usd === null
				? null
				: `Transcription cost ~${formatUsd(outcome.usd)} (session total ~${formatUsd(outcome.sessionTotalUsd)}).`;
		case 'cancelled':
			return 'Transcription cancelled.';
		default:
			return `Transcription failed: ${outcome.message}`;
	}
}
