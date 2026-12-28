/**
 * The Obsidian API, as the test suite sees it.
 *
 * The `obsidian` package ships type definitions and no runtime at all
 * (`"main": ""`) - a real one is provided by the app - so a plugin's tests have
 * to supply the runtime themselves. This module is that runtime, wired in
 * through `moduleNameMapper`, which makes it the single Obsidian every suite
 * runs against.
 *
 * ## What is modelled
 *
 * Roughly fifty of the API's ~290 exports: the plugin lifecycle, the vault and
 * workspace (both event-backed), files and folders, modals and the settings
 * components, menus, notices, `requestUrl`, `Platform`, and the DOM extensions
 * Obsidian puts on every element. The Vault keeps a small in-memory store so
 * reads answer what was written; seed it with `vault.seed([...])`.
 *
 * ## What is not
 *
 * The canvas API, of Bases all but what a custom view is given (the query
 * itself is Obsidian's: a test hands a view the result), the members of editors, views and leaves the
 * plugin does not call, and everything else it never touches. Absence is
 * deliberate: an export nothing uses is an export nothing keeps honest.
 *
 * ## What keeps it honest
 *
 * `npm run typecheck` compiles src/ against this module, and compares what is
 * here with the published typings (`tests/unit/mocks/obsidianTypings.types.test.ts`).
 * A member Obsidian does not have is a test hook and is named in
 * `tests/mocks/testHooks.ts`.
 *
 * ## Adding to it
 *
 * Add what a real test needs, when it needs it, and give the addition a test in
 * `tests/unit/mocks/` - the suite's correctness rests on this file behaving
 * like the thing it stands in for.
 *
 * Before adding, consider the alternative the Obsidian community recommends:
 * move the logic out from under the API. Code here that does not import
 * `obsidian` is markedly better covered than code that does, because it can be
 * tested without any of this.
 *
 * ## What not to do
 *
 * Do not shadow this module with `jest.mock('obsidian', () => ({ ... }))`. A
 * factory replaces the module wholesale, so that file alone gets a thinner
 * Obsidian than the rest of the suite and the two drift apart silently. When a
 * test genuinely needs one class to behave differently, spread this module and
 * override the one export - see `tests/mocks/modules/`.
 * @module tests/mocks/obsidian
 */

/* eslint-disable @typescript-eslint/no-explicit-any -- the real API types
   each event name separately; the mock only has to accept any handler. */

import { createRequire } from 'node:module';
// By the file rather than by the package's name, because tests/tsconfig.mock.json
// compiles src/ with the name pointing here.
import type * as Api from 'obsidian/obsidian';
import type { InternalPlugins } from 'src/obsidian/basesViews';
import type { SettingsModal } from 'src/obsidian/settingsNavigation';
import { StateField } from '@codemirror/state';
import { parse as parseYamlText, stringify as yamlTextOf } from 'yaml';
import { Editor } from './textEditor';

/**
 * Obsidian's `moment` is the moment package itself, so the real one stands in:
 * a test of a date format then checks Moment's output, not a double's. It is
 * taken from where the obsidian package finds its own, the version its typings
 * are written for, because this project does not depend on moment itself.
 */
export const moment = createRequire(require.resolve('obsidian/package.json'))(
	'moment',
) as typeof Api.moment;

export { Editor } from './textEditor';

// The API's plain data has nothing to double: src/ and the mock read the
// published shapes.
export type {
	CachedMetadata,
	CliData,
	CliFlag,
	CliFlags,
	CliHandler,
	EditorPosition,
	EmbedCache,
	ReferenceCache,
	SettingControl,
	ViewStateResult,
} from 'obsidian/obsidian';

/** What a reading-view post-processor is given beside the rendered section. */
export interface MarkdownPostProcessorContext extends Omit<
	Api.MarkdownPostProcessorContext,
	'addChild'
> {
	addChild(child: MarkdownRenderChild): void;
}

/** A reading-view post-processor, as a plugin registers one. */
export type MarkdownPostProcessor = (
	el: HTMLElement,
	ctx: MarkdownPostProcessorContext,
) => Promise<unknown> | void;

/**
 * A setting definition as published, with the row its `render` draws being the
 * mock's.
 */
type DrawnOnMock<T> = T extends {
	render: (setting: Api.Setting, group: infer G) => infer R;
}
	? Omit<T, 'render'> & { render: (setting: Setting, group: G) => R }
	: T;

/** One row of a settings tab. */
export type SettingDefinition<K extends string = string> = DrawnOnMock<
	Api.SettingDefinition<K>
>;

/** What a group of a settings tab holds. */
export type SettingGroupItem<K extends string = string> =
	| SettingDefinition<K>
	| (Omit<Api.SettingDefinitionPage<K>, 'items'> & {
			items?: SettingDefinitionItem<K>[];
	  });

/** A container of rows as published, holding and searching the mock's. */
type HoldingMockRows<
	T extends Api.SettingDefinitionGroup<K>,
	K extends string,
> = Omit<T, 'items' | 'search'> & {
	items?: SettingGroupItem<K>[];
	search?: Omit<NonNullable<T['search']>, 'match'> & {
		match: (def: SettingDefinition, query: string) => boolean;
	};
};

/** What a settings tab is declared as a list of. */
export type SettingDefinitionItem<K extends string = string> =
	| SettingGroupItem<K>
	| HoldingMockRows<Api.SettingDefinitionGroup<K>, K>
	| HoldingMockRows<Api.SettingDefinitionList<K>, K>;

/** A subscriber registered through {@link Events.on}. */
export type EventCallback = (...args: any[]) => void;

/**
 * Handle returned by {@link Events.on}, accepted by offref. It carries the
 * object it came from, as Obsidian's does, because registerEvent is handed
 * nothing else to unsubscribe through.
 */
export interface EventRef {
	source: Events;
	name: string;
	callback: EventCallback;
}

/**
 * Mock Events: the pub/sub base the real Vault, Workspace, and MetadataCache
 * extend.
 *
 * Without it a test could not deliver a vault rename or a workspace
 * window-open to the code that registered for it, so every such test grew its
 * own app-shaped literal with `on: jest.fn()` and reached into the mock's call
 * list to find the handler. The registrar and the context menu still have the
 * lowest branch coverage in the player for exactly that reason.
 */
export class Events {
	private readonly handlers = new Map<string, Set<EventCallback>>();

	on(name: string, callback: EventCallback): EventRef {
		const set = this.handlers.get(name) ?? new Set<EventCallback>();
		set.add(callback);
		this.handlers.set(name, set);
		return { source: this, name, callback };
	}

	off(name: string, callback: EventCallback): void {
		this.handlers.get(name)?.delete(callback);
	}

	offref(ref: EventRef): void {
		this.off(ref.name, ref.callback);
	}

	/**
	 * Delivers an event to everything currently subscribed.
	 * @param name - Event name
	 * @param args - Arguments passed to each handler
	 */
	trigger(name: string, ...args: unknown[]): void {
		// Copied first: a handler is allowed to unsubscribe itself.
		for (const handler of [...(this.handlers.get(name) ?? [])]) {
			handler(...args);
		}
	}

	/**
	 * How many handlers are listening, for a test asserting that a component
	 * unsubscribed on unload.
	 * @param name - Event name, or nothing to count every event
	 * @returns Number of live handlers
	 */
	countHandlers(name?: string): number {
		if (name !== undefined) {
			return this.handlers.get(name)?.size ?? 0;
		}
		return [...this.handlers.values()].reduce(
			(total, set) => total + set.size,
			0,
		);
	}
}

export { addObsidianDomExtensions } from './domExtensions';
import { addObsidianDomExtensions } from './domExtensions';

/**
 * Mock Component: the lifecycle the real Plugin, views and render children
 * all inherit.
 *
 * The unload order is Obsidian's, and teardown code depends on it: the
 * children first, then everything registered, last registered first, and
 * onunload after all of it. A component that was never loaded, or was unloaded
 * already, unloads nothing.
 */
export class Component {
	private loaded = false;
	private readonly children: Component[] = [];
	private readonly registrations: Array<() => void> = [];

	/**
	 * Loads this component and its children. It counts as loaded before onload
	 * runs, so one whose onload throws, or has not finished, still unloads.
	 * @returns What onload returned, which for a plugin is a promise
	 */
	load(): void | Promise<void> {
		if (this.loaded) {
			return;
		}
		this.loaded = true;
		const result = this.onload();
		this.children.forEach((child) => void child.load());
		return result;
	}

	onload(): void | Promise<void> {
		// Overridden by subclasses
	}

	unload(): void {
		if (!this.loaded) {
			return;
		}
		this.loaded = false;
		while (this.children.length > 0) {
			this.children.pop()?.unload();
		}
		while (this.registrations.length > 0) {
			this.registrations.pop()?.();
		}
		this.onunload();
	}

	onunload(): void {
		// Overridden by subclasses
	}

	addChild<T extends Component>(child: T): T {
		this.children.push(child);
		if (this.loaded) {
			void child.load();
		}
		return child;
	}

	removeChild<T extends Component>(child: T): T {
		const index = this.children.indexOf(child);
		if (index >= 0) {
			this.children.splice(index, 1);
		}
		child.unload();
		return child;
	}

	register(cb: () => void): void {
		this.registrations.push(cb);
	}

	/**
	 * Unsubscribes an event handler on unload.
	 * @param ref - Handle returned by an Events.on call
	 */
	registerEvent(ref: EventRef): void {
		this.register(() => {
			ref.source.offref(ref);
		});
	}

	registerDomEvent<K extends keyof WindowEventMap>(
		el: Window,
		type: K,
		callback: (this: HTMLElement, ev: WindowEventMap[K]) => unknown,
		options?: boolean | AddEventListenerOptions,
	): void;
	registerDomEvent<K extends keyof DocumentEventMap>(
		el: Document,
		type: K,
		callback: (this: HTMLElement, ev: DocumentEventMap[K]) => unknown,
		options?: boolean | AddEventListenerOptions,
	): void;
	registerDomEvent<K extends keyof HTMLElementEventMap>(
		el: HTMLElement,
		type: K,
		callback: (this: HTMLElement, ev: HTMLElementEventMap[K]) => unknown,
		options?: boolean | AddEventListenerOptions,
	): void;
	registerDomEvent(
		el: EventTarget,
		type: string,
		callback: EventListenerOrEventListenerObject,
		options?: boolean | AddEventListenerOptions,
	): void {
		// Faithful enough for tests: attach the listener and auto-remove it on
		// unload, so delegated handlers actually fire when events are dispatched.
		// The options travel to both calls, as they do in Obsidian: a capture
		// listener is only removed by a call that names capture as well.
		if (el && typeof el.addEventListener === 'function') {
			el.addEventListener(type, callback, options);
			this.register(() => {
				el.removeEventListener(type, callback, options);
			});
		}
	}

	registerInterval(id: number): number {
		// Obsidian clears the interval on unload and hands the id back, so a
		// caller can write `this.registerInterval(window.setInterval(...))`.
		this.register(() => {
			window.clearInterval(id);
		});
		return id;
	}
}

/**
 * Mock Plugin: a Component over an app, recording what the plugin registered
 * so a test can find it and run it.
 */
export class Plugin extends Component {
	app: App;
	manifest: PluginManifest;

	constructor(app: App, manifest: PluginManifest) {
		super();
		this.app = app;
		this.manifest = manifest;
	}

	/**
	 * Commands the plugin registered, in order.
	 *
	 * The real Obsidian keeps these in its command palette, which is where a
	 * user reaches them; recording them here is what lets a test invoke a
	 * command the way the palette would instead of calling the private method
	 * behind it.
	 */
	readonly registeredCommands: Command[] = [];

	/** Ribbon icons the plugin added, with the element each returned. */
	readonly ribbonIcons: {
		icon: string;
		title: string;
		callback: (event: MouseEvent) => void;
		el: HTMLElement;
	}[] = [];

	/** Status bar items the plugin added, in order. */
	readonly statusBarItems: HTMLElement[] = [];

	/** Setting tabs the plugin added, in order. */
	readonly settingTabs: PluginSettingTab[] = [];

	/** Intervals the plugin registered, in order. */
	readonly registeredIntervals: number[] = [];

	addCommand(command: Command): Command {
		this.registeredCommands.push(command);
		return command;
	}

	/**
	 * Runs a registered command the way the palette would.
	 * @param id - The command id
	 * @returns Whether a checkCallback reported the command as available
	 */
	invokeCommand(id: string): boolean {
		const command = this.registeredCommands.find(
			(entry) => entry.id === id,
		);
		if (!command) {
			const known = this.registeredCommands
				.map((entry) => entry.id)
				.join(', ');
			throw new Error(
				`No command "${id}". Registered: ${known || '(none)'}`,
			);
		}
		if (command.checkCallback) {
			// The palette asks first, then runs; a command that says no is
			// never shown, so a test that skipped the ask would exercise a
			// path the user cannot reach.
			if (!command.checkCallback(true)) {
				return false;
			}
			command.checkCallback(false);
			return true;
		}
		command.callback?.();
		return true;
	}

	addRibbonIcon(
		icon: string,
		title: string,
		callback: (event: MouseEvent) => void,
	): HTMLElement {
		const el = addObsidianDomExtensions(document.createElement('div'));
		this.ribbonIcons.push({ icon, title, callback, el });
		return el;
	}

	addSettingTab(settingTab: PluginSettingTab): void {
		this.settingTabs.push(settingTab);
	}

	/** View factories the plugin registered, by view type. */
	readonly registeredViews = new Map<
		string,
		(leaf: WorkspaceLeaf) => ItemView
	>();

	registerView(
		type: string,
		factory: (leaf: WorkspaceLeaf) => ItemView,
	): void {
		this.registeredViews.set(type, factory);
	}

	// Bases keeps the registration until the plugin unloads or Bases itself is
	// turned off, and refuses it by its answer while it is off.
	registerBasesView(
		viewId: string,
		registration: BasesViewRegistration,
	): boolean {
		const { bases } = this.app;
		if (!bases.enabled) {
			return false;
		}

		bases.registerView(viewId, registration);
		this.register(() => {
			bases.registrations.delete(viewId);
		});

		return true;
	}

	/** CodeMirror extensions the plugin added to every Markdown editor. */
	readonly editorExtensions: unknown[] = [];

	registerEditorExtension(extension: unknown): void {
		this.editorExtensions.push(extension);
	}

	/** Reading-view post-processors the plugin registered, in order. */
	readonly markdownPostProcessors: MarkdownPostProcessor[] = [];

	registerMarkdownPostProcessor(
		processor: MarkdownPostProcessor,
	): MarkdownPostProcessor {
		this.markdownPostProcessors.push(processor);
		return processor;
	}

	/** What Obsidian calls when the user switches the plugin on. */
	onUserEnable(): void {
		// Overridden by subclasses
	}

	/** What Obsidian calls when a sync changed the plugin's data.json. */
	onExternalSettingsChange(): unknown {
		return undefined;
	}

	addStatusBarItem(): HTMLElement {
		const el = addObsidianDomExtensions(document.createElement('div'));
		this.statusBarItems.push(el);
		return el;
	}

	override registerInterval(id: number): number {
		this.registeredIntervals.push(id);
		return super.registerInterval(id);
	}

	/**
	 * Records an event registration, on top of releasing it on unload, so a
	 * test can assert what was hooked up.
	 * @param ref - Handle returned by an Events.on call
	 */
	override registerEvent(ref: EventRef): void {
		this.registeredEvents.push(ref);
		super.registerEvent(ref);
	}

	/** Event handles passed to {@link registerEvent}, in order. */
	readonly registeredEvents: EventRef[] = [];

	/** What data.json holds: the last thing saved, as the real app keeps it. */
	private dataFile = '{}';

	async loadData(): Promise<unknown> {
		return JSON.parse(this.dataFile) as unknown;
	}

	async saveData(data: unknown): Promise<void> {
		this.dataFile = JSON.stringify(data);
	}

	/**
	 * CLI commands the plugin registered, in order. The real app answers these
	 * on the desktop command line; recording them is what lets a test run one
	 * the way a shell would.
	 */
	readonly registeredCliCommands: {
		id: string;
		description: string;
		flags: Api.CliFlags | null;
		handler: Api.CliHandler;
	}[] = [];

	registerCliHandler(
		command: string,
		description: string,
		flags: Api.CliFlags | null,
		handler: Api.CliHandler,
	): void {
		this.registeredCliCommands.push({
			id: command,
			description,
			flags,
			handler,
		});
	}

	/**
	 * Runs a registered CLI command the way the command line would.
	 * @param id - The command id, as typed
	 * @param params - Flags as typed
	 * @returns What the handler answers with
	 */
	async invokeCliCommand(
		id: string,
		params: Record<string, string> = {},
	): Promise<string> {
		const command = this.registeredCliCommands.find(
			(entry) => entry.id === id,
		);
		if (!command) {
			const known = this.registeredCliCommands
				.map((entry) => entry.id)
				.join(', ');
			throw new Error(
				`No CLI command "${id}". Registered: ${known || '(none)'}`,
			);
		}
		return command.handler(params);
	}
}

/**
 * The message the real keychain refuses a malformed ID with, word for word, so
 * a test asserting on what the user is told reads the app's own sentence.
 */
export const SECRET_ID_INVALID_MESSAGE =
	'Secret ID is invalid. Use only lowercase letters, numbers and dashes. 64 characters max.';

/**
 * Mock SecretStorage: Obsidian's keychain, the per-device store a plugin keeps
 * credentials in instead of its data.json.
 *
 * Modelled on the app's own implementation rather than on the typings alone,
 * because the plugin depends on the parts the typings leave unsaid: an ID is
 * checked against the same pattern and length, a stored value is returned as
 * stored, an unknown ID answers null rather than throwing, and every write
 * announces itself with a `changed` event, which is how the keychain page
 * learns of a secret a plugin created and how a plugin learns of one the user
 * edited there. `deleteSecret` is internal API in the real app - the keychain
 * page calls it - and is modelled because a deletion is one of the changes a
 * plugin has to survive.
 */
export class SecretStorage extends Events {
	private readonly secrets = new Map<string, string>();

	/**
	 * Whether an ID is one the keychain accepts.
	 * @param id - Candidate ID
	 */
	validateId(id: string): boolean {
		return /^[a-z0-9-]+$/.test(id) && id.length <= 64;
	}

	setSecret(id: string, secret: string): void {
		if (!this.validateId(id)) {
			throw new Error(SECRET_ID_INVALID_MESSAGE);
		}
		this.secrets.set(id, secret);
		this.trigger('changed');
	}

	getSecret(id: string): string | null {
		return this.secrets.get(id) ?? null;
	}

	listSecrets(): string[] {
		return [...this.secrets.keys()];
	}

	/**
	 * Removes a secret, as the keychain page does.
	 * @param id - The secret to remove
	 * @returns Whether there was one to remove
	 */
	deleteSecret(id: string): boolean {
		if (!this.secrets.delete(id)) {
			return false;
		}
		this.trigger('changed');
		return true;
	}
}

/**
 * Mock Bases core plugin, which holds the views plugins registered. Turned off
 * it forgets them all, and turned on again it starts with none.
 */
export class BasesCorePlugin {
	/** The views plugins registered, by view type. */
	readonly registrations = new Map<string, BasesViewRegistration>();
	private on = true;

	get enabled(): boolean {
		return this.on;
	}

	set enabled(on: boolean) {
		this.on = on;
		if (!on) {
			this.registrations.clear();
		}
	}

	// Obsidian keeps the first view of a type, and tells the user about the
	// second.
	registerView(viewId: string, registration: BasesViewRegistration): void {
		if (this.registrations.has(viewId)) {
			new Notice(`Failed to register the Bases view "${viewId}"`);
			return;
		}
		this.registrations.set(viewId, registration);
	}

	getRegistration(viewId: string): BasesViewRegistration | null {
		return this.registrations.get(viewId) ?? null;
	}
}

/**
 * Mock App class.
 */
export class App {
	vault: Vault = new Vault();
	workspace: Workspace = new Workspace();

	metadataCache: MetadataCache = new MetadataCache();
	fileManager: FileManager = new FileManager(this.vault);
	secretStorage: SecretStorage = new SecretStorage();
	/**
	 * The settings dialog, which is internal API in the real app and absent
	 * unless a test stands one up (see obsidian/settingsNavigation).
	 */
	setting?: SettingsModal;

	/** The Bases core plugin, which a test turns off. */
	readonly bases = new BasesCorePlugin();

	/** The core plugins, internal API too, of which Bases alone is here. */
	internalPlugins?: InternalPlugins = {
		getEnabledPluginById: (id) =>
			id === 'bases' && this.bases.enabled ? this.bases : null,
	};

	constructor() {
		// The workspace builds leaves, and a leaf hands its view the app.
		this.workspace.app = this;
	}

	/** What Obsidian hands a value it renders, for its hover previews. */
	renderContext: RenderContext = new RenderContext();

	/** What the app keeps in this device's local storage for the vault. */
	readonly localStorage = new Map<string, unknown>();

	loadLocalStorage = jest.fn(
		(key: string): unknown => this.localStorage.get(key) ?? null,
	);

	saveLocalStorage = jest.fn((key: string, data: unknown): void => {
		if (data === null) {
			this.localStorage.delete(key);
		} else {
			this.localStorage.set(key, data);
		}
	});
}

/**
 * Mock FileManager.
 *
 * Two methods, and the plugin cannot do without either: trashing a source
 * after a conversion, and building the wikilink a transcript timestamp is
 * written as. Both were absent, so anything that reached them from a test
 * driving the plugin threw on `undefined`.
 */
export class FileManager {
	constructor(private readonly vault: Vault) {}

	// Answers whether the file was removed. A test of a file the system trash
	// refuses makes it resolve to `false`, see `refuseTrash`.
	trashFile = jest.fn(async (file: TFile): Promise<boolean> => {
		this.vault.forget(file.path);
		return true;
	});

	// Obsidian drops the extension for a note and keeps it for anything else,
	// which is the difference between an audio embed that resolves and one
	// that silently points at nothing. Subpath and alias are appended as it
	// does.
	generateMarkdownLink = jest.fn(
		(
			file: TFile,
			_sourcePath: string,
			subpath?: string,
			alias?: string,
		): string => {
			const target = file.extension === 'md' ? file.basename : file.name;
			return `[[${target}${subpath ?? ''}${alias ? `|${alias}` : ''}]]`;
		},
	);

	// Reads the frontmatter, hands it to the callback and writes it back, as
	// Obsidian does. The YAML is read one top-level key at a time: a key the
	// callback leaves as it was keeps its lines exactly, so a test sees that
	// the other properties were not touched.
	processFrontMatter = jest.fn(
		async (
			file: TFile,
			fn: (frontmatter: Record<string, unknown>) => void,
		): Promise<void> => {
			await this.vault.process(file, (content) => {
				const info = getFrontMatterInfo(content);
				const entries = frontmatterEntries(info.frontmatter);
				const frontmatter: Record<string, unknown> = Object.fromEntries(
					[...entries].map(([key, entry]) => [key, entry.value]),
				);
				fn(frontmatter);
				const yaml = Object.entries(frontmatter)
					.map(([key, value]) => {
						const entry = entries.get(key);
						return entry && entry.value === value
							? entry.lines
							: `${key}: ${JSON.stringify(value)}`;
					})
					.join('\n');
				return `---\n${yaml}\n---\n${content.slice(info.contentStart)}`;
			});
		},
	);
}

/** One top-level key of a frontmatter block, and the lines it stands on. */
interface FrontmatterEntry {
	/** Its value: the text after the key, unquoted; a block's lines as text. */
	readonly value: unknown;
	readonly lines: string;
}

/**
 * The top-level keys of a frontmatter block, each with the lines it holds,
 * the indented lines under it included.
 * @param yaml - The block, without its fences
 */
function frontmatterEntries(yaml: string): Map<string, FrontmatterEntry> {
	const entries = new Map<string, FrontmatterEntry>();
	let key: string | null = null;
	let lines: string[] = [];
	const flush = (): void => {
		if (key === null) {
			return;
		}
		const inline = (lines[0] ?? '').slice(key.length + 1).trim();
		const value =
			lines.length > 1
				? lines.slice(1).join('\n')
				: inline.replace(/^"(.*)"$/, '$1');
		entries.set(key, { value, lines: lines.join('\n') });
	};
	for (const line of yaml === '' ? [] : yaml.split('\n')) {
		const top = /^([^\s:#][^:]*):/.exec(line);
		if (top?.[1] !== undefined) {
			flush();
			key = top[1];
			lines = [line];
		} else {
			lines.push(line);
		}
	}
	flush();
	return entries;
}

/**
 * Mock MetadataCache. Events-backed like the real one; the plugin listens for
 * `changed` and `resolved`.
 */
export class MetadataCache extends Events {
	/**
	 * The link graph Obsidian maintains: note path -> linked path -> count.
	 * The vault-wide link rewrite starts from this to find which notes to
	 * open at all, so a test that seeds no graph rewrites nothing.
	 */
	resolvedLinks: Record<string, Record<string, number>> = {};

	getFileCache = jest.fn((_file: TFile): Api.CachedMetadata | null => null);
	getFirstLinkpathDest = jest.fn(
		(_linkpath: string, _sourcePath: string): TFile | null => null,
	);
}

/** One entry in a seeded vault. */
export interface VaultSeedFile {
	path: string;
	/** Text contents, for adapter.read and cachedRead. */
	content?: string;
	/** Binary contents, for adapter.readBinary and readBinary. */
	data?: ArrayBuffer;
	mtime?: number;
	size?: number;
}

/**
 * Mock Vault.
 *
 * Every method is a jest.fn so a test can both assert on the call and override
 * the answer, and the defaults read a small in-memory store rather than
 * returning a fixed empty value. Before that, `getFileByPath` always answered
 * null and `adapter.read` always answered an empty string, which is why so
 * many tests built their own vault literal instead of using this one.
 *
 * Seed the store with {@link Vault.seed}.
 */
export class Vault extends Events {
	private readonly files = new Map<string, TFile>();
	private readonly text = new Map<string, string>();
	private readonly binary = new Map<string, ArrayBuffer>();

	adapter = {
		exists: jest.fn(
			async (path: string): Promise<boolean> =>
				this.folders.has(path) ||
				this.text.has(path) ||
				this.binary.has(path),
		),
		// Null for a path that holds nothing, as the real one answers.
		stat: jest.fn(async (path: string): Promise<Api.Stat | null> => {
			if (this.folders.has(path)) {
				return { type: 'folder', size: 0, mtime: 0, ctime: 0 };
			}
			const text = this.text.get(path);
			const size =
				this.binary.get(path)?.byteLength ??
				(text === undefined ? undefined : Buffer.byteLength(text));
			if (size === undefined) {
				return null;
			}
			const { mtime = 0, ctime = 0 } = this.files.get(path)?.stat ?? {};

			return { type: 'file', size, mtime, ctime };
		}),
		read: jest.fn(
			async (path: string): Promise<string> => this.text.get(path) ?? '',
		),
		write: jest.fn(async (path: string, data: string): Promise<void> => {
			this.text.set(path, data);
		}),
		appendBinary: jest.fn(
			async (path: string, data: ArrayBuffer): Promise<void> => {
				const existing = this.binary.get(path);
				if (!existing) {
					this.binary.set(path, data);
					return;
				}
				const merged = new Uint8Array(
					existing.byteLength + data.byteLength,
				);
				merged.set(new Uint8Array(existing), 0);
				merged.set(new Uint8Array(data), existing.byteLength);
				this.binary.set(path, merged.buffer);
			},
		),
		rename: jest.fn(
			async (oldPath: string, newPath: string): Promise<void> => {
				const moveIn = <T>(store: Map<string, T>): void => {
					if (!store.has(oldPath)) {
						return;
					}
					store.set(newPath, store.get(oldPath) as T);
					store.delete(oldPath);
				};
				moveIn(this.text);
				moveIn(this.binary);
			},
		),
		readBinary: jest.fn(
			async (path: string): Promise<ArrayBuffer> =>
				this.binary.get(path) ?? new ArrayBuffer(0),
		),
		writeBinary: jest.fn(
			async (path: string, data: ArrayBuffer): Promise<void> => {
				this.binary.set(path, data);
			},
		),
		remove: jest.fn(async (path: string): Promise<void> => {
			this.text.delete(path);
			this.binary.delete(path);
		}),
	};

	// Both refuse a path that is taken, as the real ones do ("@throws Error
	// if file already exists"), so code that creates over an existing file
	// fails here as it fails in Obsidian instead of silently overwriting.
	createBinary = jest.fn(
		async (path: string, data: ArrayBuffer): Promise<TFile> => {
			this.refuseTaken(path);
			this.binary.set(path, data);
			return this.registerFile(path, data.byteLength);
		},
	);

	create = jest.fn(async (path: string, data: string): Promise<TFile> => {
		this.refuseTaken(path);
		this.text.set(path, data);
		return this.registerFile(path, data.length);
	});

	createFolder = jest.fn(async (path: string): Promise<TFolder> => {
		if (this.folders.has(path)) {
			throw new Error('Folder already exists.');
		}
		return this.registerFolder(path);
	});

	/**
	 * Throws the error the real vault's create methods throw for a path that
	 * already holds a file, indexed or only on disk.
	 * @param path - Vault-relative path about to be created
	 */
	private refuseTaken(path: string): void {
		if (
			this.files.has(path) ||
			this.text.has(path) ||
			this.binary.has(path)
		) {
			throw new Error('File already exists.');
		}
	}

	read = jest.fn(
		async (file: TFile): Promise<string> => this.text.get(file.path) ?? '',
	);

	cachedRead = jest.fn(
		async (file: TFile): Promise<string> => this.text.get(file.path) ?? '',
	);

	readBinary = jest.fn(
		async (file: TFile): Promise<ArrayBuffer> =>
			this.binary.get(file.path) ?? new ArrayBuffer(0),
	);

	modify = jest.fn(async (file: TFile, data: string): Promise<void> => {
		this.text.set(file.path, data);
	});

	// The atomic read-modify-write Obsidian added for exactly the case a
	// plain read-then-modify gets wrong: an edit landing between the two.
	// Code that rewrites a note the user may have open uses this and nothing
	// else, so a vault without it fails every such rewrite.
	//
	// It refuses a path the vault does not hold, as the real one does.
	// Answering "" for an unknown file instead would make a rewrite aimed at
	// the wrong note report success - the rewrite of an empty string equals
	// the empty string, so nothing looks changed and nothing looks failed -
	// and would invent a file at that path for the rest of the test.
	process = jest.fn(
		async (file: TFile, fn: (data: string) => string): Promise<string> => {
			if (!this.text.has(file.path)) {
				throw new Error(
					`Vault.process: no file at ${file.path}. Seed it, or ` +
						'check the path the code under test resolved.',
				);
			}
			const next = fn(this.text.get(file.path) ?? '');
			this.text.set(file.path, next);
			return next;
		},
	);

	getFileByPath = jest.fn(
		(path: string): TFile | null => this.files.get(path) ?? null,
	);

	/**
	 * Drops a file from the index, the stores, and its folder, as trashing it
	 * does, then fires the `delete` event the real vault fires.
	 *
	 * Detaching from the folder matters: `Vault.recurseChildren` walks the
	 * tree, not the index, so a file removed from one and not the other is
	 * still listed by anything reading the tree - and re-creating the path
	 * would then give its folder two children for one file.
	 * @param path - Vault-relative path
	 */
	forget(path: string): void {
		const file = this.files.get(path);
		if (!file) {
			return;
		}
		const siblings = file.parent?.children;
		const index = siblings?.indexOf(file) ?? -1;
		if (siblings && index >= 0) {
			siblings.splice(index, 1);
		}
		this.files.delete(path);
		this.text.delete(path);
		this.binary.delete(path);
		this.trigger('delete', file);
	}

	/**
	 * Moves a file as the real vault does: a destination that is taken is
	 * refused, the TFile keeps its identity with its path and names rewritten
	 * and its folder changed, and `rename` fires with the old path.
	 *
	 * The event is the point. Code that mirrors a rename onto a companion
	 * file is driven by it, and its own move fires it again, so a vault that
	 * moved files silently could never show that second event reaching the
	 * handler that caused it.
	 * @param file - The file to move
	 * @param newPath - Vault-relative destination
	 */
	rename = jest.fn(
		async (file: TAbstractFile, newPath: string): Promise<void> => {
			const oldPath = file.path;
			if (!(file instanceof TFile) || this.files.get(oldPath) !== file) {
				throw new Error(`Vault.rename: no file at ${oldPath}.`);
			}
			if (this.files.has(newPath)) {
				throw new Error('Destination file already exists!');
			}
			for (const store of [this.text, this.binary] as Map<
				string,
				unknown
			>[]) {
				if (store.has(oldPath)) {
					store.set(newPath, store.get(oldPath));
					store.delete(oldPath);
				}
			}
			this.files.delete(oldPath);
			this.detachFromFolder(file);
			const renamed = new TFile(newPath);
			file.path = newPath;
			file.name = renamed.name;
			file.basename = renamed.basename;
			file.extension = renamed.extension;
			const parent = this.registerFolders(newPath);
			file.parent = parent;
			parent.children.push(file);
			this.files.set(newPath, file);
			this.trigger('rename', file, oldPath);
		},
	);

	/**
	 * Deletes a file for good. In the mock that is what trashing does too -
	 * the difference between the two lives in the user's trash, which the
	 * mock does not model - so a test tells them apart by which was called.
	 * @param file - The file to delete
	 */
	delete = jest.fn(async (file: TAbstractFile): Promise<void> => {
		this.forget(file.path);
	});

	/**
	 * Takes a file out of the folder holding it, so a move can file it under
	 * its new folder without the old one still listing it.
	 * @param file - The file leaving its folder
	 */
	private detachFromFolder(file: TFile): void {
		const siblings = file.parent?.children ?? [];
		const index = siblings.indexOf(file);
		if (index >= 0) {
			siblings.splice(index, 1);
		}
	}

	// A folder is found by its path as well as a file is, as in Obsidian.
	getAbstractFileByPath = jest.fn(
		(path: string): TAbstractFile | null =>
			this.files.get(path) ?? this.folders.get(path) ?? null,
	);

	getResourcePath = jest.fn(
		(file: TFile): string => `app://vault/${file.path}`,
	);

	getRoot = jest.fn((): TFolder => this.root);

	/**
	 * The vault's folder tree, grown as files are seeded so
	 * `Vault.recurseChildren` walks the same structure the paths describe.
	 * Obsidian's own root is a TFolder with an empty path.
	 */
	private readonly root = new TFolder('');

	/** Every folder in the tree, by path, so a seed reuses what exists. */
	private readonly folders = new Map<string, TFolder>();

	getFiles = jest.fn((): TFile[] => [...this.files.values()]);

	/**
	 * Fills the vault so its readers answer consistently: a seeded file is
	 * found by path, exists, and reads back what it was given.
	 * @param files - Files to place in the vault
	 * @returns The TFile objects created, in the order seeded
	 */
	seed(files: VaultSeedFile[]): TFile[] {
		return files.map((entry) => {
			if (entry.content !== undefined) {
				this.text.set(entry.path, entry.content);
			}
			if (entry.data !== undefined) {
				this.binary.set(entry.path, entry.data);
			}
			const size =
				entry.size ??
				entry.data?.byteLength ??
				entry.content?.length ??
				0;
			return this.registerFile(entry.path, size, entry.mtime ?? 0);
		});
	}

	/**
	 * Adds a path to the file index, reusing the TFile if it is already known
	 * so identity survives a rewrite.
	 * @param path - Vault-relative path
	 * @param size - Byte size to report through stat
	 * @param mtime - Modification time to report through stat
	 * @returns The indexed file
	 */
	private registerFile(path: string, size: number, mtime = 0): TFile {
		const existing = this.files.get(path);
		const file = existing ?? new TFile(path);
		file.stat = { size, mtime, ctime: mtime };
		if (!existing) {
			const parent = this.registerFolders(path);
			file.parent = parent;
			parent.children.push(file);
		}
		this.files.set(path, file);
		return file;
	}

	/**
	 * Creates the folders a path lives in, reusing any that already exist.
	 * @param filePath - Vault-relative path of the file being indexed
	 * @returns The folder directly holding the file
	 */
	private registerFolders(filePath: string): TFolder {
		return this.registerFolder(filePath.split('/').slice(0, -1).join('/'));
	}

	/**
	 * Creates a folder and the ones above it, reusing any that already exist.
	 * @param folderPath - Vault-relative path, empty for the root
	 * @returns The folder
	 */
	private registerFolder(folderPath: string): TFolder {
		const segments = folderPath.split('/').filter(Boolean);
		let parent = this.root;
		let prefix = '';

		for (const segment of segments) {
			prefix = prefix === '' ? segment : `${prefix}/${segment}`;
			const known = this.folders.get(prefix);
			if (known) {
				parent = known;
				continue;
			}

			const folder = new TFolder(prefix);
			folder.parent = parent;
			parent.children.push(folder);
			this.folders.set(prefix, folder);
			parent = folder;
		}

		return parent;
	}

	static recurseChildren(
		root: TFolder,
		callback: (file: TAbstractFile) => void,
	): void {
		const walk = (folder: TFolder): void => {
			for (const child of folder.children) {
				callback(child);
				if (child instanceof TFolder) {
					walk(child);
				}
			}
		};
		callback(root);
		walk(root);
	}
}

/** The generic call a jest.fn cannot carry, with the spy still reachable. */
interface GenericViewLookup extends jest.MockInstance<
	unknown,
	[Api.Constructor<unknown>]
> {
	<T extends Component>(type: Api.Constructor<T>): T | null;
}

/** A debouncer a test can read the calls of. */
type RecordedDebouncer = Debouncer<[], Promise<void>> &
	jest.MockInstance<RecordedDebouncer, []>;

/**
 * A debouncer over nothing: a call is recorded, and there is never one pending.
 * @returns The debouncer, itself a spy
 */
function recordedDebouncer(): RecordedDebouncer {
	const debouncer = Object.assign(
		jest.fn(() => debouncer),
		{
			cancel: jest.fn(() => debouncer),
			run: jest.fn(() => undefined),
		},
	) as unknown as RecordedDebouncer;
	return debouncer;
}

/**
 * Mock Workspace. Events-backed like the real one, so `window-open`,
 * `window-close`, and `active-leaf-change` can be delivered to whatever
 * registered for them.
 */
export class Workspace extends Events {
	/**
	 * Its own, as in the app's typings: an event the plugin declares on
	 * `Workspace` would otherwise hide the inherited method.
	 */
	override on(name: string, callback: EventCallback): EventRef {
		return super.on(name, callback);
	}

	private activeView: unknown = null;
	private activeFile: TFile | null = null;

	getActiveViewOfType = jest.fn(
		() => this.activeView,
	) as unknown as GenericViewLookup;

	// The file every file-action command resolves itself against: the palette
	// entries are checkCallbacks over whatever is open, so a workspace that
	// cannot report one leaves every one of them permanently unavailable.
	getActiveFile = jest.fn((): TFile | null => this.activeFile);

	layoutReady = true;

	onLayoutReady = jest.fn((callback: () => void): void => {
		// The mock workspace is always "ready"
		callback();
	});

	getLeavesOfType = jest.fn((_type: string): WorkspaceLeaf[] => []);

	/** The leaf getLeaf hands out, so a test can read what was opened in it. */
	readonly leaf = {
		openFile: jest.fn((_file: TFile) => Promise.resolve()),
	};

	getLeaf = jest.fn((_newLeaf?: unknown) => this.leaf);

	/** Obsidian's debounced layout save, recorded rather than run. */
	requestSaveLayout = recordedDebouncer();

	iterateAllLeaves = jest.fn(
		(_callback: (leaf: WorkspaceLeaf) => void): void => {
			// No leaves unless a test seeds them
		},
	);

	ensureSideLeaf = jest.fn(
		async (
			type: string,
			_side: Api.Side,
			options: { active?: boolean; reveal?: boolean } = {},
		): Promise<WorkspaceLeaf> => {
			const leaf = new WorkspaceLeaf(this.app);
			await leaf.setViewState({
				type,
				...(options.active === undefined
					? {}
					: { active: options.active }),
			});
			return leaf;
		},
	);

	/** The app this workspace belongs to, set by the mock App. */
	app: App | null = null;

	/**
	 * Sets what getActiveViewOfType answers with.
	 * @param view - View to report as active, or null for none
	 */
	seedActiveView(view: unknown): void {
		this.activeView = view;
	}

	/**
	 * Sets what getActiveFile answers with.
	 * @param file - File to report as open, or null for none
	 */
	seedActiveFile(file: TFile | null): void {
		this.activeFile = file;
	}
}

/**
 * Mock Notice: a jest.fn-backed constructor so tests can assert on
 * `jest.mocked(Notice).mock.calls` without re-mocking the module.
 * The global clearMocks option resets the calls between tests.
 */
export const Notice = jest.fn(raiseNotice) as unknown as NoticeClass;

/** The class as code under test constructs it, and the spy it is. */
interface NoticeClass extends jest.MockInstance<
	Notice,
	[message: string | DocumentFragment, duration?: number]
> {
	new (message: string | DocumentFragment, duration?: number): Notice;
	readonly prototype: Notice;
}

/** Records what the notice was raised with, as its constructor. */
function raiseNotice(
	this: Notice,
	message: string | DocumentFragment,
	timeout?: number,
): void {
	this.initialMessage = message;
	this.message = message;
	this.timeout = timeout;

	// The progress notices rewrite themselves in place, so setMessage has to
	// keep the latest text where a test can read it.
	this.setMessage = jest.fn((next: string | DocumentFragment) => {
		this.message = next;
		return this;
	});
	this.hide = jest.fn();

	// As in the app, whose buttons take the notice down before they answer.
	this.buttons = [];
	this.addButton = jest.fn((label: string, callback: () => void) => {
		this.buttons.push({
			label,
			press: () => {
				this.hide();
				callback();
			},
		});
		return this;
	});

	noticeInstances.push(this);
}

/**
 * A Notice the code under test raised. An interface, as in the published
 * typings, so that a member the source declares on it merges here too.
 */
export interface Notice {
	/** What the notice was raised with, before any setMessage. */
	initialMessage: string | DocumentFragment;
	/** What the notice currently reads, after any setMessage. */
	message: string | DocumentFragment;
	timeout: number | undefined;
	setMessage: jest.Mock<Notice, [string | DocumentFragment]>;
	hide: jest.Mock<void, []>;
	/**
	 * Not in the published typings: the app's own button in a notice. A method,
	 * so that the declaration in the source merges with it; a jest.fn, too.
	 */
	addButton(label: string, callback: () => void): this;
	/** The buttons added with addButton, in order. */
	buttons: { label: string; press: () => void }[];
}

/**
 * The text of a notice, whether it was raised with a string or a fragment.
 * @param notice - A recorded notice
 * @returns Its current message as plain text
 */
export function noticeText(notice: Notice): string {
	return asText(notice.message);
}

/**
 * The text of every notice raised so far, in order.
 *
 * Reading `Notice.mock.calls` directly gives `string | DocumentFragment`, which
 * a test then has to stringify - and stringifying a fragment yields
 * "[object DocumentFragment]" rather than its text.
 * @returns One string per notice
 */
export function noticeMessages(): string[] {
	return noticeInstances.map(noticeInitialText);
}

/**
 * The text a notice was first raised with, before any in-place update.
 * @param notice - A recorded notice
 * @returns Its original message as plain text
 */
export function noticeInitialText(notice: Notice): string {
	return asText(notice.initialMessage);
}

/**
 * Reads a notice message that may be a string or a fragment.
 * @param message - The message to read
 * @returns Its plain text
 */
function asText(message: string | DocumentFragment): string {
	return typeof message === 'string' ? message : (message.textContent ?? '');
}

/**
 * Every Notice raised so far, newest last.
 *
 * `Notice` is a jest.fn, so the constructor arguments are already in
 * `mock.calls`; this is for the notices that are updated after they are shown,
 * where the final message is the interesting one.
 */
export const noticeInstances: Notice[] = [];

// Cleared per test from tests/setupAfterEnv.ts: this module is loaded by
// setupFiles, which runs before the test framework exists.

/**
 * Every Menu built so far, newest last.
 *
 * A menu is usually constructed inside the code under test and shown straight
 * away, so a test has no reference to assert against. Cleared per test from
 * tests/setupAfterEnv.ts.
 */
export const menuInstances: Menu[] = [];

/**
 * Mock MenuItem. Builder methods are chainable like the real API, and unlike
 * the real API they keep what they were given: the previous mock threw the
 * click handler away, so no test could invoke a context-menu entry through the
 * shared mock and every menu test had to shadow the whole obsidian module.
 */
export class MenuItem {
	title = '';
	icon = '';
	section = '';
	checked = false;
	disabled = false;
	/** The handler registered through onClick, if any. */
	clickHandler: ((event?: MouseEvent | KeyboardEvent) => void) | null = null;

	setTitle(title: string | DocumentFragment): this {
		this.title =
			typeof title === 'string' ? title : (title.textContent ?? '');
		return this;
	}
	setIcon(icon: string | null): this {
		this.icon = icon ?? '';
		return this;
	}
	setChecked(checked: boolean | null): this {
		this.checked = checked ?? false;
		return this;
	}
	setSection(section: string): this {
		this.section = section;
		return this;
	}
	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		return this;
	}
	onClick(callback: (event?: MouseEvent | KeyboardEvent) => void): this {
		this.clickHandler = callback;
		return this;
	}

	/**
	 * Invokes the registered handler, the way a user picking the entry would.
	 * @param event - Event handed to the handler
	 */
	click(event?: MouseEvent | KeyboardEvent): void {
		if (this.disabled) {
			throw new Error(`Menu item "${this.title}" is disabled`);
		}
		if (!this.clickHandler) {
			throw new Error(`Menu item "${this.title}" has no click handler`);
		}
		this.clickHandler(event);
	}
}

/**
 * Mock Menu. Builds real MenuItem objects and keeps them, so a test can read
 * the menu a component produced and pick an entry from it.
 */
export class Menu {
	constructor() {
		menuInstances.push(this);
	}

	/** Items added so far, in order. */
	readonly items: MenuItem[] = [];
	/** Where separators fall, as indices into {@link items}. */
	readonly separatorsAfter: number[] = [];
	shown = false;

	addItem(callback: (item: MenuItem) => void): this {
		const item = new MenuItem();
		callback(item);
		this.items.push(item);
		return this;
	}
	addSeparator(): this {
		this.separatorsAfter.push(this.items.length - 1);
		return this;
	}

	/** The event the menu was opened from, when it was opened from one. */
	shownAtEvent: MouseEvent | null = null;
	/** Where the menu was opened, when it was opened at a position. */
	shownAtPosition: { x: number; y: number } | null = null;

	// Plain methods rather than instance spies: a test watching every menu the
	// code opens does it with spyOn(Menu.prototype, ...), which an instance
	// property would hide. What was opened where is recorded on the instance
	// instead, which reads better than digging through mock.calls anyway.
	showAtMouseEvent(event: MouseEvent): this {
		this.shown = true;
		this.shownAtEvent = event;
		return this;
	}
	showAtPosition(position: { x: number; y: number }, _doc?: Document): this {
		this.shown = true;
		this.shownAtPosition = position;
		return this;
	}

	/**
	 * Finds an entry by its title.
	 * @param title - Exact title set through setTitle
	 * @returns The item, or undefined when the menu has no such entry
	 */
	item(title: string): MenuItem | undefined {
		return this.items.find((entry) => entry.title === title);
	}

	/**
	 * Picks an entry by title, failing loudly when it is missing so the error
	 * names the menu instead of surfacing as "cannot read property of
	 * undefined".
	 * @param title - Exact title set through setTitle
	 */
	click(title: string): void {
		const item = this.item(title);
		if (!item) {
			const available = this.items.map((entry) => entry.title).join(', ');
			throw new Error(
				`Menu has no item "${title}". Available: ${available || '(none)'}`,
			);
		}
		item.click();
	}
}

/**
 * Mock WorkspaceLeaf: holds the view state it was given, the way a sidebar
 * tab the plugin opened would.
 */
export class WorkspaceLeaf {
	/** The view this leaf shows; an empty one until a test puts its own there. */
	view: ItemView;
	/** The last state set on the leaf. */
	viewState: { type: string; active?: boolean } | null = null;
	/** Whether the leaf is a tab whose view waits to be built until shown. */
	readonly isDeferred: boolean = false;

	constructor(readonly app: App | null = null) {
		this.view = new EmptyView(this);
	}

	/** The window the leaf is in: the main one, as no test double is popped out. */
	getContainer(): { win: Window; doc: Document } {
		return { win: window, doc: document };
	}

	setViewState = jest.fn(
		(state: { type: string; active?: boolean }): Promise<void> => {
			this.viewState = state;
			return Promise.resolve();
		},
	);
}

/**
 * Mock ItemView: a Component over a leaf, with the container Obsidian gives a
 * view and its content element, and the header actions it adds recorded so a
 * test can click them.
 */
export abstract class ItemView extends Component {
	app: App;
	containerEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);
	contentEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);
	/** Header actions added through addAction, in order. */
	readonly actions: { icon: string; title: string; el: HTMLElement }[] = [];

	constructor(readonly leaf: WorkspaceLeaf) {
		super();
		this.app = leaf.app ?? new App();
		this.containerEl.appendChild(this.contentEl);
	}

	abstract getViewType(): string;
	abstract getDisplayText(): string;

	getIcon(): string {
		return '';
	}

	protected onOpen(): Promise<void> {
		return Promise.resolve();
	}

	protected onClose(): Promise<void> {
		return Promise.resolve();
	}

	getState(): Record<string, unknown> {
		return {};
	}

	setState(_state: unknown, _result: unknown): Promise<void> {
		return Promise.resolve();
	}

	addAction(
		icon: string,
		title: string,
		callback: (event: MouseEvent) => unknown,
	): HTMLElement {
		const el = addObsidianDomExtensions(document.createElement('a'));
		el.setAttribute('aria-label', title);
		el.setAttribute('data-icon', icon);
		el.addEventListener('click', (event) => {
			callback(event);
		});
		this.actions.push({ icon, title, el });
		return el;
	}

	onPaneMenu(_menu: Menu, _source: string): void {
		// Obsidian adds its own pane entries here; none matter to a test
	}
}

/** What Obsidian hands a value it renders. */
export class RenderContext {
	hoverPopover: Api.HoverPopover | null = null;
}

/** A property of a file as Bases names it, such as `file.ctime`. */
export type BasesPropertyId = Api.BasesPropertyId;
export type BasesSortConfig = Api.BasesSortConfig;
export type BasesConfigFile = Api.BasesConfigFile;
export type BasesConfigFileView = Api.BasesConfigFileView;

/** Mock Value: a property's value, which reads and renders as its text. */
export class Value {
	constructor(private readonly text = '') {}

	toString(): string {
		return this.text;
	}

	isTruthy(): boolean {
		return this.text !== '';
	}

	renderTo(el: HTMLElement, _ctx: RenderContext): void {
		el.append(this.text);
	}
}

/** Mock NullValue: the value of a property a file does not have. */
export class NullValue extends Value {
	static readonly value = new NullValue();
}

/** Mock BasesEntry: a file and the values of the properties it has. */
export class BasesEntry {
	constructor(
		public file: TFile = new TFile(''),
		private readonly values: Partial<Record<BasesPropertyId, string>> = {},
	) {}

	getValue(propertyId: BasesPropertyId): Value | null {
		const text = this.values[propertyId];
		return text === undefined ? null : new Value(text);
	}
}

/**
 * Mock BasesEntryGroup: entries sharing a value. The key is absent in a base
 * without grouping, and the null value for the entries without one.
 */
export class BasesEntryGroup {
	constructor(
		public entries: BasesEntry[] = [],
		public key?: Value,
	) {}

	hasKey(): boolean {
		return this.key !== undefined && this.key !== NullValue.value;
	}
}

/** Mock BasesQueryResult: what a query answered, in its groups. */
export class BasesQueryResult {
	constructor(readonly groupedData: BasesEntryGroup[] = []) {}

	get data(): BasesEntry[] {
		return this.groupedData.flatMap((group) => group.entries);
	}
}

/**
 * Mock BasesViewConfig: a view's name and the properties picked for it. As in
 * Obsidian, a view whose properties nobody picked answers with the name, and
 * an empty list means that the user hid them all.
 */
export class BasesViewConfig {
	constructor(
		public name = '',
		private readonly order: BasesPropertyId[] = ['file.name'],
		private readonly displayNames: Partial<
			Record<BasesPropertyId, string>
		> = {},
	) {}

	getOrder(): BasesPropertyId[] {
		return this.order;
	}

	getDisplayName(propertyId: BasesPropertyId): string {
		return this.displayNames[propertyId] ?? propertyId;
	}
}

/** Mock QueryController: the open base, which owns the view it shows. */
export class QueryController extends Component {
	constructor(readonly app: App = new App()) {
		super();
	}
}

/**
 * Mock BasesView: what a plugin's view extends. Obsidian sets the config and
 * the data before each call of onDataUpdated.
 */
export abstract class BasesView extends Component {
	abstract type: string;
	app: App;
	config: BasesViewConfig = new BasesViewConfig();
	data: BasesQueryResult = new BasesQueryResult();

	constructor(controller: QueryController) {
		super();
		this.app = controller.app;
	}

	abstract onDataUpdated(): void;
}

/** Builds a view into the element Bases gives it. */
export type BasesViewFactory = (
	controller: QueryController,
	containerEl: HTMLElement,
) => BasesView;

/** What a plugin registers a view with. */
export interface BasesViewRegistration {
	name: string;
	icon: string;
	factory: BasesViewFactory;
}

/** The view Obsidian gives a leaf that shows nothing. */
class EmptyView extends ItemView {
	getViewType(): string {
		return 'empty';
	}

	getDisplayText(): string {
		return '';
	}
}

/**
 * Mock MarkdownRenderChild bound to a container element.
 */
export class MarkdownRenderChild extends Component {
	containerEl: HTMLElement;

	constructor(containerEl: HTMLElement) {
		super();
		this.containerEl = containerEl;
	}
}

/**
 * Mock MarkdownRenderer. Obsidian's Markdown parser is not modelled, and
 * asserting on the HTML it would produce would be asserting on Obsidian rather
 * than on the plugin. What a caller owns is the source it hands over, the
 * element it renders into, and the component the rendered children are
 * attached to, so the mock writes the source into the element as text and
 * registers a child on the component. A dialog that forgets to unload that
 * component therefore leaves an observably loaded child behind.
 */
export const MarkdownRenderer = {
	render: jest.fn(
		async (
			_app: App,
			markdown: string,
			el: HTMLElement,
			_sourcePath: string,
			component: Component,
		): Promise<void> => {
			const rendered = addObsidianDomExtensions(
				document.createElement('div'),
			);
			rendered.setText(markdown);
			el.appendChild(rendered);
			component.addChild(new MarkdownRenderChild(rendered));
		},
	),
};

/**
 * Every dialog opened since the last test, in the order they were opened.
 *
 * A test driving a command cannot construct the dialog the command opened, and
 * reaching it through the constructor mock only works for a suite that
 * replaced the class. Recording the instances lets a test read what the user
 * would be looking at. Cleared in tests/setupAfterEnv.ts.
 */
export const modalInstances: Modal[] = [];

/** A modifier a hotkey names, as Obsidian spells it. */
export type Modifier = 'Mod' | 'Ctrl' | 'Meta' | 'Shift' | 'Alt';

/** What a keymap listener is told about the keys that reached it. */
export interface KeymapContext {
	modifiers: string | null;
	key: string | null;
	vkey: string;
}

/** Mock Keymap: how a click asks for a new tab, split or window. */
export class Keymap {
	static isModEvent(
		evt?: MouseEvent | TouchEvent | KeyboardEvent | PointerEvent | null,
	): PaneType | boolean {
		if (!evt) {
			return false;
		}
		// Mod is Ctrl, as on Windows and Linux.
		if (evt.ctrlKey) {
			if (evt.altKey) {
				return evt.shiftKey ? 'window' : 'split';
			}
			return 'tab';
		}
		return 'button' in evt && evt.button === 1 ? 'tab' : false;
	}
}

/** Where Obsidian opens a leaf it was asked to make. */
export type PaneType = Api.PaneType;

/** A listener registered on a scope; returning false prevents the default. */
export type KeymapEventListener = (
	evt: KeyboardEvent,
	ctx: KeymapContext,
) => unknown;

/** The handle {@link Scope.register} returns, for {@link Scope.unregister}. */
export interface KeymapEventHandler {
	scope: Scope;
	modifiers: string | null;
	key: string | null;
}

/** One registration, with what it answers to. */
interface ScopeEntry {
	handler: KeymapEventHandler;
	modifiers: Modifier[] | null;
	func: KeymapEventListener;
}

/**
 * Mock Scope: the keymap scope a modal makes active while it is open.
 *
 * Obsidian's keymap hears every keydown and hands it to the active scope,
 * which runs the first listener whose key and modifiers match, or defers to
 * its parent when none does; a listener that returns false has the default
 * prevented. {@link Scope.handleKey} is that step, and the mock Modal calls it
 * for keydowns inside the dialog while it is open. A key matches regardless
 * of case, and `Mod` is Ctrl, as on Windows and Linux. A listener receives
 * the event as it is, IME composition included: whether Obsidian's keymap
 * filters composition keystrokes is not part of its documented API, so the
 * double leaves that to the listener.
 */
export class Scope {
	private readonly entries: ScopeEntry[] = [];

	constructor(private readonly parent?: Scope) {}

	register(
		modifiers: Modifier[] | null,
		key: string | null,
		func: KeymapEventListener,
	): KeymapEventHandler {
		const handler: KeymapEventHandler = {
			scope: this,
			modifiers: modifiers === null ? null : modifiers.join(','),
			key,
		};
		this.entries.push({ handler, modifiers, func });
		return handler;
	}

	unregister(handler: KeymapEventHandler): void {
		const index = this.entries.findIndex(
			(entry) => entry.handler === handler,
		);
		if (index >= 0) {
			this.entries.splice(index, 1);
		}
	}

	/**
	 * Mock-only: what the keymap does with a keydown while this scope is
	 * active. Runs the first matching listener, or the parent's, and
	 * prevents the default when the listener returns false.
	 * @param evt - The keydown
	 * @returns Whether a listener of this scope or a parent answered it
	 */
	handleKey(evt: KeyboardEvent): boolean {
		const entry = this.entries.find((candidate) =>
			Scope.matches(candidate, evt),
		);
		if (!entry) {
			return this.parent?.handleKey(evt) ?? false;
		}
		const result = entry.func(evt, {
			modifiers: entry.handler.modifiers,
			key: entry.handler.key,
			vkey: evt.key,
		});
		if (result === false) {
			evt.preventDefault();
		}
		return true;
	}

	/** Whether a registration answers to a keydown. */
	private static matches(entry: ScopeEntry, evt: KeyboardEvent): boolean {
		const { key } = entry.handler;
		if (key !== null && key.toLowerCase() !== evt.key.toLowerCase()) {
			return false;
		}
		if (entry.modifiers === null) {
			return true;
		}
		const wanted = new Set<Modifier>(
			entry.modifiers.map((modifier) =>
				modifier === 'Mod' ? 'Ctrl' : modifier,
			),
		);
		const pressed: [Modifier, boolean][] = [
			['Ctrl', evt.ctrlKey],
			['Meta', evt.metaKey],
			['Shift', evt.shiftKey],
			['Alt', evt.altKey],
		];
		return pressed.every(
			([modifier, down]) => wanted.has(modifier) === down,
		);
	}
}

export class Modal {
	app: App;
	contentEl: HTMLElement;

	/**
	 * The keymap scope that is active while the dialog is open, as in
	 * Obsidian. Keydowns inside the dialog reach it from open() to close().
	 */
	scope: Scope = new Scope();

	/** Routes keydowns to {@link scope} while the dialog is open. */
	private readonly routeKeys = (evt: KeyboardEvent): void => {
		this.scope.handleKey(evt);
	};

	/**
	 * The dialog's own element, holding the title and the body the way
	 * Obsidian nests them. A frame that pins a title or a footer classes this
	 * element and puts the footer beside the body under it, so the mock has to
	 * carry the same three elements rather than two loose ones.
	 */
	modalEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);

	titleEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);

	constructor(app: App) {
		this.app = app;
		this.contentEl = addObsidianDomExtensions(
			document.createElement('div'),
		);
		this.modalEl.addClass('modal');
		this.titleEl.addClass('modal-title');
		this.contentEl.addClass('modal-content');
		this.modalEl.appendChild(this.titleEl);
		this.modalEl.appendChild(this.contentEl);
	}

	// Prototype methods, not instance spies: a test that wants to watch these
	// spies the instance (or the prototype, to catch a modal it never sees),
	// and an instance-level jest.fn would put neither within reach of spyOn.
	open(): void {
		modalInstances.push(this);
		// Mirrors Obsidian: an open dialog's scope is the active one. Obsidian
		// hears keys on the window; the mock hears them on the dialog, in the
		// capture phase, so every keydown inside it reaches the scope.
		this.modalEl.addEventListener('keydown', this.routeKeys, true);
		// Mirrors Obsidian: opening renders the modal contents
		this.onOpen();
	}

	close(): void {
		this.modalEl.removeEventListener('keydown', this.routeKeys, true);
		// Mirrors Obsidian: closing tears the contents down
		this.onClose();
	}

	setTitle(title: string): this {
		this.titleEl.setText(title);
		return this;
	}

	setContent(content: string | DocumentFragment): this {
		this.contentEl.empty();
		if (typeof content === 'string') {
			this.contentEl.setText(content);
		} else {
			this.contentEl.appendChild(content);
		}
		return this;
	}

	onOpen(): void {
		// Mock implementation
	}

	onClose(): void {
		// Mock implementation
	}
}

/** One item a fuzzy search matched, as Obsidian hands it to a renderer. */
export interface FuzzyMatch<T> {
	item: T;
	match: { score: number; matches: number[][] };
}

/**
 * Mock FuzzySuggestModal. Obsidian's own fuzzy ranking is not modelled: what
 * a plugin owns is which items it offers, how each is named, what it draws
 * for a row, and what choosing one does, so the query filter here is a plain
 * case-insensitive substring test over the item text the plugin supplies.
 *
 * The surface is Obsidian's own, so a test drives the dialog the way the
 * dialog is really driven: `getSuggestions` for a keystroke and
 * `onChooseSuggestion` for a pick. Rendering happens inside getSuggestions
 * rather than in a separate pass, which is the one shortcut taken here, so a
 * test that types can read what the rows say.
 */
export abstract class FuzzySuggestModal<T> extends Modal {
	inputEl: HTMLInputElement = document.createElement('input');

	resultContainerEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);

	emptyStateText = 'No results found.';

	abstract getItems(): T[];

	abstract getItemText(item: T): string;

	abstract onChooseItem(item: T, evt: MouseEvent | KeyboardEvent): void;

	renderSuggestion(_match: FuzzyMatch<T>, _el: HTMLElement): void {
		// Obsidian draws the item text by default; a plugin overrides this.
	}

	setPlaceholder(placeholder: string): void {
		this.inputEl.placeholder = placeholder;
	}

	override open(): void {
		super.open();
		this.getSuggestions('');
	}

	getSuggestions(query: string): FuzzyMatch<T>[] {
		const needle = query.toLowerCase();
		const matches = this.getItems()
			.filter((item) =>
				this.getItemText(item).toLowerCase().includes(needle),
			)
			.map((item) => ({ item, match: { score: 0, matches: [] } }));
		this.resultContainerEl.empty();
		for (const match of matches) {
			this.renderSuggestion(match, this.resultContainerEl.createDiv());
		}
		return matches;
	}

	onChooseSuggestion(match: FuzzyMatch<T>, evt: MouseEvent | KeyboardEvent) {
		this.onChooseItem(match.item, evt);
	}
}

/**
 * Mock ButtonComponent class.
 */
export class ButtonComponent {
	buttonEl: HTMLButtonElement = addObsidianDomExtensions(
		document.createElement('button'),
	);

	/**
	 * @param containerEl - Where the button goes, as in Obsidian; optional
	 *   here because the mock Setting places the buttons it builds itself
	 */
	constructor(containerEl?: HTMLElement) {
		containerEl?.appendChild(this.buttonEl);
	}

	setClass(cls: string): this {
		this.buttonEl.classList.add(cls);
		return this;
	}

	setButtonText(text: string): this {
		this.buttonEl.textContent = text;
		return this;
	}

	setCta(): this {
		// Mirrors Obsidian, which marks the primary button with mod-cta; tests
		// locate the primary action by that class.
		this.buttonEl.classList.add('mod-cta');
		return this;
	}

	setWarning(): this {
		this.buttonEl.classList.add('mod-warning');
		return this;
	}

	setDestructive(): this {
		// obsidian.d.ts does not say which class this applies. The mock reuses
		// the one setWarning() applies, so a test can still find a destructive
		// button in the DOM; a test telling the two methods apart watches the
		// calls instead.
		this.buttonEl.classList.add('mod-warning');
		return this;
	}

	setTooltip(tooltip: string): this {
		this.buttonEl.setAttribute('aria-label', tooltip);
		return this;
	}

	setIcon(icon: string): this {
		this.buttonEl.setAttribute('data-icon', icon);
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.buttonEl.disabled = disabled;
		return this;
	}

	onClick(callback: (evt: MouseEvent) => unknown): this {
		// Clicking buttonEl triggers the handler with the click, as in Obsidian
		this.buttonEl.addEventListener('click', (evt) => {
			callback(evt);
		});
		return this;
	}
}

/**
 * Mock ConfirmationButton: a button in a {@link ConfirmationModal}'s row.
 * Clicking it closes the modal once the handler resolves, unless the handler
 * returns a truthy value, as in Obsidian.
 */
export class ConfirmationButton extends ButtonComponent {
	handler: ((evt: MouseEvent) => unknown) | null = null;

	override onClick(handler: (evt: MouseEvent) => unknown): this {
		this.handler = handler;
		return this;
	}

	setInitialFocus(): this {
		return this;
	}

	setSecondary(): this {
		return this;
	}

	setCancel(): this {
		return this;
	}
}

/**
 * Mock ConfirmationModal: Obsidian's confirm dialog. The buttons go into
 * `buttonContainerEl`, which sits under the body as Obsidian lays it out.
 */
export class ConfirmationModal extends Modal {
	buttonContainerEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);

	constructor(app: App) {
		super(app);
		this.buttonContainerEl.addClass('modal-button-container');
		this.modalEl.appendChild(this.buttonContainerEl);
	}

	addClass(cls: string): this {
		this.modalEl.addClass(cls);
		return this;
	}

	addCheckbox(_label: string, _cb: (value: boolean) => unknown): this {
		return this;
	}

	addButton(cb: (btn: ConfirmationButton) => unknown): this {
		const button = new ConfirmationButton();
		cb(button);
		this.buttonContainerEl.appendChild(button.buttonEl);
		button.buttonEl.addEventListener('click', (evt) => {
			void Promise.resolve(button.handler?.(evt)).then((keepOpen) => {
				if (!keepOpen) {
					this.close();
				}
			});
		});
		return this;
	}

	addCancelButton(text = 'Cancel'): this {
		return this.addButton((button) =>
			button.setButtonText(text).setCancel(),
		);
	}
}

/**
 * Mock Setting class.
 */
export class Setting {
	settingEl: HTMLElement;
	nameEl: HTMLElement;
	descEl: HTMLElement;
	controlEl: HTMLElement;

	constructor(containerEl: HTMLElement) {
		// Mirrors Obsidian: the setting row is attached to the container
		// so tests can locate rendered controls through the DOM
		this.settingEl = addObsidianDomExtensions(
			document.createElement('div'),
		);
		this.settingEl.classList.add('setting-item');
		this.nameEl = addObsidianDomExtensions(document.createElement('div'));
		this.nameEl.classList.add('setting-item-name');
		this.descEl = addObsidianDomExtensions(document.createElement('div'));
		this.descEl.classList.add('setting-item-description');
		this.controlEl = addObsidianDomExtensions(
			document.createElement('div'),
		);
		this.controlEl.classList.add('setting-item-control');
		this.settingEl.appendChild(this.nameEl);
		this.settingEl.appendChild(this.descEl);
		this.settingEl.appendChild(this.controlEl);
		containerEl.appendChild(this.settingEl);
	}

	setName(name: string | DocumentFragment): this {
		this.nameEl.replaceChildren(name);
		return this;
	}

	/**
	 * Obsidian's own setDesc, which takes either plain text or a fragment - the
	 * latter is how a description carries a link. Mirrored here so a fragment
	 * lands as nodes rather than as "[object DocumentFragment]".
	 * @param desc - The description text, or the nodes making it up
	 */
	setDesc(desc: string | DocumentFragment): this {
		this.descEl.textContent = '';
		if (typeof desc === 'string') {
			this.descEl.textContent = desc;
		} else {
			this.descEl.appendChild(desc);
		}
		return this;
	}

	setHeading(): this {
		// Obsidian's own heading row class, so a test can tell a heading from
		// a row with a value.
		this.settingEl.classList.add('setting-item-heading');
		return this;
	}

	/**
	 * Obsidian's own clear(): drops the row's controls and the components
	 * bound to them, leaving the name and description elements alone. The
	 * framework calls this before it renders a row it already built again.
	 */
	clear(): this {
		this.controlEl.empty();
		this.components = [];
		return this;
	}

	/** Components created by the add* methods, in creation order. */
	components: Array<
		| TextComponent
		| TextAreaComponent
		| SearchComponent
		| ExtraButtonComponent
		| ToggleComponent
		| DropdownComponent
		| SliderComponent
		| ButtonComponent
	> = [];

	private addComponent<
		T extends
			| TextComponent
			| TextAreaComponent
			| SearchComponent
			| ExtraButtonComponent
			| ToggleComponent
			| DropdownComponent
			| SliderComponent
			| ButtonComponent,
	>(component: T, callback: (component: T) => void): this {
		this.components.push(component);
		// Attach the component's element like Obsidian does, so DOM
		// queries and clicks reach it
		const el =
			(component as { buttonEl?: HTMLElement }).buttonEl ??
			(component as { extraSettingsEl?: HTMLElement }).extraSettingsEl ??
			(component as { inputEl?: HTMLElement }).inputEl ??
			(component as { selectEl?: HTMLElement }).selectEl ??
			(component as { toggleEl?: HTMLElement }).toggleEl ??
			(component as { sliderEl?: HTMLElement }).sliderEl;
		if (el) {
			this.controlEl.appendChild(el);
		}
		callback(component);
		return this;
	}

	addText(callback: (text: TextComponent) => void): this {
		return this.addComponent(new TextComponent(), callback);
	}

	addTextArea(callback: (text: TextAreaComponent) => void): this {
		return this.addComponent(new TextAreaComponent(), callback);
	}

	addSearch(callback: (search: SearchComponent) => void): this {
		return this.addComponent(new SearchComponent(), callback);
	}

	addExtraButton(callback: (button: ExtraButtonComponent) => void): this {
		return this.addComponent(new ExtraButtonComponent(), callback);
	}

	addToggle(callback: (toggle: ToggleComponent) => void): this {
		return this.addComponent(new ToggleComponent(), callback);
	}

	addDropdown(callback: (dropdown: DropdownComponent) => void): this {
		return this.addComponent(new DropdownComponent(), callback);
	}

	addSlider(callback: (slider: SliderComponent) => void): this {
		return this.addComponent(new SliderComponent(), callback);
	}

	addButton(callback: (button: ButtonComponent) => void): this {
		return this.addComponent(new ButtonComponent(), callback);
	}
}

/**
 * What renders a tab's definitions once the tab is open: the stand-in for
 * Obsidian's settings framework in `tests/mocks/settingsFramework.ts`.
 */
export interface SettingTabRenderer {
	render(containerEl: HTMLElement, items: readonly unknown[]): void;
	refreshState(): void;
	release(): void;
}

/**
 * Mock SettingTab: the declarative half of Obsidian's settings tab. `update()`
 * re-reads `getSettingDefinitions()` into `settingItems`, as the real one
 * does, and while the tab is open (see {@link __openSettingTab}) the stand-in
 * renderer draws them into `containerEl`.
 */
export class SettingTab {
	app: App;
	containerEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);
	settingItems: SettingDefinitionItem[] = [];

	/** The renderer drawing the tab while it is open, null while it is not. */
	renderer: SettingTabRenderer | null = null;

	constructor(app: App) {
		this.app = app;
	}

	getSettingDefinitions(): SettingDefinitionItem[] {
		return [];
	}

	update(): void {
		this.settingItems = this.getSettingDefinitions();
		this.renderer?.render(this.containerEl, this.settingItems);
	}

	getControlValue(_key: string): unknown {
		// The real default reads the vault config, which no test reads.
		return undefined;
	}

	setControlValue(_key: string, _value: unknown): void | Promise<void> {
		// The real default writes the vault config, which no test reads.
	}

	refreshDomState(): void {
		this.renderer?.refreshState();
	}

	/** Deprecated since 1.13 and never called for a declarative tab. */
	display(): void {
		// Mock implementation
	}

	/**
	 * Hides the tab: the framework releases the rows it rendered, running the
	 * cleanup each render definition returned.
	 */
	hide(): void {
		this.renderer?.release();
		this.renderer = null;
	}
}

/**
 * Opens a settings tab the way the user does from the settings window: the
 * framework renders the tab's definitions and keeps the rows until the tab is
 * hidden. The renderer is passed in by `tests/helpers/declarativeSettings.ts`,
 * which is what keeps this module free of an import cycle with it.
 * @param tab - The tab to open, an instance of this mock's SettingTab
 * @param createRenderer - Builds the renderer bound to the tab's value hooks
 */
export function __openSettingTab(
	tab: unknown,
	createRenderer: (host: SettingTab) => SettingTabRenderer,
): void {
	if (!(tab instanceof SettingTab)) {
		throw new TypeError('__openSettingTab expects a mock SettingTab');
	}
	tab.renderer?.release();
	tab.renderer = createRenderer(tab);
	tab.update();
}

/**
 * Mock PluginSettingTab: a SettingTab whose values default to the plugin's
 * `settings` object, as the real one's do.
 */
export class PluginSettingTab extends SettingTab {
	// Not `plugin`: the typings declare no such member, so a tab that reads one
	// has to keep its own.
	private readonly owner: Plugin;

	constructor(app: App, plugin: Plugin) {
		super(app);
		this.owner = plugin;
	}

	override getControlValue(key: string): unknown {
		const settings: unknown = Reflect.get(this.owner, 'settings');
		return typeof settings === 'object' && settings !== null
			? Reflect.get(settings, key)
			: undefined;
	}
}

/**
 * Mock MarkdownView: a view over a note, with the editor holding its text.
 */
export class MarkdownView extends ItemView {
	editor = new Editor();
	// The real MarkdownView carries the file through FileView; production code
	// narrows a leaf to a MarkdownView and then reads view.file.
	file: TFile | null = null;
	// What the editor holds, which Obsidian saves to disk two seconds after
	// the typing stops; a test sets it apart from the file to tell the two.
	data = '';
	// Editing unless a test says otherwise, also for a double built from the
	// prototype, which no field initializer runs for. In Reading view the
	// real view keeps its editor, hidden, and a write to it never reaches
	// the note.
	mode?: 'source' | 'preview';
	/** The Reading view, whose redraw is recorded rather than run. */
	previewMode = { rerender: jest.fn((_full?: boolean): void => undefined) };

	constructor(leaf: WorkspaceLeaf = new WorkspaceLeaf()) {
		super(leaf);
	}

	getViewType(): string {
		return 'markdown';
	}

	getDisplayText(): string {
		return this.file?.basename ?? '';
	}

	getViewData(): string {
		return this.data;
	}

	getMode(): 'source' | 'preview' {
		return this.mode ?? 'source';
	}
}

/** The part of Obsidian's MarkdownFileInfo the editor field carries here. */
export interface MarkdownFileInfo {
	file: TFile | null;
	editor?: Editor;
}

/**
 * Obsidian's `editorInfoField`: the CodeMirror state field through which an
 * editor's view names the Obsidian editor and note it belongs to.
 *
 * It is a real `StateField`, because what reads it is a real CodeMirror view.
 * CodeMirror runs in jsdom, so a test mounts an actual `EditorView` and seeds
 * the field with `editorInfoField.init(() => info)`, the way Obsidian seeds it
 * for every Markdown editor; the DOM-to-position mapping under test then runs
 * for real instead of through a stubbed `posAtDOM`. A view built without
 * seeding it holds null, which reads as an editor Obsidian does not own.
 */
export const editorInfoField = StateField.define<MarkdownFileInfo | null>({
	create: () => null,
	update: (value) => value,
});

/**
 * Mock TAbstractFile class.
 */
export class TAbstractFile {
	path: string;
	name: string;
	parent: TFolder | null = null;

	// The path defaults to empty so `new TFile()` works the way the previous
	// per-file `TFile: jest.fn()` doubles did, for tests that only need an
	// object of the right shape and set the fields they care about.
	constructor(path = '') {
		this.path = path;
		const parts = path.split('/');
		this.name = parts[parts.length - 1] ?? path;
	}
}

/**
 * Mock TFolder class.
 */
export class TFolder extends TAbstractFile {
	children: TAbstractFile[] = [];

	/**
	 * Whether this is the vault's root. Obsidian's root has the path `/`;
	 * this mock's has an empty one, and both read as the root here.
	 */
	isRoot(): boolean {
		return this.path === '' || this.path === '/';
	}
}

/**
 * Mock TFile class.
 */
export class TFile extends TAbstractFile {
	basename: string;
	extension: string;
	stat: { size: number; mtime: number; ctime: number } = {
		size: 0,
		mtime: 0,
		ctime: 0,
	};

	constructor(path = '') {
		super(path);
		const parts = path.split('/');
		// split() always yields at least one element, so the last one is the
		// filename; the fallback only satisfies the index-safety check.
		const filename = parts[parts.length - 1] ?? path;
		const nameParts = filename.split('.');
		this.extension = nameParts.pop() ?? '';
		this.basename = nameParts.join('.');
	}
}

/**
 * Mock DropdownComponent: a `select.dropdown`, appended to the container it
 * is constructed with, as Obsidian's own is. The app also appends a hidden
 * second select it measures option widths with; nothing the plugin does
 * reads it, so it is left out.
 */
export class DropdownComponent {
	selectEl: HTMLSelectElement = addObsidianDomExtensions(
		document.createElement('select'),
	);
	value = '';
	disabled = false;

	/** Change handler, stored as Obsidian does for test triggering. */
	changeCallback: ((value: string) => void) | null = null;

	/**
	 * @param containerEl - Where Obsidian puts the dropdown when it is built
	 *   on its own; a Setting row attaches it itself
	 */
	constructor(containerEl?: HTMLElement) {
		this.selectEl.classList.add('dropdown');
		containerEl?.appendChild(this.selectEl);
	}

	addOption(value: string, display: string): this {
		const option = document.createElement('option');
		option.value = value;
		option.textContent = display;
		this.selectEl.appendChild(option);
		return this;
	}

	addOptions(options: Record<string, string>): this {
		for (const [value, display] of Object.entries(options)) {
			this.addOption(value, display);
		}
		return this;
	}

	setValue(value: string): this {
		this.value = value;
		// Mirrored onto the element like real Obsidian, so a test can read the
		// rendered selection (including a stale id resolving to the first
		// option) straight from the DOM
		this.selectEl.value = value;
		return this;
	}

	/**
	 * Read from the element rather than the mirrored field, as Obsidian's own
	 * getValue is: a selection made through the DOM never passes setValue, and
	 * code asking what the dropdown is showing has to see it.
	 * @returns The selected option's value
	 */
	getValue(): string {
		return this.selectEl.value;
	}

	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		// Mirrored onto the element like real Obsidian, so DOM-level
		// assertions see the state
		this.selectEl.disabled = disabled;
		return this;
	}

	/** Guards the DOM listener so repeated onChange calls attach once. */
	private changeListenerAttached = false;

	onChange(callback: (value: string) => void): this {
		this.changeCallback = callback;
		if (!this.changeListenerAttached) {
			this.changeListenerAttached = true;
			// Real Obsidian dropdowns fire onChange from the select's
			// change event; wiring it lets tests drive them via the DOM
			this.selectEl.addEventListener('change', () => {
				this.changeCallback?.(this.selectEl.value);
			});
		}
		return this;
	}
}

/**
 * The shared body of Obsidian's text inputs, which is what Obsidian itself
 * calls `AbstractTextComponent`: the same value/disabled/change contract over
 * either an `<input>` or a `<textarea>`. Mirroring that hierarchy rather than
 * copying the body twice keeps the two components from drifting apart.
 */
export abstract class AbstractTextComponent<
	T extends HTMLInputElement | HTMLTextAreaElement,
> {
	value = '';
	disabled = false;

	/** Change handler, stored as Obsidian does for test triggering. */
	changeCallback: ((value: string) => void) | null = null;

	readonly inputEl: T;

	constructor(inputEl: T) {
		this.inputEl = inputEl;
		// Mirrors Obsidian: typing in the field fires the change handler, so a
		// DOM-driven test reaches the same code path a user does.
		this.inputEl.addEventListener('input', () => {
			if (this.disabled) {
				return;
			}
			this.value = this.inputEl.value;
			this.changeCallback?.(this.inputEl.value);
		});
	}

	setPlaceholder(placeholder: string): this {
		this.inputEl.placeholder = placeholder;
		return this;
	}

	setValue(value: string): this {
		this.value = value;
		this.inputEl.value = value;
		return this;
	}

	/**
	 * Read from the element, as Obsidian's own getValue is: text typed into
	 * the field is what the component holds, whether or not an input event
	 * reached it.
	 * @returns The field's current text
	 */
	getValue(): string {
		return this.inputEl.value;
	}

	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		// Mirrored onto the element like real Obsidian, whose
		// AbstractTextComponent sets inputEl.disabled, so a DOM-level
		// assertion sees a field the user cannot type into.
		this.inputEl.disabled = disabled;
		return this;
	}

	onChange(callback: (value: string) => void): this {
		this.changeCallback = callback;
		return this;
	}
}

/**
 * Mock TextComponent class.
 */
export class TextComponent extends AbstractTextComponent<HTMLInputElement> {
	constructor() {
		super(addObsidianDomExtensions(document.createElement('input')));
	}
}

/**
 * Mock SearchComponent: a text input with Obsidian's search contract, which is
 * the same change wiring as a text field.
 */
export class SearchComponent extends TextComponent {}

/**
 * Mock ExtraButtonComponent: the compact icon-only button beside a control.
 *
 * Obsidian builds it as a `div.clickable-icon.extra-setting-button`, not as a
 * `<button>` - which is why it has to be given a tabindex to be reachable at
 * all. Modelled here as the div it is: a mock that answered `button` let a
 * renderer distinguishing "a click on a control" from "a click on the row"
 * pass its tests while failing in Obsidian.
 */
export class ExtraButtonComponent {
	extraSettingsEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);
	disabled = false;
	private clickCallback: (() => void) | null = null;

	/**
	 * @param containerEl - Where Obsidian puts the button when it is built on
	 *   its own; a Setting row attaches it itself
	 */
	constructor(containerEl?: HTMLElement) {
		containerEl?.appendChild(this.extraSettingsEl);
		this.extraSettingsEl.classList.add(
			'clickable-icon',
			'extra-setting-button',
		);
		this.extraSettingsEl.setAttribute('tabindex', '0');
		this.extraSettingsEl.addEventListener('click', () => {
			if (!this.disabled) {
				this.clickCallback?.();
			}
		});
	}

	setIcon(icon: string): this {
		// Recorded the way ButtonComponent records it, so a test can see which
		// icon a button currently shows rather than only that it was set once.
		this.extraSettingsEl.setAttribute('data-icon', icon);
		return this;
	}

	setTooltip(tooltip: string): this {
		this.extraSettingsEl.setAttribute('aria-label', tooltip);
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		// Obsidian marks it disabled and takes it out of the tab order, which
		// is the whole of "non-interactive" for an icon button.
		this.extraSettingsEl.classList.toggle('is-disabled', disabled);
		if (disabled) {
			this.extraSettingsEl.removeAttribute('tabindex');
		} else {
			this.extraSettingsEl.setAttribute('tabindex', '0');
		}
		return this;
	}

	/**
	 * Obsidian's own onClick: one handler, replaced by the next call, and not
	 * called while the button is disabled.
	 * @param callback - What a click runs
	 */
	onClick(callback: () => void): this {
		this.clickCallback = callback;
		return this;
	}
}

/**
 * Mock TextAreaComponent: the same contract as {@link TextComponent} over a
 * textarea element, which is what Obsidian's own component is.
 */
export class TextAreaComponent extends AbstractTextComponent<HTMLTextAreaElement> {
	constructor() {
		super(addObsidianDomExtensions(document.createElement('textarea')));
	}
}

/**
 * Mock ToggleComponent class.
 */
export class ToggleComponent {
	toggleEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('div'),
	);
	value = false;
	disabled = false;

	/** Change handler, stored as Obsidian does for test triggering. */
	changeCallback: ((value: boolean) => void) | null = null;

	constructor() {
		// Mirrors Obsidian: clicking the toggle flips the value and
		// fires the change handler
		this.toggleEl.classList.add('checkbox-container');
		this.toggleEl.addEventListener('click', () => {
			if (this.disabled) {
				return;
			}
			this.setValue(!this.value);
			this.changeCallback?.(this.value);
		});
	}

	setValue(value: boolean): this {
		this.value = value;
		// Obsidian marks an on toggle with is-enabled rather than a checked
		// attribute, since it is a div and not an input. Without this a test
		// asking what the row shows reads nothing at all, and an assertion
		// that the toggle is off passes however it was set.
		this.toggleEl.classList.toggle('is-enabled', value);
		return this;
	}

	getValue(): boolean {
		return this.value;
	}

	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		// Obsidian marks a disabled toggle with is-disabled rather than a DOM
		// disabled attribute, since it is a div and not an input.
		this.toggleEl.classList.toggle('is-disabled', disabled);
		return this;
	}

	setTooltip(_tooltip: string): this {
		return this;
	}

	onChange(callback: (value: boolean) => void): this {
		this.changeCallback = callback;
		return this;
	}
}

/**
 * Mock SliderComponent, built the way Obsidian 1.14 builds it: a
 * `span.slider-value` that shows the value inline, followed by an
 * `input[type=range].slider`, both appended to the container it is given.
 *
 * The parts the plugin depends on are modelled after the app's own code:
 *
 * - The track fill: every change of value writes `--slider-fill-ratio`,
 *   which the app's slider class paints the accent up to.
 * - When the change callback fires. Dragging fires `input`, releasing fires
 *   `change`; the callback runs on the first only after `setInstant(true)`,
 *   and on the second only without it.
 * - `setValue` calls the change callback too, whenever the value differs
 *   from the one shown. That is easy to miss and matters: code that pushes
 *   an outside value into the slider hears it back as though the user moved
 *   it.
 */
export class SliderComponent {
	readonly valueEl: HTMLElement = addObsidianDomExtensions(
		document.createElement('span'),
	);
	readonly sliderEl: HTMLInputElement = addObsidianDomExtensions(
		document.createElement('input'),
	);
	disabled = false;
	instant = false;

	/** Change handler, stored as Obsidian does for test triggering. */
	changeCallback: ((value: number) => void) | null = null;

	private displayFormat: ((value: number) => string) | null = null;

	constructor(containerEl?: HTMLElement) {
		this.valueEl.classList.add('slider-value');
		this.sliderEl.type = 'range';
		this.sliderEl.classList.add('slider');
		// The app keeps a drag on the slider from opening a sidebar on mobile
		this.sliderEl.dataset['ignoreSwipe'] = 'true';
		containerEl?.append(this.valueEl, this.sliderEl);
		this.sliderEl.addEventListener('input', () => {
			this.updateDisplay();
			if (this.instant) {
				this.changeCallback?.(this.getValue());
			}
		});
		this.sliderEl.addEventListener('change', () => {
			if (!this.instant) {
				this.changeCallback?.(this.getValue());
			}
		});
		this.updateDisplay();
	}

	setLimits(
		min: number | null,
		max: number | null,
		step: number | 'any',
	): this {
		this.sliderEl.setAttribute('min', String(min));
		this.sliderEl.setAttribute('max', String(max));
		this.sliderEl.setAttribute('step', String(step));
		this.updateDisplay();
		return this;
	}

	getValue(): number {
		return Number(this.sliderEl.value);
	}

	setValue(value: number): this {
		if (this.getValue() !== value) {
			this.sliderEl.value = String(value);
			this.updateDisplay();
			this.changeCallback?.(value);
		}
		return this;
	}

	setInstant(instant: boolean): this {
		this.instant = instant;
		return this;
	}

	setDisplayFormat(format: (value: number) => string): this {
		this.displayFormat = format;
		this.updateDisplay();
		return this;
	}

	/** The text the inline value shows, formatted as the app formats it. */
	getValuePretty(): string {
		const value = this.getValue();
		if (this.displayFormat) {
			return this.displayFormat(value);
		}
		const step = this.sliderEl.getAttribute('step') ?? '1';
		return step === 'any' || parseFloat(step) < 1
			? value.toFixed(2)
			: value.toString();
	}

	/** Deprecated in Obsidian, which now always shows the value inline. */
	setDynamicTooltip(): this {
		return this;
	}

	setDisabled(disabled: boolean): this {
		this.disabled = disabled;
		this.sliderEl.disabled = disabled;
		return this;
	}

	onChange(callback: (value: number) => void): this {
		this.changeCallback = callback;
		return this;
	}

	private updateDisplay(): void {
		this.valueEl.textContent = this.getValuePretty();
		const min = parseFloat(this.sliderEl.getAttribute('min') ?? '');
		const max = parseFloat(this.sliderEl.getAttribute('max') ?? '');
		const low = Number.isFinite(min) ? min : 0;
		const high = Number.isFinite(max) ? max : 100;
		const ratio = high > low ? (this.getValue() - low) / (high - low) : 0;
		this.sliderEl.style.setProperty('--slider-fill-ratio', String(ratio));
	}
}

/**
 * Mock ProgressBarComponent, built as Obsidian builds it: a
 * `div.setting-progress-bar` appended to its container, holding a
 * `div.setting-progress-bar-inner` whose inline width is the value. The value
 * is clamped into 0..100 the way the app clamps it, and a NaN passes through
 * unclamped there as well, which is why callers sanitise it first.
 */
export class ProgressBarComponent {
	readonly progressBar: HTMLElement;
	readonly lineEl: HTMLElement;
	private value = 0;

	constructor(containerEl: HTMLElement) {
		this.progressBar = addObsidianDomExtensions(
			document.createElement('div'),
		);
		this.progressBar.classList.add('setting-progress-bar');
		this.lineEl = addObsidianDomExtensions(document.createElement('div'));
		this.lineEl.classList.add('setting-progress-bar-inner');
		this.progressBar.appendChild(this.lineEl);
		containerEl.appendChild(this.progressBar);
	}

	getValue(): number {
		return this.value;
	}

	setValue(value: number): this {
		const clamped = Math.min(100, Math.max(0, value));
		this.value = clamped;
		this.lineEl.style.width = `${String(clamped)}%`;
		return this;
	}
}

/**
 * Mock normalizePath, doing what Obsidian's does to a path: backslashes become
 * slashes, runs of slashes collapse, and the slashes at either end go, the
 * vault root being "/". A path joined onto the root's "" directory comes out
 * relative, as it does in the app.
 */
export function normalizePath(path: string): string {
	const normalized = path
		.replace(/\\/g, '/')
		.replace(/\/+/g, '/')
		.replace(/^\/|\/$/g, '');
	return normalized === '' ? '/' : normalized;
}

/** Mock arrayBufferToBase64, the standard base64 of the bytes. */
export function arrayBufferToBase64(buffer: ArrayBuffer): string {
	return Buffer.from(buffer).toString('base64');
}

/**
 * Mock setIcon: records the icon on the element as `data-icon`.
 *
 * The real one renders an SVG, which a test cannot reasonably assert on. The
 * attribute is the observable stand-in, and a spy so a test can also assert
 * that the icon was set at all.
 */
export const setIcon = jest.fn((el: HTMLElement, iconId: string): void => {
	el.setAttribute('data-icon', iconId);
});

/** The options Obsidian's setTooltip takes, as far as the mock records them. */
export interface TooltipOptions {
	placement?: 'bottom' | 'right' | 'left' | 'top';
	classes?: string[];
	gap?: number;
	delay?: number;
}

/**
 * Mock setTooltip, doing what Obsidian's does to the element: the tooltip
 * text becomes the element's `aria-label`, which is also what a screen reader
 * announces, and each option lands in the `data-tooltip-*` attribute the app's
 * tooltip reads it from. Bottom is the app's default placement and is not
 * written, as in Obsidian.
 */
export function setTooltip(
	el: HTMLElement,
	tooltip: string,
	options: TooltipOptions = {},
): void {
	el.setAttribute('aria-label', tooltip);
	if (options.placement && options.placement !== 'bottom') {
		el.setAttribute('data-tooltip-position', options.placement);
	}
	if (options.classes) {
		el.setAttribute('data-tooltip-classes', options.classes.join(' '));
	}
	if (options.delay) {
		el.setAttribute('data-tooltip-delay', String(options.delay));
	}
	if (options.gap) {
		el.setAttribute('data-tooltip-gap', String(options.gap));
	}
}

/**
 * Mock parseYaml: reads YAML as Obsidian's does, and throws on text that is
 * not YAML, as Obsidian's does.
 * @param text - The YAML
 */
export function parseYaml(text: string): unknown {
	return parseYamlText(text);
}

/**
 * Mock stringifyYaml: writes a value as YAML, as Obsidian's does.
 * @param obj - The value
 */
export function stringifyYaml(obj: unknown): string {
	return yamlTextOf(obj);
}

/**
 * Mock getFrontMatterInfo: locates the frontmatter block a note opens with the
 * way Obsidian's does, so a note read by the plugin loses it in tests too.
 */
export function getFrontMatterInfo(content: string): {
	exists: boolean;
	frontmatter: string;
	from: number;
	to: number;
	contentStart: number;
} {
	const match = /^---\r?\n(?:([\s\S]*?)\r?\n)?---[ \t]*(?:\r?\n|$)/.exec(
		content,
	);
	if (!match) {
		return {
			exists: false,
			frontmatter: '',
			from: 0,
			to: 0,
			contentStart: 0,
		};
	}
	const frontmatter = match[1] ?? '';
	const from = content.indexOf('\n') + 1;
	return {
		exists: true,
		frontmatter,
		from,
		to: from + frontmatter.length,
		contentStart: match[0].length,
	};
}

/**
 * Mock getLinkpath function: strips the subpath (heading/block
 * reference) from a link text, mirroring the Obsidian behavior.
 */
export function getLinkpath(linktext: string): string {
	const hashIndex = linktext.indexOf('#');
	return hashIndex >= 0 ? linktext.slice(0, hashIndex) : linktext;
}

/**
 * Mock prepareSimpleSearch: every space-separated word of the query must
 * occur in the text, in any order and without regard to case or to the dots of
 * the Russian yo, as Obsidian's simple search reads a query. The score is the
 * negated count of characters between the matches, so a tighter match scores
 * higher.
 */
export function prepareSimpleSearch(
	query: string,
): (text: string) => { score: number; matches: [number, number][] } | null {
	const fold = (text: string): string =>
		text.toLowerCase().replaceAll('\u0451', '\u0435');
	const words = fold(query).split(/\s+/).filter(Boolean);

	return (text: string) => {
		const lower = fold(text);
		const matches: [number, number][] = [];

		for (const word of words) {
			const start = lower.indexOf(word);
			if (start < 0) {
				return null;
			}
			matches.push([start, start + word.length]);
		}

		const span =
			matches.length === 0
				? 0
				: Math.max(...matches.map(([, end]) => end)) -
					Math.min(...matches.map(([start]) => start));

		return { score: span === 0 ? 0 : -span, matches };
	};
}

/**
 * Splits a link text into its file path and subpath (`#...`), mirroring
 * Obsidian's parseLinktext. The alias (`|...`) is assumed already stripped, as
 * it is in the metadata cache's `link` field.
 */
export function parseLinktext(linktext: string): {
	path: string;
	subpath: string;
} {
	const hashIndex = linktext.indexOf('#');
	if (hashIndex < 0) {
		return { path: linktext, subpath: '' };
	}
	return {
		path: linktext.slice(0, hashIndex),
		subpath: linktext.slice(hashIndex),
	};
}

/**
 * Minimal request parameter the {@link requestUrl} mock receives. Mirrors the
 * fields the HTTP client passes (Obsidian's real `RequestUrlParam` has more).
 */
export interface MockRequestUrlParam {
	url: string;
	method?: string;
	headers?: Record<string, string>;
	body?: string | ArrayBuffer;
	contentType?: string;
	throw?: boolean;
}

/**
 * Minimal response the {@link requestUrl} mock returns - the subset of
 * Obsidian's `RequestUrlResponse` that the HTTP client reads.
 */
export interface MockRequestUrlResponse {
	status: number;
	headers: Record<string, string>;
	text: string;
}

/** What {@link requestUrl} resolves with. */
export interface MockRequestUrlAnswer extends MockRequestUrlResponse {
	readonly json: unknown;
}

/** The answer under the name the API gives it. */
export type RequestUrlResponse = MockRequestUrlAnswer;

/** Handler a test installs to script {@link requestUrl} responses. */
export type RequestUrlHandler = (
	param: MockRequestUrlParam,
) => MockRequestUrlResponse | Promise<MockRequestUrlResponse>;

let requestUrlHandler: RequestUrlHandler | null = null;

/**
 * Installs the handler the {@link requestUrl} mock delegates to (pass null to
 * clear). Tests script network responses through it and should clear it in an
 * afterEach so handlers do not leak between tests.
 */
export function __setRequestUrlHandler(
	handler: RequestUrlHandler | null,
): void {
	requestUrlHandler = handler;
}

/**
 * Mock requestUrl. Delegates to the test-installed handler; rejects when none
 * is installed so an unmocked network call fails loudly instead of hanging.
 *
 * As in Obsidian, `json` is an enumerable getter that parses the body when it
 * is read, so reading it (a spread does) throws for a body that is not JSON.
 */
export async function requestUrl(
	request: MockRequestUrlParam | string,
): Promise<MockRequestUrlAnswer> {
	const param = typeof request === 'string' ? { url: request } : request;
	if (!requestUrlHandler) {
		throw new Error(
			`requestUrl mock: no handler installed (called ${param.url})`,
		);
	}

	const response = await requestUrlHandler(param);

	return {
		...response,
		get json(): unknown {
			return JSON.parse(response.text);
		},
	};
}

export const Platform = {
	isMobile: false,
	isMobileApp: false,
};

/**
 * Mock of obsidian's module-level API version export, holding the version the
 * plugin builds against. Writable because it is also what requireApiVersion()
 * answers from: a test that models an older Obsidian moves it (through
 * __setApiVersion) rather than keeping a second version beside this one.
 */
export const DEFAULT_MOCK_API_VERSION = '1.14.4';

export let apiVersion: string = DEFAULT_MOCK_API_VERSION;

/**
 * Sets the app version the mock reports, for a test that models a specific
 * Obsidian. Restore the previous value when the test is done.
 * @param version - Version to report from now on
 */
export function __setApiVersion(version: string): void {
	apiVersion = version;
}

/**
 * Mock of obsidian's requireApiVersion: whether the running app is at least
 * the requested version, compared the way the real one compares - numerically,
 * segment by segment.
 * @param version - Lowest version the caller needs
 * @returns Whether the reported version is that version or newer
 */
export function requireApiVersion(version: string): boolean {
	const parse = (value: string): number[] =>
		value.split('.').map((part) => Number.parseInt(part, 10) || 0);
	const running = parse(apiVersion);
	const required = parse(version);
	const segments = Math.max(running.length, required.length);
	for (let index = 0; index < segments; index++) {
		const here = running[index] ?? 0;
		const needed = required[index] ?? 0;
		if (here !== needed) {
			return here > needed;
		}
	}
	return true;
}

/**
 * Mock AbstractInputSuggest: enough surface for components that attach
 * popover suggestions to a text input (TextInputSuggest). Suggestions
 * never open in tests; the constructor and the value plumbing suffice.
 */
export abstract class AbstractInputSuggest<T> {
	limit = 100;

	constructor(
		public app: App,
		protected inputEl: HTMLInputElement | HTMLDivElement,
	) {}

	protected abstract getSuggestions(query: string): T[] | Promise<T[]>;
	abstract renderSuggestion(value: T, el: HTMLElement): void;

	setValue(value: string): void {
		if (this.inputEl instanceof HTMLInputElement) {
			this.inputEl.value = value;
		}
	}

	getValue(): string {
		return this.inputEl instanceof HTMLInputElement
			? this.inputEl.value
			: '';
	}

	selectSuggestion(_value: T, _evt: MouseEvent | KeyboardEvent): void {
		// Mock implementation
	}

	onSelect(
		_callback: (value: T, evt: MouseEvent | KeyboardEvent) => unknown,
	): this {
		return this;
	}

	open(): void {
		// Mock implementation
	}

	close(): void {
		// Mock implementation
	}
}

/**
 * Debounced function type returned by the debounce mock. A call and
 * `cancel()` hand the debouncer back, as Obsidian's typings declare.
 */
export type Debouncer<T extends unknown[], V> = ((
	...args: T
) => Debouncer<T, V>) & {
	cancel: () => Debouncer<T, V>;
	run: () => V | undefined;
};

/**
 * Mock debounce function. Defers the callback to a timer like the real
 * implementation so tests can flush it with fake timers or run().
 *
 * `resetTimer` decides what a call made while one is pending does, as it does
 * in Obsidian. With it, the wait starts over from that call, so the callback
 * runs once the calls stop. Without it (the default) the wait keeps running
 * from the first call of the burst, so a steady stream of calls still runs
 * the callback once per window. Either way the callback gets the arguments of
 * the latest call. Obsidian moves a deadline rather than replacing the timer,
 * which fires at the same moment; replacing it keeps the double independent
 * of whether a suite fakes Date.
 */
export function debounce<T extends unknown[], V>(
	cb: (...args: T) => V,
	timeout?: number,
	resetTimer = false,
): Debouncer<T, V> {
	let timer: ReturnType<typeof setTimeout> | null = null;
	let pendingArgs: T | null = null;

	const debounced = ((...args: T): Debouncer<T, V> => {
		pendingArgs = args;
		if (timer !== null && !resetTimer) {
			return debounced;
		}
		if (timer !== null) {
			clearTimeout(timer);
		}
		timer = setTimeout(() => {
			timer = null;
			if (pendingArgs) {
				const callArgs = pendingArgs;
				pendingArgs = null;
				cb(...callArgs);
			}
		}, timeout ?? 0);
		return debounced;
	}) as Debouncer<T, V>;

	debounced.cancel = (): Debouncer<T, V> => {
		if (timer !== null) {
			clearTimeout(timer);
			timer = null;
		}
		pendingArgs = null;
		return debounced;
	};

	debounced.run = (): V | undefined => {
		if (timer === null || !pendingArgs) {
			return undefined;
		}
		clearTimeout(timer);
		timer = null;
		const callArgs = pendingArgs;
		pendingArgs = null;
		return cb(...callArgs);
	};

	return debounced;
}

// Type definitions
export interface PluginManifest {
	id: string;
	name: string;
	version: string;
	minAppVersion: string;
	author: string;
	description: string;
	isDesktopOnly?: boolean;
	dir?: string;
}

export interface Command {
	id: string;
	name: string;
	callback?: () => void;
	/**
	 * Obsidian's conditional command: called with true to ask whether the
	 * command applies right now, and with false to run it.
	 */
	checkCallback?: (checking: boolean) => boolean | void;
	editorCallback?: (...args: unknown[]) => void;
	icon?: string;
	/** Extra words the command is found by, read from Obsidian 1.16.2 on. */
	aliases?: string[];
}
