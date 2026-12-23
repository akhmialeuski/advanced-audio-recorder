/**
 * The "Structure transcript with a template" action: the dialog it opens and
 * the command line run it answers, which share one structurer and one way of
 * finding the recording's transcript and note.
 * @module actions/file/structureTranscript
 */

import { type CliData, type CliFlags, Notice } from 'obsidian';
import { loadTranscriptLines } from '../../chapters/transcriptSources';
import {
	choiceParam,
	cliChoice,
	cliText,
	valueParam,
} from '../../obsidian/cliArgs';
import { TEMPLATE_OUTPUT_OPTIONS } from '../../settings/labels';
import { TEMPLATE_PARAM } from '../../transcription/runOptionTables';
import { isRefusal, type Refusable } from '../../utils/refusal';
import {
	ProfileKindId,
	findProfile,
	profilesOfKind,
} from '../../settings/profiles';
import { routedNoteOf } from '../../transcription/runFacts';
import {
	routedTemplateId,
	routeTemplate,
	unknownTemplateText,
} from '../../templates/templateRouting';
import { TranscriptStructurer } from '../../transcription/TranscriptStructurer';
import {
	StructureTranscriptModal,
	openingTemplateId,
} from '../../ui/StructureTranscriptModal';
import type { ActionServices } from '../core/actionServices';
import type { AudioRecorderSettings } from '../../settings/settingsSchema';
import {
	answerOnDefaultPreset,
	settingsWithDefaultPreset,
} from '../../transcription/runPreset';
import { type FileContext, actionNotePath } from './FileContext';

/** The places the note goes, as `output=` takes them. */
const OUTPUT_VALUES = TEMPLATE_OUTPUT_OPTIONS.map((option) => option.value);

/** The parameters of the structure command, beyond its target. */
export const STRUCTURE_PARAMS: CliFlags = {
	template: valueParam(
		'<template>',
		'Note template profile, by name. Defaults to the one this recording was last structured with.',
	),
	output: choiceParam(
		OUTPUT_VALUES,
		"Into the recording's note, or a note of its own next to the recording. Defaults to the setting.",
	),
};

/**
 * The settings a structuring runs on: the default preset over the plugin's,
 * as a transcription the dialog starts runs on, so its engine, its model, its
 * dictionary and the note template its file carries reach the note it
 * structures as they reach the one it transcribes.
 * @param services - The action services
 */
function presetSettings(services: ActionServices): AudioRecorderSettings {
	return settingsWithDefaultPreset(services.getSettings()).settings;
}

/**
 * The structurer an action runs, over the services every action shares.
 * @param services - The action services
 * @param getSettings - The settings it runs on
 */
function structurerOf(
	services: ActionServices,
	getSettings: () => AudioRecorderSettings,
): TranscriptStructurer {
	return new TranscriptStructurer(
		services.app,
		getSettings,
		services.recordingSidecar,
		{
			costSink: services.transcriptionCosts,
			unloadToken: services.unloadToken,
		},
	);
}

/**
 * The note the structured note goes into: the one the action names, never the
 * recording itself.
 * @param context - The recording and how it was reached
 * @returns The note's path, '' for none
 */
function targetNote(context: FileContext): string {
	const path = actionNotePath(context);
	return path === context.file.path ? '' : path;
}

/**
 * Opens the dialog for the recording.
 * @param context - The recording and how it was reached
 */
export function openStructureTranscript(context: FileContext): void {
	const { file, services } = context;
	const { problem } = settingsWithDefaultPreset(services.getSettings());
	if (problem !== null) {
		new Notice(problem);
	}
	const getSettings = (): AudioRecorderSettings => presetSettings(services);
	new StructureTranscriptModal(services.app, file, {
		getSettings,
		structurer: structurerOf(services, getSettings),
		sidecar: services.recordingSidecar,
		notePath: targetNote(context),
	}).open();
}

/**
 * The template a command line run applies: the one named, matched without
 * regard to case, else the dialog's default.
 * @param context - The recording
 * @param settings - The settings the run is on
 * @param name - The name typed, null for none
 * @param notePath - The note whose rules choose the template; '' for none
 * @returns The template's id with the sentence saying the note's property
 *   named no template ('' when it did not), or the answer when no template
 *   fits
 */
async function cliTemplate(
	context: FileContext,
	settings: AudioRecorderSettings,
	name: string | null,
	notePath: string,
): Promise<Refusable<{ id: string; unknown: string }>> {
	const templates = profilesOfKind(
		settings.profiles,
		ProfileKindId.LlmTemplate,
	);
	if (name !== null) {
		const named = templates.find(
			(template) => template.name.toLowerCase() === name.toLowerCase(),
		);
		return named
			? { value: { id: named.id, unknown: '' } }
			: {
					refusal: `No note template is called "${name}". There are: ${templates.map((template) => template.name).join(', ') || 'none'}.`,
				};
	}
	const route = routeTemplate(
		settings,
		routedNoteOf(context.services.app, notePath),
	);
	const id = await openingTemplateId(
		settings,
		context.services.recordingSidecar,
		context.file.path,
		routedTemplateId(route),
	);
	// The id is '' when there is no template at all; any other is one of
	// them, so finding it is the one check for both.
	const used = findProfile(templates, id);
	if (!used) {
		return { refusal: 'There is no note template yet.' };
	}
	// A property naming no template falls back to the settings' selection,
	// or past it to the template last applied when nothing is selected, and
	// the answer names the one used before what the run did.
	return {
		value: { id: used.id, unknown: unknownTemplateText(route, used.name) },
	};
}

/**
 * Structures a recording's transcript from the command line, into the note
 * named beside it, or into a note of its own when none is named.
 * @param context - The recording and the note
 * @param args - The arguments as typed
 * @returns The answer
 */
export async function structureTranscriptFromCli(
	context: FileContext,
	args: CliData,
): Promise<string> {
	return answerOnDefaultPreset(context.services.getSettings(), (settings) =>
		structureOnSettings(context, args, settings),
	);
}

/**
 * Structures a transcript from the command line on the settings given.
 * @param context - The recording and the note
 * @param args - The arguments as typed
 * @param settings - The settings, read once, the default preset over them
 * @returns The answer
 */
async function structureOnSettings(
	context: FileContext,
	args: CliData,
	settings: AudioRecorderSettings,
): Promise<string> {
	const { file, services } = context;
	const output = cliChoice(args, 'output', OUTPUT_VALUES);
	if (isRefusal(output)) {
		return output.refusal;
	}
	const notePath = targetNote(context);
	const picked = await cliTemplate(
		context,
		settings,
		cliText(args, TEMPLATE_PARAM),
		notePath,
	);
	if (isRefusal(picked)) {
		return picked.refusal;
	}
	const template = picked.value;
	const source = await loadTranscriptLines(
		services.app,
		file,
		services.recordingSidecar,
	);
	if (!source || source.lines.length === 0) {
		return `No transcript found for ${file.path}. Transcribe it first.`;
	}
	const outcome = await structurerOf(services, () => settings).structure({
		file,
		notePath,
		templateId: template.id,
		output: output.value ?? undefined,
		source,
	});
	return [template.unknown, outcome.message]
		.filter((sentence) => sentence !== '')
		.join(' ');
}
