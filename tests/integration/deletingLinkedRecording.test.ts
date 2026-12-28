/**
 * Deleting a recording that more than one note uses, over a vault whose links
 * are real: from a menu, which asks first, and from the command line, which
 * tells afterwards.
 * @module tests/integration/deletingLinkedRecording.test
 */

import { FILE_ACTIONS } from 'src/actions/file/fileActions';
import type { FileContext } from 'src/actions/file/FileContext';
import { RecordingOrigin } from 'src/actions/file/RecordingOrigin';
import { COMMAND_IDS } from 'src/constants';
import { defined } from '../helpers/assertions';
import { drainPromises } from '../helpers/async';
import { allEls, textsOf } from '../helpers/dom';
import { recordingVault } from '../helpers/recordingVault';
import { modalInstances, noticeMessages } from '../mocks/obsidian';

const STANDUP = 'Recordings/standup.webm';
const MEETING = 'Meetings/standup.md';
const DIARY = 'Diary/today.md';
const EMBED = '![[standup.webm]]';

/** What a delete is asked over. */
interface Sut {
	readonly context: FileContext;
	/** Whether the recording is still there. */
	readonly exists: () => boolean;
	readonly read: (path: string) => Promise<string>;
}

/**
 * A vault holding the recording and notes that embed it.
 * @param paths - The notes
 * @param reachedThrough - The note the recording was reached through
 */
function createSut(paths: string[], reachedThrough?: string): Sut {
	const vault = recordingVault({
		recordings: [STANDUP],
		notes: Object.fromEntries(paths.map((path) => [path, EMBED])),
	});
	vault.app.metadataCache.resolvedLinks = Object.fromEntries(
		paths.map((path) => [path, { [STANDUP]: 1 }]),
	);
	return {
		context: {
			file: vault.file(STANDUP),
			services: vault.services,
			origin:
				reachedThrough === undefined
					? RecordingOrigin.direct()
					: RecordingOrigin.inNote(vault.file(reachedThrough)),
		},
		exists: () => vault.app.vault.getFileByPath(STANDUP) !== null,
		read: (path) => vault.app.vault.read(vault.file(path)),
	};
}

/** The action of an id. */
const action = (id: string): (typeof FILE_ACTIONS)[number] =>
	defined(FILE_ACTIONS.find(({ commandId }) => commandId === id));

/** The dialog on the screen, or null when nothing was asked. */
const dialog = (): HTMLElement | null => modalInstances.at(-1)?.modalEl ?? null;

/** Presses a button of the dialog and lets the action end. */
async function press(label: string): Promise<void> {
	const buttons = allEls(defined(dialog()), 'button');
	defined(buttons.find((button) => button.textContent === label)).click();
	await drainPromises();
}

const DELETES = [
	{ id: COMMAND_IDS.deleteRecording, note: undefined },
	{ id: COMMAND_IDS.deleteRecordingAndLink, note: MEETING },
] as const;

describe.each(DELETES)(
	'$id of a recording in several notes',
	({ id, note }) => {
		const others = note === undefined ? [DIARY, MEETING] : [DIARY];

		it('names the other notes and deletes nothing yet', async () => {
			const sut = createSut([MEETING, DIARY], note);

			const run = action(id).run(sut.context);
			await drainPromises();

			expect(textsOf(defined(dialog()), 'li')).toEqual(others);
			expect(sut.exists()).toBe(true);

			await press('Cancel');
			await run;
		});

		it('changes nothing when it is cancelled', async () => {
			const sut = createSut([MEETING, DIARY], note);

			const run = action(id).run(sut.context);
			await drainPromises();
			await press('Cancel');
			await run;

			expect(sut.exists()).toBe(true);
			await expect(sut.read(MEETING)).resolves.toBe(EMBED);
			await expect(sut.read(DIARY)).resolves.toBe(EMBED);
			expect(noticeMessages()).toEqual([]);
		});

		it('deletes once it is confirmed, leaving the other notes alone', async () => {
			const sut = createSut([MEETING, DIARY], note);

			const run = action(id).run(sut.context);
			await drainPromises();
			await press('Delete');
			await run;

			expect(sut.exists()).toBe(false);
			await expect(sut.read(DIARY)).resolves.toBe(EMBED);
			await expect(sut.read(MEETING)).resolves.toBe(
				note === undefined ? EMBED : '',
			);
		});

		it('asks nothing when no other note uses it', async () => {
			const sut = createSut(note === undefined ? [] : [note], note);

			await action(id).run(sut.context);

			expect(dialog()).toBeNull();
			expect(sut.exists()).toBe(false);
		});

		it('tells the command line which notes keep their links', async () => {
			const sut = createSut([MEETING, DIARY], note);

			const answer = await defined(action(id).cli).execute(
				sut.context,
				{},
			);

			expect(answer).toContain(
				` The links to it in these notes were left in place: ${others.join(', ')}.`,
			);
			expect(dialog()).toBeNull();
			expect(sut.exists()).toBe(false);
		});
	},
);

describe('a recording in very many notes', () => {
	it('has ten of them named and the rest counted', async () => {
		const notes = Array.from(
			{ length: 12 },
			(_, index) => `Notes/${String(index + 10)}.md`,
		);
		const sut = createSut(notes);

		const run = action(COMMAND_IDS.deleteRecording).run(sut.context);
		await drainPromises();

		expect(textsOf(defined(dialog()), 'li')).toEqual([
			...notes.slice(0, 10),
			'and 2 more',
		]);

		await press('Cancel');
		await run;
	});
});
