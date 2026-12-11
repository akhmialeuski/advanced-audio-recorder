/**
 * Unit tests for AudioStreamHandler utilities.
 * @module tests/unit/AudioStreamHandler.test
 */

import {
	channelSelectionAvailable,
	deviceMaxChannels,
	effectiveOutputMode,
	effectiveTrackLevelAlignment,
	getAudioInputDeviceSnapshot,
	getAudioStreams,
	getAudioSourceName,
	getOrderedTrackSources,
	isLoopbackInputLabel,
	isMultiTrackSessionEnabled,
	isSystemAudioPairingEnabled,
	missingCaptureIndexes,
	recordingEncodingFor,
	resolveCaptureDeviceId,
	surplusSystemAudioTracks,
	trackProcessingConstraints,
	validateSelectedDevices,
	watchStreamEndings,
	type TrackAudioSource,
} from 'src/recording/AudioStreamHandler';
import { AudioStreamError } from 'src/errors';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import type {
	AudioRecorderSettings,
	TrackSourceKind,
} from 'src/settings/settingsSchema';
import type { OutputMode } from 'src/types';
import { setPlatform, useDesktopPlatform } from '../helpers/platform';
import { partial } from '../helpers/doubles';
import { at } from '../helpers/assertions';
import { withMediaDevices } from '../helpers/mediaMocks';
import { systemAudioTrack } from '../helpers/settingsFixtures';
import { captureSystemAudioStream } from 'src/recording/systemAudioSupport';

// The capture asks the host for a grant, which no test environment can give.
// Mocked here so the dispatch in getAudioStreams can be observed on its own.
jest.mock('src/recording/systemAudioSupport', () => ({
	captureSystemAudioStream: jest.fn(),
}));

/** Builds a MediaStream stub whose tracks record stop() calls. */
function fakeStream(): { stream: MediaStream; stop: jest.Mock } {
	const stop = jest.fn();
	const stream = partial<MediaStream>({
		getTracks: () => [{ stop }],
	});
	return { stream, stop };
}

describe('AudioStreamHandler', () => {
	describe('getAudioStreams (multi-track partial failure)', () => {
		const originalMediaDevices = navigator.mediaDevices;
		let getUserMedia: jest.Mock;

		const multiTrackSettings = {
			...DEFAULT_SETTINGS,
			enableMultiTrack: true,
			maxTracks: 2,
			trackAudioSources: new Map([
				[
					1,
					{ deviceId: 'device-1', channelMode: 'mono-left' as const },
				],
				[2, { deviceId: 'device-2', channelMode: 'source' as const }],
			]),
		};

		beforeEach(() => {
			getUserMedia = jest.fn();
			Object.defineProperty(navigator, 'mediaDevices', {
				value: { getUserMedia },
				configurable: true,
			});
		});

		afterEach(() => {
			Object.defineProperty(navigator, 'mediaDevices', {
				value: originalMediaDevices,
				configurable: true,
			});
		});

		it('returns all streams in track order when every device opens', async () => {
			const first = fakeStream();
			const second = fakeStream();
			getUserMedia
				.mockResolvedValueOnce(first.stream)
				.mockResolvedValueOnce(second.stream);

			const result = await getAudioStreams(multiTrackSettings);

			expect(result.streams).toEqual([first.stream, second.stream]);
			expect(result.trackOrder.map((s) => s.trackNumber)).toEqual([1, 2]);
			expect(result.trackOrder.map((s) => s.channelMode)).toEqual([
				'mono-left',
				'source',
			]);
			expect(first.stop).not.toHaveBeenCalled();
			expect(second.stop).not.toHaveBeenCalled();
		});

		it('snapshots each device, channel mode and mix placement before acquisition awaits', async () => {
			let resolveStream: ((stream: MediaStream) => void) | undefined;
			const pendingStream = new Promise<MediaStream>((resolve) => {
				resolveStream = resolve;
			});
			getUserMedia.mockReturnValue(pendingStream);
			const settings: AudioRecorderSettings = {
				...multiTrackSettings,
				maxTracks: 1,
				trackAudioSources: new Map([
					[
						1,
						{
							deviceId: 'device-before',
							channelMode: 'mono-left',
							gainDb: -6,
							pan: -1,
						},
					],
				]),
			};

			const acquisition = getAudioStreams(settings);
			settings.trackAudioSources.set(1, {
				deviceId: 'device-after',
				channelMode: 'mono-right',
				gainDb: 12,
				pan: 1,
			});
			const stream = fakeStream().stream;
			resolveStream?.(stream);

			const result = await acquisition;
			expect(result.trackOrder).toEqual([
				{
					trackNumber: 1,
					deviceId: 'device-before',
					channelMode: 'mono-left',
					gainDb: -6,
					pan: -1,
					processing: 'global',
					kind: 'input-device',
				},
			]);
			expect(getUserMedia).toHaveBeenCalledWith(
				expect.objectContaining({
					audio: expect.objectContaining({
						deviceId: { exact: 'device-before' },
					}),
				}),
			);
		});

		it('stops already-opened microphones when another track fails', async () => {
			const opened = fakeStream();
			getUserMedia.mockImplementation(
				(constraints: { audio: { deviceId?: { exact: string } } }) => {
					if (constraints.audio.deviceId?.exact === 'device-1') {
						return Promise.resolve(opened.stream);
					}
					return Promise.reject(
						new DOMException('denied', 'NotAllowedError'),
					);
				},
			);

			await expect(getAudioStreams(multiTrackSettings)).rejects.toThrow(
				AudioStreamError,
			);

			// The successfully opened microphone must be released; with the
			// old Promise.all the stream never reached the caller and stayed
			// captured until app restart.
			expect(opened.stop).toHaveBeenCalledTimes(1);
		});

		// A session holding a microphone and a system-loopback input wants
		// opposite treatment on the two: echo cancellation is what makes the
		// room microphone usable and what silences the far end of the call.
		it('opens each track with the processing that track asked for', async () => {
			getUserMedia.mockResolvedValue(fakeStream().stream);

			await getAudioStreams({
				...multiTrackSettings,
				inputNoiseSuppression: true,
				inputEchoCancellation: true,
				inputAutoGainControl: true,
				trackAudioSources: new Map([
					[
						1,
						{
							deviceId: 'device-1',
							channelMode: 'source' as const,
							processing: 'voice' as const,
						},
					],
					[
						2,
						{
							deviceId: 'device-2',
							channelMode: 'source' as const,
							processing: 'raw' as const,
						},
					],
				]),
			});

			expect(getUserMedia).toHaveBeenNthCalledWith(1, {
				audio: {
					deviceId: { exact: 'device-1' },
					sampleRate: multiTrackSettings.sampleRate,
					noiseSuppression: true,
					echoCancellation: true,
					autoGainControl: true,
				},
			});
			expect(getUserMedia).toHaveBeenNthCalledWith(2, {
				audio: {
					deviceId: { exact: 'device-2' },
					sampleRate: multiTrackSettings.sampleRate,
					noiseSuppression: false,
					echoCancellation: false,
					autoGainControl: false,
				},
			});
		});

		it('opens a track that asked for nothing with the session-wide toggles', async () => {
			getUserMedia.mockResolvedValue(fakeStream().stream);

			await getAudioStreams({
				...multiTrackSettings,
				maxTracks: 1,
				inputNoiseSuppression: false,
				inputEchoCancellation: true,
				inputAutoGainControl: false,
				trackAudioSources: new Map([
					[1, { deviceId: 'device-1', channelMode: 'source' }],
				]),
			});

			expect(getUserMedia).toHaveBeenCalledWith({
				audio: {
					deviceId: { exact: 'device-1' },
					sampleRate: multiTrackSettings.sampleRate,
					noiseSuppression: false,
					echoCancellation: true,
					autoGainControl: false,
				},
			});
		});
	});

	describe('opening a microphone that is busy', () => {
		const originalMediaDevices = navigator.mediaDevices;
		let getUserMedia: jest.Mock;

		beforeEach(() => {
			jest.useFakeTimers();
			getUserMedia = jest.fn();
			Object.defineProperty(navigator, 'mediaDevices', {
				value: { getUserMedia },
				configurable: true,
			});
		});

		afterEach(() => {
			jest.useRealTimers();
			Object.defineProperty(navigator, 'mediaDevices', {
				value: originalMediaDevices,
				configurable: true,
			});
		});

		/** Runs an acquisition, letting every retry delay elapse. */
		async function acquire(
			settings: AudioRecorderSettings,
		): Promise<{ streams: MediaStream[] } | Error> {
			const pending = getAudioStreams(settings).catch(
				(error: unknown) => error as Error,
			);
			await jest.advanceTimersByTimeAsync(2000);
			return await pending;
		}

		it.each([
			{ name: 'the request was interrupted', errorName: 'AbortError' },
			{
				name: 'the device was momentarily busy',
				errorName: 'NotReadableError',
			},
		])('retries when $name', async ({ errorName }) => {
			// Another app releasing the microphone a moment later is the
			// common case; failing the recording outright would be wrong.
			jest.spyOn(console, 'debug').mockImplementation(() => undefined);
			getUserMedia
				.mockRejectedValueOnce(new DOMException('busy', errorName))
				.mockResolvedValueOnce(fakeStream().stream);

			const result = await acquire(DEFAULT_SETTINGS);

			expect(getUserMedia).toHaveBeenCalledTimes(2);
			expect(result).not.toBeInstanceOf(Error);
		});

		it('gives up after the last retry, naming the device', async () => {
			jest.spyOn(console, 'debug').mockImplementation(() => undefined);
			getUserMedia.mockRejectedValue(
				new DOMException('busy', 'NotReadableError'),
			);

			const result = await acquire({
				...DEFAULT_SETTINGS,
				audioDeviceId: 'busy-mic',
			});

			// Two retries after the first attempt, then the failure stands.
			expect(getUserMedia).toHaveBeenCalledTimes(3);
			expect(result).toBeInstanceOf(AudioStreamError);
		});

		it('does not retry a refused permission', async () => {
			// The user said no; asking twice more only repeats the prompt.
			getUserMedia.mockRejectedValue(
				new DOMException('denied', 'NotAllowedError'),
			);

			const result = await acquire(DEFAULT_SETTINGS);

			expect(getUserMedia).toHaveBeenCalledTimes(1);
			expect(result).toBeInstanceOf(AudioStreamError);
		});

		it('reports a failure that is not an Error at all', async () => {
			getUserMedia.mockRejectedValue('the device exploded');

			const result = await acquire(DEFAULT_SETTINGS);

			expect(result).toBeInstanceOf(AudioStreamError);
			expect((result as AudioStreamError).message).toContain(
				'the device exploded',
			);
		});
	});

	describe('getOrderedTrackSources', () => {
		it('returns sources in track order regardless of Map insertion order', () => {
			const settings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				maxTracks: 3,
				trackAudioSources: new Map([
					[
						2,
						{
							deviceId: 'device-2',
							channelMode: 'mono-right' as const,
						},
					],
					[
						1,
						{
							deviceId: 'device-1',
							channelMode: 'mono-left' as const,
						},
					],
					[
						3,
						{
							deviceId: 'device-3',
							channelMode: 'source' as const,
						},
					],
				]),
			};

			const ordered = getOrderedTrackSources(settings);

			expect(ordered.map((source) => source.trackNumber)).toEqual([
				1, 2, 3,
			]);
			expect(ordered.map((source) => source.deviceId)).toEqual([
				'device-1',
				'device-2',
				'device-3',
			]);
			expect(ordered.map((source) => source.channelMode)).toEqual([
				'mono-left',
				'mono-right',
				'source',
			]);
		});

		it('lists nothing while multi-track is off', () => {
			// The stored per-track devices survive the switch being turned
			// off, and acting on them would open microphones nobody asked
			// this session to open.
			expect(
				getOrderedTrackSources({
					...DEFAULT_SETTINGS,
					enableMultiTrack: false,
					maxTracks: 2,
					trackAudioSources: new Map([
						[
							1,
							{
								deviceId: 'device-1',
								channelMode: 'source' as const,
							},
						],
					]),
				}),
			).toEqual([]);
		});

		it('skips tracks without selected devices', () => {
			const settings: AudioRecorderSettings = {
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				maxTracks: 3,
				trackAudioSources: new Map([
					[1, { deviceId: 'device-1', channelMode: 'source' }],
					[3, { deviceId: '', channelMode: 'source' }],
				]),
			};

			const ordered = getOrderedTrackSources(settings);

			expect(ordered.map((source) => source.trackNumber)).toEqual([1]);
		});
	});

	describe('device channel capabilities', () => {
		function fakeInputDevice(options: {
			deviceId: string;
			channelCount?: number | { max?: number };
			throwOnCapabilities?: boolean;
			withoutCapabilities?: boolean;
		}): MediaDeviceInfo {
			const device: Record<string, unknown> = {
				deviceId: options.deviceId,
				kind: 'audioinput',
				label: options.deviceId,
				groupId: '',
			};
			if (!options.withoutCapabilities) {
				device.getCapabilities = (): { channelCount?: unknown } => {
					if (options.throwOnCapabilities) {
						throw new Error('no permission');
					}
					return options.channelCount === undefined
						? {}
						: { channelCount: options.channelCount };
				};
			}
			return device as unknown as MediaDeviceInfo;
		}

		describe('deviceMaxChannels', () => {
			it('reads the maximum of a channel-count range', () => {
				const device = fakeInputDevice({
					deviceId: 'stereo',
					channelCount: { max: 2 },
				});

				expect(deviceMaxChannels(device)).toBe(2);
			});

			it('accepts a plain numeric channel count', () => {
				const device = fakeInputDevice({
					deviceId: 'mono',
					channelCount: 1,
				});

				expect(deviceMaxChannels(device)).toBe(1);
			});

			it.each([
				[
					'a device without getCapabilities',
					fakeInputDevice({
						deviceId: 'plain',
						withoutCapabilities: true,
					}),
				],
				['empty capabilities', fakeInputDevice({ deviceId: 'empty' })],
				[
					'a range without max',
					fakeInputDevice({
						deviceId: 'openrange',
						channelCount: {},
					}),
				],
				[
					'a range whose max is zero',
					fakeInputDevice({
						deviceId: 'silent',
						channelCount: { max: 0 },
					}),
				],
				[
					'a numeric count of zero',
					fakeInputDevice({ deviceId: 'none', channelCount: 0 }),
				],
				['a missing device', undefined],
			])('returns null for %s', (_case, device) => {
				expect(deviceMaxChannels(device)).toBeNull();
			});

			it('returns null when getCapabilities throws', () => {
				const device = fakeInputDevice({
					deviceId: 'locked',
					throwOnCapabilities: true,
				});

				expect(deviceMaxChannels(device)).toBeNull();
			});
		});

		describe('channelSelectionAvailable', () => {
			it('keeps the selection for multichannel and unknown devices', () => {
				expect(channelSelectionAvailable(2)).toBe(true);
				expect(channelSelectionAvailable(6)).toBe(true);
				expect(channelSelectionAvailable(null)).toBe(true);
				expect(channelSelectionAvailable(undefined)).toBe(true);
			});

			it('removes the selection only for known-mono devices', () => {
				expect(channelSelectionAvailable(1)).toBe(false);
			});
		});

		describe('getAudioInputDeviceSnapshot', () => {
			const originalMediaDevices = navigator.mediaDevices;

			afterEach(() => {
				Object.defineProperty(navigator, 'mediaDevices', {
					value: originalMediaDevices,
					configurable: true,
				});
			});

			it('maps every audio input to its channel limit', async () => {
				Object.defineProperty(navigator, 'mediaDevices', {
					value: {
						enumerateDevices: jest.fn().mockResolvedValue([
							fakeInputDevice({
								deviceId: 'stereo',
								channelCount: { max: 2 },
							}),
							fakeInputDevice({
								deviceId: 'mono',
								channelCount: { max: 1 },
							}),
							{
								deviceId: 'camera',
								kind: 'videoinput',
							},
						]),
					},
					configurable: true,
				});

				const snapshot = await getAudioInputDeviceSnapshot();

				expect(snapshot.enumerationSucceeded).toBe(true);
				expect(
					snapshot.devices.map((device) => device.deviceId),
				).toEqual(['stereo', 'mono']);
				expect(snapshot.channelLimits.get('stereo')).toBe(2);
				expect(snapshot.channelLimits.get('mono')).toBe(1);
				expect(snapshot.channelLimits.has('camera')).toBe(false);
			});

			it('returns an empty map when enumeration fails', async () => {
				Object.defineProperty(navigator, 'mediaDevices', {
					value: {
						enumerateDevices: jest
							.fn()
							.mockRejectedValue(new Error('unavailable')),
					},
					configurable: true,
				});

				const snapshot = await getAudioInputDeviceSnapshot();

				expect(snapshot.enumerationSucceeded).toBe(false);
				expect(snapshot.devices).toEqual([]);
				expect(snapshot.channelLimits.size).toBe(0);
			});
		});
	});

	describe('platform gating of devices and multi-track', () => {
		const originalMediaDevices = navigator.mediaDevices;
		let getUserMedia: jest.Mock;
		let enumerateDevices: jest.Mock;

		const multiTrackSettings = {
			...DEFAULT_SETTINGS,
			enableMultiTrack: true,
			maxTracks: 2,
			audioDeviceId: 'configured-mic',
			trackAudioSources: new Map([
				[1, { deviceId: 'device-1', channelMode: 'source' as const }],
				[2, { deviceId: 'device-2', channelMode: 'source' as const }],
			]),
		};

		beforeEach(() => {
			getUserMedia = jest.fn().mockResolvedValue(fakeStream().stream);
			enumerateDevices = jest.fn().mockResolvedValue([]);
			Object.defineProperty(navigator, 'mediaDevices', {
				value: { getUserMedia, enumerateDevices },
				configurable: true,
			});
		});

		afterEach(() => {
			useDesktopPlatform();
			Object.defineProperty(navigator, 'mediaDevices', {
				value: originalMediaDevices,
				configurable: true,
			});
		});

		describe.each([
			{
				platform: 'desktop',
				mobile: false,
				multiTrack: true,
				device: 'configured-mic',
			},
			{
				platform: 'mobile',
				mobile: true,
				multiTrack: false,
				device: undefined,
			},
		])(
			'a config with multi-track and a device, read on $platform',
			({ mobile, multiTrack, device }) => {
				// The same stored config syncs to both, so each reading has to
				// come from the platform rather than from what was saved.
				beforeEach(() => {
					setPlatform({ isMobile: mobile });
				});

				it(`treats multi-track as ${String(multiTrack)}`, () => {
					expect(isMultiTrackSessionEnabled(multiTrackSettings)).toBe(
						multiTrack,
					);
				});

				it('resolves the capture device the platform can use', () => {
					// Device ids are randomized per install, so a synced
					// desktop id could never satisfy an exact-match
					// constraint on the phone.
					expect(resolveCaptureDeviceId(multiTrackSettings)).toBe(
						device,
					);
				});
			},
		);

		it('leaves multi-track off and the device unset when nothing was configured', () => {
			expect(isMultiTrackSessionEnabled(DEFAULT_SETTINGS)).toBe(false);
			expect(resolveCaptureDeviceId(DEFAULT_SETTINGS)).toBeUndefined();
		});

		it('getAudioStreams opens one default-mic stream on mobile despite multi-track config', async () => {
			setPlatform({ isMobile: true });

			const { streams, trackOrder } =
				await getAudioStreams(multiTrackSettings);

			expect(streams).toHaveLength(1);
			expect(trackOrder).toEqual([]);
			expect(getUserMedia).toHaveBeenCalledTimes(1);
			const constraints = getUserMedia.mock.calls[0][0] as {
				audio: { deviceId?: unknown };
			};
			expect(constraints.audio.deviceId).toBeUndefined();
		});

		it('validateSelectedDevices rejects a missing device on desktop', async () => {
			await expect(
				validateSelectedDevices({
					...DEFAULT_SETTINGS,
					audioDeviceId: 'gone-device',
				}),
			).rejects.toThrow(/no longer available/);
			expect(enumerateDevices).toHaveBeenCalled();
		});

		it('validateSelectedDevices is a no-op on mobile', async () => {
			// A synced desktop device id must not block recording on the
			// default microphone
			setPlatform({ isMobile: true });

			await expect(
				validateSelectedDevices({
					...DEFAULT_SETTINGS,
					audioDeviceId: 'desktop-only-device',
				}),
			).resolves.toBeUndefined();
			expect(enumerateDevices).not.toHaveBeenCalled();
		});

		it('names every multi-track device that has gone missing', async () => {
			// Naming the tracks is the whole point: "a device is missing"
			// leaves the user to work out which of four to re-pick.
			enumerateDevices.mockResolvedValue([
				{ kind: 'audioinput', deviceId: 'device-1', label: 'Mic one' },
			]);

			await expect(
				validateSelectedDevices({
					...multiTrackSettings,
					maxTracks: 3,
					trackAudioSources: new Map([
						[
							1,
							{
								deviceId: 'device-1',
								channelMode: 'source' as const,
							},
						],
						[
							2,
							{
								deviceId: 'gone-a',
								channelMode: 'source' as const,
							},
						],
						[
							3,
							{
								deviceId: 'gone-b',
								channelMode: 'source' as const,
							},
						],
					]),
				}),
			).rejects.toThrow('track(s) 2, 3');
		});

		it('accepts a multi-track session whose devices are all present', async () => {
			enumerateDevices.mockResolvedValue([
				{ kind: 'audioinput', deviceId: 'device-1', label: 'Mic one' },
				{ kind: 'audioinput', deviceId: 'device-2', label: 'Mic two' },
			]);

			await expect(
				validateSelectedDevices(multiTrackSettings),
			).resolves.toBeUndefined();
		});

		it('accepts a single-track session recording from the default mic', async () => {
			await expect(
				validateSelectedDevices({
					...DEFAULT_SETTINGS,
					audioDeviceId: '',
				}),
			).resolves.toBeUndefined();
		});
	});

	describe('naming a device for the filename', () => {
		const devices = withMediaDevices(() => ({
			enumerateDevices: jest.fn().mockResolvedValue([]),
		}));

		it.each([
			{
				name: 'strips what a filename cannot carry',
				label: 'Blue Yeti (USB-2)',
				expected: 'BlueYetiUSB2',
			},
			{
				name: 'falls back to the id when the label is only punctuation',
				label: '- ()',
				expected: 'Devicedevice-1',
			},
			{
				name: 'falls back to the id when the label is empty',
				label: '',
				expected: 'Devicedevice-1',
			},
		])('$name', async ({ label, expected }) => {
			// The name goes into a track's filename, so a slash or a colon
			// would produce a path the vault cannot write.
			devices().enumerateDevices.mockResolvedValue([
				{ kind: 'audioinput', deviceId: 'device-1', label },
			]);

			await expect(getAudioSourceName('device-1')).resolves.toBe(
				expected,
			);
		});

		it('says the device is unknown when it is not there any more', async () => {
			await expect(getAudioSourceName('unplugged')).resolves.toBe(
				'UnknownDevice',
			);
		});

		it('shortens a long device id in the fallback name', async () => {
			devices().enumerateDevices.mockResolvedValue([
				{
					kind: 'audioinput',
					deviceId: 'abcdefghijklmnopqrstuvwxyz',
					label: '###',
				},
			]);

			await expect(
				getAudioSourceName('abcdefghijklmnopqrstuvwxyz'),
			).resolves.toBe('Deviceabcdefgh');
		});
	});
});

describe('a system-audio track', () => {
	const devices = withMediaDevices(() => ({
		enumerateDevices: jest.fn().mockResolvedValue([]),
	}));

	const settings = {
		...DEFAULT_SETTINGS,
		enableMultiTrack: true,
		maxTracks: 2,
		trackAudioSources: new Map([
			[1, { deviceId: 'mic-1', channelMode: 'source' as const }],
			[
				2,
				{
					deviceId: '',
					channelMode: 'source' as const,
					kind: 'system-audio' as const,
				},
			],
		]),
	};

	beforeEach(() => {
		useDesktopPlatform();
		devices().enumerateDevices.mockResolvedValue([
			{ kind: 'audioinput', deviceId: 'mic-1', label: 'Mic' },
		]);
	});

	// getOrderedTrackSources drops a track with no device id, which is how a
	// half-configured device track is ignored. A system-audio track has no
	// id to give and would be dropped with them.
	it('reaches the session without naming a device', () => {
		const order = getOrderedTrackSources(settings);

		expect(order.map((source) => source.trackNumber)).toEqual([1, 2]);
		expect(at(order, 1).kind).toBe('system-audio');
		expect(at(order, 1).deviceId).toBe('');
	});

	// Checked against the input list it is absent from by construction, so
	// asking would refuse every start of a session that holds one.
	it('does not make the session refuse to start', async () => {
		await expect(
			validateSelectedDevices(settings),
		).resolves.toBeUndefined();
	});

	// getAudioStreams is the only place a capture is opened, so the choice
	// between asking the host and asking the device list is made there.
	it('is opened by asking the host rather than the device list', async () => {
		const granted = partial<MediaStream>({ getTracks: () => [] });
		const fromMicrophone = partial<MediaStream>({ getTracks: () => [] });
		jest.mocked(captureSystemAudioStream).mockResolvedValue(granted);
		const getUserMedia = jest.fn().mockResolvedValue(fromMicrophone);
		Object.defineProperty(navigator, 'mediaDevices', {
			value: { getUserMedia, enumerateDevices: jest.fn() },
			configurable: true,
		});

		const result = await getAudioStreams(settings);

		expect(captureSystemAudioStream).toHaveBeenCalledTimes(1);
		expect(getUserMedia).toHaveBeenCalledTimes(1);
		expect(result.streams).toEqual([fromMicrophone, granted]);
	});

	// Such a track shows no channel row, because it names no device whose
	// layout there would be to describe. A layout stored while it was a
	// device track would otherwise keep reducing the capture to one channel
	// with no visible setting left that accounts for it.
	it('carries no channel layout a hidden row could still be holding', () => {
		const order = getOrderedTrackSources({
			...settings,
			trackAudioSources: new Map([
				[
					1,
					{
						...systemAudioTrack(),
						channelMode: 'mono-left' as const,
					},
				],
			]),
		});

		expect(at(order, 0).channelMode).toBe('source');
	});

	// One session holds one grant: the handler answering it lives on the
	// Electron session, which keeps one at a time, so two tracks asking
	// together overwrite and then clear each other's.
	it('refuses a second one without opening any capture', async () => {
		const getUserMedia = jest.fn();
		Object.defineProperty(navigator, 'mediaDevices', {
			value: { getUserMedia, enumerateDevices: jest.fn() },
			configurable: true,
		});
		const twoGrants = {
			...settings,
			trackAudioSources: new Map([
				[1, systemAudioTrack()],
				[2, systemAudioTrack()],
			]),
		};

		await expect(getAudioStreams(twoGrants)).rejects.toThrow(
			'Track(s) 2 also record the system audio',
		);

		expect(captureSystemAudioStream).not.toHaveBeenCalled();
		expect(getUserMedia).not.toHaveBeenCalled();
	});
});

// One switch standing in for a whole track: the tracks it describes are
// never stored, so the capture, the encoder and the session snapshot all have
// to read them from the same place.
describe('the system-audio pairing', () => {
	/** The single-track session of a vault that asked for the system output. */
	const paired: AudioRecorderSettings = {
		...DEFAULT_SETTINGS,
		includeSystemAudio: true,
		audioDeviceId: 'mic-1',
		recordingChannels: 'mono-mix',
	};

	const devices = withMediaDevices(() => ({
		getUserMedia: jest.fn(),
		enumerateDevices: jest.fn().mockResolvedValue([]),
	}));

	beforeEach(() => {
		useDesktopPlatform();
	});

	// The capture opens a track list only where the settings describe one, and
	// the pairing stores no tracks at all: the switch alone has to take the
	// session down that path, or the recording is the microphone by itself.
	it('opens both captures of a session that configured no tracks', async () => {
		const fromHost = partial<MediaStream>({ getTracks: () => [] });
		const fromMicrophone = partial<MediaStream>({ getTracks: () => [] });
		jest.mocked(captureSystemAudioStream).mockResolvedValue(fromHost);
		devices().getUserMedia.mockResolvedValue(fromMicrophone);

		const { streams } = await getAudioStreams(paired);

		expect(streams).toEqual([fromMicrophone, fromHost]);
	});

	// The microphone track is the single-track session as it stands - the
	// input the device row names and the layout the channel row picks - so
	// turning the switch on adds a track beside that recording rather than
	// changing it.
	it('records the single-track microphone beside the system output', () => {
		expect(getOrderedTrackSources(paired)).toEqual([
			{
				trackNumber: 1,
				deviceId: 'mic-1',
				channelMode: 'mono-mix',
				gainDb: 0,
				pan: 0,
				processing: 'global',
				kind: 'input-device',
			},
			{
				trackNumber: 2,
				deviceId: '',
				channelMode: 'source',
				gainDb: 0,
				pan: 0,
				kind: 'system-audio',
			},
		]);
	});

	// A per-track configuration already says what every track records, and
	// one session can capture the system output once: a pairing added to it
	// would refuse the very sessions the switch exists to make easy.
	it('stands down where the tracks are configured by hand', () => {
		const configured = getOrderedTrackSources({
			...paired,
			enableMultiTrack: true,
			maxTracks: 1,
			trackAudioSources: new Map([
				[1, { deviceId: 'iface-1', channelMode: 'source' as const }],
			]),
		});

		expect(isSystemAudioPairingEnabled(paired)).toBe(true);
		expect(configured.map((source) => source.kind)).toEqual([
			'input-device',
		]);
	});

	// Two captures at once is the ability the mobile app has not got, so a
	// switch reaching it through a synced vault degrades to the single-track
	// session it always was, exactly as the multi-track one does.
	it('records one track where two captures cannot be opened', () => {
		setPlatform({ isMobile: true, isMobileApp: true });

		expect(getOrderedTrackSources(paired)).toEqual([]);
	});

	// The stored output mode belongs to the multi-track page, which the
	// pairing shows nothing of: what it exists to produce is one recording of
	// a call rather than a microphone file and a loudspeaker file.
	it('mixes its tracks into one file whatever the page was left on', () => {
		const separately: AudioRecorderSettings = {
			...paired,
			outputMode: 'multiple',
		};

		expect(effectiveOutputMode(separately)).toBe('single');
		expect(recordingEncodingFor(separately).mergesTracks).toBe(true);
	});

	it('leaves the stored output mode to a session that configured tracks', () => {
		expect(
			effectiveOutputMode({
				...DEFAULT_SETTINGS,
				outputMode: 'multiple',
			}),
		).toBe('multiple');
	});

	// The state of a vault that never opened the device row, which is the one
	// the settings reference calls the default. The microphone track carries
	// no id there, the same way the single-track capture carries none, and a
	// capture asked for an empty id would open nothing at all.
	it('pairs the default microphone where no device was picked', () => {
		const [microphone] = getOrderedTrackSources({
			...paired,
			audioDeviceId: '',
		});

		expect(microphone).toMatchObject({
			deviceId: '',
			kind: 'input-device',
		});
	});

	// Match track levels is declared on the multi-track page under a predicate
	// that hides it while multi-track is off, so the pairing can neither show
	// it nor be configured through it.
	it('leaves its tracks at the levels they were recorded at', () => {
		expect(
			effectiveTrackLevelAlignment({
				...paired,
				mixAlignTrackLevels: true,
			}),
		).toBe(false);
	});

	it('leaves the stored levelling to a session that configured tracks', () => {
		expect(
			effectiveTrackLevelAlignment({
				...DEFAULT_SETTINGS,
				enableMultiTrack: true,
				mixAlignTrackLevels: true,
			}),
		).toBe(true);
	});
});

// The rule the capture refuses on and the settings entry warns about, asked
// in one place so the two can never disagree about which session is valid.
describe('surplusSystemAudioTracks', () => {
	/**
	 * One track of the given kind, with everything else at its default.
	 * @param trackNumber - Which track this is
	 * @param kind - What it records from
	 * @returns The track as an ordered session carries it
	 */
	function track(
		trackNumber: number,
		kind: TrackSourceKind,
	): TrackAudioSource {
		return {
			trackNumber,
			deviceId:
				kind === 'system-audio' ? '' : `dev-${String(trackNumber)}`,
			channelMode: 'source',
			kind,
		};
	}

	it('names nothing where one track asks for the system output', () => {
		expect(
			surplusSystemAudioTracks([
				track(1, 'input-device'),
				track(2, 'system-audio'),
			]),
		).toEqual([]);
	});

	it('names every track asking beyond the first', () => {
		expect(
			surplusSystemAudioTracks([
				track(1, 'system-audio'),
				track(2, 'input-device'),
				track(3, 'system-audio'),
				track(4, 'system-audio'),
			]),
		).toEqual([3, 4]);
	});
});

describe('trackProcessingConstraints', () => {
	const sessionWide = {
		noiseSuppression: true,
		echoCancellation: false,
		autoGainControl: true,
	};

	it.each([
		{
			mode: 'voice' as const,
			expected: {
				noiseSuppression: true,
				echoCancellation: true,
				autoGainControl: true,
			},
		},
		{
			mode: 'raw' as const,
			expected: {
				noiseSuppression: false,
				echoCancellation: false,
				autoGainControl: false,
			},
		},
		{ mode: 'global' as const, expected: sessionWide },
		{ mode: undefined, expected: sessionWide },
	])('resolves $mode to its own set of filters', ({ mode, expected }) => {
		expect(trackProcessingConstraints(mode, sessionWide)).toEqual(expected);
	});

	// A named profile is handed to the caller rather than copied for it, the
	// way getProcessingConstraints builds one per call. Editable, one track's
	// capture would rewrite the profile every later track in the process is
	// opened with, and nothing short of restarting Obsidian would put it back.
	it.each([{ mode: 'voice' as const }, { mode: 'raw' as const }])(
		'hands back a $mode profile no caller can edit',
		({ mode }) => {
			const profile = trackProcessingConstraints(mode, sessionWide);

			expect(Object.isFrozen(profile)).toBe(true);
		},
	);
});

// A loopback input is an ordinary audioinput in everything the device API
// reports, so its name is the only thing that sets it apart, and the name is
// also the thing a user recording a call has to find in the list.
describe('isLoopbackInputLabel', () => {
	it.each([
		{ label: 'Stereo Mix (Realtek(R) Audio)' },
		{ label: 'CABLE Output (VB-Audio Virtual Cable)' },
		{ label: 'VoiceMeeter Out B1 (VB-Audio VoiceMeeter VAIO)' },
		{ label: 'BlackHole 2ch' },
		{ label: 'Monitor of Built-in Audio Analog Stereo' },
	])('recognises $label', ({ label }) => {
		expect(isLoopbackInputLabel(label)).toBe(true);
	});

	it.each([
		{ label: 'Microphone (Realtek(R) Audio)' },
		{ label: 'Default - Headset Microphone' },
		{ label: 'Studio Display Microphone' },
	])('leaves $label alone', ({ label }) => {
		expect(isLoopbackInputLabel(label)).toBe(false);
	});

	// Every device reports an empty label until microphone permission has
	// been granted once, and the settings tab reads the list before that.
	it('answers false for a device that has not been named yet', () => {
		expect(isLoopbackInputLabel('')).toBe(false);
	});
});

// Nothing in the plugin used to listen for a track ending, so a microphone
// unplugged mid-session was noticed only when the finished file turned out to
// hold silence. The subscription is the mirror image of stopAllStreams, and
// lives beside it for the same reason: both walk every track of every stream.
describe('watchStreamEndings', () => {
	/** A track that records what was subscribed to it. */
	function fakeTrack(): {
		track: MediaStreamTrack;
		add: jest.Mock;
		remove: jest.Mock;
	} {
		const add = jest.fn();
		const remove = jest.fn();
		return {
			track: partial<MediaStreamTrack>({
				addEventListener: add,
				removeEventListener: remove,
			}),
			add,
			remove,
		};
	}

	/** A stream over the given tracks. */
	function streamOf(tracks: MediaStreamTrack[]): MediaStream {
		return partial<MediaStream>({ getTracks: () => tracks });
	}

	it('subscribes to the end of every track of every stream', () => {
		const first = fakeTrack();
		const second = fakeTrack();

		watchStreamEndings(
			[streamOf([first.track]), streamOf([second.track])],
			jest.fn(),
		);

		expect(first.add).toHaveBeenCalledWith('ended', expect.any(Function));
		expect(second.add).toHaveBeenCalledWith('ended', expect.any(Function));
	});

	it('reports which stream ended', () => {
		const first = fakeTrack();
		const second = fakeTrack();
		const onEnded = jest.fn();

		watchStreamEndings(
			[streamOf([first.track]), streamOf([second.track])],
			onEnded,
		);
		at(second.add.mock.calls, 0)[1]();

		expect(onEnded).toHaveBeenCalledWith(1);
	});

	// The session outlives several of these on a multi-part recording, so a
	// subscription left attached is a listener per rotation on a dead track.
	it('takes every subscription back down when released', () => {
		const first = fakeTrack();
		const second = fakeTrack();

		const release = watchStreamEndings(
			[streamOf([first.track]), streamOf([second.track])],
			jest.fn(),
		);
		release();

		expect(first.remove).toHaveBeenCalledWith(
			'ended',
			at(first.add.mock.calls, 0)[1],
		);
		expect(second.remove).toHaveBeenCalledWith(
			'ended',
			at(second.add.mock.calls, 0)[1],
		);
	});

	it('releases a second time without complaint', () => {
		const only = fakeTrack();

		const release = watchStreamEndings([streamOf([only.track])], jest.fn());
		release();
		release();

		expect(only.remove).toHaveBeenCalledTimes(1);
	});

	it('subscribes to nothing when the session has no streams', () => {
		const onEnded = jest.fn();

		const release = watchStreamEndings([], onEnded);
		release();

		expect(onEnded).not.toHaveBeenCalled();
	});
});

// The re-check behind the devicechange backstop. Its index has to address the
// streams the session is holding, which is why it is asked of them: resolved
// against the live settings it answered in a list the user can edit
// mid-session, and an index out of that list named a stream the session never
// had - enough of those retired a session whose inputs were all still live.
describe('missingCaptureIndexes', () => {
	const devices = withMediaDevices(() => ({
		enumerateDevices: jest.fn().mockResolvedValue([]),
	}));

	/**
	 * A capture stream whose single track names this device.
	 * @param deviceId - What the track reports it is capturing from
	 * @returns The stream double
	 */
	function streamFrom(deviceId: string): MediaStream {
		return partial<MediaStream>({
			getTracks: () => [
				partial<MediaStreamTrack>({
					getSettings: () => ({ deviceId }),
				}),
			],
		});
	}

	/**
	 * Answers the enumeration with exactly these audio inputs.
	 * @param deviceIds - The ids the system lists
	 */
	function listInputs(...deviceIds: string[]): void {
		devices().enumerateDevices.mockResolvedValue(
			deviceIds.map((deviceId) => ({
				kind: 'audioinput',
				deviceId,
				label: deviceId,
			})),
		);
	}

	it('names the stream whose device is gone', async () => {
		listInputs('kept');

		await expect(
			missingCaptureIndexes([streamFrom('kept'), streamFrom('gone')]),
		).resolves.toEqual([1]);
	});

	it('names every stream one check finds gone', async () => {
		listInputs('kept');

		await expect(
			missingCaptureIndexes([
				streamFrom('gone-a'),
				streamFrom('kept'),
				streamFrom('gone-b'),
			]),
		).resolves.toEqual([0, 2]);
	});

	// The sharpest edge of recording the system output. Such a capture is
	// granted by the host rather than opened from the device list, and the
	// stream may still report an id of its own. Matched against the inputs
	// it is absent from by construction, so the first devicechange would
	// retire a track that is recording perfectly well.
	it('leaves a capture the device list cannot answer for alone', async () => {
		listInputs('mic');

		await expect(
			missingCaptureIndexes(
				[streamFrom('mic'), streamFrom('loopback-grant')],
				new Set([1]),
			),
		).resolves.toEqual([]);
	});

	it('still names a device track beside an exempt one', async () => {
		listInputs('kept');

		await expect(
			missingCaptureIndexes(
				[streamFrom('gone'), streamFrom('loopback-grant')],
				new Set([1]),
			),
		).resolves.toEqual([0]);
	});

	it('leaves a session whose inputs are all listed alone', async () => {
		listInputs('one', 'two');

		await expect(
			missingCaptureIndexes([streamFrom('one'), streamFrom('two')]),
		).resolves.toEqual([]);
	});

	// A list that came back empty is a platform declining to answer. Read as
	// every input going away at once, it ends a session that is recording
	// perfectly well.
	it('says nothing when the platform lists no inputs at all', async () => {
		await expect(
			missingCaptureIndexes([streamFrom('one')]),
		).resolves.toEqual([]);
	});

	// The system default input reports no id on some platforms, and a track
	// that names no device says nothing about itself. Its `ended` event still
	// speaks for it.
	it('says nothing about a stream whose track names no device', async () => {
		listInputs('something-else');

		await expect(missingCaptureIndexes([streamFrom('')])).resolves.toEqual(
			[],
		);
	});
});

describe('recordingEncodingFor', () => {
	// What the encoder is asked about has to be the file the session writes:
	// a merged multi-track MP4 was checked as a stereo file at the codec's
	// default rate, passed, and then failed while the mono 22.05 kHz mix it
	// really was got encoded.
	beforeEach(() => {
		useDesktopPlatform();
	});

	/**
	 * Settings with two tracks whose modes and placements are given.
	 * @param tracks - Mode and pan per track
	 * @param outputMode - Whether the tracks are mixed into one file
	 * @returns The settings
	 */
	function twoTracks(
		tracks: { channelMode: 'source' | 'mono-mix'; pan: number }[],
		outputMode: OutputMode = 'single',
	): AudioRecorderSettings {
		return {
			...DEFAULT_SETTINGS,
			enableMultiTrack: true,
			maxTracks: 2,
			outputMode,
			sampleRate: 22050,
			trackAudioSources: new Map(
				tracks.map((track, index) => [
					index + 1,
					{ deviceId: `device-${String(index + 1)}`, ...track },
				]),
			),
		};
	}

	it('describes a single mono track as one channel at the requested rate', () => {
		expect(
			recordingEncodingFor({
				...DEFAULT_SETTINGS,
				sampleRate: 22050,
				recordingChannels: 'mono-mix',
			}),
		).toEqual({
			sampleRate: 22050,
			numberOfChannels: 1,
			mergesTracks: false,
		});
	});

	it('assumes stereo for a single pass-through track', () => {
		expect(
			recordingEncodingFor({
				...DEFAULT_SETTINGS,
				recordingChannels: 'source',
			}).numberOfChannels,
		).toBe(2);
	});

	it('takes the widest track of a merged session', () => {
		const encoding = recordingEncodingFor(
			twoTracks([
				{ channelMode: 'mono-mix', pan: 0 },
				{ channelMode: 'source', pan: 0 },
			]),
		);

		expect(encoding).toEqual({
			sampleRate: 22050,
			numberOfChannels: 2,
			mergesTracks: true,
		});
	});

	it('describes two centred mono tracks mixed together as mono', () => {
		expect(
			recordingEncodingFor(
				twoTracks([
					{ channelMode: 'mono-mix', pan: 0 },
					{ channelMode: 'mono-mix', pan: 0 },
				]),
			).numberOfChannels,
		).toBe(1);
	});

	it('goes stereo for a panned mono track, the way the mixer does', () => {
		expect(
			recordingEncodingFor(
				twoTracks([
					{ channelMode: 'mono-mix', pan: -1 },
					{ channelMode: 'mono-mix', pan: 1 },
				]),
			).numberOfChannels,
		).toBe(2);
	});

	it('does not merge tracks written to separate files', () => {
		const encoding = recordingEncodingFor(
			twoTracks(
				[
					{ channelMode: 'mono-mix', pan: -1 },
					{ channelMode: 'mono-mix', pan: 1 },
				],
				'multiple',
			),
		);

		expect(encoding.mergesTracks).toBe(false);
		expect(encoding.numberOfChannels).toBe(1);
	});

	it('describes the tracks it is handed rather than the settings', () => {
		// The manager captured its tracks before asking for permission; an
		// edit made while that was pending must not describe another session.
		const encoding = recordingEncodingFor(
			twoTracks([
				{ channelMode: 'source', pan: 0 },
				{ channelMode: 'source', pan: 0 },
			]),
			[{ trackNumber: 1, deviceId: 'device-1', channelMode: 'mono-mix' }],
		);

		expect(encoding).toEqual({
			sampleRate: 22050,
			numberOfChannels: 1,
			mergesTracks: false,
		});
	});
});
