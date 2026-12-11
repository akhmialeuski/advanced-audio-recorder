/**
 * The rows of the transcription dialog that pick the prompt profile, or the
 * note template and where its note goes, of the post-processing task chosen
 * for the run.
 *
 * Which summary prompt or which template suits a recording is a choice made
 * per recording as often as once in the settings: a daily sync and a lecture
 * go through the same task and want different templates. The row offers the
 * profiles of the task's own kind, under the name the settings give that
 * kind's selection, so the two read as the same choice.
 * @module ui/taskProfilePicker
 */

import type { ProfileTextSource } from '../settings/ProfileTextSource';
import { profileKind } from '../settings/profileKinds';
import { PROMPT_KIND_OF_TASK } from '../settings/profileResolution';
import { TEMPLATE_OUTPUT_OPTIONS } from '../settings/labels';
import type { TemplateOutput } from '../transcription/llmPostProcess';
import { optionLabel } from '../transcription/runOptionTables';
import {
	routeReasonText,
	type TemplateRoute,
	unknownTemplateText,
} from '../templates/templateRouting';
import {
	ProfileKindId,
	profilesOfKind,
	selectedProfile,
	selectedProfileId,
	setSelectedProfileId,
} from '../settings/profiles';
import {
	addDropdown,
	type SettingsSectionContext,
} from '../settings/settingControls';

/** What the row reports a pick to, so it is remembered for the next run. */
export type ProfilePicked = (kind: ProfileKindId, id: string) => void;

/**
 * The line under the row: what chose the template while it is still the one
 * the note called for, then where the profile's text comes from.
 * @param ctx - The dialog's controls, over the run's settings
 * @param profileText - Says where the picked profile's text comes from
 * @param kindId - The kind the row picks
 * @param route - What the note called for; none for a run without a template
 */
function pickerDescription(
	ctx: SettingsSectionContext,
	profileText: ProfileTextSource,
	kindId: ProfileKindId,
	route: TemplateRoute | undefined,
): string {
	const profile = selectedProfile(ctx.settings, kindId);
	const routed =
		route !== undefined &&
		profile !== undefined &&
		profile.id === route.templateId;
	return [
		routed ? unknownTemplateText(route, profile.name) : '',
		routed ? `Applies, ${routeReasonText(route)}.` : '',
		profileText.status(profile),
	]
		.filter((sentence) => sentence !== '')
		.join(' ');
}

/**
 * Adds a row of the dialog that picks a profile of one kind for the run. Every
 * picker of the dialog is this row, so each is named for its kind, offers None
 * under the kind's own label, and remembers the pick the same way.
 * @param ctx - The dialog's controls, over the run's settings
 * @param kindId - The kind the row picks
 * @param desc - What the row says under its name
 * @param onPicked - Told of each pick
 */
export function addProfilePicker(
	ctx: SettingsSectionContext,
	kindId: ProfileKindId,
	desc: string | DocumentFragment,
	onPicked: ProfilePicked,
): void {
	const s = ctx.settings;
	const kind = profileKind(kindId);
	addDropdown(ctx, {
		name: kind.selectionName,
		desc,
		options: [
			{ value: '', label: kind.noneLabel },
			...profilesOfKind(s.profiles, kindId).map((profile) => ({
				value: profile.id,
				label: profile.name,
			})),
		],
		// A stored id whose profile was removed reads as None.
		get: () => selectedProfileId(s, kindId),
		set: (id) => {
			// Affects this run, and is reported so it is remembered as the
			// next one's.
			setSelectedProfileId(s, kindId, id);
			onPicked(kindId, id);
		},
		// Drawn again so the line naming the profile's text and the estimate,
		// which counts a template's calls, follow the pick.
		rerender: true,
	});
}

/**
 * Adds the row picking the profile of the run's post-processing task.
 * @param ctx - The dialog's controls, over the run's settings
 * @param profileText - Says where the picked profile's text comes from
 * @param onPicked - Told of each pick
 * @param route - Which template the note calls for, shown while it is picked
 */
export function addTaskProfilePicker(
	ctx: SettingsSectionContext,
	profileText: ProfileTextSource,
	onPicked: ProfilePicked,
	route?: TemplateRoute,
): void {
	const s = ctx.settings;
	const kindId = PROMPT_KIND_OF_TASK[s.llmPostProcessTask];
	addProfilePicker(
		ctx,
		kindId,
		pickerDescription(ctx, profileText, kindId, route),
		onPicked,
	);
	if (kindId === ProfileKindId.LlmTemplate) {
		// For this run only, as the destination row above is.
		addDropdown(ctx, {
			name: optionLabel('output'),
			options: TEMPLATE_OUTPUT_OPTIONS,
			get: () => s.llmTemplateOutput,
			set: (value) => (s.llmTemplateOutput = value as TemplateOutput),
		});
	}
}
