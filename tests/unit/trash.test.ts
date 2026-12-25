/**
 * Tests the one way the plugin sends a file to the trash: whatever the app
 * answers for a file that stayed, the caller gets a throw, so nothing after
 * the call can take the file for gone.
 * @module tests/unit/trash.test
 */

import { FileNotTrashedError, moveToTrash } from 'src/obsidian/trash';
import { createFile, createMockApp, refuseTrash } from '../helpers/createApp';

const file = createFile('Recordings/take.webm');

describe('moving a file to the trash', () => {
	it.each([
		{ name: 'true, as Obsidian 1.15.1 and later do', answer: true },
		{ name: 'nothing, as the older apps do', answer: undefined },
	])('resolves when the app answers $name', async ({ answer }) => {
		// The installed typings promise a boolean, which the older apps never
		// answered, so the double takes this one untyped.
		const trashFile = jest.fn().mockResolvedValue(answer);
		const { app } = createMockApp({ fileManager: { trashFile } });

		await expect(moveToTrash(app, file)).resolves.toBeUndefined();

		expect(trashFile).toHaveBeenCalledWith(file);
	});

	it('throws naming the file when the app answers that it stayed', async () => {
		const { app } = createMockApp();
		refuseTrash(app);

		await expect(moveToTrash(app, file)).rejects.toThrow(
			new FileNotTrashedError(file.path),
		);
	});

	it('passes on what the app rejects with', async () => {
		const { app, mock } = createMockApp();
		mock.fileManager.trashFile.mockRejectedValue(new Error('locked'));

		await expect(moveToTrash(app, file)).rejects.toThrow('locked');
	});
});

describe('the error for a file that stayed', () => {
	it('says in one sentence which file is still there', () => {
		expect(new FileNotTrashedError(file.path).message).toBe(
			'Recordings/take.webm could not be moved to the trash and is still in the vault.',
		);
	});
});
