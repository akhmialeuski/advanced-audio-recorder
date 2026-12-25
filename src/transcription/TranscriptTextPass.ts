/**
 * Turns a finished transcript into the text a run writes: runs the note
 * template's Templater commands, renders the transcript as Markdown, and has
 * the LLM clean up, summarise, rewrite, translate it or build a note from it.
 *
 * The LLM part is best-effort. The transcript is already paid for, so a call
 * that fails leaves the rendered transcript and says so, and only a cancel
 * ends the run.
 * @module transcription/TranscriptTextPass
 */

import { Notice } from 'obsidian';
import type { App, TFile } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { timecodeLinkBuilder } from '../obsidian/timecodeRefs';
import { vendorMaxTokens } from '../providers/providers';
import type { ProfileNotesRead } from '../settings/ProfileNoteStore';
import {
	resolveDictionaryTermList,
	resolveLlmPrompt,
} from '../settings/profileResolution';
import { ProfileKindId, selectedProfile } from '../settings/profiles';
import { ProfileTextSource } from '../settings/ProfileTextSource';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import type { NoteProperties } from '../templates/partProperties';
import { TemplateRenderError } from '../templates/TemplateEngine';
import { openLlmStage, type LlmStageRun } from './llm/llmStage';
import { runLlmStep, type LlmCallScope } from './llm/llmStep';
import { TranscriptTranslator } from './llm/TranscriptTranslator';
import { jobVendorId, LlmJobId } from './llm/vendors';
import {
	buildPostProcessPrompt,
	LlmTask,
	postProcessFailureNotice,
	type TextLlmTask,
	writesTemplateNote,
} from './llmPostProcess';
import { missingPartsWarning, type PartFailure } from './partFailure';
import { rethrowIfRunCancelled, throwIfRunCancelled } from './runCancellation';
import {
	type PromptExpander,
	promptExpander,
	type RunFactsSource,
} from './runFacts';
import {
	noteRendering,
	type TemplateNote,
	TemplatePass,
	type WrittenTranscript,
} from './templatePass';
import {
	isEmptyTemplate,
	templateCameOutEmpty,
	templateNotRendered,
	templatePassCalls,
} from './templatePassSetup';
import {
	runTemplateCommands,
	type TemplaterRunSettings,
} from './templaterStep';
import {
	formatTranscriptMarkdown,
	type TimecodeLinkBuilder,
	transcriptMarkdownOptions,
} from './transcriptFormat';
import { plainText, segmentLanguages } from './transcriptModel';
import type { Transcript } from './TranscriptTypes';

/** What the text pass works on, fixed for the length of one run. */
export interface TranscriptTextRequest extends LlmStageRun {
	readonly app: App;
	/** The run's settings, with the notes it read as it started. */
	readonly read: ProfileNotesRead;
	/** The recording, which timecode links point at. */
	readonly recording: TFile;
	/** The recording's note as the run started; '' for none. */
	readonly notePath: string;
	/** The finished transcript. */
	readonly transcript: Transcript;
	/** The parts the transcript lacks, which its text says it lacks. */
	readonly missingParts: readonly PartFailure[];
	/** Whether the LLM pass runs, or the transcript is only rendered. */
	readonly postProcessing: boolean;
}

/** What a note template a run applied adds to writing the note. */
export interface AppliedNoteTemplate {
	/** Name of the template, for the name of a note written apart. */
	readonly name: string;
	/** The properties its parts write to the note. */
	readonly properties: NoteProperties;
	/** The terms its glossary parts named, to offer to the dictionary. */
	readonly terms?: readonly string[] | undefined;
}

/**
 * The template a rewrite applied, as writing the note needs it.
 * @param note - What the rewrite came to
 * @returns Undefined when no template wrote it
 */
function appliedNoteTemplate(
	note: TemplateNote,
): AppliedNoteTemplate | undefined {
	return note.templateName === undefined
		? undefined
		: {
				name: note.templateName,
				properties: note.properties,
				terms: note.terms,
			};
}

/** A translated transcript and the Markdown rendered from it. */
export interface TranscriptTranslation {
	/** The translated transcript; same timings, same speakers. */
	transcript: Transcript;
	/** Rendered Markdown for insertion into a note. */
	markdown: string;
	/** The language it was translated into, used to name its file. */
	language: string;
}

/**
 * The prompt of one post-processing task, with the run's facts filled in when
 * that task is the one that runs. The others are handed over as typed: the
 * request never sends them, so rendering one could only raise a notice about a
 * prompt the model never sees.
 * @param settings - The run's settings
 * @param task - The task whose prompt this is
 * @param expandPrompt - Fills the run's facts in
 */
function taskPrompt(
	settings: AudioRecorderSettings,
	task: LlmTask,
	expandPrompt: PromptExpander,
): string {
	const text = resolveLlmPrompt(settings, task);
	return task === settings.llmPostProcessTask ? expandPrompt(text) : text;
}

/** The text a transcript came to, and what goes with it into the note. */
export interface TranscriptText {
	/** Markdown for insertion into a note. */
	readonly markdown: string;
	/** The translation, when the run was asked for one. */
	readonly translation?: TranscriptTranslation;
	/** What a note template changed about the transcript lines it wrote. */
	readonly noteTranscript?: WrittenTranscript | undefined;
	/** The template that wrote the note; undefined when none did. */
	readonly noteTemplate?: AppliedNoteTemplate | undefined;
	/** The recording's note as the pass ends; '' for none. */
	readonly notePath: string;
}

/** The facts a prompt can name, with the transcript the run finished. */
type TextSource = RunFactsSource & { readonly transcript: Transcript };

/** What the LLM tasks of one pass read. */
interface TextTask {
	/** The facts of the run, with its settings and transcript. */
	readonly source: TextSource;
	/** The transcript as the note writes it. */
	readonly markdown: string;
	/** What the pass's LLM calls are wired to. */
	readonly calls: LlmCallScope;
	/** Fills the run's facts into the prompts. */
	readonly expandPrompt: PromptExpander;
}

/** Runs the text pass of one run; see the module comment. */
export class TranscriptTextPass {
	/** The note path as it is now; Templater commands may move the note. */
	private notePath: () => string;

	constructor(private readonly request: TranscriptTextRequest) {
		this.notePath = () => request.notePath;
	}

	/**
	 * Runs the pass.
	 * @returns The text of the note, and what a template adds to it
	 * @throws When the run is cancelled
	 */
	async run(): Promise<TranscriptText> {
		const { transcript, missingParts } = this.request;
		// Templater commands run before anything takes the note's path or the
		// template: they may rename or move the note, and write parts whose
		// prompts are read only now.
		const { settings, notePath } = await this.runTemplaterStep();
		this.notePath = notePath;
		const raw = this.render(transcript);

		// Some parts failed but others succeeded: keep the good parts and warn,
		// rather than failing the whole run and discarding a transcript the
		// user already paid for.
		const missing = missingPartsWarning(missingParts);
		if (missing) {
			new Notice(missing.notice);
		}

		const written = this.request.postProcessing
			? await this.applyLlm(this.textSource(settings), raw)
			: {};

		// A body nothing replaced is rendered again, so its links are written
		// from where the note is now rather than where it was before the pass.
		const body =
			written.markdown === undefined || written.markdown === raw
				? this.render(transcript)
				: written.markdown;

		return {
			...written,
			// Flag any gap last, so the callout survives an LLM cleanup/custom
			// pass that would otherwise replace the body and drop it.
			markdown: (missing?.callout ?? '') + body,
			// Read last, once the model calls are done, so a rename still
			// running after Templater has had all that time to finish.
			notePath: notePath(),
		};
	}

	/**
	 * Renders a transcript the way this run writes them, so a translation
	 * reads like the original. Speaker labels are already gone from a
	 * transcript whose run did not label speakers, so the settings about them
	 * apply as they are.
	 * @param source - The transcript to render
	 */
	private render(source: Transcript): string {
		return formatTranscriptMarkdown(
			source,
			transcriptMarkdownOptions(this.request.read.settings),
			this.links,
		);
	}

	/**
	 * Builds a timecode link. Each link reads where the note is when it is
	 * written: a move a Templater command left running may finish while the
	 * model answers.
	 */
	private readonly links: TimecodeLinkBuilder = (seconds, label) =>
		timecodeLinkBuilder(
			this.request.app,
			this.request.recording,
			this.notePath(),
		)(seconds, label);

	/**
	 * The facts a prompt can name are the ones this run holds: the note the
	 * result goes to, the recording, and the finished transcript.
	 * @param settings - The settings after the Templater commands ran
	 */
	private textSource(settings: AudioRecorderSettings): TextSource {
		const notePath = this.notePath;
		return {
			app: this.request.app,
			settings,
			recording: this.request.recording,
			// Read at each use: a rename a command left running may finish
			// while the model is asked.
			get notePath(): string {
				return notePath();
			},
			transcript: this.request.transcript,
		};
	}

	/**
	 * Runs the selected LLM task over the transcript.
	 * @param source - The facts of the run, with its settings and transcript
	 * @param markdown - The transcript as the note writes it
	 * @returns What the task produced; nothing when it failed
	 * @throws When the run is cancelled
	 */
	private async applyLlm(
		source: TextSource,
		markdown: string,
	): Promise<Partial<TranscriptText>> {
		const { token } = this.request;
		throwIfRunCancelled(token);

		const task = source.settings.llmPostProcessTask;
		const translating = task === LlmTask.Translate;

		const text: TextTask = {
			source,
			markdown,
			calls: openLlmStage(
				this.request,
				translating
					? 'Translating with LLM...'
					: 'Post-processing with LLM...',
			),
			expandPrompt: promptExpander(source),
		};

		// Post-processing is best-effort: a failure (bad key, network,
		// timeout) must not discard the completed transcript, so fall back to
		// the raw Markdown and tell the user the cleanup was skipped.
		try {
			if (translating) {
				// A translation is a second document, so it is added rather
				// than written over the transcript it came from.
				return { translation: await this.translate(text) };
			}
			const note = await this.rewrite(text);
			return {
				markdown: note.markdown,
				noteTranscript: note.transcript,
				noteTemplate: appliedNoteTemplate(note),
			};
		} catch (error) {
			// The abort of the call in flight arrives as a transport failure,
			// so a Cancel pressed here is not the pass breaking: reporting it
			// as one told the user their own doing had gone wrong and then
			// saved the transcript they had cancelled.
			rethrowIfRunCancelled(error, token);

			console.warn(
				`${PLUGIN_LOG_PREFIX} LLM post-processing failed; keeping the raw transcript.`,
				error,
			);
			new Notice(postProcessFailureNotice(error, task));
			return {};
		}
	}

	/**
	 * Translates the transcript into the configured language, rendering the
	 * result with the same Markdown options the original was rendered with so
	 * the two documents read alike. A refusal that left lines untranslated is
	 * told to the user: once the service stops answering, the calls after it
	 * are refused too, so it may be most of the recording.
	 * @param text - What the task reads
	 * @returns The translated transcript and its Markdown
	 */
	private async translate(text: TextTask): Promise<TranscriptTranslation> {
		const { settings, transcript } = text.source;
		const vendorId = jobVendorId(settings, LlmJobId.PostProcess);

		const {
			transcript: translated,
			language,
			refusal,
		} = await new TranscriptTranslator({
			transcript,
			settings,
			llm: this.request.engine.createLlm(settings, vendorId),
			maxTokens: vendorMaxTokens(settings, vendorId),
			...text.calls,
			expandPrompt: text.expandPrompt,
		}).translate();

		if (refusal) {
			new Notice(
				`Part of the transcript was not translated and keeps its original text. ${refusal.message}`,
			);
		}

		return {
			transcript: translated,
			markdown: this.render(translated),
			language,
		};
	}

	/**
	 * Runs the post-processing task that rewrites the body: a note template,
	 * or a single prompt over the transcript.
	 * @param text - What the task reads
	 * @returns The new body, and what a template changed about the transcript
	 */
	private async rewrite(text: TextTask): Promise<TemplateNote> {
		const { settings } = text.source;
		const task = settings.llmPostProcessTask;

		if (task === LlmTask.Template) {
			return this.applyNoteTemplate(text);
		}

		return {
			markdown: await this.runPrompt(
				{ ...settings, llmPostProcessTask: task },
				text,
			),
			transcript: { overrides: {} },
			properties: {},
		};
	}

	/**
	 * Runs a task that is one prompt over the transcript and returns the new
	 * Markdown body (cleanup/custom replace the body; summary is prepended).
	 * @param settings - The run's settings, with any task but a note template,
	 *   which runs apart
	 * @param text - What the task reads
	 */
	private async runPrompt(
		settings: AudioRecorderSettings & { llmPostProcessTask: TextLlmTask },
		text: TextTask,
	): Promise<string> {
		const { markdown, calls, expandPrompt } = text;
		const { transcript } = text.source;
		const task = settings.llmPostProcessTask;
		const vendorId = jobVendorId(settings, LlmJobId.PostProcess);
		const llm = this.request.engine.createLlm(settings, vendorId);

		const promptOf = (task: LlmTask): string =>
			taskPrompt(settings, task, expandPrompt);

		const prompt = buildPostProcessPrompt(
			task === LlmTask.Summary ? plainText(transcript) : markdown,
			{
				task,
				language: transcript.language,
				segmentLanguages: segmentLanguages(transcript.segments),
				// A prompt may name facts of the run, filled in here so the
				// model is told which meeting, when, and with whom.
				cleanupPrompt: promptOf(LlmTask.Cleanup),
				summaryPrompt: promptOf(LlmTask.Summary),
				customInstruction: promptOf(LlmTask.Custom),
				// The user's Dictionary terms give the cleanup pass the canonical
				// spellings, so even a single-pass run corrects garbled names and
				// acronyms.
				glossary: resolveDictionaryTermList(settings),
			},
		);

		const output = await runLlmStep({
			step: LlmJobId.PostProcess,
			llm,
			prompt,
			maxTokens: vendorMaxTokens(settings, vendorId),
			settings,
			// The transcript is what the pass reads, so its extent sizes the
			// estimate exactly as the pre-run breakdown does.
			durationSeconds: transcript.segments.at(-1)?.end ?? null,
			...calls,
		});

		if (!output) {
			return markdown;
		}
		if (task === LlmTask.Summary) {
			return `### Summary\n\n${output}\n\n### Transcript\n\n${markdown}`;
		}
		return output;
	}

	/**
	 * Builds the note from the selected note template, its parts filled by
	 * the model, with the transcript where the template writes it.
	 * @param text - What the task reads
	 * @returns The note, or the transcript unchanged when there is no
	 *   template or it cannot be rendered
	 */
	private async applyNoteTemplate(text: TextTask): Promise<TemplateNote> {
		const { source, markdown, calls, expandPrompt } = text;
		const { settings, transcript } = source;
		const unchanged: TemplateNote = {
			markdown,
			transcript: { overrides: {} },
			properties: {},
		};

		const template = selectedProfile(settings, ProfileKindId.LlmTemplate);

		if (!template || isEmptyTemplate(template)) {
			// A template its Templater commands left with no text is selected
			// all the same, and the user is told which happened.
			new Notice(
				template
					? `${templateCameOutEmpty(template.name)}, so the transcript was saved as it is.`
					: 'No note template is selected, so the transcript was saved as it is.',
			);
			return unchanged;
		}

		try {
			return await new TemplatePass({
				template: template.body,
				templateName: template.name,
				source,
				transcriptMarkdown: markdown,
				expandPrompt,
				rendering: noteRendering(
					transcript,
					transcriptMarkdownOptions(this.request.read.settings),
					this.links,
				),
				...templatePassCalls(settings, this.request.engine),
				...calls,
			}).run();
		} catch (error) {
			if (!(error instanceof TemplateRenderError)) {
				throw error;
			}
			new Notice(
				`${templateNotRendered(template.name, error)}, so the transcript was saved as it is.`,
			);
			return unchanged;
		}
	}

	/**
	 * Runs the Templater commands of the note template a run builds its note
	 * from, and names the prompt notes that only their output named and that
	 * could not be read; the run named the rest as it started.
	 * @returns The settings to run on, and where the note is now
	 * @throws When the run was cancelled while the commands ran, since nothing
	 *   after them would notice it before a template with no model part is
	 *   written
	 */
	private async runTemplaterStep(): Promise<TemplaterRunSettings> {
		const { app, read, notePath, postProcessing, token } = this.request;
		if (!postProcessing || !writesTemplateNote(read.settings)) {
			return { ...read, notePath: this.notePath, added: [] };
		}

		const run = await runTemplateCommands(app, read, notePath);
		throwIfRunCancelled(token);

		const lost = new ProfileTextSource(
			app.vault,
			run.unread,
		).lostNotesNotice(run.settings, [], run.added);
		if (lost) {
			new Notice(lost);
		}

		return run;
	}
}
