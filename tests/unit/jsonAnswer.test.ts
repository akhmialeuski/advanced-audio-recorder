/**
 * Unit tests for finding the JSON in a model's answer.
 * @module tests/unit/jsonAnswer.test
 */

import { parseJsonAnswer } from 'src/transcription/llm/jsonAnswer';

describe('parseJsonAnswer', () => {
	it.each([
		['prose around an array', 'Here: [1, 2] done', 'array', [1, 2]],
		['a fenced object', '```json\n{"a": 1}\n```', 'object', { a: 1 }],
		['a bare object', '{"a": [1]}', 'object', { a: [1] }],
	] as const)(
		'answers the value of the kind asked for in %s',
		(_title, output, kind, expected) => {
			expect(
				kind === 'array'
					? parseJsonAnswer(output, kind)
					: parseJsonAnswer(output, kind),
			).toEqual(expected);
		},
	);

	it('answers nothing for broken JSON or none at all', () => {
		expect(parseJsonAnswer('{"a": }', 'object')).toBeUndefined();
		expect(parseJsonAnswer('[1,]', 'array')).toBeUndefined();
		expect(parseJsonAnswer('} reversed {', 'object')).toBeUndefined();
		expect(parseJsonAnswer('nothing', 'object')).toBeUndefined();
	});

	it('never answers with a code block quoted inside the answer', () => {
		expect(
			parseJsonAnswer(
				'For {date}: {"summary": "Send ```{}``` to reset."}',
				'object',
			),
		).toBeUndefined();
		expect(
			parseJsonAnswer(
				'Chapters [draft]: [{"time": 0, "title": "Use ```[1]```"}]',
				'array',
			),
		).toBeUndefined();
	});

	it('reads the one object a model wrapped in an array', () => {
		expect(parseJsonAnswer('[{"a": 1}]', 'object')).toEqual({ a: 1 });
	});

	it.each([
		[
			'a fenced answer whose value holds a fence',
			'```json\n{"summary": "Run it:\\n```bash\\nnpm test\\n```", "actions": ["Ben ships"]}\n```',
			{
				summary: 'Run it:\n```bash\nnpm test\n```',
				actions: ['Ben ships'],
			},
		],
		[
			'an answer whose value holds an inline fence',
			'{"summary": "Use ```npm test``` first.", "actions": ["x"]}',
			{ summary: 'Use ```npm test``` first.', actions: ['x'] },
		],
		[
			'an answer whose value holds JSON in a fence of its own',
			'{"summary": "Send ```{}``` to reset."}',
			{ summary: 'Send ```{}``` to reset.' },
		],
		[
			'a fenced answer after a sentence with brackets',
			'For {date}:\n```json\n{"a": 1}\n```',
			{ a: 1 },
		],
		[
			'a fenced answer whose value holds a fence, after such a sentence',
			'For {date}:\n```json\n{"summary": "Run ```npm test``` first."}\n```',
			{ summary: 'Run ```npm test``` first.' },
		],
		[
			'a fence labelled in capitals',
			'For {date}:\n```JSON\n{"a": 1}\n```',
			{ a: 1 },
		],
		[
			'a fence with the label of another language',
			'For {date}:\n```javascript\n{"a": 1}\n```',
			{ a: 1 },
		],
		[
			'a fence that closes on the last line of the answer',
			'For {date}:\n```json\n{"a": 1}```',
			{ a: 1 },
		],
		[
			'a fence that opens on the line of the sentence',
			'For {date}: ```json\n{"a": 1}\n```',
			{ a: 1 },
		],
		[
			'a fenced answer after a block that is no answer',
			'For {date}:\n```bash\necho {}{}\n```\n```json\n{"a": 1}\n```',
			{ a: 1 },
		],
	])('reads %s', (_title, output, expected) => {
		expect(parseJsonAnswer(output, 'object')).toEqual(expected);
	});
});
