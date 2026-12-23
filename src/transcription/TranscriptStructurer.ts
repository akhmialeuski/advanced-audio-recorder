/**
 * Structures a recording's existing transcript with a note template, without
 * transcribing it again.
 *
 * Trying another template on the same meeting should cost the template's
 * calls and nothing else: the recognition does not change, and a paid engine
 * would bill it again on every attempt. The transcript is the one chapter
 * generation reads, found through the recording's sidecar or its notes, and
 * the note the template writes is inserted where a transcript goes, under the
 * configured heading. The chapters the recording already has are there for
 * the template to write, which a transcription run cannot offer, since its
 * chapters come after the note.
 * @module transcription/TranscriptStructurer
 */

import {
	isEmptyTemplate,
	templateCameOutEmpty,
	templateNotRendered,
	templatePassCalls,
} from './templatePassSetup';
import type { App, TFile } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import { errorMessage } from '../errors';
import { formatChapterOutline } from '../chapters/chapterExport';
import type { TranscriptLinesSource } from '../chapters/transcriptSources';
import { MARKER_KIND, type PlayerMarker } from '../markers/markerModel';
import {
	type ProfileNotesRead,
	readProfileNotes,
} from '../settings/ProfileNoteStore';
import { ProfileTextSource } from '../settings/ProfileTextSource';
import { resolveDictionaryTermList } from '../settings/profileResolution';
import {
	findProfile,
	type Profile,
	ProfileKindId,
	setSelectedProfileId,
} from '../settings/profiles';
import type {
	AudioRecorderSettings,
	LlmProviderId,
} from '../settings/settingsSchema';
import type { AppliedTemplate } from '../sidecar/recordingSidecarModel';
import { TemplateRenderError } from '../templates/TemplateEngine';
import {
	joinCancellations,
	signalToken,
	type CancellationToken,
} from '../utils/cancellation';
import type { Transcript, TranscriptSegment } from './TranscriptTypes';
import { createLlmProvider } from './factories';
import type { LlmProvider } from './llm/LlmProvider';
import type { LlmCostSink } from './llm/llmStep';
import { promptExpander } from './runFacts';
import {
	formatTranscriptMarkdown,
	type TimecodeLinkBuilder,
	type TranscriptChapter,
	transcriptMarkdownOptions,
} from './transcriptFormat';
import type { TemplateOutput } from './llmPostProcess';
import { writeTemplateNote } from './templateNoteOutput';
import {
	noteRendering,
	type TemplateNote,
	TemplatePass,
	templatePartProfiles,
	withTemplateProfileNotes,
} from './templatePass';
import { type NotePathNow, runTemplateCommands } from './templaterStep';

/** The sidecar this service reads chapters from and records the apply in. */
export interface StructurerSidecar {
	/** The recording's markers, its chapters among them. */
	getMarkers(path: string): Promise<PlayerMarker[]>;
	/** Records the template a recording's note was structured with. */
	recordAppliedTemplate(
		path: string,
		applied: AppliedTemplate,
	): Promise<void>;
}

/** Collaborators the service takes, replaced in tests. */
export interface StructurerDeps {
	/** Builds the LLM the template's parts are asked of. */
	readonly createLlm?:
		| ((
				settings: AudioRecorderSettings,
				vendorId: LlmProviderId,
		  ) => LlmProvider)
		| undefined;
	/** Where the calls' spending is reported. */
	readonly costSink?: LlmCostSink | undefined;
	/** Cancelled when the plugin unloads, which ends every structuring. */
	readonly unloadToken?: CancellationToken | undefined;
}

/** One structuring of one recording. */
export interface StructureRequest {
	/** The recording. */
	readonly file: TFile;
	/**
	 * The recording's note, which the result goes into or links to; '' for
	 * none, when the result is written as a note of its own.
	 */
	readonly notePath: string;
	/** Id of the note template profile to apply. */
	readonly templateId: string;
	/** Where the note goes for this run; the settings' choice when absent. */
	readonly output?: TemplateOutput | undefined;
	/** The recording's transcript, as the dialog found it. */
	readonly source: TranscriptLinesSource;
	/** Ends the run when the user cancels. */
	readonly signal?: AbortSignal | undefined;
}

/** What a structuring came to, in the words the user is told. */
export interface StructureOutcome {
	/** Whether the note was written. */
	readonly written: boolean;
	/** What happened, for a notice or the command line's answer. */
	readonly message: string;
}

/**
 * A transcript of the lines a source found: one segment per line, ending
 * where the next one starts. The speaker stays in the line's text, as the
 * source wrote it, so the model still sees who said what.
 * @param source - The located transcript
 */
export function transcriptFromLines(source: TranscriptLinesSource): Transcript {
	const segments: TranscriptSegment[] = source.lines.map((line, index) => ({
		start: line.time,
		end: source.lines[index + 1]?.time ?? line.time,
		text: line.text,
	}));
	return {
		segments,
		speakers: [],
		...(source.language ? { language: source.language } : {}),
	};
}

/**
 * The chapters among a recording's markers, which a template lists with
 * `{{chapters}}` and splits the transcript under with `chapters=`.
 * @param markers - The recording's markers
 */
export function chaptersOf(markers: readonly PlayerMarker[]): PlayerMarker[] {
	return markers.filter((marker) => marker.kind === MARKER_KIND.chapter);
}

/**
 * What the user is told when the note could not be written.
 * @param request - The structuring
 */
function unwrittenMessage(request: StructureRequest): string {
	return request.notePath === ''
		? `Could not write the note for ${request.file.name}.`
		: `Could not write to ${request.notePath}; the note may have been moved or deleted.`;
}

/**
 * Chapter markers as the spans a transcript is split under.
 * @param chapters - The recording's chapter markers
 */
export function transcriptChapters(
	chapters: readonly PlayerMarker[],
): TranscriptChapter[] {
	return chapters.map((marker) => ({
		start: marker.time,
		title: marker.label,
	}));
}

/** A structuring once its template's Templater commands ran. */
interface PreparedRun {
	/** The structuring, with the note where the commands left it so far. */
	readonly run: StructureRequest;
	/** The note's path at each read, which a running rename may change. */
	readonly notePath: NotePathNow;
	/** The run's settings, with its template as the commands left it. */
	readonly settings: AudioRecorderSettings;
	/** Ids of the profiles whose note could not be read. */
	readonly unread: ReadonlySet<string>;
	/** The template to apply. */
	readonly template: Profile;
}

/** Applies note templates to transcripts a recording already has. */
export class TranscriptStructurer {
	private readonly createLlm: (
		settings: AudioRecorderSettings,
		vendorId: LlmProviderId,
	) => LlmProvider;
	private readonly costSink: LlmCostSink | undefined;
	private readonly unloadToken: CancellationToken | undefined;

	/**
	 * @param app - Obsidian App
	 * @param getSettings - Returns the current settings
	 * @param sidecar - The recordings' sidecar store
	 * @param deps - The LLM factory and cost sink, replaced in tests
	 */
	constructor(
		private readonly app: App,
		private readonly getSettings: () => AudioRecorderSettings,
		private readonly sidecar: StructurerSidecar,
		deps: StructurerDeps = {},
	) {
		this.createLlm = deps.createLlm ?? createLlmProvider;
		this.costSink = deps.costSink;
		this.unloadToken = deps.unloadToken;
	}

	/**
	 * Structures the transcript with the template and inserts the note.
	 * Every outcome is a message, so the dialog and the command line say the
	 * same; the method does not throw.
	 * @param request - The recording, the note, the template and the lines
	 */
	async structure(request: StructureRequest): Promise<StructureOutcome> {
		const { signal, detach } = joinCancellations(
			signalToken(request.signal),
			this.unloadToken,
		);
		try {
			return await this.run({ ...request, signal });
		} finally {
			detach();
		}
	}

	/**
	 * Structures the transcript under the joined cancellation.
	 * @param request - The structuring, with the signal the run obeys
	 */
	private async run(request: StructureRequest): Promise<StructureOutcome> {
		try {
			request.signal?.throwIfAborted();

			const prepared = await this.prepare(request);
			if (!prepared) {
				return {
					written: false,
					message: 'That note template no longer exists.',
				};
			}

			const outcome = await this.apply(prepared);
			// Every outcome of a run that read the notes names the lost ones,
			// since a lost note may be why the template came out as it did.
			const lost = this.lostNotesNotice(
				prepared.settings,
				prepared.unread,
			);

			return lost
				? { ...outcome, message: `${lost} ${outcome.message}` }
				: outcome;
		} catch (error) {
			return this.failure(request, error);
		}
	}

	/**
	 * Builds the note from the template and inserts it, unless the template
	 * came out empty.
	 * @param prepared - The run once the template's commands ran
	 */
	private async apply(prepared: PreparedRun): Promise<StructureOutcome> {
		const { run, notePath, settings, template } = prepared;
		// Its Templater commands may leave a template with no text, which
		// would insert an empty heading and record a template as applied.
		if (isEmptyTemplate(template)) {
			return {
				written: false,
				message: `${templateCameOutEmpty(template.name)}, so nothing was written.`,
			};
		}
		let note: TemplateNote;
		try {
			note = await this.buildNote(run, notePath, settings, template);
		} catch (error) {
			if (!(error instanceof TemplateRenderError)) {
				throw error;
			}
			return {
				written: false,
				message: `${templateNotRendered(template.name, error)}, so nothing was written.`,
			};
		}
		// Read again: a rename a command left running may have finished while
		// the model answered.
		return this.insert(
			{ ...run, notePath: notePath() },
			settings,
			note,
			template,
		);
	}

	/**
	 * The run as it goes ahead once the template's Templater commands ran:
	 * the note where they left it, the template as they left it, and the
	 * settings with the notes of every profile the run uses read.
	 * @param request - The structuring
	 * @returns The run, or null when the template no longer exists
	 * @throws The signal's reason when the run was cancelled meanwhile
	 */
	private async prepare(
		request: StructureRequest,
	): Promise<PreparedRun | null> {
		const { templateId, signal } = request;
		const read = await this.runSettings(templateId);
		if (
			findProfile(read.settings.profiles, templateId)?.kind !==
			ProfileKindId.LlmTemplate
		) {
			return null;
		}
		const commands = await runTemplateCommands(
			this.app,
			read,
			request.notePath,
		);
		// The commands may have taken a while, and nothing after them would
		// notice a cancel before a template with no model part is written.
		signal?.throwIfAborted();
		const { settings, unread, notePath } = commands;
		const template = findProfile(settings.profiles, templateId);
		return template
			? {
					run: { ...request, notePath: notePath() },
					notePath,
					settings,
					unread,
					template,
				}
			: null;
	}

	/**
	 * The settings the run reads: the current ones with the template picked
	 * for it, and the notes of every profile they use read now.
	 * @param templateId - The template to apply
	 */
	private async runSettings(templateId: string): Promise<ProfileNotesRead> {
		const run = { ...this.getSettings() };
		setSelectedProfileId(run, ProfileKindId.LlmTemplate, templateId);
		const read = await readProfileNotes(this.app, run);
		return withTemplateProfileNotes(this.app, read);
	}

	/**
	 * What the user is told about the notes of the profiles the run read that
	 * are gone or could not be read, as a transcription run tells it: the
	 * template, the prompt profiles its parts name, and the dictionary when
	 * its terms are sent.
	 * @param settings - The run's settings
	 * @param unread - Ids of the profiles whose note could not be read
	 */
	private lostNotesNotice(
		settings: AudioRecorderSettings,
		unread: ReadonlySet<string>,
	): string | null {
		return new ProfileTextSource(this.app.vault, unread).lostNotesNotice(
			settings,
			[
				ProfileKindId.LlmTemplate,
				...(resolveDictionaryTermList(settings).length > 0
					? [ProfileKindId.Dictionary]
					: []),
			],
			templatePartProfiles(settings),
		);
	}

	/**
	 * The note the template writes from the transcript.
	 * @param request - The structuring
	 * @param notePath - The note's path at each read, which a move a
	 *   Templater command left running may change while the model answers
	 * @param settings - The run's settings
	 * @param template - The template to apply
	 */
	private async buildNote(
		request: StructureRequest,
		notePath: NotePathNow,
		settings: AudioRecorderSettings,
		template: { readonly name: string; readonly body: string },
	): Promise<TemplateNote> {
		const { file, source, signal } = request;
		const transcript = transcriptFromLines(source);
		// No timecode written here is a link: the note usually holds the
		// transcript already, and the reader takes every line that links the
		// recording as a transcript line, so a link in a turn, a quote or the
		// chapter list would come back as a line of its own. One builder for
		// every output keeps the rule in one place.
		const links: TimecodeLinkBuilder = (_seconds, label) => label;
		const options = transcriptMarkdownOptions(settings);
		const facts = {
			app: this.app,
			settings,
			recording: file,
			get notePath(): string {
				return notePath();
			},
			transcript,
		};
		const chapterMarkers = chaptersOf(
			await this.sidecar.getMarkers(file.path),
		);
		return new TemplatePass({
			template: template.body,
			templateName: template.name,
			source: facts,
			transcriptMarkdown: formatTranscriptMarkdown(
				transcript,
				options,
				links,
			),
			expandPrompt: promptExpander(facts),
			rendering: noteRendering(
				transcript,
				options,
				links,
				transcriptChapters(chapterMarkers),
			),
			chapters: formatChapterOutline(chapterMarkers, links),
			...templatePassCalls(settings, {
				createLlm: this.createLlm,
				costSink: this.costSink,
			}),
			signal,
		}).run();
	}

	/**
	 * Writes the note where the run sends it, and records which template
	 * wrote it.
	 * @param request - The structuring
	 * @param settings - The run's settings
	 * @param note - The note the template wrote
	 * @param template - The template applied
	 */
	private async insert(
		request: StructureRequest,
		settings: AudioRecorderSettings,
		note: TemplateNote,
		template: { readonly id: string; readonly name: string },
	): Promise<StructureOutcome> {
		const { file, notePath } = request;
		const written = await writeTemplateNote(this.app, {
			recording: file,
			notePath,
			markdown: note.markdown,
			heading: settings.transcriptHeading,
			templateName: template.name,
			properties: note.properties,
			output: request.output ?? settings.llmTemplateOutput,
		});
		if (written === null) {
			return { written: false, message: unwrittenMessage(request) };
		}
		try {
			await this.sidecar.recordAppliedTemplate(file.path, {
				profileId: template.id,
				name: template.name,
				appliedAt: new Date().toISOString(),
			});
		} catch (error) {
			// The note is written and the calls are paid for; reporting a
			// failure would have the user run it again, for a second copy and
			// a second bill. Only the default of the next run is lost.
			console.warn(
				`${PLUGIN_LOG_PREFIX} Could not record the template applied to ${file.path}:`,
				error,
			);
		}
		return {
			written: true,
			message: `Structured ${file.name} with "${template.name}" into ${written}.`,
		};
	}

	/**
	 * What a structuring that did not finish tells the user.
	 * @param request - The structuring
	 * @param error - Why it stopped
	 */
	private failure(
		request: StructureRequest,
		error: unknown,
	): StructureOutcome {
		if (request.signal?.aborted) {
			return { written: false, message: 'Structuring cancelled.' };
		}
		console.warn(
			`${PLUGIN_LOG_PREFIX} Structuring ${request.file.path} failed:`,
			error,
		);
		return {
			written: false,
			message: `Could not structure the transcript: ${errorMessage(error)}`,
		};
	}
}
