/**
 * Tests for the surfaces that show the recorder's state, without the plugin:
 * which of several things going on the status bar shows, and that nothing is
 * shown once the plugin is gone. What each surface looks like has its own
 * suites, and the wiring to a loaded plugin is covered end to end.
 * @jest-environment jsdom
 */

import { IDLE_SAVE_STATE } from 'src/recording/RecordingSaveQueue';
import { RecordingStatus } from 'src/types';
import {
	type RecordingSurfaces,
	type StatusBarState,
	statusBarSubject,
} from 'src/ui/RecordingSurfaces';
import { noticeInstances, noticeMessages } from '../mocks/obsidian';
import { useMobilePlatform } from '../helpers/platform';
import { makePlaybackState } from '../helpers/playbackHarness';
import { createRecordingSurfaces } from '../helpers/recordingSurfaces';
import { savingState } from '../helpers/saveStateFixtures';

const { Idle, Recording, Paused, Saving, Interrupted } = RecordingStatus;

/** Nothing going on. */
const QUIET: StatusBarState = {
	recording: Idle,
	quickNote: { status: Idle },
	saves: IDLE_SAVE_STATE,
	playback: null,
	transcriptions: [],
};

/** A minimized transcription at the given percentage. */
function minimized(percent: number): StatusBarState['transcriptions'][number] {
	return {
		progress: { percent, description: `Transcribing ${String(percent)}` },
		restore: jest.fn(),
	};
}

const FIRST = minimized(10);
const LAST = minimized(20);
const QUICK_NOTE = { status: Recording };
const SAVES = savingState();
const PLAYBACK = makePlaybackState();
const TRANSCRIPTIONS = [FIRST, LAST];

describe('the one thing the status bar shows', () => {
	// Every row holds everything that ranks below what it shows, so a rank
	// that slips shows the wrong subject somewhere.
	it.each([
		{
			name: 'a recording over everything else',
			state: {
				recording: Recording,
				quickNote: QUICK_NOTE,
				saves: SAVES,
				playback: PLAYBACK,
				transcriptions: TRANSCRIPTIONS,
			},
			shown: { kind: 'recording', status: Recording },
		},
		{
			name: 'a paused recording like a running one',
			state: { recording: Paused, playback: PLAYBACK },
			shown: { kind: 'recording', status: Paused },
		},
		{
			name: 'a dictation over what runs behind it',
			state: {
				quickNote: QUICK_NOTE,
				saves: SAVES,
				playback: PLAYBACK,
				transcriptions: TRANSCRIPTIONS,
			},
			shown: { kind: 'quickNote', quickNote: QUICK_NOTE },
		},
		{
			name: 'a dictation being processed like one being spoken',
			state: { quickNote: { status: Saving }, saves: SAVES },
			shown: { kind: 'quickNote', quickNote: { status: Saving } },
		},
		{
			name: 'a save over playback',
			state: {
				saves: SAVES,
				playback: PLAYBACK,
				transcriptions: TRANSCRIPTIONS,
			},
			shown: { kind: 'saves', saves: SAVES },
		},
		{
			name: 'the save of an interrupted recording like any other',
			state: {
				saves: savingState({ status: Interrupted }),
				playback: PLAYBACK,
			},
			shown: {
				kind: 'saves',
				saves: savingState({ status: Interrupted }),
			},
		},
		{
			name: 'playback over a minimized transcription',
			state: { playback: PLAYBACK, transcriptions: TRANSCRIPTIONS },
			shown: { kind: 'playback', playback: PLAYBACK },
		},
		{
			name: 'the transcription updated last',
			state: { transcriptions: TRANSCRIPTIONS },
			shown: { kind: 'transcription', transcription: LAST },
		},
		{
			name: 'nothing when nothing goes on',
			state: {},
			shown: { kind: 'nothing' },
		},
	] satisfies {
		name: string;
		state: Partial<StatusBarState>;
		shown: ReturnType<typeof statusBarSubject>;
	}[])('is $name', ({ state, shown }) => {
		expect(statusBarSubject({ ...QUIET, ...state })).toEqual(shown);
	});
});

describe('the surfaces of the recorder', () => {
	it('fall back to the transcription before the one that was cleared', () => {
		const { surfaces, bar } = createRecordingSurfaces();
		const first = surfaces.backgroundProgress();
		const second = surfaces.backgroundProgress();
		first.show(FIRST.progress, FIRST.restore);
		second.show(LAST.progress, LAST.restore);

		second.clear();

		expect(bar.textContent).toContain(FIRST.progress.description);
	});

	it('keep the transcription shown when a job is cleared twice', () => {
		const { surfaces, bar } = createRecordingSurfaces();
		const first = surfaces.backgroundProgress();
		first.show(FIRST.progress, FIRST.restore);
		const second = surfaces.backgroundProgress();
		second.show(LAST.progress, LAST.restore);

		first.clear();
		first.clear();

		expect(bar.textContent).toContain(LAST.progress.description);
	});

	it('show the playback that started during a recording once it ends', () => {
		const { surfaces, bar } = createRecordingSurfaces();
		surfaces.showRecording(Recording);
		const recording = bar.innerHTML;

		surfaces.showPlayback(PLAYBACK);
		expect(bar.innerHTML).toBe(recording);
		surfaces.showRecording(Idle);

		expect(bar).toHaveControl('Stop playback');
	});

	it('tell the panels of the capture and of its saves', () => {
		const { surfaces, onRecordingStateChange } = createRecordingSurfaces();

		surfaces.showRecording(Recording);
		surfaces.showSaves(SAVES);

		expect(onRecordingStateChange).toHaveBeenCalledTimes(2);
	});

	it('register the quick note button once, however often it is offered', () => {
		const { surfaces, buttons } = createRecordingSurfaces();
		surfaces.offerQuickNote(false);
		expect(buttons).toHaveLength(1);

		surfaces.offerQuickNote(true);
		surfaces.offerQuickNote(false);
		surfaces.offerQuickNote(true);

		expect(buttons).toHaveLength(2);
	});
});

describe('the surfaces once the plugin is gone', () => {
	it.each([
		{
			name: 'a new state of the capture',
			report: (surfaces: RecordingSurfaces): void => {
				surfaces.showRecording(Recording);
			},
		},
		{
			name: 'a save',
			report: (surfaces: RecordingSurfaces): void => {
				surfaces.showSaves(SAVES);
			},
		},
		{
			name: 'a quick note',
			report: (surfaces: RecordingSurfaces): void => {
				surfaces.showQuickNote(Recording, undefined);
			},
		},
		{
			name: 'playback',
			report: (surfaces: RecordingSurfaces): void => {
				surfaces.showPlayback(PLAYBACK);
			},
		},
		{
			name: 'a minimized transcription',
			report: (surfaces: RecordingSurfaces): void => {
				surfaces.backgroundProgress().show(LAST.progress, LAST.restore);
			},
		},
	])('show nothing of $name', ({ report }) => {
		useMobilePlatform();
		const { surfaces, bar, buttons, onRecordingStateChange, unload } =
			createRecordingSurfaces();
		unload();
		const before = [bar, ...buttons].map((el) => el.outerHTML);

		report(surfaces);

		expect([bar, ...buttons].map((el) => el.outerHTML)).toEqual(before);
		expect(onRecordingStateChange).not.toHaveBeenCalled();
		expect(noticeInstances).toHaveLength(0);
	});

	it('take the notice of a quick note with them', () => {
		useMobilePlatform();
		const { surfaces, unload } = createRecordingSurfaces();
		surfaces.showQuickNote(Recording, undefined);
		expect(noticeMessages()).toEqual([
			'Quick note: recording. Run the command again to stop.',
		]);

		unload();

		expect(noticeInstances[0]?.hide).toHaveBeenCalledTimes(1);
	});
});
