/**
 * Transcribes dictated audio into the text a quick note inserts.
 *
 * The engine is the one quick notes pick, which need not be the one recordings
 * are transcribed with. The parts a long dictation is split into, the retries,
 * the dictionary and the cost accounting are the ones a recording run uses,
 * and none of what a recording run adds for a document is: no speakers, no
 * word timings, no advanced second pass, no Markdown and no transcript
 * post-processing. A dictation is one person's text for the cursor, and the
 * quick note profile is the only rewrite it gets: in the transcription request
 * itself when the engine can rewrite there, and as a second request to the
 * quick note LLM otherwise.
 * @module transcription/DictationRunner
 */

import { Notice } from 'obsidian';
import type { App } from 'obsidian';
import {
	PLUGIN_LOG_PREFIX,
	TRANSCRIBE_CHUNK_PROGRESS_CEILING,
} from '../constants';
import { sameEngine, vendorMaxTokens } from '../providers/providers';
import { readProfileNotes } from '../settings/ProfileNoteStore';
import { resolveQuickNotePrompt } from '../settings/profileResolution';
import { ProfileKindId } from '../settings/profiles';
import { ProfileTextSource } from '../settings/ProfileTextSource';
import { quickNoteTranscriptionSettings } from '../settings/settingsSchema';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { NEVER_CANCELLED, type CancellationToken } from '../utils/cancellation';
import type { PreparedPayload } from './audioPrep';
import { openLlmStage } from './llm/llmStage';
import { runLlmStep } from './llm/llmStep';
import { jobVendorId, LlmJobId } from './llm/vendors';
import {
	buildPostProcessPrompt,
	LlmTask,
	quickNoteFailureNotice,
} from './llmPostProcess';
import { missingPartsWarning } from './partFailure';
import { billedRunFeatures } from './providers/engines';
import type {
	TranscribeOptions,
	TranscriptionProvider,
} from './providers/TranscriptionProvider';
import { rethrowIfRunCancelled, throwIfRunCancelled } from './runCancellation';
import {
	openLedger,
	type RunLedger,
	type RunProgress,
	sentSeconds,
	stitchFirstPass,
	transcribePass,
	type TranscribeRunCost,
} from './runPasses';
import { prepareParts, requestOptions } from './runRequest';
import type { TemplatePassEngine } from './templatePassSetup';
import { plainText } from './transcriptModel';

/** Audio held in memory, with no file in the vault behind it. */
export interface DictationAudio {
	/**
	 * The recorded container bytes, handed over to the run the way
	 * `TranscribeRunOptions.audioBytes` are.
	 */
	readonly bytes: ArrayBuffer;
	/** Container the bytes are in, as a file extension without the dot. */
	readonly extension: string;
}

/** What a dictation was charged for, with what prices it. */
export interface DictationCharge {
	/** Cost of the transcription, from provider-reported usage. */
	readonly cost: TranscribeRunCost;
	/** Seconds of audio sent; see {@link sentSeconds}. */
	readonly sentSeconds: number | null;
	/** The settings the run used, for pricing what it recorded. */
	readonly settings: AudioRecorderSettings;
}

/** Options for a dictation run. */
export interface DictateOptions {
	/** Progress callback: fraction 0..1 and a short stage label. */
	onProgress?: RunProgress | undefined;
	/**
	 * Told the charge so far as the run is billed, so a dictation that fails
	 * or is cancelled afterwards is still counted.
	 */
	onCharge?: ((charge: DictationCharge) => void) | undefined;
	/** Cancellation token. */
	token?: CancellationToken | undefined;
}

/** Result of a dictation run. */
export interface DictationResult extends DictationCharge {
	/** The text to insert: rewritten by the quick note profile, or as heard. */
	readonly text: string;
}

/** File name a dictation is uploaded under, before its extension. */
const DICTATION_FILE_STEM = 'quick-note';

/** How a dictation reaches its engines, and where spending is counted. */
export interface DictationEngines extends TemplatePassEngine {
	readonly createProvider: (
		settings: AudioRecorderSettings,
	) => TranscriptionProvider;
}

/** One dictation, as it was decided before its audio is read. */
interface DictationPlan {
	/**
	 * One snapshot for the whole run, and the one the result hands back, so
	 * the engine called, its limits and the price recorded for it all name the
	 * quick note transcription engine.
	 */
	readonly settings: AudioRecorderSettings;
	readonly provider: TranscriptionProvider;
	readonly token: CancellationToken;
	readonly onProgress: RunProgress | undefined;
	readonly onCharge: DictateOptions['onCharge'];
	readonly transcribeOptions: TranscribeOptions;
	readonly dictionaryTerms: string[];
	/** The quick note profile's instruction; '' for none. */
	readonly instruction: string;
}

/**
 * What a dictation was charged for so far, or in the end.
 * @param plan - The dictation
 * @param payloads - Its parts
 * @param cost - What the engine billed for them
 */
function chargeOf(
	plan: DictationPlan,
	payloads: readonly PreparedPayload[],
	cost: TranscribeRunCost,
): DictationCharge {
	return {
		cost,
		sentSeconds: sentSeconds(payloads),
		settings: plan.settings,
	};
}

/** Runs dictations; see the module comment. */
export class DictationRunner {
	/**
	 * @param app - The app, whose vault holds the notes of the profiles
	 * @param getSettings - The settings as they stand when a dictation starts
	 * @param deps - How a dictation reaches its engines
	 */
	constructor(
		private readonly app: App,
		private readonly getSettings: () => AudioRecorderSettings,
		private readonly deps: DictationEngines,
	) {}

	/**
	 * Transcribes one dictation.
	 * @param audio - The dictated audio, held in memory
	 * @param options - Progress and cancellation
	 * @returns The text to insert and what producing it cost
	 */
	async run(
		audio: DictationAudio,
		options: DictateOptions,
	): Promise<DictationResult> {
		// A dictation cancelled while its clip was being read is refused before
		// it reads notes, raises notices, or decodes anything.
		throwIfRunCancelled(options.token ?? NEVER_CANCELLED);

		const plan = await this.plan(options);
		plan.onProgress?.(0, 'Preparing audio...');

		const fileName = `${DICTATION_FILE_STEM}.${audio.extension}`;
		const { payloads } = await prepareParts(
			{ ...audio, fileName },
			plan.settings,
			plan.provider,
			false,
		);
		throwIfRunCancelled(plan.token);

		const rewriteInRequest = this.rewritesInRequest(plan, payloads.length);
		const ledger = await this.transcribe(plan, payloads, rewriteInRequest);
		const text = await this.textOf(
			plan,
			ledger,
			rewriteInRequest,
			fileName,
		);

		plan.onProgress?.(1, 'Done');
		return {
			text,
			...chargeOf(plan, payloads, ledger.context.runCost()),
		};
	}

	/**
	 * Decides what a dictation asks for, and tells the user about the profile
	 * notes it could not read.
	 * @param options - Progress and cancellation
	 */
	private async plan(options: DictateOptions): Promise<DictationPlan> {
		const token = options.token ?? NEVER_CANCELLED;
		const { settings: read, unread } = await readProfileNotes(
			this.app,
			this.getSettings(),
		);

		const settings = quickNoteTranscriptionSettings(read);
		const provider = this.deps.createProvider(settings);

		// Plain text in the language it was spoken in: speakers, word timings
		// and the translation into English all shape a transcript document.
		const { transcribeOptions, dictionaryTerms } = requestOptions(
			settings,
			token,
			{
				diarize: false,
				wordTimestamps: false,
				translateToEnglish: false,
			},
		);
		const instruction = resolveQuickNotePrompt(settings);

		const lostSourceNotice = new ProfileTextSource(
			this.app.vault,
			unread,
		).lostNotesNotice(settings, [
			...(dictionaryTerms.length > 0
				? ([ProfileKindId.Dictionary] as const)
				: []),
			...(instruction ? ([ProfileKindId.QuickNote] as const) : []),
		]);
		if (lostSourceNotice) {
			new Notice(lostSourceNotice);
		}

		return {
			settings,
			provider,
			token,
			onProgress: options.onProgress,
			onCharge: options.onCharge,
			transcribeOptions,
			dictionaryTerms,
			instruction,
		};
	}

	/**
	 * Whether the rewrite rides in the transcription request: when the engine
	 * can hear and rewrite at once, when the rewrite is configured on that same
	 * engine, so the model the settings name for it is the one that writes, and
	 * when the dictation goes in one part, since a rewrite per part would
	 * rewrite fragments of what was said.
	 * @param plan - The dictation
	 * @param partCount - How many parts its audio was cut into
	 */
	private rewritesInRequest(plan: DictationPlan, partCount: number): boolean {
		const { settings, provider, instruction } = plan;
		return (
			instruction !== '' &&
			provider.capabilities.rewritesInRequest &&
			sameEngine(
				settings.transcriptionProvider,
				jobVendorId(settings, LlmJobId.QuickNote),
			) &&
			partCount === 1
		);
	}

	/**
	 * Sends every part of the dictation.
	 * @param plan - The dictation
	 * @param payloads - Its parts
	 * @param rewriteInRequest - Whether the request asks for the rewrite too
	 * @returns What the parts came back with and cost
	 */
	private async transcribe(
		plan: DictationPlan,
		payloads: readonly PreparedPayload[],
		rewriteInRequest: boolean,
	): Promise<RunLedger> {
		const { settings, transcribeOptions } = plan;
		const ledger = openLedger(
			{
				settings,
				provider: plan.provider,
				token: plan.token,
				onProgress: plan.onProgress,
				onCost: (cost) =>
					plan.onCharge?.(chargeOf(plan, payloads, cost)),
			},
			payloads,
			payloads,
			// A dictation is one plain pass with no speakers, whatever the
			// transcription settings say about either.
			billedRunFeatures(settings, {
				diarize: false,
				twoPass: false,
				dictionaryTerms: plan.dictionaryTerms,
			}),
		);

		await transcribePass(ledger.context, {
			options: rewriteInRequest
				? { ...transcribeOptions, rewrite: plan.instruction }
				: transcribeOptions,
			results: ledger.results,
			failed: ledger.failedParts,
			progressBase: 0,
			progressSpan: TRANSCRIBE_CHUNK_PROGRESS_CEILING,
			verb: rewriteInRequest
				? 'Transcribing and rewriting'
				: 'Transcribing',
		});

		return ledger;
	}

	/**
	 * The text a dictation inserts, rewritten when its profile asks for it.
	 * @param plan - The dictation
	 * @param ledger - What its parts came back with
	 * @param rewrittenInRequest - Whether the engine already rewrote it
	 * @param fileName - What the transcript says it was made from
	 * @throws When every part failed, or when the run was cancelled
	 */
	private async textOf(
		plan: DictationPlan,
		ledger: RunLedger,
		rewrittenInRequest: boolean,
		fileName: string,
	): Promise<string> {
		const transcript = stitchFirstPass(ledger, plan.token, fileName);
		const missing = missingPartsWarning(ledger.failedParts);
		if (missing) {
			new Notice(missing.notice);
		}

		if (rewrittenInRequest) {
			// Several texts only when a truncated answer was retried in pieces,
			// each rewritten on its own, kept in timeline order.
			return ledger.results
				.map((part) => part.rewritten ?? '')
				.filter((part) => part !== '')
				.join('\n\n');
		}

		const heard = plainText(transcript);
		// The last segment's end is how much speech the rewrite reads, which is
		// what sizes its estimate. A dictation that heard nothing has nothing
		// to rewrite and is not sent.
		const lastSegment = transcript.segments.at(-1);
		return plan.instruction !== '' &&
			lastSegment !== undefined &&
			heard !== ''
			? this.rewrite(plan, heard, lastSegment.end)
			: heard;
	}

	/**
	 * Rewrites dictated text with the quick note profile's instruction.
	 *
	 * Best-effort, like the post-processing pass of a recording: the dictation
	 * is already paid for and is what the user said, so a failed call keeps
	 * the text as heard and says so, rather than losing it. A cancel is not a
	 * failure and still ends the run.
	 * @param plan - The dictation, whose instruction is sent verbatim
	 * @param text - The text as it was recognized
	 * @param durationSeconds - How much speech the text holds
	 * @returns The rewritten text, or the text as heard when the call failed
	 */
	private async rewrite(
		plan: DictationPlan,
		text: string,
		durationSeconds: number,
	): Promise<string> {
		const { settings, token } = plan;
		throwIfRunCancelled(token);
		const calls = openLlmStage(
			{ token, onProgress: plan.onProgress, engine: this.deps },
			'Rewriting with LLM...',
		);

		try {
			const vendorId = jobVendorId(settings, LlmJobId.QuickNote);
			const output = await runLlmStep({
				step: LlmJobId.QuickNote,
				llm: this.deps.createLlm(settings, vendorId),
				// A profile is a custom instruction over the dictation, sent
				// verbatim so the user controls every directive.
				prompt: buildPostProcessPrompt(text, {
					task: LlmTask.Custom,
					customInstruction: plan.instruction,
				}),
				maxTokens: vendorMaxTokens(settings, vendorId),
				settings,
				durationSeconds,
				...calls,
			});

			return output.trim() || text;
		} catch (error) {
			rethrowIfRunCancelled(error, token);

			console.warn(
				`${PLUGIN_LOG_PREFIX} Quick note rewrite failed; keeping the dictated text.`,
				error,
			);
			new Notice(quickNoteFailureNotice(error));
			return text;
		}
	}
}
