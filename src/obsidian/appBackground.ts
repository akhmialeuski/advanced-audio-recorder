/**
 * The app leaving the screen of a phone and coming back to it.
 *
 * A phone may end an app in the background without another word, so its
 * leaving is the last event a plugin is sure to see. The desktop keeps a
 * hidden window running, and sends `quit` when it closes.
 * @module obsidian/appBackground
 */

import type { Plugin } from 'obsidian';
import { isSuspendedInBackground } from '../platform/capabilities';

/** What to do as the app leaves the screen and as it returns. */
export interface BackgroundHandlers {
	readonly onLeave: () => void;
	readonly onReturn: () => void;
}

/**
 * Calls the handlers as a phone sends the app to the background and brings it
 * back. Does nothing on the desktop.
 * @param plugin - Owning plugin, whose unload ends the subscription
 * @param handlers - What to do
 */
export function watchAppBackground(
	plugin: Plugin,
	handlers: BackgroundHandlers,
): void {
	if (!isSuspendedInBackground()) {
		return;
	}

	// Obsidian on a phone has one window, so its document is the app
	const app = activeDocument;
	plugin.registerDomEvent(app, 'visibilitychange', () => {
		if (app.visibilityState === 'hidden') {
			handlers.onLeave();
		} else {
			handlers.onReturn();
		}
	});
}
