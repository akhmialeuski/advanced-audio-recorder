/**
 * Sends the app to the background and back, the way a phone does it.
 * @module tests/helpers/appBackground
 */

/**
 * Changes whether the document is on the screen and says so.
 * @param state - What the document is from now on
 */
function become(state: DocumentVisibilityState): void {
	jest.spyOn(document, 'visibilityState', 'get').mockReturnValue(state);
	document.dispatchEvent(new Event('visibilitychange'));
}

/** Another app comes in front, or the screen is locked. */
export function leaveApp(): void {
	become('hidden');
}

/** The user comes back. */
export function returnToApp(): void {
	become('visible');
}
