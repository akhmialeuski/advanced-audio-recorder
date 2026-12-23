/**
 * Unit tests for the names of temporary segment files: what one says has to
 * come back out of it, and no other file may pass for one.
 * @module tests/unit/segmentFiles.test
 */

import {
	deviceTag,
	parseSegmentFileName,
	segmentFileName,
} from 'src/recording/segmentFiles';
import { createSession, createTarget } from '../helpers/recordingFixtures';

const DEVICE = deviceTag('1A2B3C4D-5e6f-4711-8000-000000000000');

describe('the name of a segment', () => {
	it('gives back what a compressed one was written with', () => {
		const target = createTarget({
			fileBaseName: 'Stand-up part2-Mic',
			segmentIndex: 11,
		});

		const name = segmentFileName(
			target,
			target,
			createSession(),
			DEVICE,
			'webm',
		);

		expect(parseSegmentFileName(name)).toEqual({
			fileBaseName: 'Stand-up part2-Mic',
			device: '1a2b3c4d',
			startedAt: Date.UTC(2026, 0, 1),
			sessionId: '2026-01-01T00-00-00-000Z',
			index: 12,
			container: 'webm',
			pcm: null,
		});
	});

	it('gives back how the samples of a raw PCM one are stored', () => {
		const target = createTarget({
			pcmSampleRate: 48000,
			pcmChannels: 2,
			pcmFormat: 'float32',
		});

		const name = segmentFileName(
			target,
			target,
			createSession(),
			DEVICE,
			null,
		);

		expect(parseSegmentFileName(name)).toMatchObject({
			fileBaseName: target.fileBaseName,
			index: 1,
			container: null,
			pcm: { sampleRate: 48000, channels: 2, format: 'float32' },
		});
	});

	it('is still read with the counter of a name that was taken', () => {
		expect(
			parseSegmentFileName('rec-aar1a2b3c4d-mjuohs00-part3.webm_1_2.tmp'),
		).toMatchObject({ index: 3, container: 'webm' });
	});

	it.each([
		{ name: 'a download', file: 'movie-part1.tmp' },
		{ name: 'a segment of an older version', file: 'rec-part1.webm.tmp' },
		{ name: 'an older PCM segment', file: 'rec-pcm-part1.tmp' },
		{
			name: 'a finished part',
			file: 'rec-aar1a2b3c4d-mjuohs00-part1.webm',
		},
		{
			name: 'one with neither container nor sample layout',
			file: 'rec-aar1a2b3c4d-mjuohs00-part1.tmp',
		},
		{
			name: 'one in an unknown sample layout',
			file: 'rec-aar1a2b3c4d-mjuohs00-48000x2-int8-pcm-part1.tmp',
		},
		{ name: 'a note', file: 'aar1a2b3c4d.md' },
	])('is not read from $name', ({ file }) => {
		expect(parseSegmentFileName(file)).toBeNull();
	});
});

describe('deviceTag', () => {
	it.each([
		{ name: 'a UUID', id: 'AB12cd34-0000', tag: 'ab12cd34' },
		{ name: 'a tag', id: 'ab12cd34', tag: 'ab12cd34' },
		{ name: 'a short token', id: 'x1', tag: 'x1000000' },
		{ name: 'no token', id: '', tag: '00000000' },
	])('shortens $name to eight letters and digits', ({ id, tag }) => {
		expect(deviceTag(id)).toBe(tag);
	});
});
