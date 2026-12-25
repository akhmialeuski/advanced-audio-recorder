/**
 * Tests for what a row of the recordings view says about a recording's stored
 * data.
 */

import { storedDetails, type StoredSources } from 'src/bases/recordingsRow';
import { emptyTranscriptSection } from 'src/sidecar/recordingSidecarModel';
import { partial } from '../helpers/doubles';

type Transcript = StoredSources['transcript'];

/** The details of a sidecar that holds only what a test puts in it. */
function createSut(
	options: {
		kinds?: readonly string[];
		transcript?: Partial<Transcript>;
		failed?: number | undefined;
	} = {},
): ReturnType<typeof storedDetails> {
	return storedDetails({
		markers: (options.kinds ?? []).map((kind) =>
			partial<StoredSources['markers'][number]>({ kind }),
		),
		transcript: { ...emptyTranscriptSection(), ...options.transcript },
		failedParts:
			options.failed === undefined
				? null
				: partial<NonNullable<StoredSources['failedParts']>>({
						parts: Array.from({ length: options.failed }),
					}),
	});
}

/** A note a transcript was written into. */
const noteOutput = (
	path: string,
	writtenAt: string,
): Transcript['noteOutputs'][number] =>
	partial<Transcript['noteOutputs'][number]>({ path, writtenAt });

describe('storedDetails', () => {
	it.each([
		{ name: 'nothing', transcript: {}, failed: undefined, text: 'No' },
		{
			name: 'a run on record',
			transcript: { provenance: {} },
			failed: undefined,
			text: 'Yes',
		},
		{
			name: 'a note',
			transcript: { noteOutputs: [noteOutput('a.md', '2026')] },
			failed: 0,
			text: 'Yes',
		},
		{
			name: 'a transcript file',
			transcript: {
				fileOutputs: [
					partial<Transcript['fileOutputs'][number]>({
						path: 'a.srt',
					}),
				],
			},
			failed: 1,
			text: 'Yes, 1 part failed',
		},
		{
			name: 'only failed parts',
			transcript: {},
			failed: 2,
			text: 'No, 2 parts failed',
		},
	])(
		'answers "$text" for a sidecar with $name',
		({ transcript, failed, text }) => {
			expect(createSut({ transcript, failed }).transcript).toBe(text);
		},
	);

	it('names the speakers, by their label while they have no name', () => {
		const { speakers } = createSut({
			transcript: {
				speakers: [
					{ label: 'Speaker 1', name: 'Ann' },
					{ label: 'Speaker 2' },
				],
			},
		});

		expect(speakers).toBe('Ann, Speaker 2');
	});

	it.each([
		{ kinds: [], text: '' },
		{ kinds: ['chapter'], text: '1 chapter' },
		{ kinds: ['bookmark', 'bookmark'], text: '2 bookmarks' },
		{
			kinds: ['chapter', 'bookmark', 'chapter'],
			text: '2 chapters, 1 bookmark',
		},
	])('counts $kinds as "$text"', ({ kinds, text }) => {
		expect(createSut({ kinds }).marks).toBe(text);
	});

	it('lists the notes of the transcript latest first', () => {
		const { transcriptNotes } = createSut({
			transcript: {
				noteOutputs: [
					noteOutput('old.md', '2026-01-01T00:00:00Z'),
					noteOutput('new.md', '2026-02-01T00:00:00Z'),
				],
			},
		});

		expect(transcriptNotes).toEqual(['new.md', 'old.md']);
	});
});
