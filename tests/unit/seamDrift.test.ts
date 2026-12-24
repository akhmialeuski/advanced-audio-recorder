/**
 * Tests how the drift of a part's model-written timecodes is measured on the
 * lines two parts share, and how it is taken out of the earlier part.
 * @module tests/unit/seamDrift.test
 */

import {
	seamDrift,
	withoutDrift,
	type PlacedLine,
} from 'src/transcription/seamDrift';

/** Where the later part's audio starts and the earlier part's ends. */
const STRETCH = { from: 570, seam: 600 };

/** Distinct lines, each long enough to be recognised in both answers. */
const LINES = [
	'We looked at the budget twice.',
	'Nobody asked for another meeting.',
	'The garden needs watering tonight.',
	'My brother plays chess on Sundays.',
	'Please send me those photographs.',
] as const;

/**
 * A line on the recording's timeline, inside a part that starts at 300 s.
 * @param start - Where it starts on the recording
 * @param text - What was said
 * @param seconds - How long it lasts
 * @returns The line, its segment timed from the start of its own part
 */
function line(start: number, text: string, seconds = 2): PlacedLine {
	const end = start + seconds;
	return {
		start,
		end,
		segment: { start: start - 300, end: end - 300, text },
	};
}

/**
 * The drift measured on lines the later part places a second apart from 580 s,
 * and the earlier part later than that by the given seconds.
 * @param lateBy - How late the earlier part places each line, in order
 * @returns The measured drift
 */
function driftOf(lateBy: readonly number[]): number {
	const spoken = lateBy.map((late, index) => ({
		late,
		at: 580 + index,
		text: LINES[index] ?? '',
	}));
	return seamDrift(
		spoken.map(({ at, late, text }) => line(at + late, text)),
		spoken.map(({ at, text }) => line(at, text)),
		STRETCH,
	);
}

/**
 * The drift measured on one pair of texts, beside a line that is five seconds
 * late: 5 when the pair counts as the same line, and 0 when it does not, since
 * a line that agrees with nothing moves nothing.
 * @param earlier - The earlier part's text of the pair
 * @param later - The later part's text of it
 * @returns The measured drift
 */
function driftOfPair(earlier: string, later: string): number {
	return seamDrift(
		[line(585, earlier), line(595, LINES[0])],
		[line(580, later), line(590, LINES[0])],
		STRETCH,
	);
}

describe('measuring the drift on several lines', () => {
	it.each([
		{ name: 'no line', lateBy: [], expected: 0 },
		{ name: 'one line, which nothing confirms', lateBy: [8], expected: 0 },
		{ name: 'two lines', lateBy: [8, 9], expected: 8.5 },
		{
			name: 'an earlier part that ran early',
			lateBy: [-8, -9],
			expected: -8.5,
		},
		// Out of order on purpose: the middle value, not the middle position.
		{ name: 'three lines', lateBy: [10, 8, 9], expected: 9 },
		{ name: 'four lines', lateBy: [10, 8, 9.5, 9], expected: 9.25 },
		{
			name: 'ten and nine, by value and not by digit',
			lateBy: [10, 9, 9],
			expected: 9,
		},
		{
			name: 'a line matched by mistake',
			lateBy: [30, 8, 9],
			expected: 8.5,
		},
		{
			name: 'lines two seconds from the middle one',
			lateBy: [6, 8, 8.5],
			expected: 8,
		},
		{
			name: 'a line further off than that',
			lateBy: [5.9, 8, 9],
			expected: 8.5,
		},
		{ name: 'two lines that disagree', lateBy: [4, 20], expected: 0 },
		{
			name: 'the smallest drift that is corrected',
			lateBy: [3, 3],
			expected: 3,
		},
		{
			name: 'the smallest one the other way',
			lateBy: [-3, -3],
			expected: -3,
		},
		{
			name: 'a drift two sound answers can show',
			lateBy: [2.9, 2.9],
			expected: 0,
		},
	])('answers $expected for $name', ({ lateBy, expected }) => {
		expect(driftOf(lateBy)).toBeCloseTo(expected, 10);
	});

	it('leaves the lines out that only one answer holds', () => {
		const earlier = [line(585, LINES[0]), line(586, LINES[1])];
		const later = [580, 581, 582, 583].map((at, index) =>
			line(at, LINES[index] ?? ''),
		);

		expect(seamDrift(earlier, later, STRETCH)).toBe(5);
	});
});

describe('telling the same spoken line in two answers', () => {
	it.each([
		{ name: 'a line heard alike', earlier: LINES[1], later: LINES[1] },
		{
			name: 'a line only the earlier part split',
			earlier: 'Nobody asked for',
			later: LINES[1],
		},
		{
			name: 'a line only the later part split',
			earlier: LINES[1],
			later: 'Nobody asked for',
		},
		{
			name: 'a line with space around it',
			earlier: `        ${LINES[1]}`,
			later: `${LINES[1]}`,
		},
		{
			name: 'a line with space around it in the later part',
			earlier: LINES[1],
			later: `        ${LINES[1]}`,
		},
		{
			name: 'a line with one character in five misheard',
			earlier: 'abcdefghijklmnopqrst',
			later: 'abcdefghijklmnop####',
		},
		{
			name: 'the shortest line that is looked at',
			earlier: 'abcdefghijklmnop',
			later: 'abcdefghijklmnop',
		},
	])('matches $name', ({ earlier, later }) => {
		expect(driftOfPair(earlier, later)).toBe(5);
	});

	it.each([
		{ name: 'another line', earlier: LINES[1], later: LINES[2] },
		{
			name: 'a line with more than one character in five misheard',
			earlier: 'abcdefghijklmnopqrst',
			later: 'abcdefghijklmno#####',
		},
		{
			name: 'a reply too short to be told apart',
			earlier: 'abcdefghijklmno',
			later: 'abcdefghijklmno',
		},
		{
			// Only the space around it makes it long enough.
			name: 'a short reply that opens a longer line of the later part',
			earlier: '  Nobody asked   ',
			later: LINES[1],
		},
		{
			name: 'a short reply that opens a longer line of the earlier part',
			earlier: LINES[1],
			later: '  Nobody asked   ',
		},
	])('does not match $name', ({ earlier, later }) => {
		expect(driftOfPair(earlier, later)).toBe(0);
	});

	it('takes the most alike of several lines', () => {
		const alike = 'Nobody asked for another greeting.';
		const earlier = [
			line(550, alike),
			line(586, LINES[1]),
			line(590, alike),
			line(595, LINES[0]),
		];
		const later = [line(581, LINES[1]), line(590, LINES[0])];

		expect(seamDrift(earlier, later, STRETCH)).toBe(5);
	});

	it('takes the last of several equal lines, the one nearest the seam', () => {
		const earlier = [
			line(550, LINES[1]),
			line(586, LINES[1]),
			line(595, LINES[0]),
		];
		const later = [line(581, LINES[1]), line(590, LINES[0])];

		expect(seamDrift(earlier, later, STRETCH)).toBe(5);
	});
});

describe('the stretch lines are compared in', () => {
	it.each([
		{ name: 'a minute before the stretch', at: 510, expected: -60 },
		{ name: 'earlier than that', at: 509.9, expected: 0 },
	])(
		'answers $expected when the earlier part places its lines $name',
		({ at, expected }) => {
			const spoken = [LINES[0], LINES[1]];

			expect(
				seamDrift(
					spoken.map((text) => line(at, text)),
					spoken.map((text) => line(570, text)),
					STRETCH,
				),
			).toBe(expected);
		},
	);

	it.each([
		{ name: 'just before the seam', at: 599.9, expected: 5 },
		{
			name: 'at the seam, which the earlier part did not hear',
			at: 600,
			expected: 0,
		},
	])(
		'answers $expected when the later part places a line $name',
		({ at, expected }) => {
			const drift = seamDrift(
				[line(595, LINES[0]), line(at + 5, LINES[1])],
				[line(590, LINES[0]), line(at, LINES[1])],
				STRETCH,
			);

			expect(drift).toBeCloseTo(expected, 10);
		},
	);
});

describe('taking the drift out', () => {
	/**
	 * Where a line lands once a part from 300 s to 600 s loses its drift.
	 * @param start - Where the line starts on the recording
	 * @param end - Where it ends
	 * @param drift - How late the part had become by the seam
	 * @returns Its span on the recording and in its own part
	 */
	function corrected(start: number, end: number, drift: number): number[] {
		const [moved] = withoutDrift(
			[line(start, LINES[0], end - start)],
			300,
			600,
			drift,
		);
		return moved
			? [moved.start, moved.end, moved.segment.start, moved.segment.end]
			: [];
	}

	it.each([
		{
			name: 'nothing at the start of the part',
			at: [300, 330],
			drift: 10,
			expected: [300, 329],
		},
		{
			name: 'half of it half way',
			at: [450, 480],
			drift: 10,
			expected: [445, 474],
		},
		{
			name: 'all of it at the seam',
			at: [570, 600],
			drift: 10,
			expected: [561, 590],
		},
		{
			name: 'no more than all past the seam',
			at: [630, 660],
			drift: 10,
			expected: [620, 650],
		},
		{
			name: 'nothing before the part',
			at: [270, 285],
			drift: 10,
			expected: [270, 285],
		},
		{
			name: 'a part that ran early the other way',
			at: [450, 600],
			drift: -10,
			expected: [455, 610],
		},
	])(
		'moves a line by $name',
		({ at: [start = 0, end = 0], drift, expected: [from = 0, to = 0] }) => {
			expect(corrected(start, end, drift)).toEqual([
				from,
				to,
				from - 300,
				to - 300,
			]);
		},
	);

	it('keeps the rest of the line', () => {
		const spoken = line(450, LINES[0]);
		const named: PlacedLine = {
			...spoken,
			segment: { ...spoken.segment, speaker: 'Olga' },
		};

		expect(withoutDrift([named], 300, 600, 10)[0]?.segment).toMatchObject({
			speaker: 'Olga',
			text: LINES[0],
		});
	});

	it.each([
		{ name: 'without a drift', ownStart: 300, seam: 600, drift: 0 },
		{
			name: 'of a part with no length',
			ownStart: 450,
			seam: 450,
			drift: 10,
		},
		{
			name: 'of a part that ends before it starts',
			ownStart: 600,
			seam: 300,
			drift: 10,
		},
	])('hands back the same lines $name', ({ ownStart, seam, drift }) => {
		const spoken = line(450, LINES[0]);

		const kept = withoutDrift([spoken], ownStart, seam, drift);

		expect(kept).toHaveLength(1);
		expect(kept[0]).toBe(spoken);
	});
});
