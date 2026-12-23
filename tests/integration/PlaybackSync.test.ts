/**
 * Cross-surface playback sync guards. These drive the REAL AudioPlayer and the
 * REAL AudioPlayerRegistry against one shared audio element (the global Audio
 * factory is stubbed so both bind to the same controllable element), so a
 * regression that lets a timecode seek, a second view of the file, or the
 * status bar drift onto a different element - the "plays but the embed shows
 * 0:00" class of bug - fails here instead of only in Obsidian. The palette
 * commands are driven the same way, through the mock plugin's command
 * registry, so a hotkey and a click on the control row are proven to reach
 * the one element.
 * @jest-environment jsdom
 */

import { menuInstances } from '../mocks/obsidian';
import { at } from '../helpers/assertions';
import { allEls, clickControl, control, el } from '../helpers/dom';
import { MARKER, PLAYBACK, PLAYER } from '../helpers/selectors';
import { playbackActionFamily } from 'src/actions/playback/playbackActions';
import { positionActionFamily } from 'src/actions/position/positionActions';
import { RecordingStatus } from 'src/types';
import { registerActionCommands } from 'src/actions/core/registerActionCommands';
import { AudioPlayer } from 'src/player/AudioPlayer';
import {
	AudioPlayerRegistry,
	playbackKey,
} from 'src/player/AudioPlayerRegistry';
import type { RecordingSidecarStore } from 'src/sidecar/RecordingSidecarStore';
import type { PlayerMarker } from 'src/markers/markerModel';
import { WaveformPeakCache } from 'src/player/WaveformData';
import type { ResolvedPlayerSettings } from 'src/player/playerSettings';
import type { PlaybackControlsState } from 'src/player/playbackControls';
import {
	installSharedAudio,
	makeMarkerStore,
	makePlayerApp,
	makePlayerContainer,
	makePlayerFile,
	makeRefusingDecoder,
	timeText,
	tick,
} from '../helpers/playbackHarness';
import { MediaSessionBridge } from 'src/player/MediaSessionBridge';
import {
	installMediaSession,
	type MediaSessionDouble,
} from '../helpers/mediaSession';
import {
	asMockPlugin,
	fileAt,
	mockPluginHost,
	partialPlugin,
} from '../helpers/obsidianMock';
import type { Component } from 'obsidian';
import { ContextMenu } from 'src/actions/ContextMenu';
import { registeredMenus } from '../helpers/menuFamilies';
import { makePopoutWindow } from '../helpers/popoutHarness';
import { partial } from '../helpers/doubles';
import { createRecordingSurfaces } from '../helpers/recordingSurfaces';
import { createMockApp } from '../helpers/createApp';
import type { ActionServices } from 'src/actions/core/actionServices';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';

const app = makePlayerApp();

const decoder = makeRefusingDecoder();

const PLAIN: ResolvedPlayerSettings = {
	showWaveform: false,
	enableMarkers: false,
	skipSeconds: 10,
};

const WITH_MARKERS: ResolvedPlayerSettings = {
	showWaveform: false,
	enableMarkers: true,
	skipSeconds: 10,
};

/**
 * Mounts a real AudioPlayer for the file into a fresh container and hands the
 * player back with it, for a case that has to unload it: closing the note is a
 * lifecycle event the player answers, and nothing else can trigger it.
 * @param registry - The registry the player binds its shared element through
 * @param store - Sidecar the player reads and writes; its own by default
 * @param startSeconds - The embed's #t= offset, absent by default
 * @returns The container the player rendered into, and the player itself
 */
function mountPlayerChild(
	registry: AudioPlayerRegistry,
	store: RecordingSidecarStore = makeMarkerStore(),
	startSeconds: number | null = null,
): { container: HTMLElement; player: AudioPlayer } {
	const container = makePlayerContainer();
	const player = new AudioPlayer(
		container,
		app,
		makePlayerFile(),
		PLAIN,
		registry,
		new WaveformPeakCache(),
		decoder,
		store,
		{ startSeconds, sourcePath: 'note.md', immediate: true },
	);
	// Through load() rather than onload(), so the component records itself as
	// loaded and a later unload() actually runs what the player registered.
	player.load();
	return { container, player };
}

/**
 * Mounts a real AudioPlayer for the file into a fresh container.
 * @param registry - The registry the player binds its shared element through
 * @param store - Sidecar the player reads and writes; its own by default
 * @param startSeconds - The embed's #t= offset, absent by default
 * @returns The container the player rendered into
 */
function mountPlayer(
	registry: AudioPlayerRegistry,
	store: RecordingSidecarStore = makeMarkerStore(),
	startSeconds: number | null = null,
): HTMLElement {
	return mountPlayerChild(registry, store, startSeconds).container;
}

/** A container nested in a CodeMirror editor, so the player is editable. */
function makeEditableContainer(): HTMLElement {
	const editor = makePlayerContainer();
	editor.addClass('cm-editor');
	return editor.createDiv();
}

/** Mounts a markers-enabled real AudioPlayer into the given container. */
function mountMarkerPlayer(
	registry: AudioPlayerRegistry,
	store: RecordingSidecarStore,
	container: HTMLElement,
): void {
	new AudioPlayer(
		container,
		app,
		makePlayerFile(),
		WITH_MARKERS,
		registry,
		new WaveformPeakCache(),
		decoder,
		store,
		{ startSeconds: null, sourcePath: 'note.md', immediate: true },
	).onload();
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
 * Installs the shared audio element and restores it when the case ends, so a
 * case reads as its arrangement and its assertion with no teardown between.
 * @returns The installed shared element
 */
function sharedAudio(): ReturnType<typeof installSharedAudio> {
	const shared = installSharedAudio();
	cleanups.push(shared.restore);
	return shared;
}

/**
 * Registers the real playback commands the way the plugin does at load: they
 * pull the live playback from the registry on every check. The marker
 * commands are position actions over the same playback, writing the store
 * the players read and telling them to read it again, as the plugin wires
 * them. A subscriber records what the status bar is pushed alongside, so a
 * case can assert that the two agree instead of assuming it.
 * @param registry - The registry publishing the active playback
 * @param store - The sidecar the marker commands write
 * @returns The plugin holding the commands and a reader for what was pushed
 */
function withPlaybackCommands(
	registry: AudioPlayerRegistry,
	store: RecordingSidecarStore = makeMarkerStore(),
): {
	plugin: ReturnType<typeof asMockPlugin>;
	snapshot: () => PlaybackControlsState | null;
} {
	const plugin = mockPluginHost(app);
	let latest: PlaybackControlsState | null = null;
	registry.subscribePlayback((state) => {
		latest = state;
	});
	const playback = (): PlaybackControlsState | null =>
		registry.currentPlaybackState();
	const pickNothing = jest.fn();
	registerActionCommands(plugin, playbackActionFamily(playback), pickNothing);
	registerActionCommands(
		plugin,
		positionActionFamily(
			partial<ActionServices>({
				app: createMockApp({
					vault: { getFileByPath: () => makePlayerFile() },
				}).app,
				getSettings: () =>
					partial<AudioRecorderSettings>({
						playerEnableMarkers: true,
					}),
				recordingSidecar: store,
				onMarkersChanged: (path: string) => {
					registry.reloadMarkers(path, null);
				},
			}),
			playback,
		),
		pickNothing,
	);
	return { plugin: asMockPlugin(plugin), snapshot: () => latest };
}

/**
 * The arrangement every playback-command case opens with: a player mounted on
 * the shared element, the real commands over the same registry, and playback
 * parked at a known position.
 * @param shared - The installed shared audio element
 * @returns The player's container, the registry behind it, the command host,
 *   and a reader for what the status bar was pushed
 */
async function playingEmbed(
	shared: ReturnType<typeof installSharedAudio>,
): Promise<{
	container: HTMLElement;
	plugin: ReturnType<typeof asMockPlugin>;
	registry: AudioPlayerRegistry;
	snapshot: () => PlaybackControlsState | null;
}> {
	const registry = new AudioPlayerRegistry();
	const { plugin, snapshot } = withPlaybackCommands(registry);
	const container = mountPlayer(registry);
	await tick();
	startPlaybackAt(registry, shared.audio, 30);
	return { container, plugin, registry, snapshot };
}

/**
 * Shows the playback of the registry in the status bar, through the surfaces
 * that decide there what the plugin shows, from the moment of the call on.
 * @param registry - The registry publishing the active playback
 * @returns The status bar element, and the surfaces that draw it
 */
function mountStatusBar(
	registry: AudioPlayerRegistry,
): Pick<ReturnType<typeof createRecordingSurfaces>, 'bar' | 'surfaces'> {
	const { surfaces, bar } = createRecordingSurfaces();
	registry.subscribePlayback((state) => {
		surfaces.showPlayback(state);
	});
	return { surfaces, bar };
}

/** Starts the shared playback and parks it at a known position. */
function startPlaybackAt(
	registry: AudioPlayerRegistry,
	audio: { setReady(value: number): void; setDuration(value: number): void },
	seconds: number,
): void {
	audio.setReady(1);
	audio.setDuration(600);
	registry.seekSharedAudio(playbackKey('rec.mp4', null), seconds);
}

describe('timecode seek stays in sync with the embedded player', () => {
	it('reuses the embed element so a seek moves the visible time display', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const container = mountPlayer(registry);
			await tick();
			// Metadata arrives with a real duration
			shared.audio.setReady(1);
			shared.audio.setDuration(3600);

			// A timecode click with no connected player still reuses the file's
			// one shared element instead of spawning a second, silent one
			expect(
				registry.seekSharedAudio(playbackKey('rec.mp4', null), 1800),
			).toBe(true);

			// The embed reflects the seek: it was on the same element all along
			// (a one-hour total formats as h:mm:ss, matching the real player)
			expect(timeText(container)).toBe('0:30:00 / 1:00:00');
			expect(shared.audio.paused).toBe(false);
		} finally {
			shared.restore();
		}
	});

	it('keeps two views of one file on a single playback', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const reading = mountPlayer(registry);
			const editing = mountPlayer(registry);
			await tick();
			shared.audio.setReady(1);
			shared.audio.setDuration(600);

			registry.seekSharedAudio(playbackKey('rec.mp4', null), 120);

			// Both embeds share the one element, so both show the same position
			expect(timeText(reading)).toBe('2:00 / 10:00');
			expect(timeText(editing)).toBe('2:00 / 10:00');
		} finally {
			shared.restore();
		}
	});

	it('publishes the same playback to the status bar', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const snapshots: (PlaybackControlsState | null)[] = [];
			registry.subscribePlayback((state) => {
				snapshots.push(state);
			});
			mountPlayer(registry);
			await tick();
			shared.audio.setReady(1);
			shared.audio.setDuration(600);

			registry.seekSharedAudio(playbackKey('rec.mp4', null), 90);

			const latest = snapshots[snapshots.length - 1];
			expect(latest).toEqual(
				expect.objectContaining({
					currentTime: 90,
					duration: 600,
					paused: false,
				}),
			);
		} finally {
			shared.restore();
		}
	});
});

describe('the playback the status bar shows', () => {
	it('leaves the bar when the playback is stopped, and the embed with it', async () => {
		const shared = sharedAudio();
		const registry = new AudioPlayerRegistry();
		const { bar } = mountStatusBar(registry);
		const container = mountPlayer(registry);
		await tick();

		startPlaybackAt(registry, shared.audio, 30);

		expect(timeText(container)).toContain('0:30');

		clickControl(bar, 'Stop playback');

		expect(bar).not.toHaveControl('Stop playback');
		expect(timeText(container)).toContain('0:00');
	});

	it('waits for the end of a recording and shows where playback is then', async () => {
		const shared = sharedAudio();
		const registry = new AudioPlayerRegistry();
		const { bar, surfaces } = mountStatusBar(registry);
		mountPlayer(registry);
		await tick();
		surfaces.showRecording(RecordingStatus.Recording);

		startPlaybackAt(registry, shared.audio, 30);
		expect(bar).not.toHaveControl('Stop playback');
		surfaces.showRecording(RecordingStatus.Idle);

		expect(bar).toHaveControl('Stop playback');
		expect(bar.textContent).toContain('0:30');
	});
});

describe('the volume set in the embed', () => {
	// The status bar draws its volume track filled up to the thumb, from the
	// snapshot the registry publishes. A volume moved in the embed reaches the
	// status bar only through that snapshot, so the fill has to follow it
	// there, or the strip shows the old level beside a thumb at the new one.
	it('fills the status-bar volume track up to the level set in the embed', async () => {
		const shared = sharedAudio();
		const registry = new AudioPlayerRegistry();
		const { bar } = mountStatusBar(registry);
		const container = mountPlayer(registry);
		await tick();

		startPlaybackAt(registry, shared.audio, 30);
		const embedVolume = el<HTMLInputElement>(container, PLAYER.volume);

		embedVolume.value = '0.3';
		embedVolume.dispatchEvent(new Event('input', { bubbles: true }));

		const barVolume = el<HTMLInputElement>(bar, PLAYBACK.volume);
		expect(barVolume.value).toBe('0.3');
		expect(barVolume.style.getPropertyValue('--slider-fill-ratio')).toBe(
			'0.3',
		);
	});

	it('stays muted when the status bar first shows a lowered volume', async () => {
		// The strip builds its slider at full volume and then shows the level
		// of the playback. Obsidian's slider reports a value set from code as
		// if it had been dragged, and a drag to an audible level unmutes, so
		// a strip that heard its own update back would unmute the recording
		// the moment it appeared.
		const shared = sharedAudio();
		const registry = new AudioPlayerRegistry();
		const container = mountPlayer(registry);
		await tick();
		const embedVolume = el<HTMLInputElement>(container, PLAYER.volume);

		embedVolume.value = '0.4';
		embedVolume.dispatchEvent(new Event('input', { bubbles: true }));
		clickControl(container, 'Mute / unmute');

		expect(shared.audio.muted).toBe(true);
		const { bar } = mountStatusBar(registry);

		startPlaybackAt(registry, shared.audio, 30);

		expect(shared.audio.muted).toBe(true);
		expect(el<HTMLInputElement>(bar, PLAYBACK.volume).value).toBe('0.4');
		expect(control(bar, 'Mute / unmute').getAttribute('aria-pressed')).toBe(
			'true',
		);
		expect(
			control(container, 'Mute / unmute').getAttribute('aria-pressed'),
		).toBe('true');
	});
});

describe('status-bar markers follow the player edit mode', () => {
	it('withholds markers and persists nothing for a read-only player', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const snapshots: (PlaybackControlsState | null)[] = [];
			registry.subscribePlayback((state) => {
				snapshots.push(state);
			});
			// Reading view container (not inside a CodeMirror editor)
			const store = makeMarkerStore();
			mountMarkerPlayer(registry, store, makePlayerContainer());
			await tick();
			shared.audio.setReady(1);
			shared.audio.setDuration(600);

			registry.seekSharedAudio(playbackKey('rec.mp4', null), 30);

			const state = snapshots[snapshots.length - 1];
			expect(state?.markersEnabled).toBe(false);
			// A stale add-marker command must not write a sidecar from a
			// read-only view
			state?.onAddMarker('bookmark');
			await tick();
			expect(store.updateMarkers).not.toHaveBeenCalled();
		} finally {
			shared.restore();
		}
	});

	it('offers markers and persists them for an editable player', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const snapshots: (PlaybackControlsState | null)[] = [];
			registry.subscribePlayback((state) => {
				snapshots.push(state);
			});
			// Live Preview container (inside a CodeMirror editor)
			const store = makeMarkerStore();
			mountMarkerPlayer(registry, store, makeEditableContainer());
			await tick();
			shared.audio.setReady(1);
			shared.audio.setDuration(600);

			registry.seekSharedAudio(playbackKey('rec.mp4', null), 42);

			const state = snapshots[snapshots.length - 1];
			expect(state?.markersEnabled).toBe(true);
			state?.onAddMarker('chapter');
			await tick();
			// The marker is written against the recording the status bar is
			// controlling, not whatever file happens to be open.
			expect(store.updateMarkers).toHaveBeenCalledWith(
				'rec.mp4',
				expect.any(Function),
			);
		} finally {
			shared.restore();
		}
	});
});

/** Chapters that leave the opening of the recording uncovered. */
const LATE_CHAPTERS: PlayerMarker[] = [
	{ id: 'late-chapter-1', time: 120, label: 'Body', kind: 'chapter' },
	{ id: 'late-chapter-2', time: 300, label: 'Close', kind: 'chapter' },
];

/** Two generated chapters, as written to a recording's marker sidecar. */
const CHAPTERS: PlayerMarker[] = [
	{ id: 'auto-chapter-1', time: 0, label: 'Intro', kind: 'chapter' },
	{ id: 'auto-chapter-2', time: 120, label: 'Middle', kind: 'chapter' },
];

/**
 * The arrangement every chapter case opens with: a markers-enabled player on
 * the shared element, the real commands over the same registry, the given
 * chapters written to its store, and playback parked at a known position.
 * @param shared - The installed shared audio element
 * @param chapters - Chapters to write to the recording's sidecar
 * @param seconds - Where to park playback
 * @returns The registry, the embed container, the command host, and a reader
 *   for what the status bar was pushed
 */
async function chapteredEmbed(
	shared: ReturnType<typeof installSharedAudio>,
	chapters: PlayerMarker[] = CHAPTERS,
	seconds = 30,
): Promise<{
	registry: AudioPlayerRegistry;
	container: HTMLElement;
	plugin: ReturnType<typeof asMockPlugin>;
	snapshot: () => PlaybackControlsState | null;
}> {
	const registry = new AudioPlayerRegistry();
	const { plugin, snapshot } = withPlaybackCommands(registry);
	const store = makeMarkerStore();
	const container = makeEditableContainer();
	mountMarkerPlayer(registry, store, container);
	await tick();
	await store.updateMarkers('rec.mp4', () => chapters);
	registry.reloadMarkers('rec.mp4', null);
	await tick();
	startPlaybackAt(registry, shared.audio, seconds);
	return { registry, container, plugin, snapshot };
}

/** Reads the chapter labels the player rendered, in list order. */
function markerLabels(container: HTMLElement): string[] {
	return allEls(container, MARKER.label).map(
		(label) => label.getAttribute('value') ?? '',
	);
}

describe('generated chapters reach an already-open player', () => {
	it('shows chapters in an open Live Preview player after an external write', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const store = makeMarkerStore();
			// Live Preview container (inside a CodeMirror editor)
			const container = makeEditableContainer();
			mountMarkerPlayer(registry, store, container);
			await tick();
			shared.audio.setReady(1);
			shared.audio.setDuration(600);

			// Auto chapters write the sidecar, then the registrar reloads
			// every open player of the file through the shared marker-reload
			// path (source is null: the write came from outside any player)
			await store.updateMarkers('rec.mp4', () => CHAPTERS);
			registry.reloadMarkers('rec.mp4', null);
			await tick();

			// The open embed shows the chapters at once, without a re-mount
			expect(allEls(container, MARKER.row)).toHaveLength(2);
			expect(markerLabels(container)).toEqual(['Intro', 'Middle']);
		} finally {
			shared.restore();
		}
	});

	it('recovers chapters written while the Live Preview widget was detached', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const store = makeMarkerStore();
			const container = makeEditableContainer();
			mountMarkerPlayer(registry, store, container);
			await tick();
			shared.audio.setReady(1);
			shared.audio.setDuration(600);

			// Live Preview detaches the embed's widget while the async
			// generation runs, so the reload lands on a disconnected player
			const parent = container.parentElement as HTMLElement;
			container.remove();
			expect(container.isConnected).toBe(false);

			await store.updateMarkers('rec.mp4', () => CHAPTERS);
			registry.reloadMarkers('rec.mp4', null);
			await tick();

			// Obsidian reattaches the same widget DOM: the chapters written
			// while it was detached must be there, not a stale empty list
			parent.appendChild(container);
			expect(container.isConnected).toBe(true);
			expect(allEls(container, MARKER.row)).toHaveLength(2);
			expect(markerLabels(container)).toEqual(['Intro', 'Middle']);
		} finally {
			shared.restore();
		}
	});
});

describe('changing the skip step', () => {
	it('moves the embed, the status bar, and the commands to the new step', async () => {
		const shared = sharedAudio();
		const { container, plugin, registry, snapshot } =
			await playingEmbed(shared);

		registry.applySettings({ ...PLAIN, skipSeconds: 30 });

		// The embed relabels its own control and moves by the new step, and
		// the status-bar snapshot reports the same number, so a saved step
		// cannot leave the surfaces of one playback disagreeing
		expect(snapshot()?.skipSeconds).toBe(30);
		clickControl(container, 'Forward 30s');
		expect(shared.audio.currentTime).toBe(60);

		// The command reads the step through that same snapshot
		expect(plugin.invokeCommand('skip-playback-back')).toBe(true);
		expect(shared.audio.currentTime).toBe(30);
	});
});

describe('playback commands drive the same playback as the controls', () => {
	it('offers no command while nothing is playing', () => {
		const registry = new AudioPlayerRegistry();
		const { plugin } = withPlaybackCommands(registry);

		const ids = plugin.registeredCommands.map((command) => command.id);

		// Every playback command is registered - the transport, and the three
		// that act at the playing position - and every one of them reports
		// itself unavailable, so none reaches the palette or fires a hotkey
		expect(ids).toHaveLength(13);
		expect(ids.filter((id) => plugin.invokeCommand(id))).toEqual([]);
	});

	it('pauses the shared element and the status-bar snapshot together', async () => {
		const shared = installSharedAudio();
		try {
			const { plugin, snapshot } = await playingEmbed(shared);

			expect(plugin.invokeCommand('toggle-playback')).toBe(true);

			expect(shared.audio.paused).toBe(true);
			expect(snapshot()?.paused).toBe(true);
		} finally {
			shared.restore();
		}
	});

	it('withdraws the commands once playback is stopped', async () => {
		const shared = installSharedAudio();
		try {
			const { plugin } = await playingEmbed(shared);

			expect(plugin.invokeCommand('stop-playback')).toBe(true);

			// Stop dismisses the controls, so the hotkeys go quiet with them
			expect(plugin.invokeCommand('toggle-playback')).toBe(false);
		} finally {
			shared.restore();
		}
	});

	it('steps the speed on the element, the embed, and the snapshot', async () => {
		const shared = installSharedAudio();
		try {
			const { container, plugin, snapshot } = await playingEmbed(shared);

			expect(plugin.invokeCommand('increase-playback-speed')).toBe(true);

			// One step lands on the preset the embed's own speed menu offers,
			// and all three surfaces report it
			expect(shared.audio.playbackRate).toBe(1.25);
			expect(el(container, PLAYER.speed).textContent).toBe('1.25x');
			expect(snapshot()?.playbackRate).toBe(1.25);

			expect(plugin.invokeCommand('decrease-playback-speed')).toBe(true);
			expect(shared.audio.playbackRate).toBe(1);
			expect(el(container, PLAYER.speed).textContent).toBe('1x');
		} finally {
			shared.restore();
		}
	});

	it('steps the speed on from where the embed menu left it', async () => {
		const shared = installSharedAudio();
		try {
			const { container, plugin, snapshot } = await playingEmbed(shared);
			shared.audio.pause();

			// The speed is raised from the embed's own menu, which writes the
			// element and tells no surface about it
			el(container, PLAYER.speed).click();
			at(menuInstances, menuInstances.length - 1)
				.items.find((item) => item.title === '2x')
				?.click();

			expect(shared.audio.playbackRate).toBe(2);
			// The status bar hears about it all the same, with no command run
			expect(snapshot()?.playbackRate).toBe(2);

			expect(plugin.invokeCommand('increase-playback-speed')).toBe(true);

			// One preset on from 2x, not from the speed playback started at
			expect(shared.audio.playbackRate).toBe(2.5);
			expect(el(container, PLAYER.speed).textContent).toBe('2.5x');
			expect(snapshot()?.playbackRate).toBe(2.5);
		} finally {
			shared.restore();
		}
	});

	it('jumps to a chapter in the embed and the snapshot', async () => {
		const shared = installSharedAudio();
		try {
			const { container, plugin, snapshot } =
				await chapteredEmbed(shared);

			expect(plugin.invokeCommand('go-to-next-chapter')).toBe(true);

			// The chapter at 2:00 is reached on the one shared element, so the
			// embed display and the status-bar snapshot agree
			expect(timeText(container)).toBe('2:00 / 10:00');
			expect(snapshot()?.currentTime).toBe(120);

			expect(plugin.invokeCommand('go-to-previous-chapter')).toBe(true);
			expect(timeText(container)).toBe('0:00 / 10:00');
		} finally {
			shared.restore();
		}
	});

	it('hides the chapter commands for a player without markers', async () => {
		const shared = installSharedAudio();
		try {
			const { plugin } = await playingEmbed(shared);

			// Markers are off for this player, so it defines no chapters to
			// navigate, while the transport commands stay available
			expect(plugin.invokeCommand('go-to-next-chapter')).toBe(false);
			expect(plugin.invokeCommand('go-to-previous-chapter')).toBe(false);
			expect(plugin.invokeCommand('skip-playback-forward')).toBe(true);
		} finally {
			shared.restore();
		}
	});

	it('withholds the marker commands from a read-only player', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const store = makeMarkerStore();
			const { plugin } = withPlaybackCommands(registry, store);
			// Reading view container (not inside a CodeMirror editor)
			mountMarkerPlayer(registry, store, makePlayerContainer());
			await tick();
			startPlaybackAt(registry, shared.audio, 30);

			expect(plugin.invokeCommand('add-playback-bookmark')).toBe(false);
			expect(plugin.invokeCommand('add-playback-chapter')).toBe(false);
			await tick();
			expect(store.updateMarkers).not.toHaveBeenCalled();

			// Chapter navigation only reads the markers, so it survives where
			// creating one does not
			expect(plugin.invokeCommand('go-to-next-chapter')).toBe(true);
		} finally {
			shared.restore();
		}
	});

	it('adds a marker at the playing position from an editable player', async () => {
		const shared = installSharedAudio();
		try {
			const registry = new AudioPlayerRegistry();
			const store = makeMarkerStore();
			const { plugin } = withPlaybackCommands(registry, store);
			// Live Preview container (inside a CodeMirror editor)
			const container = makeEditableContainer();
			mountMarkerPlayer(registry, store, container);
			await tick();
			startPlaybackAt(registry, shared.audio, 42);

			expect(plugin.invokeCommand('add-playback-bookmark')).toBe(true);
			await tick();

			// The marker lands on the recording the command was offered for,
			// at the position the embed is showing
			expect(store.updateMarkers).toHaveBeenCalledWith(
				'rec.mp4',
				expect.any(Function),
			);
			expect(container).toHaveMarkerAt(42);
		} finally {
			shared.restore();
		}
	});
});

describe('resuming where a recording was left off', () => {
	/**
	 * A store already holding a position for the recording, as an earlier
	 * listening session would have left it.
	 * @param position - The remembered offset in seconds
	 * @returns The store double, with the position in place
	 */
	function storeHolding(
		position: number,
	): ReturnType<typeof makeMarkerStore> {
		const store = makeMarkerStore();
		store.positions.set('rec.mp4', position);
		return store;
	}

	/** A shared element that already knows how long the recording is. */
	function loadedAudio(): ReturnType<typeof installSharedAudio> {
		const shared = sharedAudio();
		shared.audio.setReady(1);
		shared.audio.setDuration(600);
		return shared;
	}

	it('starts the embed at the stored position, on the shared element', async () => {
		const shared = loadedAudio();
		const registry = new AudioPlayerRegistry();
		const { snapshot } = withPlaybackCommands(registry);
		const container = mountPlayer(registry, storeHolding(300));
		await tick();

		// The one shared element carries the resumed position, so the
		// embed display and the status-bar snapshot show it alike
		expect(timeText(container)).toBe('5:00 / 10:00');
		expect(shared.audio.paused).toBe(true);
		startPlaybackAt(registry, shared.audio, 300);
		expect(snapshot()?.currentTime).toBe(300);
	});

	it('lets an explicit position in the embed outrank the stored one', async () => {
		const shared = loadedAudio();
		const registry = new AudioPlayerRegistry();
		const container = mountPlayer(registry, storeHolding(300), 42);
		await tick();

		// The #t= offset is what the link asked for, so the remembered
		// position does not touch the element
		expect(shared.audio.currentTime).toBe(0);
		expect(timeText(container)).toBe('0:42 / 10:00');
	});

	it('leaves playback that is already under way where it stands', async () => {
		const shared = loadedAudio();
		const registry = new AudioPlayerRegistry();
		// The element is already part-way through when the embed mounts,
		// which is a listener the resume must not move
		shared.audio.currentTime = 100;
		const container = mountPlayer(registry, storeHolding(300));
		await tick();

		expect(timeText(container)).toBe('1:40 / 10:00');
	});

	it('remembers the position when playback pauses', async () => {
		const shared = loadedAudio();
		const registry = new AudioPlayerRegistry();
		const store = makeMarkerStore();
		mountPlayer(registry, store);
		await tick();
		startPlaybackAt(registry, shared.audio, 300);

		shared.audio.dispatchEvent(new Event('pause'));
		await tick();

		expect(store.positions.get('rec.mp4')).toBe(300);
	});

	it('forgets the position once the recording has been heard out', async () => {
		const shared = loadedAudio();
		const registry = new AudioPlayerRegistry();
		const store = storeHolding(300);
		mountPlayer(registry, store);
		await tick();

		shared.audio.dispatchEvent(new Event('ended'));
		await tick();

		expect(store.positions.has('rec.mp4')).toBe(false);
	});

	it('remembers where a closed note left the recording', async () => {
		const shared = loadedAudio();
		const registry = new AudioPlayerRegistry();
		const store = makeMarkerStore();
		const { player } = mountPlayerChild(registry, store);
		await tick();
		startPlaybackAt(registry, shared.audio, 420);

		player.unload();
		await tick();

		expect(store.positions.get('rec.mp4')).toBe(420);
	});

	it('keeps the stored position when a timecode embed is closed unplayed', async () => {
		// A #t= embed gets its own shared element and never restores, so it
		// knows nothing about what is on disk. Closing it reported the
		// timecode as the place the listener stopped, and an offset that
		// early reads as "not worth resuming" - which cleared the position an
		// earlier session had left, from a note that was only opened.
		const shared = loadedAudio();
		const registry = new AudioPlayerRegistry();
		const store = storeHolding(300);
		const { player } = mountPlayerChild(registry, store, 5);
		await tick();

		player.unload();
		await tick();

		expect(store.positions.get('rec.mp4')).toBe(300);
		expect(shared.audio.currentTime).toBe(0);
	});
});

describe('repeating one chapter', () => {
	/** Reads the pressed state the embed's repeat button reports. */
	function loopPressed(container: HTMLElement): string | null {
		return control(container, 'Repeat current chapter').getAttribute(
			'aria-pressed',
		);
	}

	it('shows the loop engaged on the embed and in the snapshot alike', async () => {
		const shared = sharedAudio();
		const { container, plugin, snapshot } = await chapteredEmbed(shared);

		expect(plugin.invokeCommand('toggle-chapter-loop')).toBe(true);

		expect(loopPressed(container)).toBe('true');
		expect(snapshot()?.chapterLoopEnabled).toBe(true);
	});

	it('returns to the chapter start when playback reaches its end', async () => {
		const shared = sharedAudio();
		const { container, plugin, snapshot } = await chapteredEmbed(shared);
		plugin.invokeCommand('toggle-chapter-loop');

		// Playback runs on past the boundary of the chapter at 0:00,
		// which the next chapter at 2:00 closes
		shared.audio.currentTime = 120;

		expect(timeText(container)).toBe('0:00 / 10:00');
		expect(snapshot()?.currentTime).toBe(0);
	});

	it('moves the repeated stretch with a jump to another chapter', async () => {
		const shared = sharedAudio();
		const { container, plugin } = await chapteredEmbed(shared);
		plugin.invokeCommand('toggle-chapter-loop');

		// The listener moves on to the chapter at 2:00, so that is what
		// repeats; the last chapter ends with the recording, and playing
		// past 2:00 is inside it rather than out of it
		plugin.invokeCommand('go-to-next-chapter');
		shared.audio.currentTime = 300;

		expect(timeText(container)).toBe('5:00 / 10:00');
	});

	it('runs the recording out normally once the loop is switched off', async () => {
		const shared = sharedAudio();
		const { container, plugin, snapshot } = await chapteredEmbed(shared);
		plugin.invokeCommand('toggle-chapter-loop');
		plugin.invokeCommand('toggle-chapter-loop');

		shared.audio.currentTime = 120;

		expect(loopPressed(container)).toBe('false');
		expect(snapshot()?.chapterLoopEnabled).toBe(false);
		expect(timeText(container)).toBe('2:00 / 10:00');
	});

	it('repeats the last chapter, which the recording itself ends', async () => {
		const shared = sharedAudio();
		const { container, plugin } = await chapteredEmbed(shared);
		// Into the chapter at 2:00, the last one: nothing closes it but
		// the end of the recording, so no boundary is ever crossed
		shared.audio.currentTime = 300;
		plugin.invokeCommand('toggle-chapter-loop');

		shared.audio.dispatchEvent(new Event('ended'));

		expect(timeText(container)).toBe('2:00 / 10:00');
	});

	it('leaves the recording to end where the loop sits on no chapter', async () => {
		const shared = sharedAudio();
		const { container, plugin } = await chapteredEmbed(shared);
		plugin.invokeCommand('toggle-chapter-loop');
		plugin.invokeCommand('toggle-chapter-loop');

		shared.audio.dispatchEvent(new Event('ended'));

		expect(timeText(container)).toBe('0:30 / 10:00');
	});

	it('engages the loop from the embed own button', async () => {
		const shared = sharedAudio();
		const { container, snapshot } = await chapteredEmbed(shared);

		control(container, 'Repeat current chapter').click();

		expect(loopPressed(container)).toBe('true');
		expect(snapshot()?.chapterLoopEnabled).toBe(true);
	});

	it('takes up the first chapter playback reaches after the loop is set', async () => {
		const shared = sharedAudio();
		// A recording whose first chapter starts well in, so the loop can be
		// engaged where no chapter covers the position yet
		const { container, plugin } = await chapteredEmbed(
			shared,
			LATE_CHAPTERS,
		);
		plugin.invokeCommand('toggle-chapter-loop');

		shared.audio.currentTime = 150;
		shared.audio.currentTime = 300;

		expect(timeText(container)).toBe('2:00 / 10:00');
	});

	it('offers no loop to a player that has no chapters', async () => {
		const shared = sharedAudio();
		const { plugin } = await playingEmbed(shared);

		expect(plugin.invokeCommand('toggle-chapter-loop')).toBe(false);
	});
});

describe('driving playback from the system media controls', () => {
	/**
	 * The real player and registry with the media-session bridge over them,
	 * so a lock-screen press is followed all the way to the audio element.
	 * @param shared - The installed shared audio element
	 * @returns The embed container, the system session, and the snapshot
	 */
	async function announcedEmbed(
		shared: ReturnType<typeof installSharedAudio>,
	): Promise<{
		container: HTMLElement;
		media: MediaSessionDouble;
		snapshot: () => PlaybackControlsState | null;
	}> {
		const media = installMediaSession();
		const { registry, container, snapshot } = await chapteredEmbed(shared);
		const bridge = MediaSessionBridge.create(registry);
		if (!bridge) {
			throw new Error('The installed media session was not picked up');
		}
		// The bridge and the session outlive the case unless something takes
		// them down, and a leaked session would answer the next one.
		cleanups.push(() => {
			bridge.dispose();
			media.restore();
		});
		// The bridge subscribed after playback started, so nothing has been
		// announced yet; one snapshot brings it up to date.
		registry.refreshPlaybackState();
		return { container, media, snapshot };
	}

	it('pauses the shared element, the embed, and the snapshot together', async () => {
		const shared = sharedAudio();
		const { container, media, snapshot } = await announcedEmbed(shared);
		media.fire('pause');

		expect(shared.audio.paused).toBe(true);
		expect(container).toHaveControl('Play / pause');
		expect(snapshot()?.paused).toBe(true);
		expect(media.playbackState()).toBe('paused');
	});

	it('moves the embed time display from a lock-screen skip', async () => {
		const shared = sharedAudio();
		const { container, media, snapshot } = await announcedEmbed(shared);
		media.fire('seekforward');

		// One shared element, so the embed and the snapshot land together
		expect(timeText(container)).toBe('0:40 / 10:00');
		expect(snapshot()?.currentTime).toBe(40);
	});

	it('jumps a chapter from the system next-track control', async () => {
		const shared = sharedAudio();
		const { container, media } = await announcedEmbed(shared);
		media.fire('nexttrack');

		expect(timeText(container)).toBe('2:00 / 10:00');
		expect(media.metadata()).toMatchObject({ album: 'Middle' });
	});

	it('lands a lock-screen scrub on the offset the system named', async () => {
		const shared = sharedAudio();
		const { container, media, snapshot } = await announcedEmbed(shared);

		media.fire('seekto', { action: 'seekto', seekTime: 300 });

		expect(timeText(container)).toBe('5:00 / 10:00');
		expect(snapshot()?.currentTime).toBe(300);
	});

	it('takes the chapter repeat with a scrub, as the seek bar does', async () => {
		// The scrubber names a destination rather than a step, so it has to
		// reach the same seek a drag of the embed's own seek bar does, and the
		// repeat follows the listener to the chapter they moved to. Expressed
		// as a skip it took the fixed-step path, which the repeat does not
		// follow, and the next timeupdate pulled playback back to 0:00.
		const shared = sharedAudio();
		const { container, media, snapshot } = await announcedEmbed(shared);
		// Parked at 0:30, inside the chapter at 0:00 that the one at 2:00 closes
		control(container, 'Repeat current chapter').click();

		media.fire('seekto', { action: 'seekto', seekTime: 300 });

		// Now inside the chapter at 2:00, which nothing closes but the end of
		// the recording, so playback stays where it was dropped
		expect(timeText(container)).toBe('5:00 / 10:00');
		expect(snapshot()?.currentTime).toBe(300);
	});

	it('names the recording and the chapter playback is inside', async () => {
		const shared = sharedAudio();
		const { media } = await announcedEmbed(shared);
		expect(media.metadata()).toMatchObject({
			title: 'rec',
			album: 'Intro',
		});
	});
});

// Dragging a note's tab into a pop-out moves its rendered embed there while the
// recording keeps playing, and the player renders itself again in the new
// window. The rebuilt pass has to come back on the same shared element, or the
// pop-out shows 0:00 while the status bar reports the real position.
describe('a playing embed moved into a pop-out', () => {
	it('shows the playing position in the pop-out, as the status bar does', async () => {
		const shared = installSharedAudio();
		try {
			const { container, snapshot } = await playingEmbed(shared);

			makePopoutWindow().document.body.appendChild(container);
			await tick();

			expect(timeText(container)).toBe('0:30 / 10:00');
			expect(shared.audio.paused).toBe(false);
			expect(snapshot()?.currentTime).toBe(30);
			expect(snapshot()?.paused).toBe(false);
		} finally {
			shared.restore();
		}
	});

	it('follows a command run after the move in the pop-out display', async () => {
		const shared = installSharedAudio();
		try {
			const { container, plugin, snapshot } = await playingEmbed(shared);
			makePopoutWindow().document.body.appendChild(container);
			await tick();

			expect(plugin.invokeCommand('skip-playback-forward')).toBe(true);

			expect(timeText(container)).toBe('0:40 / 10:00');
			expect(snapshot()?.currentTime).toBe(40);
		} finally {
			shared.restore();
		}
	});
});

describe('the player menu acts at the point it was opened on', () => {
	/**
	 * Mounts a real player as the embed Obsidian renders, and the real
	 * context menu over the same registry and store, wired the way the
	 * plugin wires them: a marker written from the menu tells the players of
	 * the recording to read their markers again.
	 * @param registry - The registry the player binds through
	 * @param store - The sidecar the player reads and the menu writes
	 * @param editable - Whether the embed sits in an editor, as in Live Preview
	 * @returns The embed the player rendered into
	 */
	function playerWithMenu(
		registry: AudioPlayerRegistry,
		store: RecordingSidecarStore,
		editable: boolean,
	): HTMLElement {
		const host = makePlayerContainer();
		if (editable) {
			host.addClass('cm-editor');
		}
		const embed = host.createDiv({
			cls: 'internal-embed',
			attr: { src: 'rec.mp4' },
		});
		mountMarkerPlayer(registry, store, embed);
		const recording = fileAt('rec.mp4');
		const menuApp = createMockApp({
			metadataCache: { getFirstLinkpathDest: () => recording },
		}).app;
		const services = partial<ActionServices>({
			app: menuApp,
			getSettings: () =>
				partial<AudioRecorderSettings>({ playerEnableMarkers: true }),
			recordingSidecar: store,
			onMarkersChanged: (path: string) => {
				registry.reloadMarkers(path, null);
			},
		});
		// The menu listens on every window through child components, which
		// load as soon as they are added, as under a loaded plugin.
		const plugin = partialPlugin({
			app: menuApp,
			registerEvent: jest.fn(),
			addChild: <T extends Component>(child: T): T => {
				child.load();
				return child;
			},
		});
		const { registry: actions, families } = registeredMenus(services);
		new ContextMenu(plugin, services, actions, families).register();
		return embed;
	}

	/**
	 * Right-clicks the seek bar at a fraction of its width, the way a user
	 * points at a moment of the recording.
	 * @param embed - The embed the player rendered into
	 * @param fraction - Where along the bar, from 0 to 1
	 * @returns The menu the click opened
	 */
	function rightClickSeekBar(
		embed: HTMLElement,
		fraction: number,
	): (typeof menuInstances)[number] {
		const seek = el(embed, PLAYER.seek);
		seek.getBoundingClientRect = (): DOMRect =>
			({ left: 0, width: 100, top: 0, height: 10 }) as DOMRect;
		const before = menuInstances.length;
		seek.dispatchEvent(
			new MouseEvent('contextmenu', {
				bubbles: true,
				cancelable: true,
				clientX: fraction * 100,
			}),
		);
		expect(menuInstances.length).toBeGreaterThan(before);
		return at(menuInstances, menuInstances.length - 1);
	}

	it('adds a marker the embed shows at the point right-clicked in Live Preview', async () => {
		const shared = sharedAudio();
		const registry = new AudioPlayerRegistry();
		const store = makeMarkerStore();
		const embed = playerWithMenu(registry, store, true);
		await tick();
		startPlaybackAt(registry, shared.audio, 42);

		// Half way along a 600 s recording, nowhere near where it plays.
		rightClickSeekBar(embed, 0.5)
			.items.find((item) => item.title === 'Add marker here')
			?.click();
		await tick();

		expect(store.updateMarkers).toHaveBeenCalledWith(
			'rec.mp4',
			expect.any(Function),
		);
		expect(embed).toHaveMarkerAt(300);
	});

	it('offers no marker over a read-only player in Reading view', async () => {
		const shared = sharedAudio();
		const registry = new AudioPlayerRegistry();
		const store = makeMarkerStore();
		const embed = playerWithMenu(registry, store, false);
		await tick();
		startPlaybackAt(registry, shared.audio, 42);

		const titles = rightClickSeekBar(embed, 0.5).items.map(
			(item) => item.title,
		);

		expect(titles).not.toContain('Add marker here');
		expect(titles).toContain('Copy timestamp link here');
		expect(store.updateMarkers).not.toHaveBeenCalled();
	});
});
