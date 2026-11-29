/**
 * The examples of the part formats in the documentation, checked against the
 * code: every format and every shape a choice of it gives has an example, and
 * each example's model answer, read and written by its format, has to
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
	it('show every format, and every value of every choice it takes', () => {
		const shown = new Set(
			examples.flatMap(({ id, options }) => [
				id,
				...Object.entries(options).map(
					([name, value]) => `${id} ${name}=${value}`,
				),
			]),
		);
		// The first value of a choice is the one a part without the setting
		// writes, so the example without it shows it.
		const wanted = partFormats().flatMap((format) => [
			format.id,
			...format.options.flatMap((setting) =>
				setting.kind === 'choice'
					? setting.values
							.slice(1)
							.map(
								(value) =>
									`${format.id} ${setting.name}=${value}`,
							)
					: [],
			),
		]);

		expect(wanted.filter((entry) => !shown.has(entry))).toEqual([]);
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
