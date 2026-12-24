/**
 * Segments the journal does not name, driven through the real
 * RecordingManager, journal and recovery over one in-memory vault. A journal
 * lost to a crash used to leave them in the vault for good, with nothing that
 * said so.
 * @module tests/integration/orphanedSegments.test
 */

import {
	collectRecoverableSessions,
	discardSession,
	recoverSession,
} from 'src/recording/RecoveryService';
import { ABANDONED_AFTER_MS } from 'src/recording/orphanedSegments';
import { parseSegmentFileName } from 'src/recording/segmentFiles';
import { fileNameOf } from 'src/utils/paths';
import { at } from '../helpers/assertions';
import { deferred, tick, waitFor } from '../helpers/async';
import {
	JOURNAL_PATH,
	recoverNextLaunch,
	startCrashRig,
	startCrashRigWhilePartEncodes,
	type CrashRig,
	type CrashRigOptions,
} from '../helpers/crashRig';
import { useDesktopPlatform } from '../helpers/platform';
import { installRecordingMediaStubs } from '../helpers/recordingManagerTestKit';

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

const OTHER_DEVICE = 'ffffffff-another-device';

/**
 * Records one flushed segment per half minute.
 * @param segments - The bytes of each segment, on every track
 * @param options - What the recording is made with
 * @returns The rig, still recording
 */
async function recordSegments(
	segments: readonly (readonly number[])[],
	options: CrashRigOptions = {},
): Promise<CrashRig> {
	useDesktopPlatform();
	const rig = await startCrashRig(options);
	for (const [index, bytes] of segments.entries()) {
		rig.at((index + 1) * 30);
		for (let track = 0; track < (options.tracks ?? 1); track += 1) {
			await rig.capture(bytes, track);
		}
	}
	return rig;
}

/** Loses the journal and its backup, as a broken disk or a sync can. */
function loseJournal(rig: CrashRig): void {
	rig.files.text.delete(JOURNAL_PATH);
	rig.files.text.delete(`${JOURNAL_PATH}.bak`);
}

describe('a file whose writing the crash cut short', () => {
	/** Temporary name of a recording that a device was writing. */
	const unfinished = (device: string): string =>
		`Audio/recording.webm-aar${device}-saving.tmp`;

	it('is removed at the next launch, which offers its segments', async () => {
		const rig = await recordSegments([[1], [2]]);
		rig.files.binary.set(
			unfinished(rig.journal.device),
			new Uint8Array([1]).buffer,
		);

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2]]);
		expect(rig.segments()).toEqual([]);
	});

	it('is left alone while another device may still be writing it', async () => {
		const rig = await recordSegments([[1]]);
		const [fresh, quiet] = [unfinished('ffffffff'), unfinished('eeeeeeee')];
		rig.files.binary.set(fresh, new ArrayBuffer(1));
		rig.files.binary.set(quiet, new ArrayBuffer(1));
		rig.files.modified = new Map([
			[fresh, Date.now()],
			[quiet, Date.now() - ABANDONED_AFTER_MS - 1],
		]);

		await rig.relaunch();

		expect(rig.files.binary.has(fresh)).toBe(true);
		expect(rig.files.binary.has(quiet)).toBe(false);
	});
});

describe('segments of a recording whose journal is lost', () => {
	it('say in their names which session and track they are from', async () => {
		const rig = await recordSegments([[1], [2]]);

		const names = rig
			.segments()
			.map((path) => parseSegmentFileName(fileNameOf(path)));

		const [session] =
			(await rig.journal.readJournal()).data?.sessions ?? [];
		expect(names).toEqual(
			[1, 2].map((index) =>
				expect.objectContaining({
					index,
					sessionId: session?.sessionId,
					device: session?.device,
					fileBaseName: session?.tracks[0]?.fileBaseName,
				}),
			),
		);
	});

	it('come back as the recording they are', async () => {
		const rig = await recordSegments([[1], [2], [3]]);
		loseJournal(rig);

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2, 3]]);
		expect(rig.segments()).toEqual([]);
	});

	it('come back when the journal is damaged and has no backup', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		const rig = await recordSegments([[1], [2]]);
		loseJournal(rig);
		rig.files.text.set(JOURNAL_PATH, '{"version":1,');

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2]]);
	});

	it('wait for the next launch while the backup of a damaged journal cannot be read', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		const rig = await recordSegments([[1], [2]]);
		const backup = String(rig.files.text.get(`${JOURNAL_PATH}.bak`));
		rig.files.text.set(JOURNAL_PATH, '{"version":1,');

		const { read } = rig.app.vault.adapter;
		jest.mocked(read)
			.mockResolvedValueOnce('{"version":1,')
			.mockRejectedValueOnce(new Error('EBUSY'));

		// The backup knows the session, so nothing may be made of its files
		// by name, nor the backup thrown away, because it was busy once
		expect((await rig.relaunch()).offered).toEqual([]);
		expect(rig.files.text.get(`${JOURNAL_PATH}.bak`)).toBe(backup);

		const { offered } = await rig.relaunch();
		expect(at(offered, 0).orphaned).toBeUndefined();
	});

	it('come back as WAV at the rate they were captured at', async () => {
		const rig = await recordSegments(
			[
				[1, 0],
				[2, 0],
			],
			{
				settings: { recordingFormat: 'wav' },
			},
		);
		loseJournal(rig);

		const [wav] = await recoverNextLaunch(rig);

		const header = new DataView(new Uint8Array(wav ?? []).buffer);
		expect(header.getUint16(22, true)).toBe(1);
		expect(header.getUint32(24, true)).toBe(44100);
		expect(wav?.slice(44)).toEqual([1, 0, 2, 0]);
	});

	it('come back as one file per track', async () => {
		const rig = await recordSegments([[1], [2]], {
			tracks: 2,
			settings: { outputMode: 'multiple' },
		});
		loseJournal(rig);

		expect(await recoverNextLaunch(rig)).toEqual([
			[1, 2],
			[1, 2],
		]);
	});

	it('are told apart from a session the journal named', async () => {
		const rig = await recordSegments([[1]]);
		loseJournal(rig);

		const { offered } = await rig.relaunch();

		expect(at(offered, 0).orphaned).toBe(true);
	});

	it('go when the user turns them down', async () => {
		const rig = await recordSegments([[1], [2]]);
		loseJournal(rig);
		const { offered, journal } = await rig.relaunch();

		await discardSession(at(offered, 0), journal, rig.app);

		expect(rig.segments()).toEqual([]);
		expect((await rig.relaunch()).offered).toEqual([]);
	});

	it('cannot be played without the first one, and say so', async () => {
		const rig = await recordSegments([[1], [2]]);
		loseJournal(rig);
		rig.files.binary.delete(at(rig.segments(), 0));

		const { offered } = await rig.relaunch();

		expect(at(at(offered, 0).tracks, 0).headerLost).toBe(true);
	});

	it('are split where a finished part left its own behind', async () => {
		const files = {
			text: new Map(),
			binary: new Map(),
			modified: new Map(),
		};

		const rig = await recordSegments([[1], [2]], { files });
		loseJournal(rig);

		const [first, second] = rig.segments();
		files.modified.set(first, 100).set(second, 200);

		// The next part starts its numbers over, beside files still there
		const again = String(first).replace(/\.tmp$/, '_1.tmp');
		files.binary.set(again, new Uint8Array([9]).buffer);
		files.modified.set(again, 300);

		expect(await recoverNextLaunch(rig)).toEqual([[1, 2], [9]]);
	});
});

describe('a segment written just before the crash', () => {
	it('is added to the session the journal does name', async () => {
		const rig = await recordSegments([[1]]);
		const journal = String(rig.files.text.get(JOURNAL_PATH));
		rig.at(60);
		await rig.capture([2]);
		rig.files.text.set(JOURNAL_PATH, journal);

		const { offered } = await rig.relaunch();

		expect(at(offered, 0).orphaned).toBeUndefined();
		expect(at(at(offered, 0).tracks, 0).segmentPaths).toEqual(
			rig.segments(),
		);
	});

	it('is found when it was the first of its track', async () => {
		const rig = await recordSegments([]);
		const journal = String(rig.files.text.get(JOURNAL_PATH));
		rig.at(30);
		await rig.capture([1]);
		rig.files.text.set(JOURNAL_PATH, journal);

		expect(await recoverNextLaunch(rig)).toEqual([[1]]);
	});
});

describe('a save folder typed in another case than it has on disk', () => {
	/** A disk that ignores case, and lists the folder as it was created. */
	class CaselessFiles<T> extends Map<string, T> {
		override get(path: string): T | undefined {
			return super.get(this.onDisk(path));
		}

		override has(path: string): boolean {
			return super.has(this.onDisk(path));
		}

		override set(path: string, content: T): this {
			return super.set(this.onDisk(path), content);
		}

		override delete(path: string): boolean {
			return super.delete(this.onDisk(path));
		}

		private onDisk(path: string): string {
			return path.replace(/^audio\//i, 'Audio/');
		}
	}

	it('gives each track back once, and the merged file', async () => {
		const rig = await recordSegments(
			[
				[1, 0],
				[2, 0],
			],
			{
				tracks: 2,
				files: { text: new Map(), binary: new CaselessFiles() },
				settings: { saveFolder: 'audio', recordingFormat: 'wav' },
			},
		);
		const { offered, journal } = await rig.relaunch();

		const result = await recoverSession(at(offered, 0), journal, rig.app);

		expect(result).toMatchObject({ failedTracks: [], mergeFailed: false });
		// Two tracks and the file they are merged into
		expect(result.recoveredPaths).toHaveLength(3);
	});

	it('offers each segment once, by the path it has on disk', async () => {
		const rig = await recordSegments([[1], [2]], {
			files: { text: new Map(), binary: new CaselessFiles() },
			settings: { saveFolder: 'audio' },
		});

		const { offered } = await rig.relaunch();

		expect(
			at(offered, 0).tracks.map(({ segmentPaths }) => segmentPaths),
		).toEqual([rig.segments()]);
	});
});

describe('a crash while a finished part is still encoded', () => {
	it('gives back the part and what followed as files of their own', async () => {
		// Two recorder streams, each with its own header: joined into one
		// file they would stop playing where the second one begins
		useDesktopPlatform();
		const rig = await startCrashRigWhilePartEncodes(1);
		for (const [index, byte] of [2, 3].entries()) {
			rig.at((index + 1) * 30);
			await rig.capture([byte]);
		}

		expect(await recoverNextLaunch(rig)).toEqual([[1], [2, 3]]);
	});

	it('puts a segment no journal entry names with the part it followed', async () => {
		// The finished part has written more segments than the next one, so
		// by number alone the late segment would land inside it
		useDesktopPlatform();
		const rig = await startCrashRigWhilePartEncodes(1, 2, 3);
		rig.at(150);
		await rig.capture([4]);
		const journal = String(rig.files.text.get(JOURNAL_PATH));

		rig.at(180);
		await rig.capture([5]);
		rig.at(210);
		await rig.capture([6]);
		rig.files.text.set(JOURNAL_PATH, journal);

		expect(await recoverNextLaunch(rig)).toEqual([
			[1, 2, 3],
			[4, 5, 6],
		]);
	});
});

describe('a crash while a saved part still leaves its segments', () => {
	it('gives back all of the next part', async () => {
		useDesktopPlatform();
		const startedAt = Date.now();
		const rig = await startCrashRig({
			settings: { autoSplitEnabled: true, splitChunkMinutes: 1 },
		});
		rig.at(30);
		await rig.capture([1]);

		// The second segment goes at once and the first is slow, so a name
		// the next part would use is free before the part is cleaned up
		const { remove } = rig.app.vault.adapter;
		const removeNow = jest.mocked(remove).getMockImplementation();
		const slow = deferred<undefined>();
		jest.mocked(remove).mockImplementation(async (path) => {
			if (parseSegmentFileName(fileNameOf(path))?.index === 1) {
				await slow.promise;
			}
			await removeNow?.(path);
		});

		jest.spyOn(Date, 'now').mockReturnValue(startedAt + 61_000);
		void rig.capture([2]);
		await waitFor(() => jest.mocked(remove).mock.calls.length === 2);
		jest.mocked(remove).mockImplementation(removeNow);

		rig.at(90);
		void rig.capture([3]);
		await tick();
		rig.at(120);
		void rig.capture([4]);
		await tick();

		slow.resolve(undefined);
		await rig.settle();
		rig.at(150);
		await rig.capture([5]);

		expect(await recoverNextLaunch(rig)).toEqual([[3, 4, 5]]);
	});
});

describe('a file recovery has to leave alone', () => {
	it('is one the plugin did not write', async () => {
		const rig = await recordSegments([]);
		loseJournal(rig);
		for (const path of ['Audio/movie-part1.tmp', 'Audio/x.webm.tmp']) {
			rig.files.binary.set(path, new ArrayBuffer(4));
		}

		expect((await rig.relaunch()).offered).toEqual([]);
	});

	it.each([
		{ name: 'journaled', lose: (): void => undefined },
		{ name: 'not journaled any more', lose: loseJournal },
	])('is one of the recording still running, $name', async ({ lose }) => {
		const rig = await recordSegments([[1]]);
		lose(rig);

		expect(await collectRecoverableSessions(rig.journal, rig.app)).toEqual(
			[],
		);
		rig.at(60);
		await rig.capture([2]);
		expect(await recoverNextLaunch(rig)).toEqual([[1, 2]]);
	});

	it('is any of them while the journal cannot be read', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		const rig = await recordSegments([[1]]);
		jest.mocked(rig.app.vault.adapter.read).mockRejectedValueOnce(
			new Error('locked'),
		);

		expect((await rig.relaunch()).offered).toEqual([]);
		expect((await rig.relaunch()).offered).toHaveLength(1);
	});
});

describe('a recording another device is making', () => {
	it.each([
		{ name: 'its journal arrived', lose: (): void => undefined },
		{ name: 'only its files arrived', lose: loseJournal },
	])('is not offered when $name', async ({ lose }) => {
		const rig = await recordSegments([[1]]);
		lose(rig);

		expect((await rig.relaunch(OTHER_DEVICE)).offered).toEqual([]);
		// Its own device still finds it, whatever this one wrote
		expect(await recoverNextLaunch(rig)).toEqual([[1]]);
	});

	it.each([
		{ name: 'its journal arrived', lose: (): void => undefined },
		{ name: 'only its files arrived', lose: loseJournal },
	])(
		'is offered after a week without a sign when $name',
		async ({ lose }) => {
			const rig = await recordSegments([[1]]);
			lose(rig);
			const later = Date.now() + ABANDONED_AFTER_MS + 60_000;
			jest.spyOn(Date, 'now').mockReturnValue(later);

			expect((await rig.relaunch(OTHER_DEVICE)).offered).toHaveLength(1);
		},
	);
});
