/**
 * A notice with buttons, the one way the plugin shows one.
 *
 * On a phone, Obsidian 1.16.2 hands a notice to the system to draw, but only
 * one made of text and of the buttons Obsidian adds itself. A single element
 * of the plugin's own keeps the notice, and every other one on screen, inside
 * the page. The one exception is a `<progress>` with nothing but its value.
 * The method that adds a button is missing from the published typings, so it is
 * declared here, as read from Obsidian 1.16.2.
 * @module obsidian/actionNotice
 */

import { ButtonComponent, Notice, requireApiVersion } from 'obsidian';

/** An action a notice offers: a button, and what pressing it does. */
export interface NoticeAction {
	readonly label: string;
	readonly run: () => void;
}

/** A notice with buttons, on screen until it is hidden or its time is up. */
export interface ActionNotice {
	/**
	 * Rewrites the text and leaves the buttons.
	 * @param text - What the notice says now
	 * @param fraction - The share of the work done, 0 to 1, drawn as a bar;
	 *   without it there is none
	 */
	setText(text: string, fraction?: number): void;
	hide(): void;
}

declare module 'obsidian' {
	interface Notice {
		/** Adds a button that takes the notice down and then answers. */
		addButton(text: string, callback: () => void): this;
	}
}

/**
 * The app whose own notice buttons can be reached from the keyboard. Older
 * ones have the buttons too, as bare elements that take no focus, and draw
 * every notice in the page, so there the plugin's own button is the better one.
 */
const NATIVE_BUTTONS_SINCE = '1.16.2';

/**
 * Shows a notice with a button for each action. Pressing one takes the notice
 * down and then runs the action, which is what Obsidian's own buttons do. A
 * notice answers one press, and none once it is hidden.
 * @param text - What the notice says
 * @param actions - The buttons, in order
 * @param duration - How long it stays, in milliseconds; 0 until hidden
 */
export function showActionNotice(
	text: string,
	actions: readonly NoticeAction[],
	duration: number,
): ActionNotice {
	// A notice still answers while it slides away, so a press that comes after
	// it was hidden or pressed must not run anything more
	let open = true;
	const answered = actions.map(({ label, run }) => ({
		label,
		run: () => {
			if (open) {
				open = false;
				run();
			}
		},
	}));

	const shown = requireApiVersion(NATIVE_BUTTONS_SINCE)
		? withNativeButtons(text, answered, duration)
		: withOwnButtons(text, answered, duration);

	return {
		setText: (next, fraction) => {
			shown.setText(next, fraction);
		},
		hide: () => {
			open = false;
			shown.hide();
		},
	};
}

/**
 * A text with the bar of the work done under it. The bar has no class and no
 * other attribute, which would keep the notice inside the page of a phone.
 * @param text - What the notice says
 * @param fraction - The share done, 0 to 1
 */
function textWithBar(
	text: string,
	fraction: number | undefined,
): string | DocumentFragment {
	if (fraction === undefined) {
		return text;
	}

	return createFragment((fragment) => {
		fragment.append(text);
		fragment.createEl('progress', { attr: { value: fraction, max: 1 } });
	});
}

/** The notice as Obsidian builds it, which a phone can show natively. */
function withNativeButtons(
	text: string,
	actions: readonly NoticeAction[],
	duration: number,
): ActionNotice {
	const notice = new Notice(text, duration);

	for (const { label, run } of actions) {
		notice.addButton(label, run);
	}

	return {
		setText: (next, fraction) => {
			notice.setMessage(textWithBar(next, fraction));
		},
		hide: () => {
			notice.hide();
		},
	};
}

/** The notice with native button elements styled as links. */
function withOwnButtons(
	text: string,
	actions: readonly NoticeAction[],
	duration: number,
): ActionNotice {
	const textEl = createSpan({ text });
	const fragment = createFragment();
	fragment.append(textEl);

	for (const { label, run } of actions) {
		const actionEl = createSpan();
		new ButtonComponent(actionEl)
			.setButtonText(label)
			.setClass('aar-notice-action')
			.onClick(() => {
				notice.hide();
				run();
			});
		fragment.append(' ', actionEl);
	}

	const notice = new Notice(fragment, duration);

	return {
		setText: (next, fraction) => {
			textEl.setText(textWithBar(next, fraction));
		},
		hide: () => {
			notice.hide();
		},
	};
}
