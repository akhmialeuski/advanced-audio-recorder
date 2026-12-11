/**
 * Tests the command line run of "Structure transcript with a template": the
 * template it picks, what it refuses, and the note it writes.
 * @module tests/integration/structureTranscriptCli.test
 */

import type { CachedMetadata } from 'obsidian';
import type { FileContext } from 'src/actions/file/FileContext';
import { RecordingOrigin } from 'src/actions/file/RecordingOrigin';
import {
	openStructureTranscript,
	structureTranscriptFromCli,
} from 'src/actions/file/structureTranscript';
import { StructureTranscriptModal } from 'src/ui/StructureTranscriptModal';
import type { Profile } from 'src/settings/profiles';
import { emptyTranscriptSection } from 'src/sidecar/recordingSidecarModel';
import { loadTranscriptLines } from 'src/chapters/transcriptSources';
import { noteReferences } from '../helpers/createApp';
import { recordingVault } from '../helpers/recordingVault';
import { modalInstances, noticeMessages } from '../mocks/obsidian';
import { asMockApp } from '../helpers/obsidianMock';
import { waitFor } from '../helpers/async';
import { allEls, textsOf } from '../helpers/dom';
import { at } from '../helpers/assertions';

const STANDUP = 'Recordings/standup.webm';
const MEETING = 'Meetings/standup.md';
/** The note a template writes apart, next to the recording. */
const OWN_NOTE = 'Recordings/standup - Plain.md';

/** A template with nothing for the model to fill, so no call is made. */
const PLAIN: Profile = {
	id: 'plain',
	kind: 'llmTemplate',
	name: 'Plain',
	body: '### Structured\n\n{{transcript}}',
};

/**
 * The recording, a meeting note of the given text, and the command line's
 * context in it.
 * @param meeting - The meeting note's text
 * @param origin - How the command line reached the recording
 */
function createSut(
	meeting: string,
	origin?: RecordingOrigin,
): ReturnType<typeof recordingVault> & { context: FileContext } {
	const vault = recordingVault({
		recordings: [STANDUP],
		notes: { [MEETING]: meeting },
		// A key, so the engine can be built; no call is made.
		settings: { whisperApiKey: 'sk-test' },
	});
	vault.settings.profiles = [...vault.settings.profiles, PLAIN];
	// The note links the recording, which is how its transcript is found.
	vault.app.metadataCache.resolvedLinks = { [MEETING]: { [STANDUP]: 1 } };
	return {
		...vault,
		context: {
			file: vault.file(STANDUP),
			services: vault.services,
			origin: origin ?? RecordingOrigin.named(vault.file(MEETING)),
		},
	};
}

/** A meeting note holding a transcript with timecode links. */
const WITH_TRANSCRIPT = [
	'![[standup.webm]]',
	'',
	'[[standup.webm#t=0|0:00]] Hello.',
	'',
	'[[standup.webm#t=65|1:05]] Bye.',
].join('\n');

/**
 * Records in the sidecar that the recording was last structured with Plain.
 * @param sut - The recording's vault
 */
function lastStructuredWithPlain(sut: ReturnType<typeof createSut>): void {
	jest.mocked(sut.services.recordingSidecar.getTranscript).mockResolvedValue({
		...emptyTranscriptSection(),
		appliedTemplate: { profileId: PLAIN.id, name: 'Plain', appliedAt: 't' },
	});
}

/**
 * Makes a preset kept as a template file, with a note template, the default
 * one.
 * @param sut - The recording's vault
 */
async function withTemplateFileDefaultPreset(
	sut: ReturnType<typeof createSut>,
): Promise<void> {
	const template = '### From the preset\n\n{{transcript}}';
	await sut.app.vault.create(
		'Templates/Daily.md',
		`---\naar:\n  language: en\n---\n${template}`,
	);
	sut.settings.profiles = [
		...sut.settings.profiles,
		{
			id: 'preset-daily',
			kind: 'runPreset',
			name: 'Daily',
			body: 'language: en',
			sourcePath: 'Templates/Daily.md',
			noteTemplate: template,
		},
	];
	sut.settings.selectedProfileIds.runPreset = 'preset-daily';
}

/**
 * Makes a preset whose text does not read the default one.
 * @param sut - The recording's vault
 */
function withBrokenDefaultPreset(sut: ReturnType<typeof createSut>): void {
	sut.settings.profiles = [
		...sut.settings.profiles,
		{
			id: 'preset-broken',
			kind: 'runPreset',
			name: 'Broken',
			body: 'speed: fast',
		},
	];
	sut.settings.selectedProfileIds.runPreset = 'preset-broken';
}

describe('structuring a transcript from the command line', () => {
	it('writes into the note open in Obsidian when no note is named', async () => {
		const sut = createSut(WITH_TRANSCRIPT, RecordingOrigin.direct());
		jest.spyOn(sut.app.workspace, 'getActiveFile').mockReturnValue(
			sut.file(MEETING),
		);

		await expect(
			structureTranscriptFromCli(sut.context, { template: 'Plain' }),
		).resolves.toBe(
			`Structured standup.webm with "Plain" into ${MEETING}.`,
		);
	});

	it.each([
		['no note is named', RecordingOrigin.named(null), undefined],
		['the recording itself is open', RecordingOrigin.direct(), STANDUP],
		['nothing is open', RecordingOrigin.direct(), null],
	])(
		'writes a note of its own next to the recording when %s',
		async (_label, origin, active) => {
			const sut = createSut(WITH_TRANSCRIPT, origin);
			if (active !== undefined) {
				jest.spyOn(sut.app.workspace, 'getActiveFile').mockReturnValue(
					active === null ? null : sut.file(active),
				);
			}

			await expect(
				structureTranscriptFromCli(sut.context, { template: 'Plain' }),
			).resolves.toBe(
				`Structured standup.webm with "Plain" into ${OWN_NOTE}.`,
			);
			const text = await sut.app.vault.read(sut.file(OWN_NOTE));
			expect(text).toContain('### Structured');
		},
	);

	it('writes the note apart and links it when output=separate', async () => {
		const sut = createSut(WITH_TRANSCRIPT);

		await expect(
			structureTranscriptFromCli(sut.context, {
				template: 'Plain',
				output: 'Separate',
			}),
		).resolves.toBe(
			`Structured standup.webm with "Plain" into ${OWN_NOTE}.`,
		);
		const meeting = await sut.app.vault.read(sut.file(MEETING));
		expect(meeting).toContain('[[standup - Plain]]');
		expect(meeting).not.toContain('### Structured');
	});

	it('names the outputs there are when the one typed is not among them', async () => {
		const sut = createSut(WITH_TRANSCRIPT);

		await expect(
			structureTranscriptFromCli(sut.context, { output: 'daily' }),
		).resolves.toBe('output=daily is not one of: note, separate.');
	});

	it('names the templates there are when the one typed is not among them', async () => {
		const sut = createSut(WITH_TRANSCRIPT);

		await expect(
			structureTranscriptFromCli(sut.context, { template: 'Retro' }),
		).resolves.toMatch(
			/^No note template is called "Retro"\. There are: .*Plain/,
		);
	});

	it('asks for a transcription first when there is no transcript', async () => {
		const sut = createSut('![[standup.webm]]');

		await expect(
			structureTranscriptFromCli(sut.context, { template: 'plain' }),
		).resolves.toBe(
			`No transcript found for ${STANDUP}. Transcribe it first.`,
		);
	});

	it('writes the note with the template named, whatever its case', async () => {
		const sut = createSut(WITH_TRANSCRIPT);

		const answer = await structureTranscriptFromCli(sut.context, {
			template: 'PLAIN',
		});

		expect(answer).toBe(
			`Structured standup.webm with "Plain" into ${MEETING}.`,
		);
		const text = await sut.app.vault.read(sut.file(MEETING));
		// Each line once with its time: the line read from the note is its
		// text alone, and the note writes the time in front of it.
		expect(text).toContain('### Structured\n\n0:00 Hello.\n\n1:05 Bye.');
	});

	it('runs on the default preset, whose template file it can name by the preset', async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		await withTemplateFileDefaultPreset(sut);

		const answer = await structureTranscriptFromCli(sut.context, {
			template: 'daily',
		});

		expect(answer).toBe(
			`Structured standup.webm with "Daily" into ${MEETING}.`,
		);
		const text = await sut.app.vault.read(sut.file(MEETING));
		expect(text).toContain('### From the preset\n\n0:00 Hello.');
	});

	it('says why a default preset that does not read was left out', async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		withBrokenDefaultPreset(sut);

		const answer = await structureTranscriptFromCli(sut.context, {
			template: 'plain',
		});

		expect(answer).toMatch(
			/^The default preset "Broken" was not applied, so the run used the general settings: .* Structured standup\.webm with "Plain"/,
		);
	});

	it.each([
		[
			'an unknown template',
			WITH_TRANSCRIPT,
			'nonesuch',
			'No note template',
		],
		['no transcript', '', 'plain', 'No transcript found'],
	])(
		'says why the default preset was left out in front of the refusal for %s',
		async (_case, meeting, template, refusal) => {
			const sut = createSut(meeting);
			withBrokenDefaultPreset(sut);

			const answer = await structureTranscriptFromCli(sut.context, {
				template,
			});

			expect(answer).toMatch(
				new RegExp(
					`^The default preset "Broken" was not applied, so the run used the general settings: .* ${refusal}`,
				),
			);
		},
	);

	// The note holds the transcript already, and the reader takes every line
	// that links the recording as a transcript line: a turn, a quote or a
	// chapter written as a link would come back as speech of its own.
	it('writes no line the next read takes for the transcript', async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		sut.settings.profiles = [
			{
				...PLAIN,
				body: '{{#if chapters}}### Chapters\n\n{{chapters}}{{/if}}\n{{#each turns}}{{link}}: {{text}}\n{{/each}}',
			},
		];
		jest.mocked(sut.services.recordingSidecar.getMarkers).mockResolvedValue(
			[{ id: 'c', time: 65, label: 'Deck', kind: 'chapter' }],
		);

		await structureTranscriptFromCli(sut.context, {});
		// Obsidian parses the note again once it is saved.
		const written = await sut.app.vault.read(sut.file(MEETING));
		jest.mocked(sut.app.metadataCache.getFileCache).mockReturnValue(
			noteReferences(written) as CachedMetadata,
		);

		const found = await loadTranscriptLines(
			sut.app,
			sut.file(STANDUP),
			sut.services.recordingSidecar,
		);
		expect(found?.lines).toEqual([
			{ time: 0, text: 'Hello.' },
			{ time: 65, text: 'Bye.' },
		]);
	});

	it('applies the template the recording was last structured with when none is named', async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		lastStructuredWithPlain(sut);

		await expect(structureTranscriptFromCli(sut.context, {})).resolves.toBe(
			`Structured standup.webm with "Plain" into ${MEETING}.`,
		);
	});

	// The order of note-templates.md: a template-file preset is second only
	// to a pick for the run, so it outranks the recording's last template.
	it("applies the default preset's template file over the template the recording was last structured with", async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		await withTemplateFileDefaultPreset(sut);
		lastStructuredWithPlain(sut);

		await expect(structureTranscriptFromCli(sut.context, {})).resolves.toBe(
			`Structured standup.webm with "Daily" into ${MEETING}.`,
		);
	});

	it('applies the template the note names when none is named on the command line', async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		sut.settings.profiles = [
			{ ...PLAIN, id: 'other', name: 'Other' },
			PLAIN,
		];
		const { getFileCache } = asMockApp(sut.app).metadataCache;
		const cacheOf = getFileCache.getMockImplementation();
		// The note's cache as the vault builds it, with the property added.
		getFileCache.mockImplementation((note) => ({
			...(cacheOf?.(note) as object),
			...(note.path === MEETING
				? { frontmatter: { 'note-template': 'plain' } }
				: {}),
		}));

		await expect(structureTranscriptFromCli(sut.context, {})).resolves.toBe(
			`Structured standup.webm with "Plain" into ${MEETING}.`,
		);
	});

	// With nothing selected, as the plugin ships, the template last applied
	// is used, and the answer still names it.
	it.each([
		['the selected template', 'plain', 'Plain'],
		['the template last applied', '', 'Other'],
	])(
		'applies %s when the note names none, and says so',
		async (_label, selected, used) => {
			const sut = createSut(WITH_TRANSCRIPT);
			const other: Profile = { ...PLAIN, id: 'other', name: 'Other' };
			sut.settings.profiles = [other, PLAIN];
			sut.settings.selectedProfileIds.llmTemplate = selected;
			jest.mocked(
				sut.services.recordingSidecar.getTranscript,
			).mockResolvedValue({
				...emptyTranscriptSection(),
				appliedTemplate: {
					profileId: other.id,
					name: 'Other',
					appliedAt: 't',
				},
			});
			const { getFileCache } = asMockApp(sut.app).metadataCache;
			const cacheOf = getFileCache.getMockImplementation();
			getFileCache.mockImplementation((note) => ({
				...(cacheOf?.(note) as object),
				...(note.path === MEETING
					? { frontmatter: { 'note-template': 'Retro' } }
					: {}),
			}));

			await expect(
				structureTranscriptFromCli(sut.context, {}),
			).resolves.toBe(
				`The note's note-template property names "Retro", and no note template is called that, so "${used}" was used. Structured standup.webm with "${used}" into ${MEETING}.`,
			);
		},
	);

	it('falls back to the first template when the sidecar cannot be read', async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		sut.settings.profiles = [PLAIN];
		jest.mocked(
			sut.services.recordingSidecar.getTranscript,
		).mockRejectedValue(new Error('unreadable'));

		await expect(structureTranscriptFromCli(sut.context, {})).resolves.toBe(
			`Structured standup.webm with "Plain" into ${MEETING}.`,
		);
	});

	it('says there is no template when the settings hold none', async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		sut.settings.profiles = [];

		await expect(structureTranscriptFromCli(sut.context, {})).resolves.toBe(
			'There is no note template yet.',
		);
		await expect(
			structureTranscriptFromCli(sut.context, { template: 'Plain' }),
		).resolves.toBe('No note template is called "Plain". There are: none.');
	});
});

describe('opening the dialog', () => {
	it('opens the dialog for the recording', () => {
		const sut = createSut(WITH_TRANSCRIPT);

		openStructureTranscript(sut.context);

		expect(modalInstances.at(-1)).toBeInstanceOf(StructureTranscriptModal);
	});

	it('offers the template that the file of the default preset carries, among the others', async () => {
		const sut = createSut(WITH_TRANSCRIPT);
		await withTemplateFileDefaultPreset(sut);

		openStructureTranscript(sut.context);
		const dialog = at(modalInstances, modalInstances.length - 1);
		await waitFor(
			() => allEls(dialog.contentEl, 'select option').length > 0,
			{ message: 'the dialog never showed its templates' },
		);

		const offered = textsOf(dialog.contentEl, 'select option');
		expect(offered).toEqual(expect.arrayContaining(['Plain', 'Daily']));
	});

	it('says why a default preset that does not read is left out', () => {
		const sut = createSut(WITH_TRANSCRIPT);
		withBrokenDefaultPreset(sut);

		openStructureTranscript(sut.context);

		expect(noticeMessages().join(' ')).toContain(
			'The default preset "Broken" was not applied',
		);
		expect(modalInstances.at(-1)).toBeInstanceOf(StructureTranscriptModal);
	});
});
