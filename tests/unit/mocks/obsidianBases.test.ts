/**
 * Contract tests for the Bases part of the Obsidian double: what a plugin
 * registers, the click that asks for a new tab, and the YAML a base is
 * written as.
 * @module tests/unit/mocks/obsidianBases.test
 */

import {
	App,
	BasesEntry,
	BasesQueryResult,
	BasesEntryGroup,
	Keymap,
	parseYaml,
	stringifyYaml,
	TFile,
} from '../../mocks/obsidian';
import type { BasesViewRegistration } from '../../mocks/obsidian';
import { internalsOf, partial } from '../../helpers/doubles';
import {
	asMockPlugin,
	mockPluginHost,
	startPlugin,
} from '../../helpers/obsidianMock';

/** A plugin that registers a view, over Bases on or off. */
function createSut(basesEnabled: boolean): {
	plugin: ReturnType<typeof asMockPlugin>;
	registered: boolean;
} {
	const plugin = asMockPlugin(
		mockPluginHost(
			internalsOf<Parameters<typeof mockPluginHost>[0]>(new App()),
		),
	);
	plugin.basesEnabled = basesEnabled;
	const registered = plugin.registerBasesView(
		'list',
		partial<BasesViewRegistration>({ name: 'List' }),
	);
	return { plugin, registered };
}

describe('registerBasesView', () => {
	it.each([
		{ state: 'on', enabled: true },
		{ state: 'off', enabled: false },
	])('answers $enabled while Bases is $state', ({ enabled }) => {
		const { plugin, registered } = createSut(enabled);

		expect(registered).toBe(enabled);
		expect(plugin.registeredBasesViews.has('list')).toBe(enabled);
	});

	it('forgets the view when the plugin unloads', async () => {
		const { plugin } = createSut(true);
		await startPlugin(
			internalsOf<Parameters<typeof startPlugin>[0]>(plugin),
		);

		plugin.unload();

		expect(plugin.registeredBasesViews.size).toBe(0);
	});
});

describe('Keymap.isModEvent', () => {
	it.each([
		{ init: {}, pane: false },
		{ init: { button: 1 }, pane: 'tab' },
		{ init: { ctrlKey: true }, pane: 'tab' },
		{ init: { ctrlKey: true, altKey: true }, pane: 'split' },
		{
			init: { ctrlKey: true, altKey: true, shiftKey: true },
			pane: 'window',
		},
	])('answers $pane for $init', ({ init, pane }) => {
		expect(Keymap.isModEvent(new MouseEvent('click', init))).toBe(pane);
	});

	it('answers false without an event', () => {
		expect(Keymap.isModEvent(null)).toBe(false);
	});
});

describe('the result a view is given', () => {
	it('lists the entries of every group, with a value or without', () => {
		const entry = new BasesEntry(new TFile('a.webm'), {
			'file.ext': 'webm',
		});
		const result = new BasesQueryResult([new BasesEntryGroup([entry])]);

		expect(result.data).toEqual([entry]);
		expect(entry.getValue('file.ext')?.isTruthy()).toBe(true);
		expect(entry.getValue('note.topic')).toBeNull();
	});
});

describe('stringifyYaml', () => {
	it('writes what parseYaml reads back', () => {
		const value = { filters: { or: ['file.ext == "wav"'] } };

		expect(parseYaml(stringifyYaml(value))).toEqual(value);
	});
});
