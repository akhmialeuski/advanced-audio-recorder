/**
 * The kinds of profile the plugin keeps, described once each.
 *
 * A glossary, a chapter-guidance prompt, a participant roster, a
 * post-processing prompt, and a run preset are the same thing several times
 * over, and
 * {@link module:settings/profiles} now stores them as one shape. What is left
 * per kind is what a kind actually differs in: the copy, what an entry says
 * about itself, and which block of the settings shows it.
 *
 * A kind is one descriptor, and the settings build every catalogue from this
 * list rather than from a block per kind. Adding another kind is an entry
 * here, and it arrives with the same rules as the rest: a dropdown that picks
 * it, a page per profile, unique names, and the same rename and delete. The
 * control keys a kind's rows bind to come from its id, so a kind cannot be
 * declared with a key that collides with another's.
 * @module settings/profileKinds
 */

import {
	type AudioRecorderSettings,
	quickNotesAvailable,
} from './settingsSchema';
import { type Profile, ProfileKindId } from './profiles';
import { parseDictionary } from '../transcription/dictionary';
import { parseParticipantBody } from '../speakers/participantRoster';
import { RUN_PARAMS } from '../transcription/runOptionTables';
import { presetDigest } from '../transcription/presetEdit';
import { findPartProfile, PROMPT_KIND_OF_TASK } from './profileResolution';
import { RUN_VARIABLES } from '../templates/runVariables';
import type { TemplateCatalog } from '../templates/templateCatalog';
import type { TemplateHelper } from '../templates/templateHelpers';
import type { TemplateProblem } from '../templates/templateAnalysis';
import { sharedTemplateEngine } from '../templates/TemplateEngine';
import {
	NOTE_TEMPLATE_VARIABLES,
	noteTemplateEngine,
} from '../templates/noteTemplate';
import {
	checkNoteTemplate,
	declaredParts,
} from '../templates/noteTemplateCheck';

/**
 * Which block of the settings a kind's catalogue belongs to. Not stored: the
 * members only match a catalogue to the page that renders it.
 */
export const ProfileSection = {
	/** The transcription page, where an engine and its inputs are chosen. */
	Transcription: 'transcription',
	/**
	 * The presets block, right under the transcription block: a preset sets
	 * every block below it at once, so it is a block of its own rather than
	 * rows among those of one block.
	 */
	Presets: 'presets',
	/** The advanced transcription page, behind the main one. */
	Advanced: 'advanced',
	/** The automatic chapters page. */
	Chapters: 'chapters',
	/** The LLM post-processing page. */
	Llm: 'llm',
	/** The quick notes block. */
	QuickNotes: 'quickNotes',
} as const;

/** One settings block (derived from {@link ProfileSection}). */
export type ProfileSection =
	(typeof ProfileSection)[keyof typeof ProfileSection];

/** Everything the plugin knows about one kind of profile. */
export interface ProfileKind {
	/** The kind these profiles carry, and the source of its control keys. */
	readonly id: ProfileKindId;
	/** Block of the settings whose rows this kind belongs among. */
	readonly section: ProfileSection;
	/** Heading of the catalogue, e.g. "Dictionary profiles". */
	readonly heading: string;
	/** Description of the entry that opens the catalogue. */
	readonly catalogueDesc: string;
	/** Label and description of the row that picks the profile in use. */
	readonly selectionName: string;
	readonly selectionDesc: string;
	/** Label and description of the body field on a profile's page. */
	readonly bodyName: string;
	readonly bodyDesc: string;
	/** Control key namespace of the row that selects a profile. */
	readonly selectionKey: string;
	/**
	 * Control key namespace of the Source row, which chooses per profile
	 * whether its text is typed on its page or read from a note.
	 */
	readonly choiceKey: string;
	/** Control key namespace the body is bound to, per profile. */
	readonly bodyKey: string;
	/** Control key namespace of the note the body is read from, per profile. */
	readonly noteKey: string;
	/**
	 * What a profile holds, e.g. "12 names" or "no prompt", worded to follow
	 * another part of its catalogue entry.
	 */
	readonly summary: (profile: Profile) => string;
	/**
	 * What every picker of this kind calls picking no profile: plainly None,
	 * unless the kind declares otherwise.
	 */
	readonly noneLabel: string;
	/**
	 * What the entry that opens the catalogue shows for its profiles, e.g.
	 * "2 presets". Absent for the kinds whose entry names the profile in use.
	 * @param count - How many profiles of the kind there are
	 */
	readonly catalogueValue?: (count: number) => string;
	/** Whether this kind is on screen at all. */
	readonly visible: (settings: AudioRecorderSettings) => boolean;
	/**
	 * How the body is read as a template, for a kind whose body is filled in
	 * per run. Absent for a list such as a glossary, whose lines are taken as
	 * they stand.
	 */
	readonly template?: TemplateDialect;
	/**
	 * Whether a profile of this kind declares the tag and the folder of the
	 * notes it is applied to: true for a note template, which is picked by the
	 * note a run writes into.
	 */
	readonly routes?: boolean;
	/** Control key namespace of a profile's tag rule, per profile. */
	readonly routeTagKey: string;
	/** Control key namespace of a profile's folder rule, per profile. */
	readonly routeFolderKey: string;
	/**
	 * Control key namespace of the rows of a profile whose body is shown as a
	 * form, one row per option: a preset's. Each row adds its option's name.
	 */
	readonly optionKey: string;
}

/** What a body written as a template may use, and how it is checked. */
export interface TemplateDialect {
	/** The names the body may use in double braces. */
	readonly variables: TemplateCatalog;
	/** The helpers it may call. */
	readonly helpers: () => readonly TemplateHelper[];
	/**
	 * What is wrong with a body.
	 * @param body - The body as typed
	 * @param settings - The settings it is checked against, e.g. for the
	 *   profiles a note template names
	 */
	readonly check: (
		body: string,
		settings: AudioRecorderSettings,
	) => readonly TemplateProblem[];
}

/** A prompt, which names the facts of a run. */
const PROMPT_TEMPLATE: TemplateDialect = {
	variables: RUN_VARIABLES,
	helpers: () => sharedTemplateEngine().helpers,
	check: (body) => sharedTemplateEngine().validate(body, RUN_VARIABLES),
};

/**
 * A note template, which names the facts of a run, the transcript and the
 * parts a model fills.
 */
const NOTE_TEMPLATE: TemplateDialect = {
	variables: NOTE_TEMPLATE_VARIABLES,
	helpers: () => noteTemplateEngine().helpers,
	check: (body, settings) =>
		checkNoteTemplate(
			body,
			(name) => findPartProfile(settings.profiles, name) !== undefined,
		),
};

/**
 * A kind as it is declared: the keys are the id's to give, not the author's,
 * and a kind whose none is plainly None need not say so.
 */
type ProfileKindSpec = Omit<
	ProfileKind,
	| 'selectionKey'
	| 'choiceKey'
	| 'bodyKey'
	| 'noteKey'
	| 'routeTagKey'
	| 'routeFolderKey'
	| 'optionKey'
	| 'noneLabel'
> & { readonly noneLabel?: string };

/** What a picker calls picking no profile, for a kind that says nothing else. */
const NO_PROFILE_LABEL = 'None';

/**
 * Completes a declared kind with the control keys its rows bind to. The keys
 * are derived from the id rather than written out, so two kinds can no more
 * share a key than they can share an id.
 * @param spec - The kind as declared
 * @returns The kind the settings read
 */
function defineKind(spec: ProfileKindSpec): ProfileKind {
	return {
		...spec,
		noneLabel: spec.noneLabel ?? NO_PROFILE_LABEL,
		selectionKey: `profile.${spec.id}.selection`,
		choiceKey: `profile.${spec.id}.choice`,
		bodyKey: `profile.${spec.id}.body`,
		noteKey: `profile.${spec.id}.note`,
		routeTagKey: `profile.${spec.id}.routeTag`,
		routeFolderKey: `profile.${spec.id}.routeFolder`,
		optionKey: `profile.${spec.id}.option`,
	};
}

/**
 * What a body of one entry per line says about itself: how many entries a run
 * would actually use, counted the way the run counts them, so a body of blank
 * lines does not read as a full list.
 * @param count - Entries the run would use
 * @param one - Singular noun, e.g. "term"
 * @param many - Plural noun, e.g. "terms"
 */
function countSummary(count: number, one: string, many: string): string {
	if (count === 0) {
		return `no ${many}`;
	}
	return count === 1 ? `1 ${one}` : `${String(count)} ${many}`;
}

/**
 * What a prompt body says about itself. A prompt has no countable entries, so
 * the entry says whether the profile carries one at all.
 * @param profile - The profile being summarized
 * @returns The entry's summary line
 */
function promptSummary(profile: Profile): string {
	return profile.body.trim() === '' ? 'no prompt' : 'prompt set';
}

/**
 * What a note template says about itself: how many parts a model fills.
 * @param profile - The profile being summarized
 * @returns The entry's summary line
 */
function templateSummary(profile: Profile): string {
	if (profile.body.trim() === '') {
		return 'no template';
	}
	return countSummary(declaredParts(profile.body).length, 'part', 'parts');
}

/**
 * The sentence a prompt's body description ends with, naming the facts it can
 * use and where they are listed.
 * @param desc - The rest of the description
 */
function withVariables(desc: string): string {
	return `${desc} Facts of the run such as {{title}} or {{participants}} are filled in; Template variables lists them.`;
}

/** Whether the LLM post-processing pass runs at all, as configured. */
function postProcessing(settings: AudioRecorderSettings): boolean {
	return settings.transcriptionEnabled && settings.llmPostProcessEnabled;
}

/**
 * Whether a prompt kind's picker is shown: post-processing is on and its task
 * is the one the kind holds the prompt of. Read from PROMPT_KIND_OF_TASK, the
 * one map from a task to its kind, so a kind cannot be shown for a task that
 * map does not give it.
 * @param kind - The prompt kind
 * @returns The visibility rule of its picker
 */
function runsTaskOf(
	kind: ProfileKindId,
): (settings: AudioRecorderSettings) => boolean {
	return (settings) =>
		postProcessing(settings) &&
		PROMPT_KIND_OF_TASK[settings.llmPostProcessTask] === kind;
}

/**
 * The description of the row that picks a prompt for a task the plugin ships a
 * prompt for. Cleanup and summary run their built-in prompt when no profile
 * applies, so both say so in the same words.
 * @param what - What the prompt steers, e.g. "the cleanup pass"
 * @returns The row's description
 */
function promptSelectionDesc(what: string): string {
	return `Prompt used for ${what}; None falls back to the built-in default.`;
}

/**
 * What a preset holds, for its catalogue entry.
 * @param profile - The preset
 * @returns The number of options it sets, or that its text does not read
 */
function presetSummary(profile: Profile): string {
	const digest = presetDigest(profile.body);
	if (digest === null) {
		return 'an option that cannot be read';
	}
	return digest === '' ? 'no options' : digest;
}

/**
 * Every kind of profile, in the order the settings show them. Which block each
 * one belongs to is the kind's own `section`, and the settings tree filters the
 * catalogues it built from this list by it, so there is no second answer here
 * to the same question.
 */
export const PROFILE_KINDS: readonly ProfileKind[] = [
	defineKind({
		id: ProfileKindId.RunPreset,
		section: ProfileSection.Presets,
		heading: 'Transcription presets',
		catalogueDesc:
			'Named sets of every option of a run: the engines and their models, the language, the switches and the profiles. Pick one in the Transcribe dialog to set them all at once.',
		selectionName: 'Default preset',
		selectionDesc:
			'Preset every run starts from: the Transcribe dialog, a run after recording, the queue, the command line, Transcribe the parts that failed, Structure transcript and Generate chapters. Default runs on the general settings.',
		noneLabel: 'Default (general settings)',
		// The Default preset row right above already names the one in use;
		// the entry says what the list holds instead of repeating it.
		catalogueValue: (count) => countSummary(count, 'preset', 'presets'),
		bodyName: 'Options',
		bodyDesc: `One option per line as name: value. The names are those of the transcribe command: ${RUN_PARAMS.join(', ')}.`,
		summary: presetSummary,
		visible: (settings) => settings.transcriptionEnabled,
	}),
	defineKind({
		id: ProfileKindId.Participants,
		section: ProfileSection.Transcription,
		heading: 'Participant profiles',
		catalogueDesc:
			'Named rosters of people. The one a run carries is written into the recording, so renaming speakers suggests the right names.',
		selectionName: 'Participant profile',
		selectionDesc:
			'Roster offered by default in the Transcribe dialog; None carries no names.',
		bodyName: 'Participants',
		bodyDesc:
			'One name per line. Blank lines and duplicates are ignored, and a name applied in the rename dialog is added here.',
		summary: (profile) =>
			countSummary(
				parseParticipantBody(profile.body).length,
				'name',
				'names',
			),
		visible: (settings) =>
			settings.transcriptionEnabled && settings.transcriptionDiarize,
	}),
	defineKind({
		id: ProfileKindId.Dictionary,
		section: ProfileSection.Advanced,
		heading: 'Dictionary profiles',
		catalogueDesc:
			'Named glossaries of names, abbreviations, and domain terms. Pick one, or None, per run in the Transcribe dialog.',
		selectionName: 'Dictionary profile',
		selectionDesc:
			'Glossary offered by default in the Transcribe dialog; None applies no terms.',
		bodyName: 'Terms',
		bodyDesc:
			'One term per line. A term may contain spaces; blank lines and case-insensitive duplicates are ignored.',
		summary: (profile) =>
			countSummary(parseDictionary(profile.body).length, 'term', 'terms'),
		visible: (settings) =>
			settings.transcriptionEnabled &&
			settings.transcriptionAdvancedSettingsEnabled,
	}),
	defineKind({
		id: ProfileKindId.ChapterPrompt,
		section: ProfileSection.Chapters,
		heading: 'Chapter guidance profiles',
		catalogueDesc:
			'Named prompts describing how to divide a recording into chapters. The response format is fixed, so editing one is safe.',
		selectionName: 'Chapter guidance profile',
		selectionDesc:
			'Prompt used by default when chapters are generated; None leaves the base behaviour.',
		bodyName: 'Guidance prompt',
		bodyDesc: withVariables(
			'How to divide the recording into chapters. Appended to the fixed base prompt; blank leaves the base behaviour.',
		),
		template: PROMPT_TEMPLATE,
		summary: promptSummary,
		// Follows the chapters switch alone: the guidance steers a generation,
		// and a generation is offered on any recording that already has a
		// transcript, whether or not this vault still transcribes new ones.
		visible: (settings) => settings.transcriptionAutoChaptersEnabled,
	}),
	defineKind({
		id: ProfileKindId.LlmCleanup,
		section: ProfileSection.Llm,
		heading: 'Cleanup prompt profiles',
		catalogueDesc:
			'Named system instructions for the cleanup pass. Keep one per kind of recording instead of rewriting the single prompt each time.',
		selectionName: 'Cleanup prompt profile',
		selectionDesc: promptSelectionDesc('the cleanup pass'),
		bodyName: 'Cleanup prompt',
		bodyDesc: withVariables(
			'System instruction for the cleanup pass. The transcript language, or every language of a transcript that switches language, is appended automatically.',
		),
		template: PROMPT_TEMPLATE,
		summary: promptSummary,
		visible: runsTaskOf(ProfileKindId.LlmCleanup),
	}),
	defineKind({
		id: ProfileKindId.LlmSummary,
		section: ProfileSection.Llm,
		heading: 'Summary prompt profiles',
		catalogueDesc:
			'Named system instructions for the summary pass, so a standup and a client call can be summarized on their own terms.',
		selectionName: 'Summary prompt profile',
		selectionDesc: promptSelectionDesc('the summary pass'),
		bodyName: 'Summary prompt',
		bodyDesc: withVariables(
			'System instruction for the summary pass. The transcript language is appended automatically.',
		),
		template: PROMPT_TEMPLATE,
		summary: promptSummary,
		visible: runsTaskOf(ProfileKindId.LlmSummary),
	}),
	defineKind({
		id: ProfileKindId.LlmTranslate,
		section: ProfileSection.Llm,
		heading: 'Translation prompt profiles',
		catalogueDesc:
			'Named system instructions for the translation pass. Keep one per target audience instead of rewriting the single prompt each time.',
		selectionName: 'Translation prompt profile',
		selectionDesc: promptSelectionDesc('the translation pass'),
		bodyName: 'Translation prompt',
		bodyDesc: withVariables(
			'System instruction for the translation pass. The target language is appended automatically.',
		),
		template: PROMPT_TEMPLATE,
		summary: promptSummary,
		visible: runsTaskOf(ProfileKindId.LlmTranslate),
	}),
	defineKind({
		id: ProfileKindId.LlmCustom,
		section: ProfileSection.Llm,
		heading: 'Custom instruction profiles',
		catalogueDesc:
			'Named instructions applied to the transcript verbatim. One per task you run the transcript through.',
		selectionName: 'Custom instruction profile',
		// Not the shared sentence: the custom task ships no prompt of its own,
		// so None leaves the model with a neutral instruction to do something
		// unstated rather than with a default worth running.
		selectionDesc:
			'Instruction used for the custom task; None leaves only a neutral instruction, so the pass does little.',
		bodyName: 'Custom instruction',
		bodyDesc: withVariables(
			'System instruction applied to the transcript text, sent verbatim apart from the facts below: no language clause is added.',
		),
		template: PROMPT_TEMPLATE,
		summary: promptSummary,
		visible: runsTaskOf(ProfileKindId.LlmCustom),
	}),
	defineKind({
		id: ProfileKindId.LlmTemplate,
		section: ProfileSection.Llm,
		heading: 'Note template profiles',
		catalogueDesc:
			'Named note templates: Markdown with parts a model fills from the transcript, such as a summary, decisions or action items. Keep one per kind of meeting.',
		selectionName: 'Note template profile',
		// Not the shared sentence: there is no built-in template to fall back
		// on, so None leaves the transcript as it is.
		selectionDesc:
			'Template the note is built from; None leaves the transcript as it is.',
		bodyName: 'Note template',
		bodyDesc:
			'Markdown written into the note. {{#part "summary" format="bullets" max=3}}instruction{{/part}} marks a part the model fills, profile="Name" takes its instruction from a cleanup, summary or custom prompt profile, {{transcript}} writes the transcript, and facts of the run such as {{title}} are filled in. Template variables lists them all.',
		template: NOTE_TEMPLATE,
		routes: true,
		summary: templateSummary,
		visible: runsTaskOf(ProfileKindId.LlmTemplate),
	}),
	defineKind({
		id: ProfileKindId.QuickNote,
		section: ProfileSection.QuickNotes,
		heading: 'Quick note profiles',
		catalogueDesc:
			'Named instructions a dictated quick note is rewritten with before it is inserted: tidy it up, turn it into a list, or format it as a task.',
		selectionName: 'Quick note profile',
		// Not the shared sentence: quick notes ship no prompt of their own,
		// and None is the plain dictation the feature starts out as.
		selectionDesc:
			'Instruction the dictated text is rewritten with; None inserts the text as it was recognized.',
		bodyName: 'Instruction',
		bodyDesc:
			'Instruction the dictated text is rewritten with, sent verbatim. A separate rewrite engine receives it as the system instruction. With Google Gemini on both engine rows, it travels in the transcription request instead. Ask for the rewritten text alone, since the answer is inserted as it comes back.',
		summary: promptSummary,
		visible: quickNotesAvailable,
	}),
];

/**
 * One kind of profile as declared, or undefined for a kind none declares:
 * for a reader that should say less rather than fail on a profile whose kind
 * a later version retired.
 * @param id - The kind
 */
export function findProfileKind(id: ProfileKindId): ProfileKind | undefined {
	return PROFILE_KINDS.find((item) => item.id === id);
}

/**
 * One kind of profile, as declared.
 * @param id - The kind
 * @throws When the kind is declared nowhere, which no id of the enum is
 */
export function profileKind(id: ProfileKindId): ProfileKind {
	const kind = findProfileKind(id);
	if (!kind) {
		throw new Error(`No profile kind "${id}" is declared`);
	}
	return kind;
}
