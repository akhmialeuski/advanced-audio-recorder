/**
 * The properties a note template writes: the results of the parts it sends to
 * the note's frontmatter rather than its body.
 *
 * A summary in the body is text; the same summary in a property is data a
 * Dataview query or a Bases table reads. The value is written as the text the
 * part came to, or as the type its `as` setting names, and a list keeps no
 * more items than `max` lets it.
 * @module templates/partProperties
 */

import type { PartSpec } from './noteTemplate';
import { limited } from './partRenderers';
import { propertyValue, type PropertyValue } from './propertyValues';

/** Properties of a note, by name, as a template wrote them. */
export type NoteProperties = Readonly<Record<string, PropertyValue>>;

/**
 * Whether a value is a list.
 * @param value - The value of a property
 */
function isList(value: PropertyValue): value is readonly string[] {
	return Array.isArray(value);
}

/**
 * A part's result as its property holds it. A format cuts the lists it writes
 * itself; a list read from text, a model's or the part's own, is cut here.
 * @param spec - The part
 * @param result - Its result, trimmed
 */
function valueOf(spec: PartSpec, result: string): PropertyValue {
	const value = propertyValue(result, spec.propertyKind);
	return isList(value) ? limited(value, spec) : value;
}

/**
 * The properties a template's parts came to: each part with a property set,
 * whose result is not empty. A part that found nothing leaves the property as
 * the note had it.
 * @param specs - The parts of the template
 * @param results - Every part's result, by name
 */
export function noteProperties(
	specs: readonly PartSpec[],
	results: ReadonlyMap<string, string>,
): NoteProperties {
	const properties: Record<string, PropertyValue> = {};
	for (const spec of specs) {
		const value = results.get(spec.name)?.trim() ?? '';
		if (spec.property !== undefined && value !== '') {
			properties[spec.property] = valueOf(spec, value);
		}
	}
	return properties;
}
