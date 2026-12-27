/**
 * The copy kept beside a JSON file of the plugin.
 * @module tests/unit/jsonBackup.test
 */

import { App } from 'obsidian';
import { JsonBackup } from 'src/utils/jsonBackup';

describe('the copy of a file without a known place', () => {
	it('is neither read, written nor removed', async () => {
		const app = new App();
		const calls = (['read', 'write', 'remove'] as const).map((name) =>
			jest.spyOn(app.vault.adapter, name),
		);
		const backup = new JsonBackup(app, 'settings', () => null);

		expect(await backup.write({ kept: true })).toBe(false);
		await backup.remove();

		expect(await backup.read()).toBeUndefined();
		for (const call of calls) {
			expect(call).not.toHaveBeenCalled();
		}
	});
});
