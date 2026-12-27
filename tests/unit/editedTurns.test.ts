/**
 * Tests for where speakers are listened to after a line was split or merged:
 * read from the edited transcript when there is one, and otherwise what went
 * to somebody else is cut out of the stored turns.
 * @module tests/unit/editedTurns.test
 */

import { longestTurnsAfterEdit } from 'src/speakers/editedTurns';
import { seg, transcriptOf } from '../helpers/transcriptFixtures';

/** Speaker 1 talks from 60 s to 100 s, and the first 15 s were Maria. */
const roster = [
	{ label: 'Speaker 1', longestTurns: [{ start: 60, end: 100 }] },
	{ label: 'Speaker 2', name: 'Maria', longestTurns: [{ start: 0, end: 9 }] },
];
const pieces = [seg(60, 75, 'hers', 'Maria'), seg(75, 100, 'his', 'Speaker 1')];

describe('longestTurnsAfterEdit', () => {
	it('collects the turns again from the edited transcript', () => {
		const turns = longestTurnsAfterEdit(
			roster,
			pieces,
			transcriptOf(seg(0, 9, 'hello', 'Maria'), ...pieces),
		);

		expect(turns).toEqual(
			new Map([
				['Speaker 1', [{ start: 75, end: 100 }]],
				[
					'Speaker 2',
					[
						{ start: 60, end: 75 },
						{ start: 0, end: 9 },
					],
				],
			]),
		);
	});

	it('cuts out what went to somebody else without a transcript', () => {
		const turns = longestTurnsAfterEdit(roster, pieces, null);

		expect(turns).toEqual(
			new Map([['Speaker 1', [{ start: 75, end: 100 }]]]),
		);
	});

	it('keeps both ends of a turn cut in its middle, longest first', () => {
		const turns = longestTurnsAfterEdit(
			roster,
			[seg(65, 75, 'hers', 'Maria')],
			null,
		);

		expect(turns.get('Speaker 1')).toEqual([
			{ start: 75, end: 100 },
			{ start: 60, end: 65 },
		]);
	});

	it('leaves nothing to listen to when every turn was somebody else', () => {
		const turns = longestTurnsAfterEdit(
			[{ label: 'Speaker 1', firstStart: 60, firstEnd: 75 }],
			pieces,
			transcriptOf(seg(60, 75, 'hers', 'Maria')),
		);

		expect(turns).toEqual(new Map([['Speaker 1', []]]));
	});

	it('cuts for two labels under one name, which a transcript cannot tell apart', () => {
		const turns = longestTurnsAfterEdit(
			[
				{
					label: 'Speaker 1',
					name: 'Alex',
					longestTurns: [{ start: 60, end: 100 }],
				},
				{ label: 'Speaker 3', name: 'Alex' },
			],
			[seg(60, 75, 'hers', 'Maria')],
			transcriptOf(seg(75, 100, 'his', 'Alex')),
		);

		expect(turns).toEqual(
			new Map([['Speaker 1', [{ start: 75, end: 100 }]]]),
		);
	});
});
