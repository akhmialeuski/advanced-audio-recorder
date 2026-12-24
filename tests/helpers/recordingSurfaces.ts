/**
 * The real surfaces of the recorder over a plugin that is only as real as they
 * need, for the suites that read what they show.
 * @module tests/helpers/recordingSurfaces
 */

import { RecordingStatus } from 'src/types';
import {
	RecordingSurfaces,
	type RecordingSurfacesHost,
} from 'src/ui/RecordingSurfaces';
import { defaultSettings } from './settingsFixtures';

/** The surfaces of a plugin that is loaded until the test says otherwise. */
export function createRecordingSurfaces(): {
	surfaces: RecordingSurfaces;
	bar: HTMLElement;
	buttons: HTMLElement[];
	onRecordingStateChange: jest.Mock;
	/** Marks the plugin unloaded and runs what it was asked to release. */
	unload: () => void;
} {
	const bar = createDiv();
	const buttons: HTMLElement[] = [];
	const releases: (() => void)[] = [];
	const onRecordingStateChange = jest.fn();
	let unloaded = false;

	const host: RecordingSurfacesHost = {
		plugin: {
			addRibbonIcon: () => {
				const button = createDiv();
				buttons.push(button);
				return button;
			},
			addStatusBarItem: () => bar,
			registerInterval: (id) => {
				window.clearInterval(id);
				return id;
			},
		},
		pluginName: 'Recorder',
		isUnloaded: () => unloaded,
		releaseOnUnload: (release) => {
			releases.push(release);
		},
		getSettings: defaultSettings,
		recorder: () => {
			throw new Error('No button was pressed');
		},
		quickNote: () => ({
			toggle: () => Promise.resolve(),
			liveStats: () => null,
			getStatus: () => RecordingStatus.Idle,
		}),
		openMarkerModal: jest.fn(),
		onBannerAnchorChange: jest.fn(),
		onRecordingStateChange,
	};

	const surfaces = new RecordingSurfaces(host);
	surfaces.addRecorderButton();
	surfaces.addStatusBar();

	return {
		surfaces,
		bar,
		buttons,
		onRecordingStateChange,
		unload: () => {
			unloaded = true;
			releases.forEach((release) => {
				release();
			});
		},
	};
}
