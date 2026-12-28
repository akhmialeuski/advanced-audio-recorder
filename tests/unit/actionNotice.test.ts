/**
 * The notice with buttons: Obsidian's own ones where the keyboard reaches
 * them, which is also what a phone shows natively, and the plugin's before.
 * @module tests/unit/actionNotice.test
 */

import { showActionNotice } from 'src/obsidian/actionNotice';
import { JobProgressNotice } from 'src/ui/JobProgressNotice';
import { CancellationSource } from 'src/utils/cancellation';
import { at } from '../helpers/assertions';
import { el } from '../helpers/dom';
import { noticeButtons, pressNotice } from '../helpers/notices';
import { MODAL } from '../helpers/selectors';
import {
	__setApiVersion,
	noticeInstances,
	noticeText,
} from '../mocks/obsidian';

/** What a notice reads without the labels of its own-built buttons. */
function said(index: number): string {
	return noticeText(at(noticeInstances, index)).replace(/ Cancel$/, '');
}

describe.each(['1.14.4', '1.16.2'])('a notice with buttons in %s', (app) => {
	beforeEach(() => {
		__setApiVersion(app);
	});

	it('takes the notice down and runs the action that was pressed', () => {
		const first = jest.fn();
		const second = jest.fn();

		showActionNotice(
			'Two ways',
			[
				{ label: 'One', run: first },
				{ label: 'Two', run: second },
			],
			5000,
		);
		const notice = at(noticeInstances, 0);

		expect(notice.timeout).toBe(5000);
		expect(noticeButtons(notice)).toEqual(['One', 'Two']);

		pressNotice(notice, 'Two');

		expect(notice.hide).toHaveBeenCalledTimes(1);
		expect(first).not.toHaveBeenCalled();
		expect(second).toHaveBeenCalledTimes(1);
	});

	it('keeps the buttons when the text is rewritten', () => {
		const shown = showActionNotice(
			'Before',
			[{ label: 'Cancel', run: jest.fn() }],
			0,
		);

		shown.setText('After');

		expect(said(0)).toBe('After');
		expect(noticeButtons(at(noticeInstances, 0))).toEqual(['Cancel']);
	});

	it('answers no press once it is hidden', () => {
		const run = jest.fn();
		const shown = showActionNotice(
			'Working',
			[{ label: 'Cancel', run }],
			0,
		);

		shown.hide();
		pressNotice(at(noticeInstances, 0), 'Cancel');

		expect(run).not.toHaveBeenCalled();
	});

	it('answers one press', () => {
		const run = jest.fn();
		showActionNotice('Working', [{ label: 'Cancel', run }], 0);
		const notice = at(noticeInstances, 0);

		pressNotice(notice, 'Cancel');
		pressNotice(notice, 'Cancel');

		expect(run).toHaveBeenCalledTimes(1);
	});

	it('says a cancelled job is winding up until the job is over', () => {
		const cancellation = new CancellationSource();
		const job = new JobProgressNotice('Splitting', cancellation);
		job.setProgress('part 1');
		expect(said(0)).toBe('Splitting: part 1');

		pressNotice(at(noticeInstances, 0), 'Cancel');
		job.setProgress('part 2');

		const windingUp = at(noticeInstances, 1);
		expect(cancellation.token.signal?.aborted).toBe(true);
		expect(said(1)).toBe('Splitting: cancelling...');
		expect(noticeButtons(windingUp)).toEqual([]);

		job.hide();

		expect(windingUp.hide).toHaveBeenCalledTimes(1);
	});
});

describe('what a phone can show natively', () => {
	it('is text and the buttons of the app, with no element of ours', () => {
		__setApiVersion('1.16.2');

		showActionNotice('Plain', [{ label: 'Act', run: jest.fn() }], 0);
		const notice = at(noticeInstances, 0);

		expect(notice.initialMessage).toBe('Plain');
		expect(notice.addButton).toHaveBeenCalledTimes(1);
	});

	it('is one bar beside the text, with nothing on it but its value', () => {
		__setApiVersion('1.16.2');
		const job = new JobProgressNotice(
			'Converting',
			new CancellationSource(),
		);

		job.setProgress('40%', 0.4);
		const { message } = at(noticeInstances, 0);
		const parts = Array.from((message as DocumentFragment).childNodes);
		const bar = parts[1] as HTMLProgressElement;

		expect(parts.map((part) => part.nodeName)).toEqual([
			'#text',
			'PROGRESS',
		]);
		expect(bar.getAttributeNames().sort()).toEqual(['max', 'value']);
		expect(bar.value / bar.max).toBeCloseTo(0.4);

		job.setProgress('Saving...');

		expect(at(noticeInstances, 0).message).toBe('Converting: Saving...');
	});
});

describe('what an app before 1.16.2 gets', () => {
	it('is a button of the plugin that the keyboard reaches', () => {
		__setApiVersion('1.16.1');

		showActionNotice('Plain', [{ label: 'Act', run: jest.fn() }], 0);
		const notice = at(noticeInstances, 0);
		const button = el(
			notice.initialMessage as DocumentFragment,
			MODAL.noticeAction,
		);

		expect(notice.addButton).not.toHaveBeenCalled();
		expect(button.tagName).toBe('BUTTON');
	});
});
