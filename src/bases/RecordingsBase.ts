/**
 * The recordings view as the plugin offers it: registered with Bases, and a
 * ready base that shows it, made by one command.
 * @module bases/RecordingsBase
 */

import { normalizePath, stringifyYaml } from 'obsidian';
import type {
	App,
	BasesConfigFile,
	BasesConfigFileView,
	BasesSortConfig,
	Plugin,
	TFile,
} from 'obsidian';
import { ensureFolderExists } from '../audio/RecordingFileManager';
import {
	AUDIO_EXTENSIONS,
	PLUGIN_LOG_PREFIX,
	RECORDINGS_BASES_VIEW_TYPE,
} from '../constants';
import { errorMessage } from '../errors';
import { basesHasView } from '../obsidian/basesViews';
import { ICON_MIC } from '../ui/RibbonIcon';
import type { Refusable } from '../utils/refusal';
import {
	RecordingsBasesView,
	type RecordingsViewHost,
} from './RecordingsBasesView';

/** The view's name in Bases' list of layouts, and of the view in the base. */
const VIEW_NAME = 'Recordings';

/** The file the command makes, in the recordings folder. */
const BASE_FILE_NAME = 'Recordings.base';

/** Said when Bases is off, so there is nothing to show the base with. */
const BASES_OFF =
	'The Bases core plugin is off. Turn it on under Settings > Core plugins and run this again.';

/** What the base needs from the plugin. */
export interface RecordingsBaseHost extends RecordingsViewHost {
	readonly app: App;
	/** The folder recordings are saved in by default, '' for the vault root. */
	readonly recordingsFolder: () => string;
}

/**
 * The base the command writes: every audio file of the vault, newest first.
 * A plain base from then on, for the user to filter, sort and group.
 *
 * Bases keeps the sort of a view under `sort`, which the typings of the file
 * leave out and those of the view's config have.
 * @returns The text of the .base file
 */
export function recordingsBaseText(): string {
	const view: BasesConfigFileView & { sort: BasesSortConfig[] } = {
		type: RECORDINGS_BASES_VIEW_TYPE,
		name: VIEW_NAME,
		order: ['file.name', 'file.ctime'],
		sort: [{ property: 'file.ctime', direction: 'DESC' }],
	};

	const base: BasesConfigFile = {
		filters: {
			or: AUDIO_EXTENSIONS.map(
				(extension) => `file.ext == "${extension}"`,
			),
		},
		properties: {
			'file.name': { displayName: 'Name' },
			'file.ctime': { displayName: 'Date' },
		},
		views: [view],
	};

	return stringifyYaml(base);
}

/** Registers the view, and makes and opens the base. */
export class RecordingsBase {
	/** The views open now, to be released with the plugin. */
	private readonly views = new Set<RecordingsBasesView>();

	/**
	 * @param plugin - The plugin the view is registered on
	 * @param host - What the view and the command need from it
	 */
	constructor(
		private readonly plugin: Pick<Plugin, 'registerBasesView'>,
		private readonly host: RecordingsBaseHost,
	) {}

	/**
	 * Registers the view, unless Bases has it. Bases refuses while its core
	 * plugin is off and forgets the view when it is turned off, so the command
	 * asks again each time.
	 * @returns Whether Bases has the view
	 */
	register(): boolean {
		if (basesHasView(this.host.app, RECORDINGS_BASES_VIEW_TYPE)) {
			return true;
		}

		return this.plugin.registerBasesView(RECORDINGS_BASES_VIEW_TYPE, {
			name: VIEW_NAME,
			icon: ICON_MIC,
			factory: (controller, parent) => {
				const view = new RecordingsBasesView(
					controller,
					parent,
					this.host,
				);
				this.views.add(view);
				view.register(() => this.views.delete(view));
				return view;
			},
		});
	}

	/** Takes the view out of every open base, for the plugin's unload. */
	release(): void {
		for (const view of [...this.views]) {
			view.release();
		}
	}

	/**
	 * Opens the base of all recordings, made first when there is none. One
	 * that is there is opened as the user left it.
	 * @returns What was done, or why it was not
	 */
	async open(): Promise<Refusable<string>> {
		if (!this.register()) {
			return { refusal: BASES_OFF };
		}

		const { app } = this.host;
		const folder = this.host.recordingsFolder();
		const path = normalizePath(`${folder}/${BASE_FILE_NAME}`);

		try {
			const existing = app.vault.getFileByPath(path);
			const file = existing ?? (await this.create(folder, path));
			await app.workspace.getLeaf(false).openFile(file);

			return {
				value: `${existing ? 'Opened' : 'Created'} ${file.path}.`,
			};
		} catch (error) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Opening ${path} failed:`,
				error,
			);
			return {
				refusal: `Could not open ${path}: ${errorMessage(error)}`,
			};
		}
	}

	/** Writes the base into the recordings folder. */
	private async create(folder: string, path: string): Promise<TFile> {
		const { app } = this.host;
		await ensureFolderExists(folder, app);
		return app.vault.create(path, recordingsBaseText());
	}
}
