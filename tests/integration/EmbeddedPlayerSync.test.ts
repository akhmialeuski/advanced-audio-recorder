/**
 * An embed's player driven through the plugin's own entry points, with the
 * real registrar, the AudioPlayer it mounted for the recording's embed and the
 * registry publishing to the status bar, all on one shared audio element: a
 * timecode link clicked in a note, and the plugin turned off while it plays.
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

import type { App, Component, TFile, WorkspaceLeaf } from 'obsidian';
import { EnhancedPlayerRegistrar } from 'src/player/EnhancedPlayerRegistrar';
import type { EmbedInfo } from 'src/obsidian/embedRegistry';
import type { MediaKindStore } from 'src/player/MediaKindStore';
import type { PlaybackControlsState } from 'src/player/playbackControls';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import { createMockApp } from '../helpers/createApp';
import { fileAt, partialPlugin } from '../helpers/obsidianMock';
import { partial } from '../helpers/doubles';
import { at } from '../helpers/assertions';
import { drainPromises } from '../helpers/async';
import { mountLiveEditor, rangeOf } from '../helpers/liveEditor';
import {
	type ControllableAudio,
	installSharedAudio,
	makeMarkerStore,
	makePlayerContainer,
	timeText,
	tick,
} from '../helpers/playbackHarness';

/** The recording, named with a space so a Markdown link has to encode it. */
const RECORDING = 'rec one.mp4';

/** Everything a case clicks against, mounted and ready. */
interface Sut {
	/** The embedded player's container. */
	container: HTMLElement;
	/** The latest playback the status bar was pushed. */
	snapshot: () => PlaybackControlsState | null;
	/** The note the links are written in. */
	note: TFile;
	/** The element every player of the recording shares. */
	audio: ControllableAudio;
	/** The positions stored for recordings, by path. */
	positions: ReadonlyMap<string, number>;
	registrar: EnhancedPlayerRegistrar;
	/** How often the view of the note was built again. */
	rebuildView: jest.Mock;
}

/** Teardown for whatever a case installed, drained after each. */
const cleanups: Array<() => void> = [];

afterEach(() => {
	while (cleanups.length > 0) {
		cleanups.pop()?.();
	}
	document.body.innerHTML = '';
});

/**
 * Registers the real registrar over a vault holding the recording, mounts the
 * player its embed creator builds for it, and parks playback at the start of
 * a ten-minute file.
 * @param viewType - The view the recording is embedded in
 * @returns What a case drives and reads
 */
async function mountedEmbed(
	viewType: 'markdown' | 'canvas' = 'markdown',
): Promise<Sut> {
	const shared = installSharedAudio();
	cleanups.push(shared.restore);
	const store = makeMarkerStore();
	// Building the view again unloads what was embedded in it. A note does it
	// at once, a board after an await, as `onClose` of Obsidian's does.
	const rebuildView = jest.fn(async () => {
		if (viewType === 'canvas') {
			await drainPromises();
		}
		player.unload();
	});
	const leaf = partial<WorkspaceLeaf>({ rebuildView });

	const recording = fileAt(RECORDING);
	const note = fileAt('note.md');
	const embedByExtension: Record<string, unknown> = { mp4: jest.fn() };

	const app: App = createMockApp({
		embedRegistry: { embedByExtension },
		vault: {
			getResourcePath: () => 'app://media',
			readBinary: () => Promise.resolve(new ArrayBuffer(0)),
			on: jest.fn(() => ({})),
		},
		metadataCache: {
			getFileCache: () => ({ embeds: [] }),
			// Only the exact name resolves, as in a vault with one recording:
			// a target still carrying its subpath or its %20 finds nothing.
			getFirstLinkpathDest: (linkPath: string) =>
				linkPath === RECORDING ? recording : null,
		},
		workspace: {
			getActiveFile: () => note,
			// The plugin loads with the app, before any note is shown
			layoutReady: false,
			getLeavesOfType: (type: string) =>
				type === viewType ? [leaf] : [],
			iterateAllLeaves: jest.fn(),
		},
	}).app;

	// What the registrar registers on load. A child is loaded as Obsidian
	// loads one added to a loaded plugin, which is what puts the timecode
	// click listener on the document, and unloaded with the plugin when the
	// case ends, so no case's listener answers the next case's click.
	const plugin = partialPlugin({
		registerMarkdownPostProcessor: jest.fn(),
		registerEvent: jest.fn(),
		addChild: <T extends Component>(child: T): T => {
			child.load();
			cleanups.push(() => {
				child.unload();
			});
			return child;
		},
		removeChild: jest.fn(),
	});

	const registrar = new EnhancedPlayerRegistrar(
		plugin,
		app,
		// No waveform: drawing one decodes the file, which jsdom cannot.
		() => ({
			...DEFAULT_SETTINGS,
			enhancedPlayerEnabled: true,
			playerShowWaveform: false,
		}),
		store,
		// Probed as audio in an earlier session, so the embed creator builds
		// the enhanced player at once instead of probing the file.
		partial<MediaKindStore>({
			load: () => Promise.resolve(),
			get: () => 'audio',
			set: jest.fn(),
			handleRename: jest.fn(),
			handleDelete: jest.fn(),
			flush: jest.fn(),
		}),
	);

	registrar.register();
	cleanups.push(() => {
		registrar.dispose();
	});
	let latest: PlaybackControlsState | null = null;
	registrar.subscribePlayback((state) => {
		latest = state;
	});

	const container = makePlayerContainer();

	const create = embedByExtension['mp4'] as (
		info: EmbedInfo,
		file: TFile,
		subpath: string,
	) => { load(): void; unload(): void };

	const player = create(
		partial<EmbedInfo>({ containerEl: container, sourcePath: 'note.md' }),
		recording,
		'',
	);

	player.load();
	await tick();
	shared.audio.setReady(1);
	shared.audio.setDuration(600);

	return {
		container,
		snapshot: () => latest,
		note,
		audio: shared.audio,
		positions: store.positions,
		registrar,
		rebuildView,
	};
}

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

describe('the plugin turned off while a recording plays', () => {
	// The player of a note is unloaded while the registry still knows the
	// playback, and the one of a board only after it forgot it.
	it.each([
		{ where: 'a note', viewType: 'markdown' },
		{ where: 'a board', viewType: 'canvas' },
	] as const)(
		'keeps the position it was at in $where',
		async ({ viewType }) => {
			const { audio, positions, registrar, rebuildView } =
				await mountedEmbed(viewType);

			// A browser reports a pause in a later task, not inside pause(). The
			// shared double reports it at once, which saves the position in any
			// order.
			jest.mocked(audio.pause).mockImplementation(() => {
				setTimeout(() => audio.dispatchEvent(new Event('pause')), 0);
			});

			await audio.play();
			audio.currentTime = 40;
			registrar.dispose();
			await tick();

			expect(rebuildView).toHaveBeenCalledTimes(1);
			expect(positions.get(RECORDING)).toBe(40);
		},
	);
});
