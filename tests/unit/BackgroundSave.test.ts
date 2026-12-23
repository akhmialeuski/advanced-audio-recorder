/**
 * Tests for the saves nobody waits for: what the user hears when they fail.
 * @module tests/unit/BackgroundSave.test
 */

import {
	BackgroundSave,
	SAVING_BLOCKED_NOTICE,
} from 'src/settings/BackgroundSave';
import { noticeMessages } from '../mocks/obsidian';

/** A background save over a disk that takes everything until told not to. */
function createSut(): { background: BackgroundSave; save: jest.Mock } {
	const save = jest.fn().mockResolvedValue(true);
	return { background: new BackgroundSave(save), save };
}

describe('BackgroundSave', () => {
	it('says nothing about a save that went through', async () => {
		const { background } = createSut();

		await background.run();

		expect(noticeMessages()).toEqual([]);
	});

	it('logs every failure and shows the first', async () => {
		const log = jest
			.spyOn(console, 'error')
			.mockImplementation(() => undefined);
		const { background, save } = createSut();
		save.mockRejectedValue(new Error('disk full'));

		await background.run();
		await background.run();

		expect(log).toHaveBeenCalledTimes(2);
		expect(noticeMessages()).toEqual([
			expect.stringContaining('could not be saved: disk full'),
		]);
	});

	it('shows a failure again once a save went through in between', async () => {
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
		const { background, save } = createSut();
		save.mockRejectedValue(new Error('disk full'));
		await background.run();

		background.saved();
		await background.run();

		expect(noticeMessages()).toHaveLength(2);
	});

	it('says once that saving is blocked', async () => {
		const { background, save } = createSut();
		save.mockResolvedValue(false);

		await background.run();
		await background.run();

		expect(noticeMessages()).toEqual([SAVING_BLOCKED_NOTICE]);
	});
});
