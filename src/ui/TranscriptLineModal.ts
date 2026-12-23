/**
 * The base of the dialogs that edit rendered transcript lines in place: the
 * split of a line between speakers and the merge of consecutive lines into
 * one. Both read the lines back before they offer anything, explain a refusal
 * instead of the form, name the speakers from the same dropdown, play the
 * stretch being edited, say when the transcript files are kept, and write
 * once through the editor. A subclass adds only its own rows and its own
 * write. What an edit reads and writes lives in the speakers domain.
 * @module ui/TranscriptLineModal
 */

import { Notice, Setting } from 'obsidian';
import type { App, DropdownComponent, ExtraButtonComponent } from 'obsidian';
import { SpeakerPreviewPlayer } from '../player/SpeakerPreviewPlayer';
import type { SpeakerPreviewRange } from '../speakers/speakerPreview';
import type { TranscriptLineSelection } from '../speakers/transcriptLineSelection';
import type {
	TranscriptEditServices,
	TranscriptSource,
} from '../speakers/transcriptLineSource';
import type { LineSpeakerOption, RowSpan } from '../speakers/transcriptRows';
import { originalTranscriptOutputs } from '../transcription/recordedTranscript';
import { isRefusal, type Refusable } from '../utils/refusal';
import { PluginModal } from './PluginModal';

/** Longest excerpt of a line's text the dialogs quote. */
const EXCERPT_MAX_CHARS = 160;

/** Preview id of the edited stretch (the player plays one excerpt at a time). */
const PREVIEW_ID = 'edited';

/** The words that differ between the dialogs. */
export interface TranscriptLineModalText {
	/** Dialog title in sentence case. */
	readonly title: string;
	/** Label of the button that applies the edit. */
	readonly action: string;
	/** How the edit is named in a sentence ("a split", "a merge"). */
	readonly edit: string;
	/**
	 * What the JSON transcript lacks when the lines were not found in it
	 * ("no segment matching this line").
	 */
	readonly missingSegments: string;
}

/** What every edit works from, whatever else it prepares. */
export interface PreparedLineEdit {
	/** What the recording's lines are read with. */
	readonly source: TranscriptSource;
	/** The edited lines' segments, when they were found. */
	readonly span: RowSpan | null;
}

/** Quotes a line's text, shortened to a readable excerpt. */
export function quote(text: string): string {
	const excerpt =
		text.length > EXCERPT_MAX_CHARS
			? `${text.slice(0, EXCERPT_MAX_CHARS).trimEnd()}...`
			: text;
	return `"${excerpt}"`;
}

/**
 * Why the transcript files will be kept as they are, or null when they will
 * be edited along with the note (or there are none).
 * @param prepared - What the edit works from
 * @param text - The words of the dialog that asks
 */
export function keptFilesReason(
	prepared: PreparedLineEdit,
	text: Pick<TranscriptLineModalText, 'edit' | 'missingSegments'>,
): string | null {
	const { source, span } = prepared;
	if (source.recorded && !span) {
		return `Only the note is changed: the JSON transcript of this recording holds ${text.missingSegments}, so its transcript files are kept as they are.`;
	}
	if (
		!source.recorded &&
		originalTranscriptOutputs(source.section.fileOutputs).length > 0
	) {
		return `Only the note is changed: the transcript files of this recording are kept as they are, because only a JSON transcript keeps the timings ${text.edit} needs.`;
	}
	return null;
}

/**
 * Dialog that edits the transcript lines of one selection.
 */
export abstract class TranscriptLineModal<
	Prepared extends PreparedLineEdit,
> extends PluginModal {
	/** Plays the edited stretch; created on the first press. */
	private preview: SpeakerPreviewPlayer | null = null;
	/** The play button; null until a form that can play one is built. */
	private previewButton: ExtraButtonComponent | null = null;

	/**
	 * @param app - Obsidian app
	 * @param context - The selected lines and their recording
	 * @param options - The services an edit reads and writes with
	 * @param text - The words of this dialog
	 */
	constructor(
		app: App,
		protected readonly context: TranscriptLineSelection,
		protected readonly options: TranscriptEditServices,
		private readonly text: TranscriptLineModalText,
	) {
		super(app);
	}

	/** Reads what the edit needs, or says why the selection cannot be edited. */
	protected abstract prepare(): Promise<Refusable<Prepared>>;

	/**
	 * Builds the dialog's own rows, above the note on the transcript files and
	 * the actions.
	 * @param prepared - What the edit works from
	 */
	protected abstract renderFields(prepared: Prepared): void;

	/**
	 * Writes the edit with the choices the form holds, through the editor so
	 * it is undone like any other edit.
	 * @returns What to tell the user, or null when the user backed out and the
	 *   dialog stays open
	 */
	protected abstract applyEdit(): Promise<string | null>;

	override onOpen(): void {
		this.setDialogTitle(this.text.title);
		void this.render();
	}

	override onClose(): void {
		this.preview?.dispose();
		this.preview = null;
		super.onClose();
	}

	/** Builds the dialog, or explains why this selection cannot be edited. */
	private async render(): Promise<void> {
		const prepared = await this.prepare();
		this.contentEl.empty();
		this.renderSource(this.context.audio);
		if (isRefusal(prepared)) {
			this.renderEmptyState(prepared.refusal);
			return;
		}

		this.renderFields(prepared.value);
		this.renderKeptFiles(prepared.value);

		this.renderActions(
			{
				text: this.text.action,
				cta: true,
				onClick: () => this.submit(),
			},
			{
				text: 'Cancel',
				onClick: () => {
					this.close();
				},
			},
		);
	}

	/**
	 * Says that only the note changes, when the transcript files will not.
	 * @param prepared - What the edit works from
	 */
	private renderKeptFiles(prepared: Prepared): void {
		const kept = keptFilesReason(prepared, this.text);
		if (kept) {
			this.contentEl.createEl('p', {
				cls: 'setting-item-description',
				text: kept,
			});
		}
	}

	/** Applies the edit once, reports it and closes the dialog. */
	private async submit(): Promise<void> {
		await this.runExclusive(async () => {
			const notice = await this.applyEdit();
			if (notice === null) {
				return;
			}
			new Notice(notice);
			this.close();
		});
	}

	/**
	 * Adds a row that picks a speaker.
	 * @param row - The row's name and description
	 * @param options - The speakers offered, in order
	 * @param initial - The option it starts on
	 * @param ref - Receives the dropdown, which the edit reads later
	 */
	protected addSpeakerRow(
		row: { name: string; desc: string },
		options: readonly LineSpeakerOption[],
		initial: string,
		ref: (dropdown: DropdownComponent) => void,
	): void {
		new Setting(this.contentEl)
			.setName(row.name)
			.setDesc(row.desc)
			.addDropdown((dropdown) => {
				for (const option of options) {
					dropdown.addOption(option.value, option.title);
				}
				dropdown.setValue(initial);
				ref(dropdown);
			});
	}

	/**
	 * Adds the button that plays the edited stretch.
	 * @param row - The row it belongs to
	 * @param tooltip - What it plays
	 * @param onPress - Runs on every press
	 */
	protected addPreviewButton(
		row: Setting,
		tooltip: string,
		onPress: () => void,
	): void {
		row.addExtraButton((button) => {
			button.setIcon('play').setTooltip(tooltip).onClick(onPress);
			this.previewButton = button;
		});
	}

	/**
	 * Plays the stretch, or stops it when it is playing.
	 * @param span - The stretch
	 */
	protected togglePreview(span: SpeakerPreviewRange): void {
		this.previewPlayer().toggle(PREVIEW_ID, span);
	}

	/**
	 * Plays the stretch again from its new start, when it is playing.
	 * @param span - The stretch as it stands now
	 */
	protected replayPreview(span: SpeakerPreviewRange): void {
		const { preview } = this;
		if (preview?.playingId !== PREVIEW_ID) {
			return;
		}
		preview.stop();
		preview.toggle(PREVIEW_ID, span);
	}

	/**
	 * Told where the preview is, for a dialog that draws a playhead.
	 * @param _seconds - The position, null once it stopped
	 */
	protected onPreviewPosition(_seconds: number | null): void {
		// Only the split draws a playhead.
	}

	/**
	 * The preview player, created on the first press so a dialog nobody
	 * previews never resolves a media URL.
	 */
	private previewPlayer(): SpeakerPreviewPlayer {
		this.preview ??= new SpeakerPreviewPlayer(
			() => this.app.vault.getResourcePath(this.context.audio),
			(playingId) => {
				this.previewButton?.setIcon(playingId ? 'square' : 'play');
				if (playingId === null) {
					this.onPreviewPosition(null);
				}
			},
			(seconds) => {
				this.onPreviewPosition(seconds);
			},
		);
		return this.preview;
	}
}
