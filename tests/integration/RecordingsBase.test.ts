/**
 * Tests for the recordings base: the view is registered with Bases once, the
 * command makes the base once and opens it after, and a vault with Bases
 * turned off is told what to turn on.
 */

import { App, parseYaml } from 'obsidian';
import { RecordingsBase, recordingsBaseText } from 'src/bases/RecordingsBase';
import { AUDIO_EXTENSIONS, RECORDINGS_BASES_VIEW_TYPE } from 'src/constants';
import { RecordingSidecarStore } from 'src/sidecar/RecordingSidecarStore';
import { defined } from '../helpers/assertions';
import { textOf } from '../helpers/dom';
import {
	asMockApp,
	asMockPlugin,
	mockPluginHost,
} from '../helpers/obsidianMock';
import { openBase, seedFiles } from '../helpers/recordingsBase';
import { RECORDINGS_BASE } from '../helpers/selectors';

/** The base as a plugin makes it, with Bases on unless told. */
function createSut(options: { basesOff?: boolean; folder?: string } = {}): {
	base: RecordingsBase;
	app: App;
	plugin: ReturnType<typeof asMockPlugin>;
} {
	const app = new App();
	const host = mockPluginHost(app);
	const plugin = asMockPlugin(host);
	plugin.basesEnabled = !options.basesOff;
	const base = new RecordingsBase(host, {
		app,
		sidecar: new RecordingSidecarStore(app),
		readDuration: () => Promise.resolve(null),
		recordingsFolder: () => options.folder ?? 'Recordings',
	});
	return { base, app, plugin };
}

describe('the base the command writes', () => {
	it('holds every audio file, newest first, in the recordings view', () => {
		const base = parseYaml(recordingsBaseText());

		expect(base).toMatchObject({
			filters: {
				or: AUDIO_EXTENSIONS.map(
					(extension) => `file.ext == "${extension}"`,
				),
			},
			views: [
				{
					type: RECORDINGS_BASES_VIEW_TYPE,
					sort: [{ property: 'file.ctime', direction: 'DESC' }],
				},
			],
		});
	});
});

describe('opening the recordings base', () => {
	it.each([
		{ folder: 'Recordings', path: 'Recordings/Recordings.base' },
		{ folder: '', path: 'Recordings.base' },
	])('creates $path and opens it', async ({ folder, path }) => {
		const { base, app } = createSut({ folder });

		await expect(base.open()).resolves.toEqual({
			value: `Created ${path}.`,
		});

		expect(asMockApp(app).workspace.leaf.openFile).toHaveBeenCalledWith(
			app.vault.getFileByPath(path),
		);
	});

	it('opens the base that is there as the user left it', async () => {
		const { base, app } = createSut();
		await base.open();

		await expect(base.open()).resolves.toEqual({
			value: 'Opened Recordings/Recordings.base.',
		});

		expect(app.vault.create).toHaveBeenCalledTimes(1);
	});

	it('writes nothing while Bases is off, and works once it is on', async () => {
		const { base, app, plugin } = createSut({ basesOff: true });

		await expect(base.open()).resolves.toEqual({
			refusal: expect.stringContaining('Bases core plugin is off'),
		});
		expect(app.vault.create).not.toHaveBeenCalled();

		plugin.basesEnabled = true;
		await expect(base.open()).resolves.toHaveProperty('value');
	});

	it('says why the base could not be made', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const { base, app } = createSut();
		jest.mocked(app.vault.create).mockRejectedValue(new Error('disk full'));

		await expect(base.open()).resolves.toEqual({
			refusal: expect.stringContaining('disk full'),
		});
	});
});

describe('the view in Bases', () => {
	it('is registered once, however often it is asked for', () => {
		const { base, plugin } = createSut();
		const register = jest.spyOn(plugin, 'registerBasesView');

		base.register();
		base.register();

		expect(register).toHaveBeenCalledTimes(1);
	});

	it('is taken out of the open bases on release, and only of those', async () => {
		const { base, app, plugin } = createSut();
		base.register();
		seedFiles(app, ['a.webm']);
		const { factory } = defined(
			plugin.registeredBasesViews.get(RECORDINGS_BASES_VIEW_TYPE),
			'the view',
		);
		const closed = openBase(app, factory);
		closed.close();
		const open = openBase(app, factory);
		await open.update({ groups: [{ paths: ['a.webm'] }] });

		base.release();

		expect(textOf(open.el, RECORDINGS_BASE.empty)).toContain(
			'was turned off',
		);
		expect(closed.el.childElementCount).toBe(1);
		expect(textOf(closed.el, RECORDINGS_BASE.view)).toBe('');
	});
});
