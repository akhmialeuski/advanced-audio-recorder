/**
 * The two-pass mode that biases a second run on context mined from the first.
 * @module settings/sections/transcriptionAdvancedSection
 */

import { optionHelp } from '../../transcription/runOptionHelp';
import {
	ADVANCED_SECOND_PASS_RATIO_STEP,
	MAX_ADVANCED_SECOND_PASS_MIN_RATIO,
	MIN_ADVANCED_SECOND_PASS_MIN_RATIO,
} from '../../constants';
import { stepperControl } from '../../obsidian/stepperControl';
import { LLM_JOBS } from '../../transcription/llm/vendors';
import { ProfileSection } from '../profileKinds';
import {
	SETTINGS_SECTION_CLASS,
	type SettingsDefinitionContext,
} from './context';
import { profileCatalogues } from './profilesSection';
import { engineChoiceRow } from './rowHelpers';
import type { SettingDefinitionItem } from 'obsidian';
import { optionLabel } from '../../transcription/runOptionTables';

/**
 * The advanced transcription block: dictionary term biasing and the two-pass
 * mode, both behind a master switch that is off for a plain run.
 * @param ctx - Everything the tree reads from the tab
 * @param section - The block whose profile catalogues belong here
 */
export function transcriptionAdvancedGroup(
	ctx: SettingsDefinitionContext,
	section: ProfileSection,
): SettingDefinitionItem {
	const settings = ctx.settings;
	const advanced = (): boolean =>
		settings.transcriptionEnabled &&
		settings.transcriptionAdvancedSettingsEnabled;
	return {
		type: 'group',
		cls: SETTINGS_SECTION_CLASS,
		heading: 'Advanced',
		visible: (): boolean => settings.transcriptionEnabled,
		items: [
			{
				name: optionLabel('advanced'),
				desc: optionHelp('advanced', settings),
				control: {
					type: 'toggle',
					key: 'transcriptionAdvancedSettingsEnabled',
				},
			},
			{
				name: optionLabel('twopass'),
				desc: optionHelp('twopass', settings),
				visible: advanced,
				control: {
					type: 'toggle',
					key: 'transcriptionAdvancedEnabled',
				},
			},
			engineChoiceRow(
				optionLabel('agentsllm'),
				optionHelp('agentsllm', settings),
				LLM_JOBS.contextAgents.key,
				(): boolean =>
					advanced() && settings.transcriptionAdvancedEnabled,
			),
			{
				name: optionLabel('safeguard'),
				desc: optionHelp('safeguard', settings),
				visible: (): boolean =>
					advanced() && settings.transcriptionAdvancedEnabled,
				control: stepperControl({
					key: 'advancedSecondPassMinRatio',
					min: MIN_ADVANCED_SECOND_PASS_MIN_RATIO,
					max: MAX_ADVANCED_SECOND_PASS_MIN_RATIO,
					step: ADVANCED_SECOND_PASS_RATIO_STEP,
				}),
			},
			// The profiles this block owns, inside the block that gates them.
			...profileCatalogues(ctx, section),
		],
	};
}
