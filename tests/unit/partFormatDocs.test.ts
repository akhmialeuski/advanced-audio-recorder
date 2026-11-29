/**
 * The examples of the part formats in the documentation, checked against the
 * code: each example's model answer, read and written by its format, has to
 * come out as the Markdown the page shows, so the page cannot drift from what
 * the plugin writes.
 * @module tests/unit/partFormatDocs.test
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { formatOf, partFormats } from 'src/templates/partFormats';
import { formatTimecode } from 'src/utils/TimeUtils';

/** The page that shows every format by example. */
const PAGE = readFileSync(
	join(__dirname, '..', '..', 'docs', 'llm-post-processing.md'),
	'utf8',
);

/**
 * One example: a line naming the format and its settings, the model's answer
 * in a json block, then the Markdown in a markdown block.
 */
const EXAMPLE =
	/^`(\w+)`((?: with `[^`]+`)?):\n\n```json\n([\s\S]*?)\n```\n\n(?:<!-- prettier-ignore -->\n)?```markdown\n([\s\S]*?)\n```$/gm;

/** The examples on the page, by format. */
const examples = [...PAGE.matchAll(EXAMPLE)].map(
	([, id = '', settings = '', answer = '', markdown = '']) => ({
		id,
		options: Object.fromEntries(
			[...settings.matchAll(/(\w+)="([^"]*)"/g)].map(([, key, value]) => [
				key,
				value,
			]),
		),
		answer: JSON.parse(answer) as unknown,
		markdown,
	}),
);

/**
 * A link to a moment as a run writes it for a recording named standup.webm.
 * @param seconds - The moment
 */
function link(seconds: number): string {
	return `[[standup.webm#t=${String(seconds)}|${formatTimecode(seconds)}]]`;
}

describe('the examples of the part formats', () => {
	it('show every format once', () => {
		expect(examples.map((example) => example.id)).toEqual(
			partFormats().map((format) => format.id),
		);
	});

	it.each(examples.map((example) => [example.id, example]))(
		'show what %s writes',
		(_id, { id, options, answer, markdown }) => {
			const format = formatOf(id);
			const shape = { options, links: link };

			expect(format.render(format.read(answer, shape), shape)).toBe(
				markdown,
			);
		},
	);
});
