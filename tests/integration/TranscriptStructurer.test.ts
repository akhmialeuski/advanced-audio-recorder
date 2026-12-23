/**
 * Tests structuring a recording's existing transcript with a note template:
 * the note it inserts under the transcript heading, the chapters it offers
 * the template, the record of the template applied, and what it says when it
 * cannot finish.
 * @module tests/integration/TranscriptStructurer.test
 */

import { App } from 'obsidian';
import type { TranscriptLinesSource } from 'src/chapters/transcriptSources';
import { LLM_PROVIDER_IDS } from 'src/constants';
import type { PlayerMarker } from 'src/markers/markerModel';
import { EngineLabel } from 'src/providers/providers';
import type { Profile } from 'src/settings/profiles';
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import type { LlmProvider } from 'src/transcription/llm/LlmProvider';
import type { LlmPrompt } from 'src/transcription/llmPostProcess';
import {
	TranscriptStructurer,
	transcriptFromLines,
} from 'src/transcription/TranscriptStructurer';
import {
	CancellationSource,
	type CancellationToken,
} from 'src/utils/cancellation';
import { completed } from '../helpers/llmDoubles';
import { silenceConsole } from '../helpers/doubles';
import { asMockVault, fileAt } from '../helpers/obsidianMock';
import {
	enableTemplater,
	renamingFirst,
	renamingWhileFailing,
	linksFromTheirNote,
	type TemplaterStandIn,
} from '../helpers/templater';

const recording = fileAt('Meetings/standup.webm');

/** The note the result goes into. */
const NOTE_PATH = 'Meetings/Weekly sync.md';

/** What the recording said, as a note held it. */
const SOURCE: TranscriptLinesSource = {
	lines: [
		{ time: 0, text: 'Anna: The deck is late.' },
		{ time: 65, text: 'Ben: I send it Friday.' },
	],
	origin: NOTE_PATH,
};

/** Structures the recording's transcript into its note with the template. */
const REQUEST = {
	file: recording,
	notePath: NOTE_PATH,
	templateId: 'tpl',
	source: SOURCE,
};

/** A template that writes the chapters it is given and a summary. */
const TEMPLATE: Profile = {
	id: 'tpl',
	kind: 'llmTemplate',
	name: 'Sync',
	body: [
		'{{#if chapters}}### Chapters',
		'',
		'{{chapters}}',
		'',
		'{{/if}}### Summary',
		'',
		'{{#part "summary" format="bullets"}}The points.{{/part}}',
	].join('\n'),
};

/** One chapter and one bookmark, of which only the chapter is listed. */
const MARKERS: PlayerMarker[] = [
	{ id: 'c1', time: 65, label: 'Deck', kind: 'chapter' },
	{ id: 'b1', time: 10, label: 'Funny', kind: 'bookmark' },
];

/**
 * A structurer over a vault holding the recording and the note.
 * @param options - The markers the recording has, the LLM's answer, the
 *   template's body, changes to the profiles, a Templater stand-in, and the
 *   cancellation the plugin's unload pulls
 */
function build(
	options: {
		markers?: PlayerMarker[];
		answer?: string | Error;
		body?: string;
		profiles?: (settings: AudioRecorderSettings) => void;
		templater?: TemplaterStandIn;
		unloadToken?: CancellationToken;
	} = {},
) {
	const app = new App();
	asMockVault(app.vault).seed([
		{ path: recording.path, data: new ArrayBuffer(8) },
		{ path: NOTE_PATH, content: 'Notes' },
	]);

	app.metadataCache.getFileCache = jest.fn(() => ({
		frontmatter: {},
		tags: [],
	}));

	const settings = mergeSettings({ transcriptHeading: '## Meeting' });
	settings.profiles = [
		...settings.profiles,
		{ ...TEMPLATE, body: options.body ?? TEMPLATE.body },
	];
	options.profiles?.(settings);

	const answer = options.answer ?? '{"summary": ["Deck moves to Friday"]}';
	const llm: LlmProvider & { complete: jest.Mock } = {
		id: LLM_PROVIDER_IDS.GEMINI,
		label: EngineLabel.Gemini,
		complete: jest.fn(() =>
			answer instanceof Error
				? Promise.reject(answer)
				: Promise.resolve(completed(answer)),
		),
	};

	const sidecar = {
		getMarkers: jest.fn().mockResolvedValue(options.markers ?? []),
		recordAppliedTemplate: jest.fn().mockResolvedValue(undefined),
	};

	const structurer = new TranscriptStructurer(app, () => settings, sidecar, {
		createLlm: () => llm,
		unloadToken: options.unloadToken,
	});

	if (options.templater) {
		enableTemplater(app, options.templater);
	}

	return { app, structurer, sidecar, llm };
}

/**
 * The note's text after a run.
 * @param app - The app the run wrote through
 */
async function noteText(app: App): Promise<string> {
	const note = app.vault.getFileByPath(NOTE_PATH);
	return note ? app.vault.read(note) : '';
}

/**
 * A template that brings its part in through Templater, and the prompt
 * profile that part names, kept in a note.
 * @param settings - The run's settings
 * @param sourcePath - The prompt profile's note
 */
function includedPart(
	settings: AudioRecorderSettings,
	sourcePath: string,
): void {
	const template = settings.profiles.find((profile) => profile.id === 'tpl');
	Object.assign(template ?? {}, {
		body: '<% tp.file.include("[[Parts]]") %>',
	});
	settings.profiles.push({
		id: 'points',
		kind: 'llmCustom',
		name: 'Points',
		body: 'The stored copy of the prompt.',
		sourcePath,
	});
}

/**
 * A Templater stand-in whose include brings in one part naming the prompt
 * profile {@link includedPart} adds; a template without the include is
 * left as it is.
 */
const includePart: TemplaterStandIn = (_app, _target, text) =>
	Promise.resolve(
		text.replace(
			'<% tp.file.include("[[Parts]]") %>',
			'{{part "summary" format="bullets" profile="Points"}}',
		),
	);

describe('TranscriptStructurer', () => {
	it('inserts the note under the transcript heading, with the chapters the recording has', async () => {
		const { app, structurer, sidecar, llm } = build({ markers: MARKERS });

		const outcome = await structurer.structure(REQUEST);

		expect(outcome).toEqual({
			written: true,
			message: `Structured standup.webm with "Sync" into ${NOTE_PATH}.`,
		});
		const text = await noteText(app);
		expect(text).toContain('## Meeting');
		expect(text).toContain(
			'### Chapters\n\n- 1:05 Deck\n\n### Summary\n\n- Deck moves to Friday',
		);
		expect(text).not.toContain('Funny');
		const prompt = llm.complete.mock.calls[0]?.[0] as LlmPrompt;
		expect(prompt.user).toBe(
			'[0:00] Anna: The deck is late.\n[1:05] Ben: I send it Friday.',
		);
		expect(sidecar.recordAppliedTemplate).toHaveBeenCalledWith(
			recording.path,
			expect.objectContaining({ profileId: 'tpl', name: 'Sync' }),
		);
	});

	// The run reads the notes of the template, of the prompt profiles its
	// parts name and of the dictionary whose terms it sends; one that is gone
	// leaves the text last read from it, which the run says, as a
	// transcription run does.
	it.each([
		[
			'the template',
			(settings: AudioRecorderSettings) => {
				const template = settings.profiles.find(
					(profile) => profile.id === 'tpl',
				);
				Object.assign(template ?? {}, { sourcePath: 'Gone/Sync.md' });
			},
		],
		[
			'a prompt profile a part names',
			(settings: AudioRecorderSettings) => {
				const template = settings.profiles.find(
					(profile) => profile.id === 'tpl',
				);
				Object.assign(template ?? {}, {
					body: '{{part "summary" format="bullets" profile="Points"}}',
				});
				settings.profiles.push({
					id: 'points',
					kind: 'llmCustom',
					name: 'Points',
					body: 'The points.',
					sourcePath: 'Gone/Points.md',
				});
			},
		],
		[
			'a prompt profile only a part a Templater command wrote names',
			(settings: AudioRecorderSettings) => {
				includedPart(settings, 'Gone/Points.md');
			},
		],
		[
			'the dictionary whose terms it sends',
			(settings: AudioRecorderSettings) => {
				settings.transcriptionAdvancedSettingsEnabled = true;
				settings.profiles.push({
					id: 'terms',
					kind: 'dictionary',
					name: 'Terms',
					body: 'Kubernetes',
					sourcePath: 'Gone/Terms.md',
				});
				settings.selectedProfileIds = {
					...settings.selectedProfileIds,
					dictionary: 'terms',
				};
			},
		],
	])(
		'says the note of %s is gone, and still writes',
		async (_case, profiles) => {
			const { structurer } = build({ profiles, templater: includePart });

			const outcome = await structurer.structure(REQUEST);

			expect(outcome.written).toBe(true);
			expect(outcome.message).toMatch(
				new RegExp(
					`Gone/\\w+\\.md.*text last read from it is used\\. Structured standup\\.webm with "Sync" into ${NOTE_PATH}\\.$`,
				),
			);
		},
	);

	it('reports the note written when the sidecar refuses the record of the template', async () => {
		const { app, structurer, sidecar } = build();
		sidecar.recordAppliedTemplate.mockRejectedValue(new Error('paused'));
		const warn = jest
			.spyOn(console, 'warn')
			.mockImplementation(() => undefined);

		const outcome = await structurer.structure(REQUEST);

		expect(outcome).toEqual({
			written: true,
			message: `Structured standup.webm with "Sync" into ${NOTE_PATH}.`,
		});
		expect(await noteText(app)).toContain('- Deck moves to Friday');
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining('Could not record the template applied'),
			expect.any(Error),
		);
		warn.mockRestore();
	});

	it('writes the transcript under the chapters of the recording when asked', async () => {
		const { app, structurer } = build({
			markers: MARKERS,
			body: '{{transcript chapters=2}}',
		});

		await structurer.structure(REQUEST);

		expect(await noteText(app)).toContain(
			'0:00 Anna: The deck is late.\n\n## Deck\n\n1:05 Ben: I send it Friday.',
		);
	});

	it('writes no chapters for a recording without them', async () => {
		const { app, structurer } = build();

		await structurer.structure(REQUEST);

		const text = await noteText(app);
		expect(text).not.toContain('Chapters');
		expect(text).toContain('### Summary\n\n- Deck moves to Friday');
	});

	it.each([
		[
			'a template that is gone',
			{ templateId: 'gone' },
			{},
			'That note template no longer exists.',
		],
		[
			'a note that is gone',
			{ notePath: 'Meetings/Gone.md' },
			{},
			'Could not write to Meetings/Gone.md',
		],
		[
			'a model that cannot be reached',
			{},
			{ answer: new Error('timeout') },
			'Could not structure the transcript: timeout',
		],
		[
			'a template that cannot be rendered',
			{},
			{ body: '{{#part "a"}}x{{/part}}{{#part "a"}}y{{/part}}' },
			'The note template "Sync" could not be rendered (Two parts are named "a"',
		],
	])(
		'says so for %s, and records nothing',
		async (_case, request, options, message) => {
			const { structurer, sidecar } = build(options);
			const warn = jest
				.spyOn(console, 'warn')
				.mockImplementation(() => undefined);

			const outcome = await structurer.structure({
				...REQUEST,
				...request,
			});

			expect(outcome.written).toBe(false);
			expect(outcome.message).toContain(message);
			expect(sidecar.recordAppliedTemplate).not.toHaveBeenCalled();
			warn.mockRestore();
		},
	);

	it.each([
		[
			'during the model call',
			(abort: AbortController) => {
				const built = build();
				built.llm.complete.mockImplementation(() => {
					abort.abort();
					return Promise.reject(new Error('aborted'));
				});
				return built;
			},
		],
		[
			'while Templater works, for a template with no model part',
			(abort: AbortController) =>
				build({
					body: '# <% x %>',
					templater: () => {
						abort.abort();
						return Promise.resolve('# done');
					},
				}),
		],
	])(
		'says a run cancelled %s was cancelled, and writes nothing',
		async (_when, arrange) => {
			const abort = new AbortController();
			const { app, structurer } = arrange(abort);

			const outcome = await structurer.structure({
				file: recording,
				notePath: NOTE_PATH,
				templateId: 'tpl',
				source: SOURCE,
				signal: abort.signal,
			});

			expect(outcome).toEqual({
				written: false,
				message: 'Structuring cancelled.',
			});
			expect(await noteText(app)).toBe('Notes');
		},
	);

	it('asks the model nothing once the plugin was unloaded', async () => {
		const unloading = new CancellationSource();
		const { app, structurer, llm } = build({
			unloadToken: unloading.token,
		});
		unloading.cancel();

		const outcome = await structurer.structure({
			file: recording,
			notePath: NOTE_PATH,
			templateId: 'tpl',
			source: SOURCE,
		});

		expect(outcome.message).toBe('Structuring cancelled.');
		expect(llm.complete).not.toHaveBeenCalled();
		expect(await noteText(app)).toBe('Notes');
	});
});

describe('TranscriptStructurer with Templater commands in the template', () => {
	/** Where the rename command of the template moves the note. */
	const RENAMED = 'Meetings/2026-11-30 sync.md';

	/** A rename that is still running when Templater settles. */
	let renaming: Promise<void> = Promise.resolve();

	it.each([
		['before Templater settled', renamingFirst(RENAMED)],
		// The model answers once the rename left running is done.
		[
			'while a later command failed',
			renamingWhileFailing(RENAMED, (rename) => {
				renaming = rename;
			}),
		],
	])(
		'writes into the note a command renamed %s, and calls the model once',
		async (_label, templater) => {
			silenceConsole('warn');
			const { app, structurer, llm } = build({
				body: `<% tp.file.rename("2026-11-30 sync") %>${TEMPLATE.body}`,
				templater,
			});
			const answer = llm.complete.getMockImplementation();
			llm.complete.mockImplementation(async (...args: unknown[]) => {
				await renaming;
				return answer?.(...args);
			});

			const outcome = await structurer.structure(REQUEST);

			expect(outcome).toEqual({
				written: true,
				message: `Structured standup.webm with "Sync" into ${RENAMED}.`,
			});
			const note = app.vault.getFileByPath(RENAMED);
			expect(note && (await app.vault.read(note))).toContain(
				'### Summary\n\n- Deck moves to Friday',
			);
			expect(llm.complete).toHaveBeenCalledTimes(1);
		},
	);

	it('writes the recording link from the folder a move left running took the note to', async () => {
		silenceConsole('warn');
		const moved = 'Clients/Acme/Weekly sync.md';
		const { app, structurer, llm } = build({
			body: `<%* tp.file.move("Clients/Acme/Weekly sync") %>From {{recordingLink}}\n\n${TEMPLATE.body}`,
			templater: renamingWhileFailing(moved, (rename) => {
				renaming = rename;
			}),
		});
		linksFromTheirNote(app);
		const answer = llm.complete.getMockImplementation();
		llm.complete.mockImplementation(async (...args: unknown[]) => {
			await renaming;
			return answer?.(...args);
		});

		await structurer.structure(REQUEST);

		const note = app.vault.getFileByPath(moved);
		expect(note && (await app.vault.read(note))).toContain(
			`From [standup.webm](${moved} -> ${recording.path})`,
		);
	});

	it('writes nothing, and records nothing, for a template its commands leave empty', async () => {
		const { app, structurer, sidecar, llm } = build({
			body: '<%* if (false) { %>## Commitments<%* } %>',
			templater: () => Promise.resolve(''),
		});

		const outcome = await structurer.structure(REQUEST);

		expect(outcome).toEqual({
			written: false,
			message:
				'The note template "Sync" came out empty, so nothing was written.',
		});
		expect(await noteText(app)).toBe('Notes');
		expect(sidecar.recordAppliedTemplate).not.toHaveBeenCalled();
		expect(llm.complete).not.toHaveBeenCalled();
	});

	it('names a missing template note when the template came out empty', async () => {
		const { app, structurer } = build({
			body: '',
			profiles: (settings) => {
				const template = settings.profiles.find(
					(profile) => profile.id === 'tpl',
				);
				Object.assign(template ?? {}, { sourcePath: 'Gone/Sync.md' });
			},
		});

		const outcome = await structurer.structure(REQUEST);

		expect(outcome.written).toBe(false);
		expect(outcome.message).toMatch(
			/Gone\/Sync\.md.*text last read from it is used\. The note template "Sync" came out empty, so nothing was written\.$/,
		);
		expect(await noteText(app)).toBe('Notes');
	});

	it('sends the prompt note of a part only the commands wrote', async () => {
		const { app, structurer, llm } = build({
			profiles: (settings) => {
				includedPart(settings, 'Prompts/Points.md');
			},
			templater: includePart,
		});
		asMockVault(app.vault).seed([
			{
				path: 'Prompts/Points.md',
				content: 'The prompt as the note has it.',
			},
		]);

		await structurer.structure(REQUEST);

		const prompt = JSON.stringify(llm.complete.mock.calls[0]?.[0]);
		expect(prompt).toContain('The prompt as the note has it.');
		expect(prompt).not.toContain('The stored copy of the prompt.');
	});
});

describe('transcriptFromLines', () => {
	it('makes a segment of each line, ending where the next begins', () => {
		expect(transcriptFromLines({ ...SOURCE, language: 'en' })).toEqual({
			segments: [
				{ start: 0, end: 65, text: 'Anna: The deck is late.' },
				{ start: 65, end: 65, text: 'Ben: I send it Friday.' },
			],
			speakers: [],
			language: 'en',
		});
	});
});
