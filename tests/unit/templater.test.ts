/**
 * Unit tests for running Templater commands through the Templater plugin.
 * @module tests/unit/templater.test
 */

import { type App, TFile } from 'obsidian';
import {
	hasTemplaterCommands,
	runTemplater,
	TemplaterOutcome,
} from 'src/obsidian/templater';
import { withTemplaterCommandsRun } from 'src/transcription/templaterStep';
import { silenceConsole } from '../helpers/doubles';
import { noticeMessages } from '../mocks/obsidian';

/** The note a recording is in, which `tp.file` describes. */
const target = Object.assign(new TFile(), {
	path: 'Meetings/standup.md',
	extension: 'md',
});

/** A recording, which is no note. */
const recording = Object.assign(new TFile(), {
	path: 'Recordings/standup.webm',
	extension: 'webm',
});

/**
 * An app with a Templater that processes every text it is given into the
 * path of the file it runs for, and a vault holding the target note.
 */
function appWithTemplater(): {
	app: App;
	parse_template: jest.Mock;
} {
	const parse_template = jest.fn(
		(config: TFile, text: string): Promise<string> =>
			Promise.resolve(text.replace('<% tp.file.path %>', config.path)),
	);
	const app = {
		plugins: {
			getPlugin: () => ({
				templater: {
					create_running_config: (_t: unknown, file: TFile) => file,
					parse_template,
				},
			}),
		},
		vault: {
			getFileByPath: (path: string) =>
				path === target.path ? target : null,
		},
	} as unknown as App;
	return { app, parse_template };
}

/**
 * An app whose plugin registry answers with the given plugin.
 * @param plugin - What `getPlugin` gives; undefined for no registry at all
 */
function appWith(plugin?: unknown): App {
	return (plugin === undefined
		? {}
		: { plugins: { getPlugin: () => plugin } }) as unknown as App;
}

describe('hasTemplaterCommands', () => {
	it.each([
		['<% tp.file.title %>', true],
		['<%* tR += "x" %>', true],
		['<%\n tp.date.now() \n%>', true],
		['{{title}} and 5 % 2', false],
	])('reads %p as holding a command: %p', (text, expected) => {
		expect(hasTemplaterCommands(text)).toBe(expected);
	});
});

describe('runTemplater', () => {
	it('does not look for Templater when the text has no command', async () => {
		const getPlugin = jest.fn();
		const app = { plugins: { getPlugin } } as unknown as App;

		await expect(runTemplater(app, '# {{title}}', target)).resolves.toEqual(
			{
				text: '# {{title}}',
				outcome: TemplaterOutcome.NoCommands,
			},
		);
		expect(getPlugin).not.toHaveBeenCalled();
	});

	it.each([
		['no plugin registry', appWith()],
		['Templater not enabled', appWith(null)],
		['a Templater without the processing API', appWith({ templater: {} })],
	])('reads %s as Templater missing', async (_label, app) => {
		await expect(
			runTemplater(app, '<% tp.file.title %>', target),
		).resolves.toEqual({
			text: '<% tp.file.title %>',
			outcome: TemplaterOutcome.Missing,
		});
	});

	it.each([
		['no target', null],
		['a target that is no note, such as a recording', recording],
	])(
		'leaves the commands as typed, without asking Templater, for %s',
		async (_label, file) => {
			const { app, parse_template } = appWithTemplater();

			await expect(
				runTemplater(app, '<% tp.file.path %>', file),
			).resolves.toEqual({
				text: '<% tp.file.path %>',
				outcome: TemplaterOutcome.NoNote,
			});
			expect(parse_template).not.toHaveBeenCalled();
		},
	);

	it('asks Templater to process the text on its own, for the target', async () => {
		const create_running_config = jest.fn(() => 'config');
		const parse_template = jest.fn(() => Promise.resolve('standup'));
		const app = appWith({
			templater: { create_running_config, parse_template },
		});

		await expect(
			runTemplater(app, '<% tp.file.title %>', target),
		).resolves.toEqual({
			text: 'standup',
			outcome: TemplaterOutcome.Processed,
		});
		expect(create_running_config).toHaveBeenCalledWith(
			undefined,
			target,
			4,
		);
		expect(parse_template).toHaveBeenCalledWith(
			'config',
			'<% tp.file.title %>',
		);
	});
});

describe('withTemplaterCommandsRun', () => {
	/** A template whose command writes the path of its note. */
	const PLAIN = { name: 'Plain', body: 'From <% tp.file.path %>' };

	it('runs the commands for the note the recording is in', async () => {
		const { app } = appWithTemplater();

		const run = await withTemplaterCommandsRun(app, target.path, PLAIN);

		expect(run.template).toBe('From Meetings/standup.md');
		expect(run.notePath()).toBe('Meetings/standup.md');
	});

	/** Where the template's rename command moves the note. */
	const RENAMED = 'Meetings/2026-11-30 sync.md';

	it.each([
		['processed them', () => Promise.resolve('# Sync'), false],
		['failed after it', () => Promise.reject(new Error('tp.x')), false],
		// Templater awaits its commands together, so one that fails, or a
		// `<%* %>` that does not await, leaves the rename running.
		[
			'failed while it was still running',
			() => Promise.reject(new Error('tp.x')),
			true,
		],
		[
			'settled while it was still running',
			() => Promise.resolve('# Sync'),
			true,
		],
	])(
		'gives the path a command renamed the note to, when Templater %s',
		async (_label, after, running) => {
			silenceConsole('warn');
			const note = Object.assign(new TFile(), {
				path: 'Meetings/standup.md',
				extension: 'md',
			});
			let renamed = Promise.resolve();
			const app = {
				plugins: {
					getPlugin: () => ({
						templater: {
							create_running_config: () => 'config',
							parse_template: () => {
								// Obsidian renames the file object in place,
								// once the rename on disk is done.
								renamed = new Promise((resolve) => {
									const rename = (): void => {
										note.path = RENAMED;
										resolve();
									};
									if (running) {
										setTimeout(rename, 0);
									} else {
										rename();
									}
								});
								return after();
							},
						},
					}),
				},
				vault: { getFileByPath: () => note },
			} as unknown as App;

			const run = await withTemplaterCommandsRun(app, note.path, {
				name: 'Sync',
				body: '<% tp.file.rename("2026-11-30 sync") %># Sync',
			});
			await renamed;

			expect(run.notePath()).toBe(RENAMED);
		},
	);

	it('leaves them as typed, and says why, for a recording in no note', async () => {
		const { app, parse_template } = appWithTemplater();

		const run = await withTemplaterCommandsRun(app, '', PLAIN);

		expect(run.template).toBe('From <% tp.file.path %>');
		expect(run.notePath()).toBe('');
		expect(parse_template).not.toHaveBeenCalled();
		expect(noticeMessages()).toContain(
			'The note template "Plain" has Templater commands, and they run only for a recording in a note, so they were left as they are.',
		);
	});
});
