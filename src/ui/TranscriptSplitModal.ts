/**
 * Dialog that splits one rendered transcript line between speakers, opened on
 * a selection inside that line. Diarization sometimes gives two people's words
 * to one speaker, and the timestamps of such a turn are off with it; the user
 * selects the words that belong to someone else and says here who spoke them
 * and when, and - when the selection sits in the middle of the line - who the
 * rest of the line belongs to.
 *
 * The line is read back with the render templates the recording's sidecar
 * recorded for this note, and its pieces are written with the same renderer
 * that wrote the transcript, replacing the line in the editor (so the edit is
 * undone like any other). The recorded transcript files are rewritten from the
 * JSON transcript and the speakers the split creates join the roster; see
 * {@link speakers/applyTranscriptEdit}. The time fields start from the word
 * timings when the JSON transcript has them, and a play button plays the
 * entered span, so the times can be checked by ear rather than guessed.
 * @module ui/TranscriptSplitModal
 */

import { Notice, Setting } from 'obsidian';
import type { App, DropdownComponent, TextComponent } from 'obsidian';
import type { SpeakerPreviewRange } from '../speakers/speakerPreview';
import {
	formatLineTime,
	NO_SPEAKER_OPTION,
	pickedChoice,
	type RowTiming,
} from '../speakers/transcriptRows';
import type { TranscriptLineSelection } from '../speakers/transcriptLineSelection';
import type { TranscriptEditServices } from '../speakers/transcriptLineSource';
import {
	performSplit,
	prepareSplit,
	splitDefaults,
	type PreparedSplit,
} from '../speakers/transcriptLineEdits';
import { parseTimecode } from '../utils/TimeUtils';
import type { Refusable } from '../utils/refusal';
import { TimeSpanSlider } from './TimeSpanSlider';
import {
	quote,
	TranscriptLineModal,
	type TranscriptLineModalText,
} from './TranscriptLineModal';

/** The split's words in the shared dialog. */
const SPLIT_TEXT: TranscriptLineModalText = {
	title: 'Split selection into another speaker',
	action: 'Split',
	edit: 'a split',
	missingSegments: 'no segment matching this line',
};

/**
 * Class of the two time fields, which the stylesheet keeps as wide as a
 * timecode so the row's description is not squeezed beside them.
 */
const TIME_INPUT_CLASS = 'aar-split-time-input';

/**
 * Split dialog for one selection in one transcript line.
 */
export class TranscriptSplitModal extends TranscriptLineModal<PreparedSplit> {
	// The controls below are built together by renderFields, before the
	// actions reading them are offered.
	private startInput!: TextComponent;
	private endInput!: TextComponent;
	private selectedSpeaker!: DropdownComponent;
	/** Speaker of the rest of the line; null when the selection ends it. */
	private afterSpeaker: DropdownComponent | null = null;
	/** Handles over the line's span; null when the line's end is unknown. */
	private spanSlider: TimeSpanSlider | null = null;

	constructor(
		app: App,
		context: TranscriptLineSelection,
		options: TranscriptEditServices,
	) {
		super(app, context, options, SPLIT_TEXT);
	}

	protected override prepare(): Promise<Refusable<PreparedSplit>> {
		return prepareSplit(this.app, this.options, this.context);
	}

	/**
	 * The selection with its speaker and time span, and the speaker of the
	 * rest of the line when the selection leaves some.
	 * @param prepared - What the split works from
	 */
	protected override renderFields(prepared: PreparedSplit): void {
		const { texts, rowSpeaker } = prepared;
		const defaults = splitDefaults(prepared);

		new Setting(this.contentEl)
			.setName('Selection')
			.setDesc(quote(texts.selected));

		this.addSpeakerRow(
			{
				name: 'Spoken by',
				desc:
					rowSpeaker === undefined
						? 'Who the selected words belong to.'
						: `Who the selected words belong to instead of ${rowSpeaker}.`,
			},
			defaults.options,
			defaults.selected,
			(dropdown) => {
				this.selectedSpeaker = dropdown;
			},
		);
		this.renderSpan(prepared.timing, defaults.times);

		if (texts.after && defaults.afterOptions) {
			// It stays with the line's own speaker unless the user says
			// otherwise.
			this.addSpeakerRow(
				{
					name: 'Rest of the line spoken by',
					desc: `${quote(texts.after)} It continues from the end of the selection.`,
				},
				defaults.afterOptions,
				defaults.after,
				(dropdown) => {
					this.afterSpeaker = dropdown;
				},
			);
		}
	}

	/**
	 * The two time fields with the play button, and the bar with handles over
	 * the line under them.
	 * @param timing - Where the line sits
	 * @param times - Where the selection starts out
	 */
	private renderSpan(timing: RowTiming, times: SpeakerPreviewRange): void {
		// The bar needs both ends of the line; a last line whose recording
		// could not be measured has only its start, and keeps the fields alone.
		const bounds =
			timing.end !== null && timing.end > timing.start
				? { start: timing.start, end: timing.end }
				: null;

		const row = new Setting(this.contentEl)
			.setName('Time span')
			.setDesc(
				bounds
					? 'Where the selection starts and ends: drag the handles on the line below, or type 1:23 or 1:23.5. Play it to check.'
					: 'Where the selection starts and ends, as 1:23 or 1:23.5. Play it to check.',
			);

		this.addTimeField(row, 'Start', times.start, (text) => {
			this.startInput = text;
		});
		this.addTimeField(row, 'End', times.end, (text) => {
			this.endInput = text;
		});
		this.addPreviewButton(row, 'Play the selection', () => {
			this.playTypedSpan();
		});

		if (!bounds) {
			return;
		}

		this.spanSlider = new TimeSpanSlider(this.contentEl, {
			bounds,
			value: times,
			onInput: (span) => {
				this.startInput.setValue(formatLineTime(span.start));
				this.endInput.setValue(formatLineTime(span.end));
			},
			onChange: (span) => {
				// Played again from its new start when it was playing, so a
				// boundary is placed by ear without pressing play again.
				if (span.end > span.start) {
					this.replayPreview(span);
				}
			},
		});
	}

	/**
	 * Adds one time field to the span's row.
	 * @param row - The row
	 * @param placeholder - Which end it is
	 * @param seconds - The time it starts on
	 * @param ref - Receives the field, which the edit reads later
	 */
	private addTimeField(
		row: Setting,
		placeholder: string,
		seconds: number,
		ref: (text: TextComponent) => void,
	): void {
		row.addText((text) => {
			text.setPlaceholder(placeholder)
				.setValue(formatLineTime(seconds))
				.onChange(() => {
					this.showTypedSpan();
				});
			text.inputEl.addClass(TIME_INPUT_CLASS);
			ref(text);
		});
	}

	/** Moves the handles to the span typed into the fields, once it reads. */
	private showTypedSpan(): void {
		const start = parseTimecode(this.startInput.getValue());
		const end = parseTimecode(this.endInput.getValue());
		if (start !== null && end !== null && end >= start) {
			this.spanSlider?.setSpan({ start, end });
		}
	}

	/** Plays the entered span, or stops it when it is playing. */
	private playTypedSpan(): void {
		const start = parseTimecode(this.startInput.getValue());
		const end = parseTimecode(this.endInput.getValue());
		if (start === null || end === null || end <= start) {
			new Notice('Enter a start and a later end to play the selection.');
			return;
		}
		this.togglePreview({ start, end });
	}

	protected override onPreviewPosition(seconds: number | null): void {
		this.spanSlider?.setPlayhead(seconds);
	}

	/** Splits the line with the choices the form holds. */
	protected override applyEdit(): Promise<string> {
		return performSplit(
			this.app,
			this.options,
			this.context,
			{
				selected: pickedChoice(this.selectedSpeaker.getValue()),
				after: pickedChoice(
					this.afterSpeaker?.getValue() ?? NO_SPEAKER_OPTION.value,
				),
				start: this.startInput.getValue(),
				end: this.endInput.getValue(),
			},
			'The line changed while this dialog was open. Select the text again.',
		);
	}
}
