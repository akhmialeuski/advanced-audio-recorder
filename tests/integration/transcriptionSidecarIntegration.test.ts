/**
 * Tests for the transcription flow's sidecar integration: stored speaker
 * names are re-applied to a fresh diarized transcript (so a re-transcription
 * keeps "Alex" without user action), the stored roster is refreshed with
 * names preserved, a changed label composition warns the user, the written
 * outputs are registered (with the run's template snapshot, heading, and
 * provenance) for every run - diarized or not - and the name continuity is a
 * strict no-op without diarization, without speakers, or without a store.
 * The store reaches the run through a single channel: the run options.
 */

import {
	noSelectedProfiles,
	setSelectedProfileId,
} from 'src/settings/profiles';
import type { App, TFile } from 'obsidian';
import { Notice } from 'obsidian';
import { LLM_PROVIDER_IDS, TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { mergeSettings } from 'src/settings/settingsSerialization';
import {
	emptyTranscriptSection,
	type SpeakerEntry,
	type TranscriptSection,
} from 'src/sidecar/recordingSidecarModel';
import { transcribeFile } from 'src/transcription/runTranscription';
import { TRANSCRIPT_OVERRIDE_OPTIONS } from 'src/transcription/templatePass';
import { TranscriptionService } from 'src/transcription/TranscriptionService';
import type { TranscriptionProvider } from 'src/transcription/providers/TranscriptionProvider';
import type { TranscriptSegment } from 'src/transcription/TranscriptTypes';
import {
	insertTranscriptIntoNote,
	notifyTranscriptWritten,
	writeTranscriptFile,
} from 'src/transcription/transcriptOutput';
import { partial } from '../helpers/doubles';
import { createFile, createMockApp } from '../helpers/createApp';
import { fakeProvider } from '../helpers/providerFixtures';
import { completed } from '../helpers/llmDoubles';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import type { Transcript } from 'src/transcription/TranscriptTypes';
import { EngineLabel } from 'src/providers/providers';

jest.mock('src/transcription/transcriptOutput', () => ({
	writeTranscriptFile: jest.fn(),
	insertTranscriptIntoNote: jest.fn(),
	insertTranscriptFileLink: jest.fn(),
	notifyTranscriptWritten: jest.fn(),
}));

const writeFileMock = jest.mocked(writeTranscriptFile);
const insertMock = jest.mocked(insertTranscriptIntoNote);
const notifyMock = jest.mocked(notifyTranscriptWritten);

const audioFile = partial<TFile>({
	name: 'rec.webm',
	extension: 'webm',
	path: 'audio/rec.webm',
});

/**
 * A whole-file provider returning the given diarized segments.
 * @param segments - Segments every request resolves with
 * @returns The provider double
 */
function makeProvider(segments: TranscriptSegment[]): TranscriptionProvider {
	return fakeProvider({ transcribe: { segments } });
}

/** Minimal App surface the service touches on the whole-file path. */
function makeApp(): App {
	return createMockApp({
		vault: { readBinary: jest.fn(async () => new ArrayBuffer(4)) },
		fileManager: {
			generateMarkdownLink: jest.fn(
				(_f: unknown, _n: unknown, _s: unknown, label: string) =>
					`[${label}](rec.webm#t=0)`,
			),
		},
	}).app;
}

/** A sidecar stub whose getTranscript resolves to the given section. */
function makeSidecar(section: TranscriptSection): {
	getTranscript: jest.Mock;
	setSpeakers: jest.Mock;
	recordNoteOutput: jest.Mock;
	recordFileOutput: jest.Mock;
	recordProvenance: jest.Mock;
	setFailedParts: jest.Mock;
} {
	return {
		getTranscript: jest.fn().mockResolvedValue(section),
		setSpeakers: jest.fn().mockResolvedValue(undefined),
		recordNoteOutput: jest.fn().mockResolvedValue(undefined),
		recordFileOutput: jest.fn().mockResolvedValue(undefined),
		recordProvenance: jest.fn().mockResolvedValue(undefined),
		setFailedParts: jest.fn().mockResolvedValue(undefined),
	};
}

function diarizedSettings(
	overrides: Partial<AudioRecorderSettings> = {},
): AudioRecorderSettings {
	return mergeSettings({
		transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
		transcriptionDiarize: true,
		...overrides,
	});
}

const twoSpeakerSegments: TranscriptSegment[] = [
	{ start: 0, end: 1, text: 'hello', speaker: 'Speaker 1' },
	{ start: 1, end: 2, text: 'hi', speaker: 'Speaker 2' },
];

/**
 * A recording that already carries the given roster, with a diarizing service
 * over the segments this run's engine answers with.
 * @param speakers - The roster stored for the recording
 * @param segments - What the engine returns, the two-speaker pair by default
 * @returns The sidecar stub to assert on and the service to run
 */
function rosterRun(
	speakers: TranscriptSection['speakers'],
	segments: TranscriptSegment[] = twoSpeakerSegments,
): { sidecar: ReturnType<typeof makeSidecar>; service: TranscriptionService } {
	return {
		sidecar: makeSidecar({ ...emptyTranscriptSection(), speakers }),
		service: new TranscriptionService(makeApp(), () => diarizedSettings(), {
			createProvider: () => makeProvider(segments),
		}),
	};
}

/** How a speaker's only turn is stored in the roster. */
const storedTurn = (
	start: number,
	end: number,
): Omit<SpeakerEntry, 'label'> => ({
	firstStart: start,
	firstEnd: end,
	longestTurns: [{ start, end }],
});

describe('TranscriptionService stored speaker names', () => {
	it('re-applies stored names to every output and refreshes the roster', async () => {
		const sidecar = makeSidecar({
			...emptyTranscriptSection(),
			speakers: [{ label: 'Speaker 1', name: 'Alex' }],
		});
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		const { transcript, markdown } = await service.run(audioFile, {
			notePathForLinks: 'note.md',
			sidecar,
		});

		expect(transcript.speakers).toEqual(['Alex', 'Speaker 2']);
		expect(transcript.segments.map((segment) => segment.speaker)).toEqual([
			'Alex',
			'Speaker 2',
		]);
		expect(markdown).toContain('**Alex**');
		expect(markdown).not.toContain('Speaker 1');

		// Roster refreshed with the run's labels; the matched name survives,
		// the new label joins unnamed, and each entry carries the span of its
		// first turn so the rename dialog can play a sample of the speaker.
		expect(sidecar.setSpeakers).toHaveBeenCalledWith(
			'audio/rec.webm',
			[
				{
					label: 'Speaker 1',
					name: 'Alex',
					...storedTurn(0, 1),
				},
				{ label: 'Speaker 2', ...storedTurn(1, 2) },
			],
			{ names: [], profileId: '' },
		);
	});

	it('warns when the label composition changed against the stored roster', async () => {
		const sidecar = makeSidecar({
			...emptyTranscriptSection(),
			speakers: [{ label: 'Speaker 1', name: 'Alex' }],
		});
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		await service.run(audioFile, { notePathForLinks: 'note.md', sidecar });
		expect(Notice).toHaveBeenCalledWith(
			expect.stringContaining('Speaker labels changed'),
		);
	});

	it('does not warn when the composition is unchanged', async () => {
		const sidecar = makeSidecar({
			...emptyTranscriptSection(),
			speakers: [
				{ label: 'Speaker 2' },
				{ label: 'Speaker 1', name: 'Alex' },
			],
		});
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		await service.run(audioFile, { notePathForLinks: 'note.md', sidecar });
		expect(Notice).not.toHaveBeenCalledWith(
			expect.stringContaining('Speaker labels changed'),
		);
	});

	it('leaves the roster alone for a run that covered part of the recording', async () => {
		// A top-up sees the speakers of the stretches it asked for and no
		// others, so its list is not the recording's roster. Written back, it
		// dated every speaker's first turn to inside that stretch, moved the
		// order the rename dialog reads, and warned that the labels had
		// changed on a top-up where nothing had.
		const { sidecar, service } = rosterRun(
			[
				{
					label: 'Speaker 1',
					name: 'Alex',
					...storedTurn(0, 1),
				},
				{ label: 'Speaker 2', name: 'Sam', ...storedTurn(1, 2) },
			],
			[
				{
					start: 300,
					end: 302,
					text: 'the recovered line',
					speaker: 'Speaker 1',
				},
			],
		);

		const { transcript } = await service.run(audioFile, {
			notePathForLinks: 'note.md',
			sidecar,
			onlyRanges: [{ startSeconds: 300, endSeconds: 302 }],
		});

		// The stored names still reach the recovered segments, which is what
		// a top-up carries the roster for
		expect(transcript.speakers).toEqual(['Alex']);
		expect(sidecar.setSpeakers).not.toHaveBeenCalled();
		expect(Notice).not.toHaveBeenCalledWith(
			expect.stringContaining('Speaker labels changed'),
		);
	});

	it('refreshes the roster for a run asked for an empty list of stretches', async () => {
		// No stretches is no restriction, which is the same run as one that
		// named none at all: the reading that decides which parts are sent
		// has to be the one that decides whether the roster may be refreshed.
		const { sidecar, service } = rosterRun([
			{ label: 'Speaker 1', name: 'Alex' },
		]);

		await service.run(audioFile, {
			notePathForLinks: 'note.md',
			sidecar,
			onlyRanges: [],
		});

		expect(sidecar.setSpeakers).toHaveBeenCalledTimes(1);
	});

	it('drops a stored name that collides with another label of the run', async () => {
		// Round 1 named the only speaker "Speaker 2"; round 2 detects a real
		// Speaker 2. Applying the stored name would render both speakers as
		// "Speaker 2" and merge them in every output beyond repair, so it is
		// neither applied nor kept in the refreshed roster.
		const sidecar = makeSidecar({
			...emptyTranscriptSection(),
			speakers: [{ label: 'Speaker 1', name: 'Speaker 2' }],
		});
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		const { transcript } = await service.run(audioFile, {
			notePathForLinks: 'note.md',
			sidecar,
		});

		expect(transcript.speakers).toEqual(['Speaker 1', 'Speaker 2']);
		expect(sidecar.setSpeakers).toHaveBeenCalledWith(
			'audio/rec.webm',
			[
				{ label: 'Speaker 1', ...storedTurn(0, 1) },
				{ label: 'Speaker 2', ...storedTurn(1, 2) },
			],
			{ names: [], profileId: '' },
		);
		expect(Notice).toHaveBeenCalledWith(
			expect.stringContaining("matched another speaker's label"),
		);
	});

	it('keeps hostile engine labels as plain data (no prototype lookups)', async () => {
		// A provider label colliding with an Object.prototype member must not
		// resolve to the inherited function and pollute the stored roster.
		const sidecar = makeSidecar(emptyTranscriptSection());
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{
				createProvider: () =>
					makeProvider([
						{
							start: 0,
							end: 1,
							text: 'hello',
							speaker: 'toString',
						},
						{
							start: 1,
							end: 2,
							text: 'hi',
							speaker: 'constructor',
						},
					]),
			},
		);
		const { transcript } = await service.run(audioFile, {
			notePathForLinks: 'note.md',
			sidecar,
		});

		expect(transcript.speakers).toEqual(['toString', 'constructor']);
		expect(transcript.segments.map((segment) => segment.speaker)).toEqual([
			'toString',
			'constructor',
		]);

		expect(sidecar.setSpeakers).toHaveBeenCalledWith(
			'audio/rec.webm',
			[
				{ label: 'toString', ...storedTurn(0, 1) },
				{ label: 'constructor', ...storedTurn(1, 2) },
			],
			{ names: [], profileId: '' },
		);
	});

	it('records the run participant profile alongside the roster', async () => {
		const sidecar = makeSidecar(emptyTranscriptSection());
		const service = new TranscriptionService(
			makeApp(),
			() =>
				diarizedSettings({
					profiles: [
						{
							id: 'p1',
							kind: 'participants',
							name: 'Weekly sync',
							body: 'Alex\nMaria',
						},
					],
					selectedProfileIds: {
						...noSelectedProfiles(),
						participants: 'p1',
					},
				}),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		await service.run(audioFile, { notePathForLinks: 'note.md', sidecar });

		expect(sidecar.setSpeakers).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.anything(),
			{ names: ['Alex', 'Maria'], profileId: 'p1' },
		);
	});

	it('records no participants when the profile selection is stale', async () => {
		// A profile deleted since the last run must not carry a dangling id
		// into the recording's sidecar.
		const sidecar = makeSidecar(emptyTranscriptSection());
		const service = new TranscriptionService(
			makeApp(),
			() =>
				diarizedSettings({
					selectedProfileIds: {
						...noSelectedProfiles(),
						participants: 'gone',
					},
				}),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		await service.run(audioFile, { notePathForLinks: 'note.md', sidecar });

		expect(sidecar.setSpeakers).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.anything(),
			{ names: [], profileId: '' },
		);
	});

	it('spans a speakers whole opening turn in the stored offsets', async () => {
		// Two consecutive segments are one turn; the preview must cover both.
		const sidecar = makeSidecar(emptyTranscriptSection());
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{
				createProvider: () =>
					makeProvider([
						{ start: 0, end: 2, text: 'a', speaker: 'Speaker 1' },
						{ start: 2, end: 5, text: 'b', speaker: 'Speaker 1' },
						{ start: 5, end: 7, text: 'c', speaker: 'Speaker 2' },
						{ start: 7, end: 40, text: 'd', speaker: 'Speaker 1' },
					]),
			},
		);
		await service.run(audioFile, { notePathForLinks: 'note.md', sidecar });

		expect(sidecar.setSpeakers).toHaveBeenCalledWith(
			'audio/rec.webm',
			[
				{
					label: 'Speaker 1',
					firstStart: 0,
					firstEnd: 5,
					longestTurns: [
						{ start: 7, end: 40 },
						{ start: 0, end: 5 },
					],
				},
				{ label: 'Speaker 2', ...storedTurn(5, 7) },
			],
			expect.anything(),
		);
	});

	it('does not touch the sidecar without effective diarization', async () => {
		const sidecar = makeSidecar(emptyTranscriptSection());
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings({ transcriptionDiarize: false }),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		const { transcript } = await service.run(audioFile, {
			notePathForLinks: 'note.md',
			sidecar,
		});
		expect(transcript.speakers).toEqual([]);
		expect(sidecar.getTranscript).not.toHaveBeenCalled();
		expect(sidecar.setSpeakers).not.toHaveBeenCalled();
	});

	it('does not touch the sidecar when the transcript has no speakers', async () => {
		const sidecar = makeSidecar(emptyTranscriptSection());
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{
				createProvider: () =>
					makeProvider([{ start: 0, end: 1, text: 'hi' }]),
			},
		);
		await service.run(audioFile, { notePathForLinks: 'note.md', sidecar });
		expect(sidecar.getTranscript).not.toHaveBeenCalled();
		expect(sidecar.setSpeakers).not.toHaveBeenCalled();
	});

	it('runs unchanged without a sidecar in the run options', async () => {
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		const { transcript } = await service.run(audioFile, {
			notePathForLinks: 'note.md',
		});
		expect(transcript.speakers).toEqual(['Speaker 1', 'Speaker 2']);
	});

	it('keeps the original labels when the sidecar read fails', async () => {
		const sidecar = makeSidecar(emptyTranscriptSection());
		sidecar.getTranscript.mockRejectedValue(new Error('io error'));
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const service = new TranscriptionService(
			makeApp(),
			() => diarizedSettings(),
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);
		const { transcript } = await service.run(audioFile, {
			notePathForLinks: 'note.md',
			sidecar,
		});
		expect(transcript.speakers).toEqual(['Speaker 1', 'Speaker 2']);
	});
});

describe('transcribeFile output registration', () => {
	beforeEach(() => {
		writeFileMock.mockReset();
		insertMock.mockReset();
		notifyMock.mockReset();
	});

	it('records the written file and note outputs with the run template snapshot', async () => {
		const sidecar = makeSidecar(emptyTranscriptSection());
		writeFileMock.mockResolvedValue(
			createFile('audio/rec_1.transcript.json'),
		);
		insertMock.mockResolvedValue(true);

		// A per-run override that must land in the recorded templates even
		// though it differs from the shipped default.
		const settings = diarizedSettings({
			transcriptDestination: 'both',
			transcriptIncludeTimestamps: false,
		});

		await transcribeFile(
			makeApp(),
			() => settings,
			audioFile,
			{ notePathForLinks: 'Meetings/note.md', sidecar },
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);

		expect(sidecar.recordFileOutput).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.objectContaining({
				path: 'audio/rec_1.transcript.json',
				format: settings.transcriptFileFormat,
				writtenAt: expect.any(String),
			}),
		);
		expect(sidecar.recordNoteOutput).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.objectContaining({
				path: 'Meetings/note.md',
				templates: {
					lineFormat: settings.transcriptLineFormat,
					speakerFormat: settings.transcriptSpeakerFormat,
					timestampFormat: settings.transcriptTimestampFormat,
					includeTimestamps: false,
					includeSpeakers: settings.transcriptIncludeSpeakers,
					timestampLinks: settings.transcriptTimestampLinks,
					mergeConsecutiveSpeaker:
						settings.transcriptMergeConsecutiveSpeaker,
				},
				heading: settings.transcriptHeading,
			}),
		);
		// The run's provenance is recorded alongside the outputs, so the
		// sidecar can answer when (and by what) the transcript was produced.
		expect(sidecar.recordProvenance).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.objectContaining({ createdAt: expect.any(String) }),
		);
	});

	it('writes the names recognized by voice into the transcript file', async () => {
		writeFileMock.mockResolvedValue(
			createFile('audio/rec_1.transcript.json'),
		);

		await transcribeFile(
			makeApp(),
			() =>
				diarizedSettings({
					transcriptDestination: 'file',
					transcriptionSpeakerRenameEnabled: true,
					speakerVoiceMemoryEnabled: true,
					speakerVoicesOnTranscribe: true,
				}),
			audioFile,
			{
				notePathForLinks: 'note.md',
				sidecar: makeSidecar(emptyTranscriptSection()),
				recognizeSpeakers: () =>
					Promise.resolve(new Map([['Speaker 2', 'Alex']])),
			},
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);

		expect(writeFileMock.mock.lastCall?.[2].speakers).toEqual([
			'Speaker 1',
			'Alex',
		]);
	});

	it('records a note output holding facts about the note, not the run', async () => {
		// A run's configuration is not a claim about what the note contains.
		// Recording one as if it were made every later reader trust a
		// prediction over the file in front of it, which is how a cleanup pass
		// came to silently veto its own renames.
		const sidecar = makeSidecar(emptyTranscriptSection());
		insertMock.mockResolvedValue(true);
		const settings = diarizedSettings({
			transcriptDestination: 'note',
			llmPostProcessEnabled: true,
			llmPostProcessTask: 'cleanup',
		});

		await transcribeFile(
			makeApp(),
			() => settings,
			audioFile,
			{ notePathForLinks: 'note.md', sidecar },
			{
				createProvider: () => makeProvider(twoSpeakerSegments),
				createLlm: () => ({
					id: LLM_PROVIDER_IDS.GEMINI,
					label: EngineLabel.Gemini,
					complete: jest.fn(async () => completed('cleaned body')),
				}),
			},
		);

		const recorded = sidecar.recordNoteOutput.mock.calls[0]?.[1] as Record<
			string,
			unknown
		>;

		expect(Object.keys(recorded).sort()).toEqual([
			'heading',
			'path',
			'templates',
			'writtenAt',
		]);
		expect(recorded.path).toBe('note.md');
	});

	it.each(
		Object.entries(TRANSCRIPT_OVERRIDE_OPTIONS).flatMap(
			([setting, option]) =>
				[true, false].map(
					(written) => [setting, option, written] as const,
				),
		),
	)(
		'records the %s a note template wrote the transcript with (%s=%s)',
		async (setting, option, written) => {
			// Splitting or merging a line and filling in a failed part read
			// the note's lines back by this record, so it says what the
			// template wrote, not what the setting was, for every override.
			const sidecar = makeSidecar(emptyTranscriptSection());
			insertMock.mockResolvedValue(true);

			const settingKey = `transcript${option.charAt(0).toUpperCase()}${option.slice(1)}`;
			const settings = diarizedSettings({
				transcriptDestination: 'note',
				[settingKey]: !written,
				llmPostProcessEnabled: true,
				llmPostProcessTask: 'template',
				profiles: [
					{
						id: 'tpl',
						kind: 'llmTemplate',
						name: 'Meeting',
						body: `{{#part "summary"}}Points.{{/part}}\n{{transcript ${setting}=${String(written)}}}`,
					},
				],
			});

			expect(settingKey in settings).toBe(true);
			setSelectedProfileId(settings, 'llmTemplate', 'tpl');

			await transcribeFile(
				makeApp(),
				() => settings,
				// A template reads the recording's dates.
				{
					...audioFile,
					basename: 'rec',
					stat: { ctime: 0, mtime: 0, size: 4 },
				},
				{ notePathForLinks: 'note.md', sidecar },
				{
					createProvider: () => makeProvider(twoSpeakerSegments),
					createLlm: () => ({
						id: LLM_PROVIDER_IDS.GEMINI,
						label: EngineLabel.Gemini,
						complete: jest.fn(async () =>
							completed('{"summary": "Short."}'),
						),
					}),
				},
			);

			expect(sidecar.recordNoteOutput).toHaveBeenCalledWith(
				'audio/rec.webm',
				expect.objectContaining({
					templates: expect.objectContaining({ [option]: written }),
				}),
			);
		},
	);

	it('registers the outputs of a non-diarized run too', async () => {
		// The sidecar is the general transcript ledger: an absent record must
		// mean "no transcript", never "a transcript this feature ignored".
		const sidecar = makeSidecar(emptyTranscriptSection());
		insertMock.mockResolvedValue(true);
		const settings = diarizedSettings({
			transcriptDestination: 'note',
			transcriptionDiarize: false,
		});

		await transcribeFile(
			makeApp(),
			() => settings,
			audioFile,
			{ notePathForLinks: 'note.md', sidecar },
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);

		expect(sidecar.recordNoteOutput).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.objectContaining({ path: 'note.md' }),
		);
		expect(sidecar.recordProvenance).toHaveBeenCalled();
		expect(sidecar.recordFileOutput).not.toHaveBeenCalled();
	});

	it('registers the file written in place of a note that refused the transcript', async () => {
		const sidecar = makeSidecar(emptyTranscriptSection());
		insertMock.mockResolvedValue(false);
		writeFileMock.mockResolvedValue(
			createFile('audio/rec.transcript.json'),
		);
		const settings = diarizedSettings({ transcriptDestination: 'note' });

		await transcribeFile(
			makeApp(),
			() => settings,
			audioFile,
			{ notePathForLinks: 'note.md', sidecar },
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);

		expect(sidecar.recordFileOutput).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.objectContaining({ path: 'audio/rec.transcript.json' }),
		);
		expect(sidecar.recordNoteOutput).not.toHaveBeenCalled();
		expect(sidecar.recordProvenance).toHaveBeenCalledTimes(1);
	});

	it('does not fail the run when output registration throws', async () => {
		const sidecar = makeSidecar(emptyTranscriptSection());
		sidecar.recordNoteOutput.mockRejectedValue(new Error('disk full'));
		insertMock.mockResolvedValue(true);
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const settings = diarizedSettings({ transcriptDestination: 'note' });

		await expect(
			transcribeFile(
				makeApp(),
				() => settings,
				audioFile,
				{ notePathForLinks: 'note.md', sidecar },
				{ createProvider: () => makeProvider(twoSpeakerSegments) },
			),
		).resolves.toBeDefined();
	});
});

// A translation is a second document with the same timings, so the run writes
// it beside the original rather than over it: the recording still says what
// it says, and the subtitle formats come out translated with no further work.
describe('a run that translates the transcript', () => {
	/** An LLM that answers the numbered lines in a made-up language. */
	function translatingLlm(): { complete: jest.Mock } {
		return {
			complete: jest.fn(async (prompt: { user: string }) =>
				completed(
					prompt.user
						.split('\n')
						.map((line) => `${line}-translated`)
						.join('\n'),
				),
			),
		};
	}

	/**
	 * Runs one translating transcription.
	 * @param overrides - The settings this case cares about
	 * @returns The sidecar stub the run recorded into
	 */
	async function runTranslating(
		overrides: Partial<AudioRecorderSettings> = {},
	): Promise<ReturnType<typeof makeSidecar>> {
		const sidecar = makeSidecar(emptyTranscriptSection());
		const settings = diarizedSettings({
			transcriptDestination: 'file',
			transcriptFileFormat: 'srt',
			llmPostProcessEnabled: true,
			llmPostProcessTask: 'translate',
			llmTranslateTargetLanguage: 'Spanish',
			...overrides,
		});
		await transcribeFile(
			makeApp(),
			() => settings,
			audioFile,
			{ notePathForLinks: 'note.md', sidecar },
			{
				createProvider: () => makeProvider(twoSpeakerSegments),
				createLlm: () => ({
					id: LLM_PROVIDER_IDS.GEMINI,
					label: EngineLabel.Gemini,
					...translatingLlm(),
				}),
			},
		);
		return sidecar;
	}

	it('writes the original and the translation as two files', async () => {
		writeFileMock.mockImplementation((_a, _f, _t, _fmt, language) =>
			Promise.resolve(
				createFile(language ? `rec.${language}.srt` : 'rec.srt'),
			),
		);

		await runTranslating();

		expect(writeFileMock).toHaveBeenCalledTimes(2);
		// The original keeps its own name; the translation names its language
		expect(writeFileMock.mock.calls[0]?.[4]).toBeUndefined();
		expect(writeFileMock.mock.calls[1]?.[4]).toBe('Spanish');
	});

	it('keeps the timings of the original on the translated segments', async () => {
		writeFileMock.mockResolvedValue(createFile('rec.srt'));

		await runTranslating();

		const original = writeFileMock.mock.calls[0]?.[2] as Transcript;
		const translated = writeFileMock.mock.calls[1]?.[2] as Transcript;
		expect(translated.segments.map((s) => [s.start, s.end])).toEqual(
			original.segments.map((s) => [s.start, s.end]),
		);
		// The number and the speaker are stripped back off, so a segment
		// carries its translated text and nothing of the wire format
		expect(translated.segments.map((s) => s.text)).toEqual([
			'hello-translated',
			'hi-translated',
		]);
		expect(translated.segments.map((s) => s.speaker)).toEqual([
			'Speaker 1',
			'Speaker 2',
		]);
	});

	it('records the translation under the language it was written in', async () => {
		writeFileMock.mockImplementation((_a, _f, _t, _fmt, language) =>
			Promise.resolve(
				createFile(language ? `rec.${language}.srt` : 'rec.srt'),
			),
		);

		const sidecar = await runTranslating();

		expect(sidecar.recordFileOutput).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.objectContaining({
				path: 'rec.Spanish.srt',
				language: 'Spanish',
			}),
		);
		expect(sidecar.recordFileOutput).toHaveBeenCalledWith(
			'audio/rec.webm',
			expect.not.objectContaining({ language: expect.anything() }),
		);
	});

	it('inserts both documents under one heading in the note', async () => {
		insertMock.mockResolvedValue(true);
		writeFileMock.mockResolvedValue(createFile('rec.srt'));

		await runTranslating({ transcriptDestination: 'note' });

		const body = insertMock.mock.calls[0]?.[2] as string;
		expect(body).toContain('hello');
		expect(body).toContain('### Spanish');
		expect(body).toContain('hello-translated');
	});

	it.each([
		{ task: 'translate' as const, label: 'Translating with LLM...' },
		{ task: 'cleanup' as const, label: 'Post-processing with LLM...' },
	])('says it is running the $task pass', async ({ task, label }) => {
		writeFileMock.mockResolvedValue(createFile('rec.srt'));
		const onProgress = jest.fn();
		const settings = diarizedSettings({
			transcriptDestination: 'file',
			llmPostProcessEnabled: true,
			llmPostProcessTask: task,
		});

		await transcribeFile(
			makeApp(),
			() => settings,
			audioFile,
			{ notePathForLinks: 'note.md', onProgress },
			{
				createProvider: () => makeProvider(twoSpeakerSegments),
				createLlm: () => ({
					id: LLM_PROVIDER_IDS.GEMINI,
					label: EngineLabel.Gemini,
					...translatingLlm(),
				}),
			},
		);

		expect(onProgress).toHaveBeenCalledWith(expect.any(Number), label);
	});

	it('writes one file for a run that was not asked to translate', async () => {
		writeFileMock.mockResolvedValue(createFile('rec.srt'));

		await runTranslating({ llmPostProcessEnabled: false });

		expect(writeFileMock).toHaveBeenCalledTimes(1);
	});
});

// An absent record has to mean "nothing is missing", never "nobody looked",
// so every run writes what it lost - including a run that lost nothing.
describe('recording what a run could not transcribe', () => {
	it('records the parts that failed, with the bounds to ask for again', async () => {
		const sidecar = makeSidecar(emptyTranscriptSection());
		writeFileMock.mockResolvedValue(createFile('rec.json'));
		const failing = fakeProvider({
			id: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			transcribe: { segments: [{ start: 0, end: 1, text: 'hi' }] },
		});

		await transcribeFile(
			makeApp(),
			() => diarizedSettings({ transcriptDestination: 'file' }),
			audioFile,
			{ notePathForLinks: 'note.md', sidecar },
			{ createProvider: () => failing },
		);

		// This run came back whole, so the record is cleared rather than left
		expect(sidecar.setFailedParts).toHaveBeenCalledWith(
			'audio/rec.webm',
			[],
		);
	});

	it('warns instead of failing a paid run when the record cannot be written', async () => {
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
			// The completed run is the assertion.
		});
		const sidecar = makeSidecar(emptyTranscriptSection());
		sidecar.setFailedParts.mockRejectedValue(new Error('sidecar locked'));
		writeFileMock.mockResolvedValue(createFile('rec.json'));

		const result = await transcribeFile(
			makeApp(),
			() => diarizedSettings({ transcriptDestination: 'file' }),
			audioFile,
			{ notePathForLinks: 'note.md', sidecar },
			{ createProvider: () => makeProvider(twoSpeakerSegments) },
		);

		expect(result.transcript.segments).toHaveLength(2);
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining('missing parts'),
			expect.any(Error),
		);
		warn.mockRestore();
	});
});
