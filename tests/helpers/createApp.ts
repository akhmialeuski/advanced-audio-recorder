/**
 * Shared App double for unit tests. Builds the vault/workspace/
 * metadataCache/fileManager surface most suites hand-roll, with every
 * method a fresh jest.fn per call, so tests only override what they
 * assert on. Also builds the TFile doubles those suites need.
 * @module tests/helpers/createApp
 */

import { MarkdownView, TFile } from 'obsidian';
import type {
	App,
	CachedMetadata,
	DataAdapter,
	Editor,
	FileManager,
	MetadataCache,
	Vault,
	Workspace,
} from 'obsidian';

/** A spied method that keeps the type Obsidian publishes for it. */
type Spied<T, K extends keyof T> = T[K] extends (...args: never[]) => unknown
	? jest.MockedFunction<T[K]>
	: never;

/** The spied methods of one Obsidian class, by name. */
type SpiedMethods<T, K extends keyof T> = { [P in K]: Spied<T, P> };

/**
 * The mutable double returned by createMockApp. Its spies keep the published
 * signatures, so a stub answering what Obsidian never would does not compile.
 */
export interface MockApp {
	vault: {
		adapter: SpiedMethods<
			DataAdapter,
			| 'exists'
			| 'stat'
			| 'rename'
			| 'readBinary'
			| 'writeBinary'
			| 'read'
			| 'write'
			| 'append'
			| 'mkdir'
			| 'remove'
		>;
	} & SpiedMethods<
		Vault,
		| 'createBinary'
		| 'createFolder'
		| 'create'
		| 'readBinary'
		| 'read'
		| 'cachedRead'
		| 'modify'
		| 'process'
		| 'rename'
		| 'delete'
		| 'getFiles'
		| 'getAbstractFileByPath'
		| 'getFileByPath'
		| 'getResourcePath'
		| 'on'
	>;
	workspace: SpiedMethods<
		Workspace,
		| 'getActiveFile'
		| 'getActiveViewOfType'
		| 'getLeavesOfType'
		| 'iterateAllLeaves'
		| 'on'
		| 'trigger'
		| 'onLayoutReady'
	> & { layoutReady: boolean };
	metadataCache: SpiedMethods<
		MetadataCache,
		'getFirstLinkpathDest' | 'getFileCache' | 'on'
	> & { resolvedLinks: Record<string, Record<string, number>> };
	fileManager: SpiedMethods<
		FileManager,
		'trashFile' | 'generateMarkdownLink'
	>;
}

/**
 * Override shape for {@link createMockApp}. Every section is optional and its
 * members are typed `unknown`, because a double stands in for a method rather
 * than reimplementing it: a suite hands over a bare arrow, a `jest.fn`, or a
 * whole `Vault` from the obsidian mock, and all three are legitimate. Keys
 * outside the four sections pass through untouched.
 */
export type MockAppOverrides = {
	[K in keyof MockApp]?: { [P in keyof MockApp[K]]?: unknown };
} & Record<string, unknown>;

/**
 * Builds a fresh App double. Pass overrides to replace individual
 * methods or add extra ones; everything else keeps a benign default.
 * @param overrides - Per-section replacements merged over the defaults
 * @returns The double, plus an `app` view typed as Obsidian's App
 */
export function createMockApp(overrides: MockAppOverrides = {}): {
	mock: MockApp;
	app: App;
} {
	const mock: MockApp = {
		vault: {
			adapter: {
				exists: jest.fn().mockResolvedValue(false),
				stat: jest.fn().mockResolvedValue(null),
				rename: jest.fn().mockResolvedValue(undefined),
				readBinary: jest.fn().mockResolvedValue(new ArrayBuffer(0)),
				writeBinary: jest.fn().mockResolvedValue(undefined),
				read: jest.fn().mockResolvedValue(''),
				write: jest.fn().mockResolvedValue(undefined),
				append: jest.fn().mockResolvedValue(undefined),
				mkdir: jest.fn().mockResolvedValue(undefined),
				remove: jest.fn().mockResolvedValue(undefined),
				...(overrides.vault as { adapter?: object } | undefined)
					?.adapter,
			},
			createBinary: jest.fn<
				Promise<TFile>,
				Parameters<Vault['createBinary']>
			>((path) => Promise.resolve(createFile(path))),
			createFolder: jest.fn().mockResolvedValue(undefined),
			create: jest.fn<Promise<TFile>, Parameters<Vault['create']>>(
				(path) => Promise.resolve(createFile(path)),
			),
			readBinary: jest.fn().mockResolvedValue(new ArrayBuffer(0)),
			read: jest.fn().mockResolvedValue(''),
			cachedRead: jest.fn().mockResolvedValue(''),
			modify: jest.fn().mockResolvedValue(undefined),
			process: jest.fn().mockResolvedValue(''),
			rename: jest.fn().mockResolvedValue(undefined),
			delete: jest.fn().mockResolvedValue(undefined),
			getFiles: jest.fn().mockReturnValue([]),
			getAbstractFileByPath: jest.fn().mockReturnValue(null),
			getFileByPath: jest.fn().mockReturnValue(null),
			getResourcePath: jest.fn().mockReturnValue('app://audio'),
			on: jest.fn().mockReturnValue({}),
			...stripNested(overrides.vault, 'adapter'),
		},
		workspace: {
			getActiveFile: jest.fn().mockReturnValue(null),
			getActiveViewOfType: jest.fn().mockReturnValue(null),
			getLeavesOfType: jest.fn().mockReturnValue([]),
			iterateAllLeaves: jest.fn(),
			on: jest.fn().mockReturnValue({}),
			trigger: jest.fn(),
			layoutReady: true,
			onLayoutReady: jest.fn((callback: () => void) => callback()),
			...(overrides.workspace as object | undefined),
		},
		metadataCache: {
			getFirstLinkpathDest: jest.fn().mockReturnValue(null),
			getFileCache: jest.fn().mockReturnValue(null),
			on: jest.fn().mockReturnValue({}),
			resolvedLinks: {},
			...(overrides.metadataCache as object | undefined),
		},
		fileManager: {
			trashFile: jest.fn().mockResolvedValue(true),
			generateMarkdownLink: jest.fn().mockReturnValue('[[link]]'),
			...(overrides.fileManager as object | undefined),
		},
		...extraSections(overrides),
	};
	return { mock, app: mock as unknown as App };
}

/**
 * Makes the app answer the way Obsidian 1.15.1 and later do for a file the
 * system trash would not take: the call resolves to `false`, nothing is
 * thrown, and the file stays in the vault.
 * @param app - The App under test, whichever double it came from
 */
export function refuseTrash(app: App): void {
	jest.mocked(app.fileManager.trashFile).mockResolvedValue(false);
}

/** The override keys the factory builds itself; anything else passes through. */
const BUILT_IN_SECTIONS = [
	'vault',
	'workspace',
	'metadataCache',
	'fileManager',
];

/**
 * Returns the override sections the factory does not build itself, so a suite
 * can hang an extra App surface (say `embedRegistry`) off the same double.
 * @param overrides - The full override object
 * @returns Only the keys outside {@link BUILT_IN_SECTIONS}
 */
function extraSections(overrides: MockAppOverrides): Record<string, unknown> {
	return Object.fromEntries(
		Object.entries(overrides).filter(
			([key]) => !BUILT_IN_SECTIONS.includes(key),
		),
	);
}

/** Returns the override object without the given nested key. */
function stripNested(
	overrides: Record<string, unknown> | undefined,
	key: string,
): Record<string, unknown> {
	if (!overrides) {
		return {};
	}
	const { [key]: _nested, ...rest } = overrides;
	return rest;
}

/**
 * Builds a TFile for a vault path, with the derived name/basename/extension
 * Obsidian fills in.
 *
 * Obsidian's own `TFile` takes no constructor arguments (a real one is minted
 * by the vault), so a test cannot build one directly and type-check against the
 * published API. This produces the same shape through the mock's prototype, so
 * `instanceof TFile` still holds for the production code that checks it.
 * @param path - Vault path, e.g. 'Recordings/take.webm'
 * @returns A file with path, name, basename, and extension set
 */
export function createFile(
	path: string,
	stat: Partial<TFile['stat']> = {},
): TFile {
	return Object.assign(Object.create(TFile.prototype) as TFile, {
		...pathFields(path),
		stat: { size: 0, mtime: 0, ctime: 0, ...stat },
	});
}

/**
 * Renames a file the way Obsidian does, by rewriting its path fields on the
 * same TFile, so code holding the file sees the new path.
 * @param file - The file to rename
 * @param path - Its new vault path
 * @returns The same file
 */
export function renameFile(file: TFile, path: string): TFile {
	return Object.assign(file, pathFields(path));
}

/**
 * The fields Obsidian derives from a file's path, which a rename rewrites on
 * the same TFile object.
 * @param path - Vault path
 * @returns The path with its name, basename and extension
 */
function pathFields(
	path: string,
): Pick<TFile, 'path' | 'name' | 'basename' | 'extension'> {
	const name = path.split('/').at(-1) ?? path;
	const parts = name.split('.');
	const extension = parts.length > 1 ? (parts.pop() ?? '') : '';
	return { path, name, basename: parts.join('.'), extension };
}

/** The editor surface a note-writing test drives, all of it spied. */
export interface SpiedEditor {
	getCursor: jest.Mock;
	setCursor: jest.Mock;
	replaceRange: jest.Mock;
	replaceSelection: jest.Mock;
	getValue: jest.Mock;
	getLine: jest.Mock;
	lastLine: jest.Mock;
}

/** A MarkdownView whose editor is spied, so a test can read what was written. */
export interface SpiedMarkdownView extends MarkdownView {
	editor: Editor & SpiedEditor;
}

/**
 * Builds a MarkdownView double with a spied editor.
 *
 * Built through the prototype for the same reason {@link createFile} is: the
 * production code narrows a workspace leaf with `instanceof MarkdownView`, and
 * Obsidian's own class cannot be constructed from a test.
 * @param options - The file the view shows and where its cursor sits
 * @returns The view, with every editor method a jest.fn
 */
export function createMarkdownView(
	options: {
		file?: TFile | null;
		cursor?: { line: number; ch: number } | null;
		/**
		 * The view mode; editing when omitted. A view in Reading view keeps
		 * its editor, as Obsidian's does, and nothing may be written to it.
		 */
		mode?: 'source' | 'preview';
	} = {},
): SpiedMarkdownView {
	const editor: SpiedEditor = {
		getCursor: jest
			.fn()
			.mockReturnValue(options.cursor ?? { line: 0, ch: 0 }),
		setCursor: jest.fn(),
		replaceRange: jest.fn(),
		replaceSelection: jest.fn(),
		getValue: jest.fn().mockReturnValue(''),
		getLine: jest.fn().mockReturnValue(''),
		lastLine: jest.fn().mockReturnValue(0),
	};
	return Object.assign(
		Object.create(MarkdownView.prototype) as SpiedMarkdownView,
		{
			file: options.file ?? null,
			editor: options.cursor === null ? null : editor,
			mode: options.mode ?? 'source',
		},
	);
}

/** The adapter surface of {@link FakeVaultFiles}. */
export interface FakeAdapter {
	exists: jest.Mock;
	read: jest.Mock;
	write: jest.Mock;
	remove: jest.Mock;
	rename: jest.Mock;
}

/**
 * A vault backed by a Map: the adapter, the Vault methods over the same files,
 * and the file manager's trash, with every call a spy.
 */
export interface FakeVaultFiles {
	/** The files themselves, for seeding and for reading back what was written. */
	files: Map<string, string>;
	/**
	 * What went to the trash, keyed by the path it had, so a test can tell a
	 * file sent to the trash from one removed for good.
	 */
	trash: Map<string, string>;
	/**
	 * Paths that exist on disk but that the vault index does not list yet, as
	 * early in startup: the adapter sees them, `getFileByPath` and `getFiles`
	 * do not. Delete a path from the set to let the index catch up.
	 */
	unindexed: Set<string>;
	/** The adapter surface, shaped for `createMockApp({ vault: { adapter } })`. */
	adapter: FakeAdapter;
	/**
	 * The Vault surface over the same files, adapter included, shaped for
	 * `createMockApp({ vault })`.
	 */
	vault: {
		adapter: FakeAdapter;
		getFileByPath: jest.Mock;
		getFiles: jest.Mock;
		cachedRead: jest.Mock;
		read: jest.Mock;
		modify: jest.Mock;
		process: jest.Mock;
		create: jest.Mock;
		rename: jest.Mock;
		delete: jest.Mock;
	};
	/** The file manager surface, shaped for `createMockApp({ fileManager })`. */
	fileManager: { trashFile: jest.Mock };
}

/**
 * Builds an in-memory stand-in for the vault's files, reachable both through
 * the adapter and through the Vault API.
 *
 * Four suites hand-rolled the same Map behind the same five adapter calls.
 * Sharing it is not only about the lines: the doubles refuse what Obsidian
 * refuses, so code that gets a call wrong fails here rather than in a vault.
 * `adapter.read`, `read`, `cachedRead` and `process` reject a path that is
 * not there;
 * `create` rejects a path that is taken (on disk, whether or not the index
 * lists it, the stricter of the two answers a vault can give); `rename`
 * rejects a destination that is taken. `getFileByPath` hands out one TFile
 * per path, kept across writes and moved by a rename, so identity holds the
 * way it does in a vault.
 * @param seed - Files present before the test starts
 * @returns The file map, the trash and the doubles reading from them
 */
export function fakeVaultFiles(
	seed: Iterable<readonly [string, string]> = [],
): FakeVaultFiles {
	const files = new Map<string, string>(seed);
	const trash = new Map<string, string>();
	const unindexed = new Set<string>();
	const handles = new Map<string, TFile>();

	const readText = (path: string): Promise<string> => {
		const content = files.get(path);
		return content === undefined
			? Promise.reject(new Error(`ENOENT: ${path}`))
			: Promise.resolve(content);
	};
	const fileAt = (path: string): TFile | null => {
		if (!files.has(path) || unindexed.has(path)) {
			handles.delete(path);
			return null;
		}
		const known = handles.get(path) ?? createFile(path);
		handles.set(path, known);
		return known;
	};
	const drop = (path: string): void => {
		files.delete(path);
		handles.delete(path);
	};

	const adapter: FakeAdapter = {
		exists: jest.fn((path: string) => Promise.resolve(files.has(path))),
		read: jest.fn(readText),
		write: jest.fn((path: string, data: string) => {
			files.set(path, data);
			return Promise.resolve();
		}),
		remove: jest.fn((path: string) => {
			drop(path);
			return Promise.resolve();
		}),
		rename: jest.fn((from: string, to: string) => {
			const value = files.get(from);
			if (value !== undefined) {
				files.set(to, value);
				drop(from);
			}
			return Promise.resolve();
		}),
	};

	const vault: FakeVaultFiles['vault'] = {
		adapter,
		getFileByPath: jest.fn(fileAt),
		getFiles: jest.fn(() =>
			[...files.keys()]
				.map(fileAt)
				.filter((file): file is TFile => file !== null),
		),
		cachedRead: jest.fn((file: TFile) => readText(file.path)),
		read: jest.fn((file: TFile) => readText(file.path)),
		modify: jest.fn((file: TFile, data: string) => {
			files.set(file.path, data);
			return Promise.resolve();
		}),
		process: jest.fn(async (file: TFile, fn: (data: string) => string) => {
			const next = fn(await readText(file.path));
			files.set(file.path, next);
			return next;
		}),
		create: jest.fn((path: string, data: string) => {
			if (files.has(path)) {
				return Promise.reject(new Error('File already exists.'));
			}
			files.set(path, data);
			return Promise.resolve(fileAt(path));
		}),
		rename: jest.fn((file: TFile, newPath: string) => {
			const content = files.get(file.path);
			if (content === undefined) {
				return Promise.reject(new Error(`ENOENT: ${file.path}`));
			}
			if (files.has(newPath)) {
				return Promise.reject(
					new Error('Destination file already exists!'),
				);
			}
			drop(file.path);
			files.set(newPath, content);
			handles.set(newPath, renameFile(file, newPath));
			return Promise.resolve();
		}),
		delete: jest.fn((file: TFile) => {
			drop(file.path);
			return Promise.resolve();
		}),
	};

	const fileManager = {
		trashFile: jest.fn((file: TFile) => {
			const content = files.get(file.path);
			if (content !== undefined) {
				trash.set(file.path, content);
			}
			drop(file.path);
			return Promise.resolve(true);
		}),
	};

	return { files, trash, unindexed, adapter, vault, fileManager };
}

/**
 * One reference the metadata cache reports for a note: the link text and the
 * line span it sits on. Three suites declared this shape for themselves.
 */
export interface LinkRef {
	link: string;
	/** The reference as written, when a suite reads it off a note's text. */
	original?: string;
	position: { start: LinkPoint; end: LinkPoint };
}

/** One end of a reference: its line, and where on it when a suite says. */
interface LinkPoint {
	line: number;
	col?: number;
	offset?: number;
}

/** A note's parsed references, as `metadataCache.getFileCache` reports them. */
export interface NoteCache {
	links?: LinkRef[];
	embeds?: LinkRef[];
	frontmatterLinks?: { link: string; key?: string }[];
}

/**
 * The links and embeds of a note as the metadata cache reports them,
 * positions and all, read off its text.
 * @param content - The note's text
 */
export function noteReferences(
	content: string,
): Required<Pick<CachedMetadata, 'links' | 'embeds' | 'frontmatterLinks'>> {
	const found: ReturnType<typeof noteReferences> = {
		links: [],
		embeds: [],
		frontmatterLinks: [],
	};

	// A link in the properties block is a property's value, which the cache
	// reports apart from the body's, with no position.
	const frontmatterEnd = content.startsWith('---\n')
		? content.indexOf('\n---', 4)
		: -1;
	let offset = 0;

	content.split('\n').forEach((line, index) => {
		for (const match of line.matchAll(
			/(!?)\[\[([^\]|]+)(?:\|[^\]]*)?\]\]/g,
		)) {
			const start = offset + match.index;
			const link = match[2] ?? '';

			if (start < frontmatterEnd) {
				found.frontmatterLinks.push({
					link,
					key: 'audio',
					original: match[0],
				});
				continue;
			}

			(match[1] ? found.embeds : found.links).push({
				link,
				original: match[0],
				position: {
					start: { line: index, col: match.index, offset: start },
					end: {
						line: index,
						col: match.index + match[0].length,
						offset: start + match[0].length,
					},
				},
			});
		}
		offset += line.length + 1;
	});

	return found;
}
