/**
 * Builds a note from a template whose parts a model fills.
 *
 * The template is rendered once to learn which parts this run asks for, the
 * parts are asked for in as few calls as their settings allow, each answer is
 * read and written into Markdown by the part's format, and the template is
 * rendered again with every result in its place.
 *
 * One call that fails costs only its own parts: they come out empty, the rest
 * of the note is still written, and a notice names what is missing. Only a run
 * in which every call failed is a failure of the pass, which then keeps the
 * plain transcript as any failed post-processing does.
 * @module transcription/templatePass
 */

import { type App, Notice } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { findPartProfile } from '../settings/profileResolution';
import {
	type ProfileNotesRead,
	readProfileNotes,
} from '../settings/ProfileNoteStore';
import {
	type Profile,
	ProfileKindId,
	selectedProfile,
} from '../settings/profiles';
import { declaredParts } from '../templates/noteTemplateCheck';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	CHAPTERS_VARIABLE,
	type PartSpec,
	assembleNote,
	collectParts,
	noteTemplateEngine,
} from '../templates/noteTemplate';
import { inCallout } from '../templates/calloutSettings';
import {
	answerTerms,
	type PartShape,
	answersWithText,
	formatOf,
} from '../templates/partFormats';
import { isTyped, propertyAnswer } from '../templates/propertyValues';
import { dedupeTerms } from './dictionary';
import {
	PROPERTIES_ROOT,
	type RunFacts,
	runTemplateContext,
} from '../templates/runVariables';
import {
	type NoteProperties,
	noteProperties,
} from '../templates/partProperties';
import type { TemplateContext } from '../templates/TemplateEngine';
import {
	TRANSCRIPT_HELPER,
	type TranscriptLineOverrides,
	type TranscriptOverrides,
	type TranscriptRenderer,
	transcriptHelper,
} from '../templates/transcriptPart';
import {
	type TimecodeLinkBuilder,
	type TranscriptChapter,
	type TranscriptMarkdownOptions,
	type TranscriptTurn,
	formatTranscriptByChapters,
	formatTranscriptMarkdown,
	transcriptTurns,
} from './transcriptFormat';
import type { Transcript } from './TranscriptTypes';
import { headingAbove } from './noteTopUp';
import { formatTimecode } from '../utils/TimeUtils';
import type { LlmProvider } from './llm/LlmProvider';
import { RetryBudget } from './retryPolicy';
import { type LlmCallScope, runLlmStep } from './llm/llmStep';
import { LlmJobId } from './llm/vendors';
import {
	collectRunFacts,
	type PromptExpander,
	type RunFactsSource,
} from './runFacts';
import {
	type PromptPart,
	buildTemplatePrompt,
	readTemplateAnswer,
	templateAnswerShape,
} from './templatePrompt';

/** Everything one template pass needs. */
export interface TemplatePassRequest extends LlmCallScope {
	/**
	 * The template, as the selected profile holds it once its Templater
	 * commands ran.
	 */
	readonly template: string;
	/** Name of the template's profile, for what the user is told. */
	readonly templateName: string;
	/** Where the facts of the run are read from, its transcript among them. */
	readonly source: RunFactsSource & {
		readonly settings: AudioRecorderSettings;
		readonly transcript: Transcript;
	};
	/** The transcript written the way the note writes it. */
	readonly transcriptMarkdown: string;
	/** Fills the facts of the run into a profile a part names. */
	readonly expandPrompt: PromptExpander;
	/** Canonical spellings of names and terms. */
	readonly glossary: readonly string[];
	/** How the run writes the transcript and links into it. */
	readonly rendering?: NoteRendering | undefined;
	/** The recording's chapters as a linked list; '' or absent for none. */
	readonly chapters?: string | undefined;
	readonly llm: LlmProvider;
	readonly maxTokens: number;
}

/**
 * The prompt profiles the selected note template names, so a run reads the
 * notes they are kept in before it starts, and names a lost one, as it does
 * for the profiles it has selected.
 * @param settings - The run's settings
 * @returns The profiles, none when no template is selected
 */
export function templatePartProfiles(
	settings: AudioRecorderSettings,
): Profile[] {
	const template = selectedProfile(settings, ProfileKindId.LlmTemplate);
	if (!template) {
		return [];
	}
	return declaredParts(template.body).flatMap((part) => {
		const profile =
			part.profile === undefined
				? undefined
				: findPartProfile(settings.profiles, part.profile);
		return profile ? [profile] : [];
	});
}

/**
 * Ids of the prompt profiles the selected note template names.
 * @param settings - The run's settings
 * @returns The ids, none when no template is selected
 */
export function templateProfileIds(settings: AudioRecorderSettings): string[] {
	return templatePartProfiles(settings).map((profile) => profile.id);
}

/**
 * The option each setting of `{{transcript}}` changes. Typed over every key
 * of the overrides, so a new one cannot be added without saying what it
 * changes, and the render and the record of the note both read this table.
 * `chapters` is not among them: it splits the lines under headings rather
 * than changing how each line is written.
 */
export const TRANSCRIPT_OVERRIDE_OPTIONS = {
	timestamps: 'includeTimestamps',
	speakers: 'includeSpeakers',
} as const satisfies Record<
	keyof TranscriptLineOverrides,
	keyof TranscriptMarkdownOptions
>;

/**
 * How the transcript lines are written with a template's overrides: each one
 * the template set replaces its option, the rest keep the run's.
 * @param options - How the run writes the transcript
 * @param overrides - What the template changed
 */
export function withTranscriptOverrides(
	options: TranscriptMarkdownOptions,
	overrides: TranscriptLineOverrides,
): TranscriptMarkdownOptions {
	const written = { ...options };
	for (const key of Object.keys(
		TRANSCRIPT_OVERRIDE_OPTIONS,
	) as (keyof TranscriptLineOverrides)[]) {
		const value = overrides[key];
		if (value !== undefined) {
			written[TRANSCRIPT_OVERRIDE_OPTIONS[key]] = value;
		}
	}
	return written;
}

/**
 * The settings of a run with the notes of the prompt profiles its note
 * template names read as well, on top of the ones the run had read already:
 * which profiles those are, only the template itself says.
 * @param app - Obsidian App
 * @param read - The run's settings with its selected profiles read
 * @returns The settings with both read, and every profile left unread
 */
export async function withTemplateProfileNotes(
	app: App,
	read: ProfileNotesRead,
): Promise<ProfileNotesRead> {
	const named = templateProfileIds(read.settings);
	if (named.length === 0) {
		return read;
	}
	const again = await readProfileNotes(app, read.settings, named);
	return {
		settings: again.settings,
		unread: new Set([...read.unread, ...again.unread]),
	};
}

/** How a run writes its transcript and links into its recording. */
export interface NoteRendering {
	/** A link to a moment of the recording, labelled with its timecode. */
	readonly links: (seconds: number) => string;
	/** The transcript lines, with a template's overrides. */
	readonly renderTranscript: TranscriptRenderer;
	/** The speaker turns a template repeats. */
	readonly turns: readonly TranscriptTurn[];
}

/**
 * How a run's transcript is written into a note template: with the run's
 * options, as `{{transcript}}` overrides them, and as the turns
 * `{{#each turns}}` repeats.
 * @param transcript - The finished transcript
 * @param options - How the note writes the transcript
 * @param links - Builds a link to a moment of the recording
 * @param chapters - The recording's chapters, which `chapters=` splits the
 *   transcript under; none in a transcription run, which writes them later
 */
export function noteRendering(
	transcript: Transcript,
	options: TranscriptMarkdownOptions,
	links: TimecodeLinkBuilder,
	chapters: readonly TranscriptChapter[] = [],
): NoteRendering {
	return {
		links: (seconds) => links(seconds, formatTimecode(seconds)),
		renderTranscript: (overrides) => {
			const lines = withTranscriptOverrides(options, overrides);
			return overrides.chapters !== undefined
				? formatTranscriptByChapters(
						transcript,
						lines,
						links,
						chapters,
						overrides.chapters,
					)
				: formatTranscriptMarkdown(transcript, lines, links);
		},
		// Built on each read, so the links in them are written from where the
		// note is when the note is assembled.
		get turns() {
			return transcriptTurns(
				transcript,
				options.mergeConsecutiveSpeaker,
				links,
			);
		},
	};
}

/**
 * How a note template wrote the transcript, for the record of the note: what
 * reads the lines back later, the top-up and the line edits, finds them by
 * this, not by the settings the template departed from.
 */
export interface WrittenTranscript {
	/**
	 * What the template changed about the transcript lines it wrote; empty
	 * when it kept the settings or wrote no transcript.
	 */
	readonly overrides: TranscriptOverrides;
	/**
	 * The last heading above the transcript in the note the template wrote;
	 * undefined when it wrote none above it, so the transcript stands under
	 * the heading the run inserts the note under, or wrote no transcript.
	 */
	readonly heading?: string | undefined;
}

/** The note a template wrote, and how it wrote the transcript. */
export interface TemplateNote {
	readonly markdown: string;
	/** The properties its parts write to the note; none for a plain task. */
	readonly properties: NoteProperties;
	/** Name of the template that wrote it; undefined for a plain task. */
	readonly templateName?: string | undefined;
	readonly transcript: WrittenTranscript;
	/**
	 * The terms its glossary parts named, for the run to offer to the
	 * dictionary; none for a template without one.
	 */
	readonly terms?: readonly string[] | undefined;
}

/** Marks where the transcript starts in the note, until it is found. */
const TRANSCRIPT_MARK = '\u0000aar-transcript\u0000';

/** The parts asked for in one call. */
type CallGroup = readonly PromptPart[];

/** What the calls for the parts brought back. */
interface FilledParts {
	/** Every part's Markdown by name, empty for one that failed. */
	readonly results: ReadonlyMap<string, string>;
	/** The parts whose call failed. */
	readonly failed: ReadonlySet<string>;
}

/**
 * The calls a set of parts is asked for in: one for every part that shares,
 * and one more for each part that asked to be separate.
 * @param parts - The parts with their instructions
 */
export function groupCalls(parts: readonly PromptPart[]): CallGroup[] {
	const shared = parts.filter((part) => !part.spec.separate);
	return [
		...(shared.length > 0 ? [shared] : []),
		...parts.filter((part) => part.spec.separate).map((part) => [part]),
	];
}

/**
 * The Markdown of one part from the model's answer for it.
 * @param spec - The part
 * @param answer - What the model answered; undefined for nothing
 * @param run - What the run adds to the part's own settings: how a link to a
 *   moment of the recording is written, and the task style of the settings
 */
export function renderPart(
	spec: PartSpec,
	answer: unknown,
	run: Pick<PartShape, 'links' | 'taskStyle'> = {},
): string {
	if (answer === undefined || answer === null) {
		return '';
	}

	const format = formatOf(spec.format);
	const shape: PartShape = { ...run, max: spec.max, options: spec.options };
	const read = answersWithText(format, shape)
		? propertyAnswer(answer, spec.propertyKind)
		: answer;

	const markdown = format.render(format.read(read, shape), shape).trim();
	// In a callout when the part asks for one; the settings of a part of the
	// callout format hold no callout setting, as it writes one already. A
	// typed property is read from the bare result: the callout's own lines
	// would be items of the list.
	return markdown === '' || isTyped(spec.propertyKind)
		? markdown
		: inCallout(markdown, spec.options);
}

/** Runs one template over one transcript. */
export class TemplatePass {
	/** The terms the glossary parts named so far. */
	private readonly terms: string[] = [];

	/**
	 * Why the last call that failed did, thrown when every call did so the
	 * notice says why: the vendor's answer, or the advice of an answer cut at
	 * the limit.
	 */
	private lastFailure: Error;

	/** What the pass's calls may wait for refusals between them all. */
	private readonly retryBudget = new RetryBudget();

	constructor(private readonly request: TemplatePassRequest) {
		this.lastFailure = new Error(
			`No part of the note template "${request.templateName}" could be filled.`,
		);
	}

	/**
	 * Builds the note.
	 * @returns The note's Markdown, and what it changed about the transcript
	 * @throws TemplateRenderError when the template cannot be rendered
	 * @throws Error when every call the parts needed failed
	 */
	async run(): Promise<TemplateNote> {
		const { template } = this.request;
		const facts = collectRunFacts(
			this.request.source,
			noteTemplateEngine().fieldsRead(template, PROPERTIES_ROOT),
		);
		const { rendering } = this.request;
		const context: TemplateContext = {
			...runTemplateContext(facts),
			transcript: this.request.transcriptMarkdown,
			turns: rendering?.turns ?? [],
			[CHAPTERS_VARIABLE]: this.request.chapters ?? '',
		};
		const specs = collectParts(template, context);
		const filled = await this.fillParts(specs, facts);
		return {
			...this.assemble(context, filled),
			properties: noteProperties(specs, filled.results),
			templateName: this.request.templateName,
			terms: dedupeTerms(this.terms),
		};
	}

	/**
	 * Asks the model for every part, in as few calls as their settings allow,
	 * and writes each answer as its format does.
	 * @param specs - The parts the template asks for
	 * @param facts - The facts of the run
	 * @returns Every part's Markdown by name, empty for one that failed, and
	 *   the parts whose call failed
	 * @throws Error when every call the parts needed failed
	 */
	private async fillParts(
		specs: readonly PartSpec[],
		facts: RunFacts,
	): Promise<FilledParts> {
		const links = this.request.rendering?.links;
		// A part the model does not fill is its own body, and costs no call.
		const results = new Map<string, string>(
			specs.map((spec) => [
				spec.name,
				spec.asksModel ? '' : spec.instruction,
			]),
		);
		const groups = groupCalls(
			this.withInstructions(specs.filter((spec) => spec.asksModel)),
		);
		const failed: string[] = [];
		for (const group of groups) {
			const answers = await this.ask(group, facts);
			if (!answers) {
				failed.push(...group.map((part) => part.spec.name));
				continue;
			}
			for (const { spec } of group) {
				const answer = answers.get(spec.name);
				results.set(
					spec.name,
					renderPart(spec, answer, {
						links,
						taskStyle:
							this.request.source.settings.llmTemplateTaskStyle,
					}),
				);
				this.terms.push(
					...answerTerms(spec.format, answer, {
						max: spec.max,
						options: spec.options,
					}),
				);
			}
		}
		this.reportFailures(groups, failed);
		return { results, failed: new Set(failed) };
	}

	/**
	 * Tells the user which parts are missing, and fails the pass when all are.
	 * @param groups - The calls the parts were asked in
	 * @param failed - The parts whose call failed
	 * @throws Error when every call failed, with why the last one did
	 */
	private reportFailures(
		groups: readonly CallGroup[],
		failed: readonly string[],
	): void {
		const asked = groups.reduce((sum, group) => sum + group.length, 0);
		if (asked > 0 && failed.length === asked) {
			throw this.lastFailure;
		}
		if (failed.length > 0) {
			new Notice(
				`The note template "${this.request.templateName}" was written without ${failed.map((name) => `"${name}"`).join(', ')}: no answer the plugin could read came back for ${failed.length === 1 ? 'it' : 'them'}.`,
			);
		}
	}

	/**
	 * The note with every part's result in its place, and the transcript
	 * written as the template asks.
	 * @param context - What the template reads
	 * @param filled - Every part's Markdown by name, and the parts whose call
	 *   failed
	 */
	private assemble(
		context: TemplateContext,
		{ results, failed }: FilledParts,
	): Pick<TemplateNote, 'markdown' | 'transcript'> {
		const { rendering, template } = this.request;
		let written: TranscriptOverrides = {};
		const helpers = rendering
			? {
					[TRANSCRIPT_HELPER]: transcriptHelper((overrides) => {
						written = overrides;
						return `${TRANSCRIPT_MARK}${rendering.renderTranscript(overrides)}`;
					}),
				}
			: {};
		// The links the note writes are built now, after the model answered,
		// from where the note is now: a move a Templater command left running
		// may have finished meanwhile. The other facts keep the values the
		// parts were asked with, so a condition on them decides the same.
		const current = {
			turns: rendering?.turns ?? [],
			recordingLink: collectRunFacts(this.request.source, new Set())
				.recordingLink,
		};
		const marked = assembleNote(
			template,
			{ ...context, ...current },
			results,
			{ failed, helpers },
		);
		const at = marked.indexOf(TRANSCRIPT_MARK);
		return {
			markdown: marked.split(TRANSCRIPT_MARK).join(''),
			transcript: {
				overrides: written,
				heading:
					at === -1
						? undefined
						: headingAbove(marked.slice(0, at).split('\n')),
			},
		};
	}

	/**
	 * The instruction of every part: its block's own, or the body of the
	 * profile it names, filled in with the facts of the run. A part naming a
	 * profile that is not there is left out and named in a notice, rather than
	 * sent to the model with no instruction at all.
	 * @param specs - The parts the template asks for
	 */
	private withInstructions(specs: readonly PartSpec[]): PromptPart[] {
		const { settings } = this.request.source;
		const missing: string[] = [];
		const parts = specs.flatMap((spec): PromptPart[] => {
			if (spec.profile === undefined) {
				return [{ spec, instruction: spec.instruction }];
			}
			const profile = findPartProfile(settings.profiles, spec.profile);
			if (!profile) {
				missing.push(spec.profile);
				return [];
			}
			return [
				{
					spec,
					instruction: this.request.expandPrompt(profile.body).trim(),
				},
			];
		});
		if (missing.length > 0) {
			new Notice(
				`The note template "${this.request.templateName}" names prompt profiles that do not exist: ${missing.join(', ')}. Those parts were left out.`,
			);
		}
		return parts;
	}

	/**
	 * Asks for the parts of one call.
	 * @param group - The parts
	 * @param facts - The facts of the run
	 * @returns The answer per part, or undefined when the call failed or its
	 *   answer could not be read
	 */
	private async ask(
		group: CallGroup,
		facts: RunFacts,
	): Promise<Map<string, unknown> | undefined> {
		const { request } = this;
		try {
			const output = await runLlmStep({
				step: LlmJobId.PostProcess,
				llm: request.llm,
				prompt: buildTemplatePrompt({
					parts: group,
					facts,
					glossary: request.glossary,
					transcript: request.source.transcript,
				}),
				options: { answer: templateAnswerShape(group) },
				maxTokens: request.maxTokens,
				settings: request.source.settings,
				durationSeconds: facts.durationSeconds,
				costSink: request.costSink,
				signal: request.signal,
				retryObserver: request.retryObserver,
				retryBudget: this.retryBudget,
			});
			return this.readAnswer(output, group);
		} catch (error) {
			// A cancel is not a failed part: it ends the whole run.
			request.signal?.throwIfAborted();
			this.lastFailure =
				error instanceof Error ? error : new Error(String(error));
			console.warn(
				`${PLUGIN_LOG_PREFIX} A call for the note template "${request.templateName}" failed.`,
				error,
			);
			return undefined;
		}
	}

	/**
	 * Reads what one call answered for its parts.
	 * @param output - The model's answer
	 * @param group - The parts the call asked for
	 * @returns The answer per part, or undefined when it could not be read
	 */
	private readAnswer(
		output: string,
		group: CallGroup,
	): Map<string, unknown> | undefined {
		const answers = readTemplateAnswer(
			output,
			group.map((part) => part.spec.name),
		);
		if (!answers) {
			this.lastFailure = new Error(
				`The model's answer for the note template "${this.request.templateName}" held no JSON object naming its parts.`,
			);
			console.warn(`${PLUGIN_LOG_PREFIX} ${this.lastFailure.message}`);
		}
		return answers;
	}
}
