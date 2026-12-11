/**
 * Tests that every kind of profile that grows after a run grows the same way:
 * a dictionary by the terms picked after a transcription, a roster by the
 * names applied in the rename dialog. Where the lines go, how a failure is
 * caught, when the tab is drawn again and what is counted is one rule, so
 * each case runs over both kinds.
 * @module tests/integration/profileGrowth.test
 */

import { App } from 'obsidian';
import { DICTIONARY_GROWTH } from 'src/settings/dictionaryGrowth';
import {
	growProfile,
	type ProfileGrowthKind,
} from 'src/settings/profileGrowth';
import {
	isNoteBacked,
	ProfileKindId,
	type Profile,
} from 'src/settings/profiles';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { PARTICIPANT_GROWTH } from 'src/speakers/speakerRenameFlow';
import { asMockVault } from '../helpers/obsidianMock';
import { silenceConsole } from '../helpers/doubles';

const NOTE = 'Profiles/Kept.md';

/** One kind that grows, with a typed text holding one item and two to add. */
interface GrowingKind {
	readonly way: ProfileGrowthKind;
	readonly held: string;
	readonly added: readonly string[];
}

const KINDS: readonly GrowingKind[] = [
	{ way: DICTIONARY_GROWTH, held: 'Helm', added: ['Argo CD', 'SLO'] },
	{ way: PARTICIPANT_GROWTH, held: 'Ann', added: ['Bea', 'Cid'] },
];

/**
 * The plugin's settings and vault, holding one profile of the kind and a
 * note it may be read from.
 * @param kind - The kind that grows
 * @param sourcePath - The note the profile is read from, none for typed text
 */
function createSut(kind: GrowingKind, sourcePath?: string) {
	const app = new App();
	asMockVault(app.vault).seed([
		{ path: NOTE, content: `# Kept\n\n- ${kind.held}\n` },
	]);
	const profile: Profile = {
		id: 'p',
		kind: kind.way.kind,
		name: 'Kept',
		body: kind.held,
		...(sourcePath === undefined ? {} : { sourcePath }),
	};
	const settings = mergeSettings({ profiles: [profile] });
	const saveSettings = jest.fn().mockResolvedValue(undefined);
	const redrawSettings = jest.fn();
	const store = { app, settings, saveSettings, redrawSettings };
	return {
		app,
		settings,
		saveSettings,
		redrawSettings,
		grow: (items: readonly string[] = [kind.held, ...kind.added]) =>
			growProfile(store, 'p', items, kind.way),
		noteText: () => app.vault.read(app.vault.getFileByPath(NOTE)!),
	};
}

describe.each(KINDS.map((kind) => [kind.way.kind, kind] as const))(
	'a %s profile',
	(_name, kind) => {
		it('typed in the settings counts only the new items and stores them', async () => {
			const sut = createSut(kind);

			await expect(sut.grow()).resolves.toMatchObject({
				status: 'added',
				added: 2,
			});
			expect(sut.settings.profiles[0]?.body).toBe(
				[kind.held, ...kind.added].join('\n'),
			);
		});

		it('typed in the settings draws the tab again before saving', async () => {
			const sut = createSut(kind);

			await sut.grow();

			expect(sut.redrawSettings).toHaveBeenCalledTimes(1);
			expect(sut.redrawSettings.mock.invocationCallOrder[0]).toBeLessThan(
				sut.saveSettings.mock.invocationCallOrder[0] ?? 0,
			);
		});

		it('typed in the settings saves nothing when every item is held', async () => {
			const sut = createSut(kind);

			await expect(sut.grow([kind.held])).resolves.toMatchObject({
				status: 'added',
				added: 0,
			});
			expect(sut.saveSettings).not.toHaveBeenCalled();
			expect(sut.redrawSettings).not.toHaveBeenCalled();
		});

		it('typed in the settings reports a failed save with the items kept', async () => {
			silenceConsole('warn');
			const sut = createSut(kind);
			sut.saveSettings.mockRejectedValue(new Error('disk full'));

			await expect(sut.grow()).resolves.toMatchObject({
				status: 'notSaved',
				added: 2,
			});
			expect(sut.settings.profiles[0]?.body).toContain(kind.added[0]);
		});

		it('kept in a note grows the note and counts only the new items', async () => {
			const sut = createSut(kind, NOTE);

			await expect(sut.grow()).resolves.toMatchObject({
				status: 'added',
				added: 2,
			});
			const text = await sut.noteText();
			for (const item of kind.added) {
				expect(text).toContain(item);
			}
			expect(sut.saveSettings).not.toHaveBeenCalled();
		});

		it('kept in a note that is gone says so', async () => {
			const sut = createSut(kind, 'Gone.md');

			const grown = await sut.grow();

			expect(grown).toMatchObject({ status: 'noteMissing' });
			expect(grown.status === 'noteMissing' && grown.reason).toContain(
				'Gone.md',
			);
		});

		it('kept in a note that cannot be written says so', async () => {
			silenceConsole('warn');
			const sut = createSut(kind, NOTE);
			jest.spyOn(sut.app.vault, 'process').mockRejectedValue(
				new Error('locked'),
			);

			await expect(sut.grow()).resolves.toMatchObject({
				status: 'notWritten',
			});
		});

		it('of another kind is not grown', async () => {
			const sut = createSut(kind);
			const other =
				kind.way.kind === ProfileKindId.Dictionary
					? PARTICIPANT_GROWTH
					: DICTIONARY_GROWTH;

			await expect(
				growProfile(
					{
						app: sut.app,
						settings: sut.settings,
						saveSettings: sut.saveSettings,
						redrawSettings: sut.redrawSettings,
					},
					'p',
					kind.added,
					other,
				),
			).resolves.toEqual({ status: 'gone' });
			expect(sut.settings.profiles[0]?.body).toBe(kind.held);
		});
	},
);

describe('isNoteBacked', () => {
	it('tells a profile read from a note from one typed in the settings', () => {
		const typed: Profile = {
			id: 't',
			kind: ProfileKindId.Dictionary,
			name: 'Typed',
			body: '',
		};

		expect(isNoteBacked(typed)).toBe(false);
		expect(isNoteBacked({ ...typed, sourcePath: NOTE })).toBe(true);
	});
});
