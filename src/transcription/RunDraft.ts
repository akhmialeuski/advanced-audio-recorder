/**
 * The options of one run while the transcribe dialog shows them: the plugin's
 * settings with the picked preset laid over them, what the user changed since,
 * and the note template the note calls for. The saved settings are never
 * written; the dialog's rows write into the draft, and the run and a preset
 * saved from the dialog both read it.
 * @module transcription/RunDraft
 */

import type { App } from 'obsidian';
import { withCarriedTemplates } from '../settings/presetFile';
import {
	ProfileKindId,
	selectedProfile,
	selectedProfileId,
	setSelectedProfileId,
} from '../settings/profiles';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	routeTemplate,
	type TemplateRoute,
} from '../templates/templateRouting';
import { writesTemplateNote } from './llmPostProcess';
import { changedRunOptions, withPresetOptions } from './presetEdit';
import { routedNoteOf } from './runFacts';
import { presetBodyOf, settingsWithPreset } from './runPreset';
import { effectiveTranscriptDestination } from './transcriptOutput';

/** The options of one run, edited before it starts. */
export class RunDraft {
	/**
	 * The run's own copy of the settings. One object for the draft's whole
	 * life, because the rows already on screen write into it.
	 */
	readonly settings: AudioRecorderSettings;
	/** Why the picked preset could not be applied, null when it was. */
	problem: string | null = null;
	/**
	 * Which template the note calls for, and why. Routed again on every
	 * preset pick, since a preset starts the run's options over, and once
	 * when the run comes to write a template note.
	 */
	route: TemplateRoute | undefined;
	/** The run as the picked preset left it, which a change is told from. */
	private picked: AudioRecorderSettings;
	/**
	 * The picked preset's whole run as text, before it was fitted to the note
	 * at hand, which is what a preset saved from the draft starts from.
	 */
	private pickedBody = '';

	/**
	 * Starts on the preset picked last, as it starts on the profiles picked
	 * last.
	 * @param app - Obsidian app, which knows the note's properties
	 * @param getSettings - The plugin's live settings
	 * @param notePath - The note the run writes into now, '' for none; asked
	 *   every time because a run may rename it
	 */
	constructor(
		private readonly app: App,
		private readonly getSettings: () => AudioRecorderSettings,
		private readonly notePath: () => string,
	) {
		// Shallow copy is enough: every option edited here is a primitive.
		this.settings = { ...getSettings() };
		this.picked = this.settings;
		this.pick(selectedProfileId(this.settings, ProfileKindId.RunPreset));
	}

	/**
	 * Starts the options over from the plugin's settings with a preset laid
	 * over them, so picking a second preset does not keep what the first one
	 * set.
	 * @param presetId - Id of the preset, '' for none
	 */
	pick(presetId: string): void {
		const { settings, problem } = settingsWithPreset(
			this.getSettings(),
			presetId,
		);
		this.problem = problem;
		this.pickedBody = presetBodyOf(settings);

		Object.assign(this.settings, settings);
		this.settings.transcriptDestination = effectiveTranscriptDestination(
			this.settings.transcriptDestination,
			this.notePath() !== '',
			writesTemplateNote(this.settings),
		);

		this.route = this.routeTemplate();
		this.picked = { ...this.settings };
	}

	/** The options changed since the preset was picked, with their values. */
	changes(): [param: string, value: string][] {
		return changedRunOptions(this.picked, this.settings);
	}

	/**
	 * The picked preset's run with the changes over it, as text. What the
	 * draft itself fitted to the note at hand - a destination that needs a
	 * note, the template the note calls for - is no change of the user's and
	 * stays out of it.
	 */
	presetBody(): string {
		return withPresetOptions(
			this.getSettings(),
			this.pickedBody,
			this.changes(),
		);
	}

	/**
	 * The picked preset with the changes laid over its own text, so its
	 * remarks and the order of its lines stay as they were written.
	 * @returns The preset to store, or null when none is picked
	 */
	editedPreset(): { id: string; body: string } | null {
		const preset = selectedProfile(this.settings, ProfileKindId.RunPreset);
		return preset
			? {
					id: preset.id,
					body: withPresetOptions(
						this.getSettings(),
						preset.body,
						this.changes(),
					),
				}
			: null;
	}

	/** Counts changes from here on, once the picked preset stores them. */
	settleChanges(): void {
		this.carryProfiles();
		this.pickedBody = this.presetBody();
		this.picked = { ...this.settings };
	}

	/**
	 * Shows a preset saved from the draft as the one picked.
	 * @param id - Id the preset was stored under
	 * @param body - Its text, as {@link presetBody} gave it
	 */
	adoptSavedPreset(id: string, body: string): void {
		this.carryProfiles();
		setSelectedProfileId(this.settings, ProfileKindId.RunPreset, id);
		this.pickedBody = body;
		this.picked = { ...this.settings };
	}

	/**
	 * Routes the run once it comes to write a template note, after the draft
	 * started on a task that wrote none, and never again after that, so a
	 * template picked by hand is not overwritten by the note's rules.
	 */
	routeOnTemplateTask(): void {
		if (this.route !== undefined) {
			return;
		}

		this.route = this.routeTemplate();
		// The note's template is fitted by the draft, not changed by the
		// user, so it is no difference from the preset picked.
		this.picked.selectedProfileIds = {
			...this.picked.selectedProfileIds,
			[ProfileKindId.LlmTemplate]: selectedProfileId(
				this.settings,
				ProfileKindId.LlmTemplate,
			),
		};
	}

	/** Takes over the profiles stored since, keeping the run's templates. */
	private carryProfiles(): void {
		this.settings.profiles = withCarriedTemplates(
			this.getSettings().profiles,
			this.settings.profiles,
		);
	}

	/**
	 * Selects for the run the template its note calls for, so it shows before
	 * the run and a pick overrides it.
	 * @returns What chose it; undefined for a run without a template
	 */
	private routeTemplate(): TemplateRoute | undefined {
		if (!writesTemplateNote(this.settings)) {
			return undefined;
		}

		const route = routeTemplate(
			this.settings,
			routedNoteOf(this.app, this.notePath()),
		);
		setSelectedProfileId(
			this.settings,
			ProfileKindId.LlmTemplate,
			route.templateId,
		);

		return route;
	}
}
