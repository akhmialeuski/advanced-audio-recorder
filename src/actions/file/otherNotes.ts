/**
 * The other notes that link a recording about to be deleted. A delete cleans
 * up the note it was asked for in at most, so the links of every other note
 * stay and lead nowhere, and the user is told before that happens.
 * @module actions/file/otherNotes
 */

import type { TFile } from 'obsidian';
import { notesLinking } from '../../obsidian/noteRecordings';
import { confirmAction } from '../../ui/ConfirmModal';
import type { FileContext } from './FileContext';

/** How many notes the dialog names before it only counts the rest. */
const NOTES_NAMED = 10;

/**
 * The notes whose links a delete would leave broken.
 * @param context - The recording and the note it was reached through
 * @returns Every other note that links or embeds it, in path order
 */
export function otherNotesLinking({
	file,
	services,
	origin,
}: FileContext): TFile[] {
	const notes = notesLinking(services.app, new Set([file.path]));
	return (notes.get(file.path) ?? []).filter(
		({ path }) => path !== origin.note?.path,
	);
}

/**
 * Asks whether to delete a recording other notes link, naming them. Asks
 * nothing when there are none.
 * @param context - The recording and the note it was reached through
 * @returns Whether to go on with the delete
 */
export async function confirmDelete(context: FileContext): Promise<boolean> {
	const notes = otherNotesLinking(context);
	return (
		notes.length === 0 ||
		confirmAction(context.services.app, {
			title: 'Delete recording used in other notes?',
			message: describeNotes(context.file, notes),
			confirmText: 'Delete',
		})
	);
}

/**
 * What the command line adds to its answer about the links left behind.
 * @param notes - The other notes, as they were before the delete
 * @returns A sentence with a space in front, or nothing when there are none
 */
export function describeLinksLeft(notes: readonly TFile[]): string {
	return notes.length === 0
		? ''
		: ` The links to it in these notes were left in place: ${notes
				.map(({ path }) => path)
				.join(', ')}.`;
}

/**
 * Writes the body of the dialog.
 * @param file - The recording
 * @param notes - The other notes that link it
 * @returns The sentence and the list of notes
 */
function describeNotes(file: TFile, notes: readonly TFile[]): DocumentFragment {
	return createFragment((fragment) => {
		fragment.createEl('p', {
			text: `These notes also link ${file.name}. Their links will stay and lead to nothing:`,
		});

		const list = fragment.createEl('ul');
		for (const { path } of notes.slice(0, NOTES_NAMED)) {
			list.createEl('li', { text: path });
		}

		if (notes.length > NOTES_NAMED) {
			list.createEl('li', {
				text: `and ${String(notes.length - NOTES_NAMED)} more`,
			});
		}
	});
}
