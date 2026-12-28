/**
 * The menu Obsidian raises for an internal link, whichever way it says so.
 *
 * Every app raises `file-menu` for a link to a file, which names the file and
 * not the link. From 1.16.1 the app raises `link-menu` right after it, with
 * the link's text and the note it is written in. The published typings do not
 * cover that event yet, so its shape is declared in this module alone, as
 * read from Obsidian 1.16.2.
 * @module obsidian/linkMenu
 */

import { requireApiVersion } from 'obsidian';
import type { EventRef, Menu, TFile, Workspace } from 'obsidian';

/**
 * Adds to the menu of an internal link while it is built.
 * @param menu - The menu
 * @param linktext - The target as written, with its `#` part
 * @param sourcePath - The note the link is written in, which may be one
 *   transcluded into the note on screen
 * @param file - What the link resolves to, or null
 * @param source - Where the link is shown: `editor`, `preview`,
 *   `properties`, `outgoing-links` and others
 */
export type LinkMenuHandler = (
	menu: Menu,
	linktext: string,
	sourcePath: string,
	file: TFile | null,
	source: string,
) => void;

/**
 * The workspace with the event. Not merged into `Workspace` itself: an
 * overload added to a class from outside hides the ones it has.
 */
interface LinkMenuEvents {
	on(name: 'link-menu', callback: LinkMenuHandler): EventRef;
}

/** The source Obsidian raises file-menu with for a link. */
export const LINK_MENU_SOURCE = 'link-context-menu';

/** The source Obsidian raises link-menu with for a link in an editor. */
export const EDITOR_LINK_SOURCE = 'editor';

/** The app from which link-menu follows the file-menu of a link. */
const LINK_MENU_SINCE = '1.16.1';

/**
 * Whether link-menu follows the file-menu Obsidian raises for a link. Nothing
 * follows one that a plugin raises.
 */
export function appRaisesLinkMenu(): boolean {
	return requireApiVersion(LINK_MENU_SINCE);
}

/**
 * Listens to the menus of internal links. An app without the event never
 * calls the handler.
 * @param workspace - The workspace
 * @param handler - What to do with a menu
 */
export function onLinkMenu(
	workspace: Workspace,
	handler: LinkMenuHandler,
): EventRef {
	return (workspace as unknown as LinkMenuEvents).on('link-menu', handler);
}
