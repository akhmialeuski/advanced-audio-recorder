/**
 * Tests the adapter for the views Bases holds. The API is internal, so a build
 * without it has to read as Bases having no view rather than throw.
 * @module tests/unit/basesViews.test
 */

import type { App } from 'obsidian';
import { basesHasView, type InternalPlugins } from 'src/obsidian/basesViews';
import { partialApp } from '../helpers/obsidianMock';

/** An App whose core plugins are what a test hands it. */
const appWith = (internalPlugins?: InternalPlugins): App =>
	partialApp({ internalPlugins });

describe('basesHasView', () => {
	it.each([
		{ view: 'list', has: true },
		{ view: 'board', has: false },
	])('answers $has for the view $view', ({ view, has }) => {
		const app = appWith({
			getEnabledPluginById: (id) =>
				id === 'bases'
					? {
							getRegistration: (type) =>
								type === 'list' ? {} : null,
						}
					: null,
		});

		expect(basesHasView(app, view)).toBe(has);
	});

	it.each([
		{
			state: 'Bases is off',
			plugins: { getEnabledPluginById: () => null },
		},
		{
			state: 'Bases keeps its views elsewhere',
			plugins: { getEnabledPluginById: () => ({}) },
		},
		{ state: 'the list of plugins cannot be asked', plugins: {} },
		{ state: 'there is no list of plugins', plugins: undefined },
	])('answers false when $state', ({ plugins }) => {
		expect(basesHasView(appWith(plugins), 'list')).toBe(false);
	});
});
