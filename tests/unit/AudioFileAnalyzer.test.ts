/**
 * Unit tests for AudioFileAnalyzer.
 * @module tests/unit/AudioFileAnalyzer.test
 */

import {
	getAudioFileInfo,
	isKnownLongerThan,
	probeAudioMetadata,
	probeDurationSeconds,
	readAudioMetadata,
} from 'src/utils/AudioFileAnalyzer';
import { drainPromises } from '../helpers/async';
import { App, Notice } from 'obsidian';
import type { TFile } from 'obsidian';
import { createFile } from '../helpers/createApp';
import {
	computeDuration as mockComputeDuration,
	firstUrlSourceOptions,
	getMimeType as mockGetMimeType,
	getPrimaryAudioTrack as mockGetPrimaryAudioTrack,
	inputDispose as mockDispose,
} from '../mocks/modules/mediabunny';
import {
	installAudioElementMock,
	installObjectUrlMock,
	type AudioElementDouble,
	type InstalledMock,
	type ObjectUrlDouble,
} from '../helpers/mediaMocks';

/**
 * What the browser answers when the module asks it for a length the container
 * did not carry. Null makes the element report an error, which is the case
 * that falls through to the decode.
 */
let mediaDuration: number | null = null;

let audioMock: InstalledMock<AudioElementDouble>;
let urlMock: InstalledMock<ObjectUrlDouble>;

beforeEach(() => {
	mediaDuration = null;
	urlMock = installObjectUrlMock();
	audioMock = installAudioElementMock((audio) => {
		if (mediaDuration === null) {
			audio.emit('error');
			return;
		}
		audio.duration = mediaDuration;
		audio.emit('loadedmetadata');
	});
});

afterEach(() => {
	audioMock.restore();
	urlMock.restore();
});

// The container probe runs against the shared mediabunny double. Its track
// and duration spies answer with no track by default, so the decode-fallback
// tests keep exercising the AudioContext path and the probe tests script them.
jest.mock('mediabunny', () => require('../mocks/modules/mediabunny'));

jest.mock('src/platform/capabilities', () => {
	const actual = jest.requireActual<
		typeof import('src/platform/capabilities')
	>('src/platform/capabilities');
	return { ...actual, isDecodableSize: jest.fn(() => true) };
});

/** What a parsed track reports, for the fields a test cares about. */
interface ParsedTrack {
	sampleRate?: number;
	channels?: number;
	codec?: string | null;
	declaredBitrate?: number | null;
	packetBitrate?: number;
}

/**
 * A primary audio track as mediabunny hands it back once a container parsed:
 * the numbers the dialog shows and the two bitrate sources it reads. By
 * default the track declares no bitrate, as every container but MP4 does, and
 * its packets carry 128 kbps of Opus.
 * @param track - The fields that differ from that default
 */
function parsedTrack(track: ParsedTrack = {}): {
	getSampleRate: () => number;
	getNumberOfChannels: () => number;
	getCodec: jest.Mock;
	getAverageBitrate: jest.Mock;
	computePacketStats: jest.Mock;
} {
	return {
		getSampleRate: () => track.sampleRate ?? 48000,
		getNumberOfChannels: () => track.channels ?? 2,
		getCodec: jest
			.fn()
			.mockResolvedValue(
				track.codec === undefined ? 'opus' : track.codec,
			),
		getAverageBitrate: jest
			.fn()
			.mockResolvedValue(track.declaredBitrate ?? null),
		computePacketStats: jest.fn().mockResolvedValue({
			packetCount: 4500,
			averagePacketRate: 50,
			averageBitrate: track.packetBitrate ?? 128000,
		}),
	};
}

// Setup mock AudioContext
const mockDecodeAudioData = jest.fn();
const mockClose = jest.fn();

class MockAudioContext {
	state = 'running';
	decodeAudioData = mockDecodeAudioData;
	close = mockClose;
}

describe('getAudioFileInfo', () => {
	let app: App;
	let file: TFile;

	beforeEach(() => {
		app = new App();
		// 1.5 MB webm: the size feeds the bitrate the analyzer reports, and the
		// extension picks the codec it infers.
		file = createFile('test.webm', { size: 1572864 });

		// Set default mocked behaviors
		jest.mocked(app.vault.readBinary).mockResolvedValue(new ArrayBuffer(8));

		// Reset AudioContext mocks
		mockDecodeAudioData.mockResolvedValue({
			duration: 90, // 1.5 minutes
			sampleRate: 48000,
			numberOfChannels: 2,
		});
		mockClose.mockResolvedValue(undefined);

		// Default: the probe cannot parse the container, so the decode
		// fallback runs (the pre-probe behavior the older tests assert).
		mockGetPrimaryAudioTrack.mockRejectedValue(
			new Error('unparseable container'),
		);
		mockComputeDuration.mockResolvedValue(0);
		mockGetMimeType.mockResolvedValue('audio/webm; codecs="opus"');

		Object.defineProperty(window, 'AudioContext', {
			writable: true,
			value: MockAudioContext,
		});
	});

	it('reads metadata from the container probe without decoding', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 48000, channels: 2 }),
		);
		mockComputeDuration.mockResolvedValue(90);

		const result = await getAudioFileInfo(app, file);

		// The bitrate is the audio's own, from its packets: the file size
		// over the length would have said 140 kbps, counting the container.
		expect(result).toEqual({
			fileName: 'test.webm',
			fileSize: '1.5 MB',
			duration: '1:30',
			containerFormat: 'audio/webm',
			audioCodec: 'opus',
			bitrate: '128 kbps',
			sampleRate: '48000 Hz',
			channels: '2 (Stereo)',
		});
		// The probe answered, so the expensive full decode never ran
		expect(mockDecodeAudioData).not.toHaveBeenCalled();
		expect(mockDispose).toHaveBeenCalledTimes(1);
	});

	it('reads only ranges, never the whole file, when the probe parses', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 48000, channels: 2 }),
		);
		mockComputeDuration.mockResolvedValue(90);

		await getAudioFileInfo(app, file);

		// The vault adapter has no ranged read, so going through it would hold
		// a multi-hour recording in memory to look at its header. The resource
		// URL serves ranges, and mediabunny fetches only what it parses.
		const { UrlSource } = jest.requireMock<{ UrlSource: jest.Mock }>(
			'mediabunny',
		);
		expect(UrlSource).toHaveBeenCalledWith(
			'app://vault/test.webm',
			expect.anything(),
		);
		expect(app.vault.readBinary).not.toHaveBeenCalled();
	});

	it('gives up on a failed request instead of retrying it', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(parsedTrack());
		mockComputeDuration.mockResolvedValue(90);

		await getAudioFileInfo(app, file);

		// Mediabunny's default retries a rejected fetch forever unless it
		// suspects a cross-origin refusal, and the mobile WebView serves the
		// vault from its own origin: the dialog waited on a file that would
		// never answer. No retry hands the failure to the buffered read.
		expect(firstUrlSourceOptions().getRetryDelay?.(1)).toBeNull();
	});

	it('falls back to the whole-file read when the ranged probe cannot parse', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		mockGetPrimaryAudioTrack
			.mockRejectedValueOnce(new Error('range request refused'))
			.mockResolvedValue(parsedTrack({ sampleRate: 48000, channels: 2 }));
		mockComputeDuration.mockResolvedValue(90);

		const result = await getAudioFileInfo(app, file);

		// An environment that does not honor the range request still gets
		// its metadata, from the bytes rather than from a decode.
		expect(result?.duration).toBe('1:30');
		expect(app.vault.readBinary).toHaveBeenCalledTimes(1);
		expect(mockDecodeAudioData).not.toHaveBeenCalled();
	});

	it.each([
		{ probe: 'ranged', rangedFails: false },
		{ probe: 'buffered', rangedFails: true },
	])(
		'reads through the $probe probe before its input is disposed',
		async ({ rangedFails }) => {
			jest.spyOn(console, 'warn').mockImplementation();
			let refuseRange = rangedFails;

			mockGetPrimaryAudioTrack.mockImplementation(
				async (input: { disposed: boolean }) => {
					if (refuseRange) {
						refuseRange = false;
						throw new Error('range request refused');
					}
					// One turn of the event loop is all a real read needs to
					// outlive a scope that ended at the return instead of at
					// the answer.
					await drainPromises();
					if (input.disposed) {
						throw new Error('Input has been disposed.');
					}
					return parsedTrack({ sampleRate: 48000, channels: 2 });
				},
			);

			mockComputeDuration.mockResolvedValue(90);

			const result = await getAudioFileInfo(app, file);

			// The container answered, so the whole-file decode never ran.
			expect(result?.duration).toBe('1:30');
			expect(mockDecodeAudioData).not.toHaveBeenCalled();
		},
	);

	it('names the container and codec the parse read, not the ones the extension suggests', async () => {
		// A .webm can hold Vorbis, and a file renamed by hand anything at all.
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ codec: 'vorbis' }),
		);
		mockGetMimeType.mockResolvedValue('audio/ogg; codecs="vorbis"');
		mockComputeDuration.mockResolvedValue(90);

		const result = await getAudioFileInfo(app, file);

		expect(result).toMatchObject({
			containerFormat: 'audio/ogg',
			audioCodec: 'vorbis',
		});
	});

	it('reports the bitrate the track declares without walking its packets', async () => {
		const track = parsedTrack({ declaredBitrate: 96000 });
		mockGetPrimaryAudioTrack.mockResolvedValue(track);
		mockComputeDuration.mockResolvedValue(90);

		const result = await getAudioFileInfo(app, file);

		expect(result?.bitrate).toBe('96 kbps');
		expect(track.computePacketStats).not.toHaveBeenCalled();
	});

	it('measures an undeclared bitrate over a bounded run of packets', async () => {
		// The walk reads packet headers only, but over a container without an
		// index that is the whole file through the resource URL, so it stops
		// after enough packets to settle a variable-bitrate average.
		const track = parsedTrack({ packetBitrate: 32400 });
		mockGetPrimaryAudioTrack.mockResolvedValue(track);
		mockComputeDuration.mockResolvedValue(90);

		const result = await getAudioFileInfo(app, file);

		expect(result?.bitrate).toBe('32 kbps');
		expect(track.computePacketStats).toHaveBeenCalledWith(30000);
	});

	it.each([
		{ name: 'declare none and carry no packets', packetBitrate: 0 },
		{
			name: 'last no time at all',
			packetBitrate: Number.POSITIVE_INFINITY,
		},
	])(
		'falls back to the size over the length when the packets $name',
		async ({ packetBitrate }) => {
			mockGetPrimaryAudioTrack.mockResolvedValue(
				parsedTrack({ declaredBitrate: 0, packetBitrate }),
			);
			mockComputeDuration.mockResolvedValue(90);

			const result = await getAudioFileInfo(app, file);

			expect(result?.bitrate).toBe('140 kbps');
		},
	);

	it('says the codec is unknown where the parse could not name it', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ codec: null }),
		);
		mockComputeDuration.mockResolvedValue(90);

		const result = await getAudioFileInfo(app, file);

		// The extension would have said opus, which the bytes did not.
		expect(result?.audioCodec).toBe('unknown');
	});

	it('keeps the numbers and describes by extension when the contents cannot be read', async () => {
		const warn = jest.spyOn(console, 'warn').mockImplementation();
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 44100, channels: 1 }),
		);
		mockGetMimeType.mockRejectedValue(new Error('no codec string'));
		mockComputeDuration.mockResolvedValue(90);

		const result = await getAudioFileInfo(app, file);

		expect(result).toMatchObject({
			containerFormat: 'audio/webm',
			audioCodec: 'opus',
			bitrate: '140 kbps',
			sampleRate: '44100 Hz',
			channels: '1 (Mono)',
		});
		expect(warn).toHaveBeenCalledWith(
			'[AudioRecorder] Could not read what test.webm holds; describing it by its extension:',
			expect.any(Error),
		);
	});

	it('describes the contents from the bytes when only the buffered parse reads them', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		mockGetPrimaryAudioTrack
			.mockRejectedValueOnce(new Error('range request refused'))
			.mockResolvedValue(parsedTrack({ codec: 'flac' }));
		mockGetMimeType.mockResolvedValue('audio/flac');
		mockComputeDuration.mockResolvedValue(90);

		const result = await getAudioFileInfo(app, file);

		expect(result).toMatchObject({
			containerFormat: 'audio/flac',
			audioCodec: 'flac',
		});
	});

	it('disposes the probe input even when parsing fails', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		await getAudioFileInfo(app, file);
		expect(mockDispose).toHaveBeenCalled();
		// The decode fallback provided the metadata instead
		expect(mockDecodeAudioData).toHaveBeenCalledTimes(1);
	});

	it('accuratelies extract and format audio metadata', async () => {
		const result = await getAudioFileInfo(app, file);

		expect(result).not.toBeNull();
		expect(result).toEqual({
			fileName: 'test.webm',
			fileSize: '1.5 MB',
			duration: '1:30',
			containerFormat: 'audio/webm',
			audioCodec: 'opus',
			bitrate: '140 kbps', // (1572864 * 8) / 90 / 1000 = ~139.8 -> 140
			sampleRate: '48000 Hz',
			channels: '2 (Stereo)',
		});
	});

	it.each([
		{ channels: 0, shown: '0 channels' },
		{ channels: 1, shown: '1 (Mono)' },
		{ channels: 2, shown: '2 (Stereo)' },
		// Three is the first count past the named layouts, and the one an
		// off-by-one in the stereo branch would mislabel.
		{ channels: 3, shown: '3 channels' },
		{ channels: 6, shown: '6 channels' },
	])(
		'names a $channels-channel layout as "$shown"',
		async ({ channels, shown }) => {
			// Mono and stereo have names a reader recognises; beyond that the
			// count is the only honest description.
			mockDecodeAudioData.mockResolvedValue({
				duration: 60,
				sampleRate: 44100,
				numberOfChannels: channels,
			});

			const result = await getAudioFileInfo(app, file);

			expect(result?.channels).toBe(shown);
		},
	);

	it.each([
		{ extension: 'mp4', container: 'audio/mp4', codec: 'aac' },
		{ extension: 'ogg', container: 'audio/ogg', codec: 'opus/vorbis' },
	])(
		'infers $container and $codec from a .$extension file',
		async ({ extension, container, codec }) => {
			// The container probe fails on these fixtures, so the extension
			// is all that is left to describe the file with.
			(file as { extension: string }).extension = extension;

			const result = await getAudioFileInfo(app, file);

			expect(result?.containerFormat).toBe(container);
			expect(result?.audioCodec).toBe(codec);
		},
	);

	it('formats very small files correctly', async () => {
		(file as { stat: { size: number } }).stat.size = 500;
		mockDecodeAudioData.mockResolvedValue({
			duration: 1,
			sampleRate: 44100,
			numberOfChannels: 1,
		});
		const result = await getAudioFileInfo(app, file);
		expect(result?.fileSize).toBe('500 Bytes');
		expect(result?.bitrate).toBe('4 kbps'); // 500 * 8 / 1000 = 4k
	});

	it('says a length nothing could read is unknown rather than zero', async () => {
		mockDecodeAudioData.mockResolvedValue({
			duration: 0,
			sampleRate: 44100,
			numberOfChannels: 1,
		});

		const result = await getAudioFileInfo(app, file);

		// "0:00" and "0 kbps" are claims about the recording, and both are
		// false: nothing read a length, so the dialog says so instead of
		// reporting a file that lasts no time and carries no data.
		expect(result?.duration).toBe('unknown');
		expect(result?.bitrate).toBe('unknown');
	});

	it('asks the same URL for a length the ranged parse did not carry', async () => {
		// The ranged parse succeeds on this plugin's own recordings, it just
		// carries no length. Only the length is missing, and the address the
		// parse streamed from answers it: reading the file in to ask would hold
		// the whole recording in memory, and a second copy of it for the blob,
		// for one number - on exactly the files the plugin records itself.
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 48000, channels: 2 }),
		);
		mockComputeDuration.mockResolvedValue(0);
		mediaDuration = 90;

		const result = await getAudioFileInfo(app, file);

		expect(result?.duration).toBe('1:30');
		expect(app.vault.readBinary).not.toHaveBeenCalled();
		expect(mockDecodeAudioData).not.toHaveBeenCalled();
		// Streamed, not copied: the media element is pointed at the resource
		// path rather than at a blob built from bytes held in memory.
		expect(audioMock.instances.at(-1)?.src).toBe('app://vault/test.webm');
		expect(urlMock.instances[0]?.created).toHaveLength(0);
	});

	it('keeps the ranged parse when the media read answers nothing either', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 48000, channels: 2 }),
		);
		mockComputeDuration.mockResolvedValue(0);
		// mediaDuration stays null, which makes the element report an error.

		const result = await getAudioFileInfo(app, file);

		// The sample rate and channel count the ranged parse did read are still
		// worth showing; only the length is missing. A decode could add nothing
		// but the length the browser has just declined to read, on the same
		// demuxer, so the file is never read in to pay for that answer twice.
		expect(result?.sampleRate).toBe('48000 Hz');
		expect(result?.duration).toBe('unknown');
		expect(app.vault.readBinary).not.toHaveBeenCalled();
		expect(mockDecodeAudioData).not.toHaveBeenCalled();
	});

	it('reads the bytes only where the container did not parse at all', async () => {
		// Then the sample rate and the channel count exist nowhere but the
		// decoded buffer, so the bytes are what is left to read.
		mockGetPrimaryAudioTrack.mockRejectedValue(new Error('unparseable'));
		mockDecodeAudioData.mockResolvedValue({
			duration: 12,
			sampleRate: 44100,
			numberOfChannels: 1,
		});
		jest.spyOn(console, 'warn').mockImplementation(() => {});

		const result = await getAudioFileInfo(app, file);

		expect(app.vault.readBinary).toHaveBeenCalledTimes(1);
		expect(result?.duration).toBe('0:12');
		expect(result?.sampleRate).toBe('44100 Hz');
	});

	it('returns null and show Notice if decoding throws', async () => {
		mockDecodeAudioData.mockRejectedValue(new Error('Invalid audio data'));

		// A decode that fails is logged rather than announced: the fallback is
		// also reached from a background probe, so what an unreadable file
		// should say belongs to the action the user opened.
		const consoleSpy = jest
			.spyOn(console, 'warn')
			.mockImplementation(() => {});

		const result = await getAudioFileInfo(app, file);

		expect(result).toBeNull();
		expect(Notice).toHaveBeenCalledWith(
			'Could not read this audio file to show its details.',
		);
		expect(consoleSpy).toHaveBeenCalled();
	});

	it('closes AudioContext in finally block', async () => {
		await getAudioFileInfo(app, file);
		expect(mockClose).toHaveBeenCalledTimes(1);
	});

	it('returns null if AudioContext is not supported', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => {});
		Object.defineProperty(window, 'AudioContext', {
			writable: true,
			value: undefined,
		});
		Object.defineProperty(window, 'webkitAudioContext', {
			writable: true,
			value: undefined,
		});

		const result = await getAudioFileInfo(app, file);
		expect(result).toBeNull();
		expect(Notice).toHaveBeenCalledWith(
			'Could not read this audio file to show its details.',
		);
	});

	it('tells the user when reading the file fails outright', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		const error = jest.spyOn(console, 'error').mockImplementation();
		jest.mocked(app.vault.readBinary).mockRejectedValue(
			new Error('file vanished'),
		);

		const result = await getAudioFileInfo(app, file);

		expect(result).toBeNull();
		expect(Notice).toHaveBeenCalledWith(
			'An error occurred while analyzing the audio file.',
		);
		expect(error).toHaveBeenCalledWith(
			'[AudioRecorder] Error analyzing audio file:',
			expect.any(Error),
		);
	});
});

describe('probeAudioMetadata', () => {
	it('answers from the container headers alone', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 16000, channels: 1 }),
		);
		mockComputeDuration.mockResolvedValue(42);

		const result = await probeAudioMetadata(new ArrayBuffer(8), 'a.wav');

		// The cheap question a caller asks before deciding to decode, so it
		// asks nothing more of the file than the headers: no description, no
		// browser read of the length, no decode.
		expect(result).toEqual({
			durationSeconds: 42,
			sampleRate: 16000,
			channels: 1,
		});
		expect(mockGetMimeType).not.toHaveBeenCalled();
		expect(mockDecodeAudioData).not.toHaveBeenCalled();
	});

	it('answers null for a container without an audio track', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(null);

		const result = await probeAudioMetadata(new ArrayBuffer(8), 'a.mp4');

		expect(result).toBeNull();
		expect(mockDispose).toHaveBeenCalledTimes(1);
	});
});

describe('readAudioMetadata', () => {
	beforeEach(() => {
		mockDecodeAudioData.mockResolvedValue({
			duration: 90,
			sampleRate: 48000,
			numberOfChannels: 2,
		});
		mockClose.mockResolvedValue(undefined);
		Object.defineProperty(window, 'AudioContext', {
			writable: true,
			value: MockAudioContext,
		});
	});

	it('answers from the container headers without decoding', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 44100, channels: 1 }),
		);
		mockComputeDuration.mockResolvedValue(120);

		const result = await readAudioMetadata(new ArrayBuffer(8), 'a.webm');

		expect(result).toEqual({
			durationSeconds: 120,
			sampleRate: 44100,
			channels: 1,
		});
		expect(mockDecodeAudioData).not.toHaveBeenCalled();
	});

	it('decodes when the container cannot be parsed', async () => {
		mockGetPrimaryAudioTrack.mockRejectedValue(new Error('unparseable'));
		jest.spyOn(console, 'warn').mockImplementation(() => {});

		const result = await readAudioMetadata(new ArrayBuffer(8), 'a.webm');

		expect(result?.durationSeconds).toBe(90);
		expect(mockDecodeAudioData).toHaveBeenCalledTimes(1);
	});

	it('reads the length through the browser when the headers carry none, and never decodes', async () => {
		// A recorder writing live leaves no duration in the segment it has not
		// finished, which is what this plugin's own recordings look like. Those
		// are also the long ones, so answering with a full PCM decode would put
		// the most expensive read in the plugin on its most ordinary path.
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 48000, channels: 2 }),
		);
		mockComputeDuration.mockResolvedValue(0);
		mediaDuration = 3600;

		const result = await readAudioMetadata(new ArrayBuffer(8), 'a.webm');

		expect(result).toEqual({
			durationSeconds: 3600,
			sampleRate: 48000,
			channels: 2,
		});
		expect(mockDecodeAudioData).not.toHaveBeenCalled();
	});

	it('names the container so the browser picks a demuxer instead of sniffing', async () => {
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 48000, channels: 2 }),
		);
		mockComputeDuration.mockResolvedValue(0);
		mediaDuration = 10;

		await readAudioMetadata(new ArrayBuffer(8), 'Recordings/talk.mp4');

		expect(URL.createObjectURL).toHaveBeenCalledWith(
			expect.objectContaining({ type: 'audio/mp4' }),
		);
	});

	it('leaves the length unread rather than decoding for it', async () => {
		// The browser has just declined, on the same demuxer decodeAudioData
		// uses, so a decode is not a second opinion - it is the whole recording
		// expanded to PCM to ask a question that was already answered "no". A
		// two-hour recording is gigabytes of samples, on the path the transcribe
		// dialog takes every time it opens.
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 48000, channels: 2 }),
		);
		mockComputeDuration.mockResolvedValue(0);
		mediaDuration = null;

		const result = await readAudioMetadata(new ArrayBuffer(8), 'a.webm');

		expect(mockDecodeAudioData).not.toHaveBeenCalled();
		// Zero is a duration, and a caller that gets one prices the run at it:
		// the transcribe dialog would quote a confident $0.00 for a recording
		// it knows nothing about. Null is the only honest answer, and what the
		// headers did read is kept.
		expect(result).toEqual({
			durationSeconds: null,
			sampleRate: 48000,
			channels: 2,
		});
	});

	it('answers null when neither path can read the file', async () => {
		mockGetPrimaryAudioTrack.mockRejectedValue(new Error('unparseable'));
		mockDecodeAudioData.mockRejectedValue(new Error('no decoder'));
		jest.spyOn(console, 'warn').mockImplementation(() => {});

		expect(
			await readAudioMetadata(new ArrayBuffer(8), 'a.webm'),
		).toBeNull();
	});

	it('does not decode a file past the platform ceiling', async () => {
		// The decode is the last reader, reached where the container did not
		// parse, and it expands the whole recording to PCM on the main thread -
		// the one thing every other decode path asks the platform about first.
		const { isDecodableSize } = jest.requireMock<{
			isDecodableSize: jest.Mock;
		}>('src/platform/capabilities');
		isDecodableSize.mockReturnValueOnce(false);
		mockGetPrimaryAudioTrack.mockRejectedValue(new Error('unparseable'));
		jest.spyOn(console, 'warn').mockImplementation(() => {});

		const result = await readAudioMetadata(new ArrayBuffer(8), 'huge.webm');

		expect(mockDecodeAudioData).not.toHaveBeenCalled();
		// Nothing read the file at all, so there is nothing to answer with.
		expect(result).toBeNull();
	});

	it('decodes a copy, leaving the caller bytes it can still use', async () => {
		// decodeAudioData does not read its input, it takes it: the buffer
		// comes back detached and empty. The transcribe dialog reads the file
		// once and hands the same bytes to the run, so decoding the original
		// left the run uploading nothing and the engine answering that the
		// audio was corrupt.
		mockGetPrimaryAudioTrack.mockRejectedValue(new Error('unparseable'));
		jest.spyOn(console, 'warn').mockImplementation(() => {});
		const bytes = new Uint8Array([1, 2, 3, 4]).buffer;

		await readAudioMetadata(bytes, 'a.webm');

		const decoded = mockDecodeAudioData.mock.calls[0]?.[0] as ArrayBuffer;
		expect(decoded).not.toBe(bytes);
		// A copy, not an empty stand-in: the decode still has to see the file.
		expect(Array.from(new Uint8Array(decoded))).toEqual([1, 2, 3, 4]);
	});

	it('never asks the browser for a length it has already been given', async () => {
		// The cheap header answer settles most files, and it settles them
		// outright: opening a media element on top of it would cost a second
		// read of the same bytes for a number already in hand.
		mockGetPrimaryAudioTrack.mockResolvedValue(
			parsedTrack({ sampleRate: 44100, channels: 1 }),
		);
		mockComputeDuration.mockResolvedValue(120);

		await readAudioMetadata(new ArrayBuffer(8), 'a.webm');

		expect(URL.createObjectURL).not.toHaveBeenCalled();
		expect(mockDecodeAudioData).not.toHaveBeenCalled();
	});
});

describe('isKnownLongerThan', () => {
	it('answers for a length that was read', () => {
		expect(isKnownLongerThan(120, 60)).toBe(true);
		expect(isKnownLongerThan(30, 60)).toBe(false);
		expect(isKnownLongerThan(60, 60)).toBe(false);
	});

	it('does not read an unknown length as short', () => {
		// Every ceiling guard in the plugin asks this, and a null that answered
		// "no, it is within the limit" would let a file of any size past the
		// check that exists to keep it out.
		expect(isKnownLongerThan(null, 60)).toBe(false);
		expect(isKnownLongerThan(null, 0)).toBe(false);
	});
});

describe('probeDurationSeconds', () => {
	/** An app with a recording whose bytes a test can watch being read. */
	function createSut(): { app: App; file: TFile } {
		const app = new App();
		const file = createFile('long.webm', { size: 900_000_000 });
		mockGetPrimaryAudioTrack.mockResolvedValue({
			getSampleRate: () => 48000,
			getNumberOfChannels: () => 1,
		});
		return { app, file };
	}

	it('answers the length the container headers carry', async () => {
		const { app, file } = createSut();
		mockComputeDuration.mockResolvedValue(3600);

		expect(await probeDurationSeconds(app, file)).toBe(3600);
	});

	it('asks the browser for a length the headers do not carry', async () => {
		const { app, file } = createSut();
		mockComputeDuration.mockResolvedValue(0);
		mediaDuration = 42;

		expect(await probeDurationSeconds(app, file)).toBe(42);
	});

	it('never reads the bytes of a container the probe cannot parse', async () => {
		const { app, file } = createSut();
		mockGetPrimaryAudioTrack.mockRejectedValue(
			new Error('unparseable container'),
		);
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);

		await probeDurationSeconds(app, file);

		expect(app.vault.readBinary).not.toHaveBeenCalled();
	});
});
