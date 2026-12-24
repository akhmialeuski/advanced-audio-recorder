/**
 * The recordings base from the plugin's side: the command makes it in the
 * recordings folder, and the view the plugin registered lists the recordings
 * until the plugin is unloaded.
 * @module tests/e2e/recordingsBase.e2e.test
 */

import { App } from 'obsidian';
import { COMMAND_IDS, RECORDINGS_BASES_VIEW_TYPE } from 'src/constants';
import { probeDurationSeconds } from 'src/utils/AudioFileAnalyzer';
import { defined } from '../helpers/assertions';
import { drainPromises } from '../helpers/async';
import { textOf } from '../helpers/dom';
import {
	asMockApp,
	asMockPlugin,
	asMockWorkspace,
} from '../helpers/obsidianMock';
import { loadPlugin, type LoadedPlugin } from '../helpers/pluginHarness';
import { openBase, seedFiles, type OpenBase } from '../helpers/recordingsBase';
import { RECORDINGS_BASE } from '../helpers/selectors';

// The container probe reads real media, which jsdom cannot play; what is
// under test is what the list makes of its answer.
jest.mock('src/utils/AudioFileAnalyzer', () => ({
	...jest.requireActual<object>('src/utils/AudioFileAnalyzer'),
	probeDurationSeconds: jest.fn(),
}));

const TAKE = 'Meetings/take.webm';

/** The plugin loaded over a vault with one recording, its list opened. */
async function createSut(): Promise<
	LoadedPlugin & { base: OpenBase; openAnother: () => OpenBase }
> {
	jest.mocked(probeDurationSeconds).mockResolvedValue(75);
	const app = new App();
	seedFiles(app, [TAKE]);
	const loaded = await loadPlugin({ saveFolder: 'Recordings' }, app);
	const { factory } = defined(
		asMockApp(app).bases.getRegistration(RECORDINGS_BASES_VIEW_TYPE),
		'the view',
	);
	const openAnother = (): OpenBase => openBase(app, factory);

	return { ...loaded, base: openAnother(), openAnother };
}

describe('the recordings base', () => {
	it('is made in the recordings folder and opened from the palette', async () => {
		const { plugin, app } = await createSut();

		asMockPlugin(plugin).invokeCommand(COMMAND_IDS.openRecordingsBase);
		await drainPromises();

		expect(
			asMockWorkspace(app.workspace).leaf.openFile,
		).toHaveBeenCalledWith(
			expect.objectContaining({ path: 'Recordings/Recordings.base' }),
		);
	});

	it('reads the length of a recording once for every open list', async () => {
		const { base, openAnother } = await createSut();
		const second = openAnother();

		await base.update({ groups: [{ paths: [TAKE] }] });
		await second.update({ groups: [{ paths: [TAKE] }] });

		expect(textOf(second.el, RECORDINGS_BASE.cell(TAKE, 'length'))).toBe(
			'1:15',
		);
		expect(probeDurationSeconds).toHaveBeenCalledTimes(1);
	});

	it('lets go of an open list when the plugin is unloaded', async () => {
		const { base, plugin } = await createSut();
		await base.update({ groups: [{ paths: [TAKE] }] });

		plugin.unload();

		expect(textOf(base.el, RECORDINGS_BASE.empty)).toContain(
			'was turned off',
		);
	});
});
