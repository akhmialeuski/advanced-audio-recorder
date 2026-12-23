/**
 * A timecode link clicked in a note, followed through the real components to
 * what the user sees: the registrar's own click handler, the AudioPlayer it
 * mounted for the recording's embed, and the registry publishing to the
 * status bar, all on one shared audio element.
 *
 * The registrar's own suite mocks the player and stubs the registry's seek,
 * and the playback-sync suite seeks the registry directly, so neither proves
 * that a click lands on the embed the user is looking at. Reading view and
 * Live Preview reach the link through different DOM - a rendered
 * `a.internal-link` against an editor token read back from the note source -
 * so each is clicked here. The recording's name holds a space, and only that
 * exact name resolves to a file, so a link split or decoded wrongly finds
 * nothing and the time display stays where it was.
 * @jest-environment jsdom
 */

import type { TFile } from 'obsidian';
import { at } from '../helpers/assertions';
import { mountLiveEditor, rangeOf } from '../helpers/liveEditor';
import {
	mountEmbed,
	type MountedEmbed,
	RECORDING,
} from '../helpers/mountedEmbed';
import { timeText } from '../helpers/playbackHarness';

/** The embed of the running case, released after it. */
let mounted: MountedEmbed | null = null;

/** Mounts the embed a case clicks against. */
async function mountedEmbed(): Promise<MountedEmbed> {
	mounted = await mountEmbed();
	return mounted;
}

afterEach(() => {
	mounted?.release();
	mounted = null;
	document.body.innerHTML = '';
});

/**
 * Clicks an element the way the user does, so the event reaches the
 * registrar's capture listener on the document.
 * @param target - The element clicked
 */
function click(target: HTMLElement): void {
	target.dispatchEvent(
		new MouseEvent('click', { bubbles: true, cancelable: true }),
	);
}

/**
 * Clicks the link token of a Live Preview line, a real CodeMirror editor
 * showing the note.
 * @param note - The note the editor shows
 * @param line - The note's source
 * @param token - The text Live Preview marks as the link
 */
function clickLivePreview(note: TFile, line: string, token: string): void {
	const live = mountLiveEditor({
		doc: line,
		file: note,
		linkTokens: [rangeOf(line, token)],
	});
	click(at(live.linkTokens(), 0));
}

describe('a timecode link clicked in a note', () => {
	it('moves the embed and the status bar in Reading view', async () => {
		const { container, snapshot } = await mountedEmbed();
		const anchor = document.createElement('a');
		anchor.className = 'internal-link';
		anchor.setAttribute('data-href', `${RECORDING}#t=30`);
		document.body.append(anchor);

		click(anchor);

		expect(timeText(container)).toBe('0:30 / 10:00');
		expect(snapshot()).toEqual(
			expect.objectContaining({ currentTime: 30, duration: 600 }),
		);
	});

	it('moves the embed and the status bar for a wikilink in Live Preview', async () => {
		const { container, snapshot, note } = await mountedEmbed();

		clickLivePreview(
			note,
			`[[${RECORDING}#t=45|0:45]] Speaker 1`,
			`${RECORDING}#t=45|0:45`,
		);

		expect(timeText(container)).toBe('0:45 / 10:00');
		expect(snapshot()).toEqual(
			expect.objectContaining({ currentTime: 45, duration: 600 }),
		);
	});

	it('decodes a Markdown link to the recording in Live Preview', async () => {
		const { container, snapshot, note } = await mountedEmbed();

		clickLivePreview(note, '[0:50](rec%20one.mp4#t=50) Speaker 1', '0:50');

		expect(timeText(container)).toBe('0:50 / 10:00');
		expect(snapshot()).toEqual(
			expect.objectContaining({ currentTime: 50, duration: 600 }),
		);
	});
});
