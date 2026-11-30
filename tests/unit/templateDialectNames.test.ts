/**
 * Unit tests for the names a template may use against the helpers it may
 * call. Handlebars resolves a bare name as a helper before it reads the
 * context, so a variable or a field named after a helper can never be read:
 * `{{time}}` inside `{{#each turns}}` wrote the wall clock, not the turn.
 * Every name of every dialect, at every depth, is checked here at once.
 * @module tests/unit/templateDialectNames.test
 */

import { PROFILE_KINDS } from 'src/settings/profileKinds';
import { BUILT_IN_HELPERS } from 'src/templates/templateAnalysis';
import type { TemplateCatalog } from 'src/templates/templateCatalog';
import { TRANSCRIPT_HELPER } from 'src/templates/transcriptPart';

/**
 * Names that are a helper on purpose: `{{transcript}}` is the helper that
 * writes the transcript, and the variable only describes it.
 */
const WRITTEN_BY_THEIR_HELPER: ReadonlySet<string> = new Set([
	TRANSCRIPT_HELPER,
]);

/**
 * Every name of a catalogue with its path, fields of lists and objects too.
 * @param catalog - The names one level holds
 * @param prefix - The path of the level
 */
function namesOf(
	catalog: TemplateCatalog,
	prefix = '',
): { readonly path: string; readonly name: string }[] {
	return catalog.flatMap((variable) => [
		{ path: `${prefix}${variable.name}`, name: variable.name },
		...namesOf(variable.fields ?? [], `${prefix}${variable.name}.`),
	]);
}

describe('the names of every template dialect', () => {
	const dialects = PROFILE_KINDS.flatMap((kind) =>
		kind.template ? [[kind.id, kind.template] as const] : [],
	);

	it('covers the dialects that have fields below the top level', () => {
		expect(
			dialects.some(([, dialect]) =>
				dialect.variables.some((variable) => variable.fields),
			),
		).toBe(true);
	});

	it.each(dialects)('%s names nothing after a helper', (_id, dialect) => {
		const helpers = new Set([
			...BUILT_IN_HELPERS,
			...dialect.helpers().map((helper) => helper.name),
		]);
		expect(
			namesOf(dialect.variables)
				.filter(
					({ path, name }) =>
						helpers.has(name) && !WRITTEN_BY_THEIR_HELPER.has(path),
				)
				.map(({ path }) => path),
		).toEqual([]);
	});
});
