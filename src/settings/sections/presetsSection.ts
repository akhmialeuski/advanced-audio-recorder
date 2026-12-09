/**
 * The presets: which one the Transcribe dialog opens with, and the list of
 * them. A preset sets every option of a run at once, so it has a block of its
 * own rather than rows among those of the transcription block.
 * @module settings/sections/presetsSection
 */

import { ProfileSection } from '../profileKinds';
import {
	SETTINGS_SECTION_CLASS,
	type SettingsDefinitionContext,
} from './context';
import { profileCatalogues } from './profilesSection';
import type { SettingDefinitionItem } from 'obsidian';

/**
 * The presets block, shown while transcription is on: there is no run for a
 * preset to set otherwise.
 * @param ctx - Everything the tree reads from the tab
 */
export function presetsGroup(
	ctx: SettingsDefinitionContext,
): SettingDefinitionItem {
	return {
		type: 'group',
		cls: SETTINGS_SECTION_CLASS,
		heading: 'Presets',
		visible: (): boolean => ctx.settings.transcriptionEnabled,
		items: profileCatalogues(ctx, ProfileSection.Presets),
	};
}
