/**
 * Tests for the shared per-recording sidecar store: reading version-1 files,
 * migrating to version 2 on write, keeping markers and transcript data from
 * clobbering each other, output upserts, the history cap and undo pop,
 * deleting the file only when fully empty, rename/delete mirroring (including
 * mutations racing them through the write chain), recorded-output renames,
 * snapshot isolation, atomic marker updates, corrupt-file protection,
 * concurrent writes to both sections, and the file living in the vault: moved
 * through the vault, trashed with its recording, trashed once empty,
 * never written over when sync delivers it late, and still reachable before
 * the vault index lists it.
 */

import type { App } from 'obsidian';
import { noticeMessages } from '../mocks/obsidian';
import { at, defined } from '../helpers/assertions';
import { drainPromises } from '../helpers/async';
import type { PlayerMarker } from 'src/markers/markerModel';
import { RecordingSidecarStore } from 'src/sidecar/RecordingSidecarStore';
import type { NoteOutput } from 'src/sidecar/recordingSidecarModel';
import {
	createFile,
	createMockApp,
	fakeVaultFiles,
	refuseTrash,
} from '../helpers/createApp';

/**
 * Builds a fake App whose vault, adapter and trash are backed by one
 * in-memory file map, and exposes the map, the trash and the set of paths the
 * index has not reached yet for arranging and asserting.
 */
function makeApp(): {
	app: App;
	files: Map<string, string>;
	trash: Map<string, string>;
	unindexed: Set<string>;
} {
	const { files, trash, unindexed, vault, fileManager } = fakeVaultFiles();
	const app = createMockApp({ vault, fileManager }).app;
	return { app, files, trash, unindexed };
}

/**
 * Deletes a file behind the vault, as sync and git do: the index goes on
 * listing it, and the trash answers for it as for one it refused.
 * @param app - The app whose vault lists the file
 * @param files - What is on the disk
 * @param path - The file to lose
 */
function loseFromDisk(
	app: App,
	files: Map<string, string>,
	path: string,
): void {
	const listed = app.vault.getFileByPath(path);
	const lookUp = jest.mocked(app.vault.getFileByPath);
	const indexed = lookUp.getMockImplementation();
	files.delete(path);
	lookUp.mockImplementation((asked) =>
		asked === path ? listed : (indexed?.(asked) ?? null),
	);
	refuseTrash(app);
}

function marker(id: string, time: number): PlayerMarker {
	return { id, time, label: id, kind: 'bookmark' };
}

function noteOutput(path: string): NoteOutput {
	return {
		path,
		templates: {
			lineFormat: '{timestamp} {speaker} {text}',
			speakerFormat: '**{speaker}**',
			includeTimestamps: true,
			timestampLinks: true,
			mergeConsecutiveSpeaker: true,
		},
		heading: 'Transcript',
		writtenAt: '2026-07-21T10:00:00Z',
	};
}

/**
 * The text of a stored version-2 sidecar, for seeding a file the store did
 * not write itself: one left by another device, an orphan, a file on disk
 * the index has not reached.
 */
function storedSidecar(
	markers: PlayerMarker[],
	speakers: { label: string; name?: string }[] = [],
): string {
	return JSON.stringify({
		version: 2,
		markers,
		transcript: {
			speakers,
			participants: [],
			noteOutputs: [],
			fileOutputs: [],
			history: [],
		},
	});
}

/** Reads and parses the raw sidecar file for assertions. */
function rawSidecar(
	files: Map<string, string>,
	path = 'rec.wav.markers.json',
): Record<string, unknown> {
	return JSON.parse(files.get(path) ?? '{}') as Record<string, unknown>;
}

describe('RecordingSidecarStore', () => {
	it('reads a version-1 markers file', async () => {
		const { app, files } = makeApp();
		files.set(
			'rec.wav.markers.json',
			JSON.stringify({ version: 1, markers: [marker('a', 1)] }),
		);
		const store = new RecordingSidecarStore(app);
		expect(await store.getMarkers('rec.wav')).toEqual([marker('a', 1)]);
		expect(await store.getTranscript('rec.wav')).toEqual({
			speakers: [],
			participants: [],
			noteOutputs: [],
			fileOutputs: [],
			history: [],
		});
	});

	it('migrates a version-1 file to version 2 on the first write, keeping markers intact', async () => {
		const { app, files } = makeApp();
		files.set(
			'rec.wav.markers.json',
			JSON.stringify({ version: 1, markers: [marker('a', 1)] }),
		);
		const store = new RecordingSidecarStore(app);
		await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);

		const written = rawSidecar(files);
		expect(written.version).toBe(2);
		expect(written.markers).toEqual([marker('a', 1)]);

		const reloaded = new RecordingSidecarStore(app);
		expect(await reloaded.getMarkers('rec.wav')).toEqual([marker('a', 1)]);
		expect((await reloaded.getTranscript('rec.wav')).speakers).toEqual([
			{ label: 'Speaker 1' },
		]);
	});

	it('keeps the transcript section when markers are rewritten, and vice versa', async () => {
		const { app } = makeApp();
		const store = new RecordingSidecarStore(app);
		await store.setSpeakers('rec.wav', [
			{ label: 'Speaker 1', name: 'Alex' },
		]);
		await store.setMarkers('rec.wav', [marker('a', 1)]);
		await store.setSpeakers('rec.wav', [
			{ label: 'Speaker 1', name: 'Alex' },
			{ label: 'Speaker 2' },
		]);

		const reloaded = new RecordingSidecarStore(app);
		expect(await reloaded.getMarkers('rec.wav')).toEqual([marker('a', 1)]);
		expect((await reloaded.getTranscript('rec.wav')).speakers).toEqual([
			{ label: 'Speaker 1', name: 'Alex' },
			{ label: 'Speaker 2' },
		]);
	});

	describe('setSpeakers', () => {
		it('replaces mentioned entries and keeps entries for vanished labels', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [
				{ label: 'Speaker 1', name: 'Alex' },
				{ label: 'Speaker 2', name: 'Bob' },
				{ label: 'Speaker 3' },
			]);
			// The next transcription saw only two speakers; Speaker 2 keeps
			// its stored name at the tail, and a cleared name is removed.
			await store.setSpeakers('rec.wav', [
				{ label: 'Speaker 1' },
				{ label: 'Speaker 3', name: 'Cleo' },
			]);
			expect((await store.getTranscript('rec.wav')).speakers).toEqual([
				{ label: 'Speaker 1' },
				{ label: 'Speaker 3', name: 'Cleo' },
				{ label: 'Speaker 2', name: 'Bob' },
			]);
		});

		it('keeps the first-turn offsets of the entries it stores', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [
				{
					label: 'Speaker 1',
					name: 'Alex',
					firstStart: 3,
					firstEnd: 9,
				},
			]);
			expect((await store.getTranscript('rec.wav')).speakers).toEqual([
				{
					label: 'Speaker 1',
					name: 'Alex',
					firstStart: 3,
					firstEnd: 9,
				},
			]);
		});
	});

	describe('addSpeakers', () => {
		it('appends speakers after the stored roster and leaves it as stored', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [
				{ label: 'Speaker 1', name: 'Alex' },
				{ label: 'Speaker 2', name: 'Bob' },
			]);

			await store.addSpeakers('rec.wav', [
				{ label: 'Speaker 3', firstStart: 6, firstEnd: 11 },
			]);

			expect((await store.getTranscript('rec.wav')).speakers).toEqual([
				{ label: 'Speaker 1', name: 'Alex' },
				{ label: 'Speaker 2', name: 'Bob' },
				{ label: 'Speaker 3', firstStart: 6, firstEnd: 11 },
			]);
		});

		it('never replaces a stored speaker that has the same label', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [
				{ label: 'Speaker 1', name: 'Alex' },
			]);

			await store.addSpeakers('rec.wav', [{ label: 'Speaker 1' }]);

			expect((await store.getTranscript('rec.wav')).speakers).toEqual([
				{ label: 'Speaker 1', name: 'Alex' },
			]);
		});
	});

	describe('updateLongestTurns', () => {
		it('replaces the turns of the speakers named and keeps the rest', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			const kept = [{ start: 50, end: 60 }];
			await store.setSpeakers('rec.wav', [
				{ label: 'Speaker 1', longestTurns: [{ start: 0, end: 9 }] },
				{ label: 'Speaker 2', longestTurns: kept },
			]);

			await store.updateLongestTurns(
				'rec.wav',
				() => new Map([['Speaker 1', [{ start: 4, end: 9 }]]]),
			);

			expect((await store.getTranscript('rec.wav')).speakers).toEqual([
				{ label: 'Speaker 1', longestTurns: [{ start: 4, end: 9 }] },
				{ label: 'Speaker 2', longestTurns: kept },
			]);
		});

		it('writes nothing when nobody is listened to elsewhere', async () => {
			const { app } = makeApp();
			const write = jest.spyOn(app.vault.adapter, 'write');

			await new RecordingSidecarStore(app).updateLongestTurns(
				'rec.wav',
				() => new Map(),
			);

			expect(write).not.toHaveBeenCalled();
		});
	});

	describe('participant roster', () => {
		it('merges names into the recording and records their profile', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }], {
				names: ['Alex', 'Bob'],
				profileId: 'profile-1',
			});
			// A second run with another profile ADDS to the roster: the
			// recording accumulates everyone who has been named in it.
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }], {
				names: ['Bob', 'Cleo'],
				profileId: 'profile-2',
			});

			const section = await store.getTranscript('rec.wav');
			expect(section.participants).toEqual(['Alex', 'Bob', 'Cleo']);
			expect(section.participantProfileId).toBe('profile-2');
		});

		it('clears the profile hint when a run picks none, keeping the names', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }], {
				names: ['Alex'],
				profileId: 'profile-1',
			});
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }], {
				names: [],
				profileId: '',
			});

			const section = await store.getTranscript('rec.wav');
			expect(section.participants).toEqual(['Alex']);
			expect(section.participantProfileId).toBeUndefined();
		});

		it('leaves the roster untouched when no update is given', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }], {
				names: ['Alex'],
				profileId: 'profile-1',
			});
			// The undo path re-writes the roster without touching participants.
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);

			const section = await store.getTranscript('rec.wav');
			expect(section.participants).toEqual(['Alex']);
			expect(section.participantProfileId).toBe('profile-1');
		});

		it('commitRename adds the applied names in the same write', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.commitRename(
				'rec.wav',
				[{ label: 'Speaker 1', name: 'Alex' }],
				{ 'Speaker 1': 'Alex' },
				{ names: ['Alex'], profileId: '' },
			);

			const section = await store.getTranscript('rec.wav');
			expect(section.participants).toEqual(['Alex']);
			expect(section.history).toHaveLength(1);
			expect(section.speakers).toEqual([
				{ label: 'Speaker 1', name: 'Alex' },
			]);
		});

		it('keeps a participants-only sidecar on disk', async () => {
			// The names are the user's own data, so they alone are worth a file
			// even after every roster and output record is gone.
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [], {
				names: ['Alex'],
				profileId: '',
			});
			expect(files.has('rec.wav.markers.json')).toBe(true);
			expect((await store.getTranscript('rec.wav')).participants).toEqual(
				['Alex'],
			);
		});
	});

	describe('output records', () => {
		it('upserts note and file outputs by path', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);
			await store.recordNoteOutput('rec.wav', noteOutput('a.md'));
			await store.recordNoteOutput('rec.wav', noteOutput('b.md'));
			await store.recordNoteOutput('rec.wav', noteOutput('a.md'));
			await store.recordFileOutput('rec.wav', {
				path: 'rec.srt',
				format: 'srt',
				writtenAt: 't1',
			});
			await store.recordFileOutput('rec.wav', {
				path: 'rec.srt',
				format: 'srt',
				writtenAt: 't2',
			});

			const section = await store.getTranscript('rec.wav');
			expect(section.noteOutputs.map((o) => o.path)).toEqual([
				'a.md',
				'b.md',
			]);
			expect(section.fileOutputs).toEqual([
				{ path: 'rec.srt', format: 'srt', writtenAt: 't2' },
			]);
		});

		it('remembers the template a note was last structured with', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.recordAppliedTemplate('rec.wav', {
				profileId: 'tpl-1',
				name: 'Lecture',
				appliedAt: 't1',
			});
			await store.recordAppliedTemplate('rec.wav', {
				profileId: 'tpl-2',
				name: 'Interview',
				appliedAt: 't2',
			});

			const reloaded = new RecordingSidecarStore(app);
			expect(
				(await reloaded.getTranscript('rec.wav')).appliedTemplate,
			).toEqual({
				profileId: 'tpl-2',
				name: 'Interview',
				appliedAt: 't2',
			});
		});
	});

	describe('commitRename history', () => {
		it('appends entries and caps the history at ten', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			for (let i = 0; i < 12; i++) {
				await store.commitRename('rec.wav', [], {
					'Speaker 1': `Name ${String(i)}`,
				});
			}
			const history = (await store.getTranscript('rec.wav')).history;
			expect(history).toHaveLength(10);
			expect(history[0]?.names).toEqual({ 'Speaker 1': 'Name 2' });
			expect(history[9]?.names).toEqual({ 'Speaker 1': 'Name 11' });
			expect(history[9]?.at).toEqual(expect.any(String));
		});
	});

	describe('popHistory', () => {
		it('removes only the newest entry, so each undo steps one back', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.commitRename('rec.wav', [], { 'Speaker 1': 'Alex' });
			await store.commitRename('rec.wav', [], { 'Speaker 1': 'Bob' });

			await store.popHistory('rec.wav');
			let history = (await store.getTranscript('rec.wav')).history;
			expect(history.map((entry) => entry.names)).toEqual([
				{ 'Speaker 1': 'Alex' },
			]);

			await store.popHistory('rec.wav');
			history = (await store.getTranscript('rec.wav')).history;
			expect(history).toHaveLength(0);
		});

		it('is a write-free no-op on an empty history', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.popHistory('rec.wav');
			expect(files.size).toBe(0);
		});
	});

	describe('markers', () => {
		it('returns an empty list for recordings without a sidecar', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			expect(await store.getMarkers('missing.wav')).toEqual([]);
		});

		it('persists next to the recording and reloads time-sorted', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('folder/rec.wav', [
				marker('a', 10),
				marker('b', 5),
			]);
			expect(files.has('folder/rec.wav.markers.json')).toBe(true);

			const reloaded = new RecordingSidecarStore(app);
			const markers = await reloaded.getMarkers('folder/rec.wav');
			expect(markers.map((m) => m.id)).toEqual(['b', 'a']);
		});

		it('caches the first read and ignores later on-disk changes', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			// Mutate the file behind the cache; the read must stay cached.
			files.set(
				'rec.wav.markers.json',
				JSON.stringify({ version: 2, markers: [] }),
			);
			expect(
				(await store.getMarkers('rec.wav')).map((m) => m.id),
			).toEqual(['a']);
		});
	});

	describe('file lifecycle', () => {
		it('keeps the file while the transcript section still holds data', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);

			await store.setMarkers('rec.wav', []);
			expect(files.has('rec.wav.markers.json')).toBe(true);
		});

		it('removes the file when a markers-only sidecar is emptied', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			await store.setMarkers('rec.wav', []);
			expect(files.has('rec.wav.markers.json')).toBe(false);
		});

		it('keeps the file for transcript data alone (no markers)', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.recordFileOutput('rec.wav', {
				path: 'rec.srt',
				format: 'srt',
				writtenAt: 't',
			});
			await store.setMarkers('rec.wav', []);
			expect(files.has('rec.wav.markers.json')).toBe(true);
		});

		it('moves the sidecar with the recording on rename', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [
				{ label: 'Speaker 1', name: 'Alex' },
			]);
			await store.handleRename('rec.wav', 'renamed.wav');
			expect(files.has('rec.wav.markers.json')).toBe(false);
			expect(files.has('renamed.wav.markers.json')).toBe(true);
			expect((await store.getTranscript('renamed.wav')).speakers).toEqual(
				[{ label: 'Speaker 1', name: 'Alex' }],
			);
		});

		// The recording went wherever the user's "Deleted files" preference
		// sends it, and its sidecar has to go to the same place: a recording
		// restored from the trash without it comes back with no markers and
		// no speaker names.
		it('sends the sidecar to the trash when the recording is deleted', async () => {
			const { app, files, trash } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);
			const stored = files.get('rec.wav.markers.json');

			await store.handleDelete('rec.wav');

			expect(files.has('rec.wav.markers.json')).toBe(false);
			expect(trash.get('rec.wav.markers.json')).toBe(stored);
		});

		it('rename and delete are no-ops when no sidecar exists', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.handleRename('a.wav', 'b.wav');
			await store.handleDelete('a.wav');
			expect(files.size).toBe(0);
		});
	});

	// The store mirrors what the vault does to the recording. When the vault
	// refuses the mirroring move or delete, the recording is already renamed
	// or gone: the sidecar mismatch is logged, never thrown at the caller in
	// the middle of a file operation they did not start.
	describe('a vault that refuses the mirroring operation', () => {
		it('reports a sidecar it could not move', async () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation();
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);
			jest.mocked(app.vault.rename).mockRejectedValueOnce(
				new Error('the vault is read-only'),
			);

			await expect(
				store.handleRename('rec.wav', 'renamed.wav'),
			).resolves.toBeUndefined();

			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining('Failed to move sidecar'),
				expect.any(Error),
			);
		});

		it('reports a sidecar it could not delete', async () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation();
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);
			jest.mocked(app.fileManager.trashFile).mockRejectedValueOnce(
				new Error('the vault is read-only'),
			);

			await expect(
				store.handleDelete('rec.wav'),
			).resolves.toBeUndefined();

			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining('Failed to delete sidecar'),
				expect.any(Error),
			);
		});

		// A corrupt sidecar is remembered so its recording is not written
		// over; the flag has to follow the recording when it is renamed, or
		// the new path starts writing over the file that failed to parse.
		it('carries the corrupt flag to the new path on a rename', async () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation();
			const { app, files } = makeApp();
			files.set('rec.wav.markers.json', '{not json');
			const store = new RecordingSidecarStore(app);
			await store.getMarkers('rec.wav');

			await store.handleRename('rec.wav', 'renamed.wav');

			// The rename moved the unreadable file; the store still refuses to
			// write over it under its new name, and says why.
			await expect(
				store.setMarkers('renamed.wav', [marker('a', 1)]),
			).rejects.toThrow(/could not be read/);
			expect(files.get('renamed.wav.markers.json')).toBe('{not json');
			expect(warn).toHaveBeenCalled();
		});
	});

	/** A store that has saved one marker of `rec.wav`. */
	async function storedMarker(): Promise<
		ReturnType<typeof makeApp> & { store: RecordingSidecarStore }
	> {
		const made = makeApp();
		const store = new RecordingSidecarStore(made.app);
		await store.setMarkers('rec.wav', [marker('a', 1)]);

		return { ...made, store };
	}

	describe('a trash that refuses the sidecar', () => {
		beforeEach(() => {
			jest.spyOn(console, 'warn').mockImplementation();
		});

		it('tells the user the sidecar of a deleted recording stayed', async () => {
			const { app, files, store } = await storedMarker();
			refuseTrash(app);

			await store.handleDelete('rec.wav');

			expect(noticeMessages()).toEqual([
				'rec.wav was deleted, but its markers and transcript data were not: rec.wav.markers.json could not be moved to the trash and is still in the vault.',
			]);
			expect(files.has('rec.wav.markers.json')).toBe(true);
		});

		// Sync removes both files at once, and the vault reports them one by
		// one: the index lists the sidecar the disk has already lost.
		it('says nothing about a sidecar that is gone from the disk already', async () => {
			const { app, store } = await storedMarker();
			refuseTrash(app);
			jest.spyOn(app.vault.adapter, 'exists').mockResolvedValue(false);

			await store.handleDelete('rec.wav');

			expect(app.fileManager.trashFile).not.toHaveBeenCalled();
			expect(noticeMessages()).toEqual([]);
		});

		it('moves the sidecar over an orphan that is gone from the disk already', async () => {
			const { app, files } = makeApp();
			files.set('renamed.wav.markers.json', storedSidecar([]));
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			const stored = rawSidecar(files);
			loseFromDisk(app, files, 'renamed.wav.markers.json');

			await store.handleRename('rec.wav', 'renamed.wav');

			expect([...files.keys()]).toEqual(['renamed.wav.markers.json']);
			expect(rawSidecar(files, 'renamed.wav.markers.json')).toEqual(
				stored,
			);
			expect(noticeMessages()).toEqual([]);
		});

		it('does not write back an emptied sidecar that is gone from the disk already', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			loseFromDisk(app, files, 'rec.wav.markers.json');

			await store.setMarkers('rec.wav', []);

			expect(files.size).toBe(0);
			expect(noticeMessages()).toEqual([]);
		});

		it('keeps an orphan it cannot trash apart from the renamed recording', async () => {
			const { app, files } = makeApp();
			const orphan = storedSidecar([marker('orphan', 5)]);
			files.set('renamed.wav.markers.json', orphan);
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			refuseTrash(app);

			await store.handleRename('rec.wav', 'renamed.wav');
			await store.setSpeakers('renamed.wav', [{ label: 'Speaker 1' }]);

			expect(noticeMessages()).toEqual([
				'The leftover sidecar renamed.wav.markers.json could not be moved to the trash and was kept as renamed.wav.markers.json.orphan.',
			]);
			expect(files.get('renamed.wav.markers.json.orphan')).toBe(orphan);
			expect(files.has('rec.wav.markers.json')).toBe(false);
			await expect(
				new RecordingSidecarStore(app).getMarkers('renamed.wav'),
			).resolves.toEqual([marker('a', 1)]);
		});

		it('tells the user where the data stayed when the orphan will not move at all', async () => {
			const { app, files } = makeApp();
			files.set('renamed.wav.markers.json', storedSidecar([]));
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			refuseTrash(app);
			jest.mocked(app.vault.rename).mockRejectedValueOnce(
				new Error('EBUSY'),
			);

			await store.handleRename('rec.wav', 'renamed.wav');

			expect(noticeMessages()).toEqual([
				'The markers and transcript data of renamed.wav stayed in rec.wav.markers.json: EBUSY',
			]);
			expect(files.has('rec.wav.markers.json')).toBe(true);
		});

		// What the user cleared must not come back on the next start.
		it('empties the file of a cleared document where it is', async () => {
			const { app, files, store } = await storedMarker();
			refuseTrash(app);

			await store.setMarkers('rec.wav', []);

			expect(files.has('rec.wav.markers.json')).toBe(true);
			await expect(
				new RecordingSidecarStore(app).getMarkers('rec.wav'),
			).resolves.toEqual([]);

			// Obsidian has said that the file stayed, see tests/smoke/trash.smoke.ts
			expect(noticeMessages()).toEqual([]);
		});

		// The document taken for one with no file behind it would find the
		// file that stayed, take it for one sync had delivered, and bring back
		// what the user cleared along with the next change.
		it('goes on saving into the file that stayed', async () => {
			const { app, files, store } = await storedMarker();
			refuseTrash(app);
			await store.setMarkers('rec.wav', []);

			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);

			expect(rawSidecar(files)).toMatchObject({
				markers: [],
				transcript: { speakers: [{ label: 'Speaker 1' }] },
			});
		});

		it('says once that an emptied file stayed, however often it is emptied', async () => {
			const { app, store } = await storedMarker();
			jest.mocked(app.fileManager.trashFile).mockRejectedValue(
				new Error('EBUSY'),
			);

			await store.setMarkers('rec.wav', []);
			await store.setMarkers('rec.wav', []);

			expect(noticeMessages()).toEqual([
				'The emptied sidecar file rec.wav.markers.json stayed: EBUSY',
			]);
		});
	});

	it('names an emptied file that can be neither trashed nor written', async () => {
		jest.spyOn(console, 'warn').mockImplementation();
		const { app, store } = await storedMarker();
		jest.mocked(app.fileManager.trashFile).mockRejectedValue(
			new Error('EBUSY'),
		);
		jest.mocked(app.vault.modify).mockRejectedValue(new Error('EBUSY'));

		await store.setMarkers('rec.wav', []);

		expect(noticeMessages()).toEqual([
			expect.stringContaining('rec.wav.markers.json stayed'),
		]);
	});

	describe('a failure inside the write chain', () => {
		// The chain is shared by every recording, so one failed write must
		// not poison the writes queued behind it for other files.
		it('keeps serving later writes after one failed', async () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation();
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			jest.mocked(app.vault.create).mockRejectedValueOnce(
				new Error('the disk is full'),
			);

			await store.setMarkers('first.wav', [marker('a', 1)]);
			await store.setMarkers('second.wav', [marker('b', 2)]);

			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining(
					'Failed to write sidecar for first.wav',
				),
				expect.any(Error),
			);
			expect(files.has('second.wav.markers.json')).toBe(true);
		});
	});

	describe('clearCache', () => {
		// Teardown must not leave a corrupt flag behind: the next load starts
		// from the file on disk, which the user may have fixed by hand.
		it('forgets both the cached documents and the corrupt flags', async () => {
			jest.spyOn(console, 'warn').mockImplementation();
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			files.set('rec.wav.markers.json', '{not json');
			await store.getMarkers('rec.wav');

			store.clearCache();
			files.set(
				'rec.wav.markers.json',
				JSON.stringify({
					version: 2,
					markers: [
						{ id: 'a', time: 1, label: 'a', kind: 'bookmark' },
					],
				}),
			);

			expect(await store.getMarkers('rec.wav')).toHaveLength(1);
		});
	});

	describe('rename/delete racing queued mutations', () => {
		it('carries a mutation queued before the rename into the new path', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);

			// The mutation is queued first, the rename right behind it - the
			// interleaving of a rename event landing while a write is pending.
			const mutation = store.commitRename('rec.wav', [], {
				'Speaker 1': 'Alex',
			});
			const rename = store.handleRename('rec.wav', 'renamed.wav');
			await Promise.all([mutation, rename]);

			expect(files.has('rec.wav.markers.json')).toBe(false);
			expect(files.has('renamed.wav.markers.json')).toBe(true);
			// The new path serves the post-mutation document, not a stale copy.
			const section = await store.getTranscript('renamed.wav');
			expect(section.history.map((entry) => entry.names)).toEqual([
				{ 'Speaker 1': 'Alex' },
			]);
			// No zombie document lingers under the old path.
			expect((await store.getTranscript('rec.wav')).history).toHaveLength(
				0,
			);
		});

		it('does not resurrect a document from a mutation queued before the delete', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);

			const mutation = store.commitRename('rec.wav', [], {
				'Speaker 1': 'Alex',
			});
			const removal = store.handleDelete('rec.wav');
			await Promise.all([mutation, removal]);

			expect(files.has('rec.wav.markers.json')).toBe(false);
			// A recording re-created at this path starts from a clean slate.
			expect((await store.getTranscript('rec.wav')).history).toHaveLength(
				0,
			);
		});
	});

	describe('handleOutputRename', () => {
		it('updates the recorded paths in a cached sidecar', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.recordNoteOutput('rec.wav', noteOutput('meeting.md'));
			await store.recordFileOutput('rec.wav', {
				path: 'rec.srt',
				format: 'srt',
				writtenAt: 't',
			});

			await store.handleOutputRename('meeting.md', 'archive/meeting.md');
			await store.handleOutputRename('rec.srt', 'rec-renamed.srt');

			const section = await store.getTranscript('rec.wav');
			expect(section.noteOutputs.map((o) => o.path)).toEqual([
				'archive/meeting.md',
			]);
			expect(section.fileOutputs.map((o) => o.path)).toEqual([
				'rec-renamed.srt',
			]);
		});

		it('updates an on-disk sidecar that was never loaded into the cache', async () => {
			const { app, files } = makeApp();
			const seed = new RecordingSidecarStore(app);
			await seed.recordNoteOutput('rec.wav', noteOutput('meeting.md'));

			// A fresh store (plugin restart) has nothing cached; the rename
			// must still find the sidecar on disk and update it.
			const store = new RecordingSidecarStore(app);
			await store.handleOutputRename('meeting.md', 'moved.md');

			expect(files.get('rec.wav.markers.json')).toContain('"moved.md"');
			const section = await store.getTranscript('rec.wav');
			expect(section.noteOutputs.map((o) => o.path)).toEqual([
				'moved.md',
			]);
		});

		it('leaves the other outputs of the recording where they are', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.recordNoteOutput('rec.wav', noteOutput('a.md'));
			await store.recordNoteOutput('rec.wav', noteOutput('b.md'));

			await store.handleOutputRename('a.md', 'moved.md');

			const { noteOutputs } = await store.getTranscript('rec.wav');
			expect(noteOutputs.map(({ path }) => path)).toEqual([
				'moved.md',
				'b.md',
			]);
		});

		it('drops the stale entry when the new path is already recorded', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.recordNoteOutput('rec.wav', noteOutput('a.md'));
			await store.recordNoteOutput('rec.wav', noteOutput('b.md'));

			await store.handleOutputRename('a.md', 'b.md');

			const section = await store.getTranscript('rec.wav');
			expect(section.noteOutputs.map((o) => o.path)).toEqual(['b.md']);
		});

		it('ignores sidecar files and unrelated paths', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.recordNoteOutput('rec.wav', noteOutput('meeting.md'));
			const before = files.get('rec.wav.markers.json');

			// Sidecar renames follow their recording through handleRename.
			await store.handleOutputRename(
				'rec.wav.markers.json',
				'x.markers.json',
			);
			// A rename of a path no sidecar records must not rewrite anything.
			await store.handleOutputRename('unrelated.md', 'elsewhere.md');

			expect(files.get('rec.wav.markers.json')).toBe(before);
		});
	});

	describe('snapshot isolation', () => {
		it('hands out marker snapshots the caller cannot mutate the cache through', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);

			const leaked = await store.getMarkers('rec.wav');
			leaked.push(marker('evil', 99));
			at(leaked, 0).label = 'tampered';

			const clean = await store.getMarkers('rec.wav');
			expect(clean).toEqual([marker('a', 1)]);
		});

		it('hands out transcript snapshots the caller cannot mutate the cache through', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [
				{ label: 'Speaker 1', name: 'Alex' },
			]);

			const leaked = await store.getTranscript('rec.wav');
			at(leaked.speakers, 0).name = 'tampered';
			leaked.speakers.push({ label: 'Injected' });

			const clean = await store.getTranscript('rec.wav');
			expect(clean.speakers).toEqual([
				{ label: 'Speaker 1', name: 'Alex' },
			]);
		});

		it('copies its inputs, so later caller-side mutation changes nothing', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			const output = noteOutput('a.md');
			await store.recordNoteOutput('rec.wav', output);
			output.path = 'tampered.md';
			output.templates.speakerFormat = 'tampered';

			const section = await store.getTranscript('rec.wav');
			expect(section.noteOutputs[0]?.path).toBe('a.md');
			expect(section.noteOutputs[0]?.templates.speakerFormat).toBe(
				'**{speaker}**',
			);
		});
	});

	describe('updateMarkers', () => {
		it('merges concurrent updates instead of losing one', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			// The classic lost-update interleaving: both writers start from the
			// same state; with get-merge-set one append would vanish.
			await Promise.all([
				store.updateMarkers('rec.wav', (existing) => [
					...existing,
					marker('a', 1),
				]),
				store.updateMarkers('rec.wav', (existing) => [
					...existing,
					marker('b', 2),
				]),
			]);
			const markers = await store.getMarkers('rec.wav');
			expect(markers.map((m) => m.id).sort()).toEqual(['a', 'b']);
		});

		it('returns the merged snapshot the update produced', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			const result = await store.updateMarkers('rec.wav', (existing) => [
				...existing,
				marker('b', 2),
			]);
			expect(result.map((m) => m.id)).toEqual(['a', 'b']);
		});
	});

	describe('corrupt sidecar protection', () => {
		it('flags the path corrupt and refuses to overwrite the file', async () => {
			const { app, files } = makeApp();
			files.set('rec.wav.markers.json', 'not json');
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const store = new RecordingSidecarStore(app);

			expect(await store.getMarkers('rec.wav')).toEqual([]);
			expect(store.isSidecarCorrupt('rec.wav')).toBe(true);
			expect(store.isSidecarCorrupt('other.wav')).toBe(false);

			// The write is refused loudly: the caller gets a rejection (so it
			// can never present unsaved state as saved) and the possibly
			// intact file survives.
			await expect(
				store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]),
			).rejects.toThrow('could not be read');
			await expect(
				store.updateMarkers('rec.wav', (existing) => [
					...existing,
					marker('a', 1),
				]),
			).rejects.toThrow('could not be read');
			expect(files.get('rec.wav.markers.json')).toBe('not json');
		});

		it('recovers once the file is readable again', async () => {
			const { app, files } = makeApp();
			files.set('rec.wav.markers.json', 'not json');
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const store = new RecordingSidecarStore(app);
			await store.getMarkers('rec.wav');
			expect(store.isSidecarCorrupt('rec.wav')).toBe(true);

			// The user restored the file; nothing was cached for the corrupt
			// path, so the next read sees the fix and lifts the write block.
			files.set(
				'rec.wav.markers.json',
				JSON.stringify({ version: 2, markers: [marker('a', 1)] }),
			);
			expect(await store.getMarkers('rec.wav')).toEqual([marker('a', 1)]);
			expect(store.isSidecarCorrupt('rec.wav')).toBe(false);

			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);
			expect(files.get('rec.wav.markers.json')).toContain('Speaker 1');
		});
	});

	describe('commitRename atomicity', () => {
		it('persists the roster and the history entry in one write', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);

			await store.commitRename(
				'rec.wav',
				[{ label: 'Speaker 1', name: 'Alex' }],
				{ 'Speaker 1': 'Alex' },
			);

			// One mutation, one file write: a failure can never persist the
			// roster without its history entry or vice versa.
			expect(app.vault.create).toHaveBeenCalledTimes(1);
			expect(app.vault.modify).not.toHaveBeenCalled();
			const written = rawSidecar(files);
			const transcript = written.transcript as {
				speakers: unknown;
				history: { names: unknown }[];
			};
			expect(transcript.speakers).toEqual([
				{ label: 'Speaker 1', name: 'Alex' },
			]);
			expect(transcript.history.map((entry) => entry.names)).toEqual([
				{ 'Speaker 1': 'Alex' },
			]);
		});
	});

	describe('corrupt-flag/cache invariant', () => {
		it('adopts a concurrently cached document instead of flagging corrupt', async () => {
			// Interleave two real loads: the first read resolves fine, the
			// second read (started before the first cached) throws. The
			// failing load must return the winner's document, not flag.
			const { app, files } = makeApp();
			files.set('rec.wav.markers.json', '');
			const reads: Array<() => void> = [];
			let calls = 0;
			jest.mocked(app.vault.cachedRead).mockImplementation(
				() =>
					new Promise<string>((resolve, reject) => {
						const index = calls++;
						reads.push(() => {
							if (index === 1) {
								reject(new Error('transient I/O'));
							} else {
								resolve(
									JSON.stringify({
										version: 2,
										markers: [marker('a', 1)],
									}),
								);
							}
						});
					}),
			);
			const store = new RecordingSidecarStore(app);

			const loadA = store.getMarkers('rec.wav');
			const loadB = store.getMarkers('rec.wav');
			// Drain microtasks until both loads sit inside their read().
			await drainPromises();
			expect(reads).toHaveLength(2);

			// A resolves first and caches; B then fails its read.
			reads[0]?.();
			await loadA;
			reads[1]?.();
			const fromB = await loadB;

			expect(fromB.map((m) => m.id)).toEqual(['a']);
			expect(store.isSidecarCorrupt('rec.wav')).toBe(false);
			// Writes keep working - nothing froze.
			await store.setMarkers('rec.wav', [marker('b', 2)]);
			expect(
				(await store.getMarkers('rec.wav')).map((m) => m.id),
			).toEqual(['b']);
		});

		it('does not strand the corrupt flag on a renamed path holding a cached document', async () => {
			// The recording is cached valid, its file corrupts on disk, a
			// mutation is queued, then the rename lands. The queued
			// mutation's load of the old path fails and flags it; the rename
			// task's second cache move must not carry that flag onto the new
			// path, which holds the valid cached document.
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);

			// Corrupt the file on disk behind the cache.
			files.set('rec.wav.markers.json', 'not json');
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);

			// moveCacheEntry (sync, inside handleRename) relocates the cache
			// before the queued mutation runs; the mutation then re-reads the
			// old path from disk and fails.
			const rename = store.handleRename('rec.wav', 'renamed.wav');
			const mutation = store
				.setSpeakers('rec.wav', [{ label: 'Speaker 2' }])
				.catch(() => undefined);
			await Promise.all([rename, mutation]);

			expect(store.isSidecarCorrupt('renamed.wav')).toBe(false);
			// The renamed recording accepts writes; nothing is frozen.
			await store.setSpeakers('renamed.wav', [
				{ label: 'Speaker 1', name: 'Alex' },
			]);
			expect(
				(await store.getTranscript('renamed.wav')).speakers[0]?.name,
			).toBe('Alex');
		});

		it('clears a corrupt flag re-added by a mutation racing a delete', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]);
			files.set('rec.wav.markers.json', 'not json');
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);

			const removal = store.handleDelete('rec.wav');
			const mutation = store
				.setSpeakers('rec.wav', [{ label: 'Speaker 2' }])
				.catch(() => undefined);
			await Promise.all([removal, mutation]);

			// The queued task purges the flag the racing mutation re-added,
			// so a recording re-created at this path starts clean.
			expect(store.isSidecarCorrupt('rec.wav')).toBe(false);
		});
	});

	describe('provenance emptiness', () => {
		it('deletes a sidecar whose only remaining data is provenance', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			await store.recordProvenance('rec.wav', {
				language: 'en',
				createdAt: 't',
			});
			expect(files.has('rec.wav.markers.json')).toBe(true);

			// Deleting the last marker leaves only provenance, which
			// describes nothing once every substantive list is empty - the
			// file must go instead of lingering forever after a
			// transcription.
			await store.setMarkers('rec.wav', []);
			expect(files.has('rec.wav.markers.json')).toBe(false);
		});
	});

	describe('output-rename scan bounds', () => {
		it('never touches the disk for a rename that cannot be a recorded output', async () => {
			const { app, files } = makeApp();
			const seed = new RecordingSidecarStore(app);
			await seed.recordNoteOutput('rec.wav', noteOutput('meeting.md'));

			const store = new RecordingSidecarStore(app);
			const readSpy = jest.spyOn(app.vault, 'cachedRead');
			await store.handleOutputRename('photo.png', 'photo2.png');
			await store.handleOutputRename('doc.pdf', 'doc2.pdf');

			expect(readSpy).not.toHaveBeenCalled();
			expect(files.get('rec.wav.markers.json')).toContain('meeting.md');
		});

		it('reads each on-disk sidecar at most once across repeated renames', async () => {
			const { app } = makeApp();
			const seed = new RecordingSidecarStore(app);
			await seed.recordNoteOutput('rec.wav', noteOutput('a.md'));
			await seed.recordNoteOutput('other.wav', noteOutput('b.md'));

			const store = new RecordingSidecarStore(app);
			const readSpy = jest.spyOn(app.vault, 'cachedRead');
			await store.handleOutputRename('a.md', 'a2.md');
			const readsAfterFirst = readSpy.mock.calls.length;
			expect(readsAfterFirst).toBeGreaterThan(0);

			// The first scan cached every sidecar it parsed; later renames
			// resolve from the cache without re-reading the vault.
			await store.handleOutputRename('b.md', 'b2.md');
			await store.handleOutputRename('a2.md', 'a3.md');
			expect(readSpy.mock.calls).toHaveLength(readsAfterFirst);
		});
	});

	describe('degradation and concurrency', () => {
		it('starts empty when the sidecar is corrupt', async () => {
			const { app, files } = makeApp();
			files.set('rec.wav.markers.json', 'not json');
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const store = new RecordingSidecarStore(app);
			expect(await store.getMarkers('rec.wav')).toEqual([]);
			expect((await store.getTranscript('rec.wav')).speakers).toEqual([]);
		});

		it('does not throw when the vault write fails', async () => {
			const { app } = makeApp();
			jest.mocked(app.vault.create).mockRejectedValue(
				new Error('disk full'),
			);
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const store = new RecordingSidecarStore(app);
			await expect(
				store.setSpeakers('rec.wav', [{ label: 'Speaker 1' }]),
			).resolves.toBeUndefined();
		});

		it('serializes concurrent writes to both sections without losing either', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await Promise.all([
				store.setMarkers('rec.wav', [marker('a', 1)]),
				store.setSpeakers('rec.wav', [
					{ label: 'Speaker 1', name: 'Alex' },
				]),
				store.recordNoteOutput('rec.wav', noteOutput('a.md')),
				store.commitRename('rec.wav', [], { 'Speaker 1': 'Alex' }),
			]);

			const reloaded = new RecordingSidecarStore(app);
			expect(await reloaded.getMarkers('rec.wav')).toEqual([
				marker('a', 1),
			]);
			const section = await reloaded.getTranscript('rec.wav');
			expect(section.speakers).toEqual([
				{ label: 'Speaker 1', name: 'Alex' },
			]);
			expect(section.noteOutputs).toHaveLength(1);
			expect(section.history).toHaveLength(1);
		});
	});
	describe('the remembered playback position', () => {
		const AT = '2026-08-28T10:00:00.000Z';

		it('reports no position for a recording that has no sidecar', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);

			expect(await store.getPlayback('missing.wav')).toBeNull();
		});

		it('persists the position and reads it back from disk', async () => {
			const { app, files } = makeApp();
			await new RecordingSidecarStore(app).setPlayback('rec.wav', {
				position: 842,
				updatedAt: AT,
			});
			expect(files.has('rec.wav.markers.json')).toBe(true);

			const reloaded = new RecordingSidecarStore(app);
			expect(await reloaded.getPlayback('rec.wav')).toEqual({
				position: 842,
				updatedAt: AT,
			});
		});

		it('hands out a copy, so a caller cannot edit the stored position', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setPlayback('rec.wav', {
				position: 842,
				updatedAt: AT,
			});

			const first = await store.getPlayback('rec.wav');
			expect(first).not.toBeNull();
			if (first) {
				first.position = 1;
			}

			expect((await store.getPlayback('rec.wav'))?.position).toBe(842);
		});

		it('leaves the markers alone when the position changes', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 10)]);

			await store.setPlayback('rec.wav', {
				position: 842,
				updatedAt: AT,
			});

			const raw = rawSidecar(files);
			expect(raw.playback).toEqual({ position: 842, updatedAt: AT });
			expect(raw.markers).toEqual([marker('a', 10)]);
		});

		it('rewrites nothing when the position has not moved', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setPlayback('rec.wav', {
				position: 842,
				updatedAt: AT,
			});
			files.delete('rec.wav.markers.json');

			await store.setPlayback('rec.wav', {
				position: 842,
				updatedAt: '2026-08-28T11:00:00.000Z',
			});

			// The write was skipped, so the file the test removed stays gone
			expect(files.has('rec.wav.markers.json')).toBe(false);
		});

		it('deletes the file when clearing the only thing in it', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setPlayback('rec.wav', {
				position: 842,
				updatedAt: AT,
			});

			await store.setPlayback('rec.wav', null);

			expect(files.has('rec.wav.markers.json')).toBe(false);
			expect(await store.getPlayback('rec.wav')).toBeNull();
		});

		it('keeps the file when clearing a position beside markers', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 10)]);
			await store.setPlayback('rec.wav', {
				position: 842,
				updatedAt: AT,
			});

			await store.setPlayback('rec.wav', null);

			expect(files.has('rec.wav.markers.json')).toBe(true);
			expect('playback' in rawSidecar(files)).toBe(false);
		});

		it('writes nothing when clearing a position that was never stored', async () => {
			const { app, files } = makeApp();

			await new RecordingSidecarStore(app).setPlayback('rec.wav', null);

			expect(files.has('rec.wav.markers.json')).toBe(false);
		});
	});
	describe('scanning the vault', () => {
		it('returns every recording that has a sidecar, with its document', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('a.wav', [marker('m1', 10)]);
			await store.setMarkers('folder/b.wav', [marker('m2', 20)]);

			const scanned = await new RecordingSidecarStore(
				app,
			).allRecordings();

			expect(
				scanned
					.map((entry) => entry.path)
					.sort((x, y) => x.localeCompare(y)),
			).toEqual(['a.wav', 'folder/b.wav']);
			expect(
				scanned.flatMap((entry) =>
					entry.sidecar.markers.map((m) => m.id),
				),
			).toEqual(expect.arrayContaining(['m1', 'm2']));
		});

		it('reads each sidecar once, so a second scan touches no disk', async () => {
			const { app } = makeApp();
			await new RecordingSidecarStore(app).setMarkers('a.wav', [
				marker('m1', 10),
			]);
			const store = new RecordingSidecarStore(app);
			const reads = jest.spyOn(app.vault, 'cachedRead');

			await store.allRecordings();
			const afterFirst = reads.mock.calls.length;
			await store.allRecordings();

			expect(afterFirst).toBe(1);
			expect(reads).toHaveBeenCalledTimes(1);
			reads.mockRestore();
		});

		it('finds nothing in a vault with no sidecars', async () => {
			const { app } = makeApp();

			expect(
				await new RecordingSidecarStore(app).allRecordings(),
			).toEqual([]);
		});

		it('survives one sidecar that cannot be read', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('good.wav', [marker('m1', 10)]);
			files.set('broken.wav.markers.json', '{ not json');
			const warn = jest.spyOn(console, 'warn').mockImplementation(() => {
				// The surviving entry is the assertion.
			});

			const scanned = await new RecordingSidecarStore(
				app,
			).allRecordings();

			expect(scanned).toHaveLength(2);
			expect(
				scanned.find((entry) => entry.path === 'good.wav')?.sidecar
					.markers,
			).toHaveLength(1);
			expect(
				scanned.find((entry) => entry.path === 'broken.wav')?.sidecar
					.markers,
			).toEqual([]);
			warn.mockRestore();
		});
	});
	describe('the parts a run could not transcribe', () => {
		const PART = {
			label: '0:30-2:00',
			message: 'rate limited',
			startSeconds: 30,
			endSeconds: 120,
		};

		it('reports nothing for a recording that was never transcribed', async () => {
			const { app } = makeApp();

			expect(
				await new RecordingSidecarStore(app).getFailedParts('rec.wav'),
			).toBeNull();
		});

		it('persists the parts and reads them back from disk', async () => {
			const { app } = makeApp();
			await new RecordingSidecarStore(app).setFailedParts('rec.wav', [
				PART,
			]);

			const reloaded = await new RecordingSidecarStore(
				app,
			).getFailedParts('rec.wav');

			expect(reloaded?.parts).toEqual([PART]);
			expect(reloaded?.recordedAt).toEqual(expect.any(String));
		});

		it('hands out a copy, so a caller cannot edit what is stored', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setFailedParts('rec.wav', [PART]);

			const first = await store.getFailedParts('rec.wav');
			const part = first?.parts[0];
			if (part) {
				part.startSeconds = 1;
			}

			expect(
				(await store.getFailedParts('rec.wav'))?.parts[0]?.startSeconds,
			).toBe(30);
		});

		it('clears the record when a later run comes back whole', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setFailedParts('rec.wav', [PART]);

			await store.setFailedParts('rec.wav', []);

			expect(await store.getFailedParts('rec.wav')).toBeNull();
			// Nothing else was in the file, so it goes away with the record
			expect(files.has('rec.wav.markers.json')).toBe(false);
		});

		it('leaves the markers alone when the record changes', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 10)]);

			await store.setFailedParts('rec.wav', [PART]);

			expect(rawSidecar(files).markers).toEqual([marker('a', 10)]);
			expect(await store.getMarkers('rec.wav')).toHaveLength(1);
		});

		it('writes nothing when clearing a record that was never written', async () => {
			const { app, files } = makeApp();

			await new RecordingSidecarStore(app).setFailedParts('rec.wav', []);

			expect(files.has('rec.wav.markers.json')).toBe(false);
		});
	});

	describe('the vault the sidecar lives in', () => {
		it('moves the file the vault knows instead of writing a copy', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			const written = defined(
				app.vault.getFileByPath('rec.wav.markers.json'),
				'the written sidecar',
			);

			await store.handleRename('rec.wav', 'renamed.wav');

			expect(app.vault.getFileByPath('renamed.wav.markers.json')).toBe(
				written,
			);
		});

		// The recording did not exist under its new name until now, so a
		// sidecar already there is an orphan. It must neither block the move
		// nor be served in place of the recording's own document - the vault
		// scan had read and cached it - and it stays recoverable.
		it('trashes an orphan where the renamed recording sidecar goes', async () => {
			const { app, files, trash } = makeApp();
			files.set(
				'renamed.wav.markers.json',
				storedSidecar([marker('orphan', 5)]),
			);
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			await store.getMarkers('renamed.wav');

			await store.handleRename('rec.wav', 'renamed.wav');

			expect(await store.getMarkers('renamed.wav')).toEqual([
				marker('a', 1),
			]);
			expect(
				rawSidecar(files, 'renamed.wav.markers.json').markers,
			).toEqual([marker('a', 1)]);
			expect(trash.has('renamed.wav.markers.json')).toBe(true);
		});

		it('renames in place when only the case of the name changed', async () => {
			const { app, files, trash } = makeApp();
			files.set('Rec.wav.markers.json', storedSidecar([marker('a', 1)]));
			const exact = defined(
				jest.mocked(app.vault.getFileByPath).getMockImplementation(),
				'the fake lookup',
			);
			// A case-insensitive file system answers for any spelling of the
			// name, so the old and the new path name the same file.
			jest.mocked(app.vault.getFileByPath).mockImplementation(
				(path: string) => {
					const stored = [...files.keys()].find(
						(key) => key.toLowerCase() === path.toLowerCase(),
					);
					return stored === undefined ? null : exact(stored);
				},
			);
			const store = new RecordingSidecarStore(app);

			await store.handleRename('Rec.wav', 'rec.wav');

			expect(trash.size).toBe(0);
			expect(files.get('rec.wav.markers.json')).toContain('"id":"a"');
		});

		it('serves the moved sidecar, not a document read while the move waited its turn', async () => {
			const { app, files } = makeApp();
			files.set('rec.wav.markers.json', storedSidecar([marker('a', 1)]));
			const store = new RecordingSidecarStore(app);
			let release = (): void => undefined;
			const gate = new Promise<void>((resolve) => {
				release = resolve;
			});
			jest.mocked(app.vault.create).mockImplementationOnce(() =>
				gate.then(() => createFile('other.wav.markers.json')),
			);
			const busy = store.setMarkers('other.wav', [marker('b', 2)]);
			const rename = store.handleRename('rec.wav', 'renamed.wav');
			// Read while the rename waits behind the write: the file has not
			// reached the new path yet, so the read has to wait for the move
			// rather than cache the nothing it would find there now.
			const early = store.getMarkers('renamed.wav');

			release();
			await Promise.all([busy, rename]);

			expect(await early).toEqual([marker('a', 1)]);
			expect(await store.getMarkers('renamed.wav')).toEqual([
				marker('a', 1),
			]);
		});

		it('creates the file on the first write and modifies that file afterwards', async () => {
			const { app } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			const written = app.vault.getFileByPath('rec.wav.markers.json');

			await store.setMarkers('rec.wav', [marker('b', 2)]);

			expect(app.vault.create).toHaveBeenCalledTimes(1);
			expect(app.vault.modify).toHaveBeenCalledWith(
				written,
				expect.stringContaining('"id":"b"'),
			);
		});

		// The file goes where the user's deletion preference sends deleted
		// files, so the last thing cleared from it can still be restored.
		it('sends an emptied sidecar to the trash', async () => {
			const { app, files, trash } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setPlayback('rec.wav', {
				position: 842,
				updatedAt: 't',
			});

			await store.setPlayback('rec.wav', null);

			expect(files.has('rec.wav.markers.json')).toBe(false);
			expect(trash.has('rec.wav.markers.json')).toBe(true);
		});

		it('creates the file again after the emptied one was removed', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.setMarkers('rec.wav', [marker('a', 1)]);
			await store.setMarkers('rec.wav', []);

			await store.setMarkers('rec.wav', [marker('b', 2)]);

			expect(rawSidecar(files).markers).toEqual([marker('b', 2)]);
		});
	});

	// The audio of a recording made on another device usually syncs a moment
	// before its sidecar, so a player can open it, find no sidecar, and save
	// a position before the sidecar lands. Writing the document the store
	// built from nothing would erase the markers made on the other device.
	describe('a sidecar that sync delivers while the store holds none', () => {
		it.each([
			{
				moment: 'after the store found none',
				arrive: async (
					store: RecordingSidecarStore,
					_app: App,
					files: Map<string, string>,
				): Promise<void> => {
					await store.getMarkers('rec.wav');
					files.set(
						'rec.wav.markers.json',
						storedSidecar([marker('phone', 5)]),
					);
				},
			},
			{
				moment: 'between the lookup and the create',
				arrive: (
					_store: RecordingSidecarStore,
					app: App,
					files: Map<string, string>,
				): Promise<void> => {
					jest.mocked(app.vault.create).mockImplementationOnce(
						(path: string) => {
							files.set(
								path,
								storedSidecar([marker('phone', 5)]),
							);
							return Promise.reject(
								new Error('File already exists.'),
							);
						},
					);
					return Promise.resolve();
				},
			},
		])(
			'applies a change to a sidecar that arrived $moment',
			async ({ arrive }) => {
				const { app, files } = makeApp();
				const store = new RecordingSidecarStore(app);
				await arrive(store, app, files);

				await store.updateMarkers('rec.wav', (markers) => [
					...markers,
					marker('desk', 9),
				]);

				expect(rawSidecar(files).markers).toEqual([
					marker('phone', 5),
					marker('desk', 9),
				]);
			},
		);

		it('keeps the speaker names of a sidecar that arrived under a document being emptied', async () => {
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.getMarkers('rec.wav');
			files.set(
				'rec.wav.markers.json',
				storedSidecar(
					[marker('phone', 5)],
					[{ label: 'Speaker 1', name: 'Alex' }],
				),
			);

			await store.setMarkers('rec.wav', []);

			expect(
				(rawSidecar(files).transcript as { speakers: unknown })
					.speakers,
			).toEqual([{ label: 'Speaker 1', name: 'Alex' }]);
		});

		it('refuses to write over a sidecar that arrived unreadable', async () => {
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const { app, files } = makeApp();
			const store = new RecordingSidecarStore(app);
			await store.getMarkers('rec.wav');
			files.set('rec.wav.markers.json', '{"version": 2, "mark');

			await expect(
				store.setMarkers('rec.wav', [marker('a', 1)]),
			).rejects.toThrow('could not be read');

			expect(files.get('rec.wav.markers.json')).toBe(
				'{"version": 2, "mark',
			);
		});

		it('gives up on a sidecar that keeps appearing and vanishing under it', async () => {
			const warn = jest.spyOn(console, 'warn').mockImplementation();
			const { app, files } = makeApp();
			let lookups = 0;
			// Every other lookup finds a file and the next one finds none: a
			// sync loop the store must not chase forever.
			jest.mocked(app.vault.getFileByPath).mockImplementation(
				(path: string) =>
					lookups++ % 2 === 1 ? createFile(path) : null,
			);
			const store = new RecordingSidecarStore(app);

			await store.setMarkers('rec.wav', [marker('a', 1)]);

			expect(files.has('rec.wav.markers.json')).toBe(false);
			expect(warn).toHaveBeenCalledWith(
				expect.stringContaining(
					'Gave up writing the sidecar for rec.wav',
				),
			);
		});
	});

	// Obsidian builds its file index while plugins load, so early in startup
	// a sidecar can exist on disk before the vault lists it. Taking it for
	// absent would hide its markers and let the next write replace it.
	describe('a sidecar the vault index does not list yet', () => {
		/** A store over a vault whose index has not reached the sidecar. */
		function createSut(content: string): {
			store: RecordingSidecarStore;
			app: App;
			files: Map<string, string>;
			unindexed: Set<string>;
		} {
			const { app, files, unindexed } = makeApp();
			files.set('rec.wav.markers.json', content);
			unindexed.add('rec.wav.markers.json');
			return {
				store: new RecordingSidecarStore(app),
				app,
				files,
				unindexed,
			};
		}

		it('is read from the disk', async () => {
			const { store } = createSut(storedSidecar([marker('a', 1)]));

			expect(await store.getMarkers('rec.wav')).toEqual([marker('a', 1)]);
		});

		it('takes a change written through the disk', async () => {
			const { store, files } = createSut(storedSidecar([marker('a', 1)]));

			await store.updateMarkers('rec.wav', (markers) => [
				...markers,
				marker('b', 2),
			]);

			expect(rawSidecar(files).markers).toEqual([
				marker('a', 1),
				marker('b', 2),
			]);
		});

		it('takes a change through the vault once the index catches up', async () => {
			const { store, app, unindexed } = createSut(
				storedSidecar([marker('a', 1)]),
			);
			await store.getMarkers('rec.wav');
			jest.mocked(app.vault.create).mockImplementationOnce(() => {
				unindexed.clear();
				return Promise.reject(new Error('File already exists.'));
			});

			await store.setMarkers('rec.wav', [marker('b', 2)]);

			expect(app.vault.modify).toHaveBeenCalledWith(
				app.vault.getFileByPath('rec.wav.markers.json'),
				expect.stringContaining('"id":"b"'),
			);
		});

		it('is removed from the disk once emptied', async () => {
			const { store, files } = createSut(storedSidecar([marker('a', 1)]));

			await store.setMarkers('rec.wav', []);

			expect(files.has('rec.wav.markers.json')).toBe(false);
		});

		it('is protected from writes when it cannot be read', async () => {
			jest.spyOn(console, 'warn').mockImplementation(() => undefined);
			const { store, files } = createSut('not json');

			await expect(
				store.setMarkers('rec.wav', [marker('a', 1)]),
			).rejects.toThrow('could not be read');

			expect(files.get('rec.wav.markers.json')).toBe('not json');
		});

		// A delete or rename event only arrives for a recording the vault
		// has indexed. A sidecar it does not list at that moment is already
		// on the move with its folder, and racing that move through the
		// disk could only lose it.
		it('is left where it is when the recording is deleted', async () => {
			const { store, files } = createSut(storedSidecar([marker('a', 1)]));

			await store.handleDelete('rec.wav');

			expect(files.has('rec.wav.markers.json')).toBe(true);
		});

		it('is left where it is when the recording is renamed', async () => {
			const { store, files } = createSut(storedSidecar([marker('a', 1)]));

			await store.handleRename('rec.wav', 'renamed.wav');

			expect([...files.keys()]).toEqual(['rec.wav.markers.json']);
		});
	});
});

describe('telling readers a recording changed', () => {
	it('names the recording whose document a write changed', async () => {
		const { app } = makeApp();
		const store = new RecordingSidecarStore(app);
		const changed: string[] = [];
		store.onChange((path) => changed.push(path));

		await store.setMarkers('rec.wav', [marker('a', 1)]);

		expect(changed).toEqual(['rec.wav']);
	});

	it('tells a reader once, with the document that stays, when a write lands on a synced file', async () => {
		// The first attempt changes a document no file stood behind, and is
		// thrown away when the synced file turns up; a reader told about that
		// attempt would render the change without the file's markers.
		const { app, files } = makeApp();
		const store = new RecordingSidecarStore(app);
		await store.getMarkers('rec.wav');
		files.set('rec.wav.markers.json', storedSidecar([marker('phone', 5)]));
		const reads: Promise<PlayerMarker[]>[] = [];
		store.onChange((path) => reads.push(store.getMarkers(path)));

		await store.updateMarkers('rec.wav', (markers) => [
			...markers,
			marker('desk', 9),
		]);

		expect(await Promise.all(reads)).toEqual([
			[marker('phone', 5), marker('desk', 9)],
		]);
	});

	it('stays quiet for a write that changed nothing', async () => {
		const { app } = makeApp();
		const store = new RecordingSidecarStore(app);
		const listener = jest.fn();
		store.onChange(listener);

		await store.popHistory('rec.wav');

		expect(listener).not.toHaveBeenCalled();
	});

	it('stops telling a reader that unsubscribed', async () => {
		const { app } = makeApp();
		const store = new RecordingSidecarStore(app);
		const listener = jest.fn();
		const unsubscribe = store.onChange(listener);

		unsubscribe();
		await store.setMarkers('rec.wav', [marker('a', 1)]);

		expect(listener).not.toHaveBeenCalled();
	});

	it('keeps the write when a reader throws', async () => {
		const { app, files } = makeApp();
		const store = new RecordingSidecarStore(app);
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		store.onChange(() => {
			throw new Error('broken reader');
		});

		await store.setMarkers('rec.wav', [marker('a', 1)]);

		expect(rawSidecar(files).markers).toEqual([marker('a', 1)]);
	});
});

describe('what readers are and are not told', () => {
	it('does not announce a playback position, which no reader shows', async () => {
		const { app } = makeApp();
		const store = new RecordingSidecarStore(app);
		const listener = jest.fn();
		store.onChange(listener);

		await store.setPlayback('rec.wav', {
			position: 30,
			updatedAt: '2026-01-01T00:00:00Z',
		});

		expect(listener).not.toHaveBeenCalled();
	});

	it('waits for the last of two moves to the same path', async () => {
		const { app } = makeApp();
		const writer = new RecordingSidecarStore(app);
		await writer.setMarkers('first.wav', [marker('first', 1)]);
		await writer.setMarkers('second.wav', [marker('second', 2)]);
		const rename = jest.mocked(app.vault.adapter.rename);
		const moveFile = defined(rename.getMockImplementation(), 'rename');
		let finishSecondMove: () => void = () => undefined;
		rename.mockImplementationOnce(moveFile).mockImplementationOnce(
			(from, to) =>
				new Promise((resolve) => {
					finishSecondMove = () => {
						void moveFile(from, to).then(resolve);
					};
				}),
		);
		const store = new RecordingSidecarStore(app);
		const firstMove = store.handleRename('first.wav', 'target.wav');
		void store.handleRename('second.wav', 'target.wav');
		await firstMove;

		const read = store.getMarkers('target.wav');
		// Long enough for a read that does not wait to reach the disk.
		await drainPromises();
		finishSecondMove();

		expect(await read).toEqual([marker('second', 2)]);
	});

	it('reads a renamed recording only after its sidecar was moved', async () => {
		const { app } = makeApp();
		await new RecordingSidecarStore(app).setMarkers('rec.wav', [
			marker('a', 1),
		]);
		// A store that has not read the document yet, so nothing is cached.
		const store = new RecordingSidecarStore(app);
		void store.handleRename('rec.wav', 'moved.wav');

		const markers = await store.getMarkers('moved.wav');

		expect(markers).toEqual([marker('a', 1)]);
	});
});
