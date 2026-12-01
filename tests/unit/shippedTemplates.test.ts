/**
 * Unit tests for the note templates the plugin ships: each one checks clean
 * against the action items profile it names, asks for the parts its kind of
 * recording is about, and every page that shows one in full shows it as it
 * ships.
 * @module tests/unit/shippedTemplates.test
 */

import { readdirSync, readFileSync } from 'fs';
import { join } from 'path';
import {
	declaredParts,
	checkNoteTemplate,
} from 'src/templates/noteTemplateCheck';
import {
	ACTION_ITEMS_PROFILE_NAME,
	SHIPPED_TEMPLATES,
} from 'src/templates/shippedTemplates';
import { describeProblem } from 'src/templates/templateAnalysis';

/** The documentation, whose pages show templates by hand. */
const DOCS = join(__dirname, '..', '..', 'docs');

/** Every handlebars block of every page of the documentation. */
const SHOWN = readdirSync(DOCS, { recursive: true, encoding: 'utf8' })
	.filter((file) => file.endsWith('.md'))
	.flatMap((file) =>
		[
			...readFileSync(join(DOCS, file), 'utf8').matchAll(
				/```handlebars\n([\s\S]*?)\n```/g,
			),
		].map(([, block = '']) => ({ file, block })),
	);

describe('the shipped note templates', () => {
	it.each(SHIPPED_TEMPLATES.map((template) => [template.name, template]))(
		'%s checks clean',
		(_name, template) => {
			expect(
				checkNoteTemplate(
					template.body,
					(name) => name === ACTION_ITEMS_PROFILE_NAME,
				).map(describeProblem),
			).toEqual([]);
		},
	);

	it.each([
		[
			'Daily sync',
			['summary:bullets', 'actions:tasks', 'blockers:bullets'],
		],
		[
			'Architecture discussion',
			[
				'decisions:decisions',
				'questions:bullets',
				'actions:tasks',
				'terms:terms',
			],
		],
		['Lecture', ['notes:outline', 'terms:terms', 'questions:numbered']],
		['Interview', ['topics:bullets', 'quotes:quotes', 'actions:tasks']],
		['One-on-one', ['discussed:bullets', 'actions:tasks', 'next:bullets']],
	])('%s asks for its own parts', (name, parts) => {
		const template = SHIPPED_TEMPLATES.find((each) => each.name === name);

		expect(
			declaredParts(template?.body ?? '').map(
				(part) => `${part.name ?? ''}:${part.format}`,
			),
		).toEqual(parts);
	});

	// A page shows a template by copying it, and nothing else ties the copy
	// to the code: the daily sync on two pages lost a sentence that way. A
	// block holding a template's first part is that template shown in full.
	it.each(SHIPPED_TEMPLATES.map((template) => [template.name, template]))(
		'%s is shown in the documentation as it ships',
		(_name, template) => {
			const first =
				template.body
					.split('\n')
					.find((line) => /^\{\{#?part /.test(line)) ?? '';

			expect(
				SHOWN.filter(({ block }) => block.includes(first)).map(
					({ file, block }) => ({ file, body: `${block}\n` }),
				),
			).toEqual(
				SHOWN.filter(({ block }) => block.includes(first)).map(
					({ file }) => ({ file, body: template.body }),
				),
			);
		},
	);

	it('shows the daily sync in full where the documentation says so', () => {
		const daily = SHIPPED_TEMPLATES.find(
			(template) => template.name === 'Daily sync',
		);

		expect(
			SHOWN.filter(({ block }) => `${block}\n` === daily?.body).map(
				({ file }) => file,
			),
		).toEqual(
			expect.arrayContaining([
				'llm-post-processing.md',
				join('dev', 'template-notation.md'),
			]),
		);
	});

	it('gives every template a fixed id of its own', () => {
		const ids = SHIPPED_TEMPLATES.map((template) => template.id);

		expect(new Set(ids).size).toBe(ids.length);
		expect(ids.every((id) => id.startsWith('shipped-llm-template-'))).toBe(
			true,
		);
	});
});
