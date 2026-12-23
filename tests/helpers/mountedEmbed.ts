/**
 * The real registrar with the real player it mounts for one embed, over a
 * vault holding that recording and one shared audio element: what a suite
 * needs to follow playback from the plugin's own entry points.
 * @module tests/helpers/mountedEmbed
 */

import type { App, Component, TFile, WorkspaceLeaf } from 'obsidian';
import type { EmbedInfo } from 'src/obsidian/embedRegistry';
import { EnhancedPlayerRegistrar } from 'src/player/EnhancedPlayerRegistrar';
import type { MediaKindStore } from 'src/player/MediaKindStore';
import type { PlaybackControlsState } from 'src/player/playbackControls';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import { createMockApp } from './createApp';
import { partial } from './doubles';
import { fileAt, partialPlugin } from './obsidianMock';
import {
	type ControllableAudio,
	installSharedAudio,
	makeMarkerStore,
	makePlayerContainer,
	tick,
} from './playbackHarness';

/** The recording, named with a space so a Markdown link has to encode it. */
export const RECORDING = 'rec one.mp4';

/** An embed of the recording with its player, mounted and ready. */
export interface MountedEmbed {
	/** The embedded player's container. */
	container: HTMLElement;
	/** The latest playback the status bar was pushed. */
	snapshot: () => PlaybackControlsState | null;
	/** The note the embed is written in. */
	note: TFile;
	/** The element every player of the recording shares. */
	audio: ControllableAudio;
	/** The positions stored for recordings, by path. */
	positions: ReadonlyMap<string, number>;
	registrar: EnhancedPlayerRegistrar;
	/** Unloads the player, as Obsidian does when its view goes. */
	unloadPlayer: () => void;
	/** Takes everything down; after a case, or its listeners answer the next. */
	release: () => void;
}

/**
 * Registers the real registrar over a vault holding the recording, mounts the
 * player its embed creator builds for it, and parks playback at the start of
 * a ten-minute file.
 * @param openNotes - The leaves showing notes
 * @returns The mounted embed
 */
export async function mountEmbed(
	openNotes: WorkspaceLeaf[] = [],
): Promise<MountedEmbed> {
	const shared = installSharedAudio();
	const store = makeMarkerStore();
	const cleanups: (() => void)[] = [shared.restore];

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
			getLeavesOfType: (type: string) =>
				type === 'markdown' ? openNotes : [],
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
		unloadPlayer: () => {
			player.unload();
		},
		release: () => {
			while (cleanups.length > 0) {
				cleanups.pop()?.();
			}
		},
	};
}
