/**
 * Dialog that merges consecutive rendered transcript lines into one line of
 * one speaker - the reverse of {@link ui/TranscriptSplitModal}. Diarization
 * sometimes cuts one person's turn into several lines, or gives a stretch of
 * it to another speaker, and the note reads more fragmented than the
 * conversation was; the user selects the lines and says here who the merged
 * line belongs to, after listening to the whole passage if need be.
 *
 * Every line is read back with the render templates the recording's sidecar
 * recorded for this note, exactly as the split reads its line, and the merged
 * line is written with the same renderer that wrote the transcript, replacing
 * the lines in the editor (so the merge is undone like any other edit). The
 * recorded transcript files are rewritten from the JSON transcript and a
 * speaker the merge creates joins the roster, by the split's own write; see
 * {@link speakers/applyTranscriptEdit}. Merging more than two lines - which
 * folds several turns into one - is confirmed first.
 * @module ui/TranscriptMergeModal
 */

import { Setting } from 'obsidian';
import type { App, DropdownComponent } from 'obsidian';
import {
	mergedLineText,
	mergeConfirmationMessage,
	mergeNeedsConfirmation,
} from '../speakers/transcriptMerge';
import {
	formatLineTime,
	pickedChoice,
	speakerValue,
	type RowTiming,
} from '../speakers/transcriptRows';
import type { TranscriptLineSelection } from '../speakers/transcriptLineSelection';
import type { TranscriptEditServices } from '../speakers/transcriptLineSource';
import {
	mergeSpeakerOptions,
	performMerge,
	prepareMerge,
	type PreparedMerge,
} from '../speakers/transcriptLineEdits';
import type { Refusable } from '../utils/refusal';
import { confirmAction } from './ConfirmModal';
import {
	quote,
	TranscriptLineModal,
	type TranscriptLineModalText,
} from './TranscriptLineModal';

/** The merge's words in the shared dialog. */
const MERGE_TEXT: TranscriptLineModalText = {
	title: 'Merge selected lines into one',
	action: 'Merge',
	edit: 'a merge',
	missingSegments: 'no unbroken run of segments matching these lines',
};

/**
 * Merge dialog for one selection over consecutive transcript lines.
 */
export class TranscriptMergeModal extends TranscriptLineModal<PreparedMerge> {
	// Built by renderFields, before the action reading it is offered.
	private speaker!: DropdownComponent;
	/** How many transcript lines the form offered to merge. */
	private lineCount = 0;

	constructor(
		app: App,
		context: TranscriptLineSelection,
		options: TranscriptEditServices,
	) {
		super(app, context, options, MERGE_TEXT);
	}

	protected override prepare(): Promise<Refusable<PreparedMerge>> {
		return prepareMerge(this.app, this.options, this.context);
	}

	/**
	 * The lines and their merged text, the speaker of the merged line, and the
	 * passage it spans with a play button.
	 * @param prepared - What the merge works from
	 */
	protected override renderFields(prepared: PreparedMerge): void {
		const { contentEl } = this;
		const { rows, timing } = prepared;
		const [first] = rows;
		this.lineCount = rows.length;

		new Setting(contentEl)
			.setName('Lines')
			.setDesc(
				`${String(rows.length)} lines, shown as ${rows
					.map((row) => row.speaker ?? 'no speaker')
					.join(', ')}.`,
			);

		new Setting(contentEl)
			.setName('Merged text')
			.setDesc(quote(mergedLineText(rows.map((row) => row.text))));

		this.addSpeakerRow(
			{
				name: 'Spoken by',
				desc: 'Who the merged line belongs to. It starts as the speaker of the first line.',
			},
			mergeSpeakerOptions(prepared),
			speakerValue(first?.speaker),
			(dropdown) => {
				this.speaker = dropdown;
			},
		);

		this.renderPassage(timing);
	}

	/**
	 * The passage the merged line spans, with a button that plays all of it,
	 * so the merge is checked by ear before it is written. A passage whose end
	 * is unknown - the note's last line of a recording that could not be
	 * measured - has nothing to stop at, and offers no button.
	 * @param timing - Where the merged lines sit
	 */
	private renderPassage(timing: RowTiming): void {
		const row = new Setting(this.contentEl).setName('Time span');
		if (timing.end === null || timing.end <= timing.start) {
			row.setDesc(
				`Starts at ${formatLineTime(timing.start)}. Where the last line ends is unknown, so the passage cannot be played.`,
			);
			return;
		}

		const span = { start: timing.start, end: timing.end };
		row.setDesc(
			`${formatLineTime(span.start)} to ${formatLineTime(span.end)}. Play the whole passage to check that one speaker says it.`,
		);
		this.addPreviewButton(row, 'Play the merged passage', () => {
			this.togglePreview(span);
		});
	}

	/**
	 * Asks before more than two lines are merged: that folds several turns,
	 * often of several speakers, into one, and the transcript files it
	 * rewrites are not restored by the editor's undo.
	 * @returns True when the merge may go ahead
	 */
	private confirmMerge(): Promise<boolean> {
		if (!mergeNeedsConfirmation(this.lineCount)) {
			return Promise.resolve(true);
		}
		return confirmAction(this.app, {
			title: `Merge ${String(this.lineCount)} lines?`,
			message: mergeConfirmationMessage(
				this.lineCount,
				pickedChoice(this.speaker.getValue()),
			),
			confirmText: 'Merge',
		});
	}

	/** Merges the lines, after confirming a merge of more than two. */
	protected override async applyEdit(): Promise<string | null> {
		if (!(await this.confirmMerge())) {
			return null;
		}
		return performMerge(
			this.app,
			this.options,
			this.context,
			pickedChoice(this.speaker.getValue()),
			'The lines changed while this dialog was open. Select them again.',
		);
	}
}
