/**
 * Tests where a transcription run whose note a template writes puts it: the
 * properties its parts send to the frontmatter, the note written apart and
 * linked from the recording's note, and a run with no note to go into.
 * @module tests/integration/templateOutputRun.test
 */

import { LLM_PROVIDER_IDS, TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { EngineLabel } from 'src/providers/providers';
import type { Profile } from 'src/settings/profiles';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { noticeMessages } from '../mocks/obsidian';
import { transcribeFile } from 'src/transcription/runTranscription';
import type { TermsAction } from 'src/transcription/termsOffer';
import {
	type CancellationToken,
	CancellationSource,
} from 'src/utils/cancellation';
import { TranscriptionCancelledError } from 'src/transcription/TranscriptionService';
import { silenceConsole } from '../helpers/doubles';
import { recordingVault } from '../helpers/recordingVault';
import {
	enableTemplater,
	renamingFirst,
	renamingWhileFailing,
	linksFromTheirNote,
	type TemplaterStandIn,
} from '../helpers/templater';
import { completed } from '../helpers/llmDoubles';
import { fakeProvider, NO_DIARIZATION } from '../helpers/providerFixtures';

const STANDUP = 'Recordings/standup.webm';
const MEETING = 'Meetings/standup.md';
const OWN_NOTE = 'Recordings/standup - Sync.md';

/**
 * A template that writes a summary into the body, sends the decision to a
 * property, and the meeting's title, which no model is asked for, to another.
 */
const SYNC: Profile = {
	id: 'sync',
	kind: 'llmTemplate',
	name: 'Sync',
	body: [
		'## Summary',
		'',
		'{{#part "summary"}}The points.{{/part}}',
		'',
		'## Decision',
		'',
		'{{#part "decision" property="decision"}}What was decided.{{/part}}',
		'',
		'{{#part "meeting" property="meeting" model=false}}{{title}}{{/part}}',
	].join('\n'),
};

/**
 * Runs a transcription of the recording into the meeting note, or into none.
 * @param notePath - The recording's note; '' for none
 * @param settings - Settings over the template run's
 * @param options - The run's template body, a Templater stand-in that
 *   processes it, the run's cancellation, more profiles and notes, what
 *   the model waits for before it answers, links that name their note, the
 *   model's answer, what builds the notice's terms button, and the terms of
 *   the dictionary in use
 */
async function run(
	notePath: string,
	settings: Partial<AudioRecorderSettings> = {},
	options: {
		body?: string;
		parse?: TemplaterStandIn;
		token?: CancellationToken;
		profiles?: Profile[];
		notes?: Record<string, string>;
		beforeAnswer?: () => Promise<void>;
		links?: boolean;
		answer?: string;
		termsAction?: TermsAction;
		dictionary?: string;
	} = {},
) {
	const vault = recordingVault({
		recordings: [STANDUP],
		notes: {
			[MEETING]: '---\nstatus: draft\n---\n![[standup.webm]]',
			...options.notes,
		},
		settings: {
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
			whisperApiKey: 'sk-test',
			transcriptIncludeTimestamps: false,
			transcriptHeading: '## Notes',
			llmPostProcessEnabled: true,
			llmPostProcessTask: 'template',
			...settings,
		},
	});
	const dictionary: Profile = {
		id: 'glossary',
		kind: 'dictionary',
		name: 'Platform',
		body: options.dictionary ?? '',
	};
	vault.settings.profiles = [
		...vault.settings.profiles,
		{ ...SYNC, body: options.body ?? SYNC.body },
		...(options.profiles ?? []),
		dictionary,
	];
	if (options.dictionary !== undefined) {
		vault.settings.selectedProfileIds.dictionary = dictionary.id;
	}
	if (options.parse) {
		enableTemplater(vault.app, options.parse);
	}
	if (options.links) {
		linksFromTheirNote(vault.app);
	}
	vault.settings.selectedProfileIds.llmTemplate = SYNC.id;
	const complete = jest.fn(async () => {
		await options.beforeAnswer?.();
		return completed(
			options.answer ?? '{"summary": "Ship Friday.", "decision": "Go."}',
		);
	});
	const sidecar = {
		...vault.services.recordingSidecar,
		getSpeakers: jest.fn().mockResolvedValue([]),
		recordNoteOutput: jest.fn().mockResolvedValue(undefined),
		recordFileOutput: jest.fn().mockResolvedValue(undefined),
		recordProvenance: jest.fn().mockResolvedValue(undefined),
		setFailedParts: jest.fn().mockResolvedValue(undefined),
	};
	await transcribeFile(
		vault.app,
		() => vault.settings,
		vault.file(STANDUP),
		{
			notePathForLinks: notePath,
			sidecar: sidecar as never,
			token: options.token,
			termsAction: options.termsAction,
		},
		{
			createProvider: () =>
				fakeProvider({
					capabilities: NO_DIARIZATION,
					transcribe: () =>
						Promise.resolve({
							segments: [
								{ start: 0, end: 5, text: 'We ship Friday.' },
							],
						}),
				}),
			createLlm: () => ({
				id: LLM_PROVIDER_IDS.GEMINI,
				label: EngineLabel.Gemini,
				complete,
			}),
		},
	);
	return {
		read: (path: string): Promise<string> =>
			vault.app.vault.read(vault.file(path)),
		sidecar,
		complete,
	};
}

describe('a template run writing into the recording note', () => {
	it('writes the properties its parts name and leaves them out of the body', async () => {
		const { read, complete } = await run(MEETING);

		const note = await read(MEETING);
		expect(note).toMatch(
			/^---\nstatus: draft\ndecision: "Go\."\nmeeting: "standup"\n---\n/,
		);
		expect(note).toContain('## Notes\n\n## Summary\n\nShip Friday.');
		expect(note).not.toContain('## Decision');
		// The title is filled in, not asked for.
		expect(complete).toHaveBeenCalledTimes(1);
		expect(JSON.stringify(complete.mock.calls[0])).not.toContain(
			'"meeting"',
		);
	});
});

describe('a template run writing its note apart', () => {
	it('creates the note next to the recording, with the properties, and links it', async () => {
		const { read, sidecar } = await run(MEETING, {
			llmTemplateOutput: 'separate',
		});

		const own = await read(OWN_NOTE);
		expect(own).toMatch(/^---\ndecision: "Go\."\n/);
		expect(own).toContain('## Summary\n\nShip Friday.');
		expect(await read(MEETING)).toBe(
			'---\nstatus: draft\n---\n![[standup.webm]]\n\n## Notes\n\n[[standup - Sync]]\n',
		);
		// A later rename of speakers finds the transcript where it went.
		expect(sidecar.recordNoteOutput).toHaveBeenCalledWith(
			STANDUP,
			expect.objectContaining({ path: OWN_NOTE }),
		);
	});

	it('writes it apart when the run has no note to go into', async () => {
		const { read } = await run('');

		expect(await read(OWN_NOTE)).toContain('## Summary\n\nShip Friday.');
	});

	// The transcript destination says where the transcript goes; the note a
	// template built is not the transcript, and a transcript file would hold
	// none of the parts its calls were paid for.
	it.each([
		[
			'no note, the transcript in a file',
			'',
			{ transcriptDestination: 'file' },
		],
		[
			'a note, a linked file and output separate',
			MEETING,
			{ transcriptDestination: 'link', llmTemplateOutput: 'separate' },
		],
		[
			'a note and the transcript in a file',
			MEETING,
			{ transcriptDestination: 'file' },
		],
	] as const)(
		'writes it apart with %s',
		async (_label, notePath, settings) => {
			const { read } = await run(notePath, settings);

			expect(await read(OWN_NOTE)).toContain(
				'## Summary\n\nShip Friday.',
			);
		},
	);
});

describe('a template run whose Templater commands touch the note', () => {
	/** Where the template's rename command moves the meeting note. */
	const RENAMED = 'Meetings/2026-11-30 standup.md';

	/** A rename that is still running when Templater settles. */
	let renaming: Promise<void> = Promise.resolve();

	it.each([
		[
			'before Templater settled',
			renamingFirst(RENAMED),
			/meeting: "2026-11-30 standup"/,
		],
		// The model answers once the rename left running is done.
		[
			'while a later command failed',
			renamingWhileFailing(RENAMED, (rename) => {
				renaming = rename;
			}),
			/decision: "Go\."/,
		],
	])(
		'writes into the note a command renamed %s, and records it there',
		async (_label, parse, property) => {
			silenceConsole('warn');
			const { read, sidecar, complete } = await run(
				MEETING,
				{},
				{
					body: `<% tp.file.rename("2026-11-30 standup") %>${SYNC.body}`,
					parse,
					beforeAnswer: () => renaming,
				},
			);

			const note = await read(RENAMED);
			expect(note).toMatch(property);
			expect(note).toContain('## Summary\n\nShip Friday.');
			expect(complete).toHaveBeenCalledTimes(1);
			expect(sidecar.recordNoteOutput).toHaveBeenCalledWith(
				STANDUP,
				expect.objectContaining({ path: RENAMED }),
			);
			expect(sidecar.recordFileOutput).not.toHaveBeenCalled();
		},
	);

	it('writes its links from the folder a move left running took the note to', async () => {
		const moved = 'Clients/Acme/standup.md';
		const { read } = await run(
			MEETING,
			{},
			{
				body: [
					'<%* tp.file.move("Clients/Acme/standup") %>From {{recordingLink}}',
					'',
					'{{#part "summary"}}The points.{{/part}}',
					'',
					'{{#each turns}}{{link}} {{text}}{{/each}}',
				].join('\n'),
				parse: renamingWhileFailing(moved, (rename) => {
					renaming = rename;
				}),
				beforeAnswer: () => renaming,
				links: true,
			},
		);

		const note = await read(moved);
		expect(note).toContain(`From [standup.webm](${moved} -> ${STANDUP})`);
		expect(note).toContain(
			`[0:00](${moved} -> ${STANDUP}#t=0) We ship Friday.`,
		);
		expect(note).not.toContain(`${MEETING} ->`);
	});

	it('writes nothing when cancelled while Templater works', async () => {
		const cancel = new CancellationSource();
		const written = run(
			MEETING,
			{},
			{
				body: '# <% x %>',
				parse: () => {
					cancel.cancel();
					return Promise.resolve('# done');
				},
				token: cancel.token,
			},
		);

		await expect(written).rejects.toBeInstanceOf(
			TranscriptionCancelledError,
		);
	});

	it.each([
		[
			'reads its note once the commands ran',
			{ 'Prompts/Points.md': 'The prompt as the note has it.' },
			'The prompt as the note has it.',
		],
		['says its note is gone', {}, 'The stored copy of the prompt.'],
	])(
		'for a prompt profile only a part a command wrote names, %s',
		async (_label, notes, sent) => {
			const sourcePath = Object.keys(notes)[0] ?? 'Gone/Points.md';
			const { complete } = await run(
				MEETING,
				{},
				{
					body: '<% tp.file.include("[[Parts]]") %>',
					parse: () =>
						Promise.resolve('{{part "summary" profile="Points"}}'),
					profiles: [
						{
							id: 'points',
							kind: 'llmCustom',
							name: 'Points',
							body: 'The stored copy of the prompt.',
							sourcePath,
						},
					],
					notes,
				},
			);

			expect(JSON.stringify(complete.mock.calls[0])).toContain(sent);
			expect(
				noticeMessages().some((message) =>
					message.includes('Gone/Points.md'),
				),
			).toBe(sourcePath === 'Gone/Points.md');
		},
	);
});

describe('the terms a template run collected', () => {
	/**
	 * Runs a template with a glossary part, the dictionary in use holding
	 * the given terms.
	 * @param dictionary - The dictionary profile's terms
	 */
	async function runWithGlossary(dictionary: string): Promise<jest.Mock> {
		const termsAction = jest.fn(() => ({
			label: 'Add terms',
			run: jest.fn(),
		}));
		await run(
			MEETING,
			{ transcriptionAdvancedSettingsEnabled: true },
			{
				body: '## Glossary\n\n{{#part "terms" format="terms"}}The terms.{{/part}}',
				answer: '{"terms": [{"term": "Argo CD", "definition": "Deploys."}, {"term": "Helm", "definition": "Packages."}]}',
				termsAction,
				dictionary,
			},
		);
		return termsAction;
	}

	it('offers the terms the dictionary lacks on the notice of the run', async () => {
		const termsAction = await runWithGlossary('Helm');

		expect(termsAction).toHaveBeenCalledWith(
			expect.objectContaining({ terms: ['Argo CD'] }),
		);
		expect(noticeMessages().join('\n')).toContain('Add terms');
	});

	it('offers nothing when the dictionary holds every term', async () => {
		const termsAction = await runWithGlossary('Helm\nargo cd');

		expect(termsAction).not.toHaveBeenCalled();
	});
});
