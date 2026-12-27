/**
 * Narrowing helpers for the parts of the obsidian mock the real type
 * definitions do not describe.
 *
 * Tests import `obsidian` through the specifier, which type-checks against the
 * published `obsidian.d.ts` - deliberately, so a test cannot lean on a shape the
 * real API does not have. The mock adds a few test-only affordances on top
 * (a menu's items, a vault's seed store, a plugin's recorded registrations),
 * and reaching them needs a cast. Doing that cast here, once, keeps the
 * `as unknown as` out of the test bodies and gives the affordance a name.
 * @module tests/helpers/obsidianMock
 */

import type { LinkMenuHandler } from 'src/obsidian/linkMenu';
import { TFile, WorkspaceLeaf } from 'obsidian';
import type {
	App,
	Editor,
	MarkdownFileInfo,
	MarkdownView,
	Menu,
	Plugin,
	PluginManifest,
	TAbstractFile,
	Vault,
	Workspace,
} from 'obsidian';
import { defined } from './assertions';
import { partial } from './doubles';
import {
	Plugin as MockPluginClass,
	TFile as MockFileClass,
	TFolder as MockFolderClass,
} from '../mocks/obsidian';
import type {
	App as MockApp,
	Menu as MockMenu,
	Plugin as MockPlugin,
	Vault as MockVault,
	Workspace as MockWorkspace,
	WorkspaceLeaf as MockLeaf,
} from '../mocks/obsidian';

/**
 * The menu as the mock builds it: items are readable and clickable.
 * @param menu - A menu the production code built
 * @returns The same object, typed with the mock's affordances
 */
export function asMockMenu(menu: Menu): MockMenu {
	return menu as unknown as MockMenu;
}

/**
 * The vault as the mock builds it, with the seed store.
 * @param vault - The vault under test
 * @returns The same object, typed with the mock's affordances
 */
export function asMockVault(vault: Vault): MockVault {
	return vault as unknown as MockVault;
}

/**
 * The workspace as the mock builds it, with event delivery and seeding.
 * @param workspace - The workspace under test
 * @returns The same object, typed with the mock's affordances
 */
export function asMockWorkspace(workspace: Workspace): MockWorkspace {
	return workspace as unknown as MockWorkspace;
}

/** What Obsidian hands the handler of each workspace menu event. */
interface MenuEventHandlers {
	'file-menu': (
		menu: Menu,
		file: TAbstractFile,
		source: string,
		leaf?: WorkspaceLeaf,
	) => void;
	'link-menu': LinkMenuHandler;
	'editor-menu': (
		menu: Menu,
		editor: Editor,
		info: MarkdownView | MarkdownFileInfo,
	) => void;
}

/**
 * The handler last registered for a workspace menu event, over a workspace
 * whose `on` is a spy.
 *
 * `Workspace.on` is overloaded per event and a spy's calls carry the types of
 * the last overload alone, so what a handler takes is said here once.
 * @param workspace - The workspace the plugin registered on
 * @param event - The event's name
 * @returns The handler, typed as Obsidian calls it
 */
export function menuHandler<E extends keyof MenuEventHandlers>(
	workspace: Workspace,
	event: E,
): MenuEventHandlers[E] {
	const registered: readonly unknown[][] = jest.mocked(workspace.on).mock
		.calls;
	const call = registered.filter(([name]) => name === event).at(-1);
	return defined(call, `handler of ${event}`)[1] as MenuEventHandlers[E];
}

/**
 * Puts leaves in the workspace, for whichever view type is asked for.
 * @param app - The app under test
 * @param leaves - What the code under test reads of each leaf
 */
export function seedLeaves(
	app: App,
	leaves: readonly { view: unknown }[],
): void {
	asMockWorkspace(app.workspace).getLeavesOfType.mockReturnValue([
		...(leaves as readonly MockLeaf[]),
	]);
}

/**
 * Answers every note's metadata from a function that writes only the fields
 * the code under test reads of it.
 * @param app - The app under test
 * @param cacheOf - The metadata of a note, or null for one Obsidian has none of
 */
export function seedFileCaches(
	app: App,
	cacheOf: (file: { path: string }) => object | null,
): void {
	asMockApp(app).metadataCache.getFileCache.mockImplementation((file) =>
		cacheOf(file),
	);
}

/**
 * The app as the mock builds it, so its vault and workspace carry the
 * affordances too.
 * @param app - The app under test
 * @returns The same object, typed with the mock's affordances
 */
export function asMockApp(app: App): MockApp {
	return app as unknown as MockApp;
}

/**
 * The plugin as the mock builds it, with the list of event registrations.
 * @param plugin - The plugin under test
 * @returns The same object, typed with the mock's affordances
 */
export function asMockPlugin(plugin: Plugin): MockPlugin {
	return plugin as unknown as MockPlugin;
}

/**
 * Loads a plugin the way Obsidian does: through load(), which is what makes a
 * later unload() run anything. Calling onload() directly leaves a plugin that
 * was never loaded, and unloading that is a no-op.
 * @param plugin - The plugin to load
 * @returns Settles as its onload does
 */
export async function startPlugin(plugin: Plugin): Promise<void> {
	await asMockPlugin(plugin).load();
}

/**
 * A partial stand-in typed as the App the code under test expects.
 *
 * Sugar over {@link partial} for the type nearly every suite needs one of.
 * @param parts - The slice of App the code under test reads
 * @returns The same object, typed as an App
 */
export function partialApp(parts: object): App {
	return partial<App>(parts);
}

/**
 * A partial stand-in typed as the Plugin the code under test expects.
 * @param parts - The slice of Plugin the code under test reads
 * @returns The same object, typed as a Plugin
 */
export function partialPlugin(parts: object): Plugin {
	return partial<Plugin>(parts);
}

/**
 * A live plugin from the mock, typed as the Plugin the code under test
 * expects. The published Plugin type is abstract, so a suite that needs a
 * real command host - one that both records what was registered and runs it
 * the way the palette does - cannot construct one from the specifier.
 * @param app - The app the plugin runs in
 * @returns A plugin the production code can register commands on
 */
export function mockPluginHost(app: App): Plugin {
	return new MockPluginClass(
		app as unknown as ConstructorParameters<typeof MockPluginClass>[0],
		partial<PluginManifest>({}),
	) as unknown as Plugin;
}

/**
 * A vault file at a path. The shared mock's TFile takes the path that its real
 * counterpart only receives from the vault, which the real typings do not
 * declare.
 * @param path - Vault path of the file
 * @returns The file
 */
export function fileAt(path: string): TFile {
	return new (TFile as unknown as new (path: string) => TFile)(path);
}

/**
 * A workspace leaf over an app, the way the mock workspace builds one for a
 * sidebar tab. The real typings construct a leaf with no arguments.
 * @param app - The app the leaf hands its view
 * @returns The leaf
 */
export function leafOver(app: App): WorkspaceLeaf {
	return new (WorkspaceLeaf as unknown as new (app: App) => WorkspaceLeaf)(
		app,
	);
}

/**
 * A vault file with the folder Obsidian would give it as its parent: the root
 * folder ('/') for a file at the top of the vault. The published TFile type
 * has no public constructor, so a test that needs a file with a real parent
 * builds it here.
 * @param path - Vault-relative path of the file
 * @returns The file, its parent set
 */
export function fileInFolder(path: string): TFile {
	const file = new MockFileClass(path);
	const slash = path.lastIndexOf('/');
	file.parent = new MockFolderClass(
		slash === -1 ? '/' : path.slice(0, slash),
	);
	return file as unknown as TFile;
}
