/**
 * Tests for locating a recording's transcript for auto chapters: the
 * sidecar-recorded outputs are authoritative when present (files in format
 * preference order, then notes scoped by timecode links, with the recorded
 * provenance language riding along), while a recording without recorded
 * outputs falls back to legacy discovery (files next to the audio by name,
 * then referencing notes). "No transcript" is reported as null.
 */

import { type App, type CachedMetadata, type TFile, TFolder } from 'obsidian';
import {
	loadTranscriptLines,
	timedLinesFromTranscript,
	type TranscriptSectionReader,
} from 'src/chapters/transcriptSources';
import {
	emptyTranscriptSection,
	type NoteOutput,
	type TranscriptSection,
} from 'src/sidecar/recordingSidecarModel';
import type { Transcript } from 'src/transcription/TranscriptTypes';
import { directoryOf } from 'src/utils/paths';
import {
	createFile,
	createMockApp,
	type NoteCache,
	noteReferences,
} from '../helpers/createApp';

/** Builds a fake App over an in-memory file map with a metadata cache. */
function makeApp(
	files: Map<string, string>,
	opts: {
		resolvedLinks?: Record<string, Record<string, number>>;
		caches?: Record<string, NoteCache>;
	} = {},
): App {
	const { resolvedLinks = {}, caches = {} } = opts;
	return createMockApp({
		vault: {
			getAbstractFileByPath: (path: string): TFolder => {
				// The folder the recording sits in, holding the files of the
				// map that sit in it too.
				const folder = new TFolder();
				const dir = path === '/' ? '' : path;
				folder.children = [...files.keys()]
					.filter((file) => directoryOf(file) === dir)
					.map((file) => createFile(file));
				return folder;
			},
			getFileByPath: (path: string): TFile | null =>
				files.has(path) ? createFile(path) : null,
			cachedRead: async (file: TFile): Promise<string> =>
				files.get(file.path) ?? '',
		},
		metadataCache: {
			resolvedLinks,
			getFileCache: (file: TFile): CachedMetadata | null =>
				(caches[file.path] as CachedMetadata | undefined) ?? null,
			getFirstLinkpathDest: (linkpath: string): TFile | null => {
				for (const path of files.keys()) {
					if (
						path.split('/').pop() === linkpath ||
						path === linkpath
					) {
						return createFile(path);
					}
				}
				return null;
			},
		},
	}).app;
}

describe('timedLinesFromTranscript', () => {
	it('renders one line per segment with the speaker prefixed', () => {
		const transcript: Transcript = {
			segments: [
				{ start: 0, end: 4, text: 'hello', speaker: 'Speaker 1' },
				{ start: 5, end: 9, text: 'world' },
				{ start: 10, end: 11, text: '   ' },
			],
			speakers: ['Speaker 1'],
		};
		expect(timedLinesFromTranscript(transcript)).toEqual([
			{ time: 0, text: 'Speaker 1: hello' },
			{ time: 5, text: 'world' },
		]);
	});
});

describe('loadTranscriptLines', () => {
	it('returns null when the recording has no transcript anywhere', async () => {
		const files = new Map([['rec.wav', '']]);
		const app = makeApp(files);
		expect(
			await loadTranscriptLines(app, createFile('rec.wav')),
		).toBeNull();
	});

	it('looks for the transcript in the folder of the recording only', async () => {
		const srt = '1\n00:00:01,000 --> 00:00:02,000\nhello\n';
		const files = new Map([
			['Calls/rec.wav', ''],
			['Calls/rec.srt', srt],
			['Other/rec.transcript.json', '{"segments":[]}'],
		]);
		const app = makeApp(files);
		const found = await loadTranscriptLines(
			app,
			createFile('Calls/rec.wav'),
		);
		expect(found?.origin).toBe('Calls/rec.srt');

		// A same-named transcript in another folder belongs to another
		// recording, so a recording without its own has none.
		files.delete('Calls/rec.srt');
		expect(
			await loadTranscriptLines(app, createFile('Calls/rec.wav')),
		).toBeNull();
	});

	it('finds no transcript file when the vault does not list the folder', async () => {
		const files = new Map([
			['rec.wav', ''],
			['rec.srt', '1\n00:00:01,000 --> 00:00:02,000\nhello\n'],
		]);
		const app = makeApp(files);
		app.vault.getAbstractFileByPath = (): null => null;
		expect(
			await loadTranscriptLines(app, createFile('rec.wav')),
		).toBeNull();
	});

	it('reads the JSON sidecar first', async () => {
		const transcript = {
			segments: [
				{ start: 0, end: 3, text: 'hi', speaker: 'Speaker 1' },
				{ start: 4, end: 8, text: 'there' },
			],
		};
		const files = new Map([
			['rec.wav', ''],
			['rec.transcript.json', JSON.stringify(transcript)],
			['rec.txt', '[0:10] should not win'],
		]);
		const app = makeApp(files);
		const found = await loadTranscriptLines(app, createFile('rec.wav'));
		expect(found?.origin).toBe('rec.transcript.json');
		expect(found?.lines).toEqual([
			{ time: 0, text: 'Speaker 1: hi' },
			{ time: 4, text: 'there' },
		]);
	});

	it('carries the language from the JSON sidecar', async () => {
		const transcript = {
			language: 'ru',
			segments: [{ start: 0, end: 3, text: 'привет' }],
		};
		const files = new Map([
			['rec.wav', ''],
			['rec.transcript.json', JSON.stringify(transcript)],
		]);
		const app = makeApp(files);
		const found = await loadTranscriptLines(app, createFile('rec.wav'));
		expect(found?.language).toBe('ru');
	});

	it('leaves the language unset for a sidecar format that has none', async () => {
		const srt = '1\n00:00:01,000 --> 00:00:02,000\nhello\n';
		const files = new Map([
			['rec.wav', ''],
			['rec.srt', srt],
		]);
		const app = makeApp(files);
		const found = await loadTranscriptLines(app, createFile('rec.wav'));
		expect(found?.lines).toHaveLength(1);
		expect(found?.language).toBeUndefined();
	});

	it('parses SRT cues with speaker prefixes', async () => {
		const srt =
			'1\n00:00:01,500 --> 00:00:04,000\nSpeaker 1: hello\n\n' +
			'2\n00:01:00,000 --> 00:01:02,000\nsecond cue\nsecond line\n';
		const files = new Map([
			['rec.wav', ''],
			['rec.srt', srt],
		]);
		const app = makeApp(files);
		const found = await loadTranscriptLines(app, createFile('rec.wav'));
		expect(found?.lines).toEqual([
			{ time: 1.5, text: 'Speaker 1: hello' },
			{ time: 60, text: 'second cue second line' },
		]);
	});

	it('parses VTT cues past the header', async () => {
		const vtt =
			'WEBVTT\n\n00:00:02.000 --> 00:00:04.000\nfirst\n\n' +
			'00:00:10.000 --> 00:00:12.000\nsecond\n';
		const files = new Map([
			['rec.wav', ''],
			['rec.vtt', vtt],
		]);
		const app = makeApp(files);
		const found = await loadTranscriptLines(app, createFile('rec.wav'));
		expect(found?.lines).toEqual([
			{ time: 2, text: 'first' },
			{ time: 10, text: 'second' },
		]);
	});

	it('parses bracketed timecodes from a TXT sidecar', async () => {
		const txt = '[0:05] Speaker 1: hi\nno timecode line\n[1:00:01] later\n';
		const files = new Map([
			['rec.wav', ''],
			['rec.txt', txt],
		]);
		const app = makeApp(files);
		const found = await loadTranscriptLines(app, createFile('rec.wav'));
		expect(found?.lines).toEqual([
			{ time: 5, text: 'Speaker 1: hi' },
			{ time: 3601, text: 'later' },
		]);
	});

	it('falls back to a note whose timecode links resolve to the audio', async () => {
		const note =
			'# Meeting\n' +
			'[[rec.wav#t=0|0:00]] **Speaker 1** welcome\n' +
			'[[rec.wav#t=65|1:05]] **Speaker 2** first topic\n' +
			'[[other.wav#t=5|0:05]] unrelated recording\n';
		const files = new Map([
			['rec.wav', ''],
			['other.wav', ''],
			['note.md', note],
		]);
		const app = makeApp(files, {
			resolvedLinks: { 'note.md': { 'rec.wav': 3, 'other.wav': 1 } },
			caches: { 'note.md': noteReferences(note) },
		});
		const found = await loadTranscriptLines(app, createFile('rec.wav'));
		expect(found?.origin).toBe('note.md');
		expect(found?.lines).toEqual([
			{ time: 0, text: 'Speaker 1 welcome' },
			{ time: 65, text: 'Speaker 2 first topic' },
		]);
	});

	it('takes no canvas that links the audio for a note', async () => {
		const line = '[[rec.wav#t=0|0:00]] welcome\n';
		const app = makeApp(
			new Map([
				['rec.wav', ''],
				['Board.canvas', line],
			]),
			{
				resolvedLinks: { 'Board.canvas': { 'rec.wav': 1 } },
				caches: { 'Board.canvas': noteReferences(line) },
			},
		);

		const found = await loadTranscriptLines(app, createFile('rec.wav'));

		expect(found).toBeNull();
	});

	// TimedLine.text is the line without its time, which travels apart in
	// TimedLine.time: a consumer that writes the time again (the chapter
	// prompt, a structured note) would otherwise write it twice. The same
	// line, as each source stores it, has to come out as the same text.
	it.each([
		[
			'the JSON sidecar',
			'rec.transcript.json',
			JSON.stringify({
				segments: [{ start: 65, end: 70, text: 'first topic' }],
			}),
		],
		[
			'an SRT file',
			'rec.srt',
			'1\n00:01:05,000 --> 00:01:10,000\nfirst topic\n',
		],
		[
			'a VTT file',
			'rec.vtt',
			'WEBVTT\n\n00:01:05.000 --> 00:01:10.000\nfirst topic\n',
		],
		['a plain-text file', 'rec.txt', '[1:05] first topic'],
		['a note', 'note.md', '# Meeting\n[[rec.wav#t=65|1:05]] first topic\n'],
		[
			'a note with the line in a callout',
			'note.md',
			'> [!quote]\n> [[rec.wav#t=65|1:05]] first topic\n',
		],
	])(
		'gives the text of a line without its time from %s',
		async (_source, path, content) => {
			const files = new Map([
				['rec.wav', ''],
				[path, content],
			]);
			const app = makeApp(files, {
				resolvedLinks: { [path]: { 'rec.wav': 1 } },
				caches: { [path]: noteReferences(content) },
			});

			const found = await loadTranscriptLines(app, createFile('rec.wav'));

			expect(found?.lines).toEqual([{ time: 65, text: 'first topic' }]);
		},
	);

	it("ignores a sibling recording's own sidecar", async () => {
		const files = new Map([
			['rec.wav', ''],
			['rec_1.wav', ''],
			['rec_1.txt', '[0:05] belongs to the sibling'],
		]);
		const app = makeApp(files);
		expect(
			await loadTranscriptLines(app, createFile('rec.wav')),
		).toBeNull();
	});
});

describe('loadTranscriptLines with a recorded sidecar section', () => {
	const sidecarWith = (
		section: TranscriptSection,
	): TranscriptSectionReader => ({
		getTranscript: () => Promise.resolve(section),
	});

	function recordedNote(path: string): NoteOutput {
		return {
			path,
			templates: {
				lineFormat: '{timestamp} {speaker} {text}',
				speakerFormat: '**{speaker}**',
				includeTimestamps: true,
				timestampLinks: true,
				mergeConsecutiveSpeaker: true,
			},
			heading: 'Transcript',
			writtenAt: 't',
		};
	}

	it('reads the recorded file output instead of scanning for candidates', async () => {
		// The recorded output lives at a collision path; the decoy at the
		// canonical name would win a discovery scan but must not be touched.
		const files = new Map([
			['rec.wav', ''],
			['rec_1.txt', '[0:05] recorded output'],
			['rec.txt', '[0:05] decoy at the canonical path'],
		]);
		const app = makeApp(files);
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			fileOutputs: [{ path: 'rec_1.txt', format: 'txt', writtenAt: 't' }],
		};
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(section),
		);
		expect(found?.origin).toBe('rec_1.txt');
		expect(found?.lines).toEqual([{ time: 5, text: 'recorded output' }]);
	});

	it('prefers the recorded JSON output over other recorded formats', async () => {
		const transcript = {
			language: 'ru',
			segments: [{ start: 0, end: 3, text: 'привет' }],
		};
		const files = new Map([
			['rec.wav', ''],
			['rec.srt', '1\n00:00:00,000 --> 00:00:01,000\nsubtitle line'],
			['rec.transcript.json', JSON.stringify(transcript)],
		]);
		const app = makeApp(files);
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			fileOutputs: [
				{ path: 'rec.srt', format: 'srt', writtenAt: 't' },
				{ path: 'rec.transcript.json', format: 'json', writtenAt: 't' },
			],
		};
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(section),
		);
		expect(found?.origin).toBe('rec.transcript.json');
		expect(found?.language).toBe('ru');
	});

	it('falls back to the recorded provenance language for non-JSON outputs', async () => {
		const files = new Map([
			['rec.wav', ''],
			['rec.srt', '1\n00:00:00,000 --> 00:00:01,000\nsubtitle line'],
		]);
		const app = makeApp(files);
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			fileOutputs: [{ path: 'rec.srt', format: 'srt', writtenAt: 't' }],
			provenance: { language: 'de' },
		};
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(section),
		);
		expect(found?.origin).toBe('rec.srt');
		expect(found?.language).toBe('de');
	});

	it('reads a recorded note, ignoring one left without timecodes', async () => {
		const note =
			'# Meeting\n' +
			'[[rec.wav#t=0|0:00]] **Speaker 1** welcome\n' +
			'[[rec.wav#t=65|1:05]] **Speaker 2** first topic\n';
		const files = new Map([
			['rec.wav', ''],
			['note.md', note],
			['cleaned.md', 'llm prose without timecodes'],
		]);
		const app = makeApp(files, {
			caches: { 'note.md': noteReferences(note) },
		});
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			noteOutputs: [recordedNote('cleaned.md'), recordedNote('note.md')],
			provenance: { language: 'en' },
		};
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(section),
		);
		expect(found?.origin).toBe('note.md');
		expect(found?.language).toBe('en');
		expect(found?.lines).toEqual([
			{ time: 0, text: 'Speaker 1 welcome' },
			{ time: 65, text: 'Speaker 2 first topic' },
		]);
	});

	it('reads an LLM-processed note whose timecoded lines survived', async () => {
		// A cleanup pass is asked to keep speaker labels and timestamps on
		// their original lines, so its note is still a usable transcript and
		// must not be excluded by the recorded flag alone.
		const note =
			'# Meeting\n' +
			'[[rec.wav#t=0|0:00]] **Speaker 1** welcome.\n' +
			'[[rec.wav#t=65|1:05]] **Speaker 2** first topic.\n';
		const files = new Map([
			['rec.wav', ''],
			['cleaned.md', note],
		]);
		const app = makeApp(files, {
			caches: { 'cleaned.md': noteReferences(note) },
		});
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			noteOutputs: [recordedNote('cleaned.md')],
		};
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(section),
		);
		expect(found?.origin).toBe('cleaned.md');
		expect(found?.lines).toEqual([
			{ time: 0, text: 'Speaker 1 welcome.' },
			{ time: 65, text: 'Speaker 2 first topic.' },
		]);
	});

	it('falls back to discovery when every recorded output is gone', async () => {
		// The recorded output was deleted, but an unrecorded transcript sits
		// next to the audio: reporting "no transcript" would hide it.
		const files = new Map([
			['rec.wav', ''],
			['rec.txt', '[0:05] unrecorded transcript'],
		]);
		const app = makeApp(files);
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			fileOutputs: [{ path: 'gone.txt', format: 'txt', writtenAt: 't' }],
		};
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(section),
		);
		expect(found?.origin).toBe('rec.txt');
		expect(found?.lines).toEqual([
			{ time: 5, text: 'unrecorded transcript' },
		]);
	});

	it('falls back to discovery when the only recorded note lost its timecodes', async () => {
		const files = new Map([
			['rec.wav', ''],
			['cleaned.md', 'llm prose, no transcript lines'],
			['rec.srt', '1\n00:00:00,000 --> 00:00:05,000\nfrom disk'],
		]);
		const app = makeApp(files);
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			noteOutputs: [recordedNote('cleaned.md')],
		};
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(section),
		);
		expect(found?.origin).toBe('rec.srt');
	});

	it('still returns null when neither records nor discovery find anything', async () => {
		const files = new Map([['rec.wav', '']]);
		const app = makeApp(files);
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			fileOutputs: [{ path: 'gone.txt', format: 'txt', writtenAt: 't' }],
		};
		expect(
			await loadTranscriptLines(
				app,
				createFile('rec.wav'),
				sidecarWith(section),
			),
		).toBeNull();
	});

	it('discovers legacy transcripts when the section records no outputs', async () => {
		const files = new Map([
			['rec.wav', ''],
			['rec.txt', '[0:05] legacy transcript'],
		]);
		const app = makeApp(files);
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(emptyTranscriptSection()),
		);
		expect(found?.origin).toBe('rec.txt');
	});

	it('falls back to discovery when the sidecar read fails', async () => {
		const files = new Map([
			['rec.wav', ''],
			['rec.txt', '[0:05] discovered'],
		]);
		const app = makeApp(files);
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		const failing: TranscriptSectionReader = {
			getTranscript: () => Promise.reject(new Error('io error')),
		};
		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			failing,
		);
		expect(found?.origin).toBe('rec.txt');
	});

	it('puts the lines of a recorded file in the order of the recording', async () => {
		const app = makeApp(
			new Map([
				['rec.wav', ''],
				['rec.txt', '[0:09] moved up by hand\n[0:05] spoken first'],
			]),
		);
		const section: TranscriptSection = {
			...emptyTranscriptSection(),
			fileOutputs: [{ path: 'rec.txt', format: 'txt', writtenAt: 't' }],
		};

		const found = await loadTranscriptLines(
			app,
			createFile('rec.wav'),
			sidecarWith(section),
		);

		expect(found?.lines.map(({ time }) => time)).toEqual([5, 9]);
	});

	it.each([
		{
			by: 'recorded',
			fileOutputs: [
				{ path: 'rec.srt', format: 'srt', writtenAt: 't' },
				{ path: 'rec.txt', format: 'txt', writtenAt: 't' },
			],
		},
		{ by: 'found beside the recording', fileOutputs: [] },
	] satisfies {
		by: string;
		fileOutputs: TranscriptSection['fileOutputs'];
	}[])(
		'reads the next transcript when one $by cannot be read',
		async ({ fileOutputs }) => {
			const app = makeApp(
				new Map([
					['rec.wav', ''],
					['rec.srt', '1\n00:00:01,000 --> 00:00:02,000\nlost'],
					['rec.txt', '[0:05] still here'],
				]),
			);

			const read = app.vault.cachedRead;
			app.vault.cachedRead = (file) =>
				file.path === 'rec.srt'
					? Promise.reject(new Error('io error'))
					: read(file);
			const warn = jest
				.spyOn(console, 'warn')
				.mockImplementation(() => undefined);

			const found = await loadTranscriptLines(
				app,
				createFile('rec.wav'),
				sidecarWith({ ...emptyTranscriptSection(), fileOutputs }),
			);

			expect(found?.origin).toBe('rec.txt');
			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining('rec.srt'),
				expect.any(Error),
			);
		},
	);
});
