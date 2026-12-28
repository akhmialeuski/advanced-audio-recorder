/**
 * Tests for the stretches a voice is taken from: which are picked from a
 * roster, and how they are read from the recording.
 * @module tests/unit/voiceClips.test
 */

import { loadAudioEngine } from 'src/audio/audioEngine';
import * as engine from 'src/audio/mediabunnyRuntime';
import { planVoiceClips, withVoiceClips } from 'src/voices/voiceClips';
import { createFile, createMockApp } from '../helpers/createApp';
import { int16Wav } from '../helpers/pcmFixtures';
import { globals, partial } from '../helpers/doubles';

jest.mock('src/audio/audioEngine', () => ({ loadAudioEngine: jest.fn() }));

describe('planVoiceClips', () => {
	it('takes the middle of each of the longest turns before a second clip', () => {
		const clips = planVoiceClips({
			label: 'Speaker 1',
			longestTurns: [
				{ start: 100, end: 121 },
				{ start: 10, end: 17 },
			],
		});

		expect(clips).toEqual([
			{ start: 107.5, end: 113.5 },
			{ start: 10.5, end: 16.5 },
			{ start: 101.5, end: 107.5 },
		]);
	});

	it('goes on beside the middle, on both sides, in the only turn', () => {
		const clips = planVoiceClips({
			label: 'Speaker 1',
			longestTurns: [{ start: 0, end: 60 }],
		});

		expect(clips).toEqual([
			{ start: 27, end: 33 },
			{ start: 21, end: 27 },
			{ start: 33, end: 39 },
		]);
	});

	it('stays clear of the ends of a turn too short for a second clip', () => {
		// The borders an engine places are seconds off: what is left beside
		// the middle may hold the other speaker
		const clips = planVoiceClips({
			label: 'Speaker 1',
			longestTurns: [{ start: 0, end: 16 }],
		});

		expect(clips).toEqual([{ start: 5, end: 11 }]);
	});

	it('listens to the first turn of a roster without longest turns', () => {
		const clips = planVoiceClips({
			label: 'Speaker 1',
			firstStart: 0,
			firstEnd: 5,
		});

		expect(clips).toEqual([{ start: 0.5, end: 4.5 }]);
	});

	it.each([
		['who only says a word', { firstStart: 3, firstEnd: 4 }],
		['whose turns have no end', { firstStart: 3 }],
		['without any turn', {}],
	])('picks nothing for a speaker %s', (_who, turn) => {
		expect(planVoiceClips({ label: 'Speaker 1', ...turn })).toEqual([]);
	});
});

describe('withVoiceClips', () => {
	const file = createFile('talk.wav');
	const { app } = createMockApp();
	const asked: [number, number][] = [];
	let rendered: { length: number; rate: number; samples: number[] }[];

	/** A decoded piece holding one value throughout. */
	const piece = (value: number): AudioBuffer =>
		partial<AudioBuffer>({
			numberOfChannels: 1,
			length: 4,
			sampleRate: 8,
			getChannelData: () => new Float32Array(4).fill(value),
		});

	/**
	 * Puts a recording behind the audio engine.
	 * @param pieces - What it decodes to
	 * @param track - Its audio track, null for none
	 */
	const givenRecording = (
		pieces: AudioBuffer[],
		track: { canDecode(): Promise<boolean> } | null = {
			canDecode: () => Promise.resolve(true),
		},
	): void => {
		jest.mocked(loadAudioEngine).mockResolvedValue(
			partial({
				ALL_FORMATS: [],
				UrlSource: class {},
				Input: class {
					getPrimaryAudioTrack = (): Promise<unknown> =>
						Promise.resolve(track);
					dispose = (): void => undefined;
				},
				AudioBufferSink: class {
					async *buffers(
						start: number,
						end: number,
					): AsyncGenerator<{ buffer: AudioBuffer }> {
						asked.push([start, end]);
						yield* await Promise.resolve(
							pieces.map((buffer) => ({ buffer })),
						);
					}
				},
			}),
		);
	};

	beforeEach(() => {
		asked.length = 0;
		rendered = [];

		globals().AudioBuffer = class {
			readonly data: Float32Array;
			readonly duration: number;

			readonly numberOfChannels = 1;
			readonly sampleRate: number;
			readonly length: number;

			constructor(options: { length: number; sampleRate: number }) {
				this.data = new Float32Array(options.length);
				this.duration = options.length / options.sampleRate;
				this.sampleRate = options.sampleRate;
				this.length = options.length;
			}

			getChannelData(): Float32Array {
				return this.data;
			}

			copyToChannel(from: Float32Array, _: number, at = 0): void {
				this.data.set(from, at);
			}
		};
		globals().OfflineAudioContext = class {
			readonly source = {
				buffer: null as { data: Float32Array } | null,
				connect: (): void => undefined,
				start: (): void => undefined,
			};

			constructor(
				_channels: number,
				readonly length: number,
				readonly rate: number,
			) {}

			createBufferSource(): unknown {
				return this.source;
			}

			startRendering(): Promise<unknown> {
				const data = this.source.buffer?.data ?? new Float32Array(0);
				rendered.push({
					length: this.length,
					rate: this.rate,
					samples: [...data],
				});
				return Promise.resolve({ getChannelData: () => data });
			}
		};
	});

	it('joins the decoded pieces and resamples them for the model', async () => {
		givenRecording([piece(1), piece(2)]);

		const samples = await withVoiceClips(app, file, (read) =>
			read({ start: 3, end: 4 }),
		);

		expect(asked).toEqual([[3, 4]]);
		expect(rendered).toEqual([
			{ length: 16000, rate: 16000, samples: [1, 1, 1, 1, 2, 2, 2, 2] },
		]);
		expect(samples).toHaveLength(8);
	});

	it('decodes only the clip out of a real file', async () => {
		// A second of silence, a second of sound, a second of silence
		const wav = int16Wav(
			Int16Array.from({ length: 24000 }, (_, index) =>
				index >= 8000 && index < 16000 ? 16384 : 0,
			).buffer,
			1,
			8000,
		);
		jest.mocked(loadAudioEngine).mockResolvedValue(
			partial({
				...engine,
				UrlSource: class extends engine.BufferSource {
					constructor() {
						super(wav);
					}
				},
			}),
		);

		await withVoiceClips(app, file, (read) => read({ start: 1, end: 2 }));

		const samples = rendered[0]?.samples ?? [];
		expect(samples.filter((sample) => sample > 0.4)).toHaveLength(8000);
		expect(samples.length).toBeLessThan(16000);
	});

	it('reads no samples where the recording has no sound', async () => {
		givenRecording([]);

		const samples = await withVoiceClips(app, file, (read) =>
			read({ start: 3, end: 4 }),
		);

		expect(samples).toHaveLength(0);
	});

	it.each([
		['has no audio track', null],
		['cannot be decoded', { canDecode: () => Promise.resolve(false) }],
	])('says so when the recording %s', async (_what, track) => {
		givenRecording([], track);

		await expect(
			withVoiceClips(app, file, () => Promise.resolve(null)),
		).rejects.toThrow('This device cannot decode talk.wav');
	});
});
