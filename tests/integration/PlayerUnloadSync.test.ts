/**
 * Turning the plugin off while a recording plays, with the real registrar,
 * player and registry: the open note is rebuilt while the registry still
 * knows the playback, or the player on its way out has no position to save.
 * @jest-environment jsdom
 */

import type { WorkspaceLeaf } from 'obsidian';
import { partial } from '../helpers/doubles';
import { mountEmbed, RECORDING } from '../helpers/mountedEmbed';
import { tick } from '../helpers/playbackHarness';

afterEach(() => {
	document.body.innerHTML = '';
});

it('keeps the position of a recording that plays when the plugin is turned off', async () => {
	const rebuildView = jest.fn(() => {
		sut.unloadPlayer();
	});
	const sut = await mountEmbed([
		partial<WorkspaceLeaf & { rebuildView: () => void }>({ rebuildView }),
	]);
	const { audio, positions, registrar } = sut;
	// A browser reports a pause in a later task, not inside pause(). The shared
	// double reports it at once, which saves the position in any order.
	jest.mocked(audio.pause).mockImplementation(() => {
		setTimeout(() => audio.dispatchEvent(new Event('pause')), 0);
	});

	await audio.play();
	audio.currentTime = 40;
	registrar.dispose();
	await tick();

	expect(rebuildView).toHaveBeenCalledTimes(1);
	expect(positions.get(RECORDING)).toBe(40);
});
