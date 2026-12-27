/**
 * Reads and presses the buttons of a recorded notice, whether the app added
 * them (Obsidian 1.16.2) or the plugin built its own.
 * @module tests/helpers/notices
 */

import type { NoticeInstance } from '../mocks/obsidian';
import { defined } from './assertions';
import { allEls } from './dom';
import { MODAL } from './selectors';

/** The buttons the plugin built into the notice's own message. */
function ownButtons(notice: NoticeInstance): HTMLElement[] {
	return notice.initialMessage instanceof DocumentFragment
		? allEls(notice.initialMessage, MODAL.noticeAction)
		: [];
}

/**
 * The labels of a notice's buttons, in order.
 * @param notice - A recorded notice
 */
export function noticeButtons(notice: NoticeInstance): string[] {
	return [
		...notice.buttons.map(({ label }) => label),
		...ownButtons(notice).map((button) => button.textContent ?? ''),
	];
}

/**
 * Presses a notice's button.
 * @param notice - A recorded notice
 * @param label - What the button says
 */
export function pressNotice(notice: NoticeInstance, label: string): void {
	const native = notice.buttons.find((button) => button.label === label);
	if (native) {
		native.press();
		return;
	}

	defined(
		ownButtons(notice).find((button) => button.textContent === label),
	).click();
}
