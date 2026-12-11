/**
 * What every row that sets an option of a run says under its name, and when
 * it cannot be changed.
 *
 * The settings and the Transcribe dialog once each wrote their own sentence
 * and their own rule for when a row is disabled, and the sentences drifted
 * (the dialog still said the length safeguard "stays in settings" after it
 * became an option of a run). Both read the sentence and the rule from here,
 * once per option. A surface still decides whether it shows a sentence at
 * all: the dialog keeps most rows bare, so it stays short. A preset's form
 * shows every option, since a preset stores all of them, so it disables none
 * and keeps its own placement notes.
 * @module transcription/runOptionHelp
 */

import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	diarizationUnavailableNote,
	effectiveDiarize,
	providerSupportsDiarization,
	providerSupportsSpeechTranslation,
	wordTimestampsNote,
	wordTimestampsSelectable,
} from './providers/capabilities';
import {
	AGENTS_ENGINE_PARAM,
	CHAPTERS_ENGINE_PARAM,
	ENGINE_PARAM,
	LLM_ENGINE_PARAM,
	POSTPROCESS_PARAM,
	TASK_PARAM,
} from './runOptionTables';

/** What the rows of one option say, and when they can be changed. */
interface OptionHelp {
	/**
	 * The sentence under the row's name, for the settings it would run on.
	 * @param settings - The settings the row edits
	 */
	readonly text: (settings: AudioRecorderSettings) => string;
	/**
	 * Whether the option can take effect with these settings; a row that
	 * cannot is shown disabled, its sentence saying why. Absent for an option
	 * that always can.
	 * @param settings - The settings the row edits
	 */
	readonly settable?: (settings: AudioRecorderSettings) => boolean;
}

/**
 * The help of an option whose sentence never changes.
 * @param text - The sentence
 */
function fixed(text: string): OptionHelp {
	return { text: () => text };
}

/**
 * Whether the run will label speakers: asked for, and the engine can.
 * @param settings - The settings the row edits
 */
export function labelsSpeakers(settings: AudioRecorderSettings): boolean {
	return effectiveDiarize(
		settings.transcriptionProvider,
		settings.transcriptionDiarize,
		settings,
	);
}

/** Whether the engine can label speakers at all. */
function canDiarize(settings: AudioRecorderSettings): boolean {
	return providerSupportsDiarization(
		settings.transcriptionProvider,
		settings,
	);
}

/** Whether the engine can write speech down in English. */
function canTranslateSpeech(settings: AudioRecorderSettings): boolean {
	return providerSupportsSpeechTranslation(settings.transcriptionProvider);
}

/** The sentence of a row that formats speaker labels nobody produces. */
export const NO_SPEAKERS =
	'Available only with speaker diarization: the current engine and settings produce no speaker labels.';

/** Every option with a sentence of its own, by parameter. */
const HELP: Readonly<Record<string, OptionHelp>> = {
	[ENGINE_PARAM]: fixed(
		'Which service transcribes a recording. Its endpoint, key and model are set on its page under Engines.',
	),
	[LLM_ENGINE_PARAM]: fixed(
		'Which engine writes the post-processed transcript. Set it up under Engines.',
	),
	[CHAPTERS_ENGINE_PARAM]: fixed(
		'Which engine divides a transcript into chapters. Set it up under Engines.',
	),
	[AGENTS_ENGINE_PARAM]: fixed(
		'Which engine the context agents call between the two passes. Set it up under Engines.',
	),
	diarize: {
		text: (settings) =>
			canDiarize(settings)
				? 'Request speaker labels. Speaker count is detected automatically.'
				: diarizationUnavailableNote(settings.transcriptionProvider),
		settable: canDiarize,
	},
	toenglish: {
		text: (settings) =>
			canTranslateSpeech(settings)
				? "Write the recording down in English whatever was spoken, using the engine's own translating operation. The language hint is ignored while this is on."
				: 'The selected engine has no operation that writes speech down in English.',
		settable: canTranslateSpeech,
	},
	words: {
		text: (settings) => wordTimestampsNote(settings.transcriptionProvider),
		settable: (settings) =>
			wordTimestampsSelectable(settings.transcriptionProvider),
	},
	advanced: fixed(
		'Reveal dictionary term biasing and the experimental two-pass mode. Off, a recording transcribes in a single plain pass.',
	),
	twopass: fixed(
		'Experimental. Transcribe twice: LLM agents mine the first draft for names and jargon, and the second pass re-decodes biased toward them. Roughly twice the engine cost and time, plus several LLM calls per file.',
	),
	safeguard: fixed(
		'Keep the second pass only when its text is at least this fraction of the first. A shorter biased decode lost content, so the run falls back.',
	),
	destination: fixed(
		'Insert into the note, save as a sidecar file, both, or save a file and link it.',
	),
	format: fixed('Format for the transcript sidecar file.'),
	heading: fixed('Heading inserted above the transcript (empty for none).'),
	links: fixed(
		'Render each timestamp as a #t= link that jumps the enhanced player.',
	),
	speakers: {
		text: (settings) =>
			labelsSpeakers(settings)
				? "Start each line with the speaker's name or label."
				: NO_SPEAKERS,
		settable: labelsSpeakers,
	},
	merge: {
		text: (settings) =>
			labelsSpeakers(settings)
				? 'Combine consecutive segments from the same speaker into one line.'
				: NO_SPEAKERS,
		settable: labelsSpeakers,
	},
	[POSTPROCESS_PARAM]: fixed(
		'Process the transcript with an LLM after transcribing, as the task says.',
	),
	[TASK_PARAM]: fixed(
		'Clean up, summarize into key points, translate, apply a custom instruction, or build the note from a template.',
	),
	target: fixed(
		'Language the translation is written in. Leave empty for English. The original transcript is kept alongside it.',
	),
	output: fixed(
		"Where the note a template writes goes: into the recording's note under the transcript heading, or into a note of its own next to the recording, with a link to it in the recording's note. A part with property= writes the frontmatter of whichever note that is.",
	),
	taskstyle: fixed(
		'How a tasks part of a note template writes who does it and by when. A part that sets style= keeps its own.',
	),
	chapters: fixed(
		'After transcribing, ask the LLM for titled chapters, shown in the enhanced player.',
	),
};

/** The parameters that have a sentence, for the check that each is real. */
export const HELPED_PARAMS: readonly string[] = Object.keys(HELP);

/**
 * The help of an option.
 * @param param - The parameter
 * @throws When the option has no sentence, which is a typo in the code
 */
function helpOf(param: string): OptionHelp {
	const help = HELP[param];
	if (!help) {
		throw new Error(`No sentence is declared for the option "${param}"`);
	}
	return help;
}

/**
 * What every row that sets an option says under its name.
 * @param param - The option's parameter
 * @param settings - The settings the row edits
 */
export function optionHelp(
	param: string,
	settings: AudioRecorderSettings,
): string {
	return helpOf(param).text(settings);
}

/**
 * Whether an option cannot take effect with these settings, so every row that
 * sets it is disabled.
 * @param param - The option's parameter
 * @param settings - The settings the row edits
 */
export function optionUnsettable(
	param: string,
	settings: AudioRecorderSettings,
): boolean {
	const { settable } = helpOf(param);
	return settable !== undefined && !settable(settings);
}
