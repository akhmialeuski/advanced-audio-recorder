/**
 * Post-processing a transcript with a language model.
 * @module settings/sections/llmSection
 */

import { LLM_JOBS } from '../../transcription/llm/vendors';
import {
	LLM_TASK_LABELS,
	TASK_STYLE_LABELS,
	TEMPLATE_OUTPUT_LABELS,
} from '../labels';
import {
	LlmTask,
	writesTemplateNote,
} from '../../transcription/llmPostProcess';
import {
	SETTINGS_SECTION_CLASS,
	type SettingsDefinitionContext,
} from './context';
import { profileCatalogues } from './profilesSection';
import { ProfileSection } from '../profileKinds';
import { engineChoiceRow } from './rowHelpers';
import type { SettingDefinitionItem } from 'obsidian';
import { optionLabel } from '../../transcription/runOptionTables';

/**
 * LLM post-processing: the switch, the engine that writes it, and the task and
 * prompt profiles that steer it. Nothing here is shared with the other two LLM
 * jobs any more - each names its own engine beside its own switch - so the rows
 * follow this feature alone.
 *
 * The prompt is a catalogue rather than a field: each task keeps its own named
 * prompts, so a standup and a client call are two profiles instead of one text
 * area rewritten between runs. The task decides which catalogue is shown, so
 * the block always holds exactly the prompts being chosen between.
 * @param ctx - Everything the tree reads from the tab
 */
export function llmGroup(
	ctx: SettingsDefinitionContext,
): SettingDefinitionItem[] {
	const settings = ctx.settings;
	const postProcessing = (): boolean =>
		settings.transcriptionEnabled && settings.llmPostProcessEnabled;
	return [
		{
			type: 'group',
			cls: SETTINGS_SECTION_CLASS,
			heading: 'LLM post-processing',
			visible: (): boolean => settings.transcriptionEnabled,
			items: [
				{
					name: optionLabel('postprocess'),
					aliases: ['ai', 'summary', 'cleanup', 'gpt'],
					desc: 'Clean up punctuation and formatting, or summarize the transcript with an LLM.',
					control: { type: 'toggle', key: 'llmPostProcessEnabled' },
				},
				engineChoiceRow(
					optionLabel('llm'),
					'Which engine writes the post-processed transcript. Set it up under Engines.',
					LLM_JOBS.postProcess.key,
					postProcessing,
				),
				{
					name: optionLabel('task'),
					desc: 'Clean up, summarize into key points, translate, apply a custom instruction, or build the note from a template.',
					visible: postProcessing,
					control: {
						type: 'dropdown',
						key: 'llmPostProcessTask',
						options: LLM_TASK_LABELS,
					},
				},
				{
					name: optionLabel('target'),
					aliases: ['language', 'target language'],
					desc: 'Language the translation is written in. Leave empty for English. The original transcript is kept alongside it.',
					visible: (): boolean =>
						postProcessing() &&
						settings.llmPostProcessTask === LlmTask.Translate,
					control: {
						type: 'text',
						key: 'llmTranslateTargetLanguage',
						placeholder: 'English',
					},
				},
				// The prompt profiles of whichever task is selected: each kind
				// answers the task itself, so this is one entry, not a branch.
				...profileCatalogues(ctx, ProfileSection.Llm),
				{
					name: optionLabel('output'),
					aliases: ['separate note', 'properties', 'frontmatter'],
					desc: "Where the note a template writes goes: into the recording's note under the transcript heading, or into a note of its own next to the recording, with a link to it in the recording's note. A part with property= writes the frontmatter of whichever note that is.",
					visible: (): boolean =>
						settings.transcriptionEnabled &&
						writesTemplateNote(settings),
					control: {
						type: 'dropdown',
						key: 'llmTemplateOutput',
						options: TEMPLATE_OUTPUT_LABELS,
					},
				},
				{
					name: optionLabel('taskstyle'),
					aliases: ['dataview', 'tasks plugin', 'checklist'],
					desc: 'How a tasks part of a note template writes who does it and by when. A part that sets style= keeps its own.',
					visible: (): boolean =>
						settings.transcriptionEnabled &&
						writesTemplateNote(settings),
					control: {
						type: 'dropdown',
						key: 'llmTemplateTaskStyle',
						options: TASK_STYLE_LABELS,
					},
				},
			],
		},
	];
}
