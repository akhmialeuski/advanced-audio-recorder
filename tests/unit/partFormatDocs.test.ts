/**
 * The examples of the part formats in the documentation, checked against the
 * code: every format and every shape a choice of it gives has an example, and
 * each example's model answer, written the way a run writes a part, has to
 * come out as the Markdown the page shows, so the page cannot drift from what
 * the plugin writes.
 * @module tests/unit/partFormatDocs.test
 */

import { readFileSync } from 'fs';
import { join } from 'path';
import { CALLOUT_FORMAT, partFormats } from 'src/templates/partFormats';
import { renderPart } from 'src/transcription/templatePass';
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
			const spec = {
				name: id,
				instruction: '',
				format: id,
				empty: 'remove',
				separate: false,
				asksModel: true,
				options,
			};

			expect(renderPart(spec, answer, { links: link })).toBe(markdown);
		},
	);

	// A part of any format takes the callout settings, so a format that wrote
	// a callout by a setting of its own would be a second way to the same
	// note, and the two together would nest one callout in the other. The
	// examples show every value of every choice a format takes.
	it.each(
		examples
			.filter(
				({ id, options }) =>
					id !== CALLOUT_FORMAT && !('callout' in options),
			)
			.map((example) => [example.id, example]),
	)('leave the callout of %s to the callout settings', (_id, example) => {
		expect(example.markdown).not.toMatch(/^> \[!/m);
	});
});
