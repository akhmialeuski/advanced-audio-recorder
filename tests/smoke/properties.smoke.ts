/**
 * The type Obsidian gives a property from the value a note template writes.
 * @module tests/smoke/properties.smoke
 */

import { browser, expect } from '@wdio/globals';
import { propertyValue } from 'src/templates/propertyValues';

/** What the check reads of the app's record of property types. */
interface PropertyTypes {
	metadataTypeManager: {
		getPropertyInfo(name: string): { widget?: string } | undefined;
	};
}

/** The values as the plugin writes them, each under the name of its type. */
const WRITTEN = {
	number: propertyValue('42', 'number'),
	checkbox: propertyValue('yes', 'checkbox'),
	multitext: propertyValue('Anna, [[Ben]]', 'list'),
	date: propertyValue('2026-12-27T14:05:00', 'date'),
	datetime: propertyValue('2026-12-27 14:05:00', 'datetime'),
	text: propertyValue('42', 'text'),
};

describe('the properties a note template writes', () => {
	before(async () => {
		await browser.reloadObsidian({ vault: 'tests/smoke/vault' });
	});

	it('have the type the template names, with none registered', async () => {
		const names = Object.keys(WRITTEN);

		await browser.executeObsidian(async ({ app }, values) => {
			const note = await app.vault.create('Typed.md', '');
			await app.fileManager.processFrontMatter(
				note,
				(frontmatter: Record<string, unknown>) => {
					for (const [type, value] of Object.entries(values)) {
						frontmatter[`aar-${type}`] = value;
					}
				},
			);
		}, WRITTEN);

		const types = () =>
			browser.executeObsidian(({ app }, asked) => {
				const { metadataTypeManager } = app as unknown as PropertyTypes;
				return asked.map(
					(type) =>
						metadataTypeManager.getPropertyInfo(`aar-${type}`)
							?.widget,
				);
			}, names);

		// Until the note is indexed, the app calls every one of them text.
		await browser.waitUntil(async () => (await types())[0] !== 'text');
		expect(await types()).toEqual(names);
	});
});
