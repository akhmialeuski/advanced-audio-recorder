/**
 * What a crash leaves of a desktop recording, driven through the real
 * RecordingManager, write queue, journal and recovery over one in-memory
 * vault. Audio used to wait for a 50 MB buffer before it reached the disk,
 * which is up to an hour of a compressed recording.
 * @module tests/unit/timedSegmentFlush.test
 */

import { encodeAudioBuffer } from 'src/audio/AudioEncoder';
import { getPlatformCapabilities } from 'src/platform/capabilities';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import type { JournalSession } from 'src/recording/SessionJournal';
import { RecordingStatus, type InsertionContext } from 'src/types';
import { TEMPORARY_NAME } from '../helpers/assembledFiles';
import { at } from '../helpers/assertions';
import { createFile } from '../helpers/createApp';
import {
	JOURNAL_PATH,
	recoverNextLaunch,
	startCrashRig,
	type CrashRig,
} from '../helpers/crashRig';
import { internalsOf } from '../helpers/doubles';
import { deferred, drainPromises, waitFor } from '../helpers/async';
import { useDesktopPlatform, useMobilePlatform } from '../helpers/platform';
import {
	installRecordingMediaStubs,
	pcmRecorderDoubles,
} from '../helpers/recordingManagerTestKit';

jest.mock('src/recording/AudioStreamHandler', () =>
	require('../mocks/modules/audioStreamHandler'),
);
jest.mock('src/audio/AudioEncoder', () =>
	require('../mocks/modules/audioEncoder'),
);
jest.mock('src/recording/PcmStreamRecorder', () =>
	require('../mocks/modules/pcmStreamRecorder'),
);

installRecordingMediaStubs();

/** Bytes of the canonical header in front of the PCM of a WAV file. */
const WAV_HEADER_BYTES = 44;

/** The PCM a recovered WAV holds behind its header. */
const pcmOf = (wav: number[] | undefined): number[] | undefined =>
	wav?.slice(WAV_HEADER_BYTES);

describe('a desktop recording lost between two flushes', () => {
	beforeEach(() => {
		useDesktopPlatform();
	});

	it('gives back everything up to the last flush of a compressed recording', async () => {
		const rig = await startCrashRig();
		rig.at(5);
		await rig.capture([1]);

		rig.at(30);
		await rig.capture([2]);

		rig.at(55);
		await rig.capture([3]);

		rig.at(60);
		await rig.capture([4]);

		rig.at(85);
		await rig.capture([5]);

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2, 3, 4]]);
	});

	it('gives back a WAV holding everything up to the last flush', async () => {
		const rig = await startCrashRig({
			settings: { recordingFormat: 'wav' },
		});
		await rig.capture([1, 0]);

		rig.at(30);
		await rig.capture([2, 0]);

		rig.at(60);
		await rig.capture([3, 0]);

		rig.at(89);
		await rig.capture([4, 0]);

		const [wav] = await recoverNextLaunch(rig);

		expect(pcmOf(wav)).toEqual([1, 0, 2, 0, 3, 0]);
		// The header describes the bytes that came back, not the session
		expect(
			new DataView(Uint8Array.from(wav ?? []).buffer).getUint32(40, true),
		).toBe(6);
	});

	it('leaves nothing behind once the recovery is done', async () => {
		const rig = await startCrashRig();
		rig.at(30);
		await rig.capture([1]);

		await recoverNextLaunch(rig);

		expect(rig.segments()).toEqual([]);
		expect(rig.files.text.has(JOURNAL_PATH)).toBe(false);
	});

	it('gives back a paused recording whole', async () => {
		const rig = await startCrashRig();
		rig.at(3);
		await rig.capture([1]);

		rig.manager.togglePauseResume();
		// The tail the recorder still held, handed over because it was asked
		expect(at(rig.recorders, 0).requestData).toHaveBeenCalledTimes(1);
		await rig.capture([2]);

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2]]);
	});

	it('gives back a paused WAV recording whole', async () => {
		const rig = await startCrashRig({
			settings: { recordingFormat: 'wav' },
		});
		rig.at(3);
		await rig.capture([1, 0]);

		rig.manager.togglePauseResume();
		await rig.capture([2, 0]);

		expect(at(pcmRecorderDoubles(), 0).pause).toHaveBeenCalledTimes(1);
		const [wav] = await recoverNextLaunch(rig);
		expect(pcmOf(wav)).toEqual([1, 0, 2, 0]);
	});
});

describe('writing buffered audio out on time', () => {
	beforeEach(() => {
		useDesktopPlatform();
	});

	it('writes no file while nothing is buffered', async () => {
		const rig = await startCrashRig();
		rig.at(300);

		rig.manager.togglePauseResume();
		await rig.settle();

		expect(rig.segments()).toEqual([]);
	});

	it('writes out a track that went silent while another records on', async () => {
		const rig = await startCrashRig({
			tracks: 2,
			settings: { outputMode: 'multiple' },
		});
		rig.at(5);
		await rig.capture([1], 0);
		rig.at(30);

		await rig.capture([2], 1);

		expect(rig.segments()).toHaveLength(2);
	});

	it('asks a disk that refused again after the interval, not at every chunk', async () => {
		jest.spyOn(console, 'error').mockImplementation();
		const rig = await startCrashRig();
		const { writeBinary } = rig.app.vault.adapter;
		jest.mocked(writeBinary).mockRejectedValueOnce(new Error('disk full'));

		rig.at(30);
		await rig.capture([1]);

		rig.at(35);
		await rig.capture([2]);

		expect(writeBinary).toHaveBeenCalledTimes(1);

		rig.at(60);
		await rig.capture([3]);

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2, 3]]);
	});

	it('keeps recording when what a failed write left cannot be removed', async () => {
		jest.spyOn(console, 'error').mockImplementation();
		const warn = jest.spyOn(console, 'warn').mockImplementation();
		const rig = await startCrashRig();

		const { adapter } = rig.app.vault;
		const full = new Error('disk full');
		jest.mocked(adapter.writeBinary).mockImplementationOnce((path) => {
			rig.files.binary.set(path, new ArrayBuffer(0));
			return Promise.reject(full);
		});
		jest.mocked(adapter.remove).mockRejectedValueOnce(full);

		rig.at(30);
		await rig.capture([1]);

		rig.at(60);
		await rig.capture([2]);

		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining(
				'Failed to remove a partly written segment',
			),
			expect.any(String),
			full,
		);

		const written = rig
			.segments()
			.map((path) => [
				...new Uint8Array(
					rig.files.binary.get(path) ?? new ArrayBuffer(0),
				),
			]);

		expect(written).toContainEqual([1, 2]);
	});

	it('removes what a failed write left, so its audio is not there twice', async () => {
		jest.spyOn(console, 'error').mockImplementation();
		const rig = await startCrashRig();
		jest.mocked(rig.app.vault.adapter.writeBinary).mockImplementationOnce(
			(path) => {
				rig.files.binary.set(path, new ArrayBuffer(0));
				return Promise.reject(new Error('disk full'));
			},
		);
		rig.at(30);

		await rig.capture([1]);

		expect(rig.segments()).toEqual([]);
	});

	it('keeps to the folder the recording started in', async () => {
		const rig = await startCrashRig();
		rig.at(30);
		await rig.capture([1]);
		rig.manager.updateSettings({
			...DEFAULT_SETTINGS,
			saveFolder: 'Elsewhere',
		});
		rig.at(60);

		await rig.capture([2]);

		expect(rig.segments().map((path) => path.split('/')[0])).toEqual([
			'Audio',
			'Audio',
		]);
	});

	it('saves the same recording a stop saved before', async () => {
		const rig = await startCrashRig();
		rig.at(30);
		await rig.capture([1]);

		rig.manager.togglePauseResume();
		rig.manager.togglePauseResume();

		rig.at(61);
		await rig.capture([2]);
		await rig.capture([3]);

		expect(
			await rig.manager.stopRecording({ untilSaved: true }),
		).toBeNull();

		const [path] = [...rig.files.binary.keys()];
		expect(rig.files.binary.size).toBe(1);
		expect([
			...new Uint8Array(rig.files.binary.get(String(path)) ?? []),
		]).toEqual([1, 2, 3]);
		expect(rig.manager.getStatus()).toBe(RecordingStatus.Idle);
	});

	it('writes a pause that lands on a part rotation once', async () => {
		const start = Date.now();
		const rig = await startCrashRig({
			settings: { autoSplitEnabled: true, splitChunkMinutes: 1 },
		});

		rig.at(5);
		await rig.capture([1]);

		const writing = deferred<void>();
		const { writeBinary } = rig.app.vault.adapter;
		jest.mocked(writeBinary).mockImplementationOnce(async (path, data) => {
			await writing.promise;
			rig.files.binary.set(path, data);
		});

		jest.spyOn(Date, 'now').mockReturnValue(start + 61_000);
		at(rig.recorders, 0).ondataavailable?.({
			data: new Blob([new Uint8Array([2])]),
		} as BlobEvent);

		// The rotation is writing out the part's buffer when the user pauses
		await waitFor(() => jest.mocked(writeBinary).mock.calls.length === 1);

		rig.manager.togglePauseResume();
		await drainPromises();
		writing.resolve();
		await rig.settle();

		expect(
			jest
				.mocked(writeBinary)
				.mock.calls.filter(([path]) => !TEMPORARY_NAME.test(path))
				.flatMap(([, data]) => [...new Uint8Array(data)]),
		).toEqual([1, 2]);
	});
});

describe('a recording folder renamed while its segments are in it', () => {
	const NOTE_FOLDER = { saveFolder: 'Meetings/Draft' };

	beforeEach(() => {
		useDesktopPlatform();
	});

	/** What the saved recording holds, once it is all that is on disk. */
	const savedBytes = (rig: CrashRig): number[] => {
		const [[path, data] = ['', new ArrayBuffer(0)], ...others] = [
			...rig.files.binary,
		];

		expect(others).toEqual([]);
		expect(path).toMatch(/\.(webm|flac|wav)$/);
		return [...new Uint8Array(data)];
	};

	it.each([
		{ format: 'webm', header: 0 },
		{ format: 'wav', header: WAV_HEADER_BYTES },
	] as const)(
		'saves every byte of a $format recording',
		async ({ format, header }) => {
			const rig = await startCrashRig({
				settings: { ...NOTE_FOLDER, recordingFormat: format },
			});
			rig.at(30);
			await rig.capture([1, 0]);

			rig.renameFolder('Meetings', 'Archive');
			rig.at(60);
			await rig.capture([2, 0]);

			expect(
				rig.segments().every((path) => path.startsWith('Archive/')),
			).toBe(true);

			await rig.manager.stopRecording({ untilSaved: true });

			expect(savedBytes(rig).slice(header)).toEqual([1, 0, 2, 0]);
		},
	);

	it('is journaled under its new name', async () => {
		const rig = await startCrashRig({ settings: NOTE_FOLDER });
		rig.at(30);
		await rig.capture([1]);

		rig.renameFolder('Meetings/Draft', 'Meetings/Final');
		await rig.settle();

		const journal = JSON.parse(rig.files.text.get(JOURNAL_PATH) ?? '') as {
			sessions: JournalSession[];
		};

		expect(at(at(journal.sessions, 0).tracks, 0).segmentPaths).toEqual(
			rig.segments(),
		);

		expect(await recoverNextLaunch(rig)).toEqual([[1]]);
	});

	it('is followed by a segment that is being written meanwhile', async () => {
		const rig = await startCrashRig({ settings: NOTE_FOLDER });
		jest.mocked(rig.app.vault.adapter.writeBinary).mockImplementationOnce(
			(path, data) => {
				rig.files.binary.set(path, data);
				rig.renameFolder('Meetings/Draft', 'Meetings/Final');
				return Promise.resolve();
			},
		);

		rig.at(30);
		await rig.capture([1]);

		await rig.manager.stopRecording({ untilSaved: true });

		expect(savedBytes(rig)).toEqual([1]);
	});

	it('is followed by a stopped recording that waits for its save', async () => {
		const rig = await startCrashRig({ settings: NOTE_FOLDER });
		rig.at(30);
		await rig.capture([1]);
		await rig.capture([2]);

		const saves = internalsOf<{ saves: { tail: Promise<void> } }>(
			rig.manager,
		).saves;

		const earlier = deferred<void>();
		saves.tail = earlier.promise;
		await rig.manager.stopRecording();

		rig.renameFolder('Meetings/Draft', 'Meetings/Final');
		earlier.resolve();
		await saves.tail;

		expect(savedBytes(rig)).toEqual([1, 2]);
	});

	it('is followed by a save that has started', async () => {
		const rig = await startCrashRig({ settings: NOTE_FOLDER });
		rig.at(30);
		await rig.capture([1]);
		rig.at(60);
		await rig.capture([2]);

		jest.mocked(rig.app.vault.adapter.readBinary).mockImplementationOnce(
			(path) => {
				const data = rig.files.binary.get(path);
				rig.renameFolder('Meetings/Draft', 'Meetings/Final');
				return Promise.resolve(data ?? new ArrayBuffer(0));
			},
		);

		await rig.manager.stopRecording({ untilSaved: true });

		expect(savedBytes(rig)).toEqual([1, 2]);
	});

	it('is followed by a FLAC file that is being encoded', async () => {
		const rig = await startCrashRig({
			settings: { ...NOTE_FOLDER, recordingFormat: 'flac' },
			encodedFormat: 'flac',
		});
		rig.at(30);
		await rig.capture([1]);

		jest.mocked(encodeAudioBuffer).mockImplementationOnce(() => {
			rig.renameFolder('Meetings/Draft', 'Meetings/Final');
			return Promise.resolve(new Blob([new Uint8Array([7, 8, 9])]));
		});
		await rig.manager.stopRecording({ untilSaved: true });

		expect(savedBytes(rig)).toEqual([7, 8, 9]);
	});

	it.each([
		{ made: 'a WAV file that is being assembled', tracks: 1, first: 1 },
		{ made: 'the mix of two tracks', tracks: 2, first: 2 },
	])('is followed by $made', async ({ tracks, first }) => {
		const rig = await startCrashRig({
			tracks,
			settings: { ...NOTE_FOLDER, recordingFormat: 'wav' },
		});
		rig.at(30);
		for (let track = 0; track < tracks; track += 1) {
			await rig.capture([1, 0, 1, 0], track);
		}

		const read = jest.mocked(rig.app.vault.adapter.readBinary);
		const readFile = read.getMockImplementation();
		read.mockImplementationOnce(async (path) => {
			const data = await readFile?.(path);
			rig.renameFolder('Meetings/Draft', 'Meetings/Final');
			return data ?? new ArrayBuffer(0);
		});
		await rig.manager.stopRecording({ untilSaved: true });

		expect(pcmOf(savedBytes(rig))?.slice(0, 1)).toEqual([first]);
	});

	/** Notes what a finished save tells the plugin. */
	const watchSaved = (rig: CrashRig): jest.Mock => {
		const onRecordingSaved = jest.fn();
		Object.assign(
			internalsOf<{ saves: { deps: object } }>(rig.manager).saves.deps,
			{ onRecordingSaved },
		);
		return onRecordingSaved;
	};

	it.each([
		{ files: 'one file per track', outputMode: 'multiple', written: 2 },
		{ files: 'one file for all tracks', outputMode: 'single', written: 1 },
	] as const)(
		'is followed by the links of $files, renamed after the first was written',
		async ({ outputMode, written }) => {
			const rig = await startCrashRig({
				tracks: 2,
				settings: { ...NOTE_FOLDER, outputMode },
			});
			const onRecordingSaved = watchSaved(rig);
			rig.at(30);
			await rig.capture([1], 0);
			await rig.capture([2], 1);

			// The first segment goes once the first file is written.
			const remove = jest.mocked(rig.app.vault.adapter.remove);
			const removeFile = remove.getMockImplementation();
			remove.mockImplementationOnce(async (path) => {
				await removeFile?.(path);
				rig.renameFolder('Meetings/Draft', 'Meetings/Final');
			});
			await rig.manager.stopRecording({ untilSaved: true });

			const { audioPaths } = at(onRecordingSaved.mock.calls, 0)[0] as {
				audioPaths: string[];
			};
			expect(audioPaths).toHaveLength(written);
			expect(
				audioPaths.filter((path) => !rig.files.binary.has(path)),
			).toEqual([]);
		},
	);

	it('takes the note that gets the link along', async () => {
		const rig = await startCrashRig({ settings: NOTE_FOLDER });
		const process = jest.fn().mockResolvedValue('');
		Object.assign(rig.app.vault, { getFileByPath: createFile, process });
		Object.assign(rig.app.workspace, { getLeavesOfType: () => [] });
		Object.assign(rig.app, {
			fileManager: { generateMarkdownLink: () => '[[take]]' },
		});

		internalsOf<{ insertionContext: InsertionContext }>(
			rig.manager,
		).insertionContext = {
			filePath: 'Meetings/Draft/Notes.md',
			line: null,
		};

		await rig.capture([1]);

		rig.renameFolder('Meetings/Draft', 'Meetings/Final');
		await rig.manager.stopRecording({ untilSaved: true });

		expect(process).toHaveBeenCalledWith(
			expect.objectContaining({ path: 'Meetings/Final/Notes.md' }),
			expect.any(Function),
		);
	});

	it('leaves the journal alone when none of its files moved', async () => {
		const rig = await startCrashRig({ settings: NOTE_FOLDER });
		rig.at(30);
		await rig.capture([1]);
		const { write } = rig.app.vault.adapter;
		jest.mocked(write).mockClear();

		rig.renameFolder('Meetings/Dra', 'Elsewhere');
		await rig.settle();

		expect(write).not.toHaveBeenCalled();
	});
});

/** The bytes of each file that is not a leftover of the capture. */
const savedAudio = (rig: CrashRig): number[][] =>
	[...rig.files.binary]
		.filter(([path]) => !path.endsWith('.tmp'))
		.map(([, data]) => [...new Uint8Array(data)]);

describe('a mobile recording', () => {
	beforeEach(() => {
		useMobilePlatform();
	});

	it('gives back everything up to the last half minute', async () => {
		const rig = await startCrashRig();
		await rig.capture([1]);

		rig.at(30);
		await rig.capture([2]);

		rig.at(59);
		await rig.capture([3]);

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2]]);
	});

	it('gives back a paused recording whole', async () => {
		const rig = await startCrashRig();
		await rig.capture([1]);

		rig.manager.togglePauseResume();
		await rig.capture([2]);

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2]]);
	});

	it('counts what is on disk already towards the size of the part', async () => {
		jest.replaceProperty(
			getPlatformCapabilities(),
			'chunkFlushThresholdBytes',
			3,
		);
		const rig = await startCrashRig();
		rig.at(30);
		await rig.capture([1, 2]);
		expect(rig.segments()).toHaveLength(1);

		await rig.capture([3]);
		await waitFor(() => savedAudio(rig).length > 0);

		expect(savedAudio(rig)).toEqual([[1, 2, 3]]);
	});
});
