/**
 * The plugin's entries in Obsidian's context menus: a file's menu, a folder's
 * menu, the editor's menu, and the menu of an audio player in a note.
 *
 * Every entry is an action of a family the action registry registered, so
 * every entry is also a palette command and a command-line command. What this
 * class adds is only what a menu knows and nothing else does: which file,
 * folder, link, selection or point of the player it was opened on.
 * @module actions/ContextMenu
 */

import {
	App,
	Menu,
	TFile,
	TAbstractFile,
	Plugin,
	MarkdownView,
	TFolder,
	getLinkpath,
	parseLinktext,
	requireApiVersion,
} from 'obsidian';
import type { WorkspaceLeaf } from 'obsidian';
import type { Editor, MarkdownFileInfo } from 'obsidian';
import { registerDomEventOnAllWindows } from '../utils/multiWindowDomEvents';
import { markdownViewContaining } from '../utils/windowScopedViews';
import { getPlayerEmbedActions } from '../player/playerEmbedActions';
import { isAudioFile } from '../utils/audioFile';
import { editorPositionOfNode } from '../obsidian/editorDomPosition';
import { hasTimecodeSubpath } from '../player/timecodeLinks';
import type { ActionServices } from './core/actionServices';
import type { FileContext } from './file/FileContext';
import { RecordingOrigin, type LinkLocation } from './file/RecordingOrigin';
import type { FolderContext } from './folder/folderActions';
import type { PositionContext } from './position/positionActions';
import type { TranscriptSelectionContext } from './transcript/transcriptContext';
import type { ActionRegistry, RegisteredFamily } from './core/ActionRegistry';
import { transcriptSelectionIn } from './transcript/transcriptActions';
import { recordingsInNote } from '../obsidian/noteRecordings';
import {
	appRaisesLinkMenu,
	EDITOR_LINK_SOURCE,
	LINK_MENU_SOURCE,
	onLinkMenu,
} from '../obsidian/linkMenu';
import { recordingLinkAt, type RecordingLink } from './file/recordingTargets';

/** The element Obsidian draws a note transcluded into another one in. */
const TRANSCLUSION = '.internal-embed.markdown-embed[src]';

/** The source the player menu re-triggers file-menu with. */
const PLAYER_MENU_SOURCE = 'audio-recorder-player-context-menu';

/**
 * The sources of the file menus Obsidian builds itself that hold its own
 * Delete. Read from Obsidian 1.14.4 and 1.15.1: every menu it raises file-menu
 * for has one, except the menu of a link and the menu of a canvas card, whose
 * trash item takes the card off the canvas and leaves the file.
 */
const APP_FILE_MENU_SOURCES: ReadonlySet<string> = new Set([
	'file-explorer-context-menu',
	'more-options',
	'tab-header',
	'sidebar-context-menu',
	'graph-context-menu',
	'bases-context-menu',
]);

/**
 * From this version Obsidian also puts Open, Rename, Move and Delete into a
 * file menu a plugin raises, and raises more of its own.
 */
const FILE_ITEMS_IN_EVERY_MENU = '1.16.1';

/**
 * How a file menu reaches its recording: with Obsidian's own Delete in the
 * menu, or without. The menu of a link never has it, and does not ask here:
 * it reaches the recording through the link.
 * @param source - The source the menu was raised with
 */
function fileMenuOrigin(source: string): RecordingOrigin {
	return APP_FILE_MENU_SOURCES.has(source) ||
		requireApiVersion(FILE_ITEMS_IN_EVERY_MENU)
		? RecordingOrigin.besideAppDelete()
		: RecordingOrigin.direct();
}

/** A menu's context of a recording, whose origin each handler adds to. */
type MutableFileContext = {
	-readonly [K in keyof FileContext]: FileContext[K];
};

/** The registered families the menus render. */
export interface MenuFamilies {
	/** Actions on a recording. */
	readonly file: RegisteredFamily<FileContext>;
	/** Actions on a selection over transcript lines. */
	readonly transcript: RegisteredFamily<TranscriptSelectionContext>;
	/** Actions on a point of a recording. */
	readonly position: RegisteredFamily<PositionContext>;
	/** Actions on a folder. */
	readonly folder: RegisteredFamily<FolderContext>;
}

/**
 * Manages context menu items for audio files.
 */
export class ContextMenu {
	/**
	 * Per-menu ids of actions already rendered. Obsidian can fire both
	 * editor-menu and file-menu for one Menu instance, and the player
	 * menu re-triggers file-menu, so every add is deduplicated here.
	 */
	private readonly renderedActions = new WeakMap<Menu, Set<string>>();

	/**
	 * Per-menu context of each recording the file actions were rendered for.
	 * Obsidian raises file-menu and editor-menu for one link on one Menu, in
	 * an order this plugin cannot rely on, and each knows something the other
	 * does not: the editor knows where the link is, the link's own menu that
	 * it is a link. Every handler adds what it knows to the one context, so
	 * the actions are offered on everything known when each renders, and run
	 * on everything known by the time one is clicked.
	 */
	private readonly fileContexts = new WeakMap<
		Menu,
		Map<string, MutableFileContext>
	>();

	private readonly app: App;

	/**
	 * The element the last right-click landed on, in any window. No menu says
	 * where in the note's text a link is, so this is where the delete that
	 * removes it learns the place. Before `link-menu` the file-menu of a link
	 * said nothing but the file, and whether the link points at a moment is
	 * read from this element too.
	 */
	private rightClicked: HTMLElement | null = null;

	/**
	 * Creates a new ContextMenu instance.
	 * @param plugin - The plugin instance.
	 * @param services - Injected action services (app, settings, ...).
	 * @param registry - The registry the families were added to.
	 * @param families - The families the menus render.
	 */
	constructor(
		private plugin: Plugin,
		private services: ActionServices,
		private registry: ActionRegistry,
		private families: MenuFamilies,
	) {
		this.app = services.app;
	}

	/** Returns (creating on first use) the menu's rendered-action set. */
	private renderedSetFor(menu: Menu): Set<string> {
		let rendered = this.renderedActions.get(menu);
		if (!rendered) {
			rendered = new Set<string>();
			this.renderedActions.set(menu, rendered);
		}
		return rendered;
	}

	/**
	 * The context of a recording in a menu, with what this handler knows
	 * added to what the handlers before it found.
	 * @param menu - The menu
	 * @param file - The recording
	 * @param known - How this handler found the recording reached
	 * @returns The one context the menu's file actions share
	 */
	private fileContextFor(
		menu: Menu,
		file: TFile,
		known: RecordingOrigin,
	): FileContext {
		let contexts = this.fileContexts.get(menu);
		if (!contexts) {
			contexts = new Map();
			this.fileContexts.set(menu, contexts);
		}
		const context = contexts.get(file.path);
		if (context) {
			context.origin = context.origin.merge(known);
			return context;
		}
		const created = { file, services: this.services, origin: known };
		contexts.set(file.path, created);
		return created;
	}

	/**
	 * A note, when it links the recording: a note a player or a link is only
	 * shown in is not the one the recording was reached through.
	 * @param note - The note the menu found
	 * @param file - The recording
	 */
	private noteLinking(note: TFile | null, file: TFile): TFile | null {
		return note && recordingsInNote(this.app, note).includes(file)
			? note
			: null;
	}

	/**
	 * The note an embed is written in when that is a note transcluded into
	 * the one on screen: the innermost transclusion around it names it, each
	 * transclusion's link resolving from the note around it in turn.
	 * @param embed - The right-clicked embed
	 * @param sourcePath - The note on screen, which the outermost
	 *   transclusion's link resolves from
	 * @returns The transcluded note, or null when the embed is in the note
	 *   on screen itself, or a transclusion around it does not resolve
	 */
	private transclusionOf(
		embed: HTMLElement,
		sourcePath: string,
	): TFile | null {
		const hosts: Element[] = [];
		for (
			let host = embed.parentElement?.closest(TRANSCLUSION);
			host;
			host = host.parentElement?.closest(TRANSCLUSION)
		) {
			hosts.unshift(host);
		}
		let note: TFile | null = null;
		let from = sourcePath;
		for (const host of hosts) {
			// A markdown embed transcludes a note, which its link resolves to.
			note = this.app.metadataCache.getFirstLinkpathDest(
				getLinkpath(String(host.getAttribute('src'))),
				from,
			);
			if (!note) {
				return null;
			}
			from = note.path;
		}
		return note;
	}

	/**
	 * Registers all context menu events.
	 */
	register(): void {
		this.registerFileMenu();
		this.registerLinkMenu();
		this.registerEditorMenu();
		this.registerPlayerMenu();
	}

	/**
	 * Registers a context menu event for audio players on every Obsidian
	 * window. Detects right-clicks on standard Obsidian audio embeds and shows
	 * the file menu. Binding per window (not once to activeDocument) is what
	 * keeps the menu working after a note is moved into a pop-out window, whose
	 * document does not share events with the main window.
	 */
	private registerPlayerMenu(): void {
		registerDomEventOnAllWindows(
			this.plugin,
			this.app,
			'contextmenu',
			(event: MouseEvent) => {
				const target = event.target as HTMLElement;
				// Kept for the link menu Obsidian raises for this same click,
				// which runs after this capture-phase listener.
				this.rightClicked = target;

				// Standard Obsidian embeds are wrapped in a container with class 'internal-embed'
				const embed = target.closest('.internal-embed');

				if (!embed) {
					return;
				}

				// The src attribute contains the link text (filename or path)
				const src = embed.getAttribute('src');
				if (!src) {
					return;
				}
				// Only the path is resolved: an embed that starts at a
				// timestamp carries it in src (`rec.m4a#t=30`), and no file
				// goes by a name that still holds the subpath.
				const { path, subpath } = parseLinktext(src);

				// Resolve the file from the link text against the note that
				// actually contains this embed, located from the DOM rather than
				// the globally active file. This is what keeps a relative link
				// correct when the embed lives in a pop-out window or a
				// background split, whose note is not the active one.
				const { sourcePath, view: owningView } =
					this.resolveEmbedSource(embed as HTMLElement);
				// A player in a note transcluded into the one on screen is
				// written in that note, which its link resolves from.
				const host = this.transclusionOf(
					embed as HTMLElement,
					sourcePath,
				);
				const file = this.app.metadataCache.getFirstLinkpathDest(
					path,
					host?.path ?? sourcePath,
				);

				if (!(file instanceof TFile) || !isAudioFile(file)) {
					return;
				}
				// Prevent the default browser context menu
				event.preventDefault();
				event.stopPropagation();

				const menu = new Menu();
				const rendered = this.renderedSetFor(menu);
				// The player is in the note it is drawn in, as the page itself
				// says, whether or not the cache has read the embed yet.
				const playerNote = host ?? owningView?.file ?? null;
				const note = playerNote ?? undefined;

				// The point of the player that was clicked, when the embed is
				// an enhanced player: "here" is where the user clicked rather
				// than where the playback is.
				const actions = getPlayerEmbedActions(embed as HTMLElement);
				const seconds = actions?.timeAtClientX(event.clientX) ?? null;
				if (actions && seconds !== null) {
					this.registry.renderInto(
						menu,
						this.families.position,
						{
							file,
							seconds,
							editable: actions.markersEnabled,
							...(note ? { note } : {}),
							services: this.services,
						},
						rendered,
					);
				}

				// The note the embed is in, and its link, so the link-aware
				// delete removes the embed that was right-clicked. A player is
				// an embed of the recording whether or not either is found.
				// The editor on screen holds the text of its own note only; a
				// transcluded player's link is in another note's text.
				const link = host
					? null
					: (this.linkOfNode(embed as HTMLElement, file)?.link ??
						null);
				this.registry.renderInto(
					menu,
					this.families.file,
					this.fileContextFor(
						menu,
						file,
						RecordingOrigin.throughLink(
							playerNote,
							link,
							// A player that starts at a timestamp stands for
							// that moment, as a timestamp link does.
							hasTimecodeSubpath(subpath),
						),
					),
					rendered,
				);

				// Lets Obsidian and other plugins add their own entries for the
				// file; this plugin's own handler finds its actions already in.
				this.app.workspace.trigger(
					'file-menu',
					menu,
					file,
					PLAYER_MENU_SOURCE,
				);

				// Opened from the event rather than from page coordinates:
				// the event carries the window it happened in, so the menu
				// for an embed in a pop-out opens in that pop-out instead
				// of at the same coordinates in the main window.
				menu.showAtMouseEvent(event);
			},
			{ capture: true },
		);
	}

	/**
	 * The link a node was rendered from - an embed, or the tokens of a link -
	 * read from the source line of the editor that rendered it. Reading view
	 * renders no editor, so a node there has no link to offer.
	 *
	 * The link found there must resolve to the right-clicked recording. A
	 * widget that covers more than one line, such as a table, maps to where
	 * the whole widget starts, and that column may hold a different link;
	 * deleting it would remove a link the user never pointed at.
	 * @param node - The right-clicked node
	 * @param file - The recording the menu is for
	 * @returns The link, or null when the node maps to no link of the
	 *   recording
	 */
	private linkOfNode(node: HTMLElement, file: TFile): RecordingLink | null {
		const rendered = editorPositionOfNode(node);
		if (!rendered) {
			return null;
		}
		const found = recordingLinkAt(
			this.app,
			rendered.editor,
			rendered.position,
			rendered.file?.path ?? '',
		);
		return found?.file === file ? found : null;
	}

	/**
	 * The link to a recording the last right-click landed on. Reading view
	 * draws a link as an anchor carrying its text in `data-href`; an editor
	 * draws it as tokens the editor maps back to the source line, which also
	 * gives the place a link-aware delete removes.
	 * @param file - The recording the link menu was raised for
	 * @returns The link, or null when the click was on no link to the
	 *   recording
	 */
	private rightClickedLinkTo(
		file: TFile,
	): { link?: LinkLocation; atMoment: boolean } | null {
		const target = this.rightClicked;
		if (!target) {
			return null;
		}
		const anchor = target.closest<HTMLElement>('a.internal-link');
		const href = anchor?.getAttribute('data-href');
		if (anchor && href) {
			const { path, subpath } = parseLinktext(href);
			const sourcePath = this.resolveEmbedSource(anchor).sourcePath;
			const from =
				this.transclusionOf(anchor, sourcePath)?.path ?? sourcePath;
			return this.app.metadataCache.getFirstLinkpathDest(path, from) ===
				file
				? { atMoment: hasTimecodeSubpath(subpath) }
				: null;
		}
		const found = this.linkOfNode(target, file);
		return found
			? { link: found.link, atMoment: found.atMoment === true }
			: null;
	}

	/**
	 * Resolves the note that contains an audio embed and its source path. The
	 * embed is matched to the MarkdownView whose container holds it, so a
	 * right-click resolves against the note the embed is actually in - a
	 * pop-out window or a background split as well as the active pane - rather
	 * than the globally active file. Falls back to the active file and view
	 * when the embed cannot be tied to a view (e.g. a detached render).
	 * @param embed - The right-clicked `.internal-embed` element
	 * @returns The resolved source path and owning MarkdownView, or the active
	 *   file and view as a fallback
	 */
	private resolveEmbedSource(embed: HTMLElement): {
		sourcePath: string;
		view: MarkdownView | null;
	} {
		const owningView = markdownViewContaining(this.app, embed);
		if (owningView) {
			return {
				sourcePath: owningView.file?.path ?? '',
				view: owningView,
			};
		}
		const activeFile = this.app.workspace.getActiveFile();
		return {
			sourcePath: activeFile ? activeFile.path : '',
			view: this.app.workspace.getActiveViewOfType(MarkdownView),
		};
	}

	/**
	 * Registers the file menu event (File Explorer): the file actions for an
	 * audio file, the folder actions for a folder.
	 */
	private registerFileMenu(): void {
		this.plugin.registerEvent(
			this.app.workspace.on(
				'file-menu',
				(
					menu: Menu,
					file: TAbstractFile,
					source: string,
					leaf?: WorkspaceLeaf,
				) => {
					if (file instanceof TFile && isAudioFile(file)) {
						// The player menu rendered these with the note the
						// player is in before it re-triggered the event, for
						// Obsidian and other plugins to add theirs.
						if (source === PLAYER_MENU_SOURCE) {
							return;
						}

						this.addFileItems(
							menu,
							file,
							source === LINK_MENU_SOURCE
								? this.originOfLinkMenu(file, leaf)
								: fileMenuOrigin(source),
						);
						return;
					}
					// A folder is not a file action: it targets no recording
					// and every entry in that list would be wrong for it.
					if (file instanceof TFolder) {
						this.registry.renderInto(
							menu,
							this.families.folder,
							{ folder: file, services: this.services },
							this.renderedSetFor(menu),
						);
					}
				},
			),
		);
	}

	/**
	 * Registers the link menu event: the file actions for a link to a
	 * recording, wherever Obsidian shows one. The event names the link and its
	 * note, so a link to a moment is told from one to the whole recording in
	 * the properties and in Outgoing links as well as in the text.
	 */
	private registerLinkMenu(): void {
		this.plugin.registerEvent(
			onLinkMenu(
				this.app.workspace,
				(menu, linktext, sourcePath, file, source) => {
					if (!file || !isAudioFile(file)) {
						return;
					}

					// Only an editor has a place in the text to map the click
					// to. Anywhere else the last right-click may be an older
					// one, on another link to the same recording.
					const clicked =
						source === EDITOR_LINK_SOURCE
							? this.rightClickedLinkTo(file)
							: null;

					this.addFileItems(
						menu,
						file,
						RecordingOrigin.throughLink(
							this.noteLinking(
								this.app.vault.getFileByPath(sourcePath),
								file,
							),
							clicked?.link ?? null,
							hasTimecodeSubpath(parseLinktext(linktext).subpath),
						),
					);
				},
			),
		);
	}

	/**
	 * Lists the file actions of a recording in a menu.
	 * @param menu - The menu
	 * @param file - The recording
	 * @param origin - How the menu reached it
	 */
	private addFileItems(
		menu: Menu,
		file: TFile,
		origin: RecordingOrigin,
	): void {
		this.registry.renderInto(
			menu,
			this.families.file,
			this.fileContextFor(menu, file, origin),
			this.renderedSetFor(menu),
		);
	}

	/**
	 * How the file-menu of a link reached its recording. Where `link-menu`
	 * follows, the link is left for it to name. A plugin that raises this menu
	 * itself raises no `link-menu`, and its menu keeps every action but the
	 * delete.
	 * @param file - The recording
	 * @param leaf - The leaf Obsidian names, if any
	 */
	private originOfLinkMenu(
		file: TFile,
		leaf: WorkspaceLeaf | undefined,
	): RecordingOrigin {
		return appRaisesLinkMenu()
			? RecordingOrigin.throughUnnamedLink()
			: this.originOfClickedLink(file, leaf);
	}

	/**
	 * How the file-menu of a link reached its recording, in an app without
	 * `link-menu`: through the note of the leaf, or the active one, when that
	 * note links it, and through the link the right-click landed on. So a link
	 * to a moment offers what the editor menu offers for it whichever of the
	 * two Obsidian raises first, or when it raises only this one, as Reading
	 * view does.
	 * @param file - The recording
	 * @param leaf - The leaf Obsidian names, if any
	 */
	private originOfClickedLink(
		file: TFile,
		leaf: WorkspaceLeaf | undefined,
	): RecordingOrigin {
		const view =
			leaf?.view instanceof MarkdownView
				? leaf.view
				: this.app.workspace.getActiveViewOfType(MarkdownView);
		const clicked = this.rightClickedLinkTo(file);
		return RecordingOrigin.throughLink(
			this.noteLinking(view?.file ?? null, file),
			clicked?.link ?? null,
			clicked?.atMoment === true,
		);
	}

	/**
	 * Registers the editor menu event: the transcript actions for a
	 * selection in a transcript line, and the file actions for the audio
	 * link under the cursor.
	 */
	private registerEditorMenu(): void {
		this.plugin.registerEvent(
			this.app.workspace.on(
				'editor-menu',
				(
					menu: Menu,
					editor: Editor,
					view: MarkdownView | MarkdownFileInfo,
				) => {
					this.handleEditorMenu(menu, editor, view);
				},
			),
		);
	}

	/**
	 * Handles the editor menu event.
	 * @param menu - The context menu.
	 * @param editor - The editor instance.
	 * @param view - The markdown view or file info.
	 */
	private handleEditorMenu(
		menu: Menu,
		editor: Editor,
		view: MarkdownView | MarkdownFileInfo,
	): void {
		this.addTranscriptSelectionItems(menu, editor, view);
		// A timecode link reaches its recording as a whole-file link does.
		const found = recordingLinkAt(
			this.app,
			editor,
			editor.getCursor(),
			view.file?.path ?? '',
		);
		if (!found) {
			return;
		}

		// The link the cursor is on is what makes the link-aware delete the
		// one offered here, in place of the plain one; what of it the delete
		// removes is the delete's to decide.
		this.addFileItems(
			menu,
			found.file,
			RecordingOrigin.atLink(
				view.file,
				found.link,
				found.atMoment === true,
			),
		);
	}

	/**
	 * Offers the transcript actions when the menu was opened on a selection
	 * inside a transcript line, i.e. a line whose timecode link resolves to a
	 * recording.
	 * @param menu - The context menu.
	 * @param editor - The editor instance.
	 * @param view - The markdown view or file info.
	 */
	private addTranscriptSelectionItems(
		menu: Menu,
		editor: Editor,
		view: MarkdownView | MarkdownFileInfo,
	): void {
		if (!view.file) {
			return;
		}
		const context = transcriptSelectionIn(this.services, editor, view.file);
		if (!context) {
			return;
		}
		this.registry.renderInto(
			menu,
			this.families.transcript,
			context,
			this.renderedSetFor(menu),
		);
	}
}
