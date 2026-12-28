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
import { dictionaryTermsAction } from 'src/ui/DictionaryTermsModal';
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
const GLOSSARY_NOTE = 'Glossaries/Platform.md';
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
 *   the model waits for before it answers, given the plugin's live
 *   settings, links that name their note, the model's answer, whether the
 *   notice offers the terms collected, and the terms of the dictionary in
 *   use, typed or in the note it is read from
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
		beforeAnswer?: (live: AudioRecorderSettings) => Promise<void>;
		links?: boolean;
		answer?: string;
		offerTerms?: boolean;
		dictionary?: string;
		dictionaryNote?: string;
	} = {},
) {
	const vault = recordingVault({
		recordings: [STANDUP],
		notes: {
			[MEETING]: '---\nstatus: draft\n---\n![[standup.webm]]',
			...options.notes,
			...(options.dictionaryNote === undefined
				? {}
				: { [GLOSSARY_NOTE]: options.dictionaryNote }),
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
		...(options.dictionaryNote === undefined
			? {}
			: { sourcePath: GLOSSARY_NOTE }),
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
		await options.beforeAnswer?.(vault.settings);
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
	// A run holds a shallow copy of the settings taken as it starts, as
	// RecordingTranscriber hands it one.
	const taken = { ...vault.settings };
	await transcribeFile(
		vault.app,
		() => taken,
		vault.file(STANDUP),
		{
			notePathForLinks: notePath,
			sidecar: sidecar as never,
			token: options.token,
			termsAction: options.offerTerms
				? dictionaryTermsAction({
						app: vault.app,
						settings: vault.settings,
						saveSettings: () => Promise.resolve(),
						redrawSettings: () => undefined,
					})
				: undefined,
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

	it.each([
		{ kind: 'number', answer: 42, written: '42' },
		{ kind: 'number', answer: '42', written: '42' },
		{ kind: 'checkbox', answer: true, written: 'true' },
		{ kind: 'checkbox', answer: false, written: 'false' },
		{
			kind: 'list',
			answer: '- Ship in May, pending review',
			written: '["Ship in May, pending review"]',
		},
		{
			kind: 'list',
			answer: ['Ship in May, pending review'],
			written: '["Ship in May, pending review"]',
		},
		{
			kind: 'list',
			answer: ['Anna', 'Ben'],
			settings: 'callout="quote"',
			written: '["Anna","Ben"]',
		},
		{
			kind: 'list',
			answer: ['Anna', 'Ben'],
			settings: 'format="bullets" callout=true',
			written: '["Anna","Ben"]',
		},
		{
			kind: 'list',
			answer: ['Anna', 'Ben', 'Carl'],
			settings: 'max=2',
			written: '["Anna","Ben"]',
		},
		{
			kind: 'list',
			answer: [{ term: 'OKR', definition: 'Goals' }],
			settings: 'format="terms"',
			written: '["**OKR**: Goals"]',
		},
		{
			// A table is no list, so its property stays the text it is.
			kind: 'list',
			answer: [{ term: 'OKR', definition: 'Goals' }],
			settings: 'format="terms" layout="table"',
			written: JSON.stringify(
				'| Term | Definition |\n| ---- | ---------- |\n| OKR  | Goals      |',
			),
		},
	])(
		'writes a $kind the model answered as $answer with settings $settings',
		async ({ kind, answer, settings = '', written }) => {
			const { read } = await run(
				MEETING,
				{},
				{
					body: `{{#part "p" property="p" as="${kind}" ${settings}}}The value.{{/part}}\n{{#part "s"}}The points.{{/part}}`,
					answer: JSON.stringify({ p: answer, s: 'ok' }),
				},
			);

			expect(await read(MEETING)).toContain(`\np: ${written}\n---\n`);
		},
	);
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
	const GLOSSARY_PART =
		'## Glossary\n\n{{#part "terms" format="terms"}}The terms.{{/part}}';
	const ANSWER =
		'{"terms": [{"term": "Argo CD", "definition": "Deploys."}, {"term": "Helm", "definition": "Packages."}]}';

	/** Whether the notice of the run offered terms, and how many. */
	const offered = (): string | undefined =>
		noticeMessages()
			.join('\n')
			.match(/Add new terms to the dictionary \((\d+)\)/)?.[1];

	/**
	 * Runs a template with a glossary part, with a dictionary in use.
	 * @param over - The dictionary, the template and what happens meanwhile
	 */
	async function runWithGlossary(
		over: Parameters<typeof run>[2],
	): Promise<void> {
		await run(
			MEETING,
			{ transcriptionAdvancedSettingsEnabled: true },
			{
				body: GLOSSARY_PART,
				answer: ANSWER,
				offerTerms: true,
				dictionary: 'Helm',
				...over,
			},
		);
	}

	it('offers the terms the dictionary lacks on the notice of the run', async () => {
		await runWithGlossary({});

		expect(offered()).toBe('1');
	});

	it.each([
		['the dictionary holds every term', { dictionary: 'Helm\nargo cd' }],
		[
			'the dictionary grew while the run was in flight',
			{
				beforeAnswer: (live: AudioRecorderSettings) => {
					// As adding terms from another run's notice does: the
					// profiles are replaced, and the run's copy keeps the old.
					live.profiles = live.profiles.map((profile) =>
						profile.id === 'glossary'
							? { ...profile, body: 'Helm\nArgo CD' }
							: profile,
					);
					return Promise.resolve();
				},
			},
		],
		[
			'the note of the dictionary holds a term its stored text lacks',
			{ dictionaryNote: '- Helm\n- Argo CD\n' },
		],
	])('offers nothing when %s', async (_label, over) => {
		await runWithGlossary(over);

		expect(offered()).toBeUndefined();
	});

	// The note writes no more terms than max, so the button counts no more.
	it('offers only the terms the note writes when max cuts the answer', async () => {
		await runWithGlossary({
			body: '## Glossary\n\n{{#part "terms" format="terms" max=1}}The terms.{{/part}}',
			answer: '{"terms": [{"term": "Argo CD", "definition": "Deploys."}, {"term": "Kafka", "definition": "Queues."}]}',
		});

		expect(offered()).toBe('1');
	});
});
