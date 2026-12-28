/**
 * Tests for renaming speakers from the command line: the roster listed when
 * no names are given, the names read from `map=` and checked against it, the
 * rename applied as the dialog applies it, a merge refused unless confirmed,
 * the participant profile the names grow, undo, and a recording that has no
 * roster to rename.
 *
 * The rewrite of the recorded outputs is stubbed: what it does to a note is
 * its own suite's subject; what it is asked to do is this one's.
 * @module tests/integration/speakersCli.test
 */

import type { CliData } from 'obsidian';
import { parseSpeakerMap, speakersFromCli } from 'src/actions/file/speakersCli';
import type { ActionServices } from 'src/actions/core/actionServices';
import type { FileContext } from 'src/actions/file/FileContext';
import { RecordingOrigin } from 'src/actions/file/RecordingOrigin';
import {
	emptyTranscriptSection,
	type TranscriptSection,
} from 'src/sidecar/recordingSidecarModel';
import { applySpeakerRenamesWithSidecar } from 'src/speakers/applySpeakerRenames';
import { ProfileKindId, type Profile } from 'src/settings/profiles';
import type { VoiceMemory } from 'src/voices/VoiceMemory';
import { VOICE_STORE_FILE } from 'src/voices/VoiceStore';
import { recordingVault } from '../helpers/recordingVault';
import { partial, silenceConsole } from '../helpers/doubles';
import {
	speakerSidecar,
	type SpeakerSidecarDouble,
} from '../helpers/speakerSidecar';
import { VOICE_FOLDER, voiceMemoryOver } from '../helpers/voiceDoubles';

jest.mock('src/speakers/applySpeakerRenames', () => ({
	applySpeakerRenamesWithSidecar: jest.fn(),
	hasUnscopableRecordedNote: jest.fn(() => false),
}));

const TAKE = 'Recordings/take.webm';

/** A roster to name the speakers from. */
const TEAM: Profile = {
	id: 'team-1',
	kind: ProfileKindId.Participants,
	name: 'Team',
	body: 'Ann',
};

/** What the rewrite touched: one note and one transcript file. */
const REWROTE = {
	updatedNotes: 1,
	updatedTranscriptFiles: 1,
	failed: 0,
	unscopableNotes: 0,
	alreadyCurrentNotes: 0,
	unmatchedNotes: 0,
	missingOutputs: 0,
};

/** A roster of one named and one unnamed speaker. */
function roster(overrides: Partial<TranscriptSection> = {}): TranscriptSection {
	return {
		...emptyTranscriptSection(),
		speakers: [
			{ label: 'Speaker 1', name: 'Alex' },
			{ label: 'Speaker 2' },
		],
		...overrides,
	};
}

/**
 * The recording, its sidecar holding the roster, and the command run on it.
 * @param section - The stored roster
 * @param corrupt - Whether the sidecar could not be read
 * @param voiceMemory - Speaker memory, for a suite about it
 */
function createSut(
	section: TranscriptSection = roster(),
	corrupt = false,
	voiceMemory?: VoiceMemory,
): {
	sidecar: SpeakerSidecarDouble;
	saveSettings: jest.SpyInstance;
	redrawSettings: jest.SpyInstance;
	team: () => Profile;
	run: (args?: CliData) => Promise<string>;
} {
	const vault = recordingVault({ recordings: [TAKE] });
	vault.settings.profiles = [...vault.settings.profiles, TEAM];
	const sidecar = speakerSidecar(section, corrupt);

	// Spied before the services are copied into the context, so the copy
	// holds the spies.
	const saveSettings = jest.spyOn(vault.services, 'saveSettings');
	const redrawSettings = jest.spyOn(vault.services, 'redrawSettings');

	const context: FileContext = {
		file: vault.file(TAKE),
		services: {
			...vault.services,
			recordingSidecar:
				partial<ActionServices['recordingSidecar']>(sidecar),
			voiceMemory,
		},
		origin: RecordingOrigin.direct(),
	};

	return {
		sidecar,
		saveSettings,
		redrawSettings,
		team: () => {
			const found = vault.settings.profiles.find(
				(profile) => profile.id === TEAM.id,
			);
			if (!found) {
				throw new Error('The roster was removed');
			}
			return found;
		},
		run: (args = {}) => speakersFromCli(context, args),
	};
}

beforeEach(() => {
	jest.mocked(applySpeakerRenamesWithSidecar).mockReset();
	jest.mocked(applySpeakerRenamesWithSidecar).mockResolvedValue({
		...REWROTE,
	});
});

describe('listing the speakers', () => {
	it('lists each label and its name, and how to rename them', async () => {
		await expect(createSut().run()).resolves.toBe(
			[
				'Speaker 1: Alex',
				'Speaker 2: (no name)',
				'Rename with map="<label>=<name>; <label>=<name>".',
			].join('\n'),
		);
	});

	it('says no speakers are stored for a recording never diarized', async () => {
		await expect(createSut(emptyTranscriptSection()).run()).resolves.toBe(
			`No speakers are stored for ${TAKE}. Transcribe it with speaker diarization first.`,
		);
	});

	it('says the sidecar could not be read rather than that it is empty', async () => {
		silenceConsole('warn');

		await expect(createSut(roster(), true).run()).resolves.toMatch(
			/^The sidecar of Recordings\/take\.webm could not be read/,
		);
	});
});

describe('reading the names typed', () => {
	it.each([
		{ map: 'Speaker 2=Bea', names: [['Speaker 2', 'Bea']] },
		{
			map: ' Speaker 1 = Ann ; Speaker 2=Bea;',
			names: [
				['Speaker 1', 'Ann'],
				['Speaker 2', 'Bea'],
			],
		},
		{
			map: 'Speaker 1=Ann\nSpeaker 2=',
			names: [
				['Speaker 1', 'Ann'],
				['Speaker 2', ''],
			],
		},
	])('reads $map', ({ map, names }) => {
		expect(parseSpeakerMap(roster(), map)).toEqual({
			value: new Map(names as [string, string][]),
		});
	});

	it.each([
		{ map: 'Bea', refusal: '"Bea" is not <label>=<name>.' },
		{
			map: 'Speaker 3=Bea',
			refusal:
				'No speaker labelled "Speaker 3". The labels are: Speaker 1, Speaker 2.',
		},
		{
			map: 'Speaker 1=Ann;Speaker 1=Bea',
			refusal: '"Speaker 1" is named twice.',
		},
		{
			map: ' ; ',
			refusal: 'map= names no speaker. Use map="<label>=<name>".',
		},
	])('refuses $map', ({ map, refusal }) => {
		expect(parseSpeakerMap(roster(), map)).toEqual({ refusal });
	});

	it('writes nothing when the names are typed wrong', async () => {
		const sut = createSut();

		await expect(sut.run({ map: 'Speaker 9=Bea' })).resolves.toMatch(
			/^No speaker labelled "Speaker 9"/,
		);
		expect(applySpeakerRenamesWithSidecar).not.toHaveBeenCalled();
		expect(sut.sidecar.commitRename).not.toHaveBeenCalled();
	});
});

describe('renaming the speakers', () => {
	it('names the speakers typed and keeps the names of the rest', async () => {
		const sut = createSut();

		await expect(sut.run({ map: 'Speaker 2=Bea' })).resolves.toBe(
			'Renamed speakers in 1 note and 1 transcript file.',
		);
		expect(sut.sidecar.commitRename).toHaveBeenCalledWith(
			TAKE,
			[
				{ label: 'Speaker 1', name: 'Alex' },
				{ label: 'Speaker 2', name: 'Bea' },
			],
			{ 'Speaker 1': 'Alex', 'Speaker 2': 'Bea' },
			{ names: ['Alex', 'Bea'], profileId: '' },
		);
	});

	it('counts the outputs it rewrote and the ones it could not, in the plural', async () => {
		jest.mocked(applySpeakerRenamesWithSidecar).mockResolvedValue({
			...REWROTE,
			updatedNotes: 2,
			updatedTranscriptFiles: 3,
			failed: 2,
		});

		await expect(createSut().run({ map: 'Speaker 2=Bea' })).resolves.toBe(
			'Renamed speakers in 2 notes and 3 transcript files. 2 outputs could not be updated.',
		);
	});

	it('rewrites notes without timecodes only with broad', async () => {
		const sut = createSut();

		await sut.run({ map: 'Speaker 2=Bea', broad: 'true' });

		expect(applySpeakerRenamesWithSidecar).toHaveBeenCalledWith(
			expect.anything(),
			expect.anything(),
			expect.anything(),
			expect.anything(),
			{ allowBroad: true },
		);
	});

	it('says how to reach the notes it left, by the flag', async () => {
		jest.mocked(applySpeakerRenamesWithSidecar).mockResolvedValue({
			...REWROTE,
			unscopableNotes: 1,
		});

		await expect(
			createSut().run({ map: 'Speaker 2=Bea' }),
		).resolves.toContain('add broad to rewrite them as well.');
	});

	it('says when there is nothing to change', async () => {
		const sut = createSut(
			roster({
				speakers: [{ label: 'Speaker 1' }, { label: 'Speaker 2' }],
			}),
		);

		await expect(sut.run({ map: 'Speaker 1=' })).resolves.toBe(
			'No speaker names to change.',
		);
		expect(sut.sidecar.commitRename).not.toHaveBeenCalled();
	});

	it("refuses a name that is another speaker's label", async () => {
		await expect(
			createSut().run({ map: 'Speaker 2=Speaker 1' }),
		).resolves.toMatch(/^A name cannot equal another speaker's label/);
	});
});

describe('giving two speakers one name', () => {
	it('refuses without merge, saying what would merge', async () => {
		const sut = createSut();

		await expect(sut.run({ map: 'Speaker 2=Alex' })).resolves.toBe(
			'Speaker 1, Speaker 2 become Alex. Merged speakers cannot be told apart again; add merge to do it anyway.',
		);
		expect(sut.sidecar.commitRename).not.toHaveBeenCalled();
	});

	it('merges with merge', async () => {
		const sut = createSut();

		await expect(
			sut.run({ map: 'Speaker 2=Alex', merge: 'true' }),
		).resolves.toBe('Renamed speakers in 1 note and 1 transcript file.');
		expect(sut.sidecar.commitRename).toHaveBeenCalledTimes(1);
	});
});

describe('the voices remembered from the recording', () => {
	/** A recording that taught two voices, its names given by a rename. */
	const named = roster({
		speakers: [
			{ label: 'Speaker 1', name: 'Alex' },
			{ label: 'Speaker 2', name: 'Maria' },
		],
		history: [{ at: '2026-12-25T10:00:00.000Z', names: {} }],
	});

	it.each<[string, CliData, string[]]>([
		['a corrected name', { map: 'Speaker 2=Anna' }, ['Alex']],
		['an undone rename', { undo: 'true' }, []],
	])('forgets %s', async (_what, args, left) => {
		const { memory } = voiceMemoryOver();
		await memory.store.learn(TAKE, [
			{ name: 'Alex', vector: [1, 0] },
			{ name: 'Maria', vector: [0, 1] },
		]);

		await createSut(named, false, memory).run(args);

		expect((await memory.store.people()).map(({ name }) => name)).toEqual(
			left,
		);
	});

	it('answers that they could not be forgotten, after renaming', async () => {
		silenceConsole('warn');
		const { memory } = voiceMemoryOver(
			new Map([[`${VOICE_FOLDER}/${VOICE_STORE_FILE}`, '{']]),
		);
		const sut = createSut(named, false, memory);

		const answer = await sut.run({ map: 'Speaker 2=Anna' });

		expect(answer).toContain('Renamed speakers in');
		expect(answer).toContain('The voices were not forgotten: ');
		expect(sut.sidecar.commitRename).toHaveBeenCalledTimes(1);
	});
});

describe('the participant profile the names grow', () => {
	/**
	 * The participant profile the rename committed its names to.
	 * @param sut - The recording the rename ran on
	 * @returns The profile id, '' for none
	 */
	function profileNamesWentTo(sut: ReturnType<typeof createSut>): unknown {
		const commit = sut.sidecar.commitRename.mock.lastCall as
			[string, unknown, unknown, { profileId: string }] | undefined;
		return commit?.[3].profileId;
	}

	it('is the one typed', async () => {
		const sut = createSut();

		await sut.run({ map: 'Speaker 2=Bea', profile: 'team' });

		expect(profileNamesWentTo(sut)).toBe(TEAM.id);
	});

	it('is the one the recording was transcribed with when none is typed', async () => {
		const sut = createSut(roster({ participantProfileId: TEAM.id }));

		await sut.run({ map: 'Speaker 2=Bea' });

		expect(profileNamesWentTo(sut)).toBe(TEAM.id);
	});

	it('is none when the one transcribed with is gone', async () => {
		const sut = createSut(roster({ participantProfileId: 'deleted' }));

		await sut.run({ map: 'Speaker 2=Bea' });

		expect(profileNamesWentTo(sut)).toBe('');
	});

	it.each([
		['cleared', 'Speaker 1='],
		['replaced by its label', 'Speaker 1=Speaker 1'],
	])('grows by nothing when every name is %s', async (_what, clearing) => {
		const sut = createSut();

		await sut.run({ map: clearing, profile: 'Team' });

		expect(sut.sidecar.commitRename).toHaveBeenCalledTimes(1);
		expect(sut.saveSettings).not.toHaveBeenCalled();
		expect(sut.team().body).toBe('Ann');
	});

	// An open settings page stores its whole text area on every keystroke:
	// one still showing the roster as it was would store it back over the
	// names the rename just added, as a dictionary's page would its terms.
	it('draws the settings again before saving the grown roster', async () => {
		const sut = createSut();

		await sut.run({ map: 'Speaker 2=Bea', profile: 'Team' });

		expect(sut.team().body).toBe('Ann\nAlex\nBea');
		expect(sut.redrawSettings).toHaveBeenCalledTimes(1);
		expect(sut.redrawSettings.mock.invocationCallOrder[0]).toBeLessThan(
			sut.saveSettings.mock.invocationCallOrder[0] ?? 0,
		);
	});

	it('refuses one that does not exist, writing nothing', async () => {
		const sut = createSut();

		await expect(
			sut.run({ map: 'Speaker 2=Bea', profile: 'Board' }),
		).resolves.toBe(
			'No profile named "Board". The ones to choose from: none, Team.',
		);
		expect(applySpeakerRenamesWithSidecar).not.toHaveBeenCalled();
	});
});

describe('a roster with names recognized by voice', () => {
	const RECOGNIZED = [
		{ label: 'Speaker 1', name: 'Alex', recognized: true as const },
		{ label: 'Speaker 2', name: 'Bea', recognized: true as const },
	];

	it('confirms only the speakers the map names', async () => {
		const sut = createSut(roster({ speakers: RECOGNIZED }));

		await sut.run({ map: 'Speaker 1=Alex' });

		expect(sut.sidecar.commitRename.mock.lastCall?.[1]).toEqual([
			{ label: 'Speaker 1', name: 'Alex' },
			RECOGNIZED[1],
		]);
	});
});

describe('undoing the last rename', () => {
	it('steps the names back and consumes the history entry', async () => {
		const sut = createSut(
			roster({
				speakers: [
					{ label: 'Speaker 1', name: 'Alex' },
					{ label: 'Speaker 2', name: 'Bea' },
				],
				history: [
					{
						at: '2026-01-01T00:00:00Z',
						names: { 'Speaker 1': 'Alex' },
					},
					{
						at: '2026-01-02T00:00:00Z',
						names: { 'Speaker 1': 'Alex', 'Speaker 2': 'Bea' },
					},
				],
			}),
		);

		await expect(sut.run({ undo: 'true' })).resolves.toBe(
			'Renamed speakers in 1 note and 1 transcript file.',
		);
		expect(sut.sidecar.setSpeakers).toHaveBeenCalledWith(TAKE, [
			{ label: 'Speaker 1', name: 'Alex' },
			{ label: 'Speaker 2' },
		]);
		expect(sut.sidecar.popHistory).toHaveBeenCalledWith(TAKE);
	});

	it('undoes nothing when no rename was made, keeping the names it came with', async () => {
		const sut = createSut();

		await expect(sut.run({ undo: 'true' })).resolves.toBe(
			`No rename of the speakers of ${TAKE} to undo.`,
		);
		expect(applySpeakerRenamesWithSidecar).not.toHaveBeenCalled();
		expect(sut.sidecar.setSpeakers).not.toHaveBeenCalled();
		expect(sut.sidecar.popHistory).not.toHaveBeenCalled();
	});

	it('takes undo over names typed alongside it', async () => {
		const sut = createSut(
			roster({
				history: [
					{
						at: '2026-01-01T00:00:00Z',
						names: { 'Speaker 1': 'Alex' },
					},
				],
			}),
		);

		await sut.run({ undo: 'true', map: 'Speaker 2=Bea' });

		expect(sut.sidecar.commitRename).not.toHaveBeenCalled();
		expect(sut.sidecar.popHistory).toHaveBeenCalledTimes(1);
	});
});
