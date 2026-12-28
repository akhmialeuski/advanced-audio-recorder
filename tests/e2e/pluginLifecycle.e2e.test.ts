/**
 * The plugin from load to unload, driven the way Obsidian drives it.
 *
 * Every other suite starts partway in: it builds a service and exercises it.
 * Nothing had ever loaded the plugin, run a command out of the palette, and
 * unloaded it again - which is why main.ts sat at 51% functions with its
 * command callbacks, its teardown, and the closures it hands to its services
 * all unexecuted.
 *
 * These tests reach the plugin only through what Obsidian offers a user: the
 * command palette, the ribbon icon, the settings tab, and the lifecycle hooks.
 * @module tests/e2e/pluginLifecycle.e2e.test
 */

import { COMMAND_IDS } from 'src/constants';
import { at } from '../helpers/assertions';
import { asMockPlugin, startPlugin } from '../helpers/obsidianMock';
import { setPlatform } from '../helpers/platform';
import { showDeviceSelectionModal } from 'src/ui/DeviceSelectionModal';
import { RecordingManager } from 'src/recording/RecordingManager';
import { App, prepareSimpleSearch } from 'obsidian';
import AudioRecorderPlugin from 'src/main';
import { DEFAULT_SETTINGS } from 'src/settings/settingsSchema';
import { validateSettings } from 'src/settings/settingsValidation';
import { drainPromises } from '../helpers/async';
import { loadPlugin, MANIFEST } from '../helpers/pluginHarness';
import { RecordingStatus } from 'src/types';
import type { PlaybackControlsState } from 'src/player/playbackControls';
import { makePlaybackState } from '../helpers/playbackHarness';
import type { RecordingSaveResult } from 'src/types';
import { TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import { TranscriptionModal } from 'src/ui/TranscriptionModal';
import { transcribeFile } from 'src/transcription/runTranscription';
import { asMockVault } from '../helpers/obsidianMock';
// The double itself is the one every e2e suite is mocked with; its shape is
// declared there rather than restated per suite.
import type { RecorderDouble } from '../mocks/modules/recordingManager';
import type { RegistrarDouble } from '../mocks/modules/enhancedPlayerRegistrar';
import { EnhancedPlayerRegistrar } from 'src/player/EnhancedPlayerRegistrar';

jest.mock('src/ui/TranscriptionModal', () => ({
	TranscriptionModal: jest
		.fn()
		.mockImplementation(() => ({ open: jest.fn() })),
}));
// The engine is never reached: a run started from the command line goes on
// after the command answers, and what the pipeline does is its own suites'.
jest.mock('src/transcription/runTranscription', () => ({
	transcribeFile: jest.fn(() => new Promise(() => undefined)),
}));
jest.mock('src/recording/silentChannelDetector', () => ({
	detectSilentChannel: jest.fn().mockResolvedValue(null),
}));

// The plugin's collaborators are each covered by their own suite. What is
// under test here is the wiring between them, so they are recorded rather
// than reproduced.
jest.mock('src/ui/DeviceSelectionModal', () => ({
	showDeviceSelectionModal: jest.fn().mockResolvedValue(undefined),
}));

/**
 * The recording manager the plugin built.
 * @returns The double, so a test can script it or assert on it
 */
function recorder(): RecorderDouble {
	return at(jest.mocked(RecordingManager).mock.results, 0)
		.value as RecorderDouble;
}

/**
 * The player registrar the plugin built.
 * @returns The double, so a test can assert on it
 */
function registrar(): RegistrarDouble {
	return at(jest.mocked(EnhancedPlayerRegistrar).mock.results, 0).value;
}

describe('loading the plugin', () => {
	it('registers the recording commands in the palette', async () => {
		const { plugin } = await loadPlugin();

		const ids = asMockPlugin(plugin).registeredCommands.map(
			(command) => command.id,
		);
		expect(ids).toContain(COMMAND_IDS.startStopRecording);
		expect(ids).toContain(COMMAND_IDS.pauseResumeRecording);
		expect(ids).toContain(COMMAND_IDS.addRecordingMarker);
		expect(ids).toContain(COMMAND_IDS.selectAudioInputDevice);
	});

	it('registers every file action as a command, so each is hotkey-assignable', async () => {
		const { plugin } = await loadPlugin();

		const ids = asMockPlugin(plugin).registeredCommands.map(
			(command) => command.id,
		);
		expect(ids).toContain(COMMAND_IDS.convertAudioFormat);
		expect(ids).toContain(COMMAND_IDS.splitAudio);
		expect(ids).toContain(COMMAND_IDS.transcribeAudio);
	});

	it('gives every command a name', async () => {
		const { plugin } = await loadPlugin();

		for (const command of asMockPlugin(plugin).registeredCommands) {
			expect(command.name).not.toBe('');
		}
	});

	it('gives every command words of both languages that its name lacks', async () => {
		const { plugin } = await loadPlugin();

		for (const { name, aliases = [] } of asMockPlugin(plugin)
			.registeredCommands) {
			const words = aliases.join(' ');
			expect(words).toMatch(/[a-z]/);
			expect(words).toMatch(/[\u0430-\u044f]/);
			expect(
				aliases.filter((alias) =>
					name.toLowerCase().includes(alias.toLowerCase()),
				),
			).toEqual([]);
		}
	});

	// Obsidian finds an alias that holds every word of the query, so the noun does not find the verb, nor one direction the other.
	it.each([
		['расшифровать', 'Transcribe audio'],
		['расшифровка', 'Transcribe audio'],
		['распознавание речи', 'Transcribe audio'],
		['расшифровка папки', 'Transcribe every recording in a folder'],
		['повторная расшифровка', 'Transcribe the parts that failed'],
		['начать запись', 'Start/stop recording'],
		['остановить запись', 'Start/stop recording'],
		['начать диктовку', 'Start/stop quick note'],
		['остановить диктовку', 'Start/stop quick note'],
		['приостановить запись', 'Pause/resume recording'],
		['продолжить запись', 'Pause/resume recording'],
		['воспроизвести', 'Play/pause playback'],
		['приостановить воспроизведение', 'Play/pause playback'],
		['выключить звук', 'Mute/unmute playback'],
		['включить звук', 'Mute/unmute playback'],
		['sound on', 'Mute/unmute playback'],
		['конвертация', 'Convert audio format'],
		['очистить звук', 'Clean up audio'],
		['удаление записи', 'Delete recording'],
		['перемотка назад', 'Skip playback back'],
		['перемотать вперед', 'Skip playback forward'],
		['ускорение', 'Increase playback speed'],
		['замедление', 'Decrease playback speed'],
		['повтор главы', 'Repeat current chapter'],
		['поиск закладок', 'Search markers and chapters'],
		['выбор микрофона', 'Select audio input device'],
		['объединение строк', 'Merge selected lines into one'],
		['закладка', 'Add bookmark at current playback position'],
		['метка', 'Add marker/chapter at current position'],
		['открыть панель', 'Open the recording panel'],
		['показать очередь', 'Show the transcription queue'],
		['показать что нового', "Show what's new"],
		['перейти к следующей главе', 'Go to next chapter'],
	])('is searched with "%s" and offers "%s"', async (query, expected) => {
		const { plugin } = await loadPlugin();

		const matches = prepareSimpleSearch(query);
		const found = asMockPlugin(plugin)
			.registeredCommands.filter(({ aliases = [] }) =>
				aliases.some((alias) => matches(alias) !== null),
			)
			.map(({ name }) => name);

		expect(found).toContain(expected);
	});

	it('registers no command twice', async () => {
		const { plugin } = await loadPlugin();

		const ids = asMockPlugin(plugin).registeredCommands.map(
			(command) => command.id,
		);
		expect(new Set(ids).size).toBe(ids.length);
	});

	it('adds the ribbon icon, the status bar item, and the settings tab', async () => {
		const { plugin } = await loadPlugin();
		const mock = asMockPlugin(plugin);

		expect(mock.ribbonIcons).toHaveLength(1);
		expect(mock.statusBarItems).toHaveLength(1);
		expect(mock.settingTabs).toHaveLength(1);
	});

	it('keeps the live-stats pump on an interval it can release', async () => {
		const { plugin } = await loadPlugin();

		expect(asMockPlugin(plugin).registeredIntervals.length).toBeGreaterThan(
			0,
		);
	});
});

describe('the command line', () => {
	it('registers the CLI commands the desktop app answers', async () => {
		const { plugin } = await loadPlugin();

		expect(
			asMockPlugin(plugin).registeredCliCommands.map(
				(command) => command.id,
			),
		).toEqual([
			MANIFEST.id,
			...[
				'record',
				'stop',
				// The recording session
				'toggle-recording',
				'quick-note',
				'pause',
				'recording-marker',
				'recording-bookmark',
				'recording-chapter',
				'device',
				// A recording, directly or through its note
				'info',
				'convert',
				'split',
				'cleanup',
				'transcribe',
				'retry-failed',
				'speakers',
				'chapters',
				'structure',
				'export-chapters',
				'delete',
				'delete-with-links',
				// Transcript lines
				'split-line',
				'merge-lines',
				// The playback running in the app
				'play-pause',
				'stop-playback',
				'skip-back',
				'skip-forward',
				'mute',
				'speed-up',
				'slow-down',
				'previous-chapter',
				'next-chapter',
				'loop-chapter',
				// A point of a recording
				'add-bookmark',
				'add-chapter',
				'timestamp-link',
				// A folder, the vault, the plugin
				'transcribe-folder',
				'markers',
				'queue',
				'panel',
				'base',
				'whats-new',
			].map((name) => `${MANIFEST.id}:${name}`),
		]);
	});

	it('answers every palette command on the command line too', async () => {
		// One registry puts an action on both; a palette command with no
		// command-line twin would be an action added past it.
		const { plugin } = await loadPlugin();
		const mock = asMockPlugin(plugin);

		expect(mock.registeredCliCommands).toHaveLength(
			mock.registeredCommands.length + 3,
		);
	});

	it('starts a recording from the command line', async () => {
		const { plugin } = await loadPlugin();
		recorder().getStatus.mockReturnValue(RecordingStatus.Idle);

		await asMockPlugin(plugin).invokeCliCommand(`${MANIFEST.id}:record`);

		expect(recorder().startRecording).toHaveBeenCalledTimes(1);
	});

	it('stops one from the command line', async () => {
		const { plugin } = await loadPlugin();
		recorder().getStatus.mockReturnValue(RecordingStatus.Recording);

		await asMockPlugin(plugin).invokeCliCommand(`${MANIFEST.id}:stop`);

		expect(recorder().stopRecording).toHaveBeenCalledTimes(1);
	});

	it('answers with the state the recorder is in', async () => {
		const { plugin } = await loadPlugin();
		recorder().getStatus.mockReturnValue(RecordingStatus.Recording);

		await expect(
			asMockPlugin(plugin).invokeCliCommand(MANIFEST.id),
		).resolves.toBe('Recording.');
	});

	it('names the stored format while nothing is recording', async () => {
		const { plugin } = await loadPlugin({ recordingFormat: 'mp3' });
		recorder().getStatus.mockReturnValue(RecordingStatus.Idle);

		await expect(
			asMockPlugin(plugin).invokeCliCommand(MANIFEST.id),
		).resolves.toBe('Idle. A recording started now is saved as MP3.');
	});

	/** The recording every transcribe case names on the command line. */
	const RECORDING = 'recordings/standup.webm';

	/** Stored settings a transcription could actually run on. */
	const transcribable = {
		transcriptionEnabled: true,
		transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
		whisperApiKey: 'sk-test',
	};

	/**
	 * Runs the transcribe command over a vault holding one recording. The
	 * settings are what each case is about; the vault, the load and the
	 * invocation around them are the same every time.
	 * @param stored - What data.json holds for this case
	 * @param file - Path to name on the command line, defaulting to the seeded
	 *   recording
	 * @returns The line the command answered with, and the loaded plugin
	 */
	async function transcribeFromCli(
		stored: Record<string, unknown>,
		file: string = RECORDING,
	): Promise<{ answer: string; plugin: AudioRecorderPlugin }> {
		const app = new App();
		asMockVault(app.vault).seed([{ path: RECORDING }]);
		const { plugin } = await loadPlugin(stored, app);
		const answer = await asMockPlugin(plugin).invokeCliCommand(
			`${MANIFEST.id}:transcribe`,
			{ file },
		);
		return { answer, plugin };
	}

	it('transcribes a vault file named on the command line', async () => {
		const { answer, plugin } = await transcribeFromCli(transcribable);

		expect(answer).toBe(`Started transcribing ${RECORDING} in Obsidian.`);
		// The run is under way with no dialog, on the settings of the vault.
		expect(jest.mocked(TranscriptionModal)).toHaveBeenCalledTimes(0);
		expect(jest.mocked(transcribeFile)).toHaveBeenCalledTimes(1);
		const [, getSettings, file] = at(
			jest.mocked(transcribeFile).mock.calls,
			0,
		);
		expect(file.path).toBe(RECORDING);
		expect(getSettings().whisperApiKey).toBe(plugin.settings.whisperApiKey);
	});

	it('refuses a path the vault holds no audio file at', async () => {
		const { answer } = await transcribeFromCli(
			transcribable,
			'notes/agenda.md',
		);

		expect(answer).toBe('No file named "notes/agenda.md" in this vault.');
		expect(jest.mocked(transcribeFile)).toHaveBeenCalledTimes(0);
	});

	it('refuses to transcribe on settings a run would be refused on', async () => {
		// Transcription off in this vault: the palette hides the action, and
		// the command line says why instead of starting a run that would
		// bill an engine it cannot reach.
		const { answer } = await transcribeFromCli({
			transcriptionEnabled: false,
		});

		expect(answer).toBe('Transcription is switched off in settings.');
		expect(jest.mocked(transcribeFile)).toHaveBeenCalledTimes(0);
	});

	it('refuses to transcribe on an engine with no key', async () => {
		const { answer } = await transcribeFromCli({
			...transcribable,
			whisperApiKey: '',
		});

		expect(answer).toContain('API key');
		expect(jest.mocked(transcribeFile)).toHaveBeenCalledTimes(0);
	});
});

describe('enabling the plugin deliberately', () => {
	it("opens the plugin's own settings tab", async () => {
		// The one moment Obsidian says a plugin may engage with the user, and
		// the settings dialog is already open on Community plugins.
		const app = new App();
		const openTabById = jest.fn();
		app.setting = { open: jest.fn(), openTabById };
		const { plugin } = await loadPlugin(null, app);

		plugin.onUserEnable();
		await drainPromises();

		expect(openTabById).toHaveBeenCalledWith(MANIFEST.id);
	});

	it('leaves the settings closed when it was unloaded meanwhile', async () => {
		const app = new App();
		const openTabById = jest.fn();
		app.setting = { open: jest.fn(), openTabById };
		const { plugin } = await loadPlugin(null, app);

		plugin.onUserEnable();
		asMockPlugin(plugin).unload();
		await drainPromises();

		expect(openTabById).not.toHaveBeenCalled();
	});

	it('survives a build whose settings dialog it cannot reach', async () => {
		// The dialog is internal API; the onboarding is not worth a load
		// failure if it is gone.
		const { plugin } = await loadPlugin();

		// A rejection nobody handles would fail the run.
		expect(() => {
			plugin.onUserEnable();
		}).not.toThrow();
		await drainPromises();
	});
});

describe('the recording commands', () => {
	it('starts and stops recording from the palette', async () => {
		const { plugin } = await loadPlugin();

		asMockPlugin(plugin).invokeCommand(COMMAND_IDS.startStopRecording);

		expect(recorder().toggleRecording).toHaveBeenCalledTimes(1);
	});

	it('pauses and resumes from the palette', async () => {
		const { plugin } = await loadPlugin();
		recorder().isSessionActive.mockReturnValue(true);

		const available = asMockPlugin(plugin).invokeCommand(
			COMMAND_IDS.pauseResumeRecording,
		);

		expect(available).toBe(true);
		expect(recorder().togglePauseResume).toHaveBeenCalledTimes(1);
	});

	it('hides the pause command while no session is running', async () => {
		const { plugin } = await loadPlugin();
		recorder().isSessionActive.mockReturnValue(false);

		const available = asMockPlugin(plugin).invokeCommand(
			COMMAND_IDS.pauseResumeRecording,
		);

		// Nothing to pause, so the key bound to it belongs to whatever else
		// claims it until a session starts.
		expect(available).toBe(false);
		expect(recorder().togglePauseResume).not.toHaveBeenCalled();
	});

	it('hides the marker command while no recording can take one', async () => {
		const { plugin } = await loadPlugin();
		recorder().canDropMarker.mockReturnValue(false);

		const available = asMockPlugin(plugin).invokeCommand(
			COMMAND_IDS.addRecordingMarker,
		);

		// A palette entry that does nothing is worse than no entry.
		expect(available).toBe(false);
		expect(recorder().captureMarkerDraft).not.toHaveBeenCalled();
	});

	it('offers the marker command once a recording can take one', async () => {
		const { plugin } = await loadPlugin();
		recorder().canDropMarker.mockReturnValue(true);

		const available = asMockPlugin(plugin).invokeCommand(
			COMMAND_IDS.addRecordingMarker,
		);

		expect(available).toBe(true);
		expect(recorder().captureMarkerDraft).toHaveBeenCalledTimes(1);
	});

	it('drops the marker command when the recorder has no draft to give', async () => {
		const { plugin } = await loadPlugin();
		recorder().canDropMarker.mockReturnValue(true);
		recorder().captureMarkerDraft.mockReturnValue(null);

		expect(() => {
			asMockPlugin(plugin).invokeCommand(COMMAND_IDS.addRecordingMarker);
		}).not.toThrow();
	});
});

describe('the device selection command', () => {
	it('is hidden on a device that records from the default microphone', async () => {
		const { plugin } = await loadPlugin();
		setPlatform({ isMobile: true, isMobileApp: true });

		const available = asMockPlugin(plugin).invokeCommand(
			COMMAND_IDS.selectAudioInputDevice,
		);

		expect(available).toBe(false);
		expect(showDeviceSelectionModal).not.toHaveBeenCalled();
	});

	it('opens the picker on a device that can choose an input', async () => {
		const { plugin } = await loadPlugin();
		setPlatform({ isMobile: false, isMobileApp: false });

		const available = asMockPlugin(plugin).invokeCommand(
			COMMAND_IDS.selectAudioInputDevice,
		);

		expect(available).toBe(true);
		expect(showDeviceSelectionModal).toHaveBeenCalledTimes(1);
	});

	it('remembers the device that was picked', async () => {
		const { plugin, saveData } = await loadPlugin();
		// The first run of a version records it as announced, which is a write
		// of its own during load. Forgotten here so the count below belongs to
		// the choice this test drives.
		saveData.mockClear();
		setPlatform({ isMobile: false, isMobileApp: false });
		asMockPlugin(plugin).invokeCommand(COMMAND_IDS.selectAudioInputDevice);
		const [, onPicked] = at(
			jest.mocked(showDeviceSelectionModal).mock.calls,
			0,
		);

		await onPicked('usb-mic', 'USB Microphone');

		expect(plugin.settings.audioDeviceId).toBe('usb-mic');
		expect(saveData).toHaveBeenCalledTimes(1);
	});
});

describe('unloading the plugin', () => {
	it('releases the recorder', async () => {
		const { plugin } = await loadPlugin();

		plugin.unload();

		expect(recorder().cleanup).toHaveBeenCalledTimes(1);
	});

	it('releases the player registrar', async () => {
		const { plugin } = await loadPlugin();

		plugin.unload();

		expect(registrar().dispose).toHaveBeenCalledTimes(1);
	});

	it('leaves the ribbon icon and status bar of a live recording for Obsidian to remove', async () => {
		// Both are taken out of the window with the plugin, so the teardown
		// draws nothing on them, whatever the recorder reports while it is
		// being released.
		const { plugin } = await loadPlugin();
		const mock = asMockPlugin(plugin);
		const bar = at(mock.statusBarItems, 0);
		const [, , onStatusChange] = at(
			jest.mocked(RecordingManager).mock.calls,
			0,
		);

		onStatusChange(RecordingStatus.Recording);
		expect(at(mock.ribbonIcons, 0).el.classList).toContain('is-recording');

		const drawn = [...bar.children];
		expect(drawn.length).toBeGreaterThan(0);

		recorder().cleanup.mockImplementation(() => {
			onStatusChange(RecordingStatus.Idle);
		});

		plugin.unload();

		expect([...bar.children]).toEqual(drawn);
		expect(at(mock.ribbonIcons, 0).el.classList).toContain('is-recording');
	});

	it('draws nothing for a playback that ends with the player', async () => {
		// Disposing the registrar stops what is playing, and it says so to the
		// status bar the way any stop does.
		const { plugin } = await loadPlugin();
		const bar = at(asMockPlugin(plugin).statusBarItems, 0);
		const onPlayback = at(
			registrar().subscribePlayback.mock.calls,
			0,
		)[0] as (state: PlaybackControlsState | null) => void;

		onPlayback(makePlaybackState());
		const drawn = [...bar.children];
		expect(drawn.length).toBeGreaterThan(0);

		registrar().dispose.mockImplementation(() => {
			onPlayback(null);
		});

		plugin.unload();

		expect([...bar.children]).toEqual(drawn);
	});

	it('releases nothing a second time', async () => {
		const { plugin } = await loadPlugin();
		plugin.unload();

		plugin.unload();

		expect(recorder().cleanup).toHaveBeenCalledTimes(1);
	});
});

describe('loading the plugin when its stored settings are unusable', () => {
	/**
	 * Loads the plugin over a data.json read that misbehaves.
	 * @param loadData - Stands in for Obsidian's data.json read
	 * @returns The loaded plugin
	 */
	async function loadOverBadData(
		loadData: jest.Mock,
	): Promise<AudioRecorderPlugin> {
		const plugin = new AudioRecorderPlugin(new App(), MANIFEST);
		const persistence = plugin as unknown as Record<string, unknown>;
		persistence.loadData = loadData;
		persistence.saveData = jest.fn().mockResolvedValue(undefined);
		await startPlugin(plugin);
		return plugin;
	}

	it.each([
		{
			name: 'the read itself fails',
			loadData: (): jest.Mock =>
				jest.fn().mockRejectedValue(new Error('vault is read-only')),
		},
		{
			name: 'data.json holds a string',
			loadData: (): jest.Mock => jest.fn().mockResolvedValue('nonsense'),
		},
		{
			name: 'data.json holds a number',
			loadData: (): jest.Mock => jest.fn().mockResolvedValue(42),
		},
		{
			name: 'data.json holds a list',
			loadData: (): jest.Mock => jest.fn().mockResolvedValue([]),
		},
	])('still loads when $name', async ({ loadData }) => {
		// data.json is a file on disk that a sync conflict, a failed write, or
		// a hand edit can leave in any shape. A plugin that throws out of
		// onload is a plugin Obsidian shows as broken with no way back, so
		// every one of these has to degrade to the defaults instead.
		const plugin = await loadOverBadData(loadData());

		expect(plugin.settings.recordingFormat).toBe(
			DEFAULT_SETTINGS.recordingFormat,
		);
		expect(plugin.settings.bitrate).toBe(DEFAULT_SETTINGS.bitrate);
		// Degrading is only useful if the plugin is still operable afterwards.
		expect(
			asMockPlugin(plugin).registeredCommands.map(
				(command) => command.id,
			),
		).toContain(COMMAND_IDS.startStopRecording);
	});

	it('loads with a setting of the wrong type, and refuses to record on it', async () => {
		// The merge is a spread over the defaults, so a value of the wrong
		// type survives it rather than being replaced. That is deliberate -
		// the merge is not a schema - and it is why the settings are
		// validated again before a recording starts, which is the point this
		// pins: the plugin comes up, and the bad value never reaches
		// MediaRecorder as audioBitsPerSecond.
		const plugin = await loadOverBadData(
			jest.fn().mockResolvedValue({
				bitrate: 'loud',
				audioDeviceId: 'mic-1',
			}),
		);

		expect(plugin.settings.bitrate).toBe('loud');
		expect(() => {
			validateSettings(plugin.settings);
		}).toThrow(expect.objectContaining({ field: 'bitrate' }));
	});
});

describe('work still in flight when the plugin is unloaded', () => {
	it('releases the recorder even mid-recording', async () => {
		// Disabling a plugin does not wait for the recording to finish, and
		// the capture has to be released either way - a microphone left open
		// by a plugin that is gone can only be freed by restarting Obsidian.
		const { plugin } = await loadPlugin();
		recorder().getStatus.mockReturnValue(RecordingStatus.Recording);

		plugin.unload();

		expect(recorder().cleanup).toHaveBeenCalledTimes(1);
	});

	it('paints no status change that arrives after the teardown', async () => {
		// The recorder's stop sequence is asynchronous, so a status change can
		// land after onunload. Obsidian has detached the status bar and the
		// ribbon icon by then, and repainting them puts the plugin's recording
		// state back onto UI that is on its way out.
		const { plugin } = await loadPlugin();
		const onStatusChange = at(
			jest.mocked(RecordingManager).mock.calls,
			0,
		)[2];
		const mock = asMockPlugin(plugin);
		plugin.unload();

		onStatusChange(RecordingStatus.Recording);

		expect(at(mock.statusBarItems, 0).textContent).toBe('');
		expect(at(mock.ribbonIcons, 0).el.classList).not.toContain(
			'is-recording',
		);
	});

	it('opens no transcription dialog for a save that lands after the teardown', async () => {
		// The same race one step further along: the file finished saving after
		// the plugin was disabled. Opening a dialog then hands the user a
		// window driven by services that have already been disposed.
		const app = new App();
		asMockVault(app.vault).seed([{ path: 'Recordings/take.webm' }]);

		const { plugin } = await loadPlugin(
			{
				transcriptionEnabled: true,
				transcribeOnSave: true,
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			},
			app,
		);

		const onSaved = at(jest.mocked(RecordingManager).mock.calls, 0)[5] as (
			saved: RecordingSaveResult,
		) => void;

		plugin.unload();

		onSaved({
			audioPaths: ['Recordings/take.webm'],
			notePath: 'Notes/daily.md',
			durationSeconds: 42,
		});

		expect(TranscriptionModal).not.toHaveBeenCalled();
	});
});
