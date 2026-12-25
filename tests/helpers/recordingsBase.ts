/**
 * The recordings view of Bases over a real sidecar store and the mock vault,
 * driven the way an open base drives it: config and data set, then
 * onDataUpdated.
 * @module tests/helpers/recordingsBase
 */

import type { App, BasesPropertyId } from 'obsidian';
import type { RecordingsBasesView } from 'src/bases/RecordingsBasesView';
import {
	addObsidianDomExtensions,
	BasesEntry,
	BasesEntryGroup,
	BasesQueryResult,
	BasesViewConfig,
	NullValue,
	QueryController,
	Value,
} from '../mocks/obsidian';
import type { BasesViewFactory } from '../mocks/obsidian';
import { defined } from './assertions';
import { drainPromises } from './async';
import { internalsOf } from './doubles';
import { asMockApp } from './obsidianMock';

/** The entries of a base, in order, by the value they are grouped under. */
export interface GroupSeed {
	/** The shared value, null for none; absent in a base without grouping. */
	key?: string | null;
	paths: readonly string[];
}

/** What Bases answers for one update. */
export interface UpdateSeed {
	groups: readonly GroupSeed[];
	/**
	 * The properties picked in Bases, the name included. The ones of the base
	 * the command creates when left out.
	 */
	order?: BasesPropertyId[];
}

/** An open base showing the view. */
export interface OpenBase {
	view: RecordingsBasesView;
	/** The element Bases gave the view. */
	el: HTMLElement;
	/** Hands the view a new result, as Bases does on every change. */
	update: (seed: UpdateSeed) => Promise<void>;
	/** Closes the base. */
	close: () => void;
}

/**
 * Puts recordings and notes into the mock vault.
 * @param app - The app under test
 * @param paths - Their paths
 */
export function seedFiles(app: App, paths: readonly string[]): void {
	asMockApp(app).vault.seed(paths.map((path) => ({ path, content: '' })));
}

/**
 * Opens a base with the view a factory builds.
 * @param app - The app under test, its files seeded
 * @param factory - What the plugin registered, or a builder of the view
 * @returns The open base, nothing shown yet
 */
export function openBase(
	app: App,
	factory: (...args: Parameters<BasesViewFactory>) => unknown,
): OpenBase {
	const el = addObsidianDomExtensions(document.createElement('div'));
	document.body.append(el);

	const controller = new QueryController(asMockApp(app));
	const built = factory(controller, el) as ReturnType<BasesViewFactory>;
	void controller.load();
	controller.addChild(built);

	return {
		view: internalsOf<RecordingsBasesView>(built),
		el,
		update: async ({
			groups,
			order = ['file.name', 'file.ctime'],
		}): Promise<void> => {
			built.config = new BasesViewConfig('Recordings', order, {
				'file.name': 'Name',
				'file.ctime': 'Date',
			});

			built.data = new BasesQueryResult(
				groups.map(
					({ key, paths }) =>
						new BasesEntryGroup(
							paths.map((path) => entryAt(app, path)),
							groupKey(key),
						),
				),
			);

			built.onDataUpdated();
			await drainPromises();
		},
		close: () => {
			controller.unload();
			el.remove();
		},
	};
}

/** The key Bases gives a group. */
function groupKey(key: GroupSeed['key']): Value | undefined {
	if (key === undefined) {
		return undefined;
	}

	return key === null ? NullValue.value : new Value(key);
}

/** The entry of a vault file, which has file properties and no others. */
function entryAt(app: App, path: string): BasesEntry {
	const file = defined(app.vault.getFileByPath(path), path);
	return new BasesEntry(internalsOf<BasesEntry['file']>(file), {
		'file.ctime': `created ${path}`,
		'file.folder': file.path.split('/').slice(0, -1).join('/'),
	});
}
