/**
 * Unit tests for the prompt the parts of a note template are asked for with.
 * @module tests/unit/templatePrompt.test
 */

import type { PartSpec } from 'src/templates/noteTemplate';
import type { RunFacts } from 'src/templates/runVariables';
import {
	buildTemplatePrompt,
	readTemplateAnswer,
	templateAnswerShape,
	transcriptForModel,
} from 'src/transcription/templatePrompt';

const facts: RunFacts = {
	title: 'Weekly sync',
	notePath: '',
	recordingName: 'a.webm',
	recordingPath: 'a.webm',
	recordingLink: '[[a.webm]]',
	recordedAt: Date.UTC(2026, 8, 22, 10),
	durationSeconds: 125,
	language: 'de',
	participants: ['Anna', 'Ben'],
	speakers: [],
	dictionary: [],
	tags: [],
	properties: {},
};

/**
 * A part with the settings every part has and the ones given.
 * @param overrides - The settings that differ
 */
function spec(overrides: Partial<PartSpec>): PartSpec {
	return {
		name: 'summary',
		instruction: '',
		format: 'prose',
		empty: 'remove',
		separate: false,
		asksModel: true,
		options: {},
		...overrides,
	};
}

const transcript = {
	speakers: ['Anna'],
	segments: [
		{ start: 0, end: 4, text: ' Hello. ', speaker: 'Anna' },
		{ start: 65, end: 70, text: 'Bye.' },
	],
};

describe('buildTemplatePrompt', () => {
	/**
	 * The system prompt of a call for one part.
	 * @param overrides - The part's settings
	 */
	function systemFor(overrides: Partial<PartSpec>): string {
		return buildTemplatePrompt({
			parts: [{ spec: spec(overrides), instruction: 'The part.' }],
			facts,
			glossary: [],
			transcript,
		}).system;
	}

	it.each([
		['date', 'Answer with the date alone, as YYYY-MM-DD.'],
		[
			'number',
			'Answer with the number alone, in digits, with a dot for decimals and no separator between thousands.',
		],
		['list', 'Put each item on a line of its own, starting with "- ".'],
	] as const)(
		'asks for a %s in the form it is read from',
		(propertyKind, request) => {
			expect(systemFor({ property: 'p', propertyKind })).toContain(
				`${request}\nThe part.`,
			);
		},
	);

	it('leaves the form of a list to a format that writes one', () => {
		const system = systemFor({
			format: 'bullets',
			property: 'p',
			propertyKind: 'list',
		});

		expect(system).toContain('without list markers.\nThe part.');
		expect(system).not.toContain('starting with "- "');
	});

	it('describes every part with its contract, limit, language and instruction', () => {
		const prompt = buildTemplatePrompt({
			parts: [
				{ spec: spec({}), instruction: 'What matters.' },
				{
					spec: spec({
						name: 'actions',
						format: 'bullets',
						max: 5,
						language: 'English',
					}),
					instruction: 'Who does what.',
				},
				{
					spec: spec({ name: 'odd', format: 'nope' }),
					instruction: '',
				},
			],
			facts,
			glossary: ['Kubernetes'],
			transcript,
		});

		expect(prompt.system).toContain('Answer with one JSON object');
		expect(prompt.system).toContain(
			'Title: Weekly sync\nRecorded: 2026-09-22\nLength: 2:05\nParticipants: Anna, Ben',
		);
		expect(prompt.system).toContain(
			'spell it as in this list: Kubernetes.',
		);
		expect(prompt.system).toContain('Write every value in de, unless');
		expect(prompt.system).toContain(
			'"summary": a string of Markdown paragraphs.\nWhat matters.',
		);
		expect(prompt.system).toContain(
			'"actions": an array of strings, one per point, without list markers.\nAt most 5 items, the most important first.\nWrite it in English.\nWho does what.',
		);
		expect(prompt.system).toContain(
			'"odd": a string of Markdown paragraphs.',
		);
		expect(prompt.user).toBe('[0:00] Anna: Hello.\n[1:05] Bye.');
	});

	it('leaves out the facts and terms it does not have', () => {
		const prompt = buildTemplatePrompt({
			parts: [{ spec: spec({}), instruction: 'x' }],
			facts: {
				...facts,
				recordedAt: null,
				durationSeconds: null,
				participants: [],
				language: '',
			},
			glossary: [],
			transcript: { speakers: [], segments: [] },
		});

		expect(prompt.system).toContain(
			'About the recording:\nTitle: Weekly sync\n\n',
		);
		expect(prompt.system).not.toContain('spell it');
		expect(prompt.system).toContain('in the language of the transcript');
		expect(prompt.user).toBe('');
	});

	it.each([new Date(2026, 10, 29, 0, 30), new Date(2026, 10, 29, 23, 30)])(
		'tells the local date of a recording made at %s',
		(when) => {
			const prompt = buildTemplatePrompt({
				parts: [],
				facts: { ...facts, recordedAt: when.getTime() },
				glossary: [],
				transcript,
			});

			expect(prompt.system).toContain('Recorded: 2026-11-29');
		},
	);
});

describe('transcriptForModel', () => {
	it('writes hours when the recording runs that long', () => {
		expect(
			transcriptForModel({
				speakers: [],
				segments: [
					{ start: 5, end: 6, text: 'a' },
					{ start: 3700, end: 3720, text: 'b' },
				],
			}),
		).toBe('[0:00:05] a\n[1:01:40] b');
	});
});

describe('readTemplateAnswer', () => {
	it.each([
		[
			'a fenced answer',
			'```json\n{"summary": "S", "actions": ["a"], "extra": 1}\n```',
			'S',
			['a'],
		],
		[
			'a fenced answer whose value holds a fence',
			'```json\n{"summary": "Run it:\\n```bash\\nnpm test\\n```", "actions": ["Ben ships"]}\n```',
			'Run it:\n```bash\nnpm test\n```',
			['Ben ships'],
		],
		[
			'an answer whose value holds an inline fence',
			'{"summary": "Use ```npm test``` first.", "actions": ["x"]}',
			'Use ```npm test``` first.',
			['x'],
		],
	])(
		'reads the value of every part the model answered in %s',
		(_title, output, summary, actions) => {
			const answers = readTemplateAnswer(output, [
				'summary',
				'actions',
				'missing',
			]);

			expect([...(answers ?? [])]).toEqual([
				['summary', summary],
				['actions', actions],
			]);
		},
	);

	it.each([
		['plain text', 'Just the summary.', 'Just the summary.'],
		['a bare list', 'Sure: ["a", "b"]', ['a', 'b']],
		['an object under another key', '{"result": ["a"]}', ['a']],
	])(
		'reads %s as the answer of a call of one part',
		(_title, output, value) => {
			expect(
				readTemplateAnswer(output, ['summary'])?.get('summary'),
			).toEqual(value);
		},
	);

	it.each([
		['without a JSON object', 'text'],
		[
			'with an object naming none of them',
			'{"result": {"a": "A", "b": "B"}}',
		],
	])('fails a call of several parts answered %s', (_title, output) => {
		expect(readTemplateAnswer(output, ['a', 'b'])).toBeUndefined();
	});

	it('fails a call answered with blank text, as DeepSeek sends what was not JSON', () => {
		expect(readTemplateAnswer('  \n ', ['summary'])).toBeUndefined();
	});

	it('reads nothing it cannot place', () => {
		expect(readTemplateAnswer('{"x": 1, "y": 2}', ['a'])?.size).toBe(0);
	});
});

describe('templateAnswerShape', () => {
	it('has a key per part, and the columns a table names', () => {
		const shape = templateAnswerShape([
			{ spec: spec({}), instruction: '' },
			{
				spec: spec({
					name: 'risks',
					format: 'table',
					options: { columns: 'Risk, Owner' },
				}),
				instruction: '',
			},
		]);

		expect(shape.schema).toEqual({
			type: 'object',
			properties: {
				summary: { type: 'string' },
				risks: {
					type: 'array',
					items: {
						type: 'object',
						properties: {
							Risk: { type: 'string' },
							Owner: { type: 'string' },
						},
					},
				},
			},
		});
	});
});
