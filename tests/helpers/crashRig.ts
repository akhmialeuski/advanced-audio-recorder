/**
 * A desktop recording that a test can lose at any moment, and the launch that
 * follows. The manager, write queue, journal and recovery are the real ones
 * over an in-memory vault, so what a crash leaves is exactly what reached it.
 *
 * A suite using this mocks `AudioStreamHandler`, `AudioEncoder` and
 * `PcmStreamRecorder` with the doubles of tests/mocks/modules, because
 * jest.mock() has to stand in the suite itself.
 * @module tests/helpers/crashRig
 */

import type { App, TFolder } from 'obsidian';
import type { RecordingManager } from 'src/recording/RecordingManager';
import {
	collectRecoverableSessions,
	recoverSession,
} from 'src/recording/RecoveryService';
import {
	SessionJournal,
	type JournalSession,
} from 'src/recording/SessionJournal';
import {
	DEFAULT_SETTINGS,
	type AudioRecorderSettings,
} from 'src/settings/settingsSchema';
import { TEMPORARY_NAME } from './assembledFiles';
import { at, defined } from './assertions';
import { deferred, drainPromises, waitFor } from './async';
import { internalsOf, partial } from './doubles';
import {
	createVaultApp,
	installMultiTrackRecorders,
	startJournaledRecording,
	type MediaRecorderDoubleInstance,
	type VaultFiles,
} from './recordingManagerTestKit';

/** Where the journal lives next to the plugin's data.json. */
export const JOURNAL_PATH = '.obsidian/plugins/aar/recording-journal.json';

/** A running recording over an in-memory vault. */
export interface CrashRig {
	readonly app: App;
	readonly files: VaultFiles;
	readonly manager: RecordingManager;
	readonly journal: SessionJournal;
	/** The recorders of a compressed session, one per track. */
	readonly recorders: MediaRecorderDoubleInstance[];
	/**
	 * Moves the monotonic clock to a second of the recording.
	 * @param seconds - Seconds since the recording started
	 */
	at(seconds: number): void;
	/**
	 * Delivers captured bytes, the way the session's capture path does.
	 * @param bytes - What the chunk carries
	 * @param track - Which track it belongs to
	 */
	capture(bytes: readonly number[], track?: number): Promise<void>;
	/**
	 * Delivers a chunk of silence, for a recording of a real size.
	 * @param byteLength - How long the chunk is
	 * @param track - Which track it belongs to
	 */
	captureSilence(byteLength: number, track?: number): Promise<void>;
	/** Waits until everything already asked of the disk is on it. */
	settle(): Promise<void>;
	/**
	 * Renames or moves a folder in Obsidian, with everything in it.
	 * @param oldPath - The folder before
	 * @param newPath - The folder after
	 */
	renameFolder(oldPath: string, newPath: string): void;
	/** Paths of the segment files on disk, sorted. */
	segments(): string[];
	/**
	 * Loses the app as it is and starts the next one, on the same disk.
	 * @param deviceId - The device it starts on, the same one by default
	 * @returns What it offers to recover, and its journal
	 */
	relaunch(deviceId?: string): Promise<{
		offered: JournalSession[];
		journal: SessionJournal;
	}>;
}

/** What a suite varies about the recording. */
export interface CrashRigOptions {
	readonly settings?: Partial<AudioRecorderSettings>;
	readonly tracks?: number;
	/** A format the browser cannot record, so it is encoded at the stop. */
	readonly encodedFormat?: string;
	/** The app to record into, when a test prepared one. */
	readonly files?: VaultFiles;
}

/** What the rig waits on. */
interface ManagerInternals {
	chunkTargets: { pendingWrite: Promise<void> }[];
}

/**
 * Makes the vault refuse a write into a folder that is not there any more, as
 * a disk does, until the folder is created again.
 * @param app - The app whose vault holds files only and no folders
 * @returns How to say that a folder is gone
 */
function keepFoldersReal(app: App): {
	refuseWritesInto: (folder: string) => void;
} {
	const gone = new Set<string>();
	const { vault } = app;

	const refusing =
		<T>(write: (path: string, data: ArrayBuffer) => Promise<T>) =>
		(path: string, data: ArrayBuffer): Promise<T> =>
			[...gone].some((folder) => path.startsWith(`${folder}/`))
				? Promise.reject(new Error(`ENOENT: ${path}`))
				: write(path, data);

	const createBinary = jest.mocked(vault.createBinary);
	createBinary.mockImplementation(
		refusing(createBinary.getMockImplementation() as typeof createBinary),
	);
	const writeBinary = jest.mocked(vault.adapter.writeBinary);
	writeBinary.mockImplementation(
		refusing(writeBinary.getMockImplementation() as typeof writeBinary),
	);
	jest.mocked(vault.createFolder).mockImplementation((path) => {
		// Its parents come with it
		for (const folder of gone) {
			if (`${path}/`.startsWith(`${folder}/`)) {
				gone.delete(folder);
			}
		}

		return Promise.resolve(partial<TFolder>({ path }));
	});

	return {
		refuseWritesInto: (folder) => {
			gone.add(folder);
		},
	};
}

/**
 * Starts a recording at second 0 of a clock the test moves.
 * @param options - What this test needs different from one WebM track
 * @returns The rig
 */
export async function startCrashRig(
	options: CrashRigOptions = {},
): Promise<CrashRig> {
	const files = options.files ?? { text: new Map(), binary: new Map() };
	const app = createVaultApp(files);
	const { refuseWritesInto } = keepFoldersReal(app);
	const now = jest.spyOn(performance, 'now').mockReturnValue(0);
	const recorders = installMultiTrackRecorders(options.tracks ?? 1);

	const { encodedFormat } = options;
	if (encodedFormat !== undefined) {
		jest.mocked(MediaRecorder.isTypeSupported).mockImplementation(
			(type) => !type.includes(encodedFormat),
		);
	}

	const settings: AudioRecorderSettings = {
		...DEFAULT_SETTINGS,
		recordingFormat: 'webm',
		saveFolder: 'Audio',
		showInputLevelMeter: false,
		...options.settings,
	};

	const { journal, manager } = await startJournaledRecording(
		app,
		settings,
		JOURNAL_PATH,
	);

	const internals = internalsOf<ManagerInternals>(manager);

	const settle = async (): Promise<void> => {
		// A write that ends may queue the next one, so the tails are waited
		// for until they stand still
		let waited: Promise<void>[] = [];
		let tails = internals.chunkTargets.map((track) => track.pendingWrite);
		while (tails.some((tail, index) => tail !== waited[index])) {
			await Promise.all(tails);
			await drainPromises();
			waited = tails;
			tails = internals.chunkTargets.map((track) => track.pendingWrite);
		}
		await journal.flush();
	};

	const deliver = async (
		data: Uint8Array<ArrayBuffer>,
		track: number,
	): Promise<void> => {
		if (settings.recordingFormat === 'wav') {
			const { PcmStreamRecorder } = jest.requireMock<{
				PcmStreamRecorder: jest.Mock;
			}>('src/recording/PcmStreamRecorder');
			const onChunk = at(PcmStreamRecorder.mock.calls, track)[2] as (
				chunk: ArrayBuffer,
			) => void;
			onChunk(data.buffer);
		} else {
			at(recorders, track).ondataavailable?.({
				data: new Blob([data], { type: 'audio/webm' }),
			} as BlobEvent);
		}
		await settle();
	};

	return {
		app,
		files,
		manager,
		journal,
		recorders,
		settle,
		at: (seconds) => {
			now.mockReturnValue(seconds * 1000);
		},
		capture: (bytes, track = 0) => deliver(new Uint8Array(bytes), track),
		captureSilence: (byteLength, track = 0) =>
			deliver(new Uint8Array(byteLength), track),
		renameFolder: (oldPath, newPath) => {
			for (const [path, data] of [...files.binary]) {
				if (path.startsWith(`${oldPath}/`)) {
					files.binary.delete(path);
					files.binary.set(
						`${newPath}${path.slice(oldPath.length)}`,
						data,
					);
				}
			}

			refuseWritesInto(oldPath);
			manager.followRename(oldPath, newPath);
		},
		segments: () =>
			[...files.binary.keys()]
				.filter((path) => path.endsWith('.tmp'))
				.sort(),
		relaunch: async (deviceId) => {
			const next = new SessionJournal(JOURNAL_PATH, app, deviceId);
			return {
				offered: await collectRecoverableSessions(next, app),
				journal: next,
			};
		},
	};
}

/**
 * What a recording has saved so far.
 * @param rig - The recording
 * @returns The bytes of each file that is not a leftover of the capture
 */
export function savedAudio(rig: CrashRig): number[][] {
	return [...rig.files.binary]
		.filter(([path]) => !path.endsWith('.tmp'))
		.map(([, data]) => [...new Uint8Array(data)]);
}

/**
 * Loses the app, starts the next one and recovers the one session it offers.
 * @param rig - The recording that is lost
 * @returns The bytes of each recovered file
 */
export async function recoverNextLaunch(rig: CrashRig): Promise<number[][]> {
	const { offered, journal } = await rig.relaunch();
	expect(offered).toHaveLength(1);

	const result = await recoverSession(at(offered, 0), journal, rig.app);
	expect(result.failedTracks).toEqual([]);

	return result.recoveredPaths.map((path) => [
		...new Uint8Array(rig.files.binary.get(path) ?? new ArrayBuffer(0)),
	]);
}

/**
 * Starts a recording that auto-split has just cut, and whose first part is
 * still being written: it stays so for the rest of the test, while the next
 * part records.
 * @param bytes - The segments of the first part, one flushed per half minute
 * @returns The rig
 */
export async function startCrashRigWhilePartEncodes(
	...bytes: number[]
): Promise<CrashRig> {
	const startedAt = Date.now();
	const rig = await startCrashRig({
		settings: { autoSplitEnabled: true, splitChunkMinutes: 1 },
	});

	const { writeBinary } = rig.app.vault.adapter;
	const write = defined(jest.mocked(writeBinary).getMockImplementation());
	let started = false;
	jest.mocked(writeBinary).mockImplementation((path, data) => {
		if (started || !TEMPORARY_NAME.test(path)) {
			return write(path, data);
		}
		started = true;
		return deferred<void>().promise;
	});

	for (const [index, byte] of bytes.slice(0, -1).entries()) {
		rig.at((index + 1) * 30);
		await rig.capture([byte]);
	}

	jest.spyOn(Date, 'now').mockReturnValue(startedAt + 61_000);
	await rig.capture(bytes.slice(-1));
	await waitFor(() => started);

	return rig;
}
