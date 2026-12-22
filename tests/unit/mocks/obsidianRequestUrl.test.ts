/**
 * Contract tests for `requestUrl` in the obsidian mock.
 * @module tests/unit/mocks/obsidianRequestUrl.test
 */

import { __setRequestUrlHandler, requestUrl } from '../../mocks/obsidian';

describe('requestUrl', () => {
	it('takes a bare address as a request for it', async () => {
		const handler = jest.fn(() => ({ status: 200, headers: {}, text: '' }));
		__setRequestUrlHandler(handler);

		await requestUrl('https://example.com/a');

		expect(handler).toHaveBeenCalledWith({ url: 'https://example.com/a' });
	});
});
