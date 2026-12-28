/**
 * Orchestrates transcription: read the audio, prepare provider-ready
 * payloads (either the original container untouched when the provider
 * accepts it and it fits the limit, or a decoded 16 kHz mono WAV split
 * into upload-sized chunks), transcribe each payload through the configured
 * provider, stitch the results back onto the original timeline, render
 * Markdown (with clickable timecode links), and optionally post-process
 * with an LLM. LLM post-processing is best-effort: a failure falls back to
 * the raw transcript rather than discarding the completed work. What the text
 * goes through is `TranscriptTextPass`, and a dictation for a quick note is
 * `DictationRunner`, over the same preparation and parts.
 * @module transcription/TranscriptionService
 */

import { Notice } from 'obsidian';
import type { App, TFile } from 'obsidian';
import { TRANSCRIBE_CHUNK_PROGRESS_CEILING } from '../constants';
import {
	type ProfileNotesRead,
	readProfileNotes,
} from '../settings/ProfileNoteStore';
import {
	PROMPT_KIND_OF_TASK,
	resolveRunParticipants,
} from '../settings/profileResolution';
import { ProfileKindId, selectedProfileId } from '../settings/profiles';
import { ProfileTextSource } from '../settings/ProfileTextSource';
import {
	advancedTwoPassEnabled,
	recognizesSpeakersOnTranscribe,
} from '../settings/settingsSchema';
import type {
	AudioRecorderSettings,
	LlmProviderId,
	TranscriptionProviderId,
} from '../settings/settingsSchema';
import { probeDurationSeconds } from '../utils/AudioFileAnalyzer';
import { NEVER_CANCELLED, type CancellationToken } from '../utils/cancellation';
import {
	advancedBiasUnsupportedReason,
	advancedTwoPassWillRun,
} from './advanced/advancedBias';
import {
	AdvancedTwoPassRunner,
	reportAdvancedSkip,
} from './advanced/AdvancedTwoPassRunner';
import {
	audioContainerFromExtension,
	needsKnownDuration,
	type PreparedPayload,
} from './audioPrep';
import {
	type DictateOptions,
	type DictationAudio,
	DictationRunner,
} from './DictationRunner';
import { createLlmProvider, createTranscriptionProvider } from './factories';
import type { LlmProvider } from './llm/LlmProvider';
import type { LlmCostSink } from './llm/llmStep';
import { writesTemplateNote } from './llmPostProcess';
import type { PartFailure, RecordingRange } from './partFailure';
import {
	effectiveDiarize,
	undeliveredDiarizationNotice,
} from './providers/capabilities';
import { billedRunFeatures } from './providers/engines';
import type {
	TranscribeOptions,
	TranscriptionProvider,
} from './providers/TranscriptionProvider';
import {
	throwIfRunCancelled,
	TranscriptionCancelledError,
} from './runCancellation';
import {
	openLedger,
	type RunLedger,
	type RunProgress,
	sentSeconds,
	stitchFirstPass,
	transcribePass,
	type TranscribeRunCost,
} from './runPasses';
import {
	recognizeRunSpeakers,
	type SpeakerRecognizer,
} from './recognizedSpeakers';
import {
	isRestrictedRun,
	prepareParts,
	requestOptions,
	selectRanges,
} from './runRequest';
import {
	applyStoredSpeakerNames,
	type TranscriptionSidecarAccess,
} from './storedSpeakerNames';
import { templatePartProfiles, withTemplateProfileNotes } from './templatePass';
import type { TemplatePassEngine } from './templatePassSetup';
import { stripSpeakers } from './transcriptModel';
import { type TranscriptText, TranscriptTextPass } from './TranscriptTextPass';
import type { Transcript } from './TranscriptTypes';

// Cancellation belongs to every long job, not to transcription alone, so it
// lives in utils and is re-exported here for the callers that already reach
// for it through the service.
export { NEVER_CANCELLED, TranscriptionCancelledError, type CancellationToken };
// What a run is given and gives back is part of the service, wherever the
// module that works on it lives.
export type { TranscribeRunCost, TranscriptionSidecarAccess };

/** Options for a transcription run. */
export interface TranscribeRunOptions {
	/** Source note path used to generate relative timecode links. */
	notePathForLinks: string;
	/** Progress callback: fraction 0..1 and a short stage label. */
	onProgress?: RunProgress | undefined;
	/**
	 * Running-cost callback, invoked after each completed part with the
	 * cumulative cost so far, so a long multi-part run can show spending
	 * live rather than only at the end.
	 */
	onCost?: ((cost: TranscribeRunCost) => void) | undefined;
	/**
	 * Pre-read audio bytes to transcribe. When the caller already holds the
	 * file's bytes - the dialog reads them to probe the duration for the cost
	 * estimate - passing them here avoids reading the whole file a second
	 * time. Omitted, the service reads the file itself.
	 *
	 * Handed over rather than lent: a recording the engine cannot read as it
	 * stands is decoded from this very buffer, and the browser's decoder leaves
	 * it detached, so the caller does not read it again after the run starts.
	 */
	audioBytes?: ArrayBuffer | undefined;
	/** Cancellation token. */
	token?: CancellationToken | undefined;
	/**
	 * Recording sidecar access for speaker-name continuity: stored names are
	 * re-applied to a fresh diarized transcript and the roster is refreshed.
	 * Absent, the run is stateless and its speakers keep the engine labels.
	 */
	sidecar?: TranscriptionSidecarAccess | undefined;
	/**
	 * Recognizes speakers by voice. Asked only when the settings want it,
	 * and only with a sidecar, which keeps the names it finds.
	 */
	recognizeSpeakers?: SpeakerRecognizer | undefined;
	/**
	 * Stretches of the recording to transcribe, when the run is asked for
	 * some of it rather than all of it. Every prepared part outside them is
	 * dropped, so a retry of the parts that failed sends exactly those and is
	 * billed for exactly those.
	 *
	 * Omitted for an ordinary run, which transcribes the whole recording.
	 */
	onlyRanges?: readonly RecordingRange[];
	/**
	 * Skips the LLM cleanup, custom, and translation pass.
	 *
	 * For a caller that wants the segments and throws the rendered document
	 * away, which is what a top-up of the parts that failed does. The pass
	 * rewrites `markdown` and builds `translation`, neither of which such a
	 * caller reads, so running it spends real money on a paid API for an
	 * answer nothing receives - and spends it on a partial transcript, whose
	 * cleanup would be wrong for the whole document anyway.
	 *
	 * Omitted for an ordinary run, which writes what the pass produces.
	 */
	skipPostProcessing?: boolean | undefined;
}

/** Result of a transcription run. */
export interface TranscribeRunResult extends TranscriptText {
	transcript: Transcript;
	/** Cost of the run, from provider-reported usage. */
	cost: TranscribeRunCost;
	/**
	 * The parts this run could not transcribe, with the bounds that let them
	 * be asked for again. Empty when the run came back whole.
	 */
	missingParts: PartFailure[];
	/**
	 * Seconds of audio this run sent, which is what it was billed for and
	 * what sizes the estimate when the provider reports no usage. Null when a
	 * part carried no measured bounds; see {@link sentSeconds}.
	 */
	sentSeconds: number | null;
}

/**
 * Provider factories the service depends on. Injectable so tests can supply
 * deterministic providers; defaults build the real providers from settings.
 */
export interface TranscriptionServiceDeps {
	/**
	 * Where the run reports the estimated cost of each LLM call it makes (the
	 * post-processing pass and the advanced context agents). Absent, the run
	 * still works and simply accounts nothing.
	 */
	costSink?: LlmCostSink | undefined;
	/** Builds the transcription provider from settings. */
	createProvider?: (settings: AudioRecorderSettings) => TranscriptionProvider;
	/** Builds the LLM provider for the engine a job names. */
	createLlm?: (
		settings: AudioRecorderSettings,
		vendorId: LlmProviderId,
	) => LlmProvider;
	/**
	 * Reads how long a recording is without decoding it, or null when
	 * neither its container nor the browser could say. Asked only for an
	 * engine that plans its parts from the length instead of decoding.
	 */
	readDurationSeconds?: (file: TFile) => Promise<number | null>;
}

/**
 * Tells the user when an endpoint they declared as diarizing answered a
 * diarized run without a single speaker label. That is the one sign the
 * declaration is wrong, so it is named rather than passed off as a transcript
 * without speakers. The rule itself lives with the capability it is about.
 * @param id - The run's transcription engine id
 * @param run - What the run asked for and the speakers it came back with
 */
function reportUndeliveredDiarization(
	id: TranscriptionProviderId,
	run: Parameters<typeof undeliveredDiarizationNotice>[1],
): void {
	const notice = undeliveredDiarizationNotice(id, run);
	if (notice) {
		new Notice(notice);
	}
}

/**
 * Binds a provider to the run it serves, so that an `await using` releases
 * what the provider kept for the run's parts when the run ends, however it
 * ended. A provider that keeps nothing has nothing to release.
 * @param provider - The run's provider
 * @returns The provider, released with the scope it is bound in
 */
function releasedWithRun(
	provider: TranscriptionProvider,
): { provider: TranscriptionProvider } & AsyncDisposable {
	return {
		provider,
		[Symbol.asyncDispose]: async () => {
			await provider.dispose?.();
		},
	};
}

/** One run over a recording, as it was decided before its audio is read. */
interface RecordingRun {
	readonly file: TFile;
	readonly options: TranscribeRunOptions;
	/** One snapshot of the settings for the whole run. */
	readonly settings: AudioRecorderSettings;
	/** Ids of the profiles whose note could not be read. */
	readonly unread: ReadonlySet<string>;
	readonly provider: TranscriptionProvider;
	readonly token: CancellationToken;
	/**
	 * One gate for the whole run: a stale "on" left from a diarizing engine is
	 * ignored and a non-diarizing engine never sends a field it would silently
	 * drop. The same value decides both whether to request speaker labels and
	 * whether to strip any the provider returned, so the request-time and
	 * output-time decisions can never diverge.
	 */
	readonly diarize: boolean;
	readonly transcribeOptions: TranscribeOptions;
	readonly dictionaryTerms: string[];
	/**
	 * One decision for whether the post-processing pass runs, read by the pass
	 * and by the warning about the prompt it would send.
	 */
	readonly postProcessing: boolean;
}

/**
 * Decides what a run asks for.
 * @param file - The recording
 * @param options - Run options
 * @param read - The settings with the profile notes read into them
 * @param provider - The engine of the run
 */
function planRun(
	file: TFile,
	options: TranscribeRunOptions,
	read: ProfileNotesRead,
	provider: TranscriptionProvider,
): RecordingRun {
	const { settings, unread } = read;
	const token = options.token ?? NEVER_CANCELLED;
	const diarize = effectiveDiarize(
		settings.transcriptionProvider,
		settings.transcriptionDiarize,
		settings,
	);

	return {
		file,
		options,
		settings,
		unread,
		provider,
		token,
		diarize,
		...requestOptions(settings, token, {
			diarize,
			wordTimestamps: settings.transcriptionWordTimestamps,
			translateToEnglish: settings.transcriptionTranslateToEnglish,
		}),
		postProcessing:
			settings.llmPostProcessEnabled && !options.skipPostProcessing,
	};
}

/**
 * Runs the full transcription pipeline for an audio file.
 */
export class TranscriptionService {
	private readonly createProvider: (
		settings: AudioRecorderSettings,
	) => TranscriptionProvider;
	/** Builds the LLM a step calls, and counts what it spends. */
	private readonly engine: TemplatePassEngine;
	private readonly dictations: DictationRunner;
	private readonly readDurationSeconds: (
		file: TFile,
	) => Promise<number | null>;

	constructor(
		private readonly app: App,
		private getSettings: () => AudioRecorderSettings,
		deps: TranscriptionServiceDeps = {},
	) {
		this.createProvider =
			deps.createProvider ?? createTranscriptionProvider;
		this.engine = {
			createLlm: deps.createLlm ?? createLlmProvider,
			costSink: deps.costSink,
		};

		this.dictations = new DictationRunner(app, getSettings, {
			createProvider: this.createProvider,
			...this.engine,
		});
		this.readDurationSeconds =
			deps.readDurationSeconds ??
			((file) => probeDurationSeconds(app, file));
	}

	/**
	 * Transcribes an audio file and returns the transcript and Markdown.
	 * @param file - Audio file to transcribe
	 * @param options - Run options
	 */
	async run(
		file: TFile,
		options: TranscribeRunOptions,
	): Promise<TranscribeRunResult> {
		// The glossary, the roster, and the prompt a profile keeps in a note are
		// read now, so the run applies the note as it stands when it starts.
		const read = await this.readRunProfiles();

		// Whatever the provider kept for the run's parts, such as a recording
		// uploaded once, goes with the run however it ended.
		await using lent = releasedWithRun(this.createProvider(read.settings));

		const run = planRun(file, options, read, lent.provider);
		this.reportLostNotes(run);

		const { payloads, ledger } = await this.prepareLedger(run);
		const { working, missingParts } = await this.transcribeParts(
			run,
			ledger,
		);
		const transcript = await this.settleSpeakers(run, working);

		const text = await new TranscriptTextPass({
			app: this.app,
			read,
			recording: file,
			notePath: options.notePathForLinks,
			transcript,
			missingParts,
			postProcessing: run.postProcessing,
			token: run.token,
			onProgress: options.onProgress,
			engine: this.engine,
		}).run();

		options.onProgress?.(1, 'Done');
		return {
			...text,
			transcript,
			cost: ledger.context.runCost(),
			missingParts,
			sentSeconds: sentSeconds(payloads),
		};
	}

	/**
	 * Reads the recording, cuts it into the parts this run sends, and opens
	 * the ledger they are recorded and priced in.
	 * @param run - The run
	 * @throws When the run was cancelled while the audio was being prepared
	 */
	private async prepareLedger(
		run: RecordingRun,
	): Promise<{ payloads: readonly PreparedPayload[]; ledger: RunLedger }> {
		const { file, options, settings, provider, token } = run;
		options.onProgress?.(0, 'Preparing audio...');
		const bytes =
			options.audioBytes ?? (await this.app.vault.readBinary(file));

		const prepared = await prepareParts(
			{ bytes, fileName: file.name, extension: file.extension },
			settings,
			provider,
			run.transcribeOptions.diarize,
			await this.knownDurationSeconds(provider, file),
		);

		throwIfRunCancelled(token);

		const payloads = selectRanges(prepared.payloads, options.onlyRanges);

		const ledger = openLedger(
			{
				settings,
				provider,
				token,
				onProgress: options.onProgress,
				onCost: options.onCost,
			},
			prepared.payloads,
			payloads,
			billedRunFeatures(settings, {
				diarize: run.diarize,
				twoPass: advancedTwoPassWillRun(settings),
				dictionaryTerms: run.dictionaryTerms,
			}),
		);

		return { payloads, ledger };
	}

	/**
	 * Transcribes every part, twice when the advanced mode is on.
	 * @param run - The run
	 * @param ledger - Where the passes record what came back
	 * @returns The transcript to go on with, and the parts it lacks
	 * @throws When every part failed, or when the run was cancelled
	 */
	private async transcribeParts(
		run: RecordingRun,
		ledger: RunLedger,
	): Promise<{ working: Transcript; missingParts: PartFailure[] }> {
		const { settings, token, file } = run;
		// The advanced mode transcribes everything twice, so it splits the
		// chunk progress band between the passes; the normal path keeps the
		// whole band for its single pass. Two-pass needs both the advanced
		// settings master switch and its own toggle (the toggle lives under the
		// master), AND an engine that can carry a bias - a non-biasing engine
		// degrades to one plain pass. Decide it once here, capability-gated, so
		// the progress band is only split when the second pass will actually run
		// (otherwise the band's upper half would stay unfilled).
		const advancedRequested = advancedTwoPassEnabled(settings);

		const unsupportedReason = advancedRequested
			? advancedBiasUnsupportedReason(
					settings.transcriptionProvider,
					settings.deepgramModel,
				)
			: null;

		const firstPassCeiling =
			advancedRequested && unsupportedReason === null
				? TRANSCRIBE_CHUNK_PROGRESS_CEILING / 2
				: TRANSCRIBE_CHUNK_PROGRESS_CEILING;

		await transcribePass(ledger.context, {
			options: run.transcribeOptions,
			results: ledger.results,
			failed: ledger.failedParts,
			progressBase: 0,
			progressSpan: firstPassCeiling,
			verb: 'Transcribing',
		});

		const working = stitchFirstPass(ledger, token, file.path);
		const first = { working, missingParts: ledger.failedParts };

		return advancedRequested
			? this.improve(run, ledger, first, {
					unsupportedReason,
					firstPassCeiling,
				})
			: first;
	}

	/**
	 * Advanced two-pass mode: LLM agents mine the first pass's draft for domain
	 * context, and the same audio is decoded again with that context as a bias.
	 * The scenario answers with a value instead of reaching in here, which is
	 * what makes its safety rule structural: the first pass's transcript stands
	 * until an improved result replaces it, so the mode can never lose a
	 * completed (and paid) transcription.
	 * @param run - The run
	 * @param ledger - Where both passes record what came back
	 * @param first - What the first pass came to
	 * @param plan - Why the engine cannot carry a bias, when it cannot, and the
	 *   progress the first pass reached
	 */
	private async improve(
		run: RecordingRun,
		ledger: RunLedger,
		first: { working: Transcript; missingParts: PartFailure[] },
		plan: { unsupportedReason: string | null; firstPassCeiling: number },
	): Promise<{ working: Transcript; missingParts: PartFailure[] }> {
		const outcome = await new AdvancedTwoPassRunner({
			settings: run.settings,
			baseline: first.working,
			baselineResults: ledger.results,
			transcribeOptions: run.transcribeOptions,
			engineId: run.provider.id,
			sourcePath: run.file.path,
			secondPassResults: ledger.secondPassResults,
			progressBase: plan.firstPassCeiling,
			progressSpan:
				TRANSCRIBE_CHUNK_PROGRESS_CEILING - plan.firstPassCeiling,
			onProgress: run.options.onProgress,
			// The pass function and the ledger of the first pass, so the two
			// passes cannot drift apart in how they label parts, salvage
			// failures, or bill.
			transcribePass: (plan) => transcribePass(ledger.context, plan),
			...this.engine,
			token: run.token,
			unsupportedReason: plan.unsupportedReason,
		}).run();

		if (outcome.status === 'improved') {
			// An adopted pass is one that succeeded on every part, so it clears
			// whatever the first pass lost along with it.
			return { working: outcome.transcript, missingParts: [] };
		}

		reportAdvancedSkip(outcome);
		return first;
	}

	/**
	 * Settles who speaks in the transcript: drops labels nobody asked for, or
	 * applies the names the user gave to the ones that were.
	 * @param run - The run
	 * @param working - The transcript as the engine labelled it
	 */
	private async settleSpeakers(
		run: RecordingRun,
		working: Transcript,
	): Promise<Transcript> {
		const { settings, options, diarize } = run;
		// Without effective diarization there are no speakers; drop any the
		// provider returned so no output path (note Markdown, sidecar file, or
		// JSON) shows a label the user did not ask for. Doing it once here, on
		// the canonical transcript, keeps every consumer consistent rather than
		// gating each renderer separately.
		const canonical = diarize ? working : stripSpeakers(working);

		reportUndeliveredDiarization(settings.transcriptionProvider, {
			diarize,
			translated: run.transcribeOptions.translateToEnglish === true,
			speakers: canonical.speakers,
			segmentCount: canonical.segments.length,
		});

		if (!diarize) {
			return canonical;
		}

		// A diarized re-transcription re-applies the names the user assigned
		// earlier (stored in the recording's sidecar) and refreshes the stored
		// roster, so renamed speakers survive a re-run without user action.
		return applyStoredSpeakerNames(
			options.sidecar ?? null,
			run.file.path,
			canonical,
			{
				// The run's participant profile travels with the roster into the
				// recording's sidecar, so the rename dialog can suggest this
				// meeting's people without the user re-picking a profile.
				participants: {
					names: resolveRunParticipants(settings),
					profileId: selectedProfileId(
						settings,
						ProfileKindId.Participants,
					),
				},
				wholeRecording: !isRestrictedRun(options.onlyRanges),
				recognized: await this.recognizedNames(run, canonical),
			},
		);
	}

	/**
	 * Listens to the speakers when the settings ask for it. A restricted run
	 * is not listened to: it holds only stretches of the recording, and the
	 * run it completes has named the speakers already.
	 * @param run - The run
	 * @param transcript - The transcript as the engine labelled it
	 * @returns The names by label, null when nobody was listened to
	 */
	private async recognizedNames(
		{ file, options, settings, token }: RecordingRun,
		transcript: Transcript,
	): Promise<ReadonlyMap<string, string> | null> {
		const { sidecar, recognizeSpeakers: recognize } = options;
		return sidecar &&
			recognize &&
			recognizesSpeakersOnTranscribe(settings) &&
			!isRestrictedRun(options.onlyRanges)
			? recognizeRunSpeakers(transcript, {
					file,
					sidecar,
					recognize,
					token,
					onProgress: options.onProgress,
				})
			: null;
	}

	/**
	 * Transcribes dictated audio into the text a quick note inserts.
	 * @param audio - The dictated audio, held in memory
	 * @param options - Progress, cancellation, and where the charge is told
	 * @returns The text to insert
	 */
	async dictate(
		audio: DictationAudio,
		options: DictateOptions,
	): Promise<string> {
		return this.dictations.run(audio, options);
	}

	/**
	 * The recording's length, for an engine whose preparation starts from it.
	 *
	 * Read only when it will be used: the engine cuts its parts out of the
	 * file it is sent once, or takes a file whole only when it is known to be
	 * within its cap, and it reads the file's container as it stands.
	 * Any other run measures the recording by decoding it, or never needs its
	 * length at all. The read is the cheap one, the container's headers and
	 * then the browser, and never a decode. A read that fails leaves the
	 * length unknown, which sends the recording down the decode path.
	 * @param provider - The engine of the run
	 * @param file - The recording's file
	 * @returns The length in seconds, or undefined when it is not known
	 */
	private async knownDurationSeconds(
		provider: TranscriptionProvider,
		file: TFile,
	): Promise<number | undefined> {
		const { capabilities } = provider;
		if (
			!needsKnownDuration(capabilities) ||
			!capabilities.originalContainers.accepts(
				audioContainerFromExtension(file.extension),
			)
		) {
			return undefined;
		}

		try {
			return (await this.readDurationSeconds(file)) ?? undefined;
		} catch {
			return undefined;
		}
	}

	/**
	 * Tells the user about the notes of the profiles this run reads that are
	 * gone or could not be read, which leaves a profile on the text last read
	 * from its note rather than on nothing. The run names only what it reads,
	 * by the gates that decide it reads it: terms resolved at all, speakers
	 * labelled, a pass that runs, and the prompt profiles the parts of a note
	 * template name.
	 * @param run - The run
	 */
	private reportLostNotes(run: RecordingRun): void {
		const { settings, postProcessing } = run;
		const kinds: ProfileKindId[] = [];

		if (run.dictionaryTerms.length > 0) {
			kinds.push(ProfileKindId.Dictionary);
		}
		if (run.diarize) {
			kinds.push(ProfileKindId.Participants);
		}
		if (postProcessing) {
			kinds.push(PROMPT_KIND_OF_TASK[settings.llmPostProcessTask]);
		}

		const notice = new ProfileTextSource(
			this.app.vault,
			run.unread,
		).lostNotesNotice(
			settings,
			kinds,
			postProcessing && writesTemplateNote(settings)
				? templatePartProfiles(settings)
				: [],
		);
		if (notice) {
			new Notice(notice);
		}
	}

	/**
	 * The settings a run applies, with the note of every profile it may use
	 * read now: the selected ones, and for a note template the prompt
	 * profiles its parts name, which only the template itself says.
	 */
	private async readRunProfiles(): Promise<ProfileNotesRead> {
		const read = await readProfileNotes(this.app, this.getSettings());
		// Only a run that builds the note from the template reads the
		// profiles its parts name; the template stays selected for other tasks.
		return writesTemplateNote(read.settings)
			? withTemplateProfileNotes(this.app, read)
			: read;
	}
}
