/**
 * The dialog that structures a recording's existing transcript with a note
 * template: it finds the transcript, offers the templates with the one this
 * recording was last structured with picked, shows what the run will cost,
 * and inserts the note. Built the way the chapter dialog is, since it is the
 * same move for a different result: a paid LLM step over a transcript the
 * recording already has, with somewhere to cancel it from.
 * @module ui/StructureTranscriptModal
 */

import { Notice, Setting } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../constants';
import type { App, TFile } from 'obsidian';
import {
	loadTranscriptLines,
	type TranscriptLinesSource,
	type TranscriptSectionReader,
} from '../chapters/transcriptSources';
import {
	ProfileKindId,
	findProfile,
	profilesOfKind,
	selectedProfileId,
	setSelectedProfileId,
} from '../settings/profiles';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { LlmTask, TemplateOutput } from '../transcription/llmPostProcess';
import { TEMPLATE_OUTPUT_OPTIONS } from '../settings/labels';
import {
	estimateStepCost,
	formatUsd,
	LlmJobId,
	routedNoteOf,
} from '../transcription/api';
import {
	routedTemplateId,
	routeReasonText,
	routeTemplate,
	type TemplateRoute,
	unknownTemplateText,
} from '../templates/templateRouting';
import type { TranscriptStructurer } from '../transcription/TranscriptStructurer';
import { CancellationSource } from '../utils/cancellation';
import { formatTimecode } from '../utils/TimeUtils';
import { PluginModal } from './PluginModal';
import { optionLabel } from '../transcription/runOptionTables';
import { profileKind } from '../settings/profileKinds';

/** Collaborators the dialog needs, injected by the action registry. */
export interface StructureTranscriptModalOptions {
	/** Returns the current settings. */
	readonly getSettings: () => AudioRecorderSettings;
	/** Applies the template and inserts the note. */
	readonly structurer: TranscriptStructurer;
	/** Where the recording's transcript and last template are read. */
	readonly sidecar: TranscriptSectionReader;
	/**
	 * The recording's note, which the result goes into or links to; '' when
	 * there is none, and the result is written as a note of its own.
	 */
	readonly notePath: string;
}

/**
 * The template the dialog opens on: the one the run's preset file or a rule
 * of the note calls for, else the one this recording was structured with, else the selected one,
 * else the first; each only while it still exists.
 * @param settings - The current settings
 * @param applied - Id of the template last applied to the recording
 * @param routed - Id of the template the preset file or a rule of the note
 *   calls for
 * @returns The id, '' when there is no template at all
 */
export function initialTemplateId(
	settings: AudioRecorderSettings,
	applied: string | undefined,
	routed?: string,
): string {
	const ids = profilesOfKind(
		settings.profiles,
		ProfileKindId.LlmTemplate,
	).map((profile) => profile.id);
	const selected = selectedProfileId(settings, ProfileKindId.LlmTemplate);
	return (
		[routed, applied, selected].find(
			(id): id is string => id !== undefined && ids.includes(id),
		) ??
		ids[0] ??
		''
	);
}

/**
 * The template the dialog and the command line open on for a recording, the
 * one place that reads which template it was last structured with. A sidecar
 * that cannot be read loses only that default, so the structuring still
 * runs, on the selected template, and the console says why.
 * @param settings - The current settings
 * @param sidecar - The recordings' sidecar store
 * @param path - The recording's path
 * @param routed - Id of the template the preset file or a rule of the note
 *   calls for
 * @returns The id, '' when there is no template at all
 */
export async function openingTemplateId(
	settings: AudioRecorderSettings,
	sidecar: TranscriptSectionReader,
	path: string,
	routed?: string,
): Promise<string> {
	let applied: string | undefined;
	try {
		applied = (await sidecar.getTranscript(path)).appliedTemplate
			?.profileId;
	} catch (error) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Could not read the sidecar of ${path}; opening on the selected note template.`,
			error,
		);
	}
	return initialTemplateId(settings, applied, routed);
}

/** Structures one recording's transcript with a template. */
export class StructureTranscriptModal extends PluginModal {
	private source: TranscriptLinesSource | null = null;
	private templateId = '';
	/** Which template the note calls for, and why. */
	private route: TemplateRoute | null = null;
	/** The template the dialog opened on, before any pick in it. */
	private openedOn = '';
	/** Where this run's note goes, the settings' choice to begin with. */
	private output: TemplateOutput = TemplateOutput.Note;
	private loaded = false;
	/** The cancellation of the run in flight, null when none is. */
	private cancellation: CancellationSource | null = null;

	constructor(
		app: App,
		private readonly file: TFile,
		private readonly options: StructureTranscriptModalOptions,
	) {
		super(app);
	}

	override onOpen(): void {
		this.setDialogTitle('Structure transcript with a template');
		void this.render();
	}

	/**
	 * Finds the transcript and the template last applied, once, and builds
	 * the dialog, or says what is missing.
	 */
	private async render(): Promise<void> {
		if (!this.loaded) {
			await this.load();
		}
		this.contentEl.empty();
		this.renderSource(this.file);
		const problem = this.missing();
		if (problem) {
			this.renderEmptyState(problem);
			return;
		}
		this.renderTemplatePicker();
		this.renderOutputPicker();
		this.renderTarget();
		this.renderCostEstimate();
		this.renderActions(
			{
				text: 'Structure',
				cta: true,
				disabled: this.busy,
				onClick: () => {
					this.structure();
				},
			},
			{
				text: 'Cancel',
				onClick: () => {
					this.close();
				},
			},
		);
	}

	/** Reads the transcript and which template the recording last had. */
	private async load(): Promise<void> {
		const { sidecar } = this.options;
		this.source = await loadTranscriptLines(this.app, this.file, sidecar);
		const settings = this.options.getSettings();
		this.route = routeTemplate(
			settings,
			routedNoteOf(this.app, this.options.notePath),
		);
		this.templateId = await openingTemplateId(
			settings,
			sidecar,
			this.file.path,
			routedTemplateId(this.route),
		);
		this.openedOn = this.templateId;
		this.output = settings.llmTemplateOutput;
		this.loaded = true;
	}

	/** What keeps the dialog from running, or null when nothing does. */
	private missing(): string | null {
		if (!this.source || this.source.lines.length === 0) {
			return 'No transcript found for this recording. Transcribe it first, then structure it with a template.';
		}
		return this.templateId === ''
			? 'There is no note template yet. Add one under Note template profiles in the plugin settings.'
			: null;
	}

	/** The template to apply, among every note template profile. */
	private renderTemplatePicker(): void {
		const templates = profilesOfKind(
			this.options.getSettings().profiles,
			ProfileKindId.LlmTemplate,
		);
		new Setting(this.contentEl)
			.setName(profileKind(ProfileKindId.LlmTemplate).selectionName)
			.setDesc(this.templateDescription())
			.addDropdown((dropdown) => {
				for (const template of templates) {
					dropdown.addOption(template.id, template.name);
				}
				dropdown.setValue(this.templateId).onChange((id) => {
					this.templateId = id;
					// Drawn again so the estimate follows the template's calls.
					void this.render();
				});
			});
	}

	/**
	 * The line under the template row: that the note's property named no
	 * template, while the dialog is still on the one it opened on instead,
	 * and the rule of the note that chose the template while it is still the
	 * one picked.
	 */
	private templateDescription(): string {
		const intro =
			'Builds the note from the transcript this recording already has, without transcribing it again.';
		const route = this.route;
		if (!route) {
			return intro;
		}
		const name =
			findProfile(this.options.getSettings().profiles, this.templateId)
				?.name ?? '';
		return [
			intro,
			this.templateId === this.openedOn
				? unknownTemplateText(route, name)
				: '',
			routedTemplateId(route) === this.templateId
				? `Applies, ${routeReasonText(route)}.`
				: '',
		]
			.filter((sentence) => sentence !== '')
			.join(' ');
	}

	/**
	 * Whether the note goes into the recording's note or one of its own; not
	 * offered when the recording has no note, and the note can only be its own.
	 */
	private renderOutputPicker(): void {
		if (this.options.notePath === '') {
			return;
		}
		new Setting(this.contentEl)
			.setName(optionLabel('output'))
			.addDropdown((dropdown) => {
				for (const option of TEMPLATE_OUTPUT_OPTIONS) {
					dropdown.addOption(option.value, option.label);
				}
				dropdown.setValue(this.output).onChange((value) => {
					this.output = value as TemplateOutput;
					void this.render();
				});
			});
	}

	/** Where the note goes, in words. */
	private renderTarget(): void {
		const { notePath } = this.options;
		const apart =
			this.output === TemplateOutput.Separate || notePath === '';
		const own = `Written as a note of its own next to ${this.file.name}`;
		this.contentEl.createEl('p', {
			cls: 'aar-modal-config',
			text: !apart
				? `Inserted into ${notePath}.`
				: notePath === ''
					? `${own}.`
					: `${own}, linked from ${notePath}.`,
		});
	}

	/**
	 * What the template's calls cost for this transcript, priced as the
	 * post-processing step of a transcription run is, so the two agree.
	 */
	private renderCostEstimate(): void {
		const settings = this.runSettings();
		if (!settings.transcriptionShowCostEstimates) {
			return;
		}
		const seconds = this.source?.lines.at(-1)?.time ?? 0;
		const line = estimateStepCost(LlmJobId.PostProcess, settings, seconds);
		const length = formatTimecode(Math.round(seconds));
		this.contentEl.createEl('p', {
			cls: 'aar-modal-config',
			text:
				line.usd === null
					? `Estimated cost: not available for the selected LLM model (${length} transcript).`
					: `Estimated cost: about ${formatUsd(line.usd)} for this ${length} transcript (approximate).`,
		});
	}

	/** The settings as this run reads them: the template task, this template. */
	private runSettings(): AudioRecorderSettings {
		const settings: AudioRecorderSettings = {
			...this.options.getSettings(),
			llmPostProcessTask: LlmTask.Template,
		};
		setSelectedProfileId(
			settings,
			ProfileKindId.LlmTemplate,
			this.templateId,
		);
		return settings;
	}

	/** Runs the template, staying open with a Cancel until it is done. */
	private structure(): void {
		const source = this.source;
		if (this.busy || !source) {
			return;
		}
		const cancellation = new CancellationSource();
		this.cancellation = cancellation;
		this.renderRunning(cancellation);
		void this.runExclusive(async () => {
			const outcome = await this.options.structurer.structure({
				file: this.file,
				notePath: this.options.notePath,
				templateId: this.templateId,
				output: this.output,
				source,
				signal: cancellation.token.signal,
			});
			new Notice(outcome.message);
			this.cancellation = null;
			this.close();
		});
	}

	/** Closing the dialog is the same intent as its Cancel. */
	override onClose(): void {
		this.cancellation?.cancel();
		this.cancellation = null;
		super.onClose();
	}

	/**
	 * Replaces the form with what is happening and the way out of it.
	 * @param cancellation - Pulled by the button
	 */
	private renderRunning(cancellation: CancellationSource): void {
		this.contentEl.empty();
		this.renderSource(this.file);
		this.contentEl.createEl('p', {
			cls: 'aar-modal-config',
			text: `Structuring the transcript of ${this.file.name}...`,
		});
		this.renderActions({
			text: 'Cancel',
			onClick: () => {
				cancellation.cancel();
			},
		});
	}
}
