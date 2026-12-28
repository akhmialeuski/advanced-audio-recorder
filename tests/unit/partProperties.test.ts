/**
 * Unit tests for the properties a note template's parts write.
 * @module tests/unit/partProperties.test
 */

import { collectParts } from 'src/templates/noteTemplate';
import { noteProperties } from 'src/templates/partProperties';

describe('noteProperties', () => {
	const specs = collectParts(
		[
			'{{#part "summary" property="summary"}}The points.{{/part}}',
			'{{#part "risks" property="risks"}}The risks.{{/part}}',
			'{{#part "people" property="people" as="list"}}Who spoke.{{/part}}',
			'{{#part "topics" property="topics" as="list" max=1}}The topics.{{/part}}',
			'{{#part "own" property="own" as="list" max=2 model=false}}a, b, c{{/part}}',
			'{{#part "body"}}In the body.{{/part}}',
		].join('\n'),
		{},
	);

	it('gives each part sent to a property its result, as text or as its type', () => {
		const results = new Map([
			['summary', '  Ship on Friday.  '],
			['risks', ''],
			['people', '- Anna\n- Ben'],
			['topics', '- Budget\n- Hiring'],
			['own', 'a, b, c'],
			['body', 'Stays in the note.'],
		]);

		// A part that found nothing leaves the property as the note had it.
		expect(noteProperties(specs, results)).toEqual({
			summary: 'Ship on Friday.',
			people: ['Anna', 'Ben'],
			topics: ['Budget'],
			own: ['a', 'b'],
		});
	});
});
