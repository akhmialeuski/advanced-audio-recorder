/**
 * Unit tests for the formats a part of a note template takes: what each one
 * asks the model for, how it reads the answer, and the Markdown it writes.
 * @module tests/unit/partFormats.test
 */

import {
	answerTerms,
	DEFAULT_PART_FORMAT,
	type PartShape,
	formatOf,
	partFormat,
	partFormats,
} from 'src/templates/partFormats';
import type { TaskStyle } from 'src/templates/partRenderers';

/**
 * The Markdown a format writes for an answer.
 * @param id - The format
 * @param answer - What the model answered
 * @param shape - The part's settings besides the format
 */
function written(
	id: string,
	answer: unknown,
	shape: Partial<PartShape> = {},
): string {
	const format = formatOf(id);
	const full: PartShape = { options: {}, ...shape };
	return format.render(format.read(answer, full), full);
}

describe('a part answered with something else than text', () => {
	it.each([
		[42, '42'],
		[0, '0'],
		[true, 'true'],
		[false, 'false'],
		[{ text: 'Anna' }, ''],
	])('reads %j as %j', (answer, text) => {
		expect(written(DEFAULT_PART_FORMAT, answer)).toBe(text);
	});
});

describe('partFormat', () => {
	it('finds a format by name and nothing for an unknown one', () => {
		expect(partFormat(DEFAULT_PART_FORMAT)?.id).toBe('prose');
		expect(partFormat('mermaid')).toBeUndefined();
		expect(formatOf('mermaid').id).toBe('prose');
		expect(partFormats().map((format) => format.id)).toEqual([
			'prose',
			'bullets',
			'numbered',
			'tasks',
			'decisions',
			'terms',
			'outline',
			'quotes',
			'table',
			'callout',
		]);
	});

	it('describes every format to the model and in the list of formats', () => {
		for (const format of partFormats()) {
			expect(format.contract({ options: { columns: 'A' } })).not.toBe('');
			expect(format.description).not.toBe('');
		}
	});
});

describe('the schema of a format', () => {
	it.each(['tasks', 'decisions', 'terms', 'outline', 'quotes', 'table'])(
		'has the fields the prompt names for %s',
		(id) => {
			const shape: PartShape = { options: { columns: 'Who, What' } };
			const schema = formatOf(id).schema(shape);
			const fields =
				schema.type === 'array' && schema.items.type === 'object'
					? Object.keys(schema.items.properties)
					: [];

			expect(fields).toEqual(
				[
					...formatOf(id)
						.contract(shape)
						.matchAll(/"([^"]+)" \(/g),
				].map((match) => match[1]),
			);
		},
	);
});

describe('prose and lists', () => {
	it('writes prose as it came back, with links a model wrote shown as text', () => {
		expect(written('prose', ' See [[Atlas]] and ![[img.png]]. ')).toBe(
			'See \\[\\[Atlas\\]\\] and !\\[\\[img.png\\]\\].',
		);
		expect(written('prose', ['One.', 3, 'Two.'])).toBe('One.\n\nTwo.');
		expect(written('prose', { text: 'x' })).toBe('');
	});

	it('writes bullets and numbered steps up to the limit, one line each', () => {
		expect(written('bullets', ['a', 'b\nc', 'd'], { max: 2 })).toBe(
			'- a\n- b c',
		);
		expect(written('numbered', '1. first\n2) second')).toBe(
			'1. first\n2. second',
		);
	});

	it('repairs the lists models predictably send instead', () => {
		expect(
			written('bullets', [
				{ text: 'wrapped' },
				42,
				'- [x] marked',
				null,
				'',
			]),
		).toBe('- wrapped\n- 42\n- marked');
		expect(written('bullets', { point: 'only one' })).toBe('- only one');
		expect(written('bullets', 'text')).toBe('- text');
		expect(written('bullets', [[1]])).toBe('');
		expect(
			written('bullets', [
				'2.5 hours went into the migration',
				'-3 degrees at the site',
			]),
		).toBe('- 2.5 hours went into the migration\n- -3 degrees at the site');
	});

	it('writes nothing for a value of the other kind', () => {
		const bullets = formatOf('bullets');
		const prose = formatOf('prose');

		expect(bullets.render('text', { options: {} })).toBe('');
		expect(prose.render(['a'], { options: {} })).toBe('');
	});
});

describe('tasks', () => {
	const answer = [
		{ text: 'Send the deck', owner: 'Ben', due: '2026-10-01' },
		{ Text: 'Book a room', Owner: '', due: 'next week' },
		'Call the client',
		{ owner: 'Anna' },
		{ task: 'Renamed field', owner: 'Ben' },
	];

	it.each([
		[
			'plain',
			'- [ ] Send the deck (Ben, due 2026-10-01)\n- [ ] Book a room\n- [ ] Call the client\n- [ ] Renamed field (Ben)',
		],
		[
			'dataview',
			'- [ ] Send the deck [owner:: Ben] [due:: 2026-10-01]\n- [ ] Book a room\n- [ ] Call the client\n- [ ] Renamed field [owner:: Ben]',
		],
		[
			'tasks',
			'- [ ] Send the deck (Ben) 📅 2026-10-01\n- [ ] Book a room\n- [ ] Call the client\n- [ ] Renamed field (Ben)',
		],
		[
			'unknown',
			'- [ ] Send the deck (Ben, due 2026-10-01)\n- [ ] Book a room\n- [ ] Call the client\n- [ ] Renamed field (Ben)',
		],
	])('writes the %s style', (style, expected) => {
		expect(written('tasks', answer, { options: { style } })).toBe(expected);
	});

	it.each([
		['dataview', {}, '- [ ] Send the deck [owner:: Ben]'],
		['dataview', { style: 'plain' }, '- [ ] Send the deck (Ben)'],
	])(
		'writes the %s style of the settings unless the part sets %p',
		(taskStyle, options, expected) => {
			expect(
				written('tasks', [{ text: 'Send the deck', owner: 'Ben' }], {
					options,
					taskStyle: taskStyle as TaskStyle,
				}),
			).toBe(expected);
		},
	);

	it('takes off a list marker a model left inside a field', () => {
		expect(
			written('tasks', [{ text: '- [ ] Send the deck', owner: 'Ben' }]),
		).toBe('- [ ] Send the deck (Ben)');
		expect(
			written('outline', [{ title: 'Budget', points: ['- Over by 5%'] }]),
		).toBe('- **Budget**\n\t- Over by 5%');
	});

	it('writes an owner without a date and a date without an owner', () => {
		expect(
			written('tasks', [
				{ text: 'a', owner: 'Ben' },
				{ text: 'b', due_date: '2026-01-02', dueDate: 'x' },
			]),
		).toBe('- [ ] a (Ben)\n- [ ] b');
		expect(
			written('tasks', [{ text: 'b', due: '2026-01-02' }], {
				options: { style: 'dataview' },
			}),
		).toBe('- [ ] b [due:: 2026-01-02]');
		expect(
			written('tasks', [{ text: 'b', owner: 'Ann' }], {
				options: { style: 'tasks' },
			}),
		).toBe('- [ ] b (Ann)');
	});
});

describe('records with a lead', () => {
	it('writes decisions with their reasons and terms with their meaning', () => {
		expect(
			written('decisions', [
				{ decision: 'Ship Friday', reason: 'QA is done' },
				{ decision: 'Drop the beta' },
			]),
		).toBe('- **Ship Friday**: QA is done\n- **Drop the beta**');
		expect(
			written('terms', [
				{ term: 'OKR', definition: 'Objectives and key results' },
			]),
		).toBe('- **OKR**: Objectives and key results');
	});

	it('writes topics with their points nested under them', () => {
		expect(
			written('outline', [
				{
					title: 'Budget',
					points: ['Over by 5%', '', 'Freeze hiring'],
				},
				{ title: 'Hiring' },
			]),
		).toBe('- **Budget**\n\t- Over by 5%\n\t- Freeze hiring\n- **Hiring**');
	});
});

describe('the three deviations of a list format', () => {
	const table = { options: { columns: 'Owner, Task' } };
	/** Each list format with an answer as a string of lines, as strings in place of objects, and as one object in place of a list. */
	const deviations: readonly (readonly [string, unknown, string])[] = [
		['bullets', 'a\n- b', '- a\n- b'],
		['bullets', ['a'], '- a'],
		['bullets', { point: 'a' }, '- a'],
		['numbered', '1. a\n2) b', '1. a\n2. b'],
		['numbered', ['a'], '1. a'],
		['numbered', { step: 'a' }, '1. a'],
		[
			'tasks',
			'Send the deck\n- [ ] Book a room',
			'- [ ] Send the deck\n- [ ] Book a room',
		],
		['tasks', ['Send the deck', 42], '- [ ] Send the deck'],
		[
			'tasks',
			{ text: 'Send the deck', owner: 'Ben' },
			'- [ ] Send the deck (Ben)',
		],
		[
			'terms',
			'OKR: Objectives\nKPI: Indicator',
			'- **OKR**: Objectives\n- **KPI**: Indicator',
		],
		['terms', ['OKR: Objectives'], '- **OKR**: Objectives'],
		[
			'terms',
			{ term: 'OKR', definition: 'Objectives' },
			'- **OKR**: Objectives',
		],
		[
			'decisions',
			'Ship Friday: QA is done\nMeet at 10:30',
			'- **Ship Friday**: QA is done\n- **Meet at 10:30**',
		],
		['decisions', ['Ship Friday'], '- **Ship Friday**'],
		[
			'decisions',
			{ decision: 'Ship Friday', reason: 'QA is done' },
			'- **Ship Friday**: QA is done',
		],
		['outline', 'Budget\nHiring', '- **Budget**\n- **Hiring**'],
		['outline', ['- Budget'], '- **Budget**'],
		[
			'outline',
			{ title: 'Budget', points: '- Over by 5%\n- Freeze hiring' },
			'- **Budget**\n\t- Over by 5%\n\t- Freeze hiring',
		],
		['quotes', 'We ship.\nFine.', '> We ship.\n\n> Fine.'],
		['quotes', ['We ship.'], '> We ship.'],
		[
			'quotes',
			{ quote: 'We ship.', speaker: 'Anna', time: '[1:05]' },
			'> We ship.\n> - Anna, 1:05',
		],
		[
			'table',
			'Ben\nAnna',
			'| Owner | Task |\n| ----- | ---- |\n| Ben   |      |\n| Anna  |      |',
		],
		[
			'table',
			['Ben'],
			'| Owner | Task |\n| ----- | ---- |\n| Ben   |      |',
		],
		[
			'table',
			{ Owner: 'Ben', Task: 'Deck' },
			'| Owner | Task |\n| ----- | ---- |\n| Ben   | Deck |',
		],
	];

	it('covers every format that asks for a list', () => {
		const lists = partFormats()
			.filter((format) =>
				format
					.contract({ options: { columns: 'A' } })
					.includes('array'),
			)
			.map((format) => format.id);

		expect([...new Set(deviations.map(([id]) => id))].sort()).toEqual(
			lists.sort(),
		);
	});

	it.each(deviations)('repairs %s from %p', (id, answer, expected) => {
		expect(written(id, answer, id === 'table' ? table : {})).toBe(expected);
	});
});

describe('quotes', () => {
	const answer = [
		{ quote: 'We ship Friday.', speaker: 'Anna', time: '1:05' },
		{ quote: 'Bracketed.', time: '[1:05]' },
		{ quote: 'Fine.', time: 30 },
		{ quote: 'Who knows.', speaker: 'Ben', time: 'soon' },
		{ quote: 'Alone.' },
	];

	it('writes who said each quote and links the moment', () => {
		expect(
			written('quotes', answer, {
				links: (seconds) => `[[rec.webm#t=${String(seconds)}|x]]`,
			}),
		).toBe(
			[
				'> We ship Friday.\n> - Anna, [[rec.webm#t=65|x]]',
				'> Bracketed.\n> - [[rec.webm#t=65|x]]',
				'> Fine.\n> - [[rec.webm#t=30|x]]',
				'> Who knows.\n> - Ben',
				'> Alone.',
			].join('\n\n'),
		);
	});

	it('writes the timecode where no link can be written', () => {
		expect(written('quotes', [answer[0]])).toBe(
			'> We ship Friday.\n> - Anna, 1:05',
		);
	});
});

describe('table', () => {
	const columns = { columns: 'Owner, Task ,, Due' };

	it('writes the columns the part names, escaping what would break a row', () => {
		expect(
			written(
				'table',
				[
					{ owner: 'Ben', task: 'Send a|b\ndeck' },
					{ Owner: 'Anna', Due: '2026-10-01' },
					{ owner: '李明', task: 'Ship 📅' },
					{ Owner: '', Task: 'Book a room', note: 'not a column' },
				],
				{ options: columns },
			),
		).toBe(
			[
				'| Owner | Task           | Due        |',
				'| ----- | -------------- | ---------- |',
				'| Ben   | Send a\\|b deck |            |',
				'| Anna  |                | 2026-10-01 |',
				'| 李明  | Ship 📅        |            |',
				'|       | Book a room    |            |',
			].join('\n'),
		);
	});

	it('names its columns to the model', () => {
		expect(formatOf('table').contract({ options: columns })).toBe(
			'an array of objects, one per item, with "Owner" (a short text), "Task" (a short text), "Due" (a short text)',
		);
	});

	it('writes nothing without columns or rows, and asks for its columns', () => {
		expect(written('table', [{ a: 'x' }])).toBe('');
		expect(written('table', [], { options: columns })).toBe('');
		expect(formatOf('table').check?.({})).toEqual([
			'needs its columns, e.g. columns="Owner, Task, Due".',
		]);
		expect(formatOf('table').check?.(columns)).toEqual([]);
		// Given as an expression, the columns are the run's to read.
		expect(formatOf('table').check?.({ columns: undefined })).toEqual([]);
		expect(formatOf('table').check?.({ columns: ' , ' })).toHaveLength(1);
	});
});

describe('callout', () => {
	it.each([
		[{}, '> [!note]\n> One.\n>\n> Two.'],
		[
			{ type: 'Tip!', title: 'Key\npoints' },
			'> [!tip] Key points\n> One.\n>\n> Two.',
		],
		[{ folded: true, type: '%%' }, '> [!note]-\n> One.\n>\n> Two.'],
		[{ folded: false }, '> [!note]+\n> One.\n>\n> Two.'],
	])('writes %p', (options, expected) => {
		expect(written('callout', 'One.\n\nTwo.', { options })).toBe(expected);
	});

	it('writes nothing for nothing found', () => {
		expect(written('callout', '')).toBe('');
	});
});

describe('answerTerms', () => {
	it('reads the terms of a glossary answer, as spelled', () => {
		expect(
			answerTerms(
				'terms',
				[
					{ term: 'Argo CD', definition: 'Deploys the services.' },
					{ term: '', definition: 'Nothing.' },
					{ definition: 'No term.' },
					{ term: 'SLO' },
				],
				{ options: {} },
			),
		).toEqual(['Argo CD', 'SLO']);
	});

	// The note writes no more than max terms, so the offer counts no more.
	it('offers only the terms the note writes when max cuts the answer', () => {
		const answer = [{ term: 'A1' }, { term: 'B2' }, { term: 'C3' }];
		const shape = { max: 1, options: {} };

		expect(written('terms', answer, shape)).toBe('- **A1**');
		expect(answerTerms('terms', answer, shape)).toEqual(['A1']);
	});

	it('writes a term broken over lines on one line, as the note does', () => {
		expect(
			answerTerms('terms', [{ term: 'Argo\n  CD' }], { options: {} }),
		).toEqual(['Argo CD']);
	});

	it.each([
		['another format', 'bullets', ['Argo CD']],
		['no answer', 'terms', undefined],
		['a null answer', 'terms', null],
	])('reads none from %s', (_label, format, answer) => {
		expect(answerTerms(format, answer, { options: {} })).toEqual([]);
	});
});
