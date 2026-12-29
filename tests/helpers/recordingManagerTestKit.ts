/**
 * Shared setup for the RecordingManager unit test suites: media API
 * stubs, the App double, and the mock factories the split suites use.
 * jest.mock() calls cannot live in an imported helper (jest hoists
 * them within each test file), so every suite keeps its own jest.mock
 * blocks and imports the rest of the shared setup from here.
 * @module tests/helpers/recordingManagerTestKit
 */

import type { App, TFile } from 'obsidian';
import { drainPromises } from './async';
import { RecordingManager } from 'src/recording/RecordingManager';
import { SessionJournal } from 'src/recording/SessionJournal';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import type { RecordingSidecarStore } from 'src/sidecar/RecordingSidecarStore';
import type { PlayerMarker } from 'src/markers/markerModel';
import type { TrackAudioSource } from 'src/recording/AudioStreamHandler';
import { countingAdapter, storingAdapter } from './assembledFiles';
import { createFile, createMockApp, type MockApp } from './createApp';
import { partial } from './doubles';
import type { PcmRecorderDouble } from '../mocks/modules/pcmStreamRecorder';

/** The MediaRecorder constructor double, with its static format probe. */
export type MediaRecorderCtorMock = jest.Mock & {
	isTypeSupported: jest.Mock;
};

/**
 * Installs a MediaRecorder constructor returning the given recorder double.
 *
 * Assigning the global by hand needs a cast that erases the constructor's
 * type, which is why the static `isTypeSupported` used to be attached through
 * an `unknown` object. Doing it once here keeps the assignment typed and gives
 * the suites one place to change when the recorder surface grows.
 * @param recorder - The instance every `new MediaRecorder(...)` returns
 * @param isTypeSupported - Which MIME types the browser claims to record;
 *   defaults to all, which is what the recording-flow suites want
 * @returns The constructor mock, for call assertions
 */
export function installMediaRecorder(
	recorder?: unknown,
	isTypeSupported: (mimeType: string) => boolean = () => true,
): MediaRecorderCtorMock {
	return installMediaRecorderFactory(() => recorder, isTypeSupported);
}

/**
 * Installs a MediaRecorder constructor that builds a fresh double per call, for
 * the multi-track suites where each track gets its own recorder.
 * @param create - Called for each `new MediaRecorder(...)`
 * @param isTypeSupported - Which MIME types the browser claims to record
 * @returns The constructor mock, for call assertions
 */
export function installMediaRecorderFactory(
	create: () => unknown,
	isTypeSupported: (mimeType: string) => boolean = () => true,
): MediaRecorderCtorMock {
	// Refuses a MIME type it does not support the way Chromium does, by
	// throwing from the constructor. A double that accepted anything let the
	// manager hand the recorder a container name it had only derived, while
	// the type the platform had actually agreed to was thrown away - and M4A
	// recording failed at start on every Windows install.
	const ctor = jest.fn(
		(_stream: unknown, options?: { mimeType?: string }) => {
			if (
				options?.mimeType !== undefined &&
				!isTypeSupported(options.mimeType)
			) {
				throw new DOMException(
					`Failed to construct 'MediaRecorder': Failed to initialize native MediaRecorder the type provided (${options.mimeType}) is not supported.`,
					'NotSupportedError',
				);
			}
			return create();
		},
	) as MediaRecorderCtorMock;
	ctor.isTypeSupported = jest.fn(isTypeSupported);
	global.MediaRecorder = ctor;
	return ctor;
}

/**
 * Installs the AudioContext, OfflineAudioContext, and AudioBuffer
 * stubs the recording pipeline touches; jsdom provides none of them.
 * The AudioContext stub intentionally has no audioWorklet so suites
 * exercising the real PcmStreamRecorder see its start() fail.
 */
export const installRecordingMediaStubs = (): void => {
	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	(global as any).AudioContext = jest.fn().mockImplementation(() => ({
		decodeAudioData: jest.fn().mockResolvedValue({
			duration: 1,
			length: 44100,
			sampleRate: 44100,
			numberOfChannels: 1,
			getChannelData: jest.fn().mockReturnValue(new Float32Array(44100)),
		}),
		createBufferSource: jest.fn().mockImplementation(() => ({
			connect: jest.fn(),
			start: jest.fn(),
			buffer: null,
		})),
		destination: {},
		close: jest.fn().mockResolvedValue(undefined),
		sampleRate: 44100,
	}));

	// eslint-disable-next-line @typescript-eslint/no-explicit-any
	(global as any).OfflineAudioContext = jest.fn().mockImplementation(() => ({
		createBufferSource: jest.fn().mockImplementation(() => ({
			connect: jest.fn(),
			start: jest.fn(),
			buffer: null,
		})),
		startRendering: jest.fn().mockResolvedValue({
			length: 44100,
			sampleRate: 44100,
			getChannelData: jest.fn().mockReturnValue(new Float32Array(44100)),
		}),
		destination: {},
	}));

	(global as unknown as { AudioBuffer: unknown }).AudioBuffer = jest
		.fn()
		.mockImplementation(() => ({
			getChannelData: jest.fn().mockReturnValue(new Float32Array(44100)),
		}));
};

/** A workspace with no note open, for the App doubles below. */
const emptyWorkspace = (): MockApp['workspace'] =>
	createMockApp().mock.workspace;

/**
 * Builds the App double shared by the RecordingManager suites.
 * @returns A fresh mock App
 */
export const createRecordingMockApp = (): App =>
	({
		vault: {
			adapter: {
				exists: jest.fn().mockResolvedValue(false),
				readBinary: jest.fn().mockResolvedValue(new ArrayBuffer(0)),
				...countingAdapter(),
				remove: jest.fn().mockResolvedValue(undefined),
			},
			createBinary: jest.fn((path: string) =>
				Promise.resolve(createFile(path)),
			),
			createFolder: jest.fn().mockResolvedValue(undefined),
			// createBinary indexes a file the moment it is written, so the
			// saved recording is there when its link is generated.
			getFileByPath: jest.fn((path: string) => createFile(path)),
		},
		fileManager: {
			// Obsidian's default link settings: a shortest-path wikilink.
			generateMarkdownLink: jest.fn((file: TFile) => `[[${file.name}]]`),
		},
		workspace: emptyWorkspace(),
	}) as unknown as App;

/** The vault contents a suite writes through and reads back. */
export interface VaultFiles {
	text: Map<string, string>;
	binary: Map<string, ArrayBuffer>;
	/** When a file last changed, for the tests that ask; 0 for the rest. */
	modified?: Map<string, number>;
}

/**
 * An App whose adapter is two maps, so a file written by the recording
 * pipeline is a file the journal, the recovery and the test can find again.
 * @param files - Backing stores, shared with the test
 * @returns The App double
 */
export function createVaultApp(files: VaultFiles): App {
	return {
		vault: {
			adapter: {
				exists: jest.fn((path: string) =>
					Promise.resolve(
						files.text.has(path) || files.binary.has(path),
					),
				),
				read: jest.fn((path: string) => {
					const content = files.text.get(path);
					return content === undefined
						? Promise.reject(new Error(`missing: ${path}`))
						: Promise.resolve(content);
				}),
				write: jest.fn((path: string, data: string) => {
					files.text.set(path, data);
					return Promise.resolve();
				}),
				readBinary: jest.fn((path: string) => {
					const content = files.binary.get(path);
					return content === undefined
						? Promise.reject(new Error(`missing: ${path}`))
						: Promise.resolve(content);
				}),
				...storingAdapter(files.binary),
				remove: jest.fn((path: string) => {
					files.text.delete(path);
					files.binary.delete(path);
					return Promise.resolve();
				}),
			},
			createBinary: jest.fn((path: string, data: ArrayBuffer) => {
				files.binary.set(path, data);
				return Promise.resolve(createFile(path));
			}),
			createFolder: jest.fn().mockResolvedValue(undefined),
			// Obsidian indexes every file of the vault, whatever its
			// extension, but nothing below a folder starting with a dot
			getFiles: jest.fn(() =>
				[...files.text.keys(), ...files.binary.keys()]
					.filter((path) => !path.startsWith('.'))
					.map((path) =>
						createFile(path, {
							mtime: files.modified?.get(path) ?? 0,
						}),
					),
			),
		},
		workspace: emptyWorkspace(),
	} as unknown as App;
}

/** The MediaRecorder double returned by {@link createDesktopRecorder}. */
export interface MockMediaRecorder {
	start: jest.Mock;
	stop: jest.Mock;
	pause: jest.Mock;
	resume: jest.Mock;
	requestData: jest.Mock;
	state?: string;
	ondataavailable: ((event: BlobEvent) => void) | null;
	onerror: ((event: Event) => void) | null;
	addEventListener: jest.Mock;
}

/** What a suite varies about the recorder it records through. */
export interface DesktopRecorderOptions {
	/**
	 * Whether `addEventListener('stop', h)` runs `h` on the spot. The real
	 * recorder fires it asynchronously; the suites that assert on what the
	 * stop handler wrote need it synchronous, and the ones that assert the
	 * manager's state *before* the handler runs need it not to fire at all.
	 */
	stopFiresImmediately?: boolean;
	/** Reported `state`, for the code paths that read it before stopping. */
	state?: string;
	/** Replaces `stop()`; throw from here to model an InvalidStateError. */
	stop?: jest.Mock;
}

/**
 * Builds the MediaRecorder double and installs it as the constructor.
 *
 * The recording suites do not vary this double - they vary one field of it -
 * so the shape lives here and each suite names only its own difference.
 * @param options - The one field this suite differs on
 * @returns The double every `new MediaRecorder(...)` hands back
 */
export const makeMediaRecorderDouble = (
	options: DesktopRecorderOptions = {},
): MockMediaRecorder => {
	const { stopFiresImmediately = true, state, stop } = options;

	const double: MockMediaRecorder = {
		start: jest.fn(),
		stop: stop ?? jest.fn(),
		pause: jest.fn(),
		resume: jest.fn(),
		requestData: jest.fn(),
		ondataavailable: null,
		onerror: null,
		addEventListener: stopFiresImmediately
			? jest.fn((event: string, handler: () => void) => {
					if (event === 'stop') {
						handler();
					}
				})
			: jest.fn(),
	};

	if (state !== undefined) {
		double.state = state;
	}

	installMediaRecorder(double);
	return double;
};

/** A capture stream as the manager sees it: something with stoppable tracks. */
export interface StubStreamOptions {
	/** How many streams `getAudioStreams` resolves with. */
	count?: number;
	/** The `stop` spy on every track, when a test asserts the capture closed. */
	stopTrack?: jest.Mock;
	/** Track order the handler reports, empty unless a suite pins it. */
	trackOrder?: TrackAudioSource[];
	/**
	 * State every track reports. Live unless a suite is about an input that
	 * had already gone by the time the session was ready to watch for it.
	 */
	trackState?: MediaStreamTrackState;
}

/**
 * Points the mocked `getAudioStreams` at capture streams.
 * @param options - Stream count, the shared track-stop spy, and track order
 * @returns The streams it resolved with, so a test can assert on identity -
 *   which stream reached which bridge
 */
export const stubAudioStreams = (
	options: StubStreamOptions = {},
): MediaStream[] => {
	const {
		count = 1,
		stopTrack,
		trackOrder = [],
		trackState = 'live',
	} = options;
	const { getAudioStreams } = jest.requireMock<{
		getAudioStreams: jest.Mock;
	}>('src/recording/AudioStreamHandler');
	const streams = Array.from({ length: count }, () => {
		const track = partial<MediaStreamTrack>({
			stop: stopTrack ?? jest.fn(),
			readyState: trackState,
			// The PCM recorder and the mono bridge read the negotiated
			// channel count off the track. An empty answer is what a device
			// that reports none gives, which sends both to their own
			// sourceNode fallback.
			getSettings: () => ({}),
		});
		return partial<MediaStream>({
			getTracks: () => [track],
			getAudioTracks: () => [track],
		});
	});
	getAudioStreams.mockResolvedValue({ streams, trackOrder });
	return streams;
};

/**
 * Installs a single-stream MediaRecorder double whose stop event fires
 * synchronously, and points getAudioStreams at one desktop stream.
 * Platform flags are left untouched; call `useDesktopPlatform`
 * where the desktop code path is required.
 * @param options - Recorder differences, plus the track-stop spy
 * @returns The MediaRecorder double
 */
export const createDesktopRecorder = (
	options: DesktopRecorderOptions & Pick<StubStreamOptions, 'stopTrack'> = {},
): MockMediaRecorder => {
	const { stopTrack, ...recorder } = options;
	const double = makeMediaRecorderDouble(recorder);
	stubAudioStreams(stopTrack ? { stopTrack } : {});
	return double;
};

/** Mutable view of a chunk target's write-chain internals. */
export interface MutableTarget {
	bufferedBytes: number;
	streamBytes: number;
	pcmBufferedBytes: number;
	pendingWrite: Promise<void>;
}

/**
 * Reaches into a manager's chunk targets for write-chain assertions.
 * @param manager - The manager under test
 * @param index - Track index
 * @returns The target's mutable internals
 */
export const getChunkTarget = (
	manager: RecordingManager,
	index: number,
): MutableTarget => {
	const targets = (manager as unknown as { chunkTargets: MutableTarget[] })
		.chunkTargets;
	const target = targets[index];
	if (!target) {
		throw new Error(
			`No chunk target at index ${String(index)}; the manager has ` +
				`${String(targets.length)}`,
		);
	}
	return target;
};

/** One atomic marker write observed by a marker-store double. */
export interface MarkerWrite {
	path: string;
	markers: PlayerMarker[];
}

/**
 * Builds a marker-store double whose atomic updates always start from an
 * empty sidecar and remember nothing between writes.
 * @returns The store double, its update spy, and the observed writes
 */
export const makeFakeMarkerStore = (): {
	store: RecordingSidecarStore;
	update: jest.Mock;
	writes: MarkerWrite[];
} => {
	const writes: MarkerWrite[] = [];
	const update = jest.fn(
		(
			path: string,
			change: (
				existing: readonly PlayerMarker[],
			) => readonly PlayerMarker[],
		) => {
			const merged = [...change([])];
			writes.push({ path, markers: merged });
			return Promise.resolve(merged);
		},
	);
	const store = {
		getMarkers: jest.fn().mockResolvedValue([]),
		updateMarkers: update,
	} as unknown as RecordingSidecarStore;
	return { store, update, writes };
};

// A store that actually remembers what was written, so reach-through
// edits/removals after stop can be asserted against the final state.
export const makeStatefulMarkerStore = (): {
	store: RecordingSidecarStore;
	writes: MarkerWrite[];
	read: (path: string) => PlayerMarker[];
} => {
	const data = new Map<string, PlayerMarker[]>();
	const writes: MarkerWrite[] = [];
	const store = {
		getMarkers: jest.fn((path: string) =>
			Promise.resolve([...(data.get(path) ?? [])]),
		),
		updateMarkers: jest.fn(
			(
				path: string,
				change: (
					existing: readonly PlayerMarker[],
				) => readonly PlayerMarker[],
			) => {
				const merged = [...change(data.get(path) ?? [])];
				data.set(path, merged);
				writes.push({ path, markers: merged });
				return Promise.resolve(merged);
			},
		),
	} as unknown as RecordingSidecarStore;
	return { store, writes, read: (path) => data.get(path) ?? [] };
};

/** A RecordingManager with the collaborators a test asserts against. */
export interface RecordingSut {
	manager: RecordingManager;
	app: App;
	settings: AudioRecorderSettings;
	onStatusChange: jest.Mock;
	/** Every state the background saves reported, in order. */
	onSaveChange: jest.Mock;
	markers: RecordingSidecarStore;
	/** Everything written to the marker store, in order. */
	markerWrites: MarkerWrite[];
	/** The store's updateMarkers spy. */
	markerUpdate: jest.Mock;
}

/**
 * Builds a RecordingManager and everything it was built from.
 *
 * Six suites in this family opened with the same fifteen-line `beforeEach` and
 * repeated the constructor call forty times between them, so a change to the
 * manager's signature meant forty edits. Returning the collaborators alongside
 * the manager also means a test states what it varies - `{ settings: { ... } }`
 * - instead of reassigning a `let` from an outer scope.
 * @param overrides - What this test needs different from the defaults
 * @returns The manager and its collaborators
 */
export const createRecordingSut = (
	overrides: {
		app?: App;
		settings?: Partial<AudioRecorderSettings>;
		onStatusChange?: jest.Mock;
		markerStore?: {
			store: RecordingSidecarStore;
			update: jest.Mock;
			writes: MarkerWrite[];
		};
	} = {},
): RecordingSut => {
	const app = overrides.app ?? createRecordingMockApp();
	const settings: AudioRecorderSettings = {
		...DEFAULT_SETTINGS,
		...overrides.settings,
	};
	const onStatusChange = overrides.onStatusChange ?? jest.fn();
	const onSaveChange = jest.fn();
	const markerStore = overrides.markerStore ?? makeFakeMarkerStore();
	return {
		manager: new RecordingManager(
			app,
			settings,
			onStatusChange,
			markerStore.store,
			undefined,
			undefined,
			undefined,
			undefined,
			onSaveChange,
		),
		app,
		settings,
		onStatusChange,
		onSaveChange,
		markers: markerStore.store,
		markerWrites: markerStore.writes,
		markerUpdate: markerStore.update,
	};
};

/**
 * Rebuilds the manager over collaborators a test already holds, for the case
 * where it changed the settings after the initial build.
 * @param app - The app the manager reads the vault through
 * @param settings - The settings it should now run with
 * @param onStatusChange - The status callback to report through
 * @returns A fresh manager
 */
export const recordingManagerOver = (
	app: App,
	settings: AudioRecorderSettings,
	onStatusChange: jest.Mock,
): RecordingManager =>
	new RecordingManager(
		app,
		settings,
		onStatusChange,
		makeFakeMarkerStore().store,
	);

/**
 * Starts a recording whose session is journaled, the way a session the next
 * launch has to recover begins. The crash suites then lose the app without
 * stopping and read the journal back as the next launch would.
 * @param app - The app the manager records into
 * @param settings - The settings the session starts with
 * @param journalPath - Where the journal file lives in the vault
 * @returns The running manager and the journal it writes
 */
export const startJournaledRecording = async (
	app: App,
	settings: AudioRecorderSettings,
	journalPath: string,
): Promise<{ journal: SessionJournal; manager: RecordingManager }> => {
	const journal = new SessionJournal(journalPath, app);
	const manager = new RecordingManager(
		app,
		settings,
		jest.fn(),
		makeFakeMarkerStore().store,
		journal,
	);
	await manager.startRecording();
	return { journal, manager };
};

/**
 * Installs a bank of MediaRecorder doubles, one per track, and points
 * getAudioStreams at a matching set of streams.
 *
 * Five tests across the output and streaming suites hand-rolled this same
 * thirty-line arrange - a pair of recorders whose stop event fires
 * synchronously, plus the streams they were opened over - which is what pushed
 * one of them past a hundred lines.
 * @param trackCount - How many tracks are recording at once
 * @returns The recorder doubles, in the order the manager receives them
 */
export const installMultiTrackRecorders = (
	trackCount: number,
): MediaRecorderDoubleInstance[] => {
	const recorders = Array.from({ length: trackCount }, () => ({
		start: jest.fn(),
		stop: jest.fn(),
		pause: jest.fn(),
		resume: jest.fn(),
		requestData: jest.fn(),
		ondataavailable: null as ((event: BlobEvent) => void) | null,
		onerror: null as ((event: Event) => void) | null,
		addEventListener: jest.fn((event: string, handler: () => void) => {
			if (event === 'stop') {
				handler();
			}
		}),
	}));

	let index = 0;
	installMediaRecorderFactory(() => {
		const recorder = recorders[index] ?? recorders[0];
		index += 1;
		return recorder;
	});

	const streams = jest.requireMock<{ getAudioStreams: jest.Mock }>(
		'src/recording/AudioStreamHandler',
	);
	streams.getAudioStreams.mockResolvedValue({
		streams: recorders.map(() => {
			const track = { stop: jest.fn(), getSettings: () => ({}) };
			return { getTracks: () => [track], getAudioTracks: () => [track] };
		}),
		trackOrder: [],
	});

	return recorders;
};

/** One recorder double from {@link installMultiTrackRecorders}. */
export interface MediaRecorderDoubleInstance {
	start: jest.Mock;
	stop: jest.Mock;
	pause: jest.Mock;
	resume: jest.Mock;
	requestData: jest.Mock;
	ondataavailable: ((event: BlobEvent) => void) | null;
	onerror: ((event: Event) => void) | null;
	addEventListener: jest.Mock;
}

/**
 * Runs one whole recording through the manager: start, feed a single chunk,
 * stop.
 *
 * Nine tests in the output suite spelt this out to reach the code that names
 * and writes the file, which is the part they are actually about. Naming the
 * sequence keeps each of them to its own setup and its own assertion.
 * @param manager - The manager under test
 * @param recorder - The recorder double the manager is recording through
 * @param bytes - What the single chunk carries
 */
export const recordOneChunk = async (
	manager: RecordingManager,
	recorder: MockMediaRecorder,
	bytes: Uint8Array<ArrayBuffer> = new Uint8Array([1, 2, 3]),
): Promise<void> => {
	await manager.startRecording();
	recorder.ondataavailable?.({
		data: new Blob([bytes], { type: 'audio/webm' }),
	} as BlobEvent);
	// The Blob read the write chain performs settles a microtask later.
	await drainPromises();
	await manager.stopRecording({ untilSaved: true });
};

/**
 * The PCM recorder doubles the manager built for the current session.
 *
 * WAV is captured straight from an AudioWorklet rather than through
 * MediaRecorder, so the suites that drive a WAV session assert against these
 * instead of the MediaRecorder double. Read through the mocked constructor's
 * results, which `clearMocks` empties between tests.
 * @returns One double per capture stream, in track order
 */
export const pcmRecorderDoubles = (): PcmRecorderDouble[] => {
	const { PcmStreamRecorder } = jest.requireMock<{
		PcmStreamRecorder: jest.Mock;
	}>('src/recording/PcmStreamRecorder');
	return PcmStreamRecorder.mock.results.map(
		(result) => result.value as PcmRecorderDouble,
	);
};

/**
 * Makes the next PCM recorder the manager builds refuse to stop.
 *
 * A recorder built inside `startRecording` cannot be reached from the test
 * until that call has already returned, which is too late for the release
 * paths that run on the way out of a failed start. The double answers a flag
 * instead, so nothing is queued on the constructor: `clearMocks` does not
 * clear an unconsumed `mockImplementationOnce`, and one left behind would
 * reach whichever test ran next. tests/setupAfterEnv.ts disarms the flag for
 * every test.
 * @param error - What its `stop()` should reject with; not necessarily an
 *   Error, since a worklet teardown can reject with anything
 */
export const failNextPcmRecorderStop = (error: unknown): void => {
	const { __failNextStop } = jest.requireMock<{
		__failNextStop: (reason: unknown) => void;
	}>('src/recording/PcmStreamRecorder');
	__failNextStop(error);
};

/**
 * Puts a recorder on every stream, over an app that reads back three bytes for
 * whatever segment was written.
 * @param app - The app the recording is saved through
 * @returns The recorder the next recording is made with
 */
export function installReadBackRecorder(app: App): MockMediaRecorder {
	const recorder = makeMediaRecorderDouble();
	stubAudioStreams();
	jest.mocked(app.vault.adapter.readBinary).mockResolvedValue(
		new Uint8Array([1, 2, 3]).buffer,
	);
	return recorder;
}
