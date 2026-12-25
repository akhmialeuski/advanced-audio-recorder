/**
 * Wires the enhanced audio player into Obsidian. It registers a custom
 * embed creator in Obsidian's embed registry, so Obsidian itself builds the
 * embed for the plugin's media extensions in both Reading view and Live
 * Preview. The registrar is the single decision point:
 *
 *   - audio-only file + feature on  -> the enhanced AudioPlayer
 *   - anything else (video, unsupported, feature off, or a video-capable
 *     container not yet probed) -> Obsidian's OWN native embed, returned
 *     unwrapped. Returning the native embed verbatim is what keeps both
 *     view modes correct: it renders exactly as it would without the
 *     plugin, so Live Preview never doubles it and nothing fights
 *     CodeMirror.
 *
 * The media kind is always determined by probing the actual content (the
 * extension is never trusted, since a container can carry a video track):
 * each file is probed once per session and cached per path, and confident
 * results persist across sessions (MediaKindStore, validated by
 * mtime/size). A not-yet-probed file renders inside a MediaEmbedShell
 * that hosts the native embed and upgrades to the enhanced player IN
 * PLACE when the probe confirms audio - the embedding note is never
 * re-rendered, so a large note is not lagged by a short recording
 * (issue #39). Open views, notes and boards, are re-rendered
 * (leaf.rebuildView) only when what every embed is changes at once: the
 * master toggle flips, the plugin is enabled in a running app, or it is
 * unloaded. When the internal registry API is unavailable, a
 * Markdown post-processor takes over embeds (Reading view only). A click
 * handler bound on every window's document (main and pop-out) routes timecode
 * links to a live player. All paths respect the feature toggle.
 * @module player/EnhancedPlayerRegistrar
 */

import { TFile, MarkdownView, Notice, debounce } from 'obsidian';
import type {
	App,
	MarkdownPostProcessorContext,
	Plugin,
	TAbstractFile,
	WorkspaceLeaf,
} from 'obsidian';
import { AUDIO_EXTENSIONS, PLUGIN_LOG_PREFIX } from '../constants';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import {
	resolvePlayerSettings,
	playerSettingsEqual,
	type ResolvedPlayerSettings,
} from './playerSettings';
import { resolveVoiceBoostStages } from '../cleanup/audioDsp';
import { AudioPlayerRegistry, playbackKey } from './AudioPlayerRegistry';
import { DetachedPlayback } from './DetachedPlayback';
import { MediaSessionBridge } from './MediaSessionBridge';
import {
	MarkerSearchIndex,
	type MarkerHit,
} from '../markers/MarkerSearchIndex';
import { MarkerSearchModal } from '../ui/MarkerSearchModal';
import { SIDECAR_SUFFIX } from '../sidecar/RecordingSidecarStore';
import type {
	PlaybackControlsListener,
	PlaybackControlsState,
} from './playbackControls';
import { WaveformPeakCache, SharedAudioDecoder } from './WaveformData';
import { AudioPlayer } from './AudioPlayer';
import {
	parseAudioLinkTarget,
	isAudioFile,
	parseTimecodeSubpath,
} from './timecodeLinks';
import { editorPositionOfNode } from '../obsidian/editorDomPosition';
import { linkAtColumn } from '../obsidian/sourceLinks';
import { probeMediaKind, MEDIA_KIND, type MediaKind } from './mediaProbe';
import { registerDomEventOnAllWindows } from '../utils/multiWindowDomEvents';
import { markdownViewContaining } from '../utils/windowScopedViews';
import { MediaEmbedShell } from './MediaEmbedShell';
import type { MediaKindStore } from './MediaKindStore';
import { shouldEnhance } from './playerMode';
import { isAssemblyInProgress } from '../recording/assembledFile';
import type { RecordingSidecarStore } from '../sidecar/RecordingSidecarStore';
import {
	getEmbedRegistry,
	EmbedRegistryOverride,
	type EmbedComponent,
	type EmbedInfo,
} from '../obsidian/embedRegistry';

/** Dataset flag marking an embed already taken over by the player. */
const ENHANCED_FLAG = 'aarEnhanced';

/** The types of the views that build embeds through the embed registry. */
const EMBEDDING_VIEWS = ['markdown', 'canvas'] as const;

/**
 * Debounce window for re-rendering open views. Coalesces a burst of
 * settings changes (e.g. dragging a slider) into a single re-render.
 */
const RERENDER_DEBOUNCE_MS = 50;

/**
 * The recording a sidecar file belongs to, or null for anything that is not
 * one.
 *
 * Both halves of keeping the marker index current read the same event stream
 * and ask the same question of it - a sidecar written, a sidecar deleted - so
 * they ask it in one place rather than each carrying its own suffix
 * arithmetic.
 * @param file - The vault file an event named
 * @returns The recording's vault-relative path, or null
 */
function sidecarRecordingPath(file: TAbstractFile): string | null {
	return file instanceof TFile && file.path.endsWith(SIDECAR_SUFFIX)
		? file.path.slice(0, -SIDECAR_SUFFIX.length)
		: null;
}

/**
 * Registers and owns the enhanced player integration.
 */
export class EnhancedPlayerRegistrar {
	private readonly registry = new AudioPlayerRegistry();
	private readonly peakCache = new WaveformPeakCache();
	/** One AudioContext shared by every player for waveform decoding. */
	private readonly decoder = new SharedAudioDecoder();
	/** Active embed-registry override, or null when on the fallback path. */
	private embedOverride: EmbedRegistryOverride | null = null;
	/** Probed media kind per file path, shared so each file is probed once. */
	private readonly mediaKindCache = new Map<string, MediaKind>();
	/** In-flight probe per file path, shared by every embed of the file. */
	private readonly probes = new Map<string, Promise<MediaKind>>();
	/** Last seen feature-enabled state, so refresh re-renders only on a flip. */
	private lastEnabled = false;
	/** Last applied resolved layout, so an unchanged save re-applies nothing. */
	private lastResolved: ResolvedPlayerSettings | null = null;
	/** Whether every leaf must re-render (master toggle flip, or enabling). */
	private pendingRerenderAll = false;
	/**
	 * Active timecode playback started when no embedded player was on screen,
	 * or null. Controlled through the status-bar controls, it plays the file's
	 * shared audio directly so a transcript timestamp always plays from that
	 * moment instead of opening the raw file.
	 */
	private detachedPlayback: DetachedPlayback | null = null;

	/**
	 * Announces playback to the system media controls; null where the
	 * platform offers no media session.
	 */
	private mediaSession: MediaSessionBridge | null = null;

	/** Vault-wide marker index, built on the first search. */
	private readonly markerSearch: MarkerSearchIndex;

	/** Debounced flush that coalesces a burst of re-render requests. */
	private readonly scheduleRerender = debounce(
		() => this.flushRerender(),
		RERENDER_DEBOUNCE_MS,
		true,
	);

	/**
	 * @param plugin - Owning plugin (for registration lifecycle)
	 * @param app - Obsidian App instance
	 * @param getSettings - Returns the current plugin settings
	 * @param markerStore - Persistence for markers and chapters
	 * @param mediaKindStore - Cross-session media-kind cache, if any
	 */
	constructor(
		private readonly plugin: Plugin,
		private readonly app: App,
		private readonly getSettings: () => AudioRecorderSettings,
		private readonly markerStore: RecordingSidecarStore,
		private readonly mediaKindStore: MediaKindStore | null = null,
	) {
		this.markerSearch = new MarkerSearchIndex(markerStore);
	}

	/**
	 * Registers the embed creator, the markdown post-processor fallback, the
	 * timecode-link click handler, and the marker sidecar move/delete
	 * handlers. Safe to call once during plugin load.
	 */
	register(): void {
		// Loading later just means early embeds probe instead of hitting
		// the persisted cache, so plugin load is never delayed by it
		void this.mediaKindStore?.load();

		this.lastEnabled = this.getSettings().enhancedPlayerEnabled;
		this.lastResolved = this.lastEnabled
			? resolvePlayerSettings(this.getSettings())
			: null;

		// The live cleanup chain renders the cleanup configuration, so it is
		// armed with the stages as they stand now, before a player exists to
		// press its control
		this.registry.applyVoiceBoostStages(
			resolveVoiceBoostStages(this.getSettings()),
		);

		this.setupEmbedRegistry();

		// A plugin enabled in a running app finds notes that already show
		// Obsidian's own player. At startup there are no notes yet.
		if (this.lastEnabled && this.app.workspace.layoutReady) {
			this.requestRerenderAll();
		}

		// Independent of the master toggle: a timecode link plays a recording
		// with no embed at all, and that playback is worth announcing too.
		this.mediaSession = MediaSessionBridge.create(this.registry);

		this.plugin.registerMarkdownPostProcessor((el, ctx) => {
			// The embed registry already handles every mode; the
			// post-processor is only the Reading-view fallback
			if (this.embedOverride) {
				return;
			}
			if (!this.getSettings().enhancedPlayerEnabled) {
				return;
			}
			const embeds = Array.from(
				el.querySelectorAll<HTMLElement>('.internal-embed'),
			);
			for (const embed of embeds) {
				this.tryEnhanceEmbed(embed, ctx);
			}
		});

		// Bind the timecode-link click handler on every window's document,
		// including pop-out windows, so a transcript timestamp clicked in a
		// popped-out note routes to a live player instead of being ignored
		// (a pop-out has its own document that never shares events with the
		// main window).
		registerDomEventOnAllWindows(
			this.plugin,
			this.app,
			'click',
			(event) => {
				this.handleTimecodeClick(event);
			},
			{ capture: true },
		);

		// Keep each recording's marker sidecar and media-kind cache entries
		// attached to the file: move them on rename/move, drop them on delete.
		// Renames of other files update the transcript-output paths recorded
		// in the sidecars, so a moved note or transcript file stays reachable
		// for speaker renaming instead of orphaning.
		this.plugin.registerEvent(
			this.app.vault.on('rename', (file, oldPath) => {
				if (!(file instanceof TFile)) {
					return;
				}

				if (isAudioFile(file)) {
					// A recording that has just been written, which has no
					// sidecar or cached kind of an earlier name to bring along
					if (isAssemblyInProgress(oldPath)) {
						return;
					}

					void this.markerStore.handleRename(oldPath, file.path);
					this.markerSearch.rename(oldPath, file.path);
					const kind = this.mediaKindCache.get(oldPath);
					if (kind) {
						this.mediaKindCache.delete(oldPath);
						this.mediaKindCache.set(file.path, kind);
					}
					this.mediaKindStore?.handleRename(oldPath, file.path);

					return;
				}

				// A sidecar that arrives at a path by a rename is a new sidecar
				// there, the same as one created: the store moves a recording's
				// sidecar this way, and trashing an orphan at the destination
				// first has already dropped that path from the search.
				this.reindexSidecar(file);
				void this.markerStore.handleOutputRename(oldPath, file.path);
			}),
		);

		this.plugin.registerEvent(
			this.app.vault.on('delete', (file) => {
				if (file instanceof TFile && isAudioFile(file)) {
					void this.markerStore.handleDelete(file.path);
					this.markerSearch.remove(file.path);
					this.mediaKindCache.delete(file.path);
					this.mediaKindStore?.handleDelete(file.path);
					return;
				}
				// A sidecar is removed the moment its last marker goes, and
				// that recording has to leave the index with it. Dropped
				// outright rather than re-read: the file is gone, so there is
				// nothing on disk to answer with, and the store's own cache
				// would still hand back what it was holding.
				const recording = sidecarRecordingPath(file);
				if (recording !== null) {
					this.markerSearch.remove(recording);
				}
			}),
		);

		// A sidecar written outside a player - by a finished recording, by
		// generated chapters - is how markers appear for a recording the index
		// already scanned, so it re-reads that one rather than going stale
		// until the next session.
		//
		// A write from outside the plugin is not covered: those writes reach
		// the index through the sidecar store, whose cached document is
		// authoritative for the session precisely so queued mutations and
		// readers share one object, so the re-read hands back what the plugin
		// last wrote. Every other reader of the store has the same view, and
		// giving the index a fresher one alone would be worse than the
		// staleness.
		this.plugin.registerEvent(
			this.app.vault.on('modify', (file) => {
				this.reindexSidecar(file);
			}),
		);

		this.plugin.registerEvent(
			this.app.vault.on('create', (file) => {
				this.reindexSidecar(file);
			}),
		);
	}

	/**
	 * Re-reads a recording's markers when its sidecar changed on disk.
	 * @param file - The vault file that was written
	 */
	private reindexSidecar(file: TAbstractFile): void {
		const recording = sidecarRecordingPath(file);
		if (recording !== null) {
			void this.markerSearch.refresh(recording);
		}
	}

	/**
	 * Every marker of every recording, from the index the search opens over,
	 * built on the first call of the session.
	 * @returns The markers, by recording and time
	 */
	markerHits(): Promise<MarkerHit[]> {
		return this.markerSearch.all();
	}

	/**
	 * Indexes the vault's markers, if this is the first search of the
	 * session, and opens the search over them. Choosing a result plays that
	 * recording from the marker, through the same path a timecode link takes.
	 */
	async openMarkerSearch(): Promise<void> {
		const hits = await this.markerSearch.all();
		new MarkerSearchModal(this.app, hits, (hit) => {
			const file = this.app.vault.getFileByPath(hit.recordingPath);
			if (file) {
				this.playAt(file, hit.time);
				return;
			}
			new Notice(
				`The recording ${hit.recordingPath} is no longer in the vault.`,
			);
		}).open();
	}

	/**
	 * Subscribes the shared status bar to active enhanced-player playback.
	 * The registry owns the subscription and releases it during dispose.
	 * @param listener - Consumer for active playback snapshots
	 */
	subscribePlayback(listener: PlaybackControlsListener): void {
		this.registry.subscribePlayback(listener);
	}

	/**
	 * Reads the active playback as it stands right now, for a caller that has
	 * to act on it rather than render it.
	 * @returns Current playback controls, or null while no audio is active
	 */
	currentPlaybackState(): PlaybackControlsState | null {
		return this.registry.currentPlaybackState();
	}

	/**
	 * Tells every connected player of a recording to re-read its markers.
	 * Used when markers change outside any player (e.g. generated chapters
	 * were written to the sidecar), so open players show them at once.
	 * @param path - Vault-relative recording path whose markers changed
	 */
	reloadMarkersFor(path: string): void {
		// The change came from outside any player (generated chapters), so pass
		// a null source to reach every registered player of the file. This is
		// the same purpose-built marker-reload the registry uses to keep views
		// in sync when a marker is added in one of them: each player re-reads
		// the store and re-renders only its own marker view, nothing else on
		// the page.
		this.registry.reloadMarkers(path, null);
	}

	/**
	 * Releases retained players and cached peaks. Called on unload so
	 * nothing outlives the plugin.
	 */
	dispose(): void {
		// Restore Obsidian's default embed creators before anything else,
		// so disabling the plugin never leaves overridden media embeds
		this.embedOverride?.restore();
		this.embedOverride = null;
		this.scheduleRerender.cancel();

		// Nor a player in an open view, which nothing would draw or drive any
		// more. Now rather than debounced, while the stores are still there: the
		// players of a note write their positions to them on the way out. A
		// board lets go of its cards later, so the registry saves those.
		if (this.lastEnabled) {
			this.rerenderAll();
		}

		// Stop any timecode playback that has no embed to unload it
		this.detachedPlayback?.dispose();
		this.detachedPlayback = null;

		// Before the registry is cleared, so the system controls are taken
		// down rather than left answering a plugin that has gone
		this.mediaSession?.dispose();
		this.mediaSession = null;

		this.registry.clear();
		this.markerSearch.clear();
		this.peakCache.clear();
		this.mediaKindCache.clear();
		this.probes.clear();

		// Persist any probe results from the final debounce window
		this.mediaKindStore?.flush();
		this.markerStore.clearCache();

		void this.decoder.close().catch(() => {
			// Closing a context that never opened or already failed is
			// non-fatal during teardown
		});
	}

	/**
	 * Applies a settings change. Toggling the master enable flips which
	 * component each embed is (native vs enhanced), so it needs a view
	 * re-render - but only on the actual flip. Every other player setting
	 * (the waveform and markers windows) is applied IN PLACE to the live
	 * players, so it never re-renders the note. This split is what keeps
	 * settings changes from lagging the page.
	 */
	refresh(): void {
		// The live cleanup chain follows the cleanup configuration, which moves
		// nothing a player draws, so it is pushed on every save rather than
		// behind the layout comparison below - a chain already running has to
		// pick up a changed threshold without being switched off and on
		this.registry.applyVoiceBoostStages(
			resolveVoiceBoostStages(this.getSettings()),
		);
		const enabled = this.getSettings().enhancedPlayerEnabled;
		if (enabled !== this.lastEnabled) {
			this.lastEnabled = enabled;
			this.lastResolved = enabled
				? resolvePlayerSettings(this.getSettings())
				: null;
			if (!enabled) {
				// Detached timecode playback has no embed to unload and release
				// it, so disabling the feature must stop it here; otherwise the
				// audio and its status-bar controls outlive the switch-off.
				this.detachedPlayback?.dispose();
				this.detachedPlayback = null;
			}
			// A flip changes what every embed is (native vs enhanced), so
			// every leaf must re-render
			this.requestRerenderAll();
			return;
		}
		if (!enabled) {
			return;
		}
		const resolved = resolvePlayerSettings(this.getSettings());
		// Skip when nothing a player renders or answers with changed, so an
		// unrelated settings save never reapplies the layout to (or rebuilds)
		// open players
		if (
			this.lastResolved &&
			playerSettingsEqual(resolved, this.lastResolved)
		) {
			return;
		}
		this.lastResolved = resolved;
		this.registry.applySettings(resolved);
	}

	/**
	 * Primes freshly saved recordings for enhancement by starting their
	 * media probe right away. When Obsidian then creates the embed, the
	 * kind is either already cached (the embed is built enhanced from the
	 * start) or the embed's shell joins the in-flight probe and upgrades
	 * in place - no note re-render in either case.
	 * @param audioPaths - Vault paths written by the recording finalizer
	 */
	primeSavedRecordingsForEnhancement(audioPaths: string[]): void {
		if (!this.getSettings().enhancedPlayerEnabled) {
			return;
		}
		for (const audioPath of audioPaths) {
			const file = this.app.vault.getFileByPath(audioPath);
			if (!file || !isAudioFile(file)) {
				continue;
			}
			void this.probeKind(file);
		}
	}

	/**
	 * Registers a custom embed creator for the plugin's media extensions
	 * via Obsidian's internal embed registry, capturing the originals for
	 * restoration. No-ops (leaving the post-processor fallback active)
	 * when the internal API is unavailable.
	 */
	private setupEmbedRegistry(): void {
		// A failure here must never abort plugin load: fall back to the
		// post-processor (Reading view) instead of crashing
		try {
			const registry = getEmbedRegistry(this.app);
			if (!EmbedRegistryOverride.isAvailable(registry)) {
				console.warn(
					`${PLUGIN_LOG_PREFIX} Embed registry API unavailable; using the Markdown post-processor fallback (Reading view only).`,
				);
				return;
			}
			const override = new EmbedRegistryOverride(registry);
			override.override(AUDIO_EXTENSIONS, (info, file, subpath) =>
				this.createEmbed(info, file, subpath),
			);
			this.embedOverride = override;
		} catch (error) {
			console.warn(
				`${PLUGIN_LOG_PREFIX} Failed to set up the embed registry; using the Markdown post-processor fallback.`,
				error,
			);
			this.embedOverride?.restore();
			this.embedOverride = null;
		}
	}

	/**
	 * Embed creator installed in the registry. Returns the enhanced player
	 * for files probed as audio-only when the feature is on, and otherwise
	 * Obsidian's own native embed unwrapped (so video and unsupported files
	 * render exactly as Obsidian would, in both view modes). A not-yet-probed
	 * file renders inside a MediaEmbedShell: the native embed shows now,
	 * the content is probed in the background, and an audio-only verdict
	 * upgrades this one embed in place - the note is never re-rendered.
	 * @param info - Embed context from Obsidian
	 * @param file - Media file to embed
	 * @param subpath - Embed subpath (timecode, if any)
	 */
	private createEmbed(
		info: EmbedInfo,
		file: TFile,
		subpath: string,
	): EmbedComponent {
		const nativeCreator = this.embedOverride?.getPrevious(file.extension);
		// A throw here propagates into Obsidian's embed registry and breaks
		// opening the whole note ("Failed to open"). Guard it: log the full
		// error and fall back to Obsidian's native embed so the note opens.
		try {
			const enabled = this.getSettings().enhancedPlayerEnabled;
			const kind = this.knownKind(file);

			if (shouldEnhance(enabled, kind)) {
				return this.buildAudioPlayer(info, file, subpath);
			}

			// Not yet probed: host Obsidian's own embed in a shell that
			// upgrades to the enhanced player in place if the probe finds
			// audio. Video and unsupported files never leave the native
			// embed, and no probe verdict ever re-renders the note.
			if (enabled && kind === null && nativeCreator) {
				return new MediaEmbedShell(
					nativeCreator(info, file, subpath),
					this.probeKind(file),
					(probedKind) =>
						shouldEnhance(
							this.getSettings().enhancedPlayerEnabled,
							probedKind,
						),
					() => this.buildAudioPlayer(info, file, subpath),
				);
			}
			if (nativeCreator) {
				return nativeCreator(info, file, subpath);
			}
			// No captured native creator (does not happen for the registered
			// media extensions): fall back to the enhanced player so the embed
			// is never empty.
			return this.buildAudioPlayer(info, file, subpath);
		} catch (error) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Failed to create the audio embed for ${file.path}; falling back to the native embed.`,
				error,
			);
			if (nativeCreator) {
				return nativeCreator(info, file, subpath);
			}
			throw error;
		}
	}

	/**
	 * The media kind already determined by a prior probe - this session's
	 * cache first, then the persisted store (validated by mtime/size) -
	 * or null when the file has not been probed yet. The extension is
	 * never trusted: a container (even one usually holding audio) can
	 * carry a video track, so audio-vs-video is always decided by probing
	 * the actual content.
	 * @param file - Media file
	 */
	private knownKind(file: TFile): MediaKind | null {
		const cached = this.mediaKindCache.get(file.path);
		if (cached) {
			return cached;
		}
		const stored = this.mediaKindStore?.get(file) ?? null;
		if (stored) {
			this.mediaKindCache.set(file.path, stored);
		}
		return stored;
	}

	/**
	 * The file's media kind: cached if known, otherwise probed. One probe
	 * runs per path at a time and every caller (each embed shell of the
	 * file, the saved-recording primer) shares its promise. Confident
	 * results are persisted so later sessions skip the probe entirely;
	 * a timeout fallback is kept for this session only.
	 * @param file - Media file to classify
	 */
	private probeKind(file: TFile): Promise<MediaKind> {
		const known = this.knownKind(file);
		if (known) {
			return Promise.resolve(known);
		}
		const inFlight = this.probes.get(file.path);
		if (inFlight) {
			return inFlight;
		}
		const probe = probeMediaKind(this.app.vault.getResourcePath(file))
			.then((result) => {
				this.mediaKindCache.set(file.path, result.kind);
				if (result.confident) {
					this.mediaKindStore?.set(file, result.kind);
				}
				return result.kind;
			})
			.finally(() => {
				this.probes.delete(file.path);
			});
		this.probes.set(file.path, probe);
		return probe;
	}

	/**
	 * Builds the enhanced player for an owned embed container.
	 * @param info - Embed context from Obsidian
	 * @param file - Audio file
	 * @param subpath - Embed subpath (timecode, if any)
	 */
	private buildAudioPlayer(
		info: EmbedInfo,
		file: TFile,
		subpath: string,
	): EmbedComponent {
		const startSeconds = parseTimecodeSubpath(subpath);
		const sourcePath =
			info.sourcePath ?? this.app.workspace.getActiveFile()?.path ?? '';
		return new AudioPlayer(
			info.containerEl,
			this.app,
			file,
			resolvePlayerSettings(this.getSettings()),
			this.registry,
			this.peakCache,
			this.decoder,
			this.markerStore,
			{ startSeconds, sourcePath, immediate: true },
		);
	}

	/**
	 * Requests a re-render of every open leaf, because what every embed should
	 * be has changed: the master toggle flipped, or the plugin was enabled.
	 */
	private requestRerenderAll(): void {
		this.pendingRerenderAll = true;
		this.scheduleRerender();
	}

	/**
	 * Flushes the coalesced re-render request. Probe upgrades never make one:
	 * they happen inside the embed's own shell, which is what keeps a large
	 * note from lagging on the first probe of a short recording.
	 */
	private flushRerender(): void {
		if (!this.pendingRerenderAll) {
			return;
		}
		this.pendingRerenderAll = false;
		this.rerenderAll();
	}

	/**
	 * Rebuilds every open view that holds embeds. A file card of a board asks
	 * the same embed registry as a note does, so it shows the same player.
	 */
	private rerenderAll(): void {
		for (const type of EMBEDDING_VIEWS) {
			for (const leaf of this.app.workspace.getLeavesOfType(type)) {
				this.rerenderLeaf(leaf);
			}
		}
	}

	/**
	 * Rebuilds a single leaf. rebuildView fully recreates the view,
	 * which unloads the old embeds - stopping any media they were playing -
	 * and recreates them. This is the reliable path for Live Preview, where
	 * merely re-setting the editor data leaves stale embeds running. Reading
	 * view falls back to previewMode.rerender if rebuildView is unavailable.
	 * @param leaf - Workspace leaf to rebuild
	 */
	private rerenderLeaf(leaf: WorkspaceLeaf): void {
		// A background tab never shown yet has no embed in it.
		if (leaf.isDeferred) {
			return;
		}

		const { view } = leaf;
		try {
			const rebuildable = leaf as WorkspaceLeaf & {
				rebuildView?: () => void;
			};
			if (typeof rebuildable.rebuildView === 'function') {
				rebuildable.rebuildView();
				return;
			}

			if (view instanceof MarkdownView && view.getMode() === 'preview') {
				view.previewMode.rerender(true);
			}
		} catch (error) {
			// One view failing to re-render must not stop the rest
			console.error(
				`${PLUGIN_LOG_PREFIX} Failed to re-render an open view.`,
				error,
			);
		}
	}

	/**
	 * Replaces a single internal embed with an enhanced player when it
	 * resolves to an audio file and has not already been taken over. Only
	 * used on the post-processor fallback path (Reading view).
	 * @param embed - The `.internal-embed` element
	 * @param ctx - Post-processor context (source path, child tracking)
	 */
	private tryEnhanceEmbed(
		embed: HTMLElement,
		ctx: MarkdownPostProcessorContext,
	): void {
		if (embed.dataset[ENHANCED_FLAG] === 'true') {
			return;
		}
		const src = embed.getAttribute('src');
		if (!src) {
			return;
		}
		const { linkPath, startSeconds } = parseAudioLinkTarget(src);
		const file = this.app.metadataCache.getFirstLinkpathDest(
			linkPath,
			ctx.sourcePath,
		);
		if (!(file instanceof TFile) || !isAudioFile(file)) {
			return;
		}
		embed.dataset[ENHANCED_FLAG] = 'true';
		const player = new AudioPlayer(
			embed,
			this.app,
			file,
			resolvePlayerSettings(this.getSettings()),
			this.registry,
			this.peakCache,
			this.decoder,
			this.markerStore,
			{ startSeconds, sourcePath: ctx.sourcePath },
		);
		ctx.addChild(player);
	}

	/**
	 * Intercepts clicks on internal timecode links (`...#t=...`) that point to
	 * an audio file, playing that file from the offset instead of letting
	 * Obsidian open it. Works the same in Reading view and Live Preview: the
	 * former exposes a rendered `a.internal-link`, the latter renders the link
	 * through CodeMirror with no `data-href`, so its target is read from the
	 * editor source under the click.
	 * @param event - The captured click event
	 */
	private handleTimecodeClick(event: MouseEvent): void {
		// Timecode links are part of the fixed player feature set; they work
		// whenever the enhanced player is enabled.
		if (!this.getSettings().enhancedPlayerEnabled) {
			return;
		}
		const href = this.resolveTimecodeHref(event);
		if (!href || !href.includes('#t=')) {
			return;
		}
		const { linkPath, startSeconds } = parseAudioLinkTarget(href);
		if (startSeconds === null) {
			return;
		}
		// Resolve the link against the note that actually contains the clicked
		// timecode link, located from the DOM rather than the globally active
		// file, so a relative link stays correct when the note lives in a
		// pop-out window or a background split whose note is not the active one.
		// This mirrors the resolution the player context menu uses.
		const target = event.target as Node | null;
		const owningView = target
			? markdownViewContaining(this.app, target)
			: null;
		const sourcePath =
			owningView?.file?.path ??
			this.app.workspace.getActiveFile()?.path ??
			'';
		const file = this.app.metadataCache.getFirstLinkpathDest(
			linkPath,
			sourcePath,
		);
		if (!(file instanceof TFile) || !isAudioFile(file)) {
			return;
		}
		// isAudioFile trusts only the extension, but a container (.mp4/.webm)
		// can hold a video track. When a prior probe classified this file as
		// video it keeps Obsidian's own player, so never consume the click into
		// audio-only detached playback; let Obsidian open it with its video UI.
		if (this.knownKind(file) === MEDIA_KIND.video) {
			return;
		}
		// An on-screen embed for the file seeks in place; otherwise start a
		// detached playback from the timecode so clicking a transcript
		// timestamp always plays from that moment instead of opening the file.
		if (this.registry.seek(file.path, startSeconds)) {
			// An embed now owns this file's playback; drop any detached one so
			// only one surface controls the (shared) audio element.
			if (this.detachedPlayback?.path === file.path) {
				this.detachedPlayback.dispose();
			}
		} else {
			this.playAt(file, startSeconds);
		}
		event.preventDefault();
		event.stopPropagation();
	}

	/**
	 * Plays a file's shared audio from an offset without an on-screen embed,
	 * surfaced through the status-bar controls. Used by a timecode link and by
	 * the vault-wide marker search, so both reach playback the same way. Reuses the current detached
	 * playback when it already targets this file (a second click just seeks),
	 * and replaces one that targets a different file.
	 * @param file - Audio file to play
	 * @param seconds - Offset in seconds to start playback from
	 */
	playAt(file: TFile, seconds: number): void {
		// Reuse this timecode playback if it already targets the file
		if (this.detachedPlayback?.path === file.path) {
			this.detachedPlayback.seek(seconds);
			return;
		}
		// Reuse the file's existing shared element (an embed's) if one is still
		// alive, so a click that races the embed's registration never spawns a
		// second, out-of-sync element. Drop a detached playback of another file.
		if (
			this.registry.seekSharedAudio(playbackKey(file.path, null), seconds)
		) {
			this.detachedPlayback?.dispose();
			return;
		}
		// No element for the file exists: start a fresh detached playback
		this.detachedPlayback?.dispose();
		this.detachedPlayback = DetachedPlayback.start(
			this.registry,
			this.app,
			file,
			seconds,
			() => {
				this.detachedPlayback = null;
			},
			resolvePlayerSettings(this.getSettings()).skipSeconds,
		);
	}

	/**
	 * Resolves the link target under a click, in either view mode. Reading view
	 * (and the post-processor fallback) exposes a rendered `a.internal-link`
	 * with the target in an attribute; Live Preview renders the link through
	 * CodeMirror with no attribute, so its target is read from the editor
	 * source at the clicked position.
	 * @param event - The captured click event
	 * @returns The link target (with any `#t=` subpath), or null when none
	 */
	private resolveTimecodeHref(event: MouseEvent): string | null {
		const target = event.target as HTMLElement | null;
		if (!target) {
			return null;
		}
		const anchor = target.closest<HTMLElement>('a.internal-link');
		if (anchor) {
			return (
				anchor.getAttribute('data-href') ?? anchor.getAttribute('href')
			);
		}
		// Live Preview renders a wikilink as a .cm-hmd-internal-link token that
		// carries no data-href. Resolve from source ONLY when the click is on
		// that token; otherwise a click on a rendered embed's widget, another
		// decoration, or plain line text would also fall through here and,
		// because posAtDOM snaps to the token, hijack a nearby timecode link -
		// so a player button or ordinary text would seek instead of acting.
		const linkToken = target.closest<HTMLElement>('.cm-hmd-internal-link');
		if (!linkToken) {
			return null;
		}
		return this.resolveEditorLinkTarget(linkToken);
	}

	/**
	 * Reads the link target at a clicked node from the editor that rendered
	 * the node, so a Live Preview timecode link clicked in a pop-out window or
	 * a background split reads from that note's editor rather than the
	 * globally active one. The editor and the clicked line and column come
	 * from the shared DOM-to-source lookup the context menu uses too, and the
	 * link there from the shared source-line reader.
	 * @param node - The clicked DOM node inside the editor
	 * @returns The link target without its alias, or null when the node is not
	 *   in an editor's content or no link is under it
	 */
	private resolveEditorLinkTarget(node: HTMLElement): string | null {
		const rendered = editorPositionOfNode(node);
		if (!rendered) {
			return null;
		}
		const { editor, position } = rendered;
		return (
			linkAtColumn(editor.getLine(position.line), position.ch)?.link ??
			null
		);
	}
}
