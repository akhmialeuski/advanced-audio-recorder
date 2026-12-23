/**
 * Isolated adapter for the views the Bases core plugin holds.
 *
 * `Plugin.registerBasesView` answers whether Bases took a view, and nothing in
 * the public API says whether it still has it: turning the core plugin off
 * drops every view, and turning it on again starts with none. Registering a
 * second time to find out is no way either, since Bases answers a view it
 * already has with an error notice. The core plugins are internal API, absent
 * from the public obsidian.d.ts, so the shape read here is typed and probed in
 * this module alone.
 * @module obsidian/basesViews
 */

import type { App } from 'obsidian';

/**
 * The half of the Bases core plugin used here. The member is optional so the
 * runtime guard can detect a removed or renamed API.
 */
export interface BasesInternals {
	/** What was registered under a view type, or null. */
	getRegistration?(viewType: string): unknown;
}

/** The half of Obsidian's list of core plugins used here. */
export interface InternalPlugins {
	/** A core plugin that is on, or null. */
	getEnabledPluginById?(id: string): BasesInternals | null;
}

declare module 'obsidian' {
	interface App {
		internalPlugins?: InternalPlugins;
	}
}

/**
 * Whether Bases is on and has a view now.
 * @param app - The Obsidian App instance
 * @param viewType - The type the view is registered under
 * @returns False too when the internal API is gone
 */
export function basesHasView(app: App, viewType: string): boolean {
	const bases = app.internalPlugins?.getEnabledPluginById?.('bases');
	return Boolean(bases?.getRegistration?.(viewType));
}
