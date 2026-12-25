/**
 * Properties of what the plugin writes and reads back: whatever goes in has to
 * come out again, for inputs nobody thought to list.
 */

import * as fc from 'fast-check';
import {
	type PlayerMarker,
	MarkerColor,
	MARKER_KIND,
	parseMarkers,
	serializeMarkers,
	sortMarkers,
} from 'src/markers/markerModel';
import {
	deviceTag,
	parseSegmentFileName,
	segmentFileName,
} from 'src/recording/segmentFiles';
import {
	DEFAULT_TRANSCRIPT_MARKDOWN_OPTIONS,
	formatTranscriptMarkdown,
	parseTranscriptLine,
} from 'src/transcription/transcriptFormat';
import { formatTimecode, parseTimecode } from 'src/utils/TimeUtils';
import { expectForAll } from '../helpers/property';
import { createSession, createTarget } from '../helpers/recordingFixtures';
import { seg } from '../helpers/transcriptFixtures';

/** Offsets in a recording of up to about four months. */
const seconds = fc.double({ min: 0, max: 1e7, noNaN: true });

describe('a timecode', () => {
	it('is read back as the whole second it was written for', () => {
		expectForAll(fc.tuple(seconds, seconds), ([time, reference]) => {
			expect(parseTimecode(formatTimecode(time, reference))).toBe(
				Math.floor(time),
			);
		});
	});

	it('is a time that is not negative, or nothing, for any text', () => {
		const text = fc.oneof(
			fc.string(),
			fc.string({ unit: fc.constantFrom(...'0159:. -') }),
		);

		expectForAll(text, (value) => {
			expect(parseTimecode(value) ?? 0).toBeGreaterThanOrEqual(0);
		});
	});
});

describe('the name of a segment', () => {
	/** A base name as the file system takes it, some built like a segment's. */
	const baseName = fc
		.tuple(
			fc.stringMatching(/^[^\\/:*?"<>|\n\r\u2028\u2029]{1,30}$/),
			fc.constantFrom('', '-part2', '-aar1a2b3c4d-mjuohs00-part3.webm'),
		)
		.map((parts) => parts.join(''));

	it('gives back everything it was built from', () => {
		const parts = fc.record({
			fileBaseName: baseName,
			segmentIndex: fc.nat(99999),
			deviceId: fc.string(),
			startedAt: fc.nat(Date.UTC(2200, 0, 1)),
			sampleRate: fc.integer({ min: 8000, max: 192000 }),
			channels: fc.integer({ min: 1, max: 32 }),
			format: fc.constantFrom('int16', 'int24', 'float32'),
			container: fc.constantFrom('webm', 'mp4', 'ogg', null),
		});

		expectForAll(parts, (part) => {
			const session = createSession();
			const device = deviceTag(part.deviceId);
			const target = createTarget({
				fileBaseName: part.fileBaseName,
				segmentIndex: part.segmentIndex,
				pcmSampleRate: part.sampleRate,
				pcmChannels: part.channels,
				pcmFormat: part.format,
			});

			const name = segmentFileName(
				target,
				target,
				{
					...session,
					fileName: {
						...session.fileName,
						startedAt: part.startedAt,
					},
				},
				device,
				part.container,
			);

			expect(parseSegmentFileName(name)).toMatchObject({
				fileBaseName: part.fileBaseName,
				device,
				startedAt: part.startedAt,
				index: part.segmentIndex + 1,
				container: part.container,
				pcm:
					part.container === null
						? {
								sampleRate: part.sampleRate,
								channels: part.channels,
								format: part.format,
							}
						: null,
			});
		});
	});
});

describe('the markers of a recording', () => {
	const marker: fc.Arbitrary<PlayerMarker> = fc.record(
		{
			id: fc.string(),
			time: seconds,
			label: fc.string(),
			kind: fc.constantFrom(...Object.values(MARKER_KIND)),
			note: fc.string().filter((note) => note.trim() !== ''),
			color: fc.constantFrom(...Object.values(MarkerColor)),
		},
		{ requiredKeys: ['id', 'time', 'label', 'kind'] },
	);
	/** Entries of a file someone edited: right keys, anything under them. */
	const damaged = fc.array(
		fc.oneof(
			marker,
			fc.record(
				{
					id: fc.oneof(fc.string(), fc.jsonValue()),
					time: fc.oneof(fc.double(), fc.jsonValue()),
					label: fc.jsonValue(),
					kind: fc.constantFrom('bookmark', 'chapter', 'other', 1),
					note: fc.oneof(fc.string(), fc.jsonValue()),
					color: fc.oneof(fc.constant('red'), fc.jsonValue()),
				},
				{ requiredKeys: [] },
			),
			fc.jsonValue(),
		),
	);

	it('come back from their file as they were, in order of time', () => {
		expectForAll(fc.array(marker), (markers) => {
			const file = JSON.stringify(serializeMarkers(markers));

			expect(parseMarkers(JSON.parse(file))).toEqual(
				sortMarkers(markers),
			);
		});
	});

	it('are settled by one reading of a damaged file', () => {
		expectForAll(damaged, (entries) => {
			const read = parseMarkers(entries);

			expect(parseMarkers(serializeMarkers(read))).toEqual(read);
		});
	});
});

describe('a transcript line', () => {
	const words = fc
		.array(fc.stringMatching(/^[\p{L}\d.,:!?'()-]{1,12}$/u), {
			minLength: 1,
			maxLength: 12,
		})
		.map((list) => list.join(' '));

	it('gives back the speaker and the words it was written with', () => {
		const line = fc.record({
			time: seconds,
			text: words,
			speaker: words,
			timestampLinks: fc.boolean(),
		});

		expectForAll(line, ({ time, text, speaker, timestampLinks }) => {
			const options = {
				...DEFAULT_TRANSCRIPT_MARKDOWN_OPTIONS,
				timestampLinks,
			};
			const written = formatTranscriptMarkdown(
				{
					segments: [seg(time, time + 1, text, speaker)],
					speakers: [speaker],
				},
				options,
				(_at, label) => `[[audio.webm#t=${label}|${label}]]`,
			);

			const read = parseTranscriptLine(written, options, []);

			expect(read?.speaker).toBe(speaker);
			expect(written.slice(read?.textStart, read?.textEnd)).toBe(text);
		});
	});
});
