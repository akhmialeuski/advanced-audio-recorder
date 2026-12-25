/**
 * Speaker memory through the Rename speakers dialog: a person named in one
 * recording is suggested in the next, a name typed or stored is never
 * replaced, and nothing that goes wrong with the voices stops a rename. Only
 * the decoding and the worker are replaced: a clip is its start, and its
 * voice is chosen by that.
 * @module tests/integration/speakerVoices.test
 */

import type { App, TFile } from 'obsidian';
import { mergeSettings } from 'src/settings/settingsSerialization';
import {
	emptyTranscriptSection,
	type SpeakerEntry,
} from 'src/sidecar/recordingSidecarModel';
import { SpeakerRenameModal } from 'src/ui/SpeakerRenameModal';
import type { VoiceMemory } from 'src/voices/VoiceMemory';
import { VOICE_STORE_FILE } from 'src/voices/VoiceStore';
import { noticeMessages } from '../mocks/obsidian';
import { at } from '../helpers/assertions';
import { deferred, waitFor } from '../helpers/async';
import { createFile } from '../helpers/createApp';
import { silenceConsole } from '../helpers/doubles';
import {
	rowButton,
	rowDescription,
	rowInput,
	settingNames,
	settingRow,
} from '../helpers/settingRows';
import { speakerSidecar } from '../helpers/speakerSidecar';
import {
	installVoiceWorker,
	modelFilesInPlace,
	VOICE_FOLDER,
	voiceMemoryOver,
	type VoiceWorkerDouble,
} from '../helpers/voiceDoubles';

jest.mock('src/voices/voiceClips', () => ({
	...jest.requireActual<object>('src/voices/voiceClips'),
	withVoiceClips: (
		_app: unknown,
		_file: unknown,
		use: (read: (clip: { start: number }) => unknown) => unknown,
	): unknown =>
		use((clip) => Promise.resolve(Float32Array.of(Math.floor(clip.start)))),
}));

const STATUS = 'Remembered voices';

/** A speaker whose only turn starts at a second, which picks their voice. */
const speaker = (
	label: string,
	second: number,
	name?: string,
): SpeakerEntry => ({
	label,
	firstStart: second,
	firstEnd: second + 5,
	...(name === undefined ? {} : { name }),
});

/** Two people heard in every recording: one at 10 s, the other at 20 s. */
const speakers = [speaker('Speaker 1', 10), speaker('Speaker 2', 20)];

/** Puts a worker in place that gives each second a voice of its own. */
const hearVoices = (): VoiceWorkerDouble[] =>
	installVoiceWorker((request) =>
		request.kind === 'open'
			? { id: request.id, kind: 'opened' }
			: {
					id: request.id,
					kind: 'vector',
					vector:
						request.samples[0] === 10
							? Float32Array.of(1, 0)
							: Float32Array.of(0, 1),
				},
	);

/** Opens Rename speakers over a recording. */
function openDialog(
	{ app, memory }: { app: App; memory: VoiceMemory },
	roster: SpeakerEntry[] = speakers,
	file: TFile = createFile('talk.wav'),
	history: { appliedAt: string; names: Record<string, string> }[] = [],
): HTMLElement {
	const settings = mergeSettings({});
	const modal = new SpeakerRenameModal(app, file, {
		getSettings: () => settings,
		saveSettings: () => Promise.resolve(),
		saveSettingsInBackground: () => Promise.resolve(),
		redrawSettings: () => undefined,
		sidecar: speakerSidecar({
			...emptyTranscriptSection(),
			speakers: roster,
			history,
		} as never),
		voiceMemory: memory,
	});
	modal.open();
	return modal.contentEl;
}

/** What the status row says now. */
const status = (dialog: HTMLElement): string =>
	settingNames(dialog).includes(STATUS)
		? rowDescription(settingRow(dialog, STATUS))
		: '';

/** Waits until the status row says something. */
const until = (dialog: HTMLElement, text: string): Promise<void> =>
	waitFor(() => status(dialog).includes(text));

/** Names both speakers and applies. */
function nameBoth(dialog: HTMLElement): void {
	rowInput(settingRow(dialog, 'Speaker 1')).value = 'Alex';
	rowInput(settingRow(dialog, 'Speaker 2')).value = 'Maria';
	rowButton(dialog, 'Apply').click();
}

/** Waits for a notice. */
const noticed = (text: string): Promise<void> =>
	waitFor(() => noticeMessages().some((notice) => notice.includes(text)));

describe('speaker memory in Rename speakers', () => {
	it('suggests in a later recording who was named in an earlier one', async () => {
		const workers = hearVoices();
		const plugin = voiceMemoryOver();
		const first = openDialog(plugin);
		await until(first, 'No voice was recognized');

		nameBoth(first);
		await noticed('Voices remembered: Alex, Maria.');
		const second = openDialog(
			plugin,
			[speaker('Speaker 1', 20), speaker('Speaker 2', 10, 'Priya')],
			createFile('next.wav'),
		);
		await until(second, 'Recognized by voice: 2 of 2');

		const unnamed = settingRow(second, 'Speaker 1');
		expect(rowInput(unnamed).value).toBe('Maria');
		expect(rowDescription(unnamed)).toBe(
			'Sounds like Maria (similarity 1.00).',
		);
		expect(rowInput(settingRow(second, 'Speaker 2')).value).toBe('Priya');
		expect(workers).toHaveLength(2);
		workers.forEach(({ terminate }) => {
			expect(terminate).toHaveBeenCalledTimes(1);
		});
	});

	it('remembers the names when they are applied before it has listened', async () => {
		const release = deferred<void>();
		const plugin = voiceMemoryOver();
		hearVoices();
		const read = plugin.memory.files.read.bind(plugin.memory.files);
		jest.spyOn(plugin.memory.files, 'read').mockImplementation(async () => {
			await release.promise;
			return read();
		});
		const dialog = openDialog(plugin);
		await until(dialog, 'Listening');

		nameBoth(dialog);
		await waitFor(() => noticeMessages().length > 0);
		release.resolve();
		await noticed('Voices remembered');

		expect(await plugin.memory.store.people()).toHaveLength(2);
	});

	it('stops listening when the dialog is cancelled', async () => {
		const warned = silenceConsole('warn');
		const workers = installVoiceWorker(({ id, kind }) =>
			kind === 'open' ? { id, kind: 'opened' } : null,
		);
		const dialog = openDialog(voiceMemoryOver());
		await waitFor(() => workers[0]?.requests.length === 2);

		rowButton(dialog, 'Cancel').click();

		expect(at(workers, 0).terminate).toHaveBeenCalledTimes(1);
		await waitFor(() => at(workers, 0).terminate.mock.calls.length > 1);
		expect(warned).not.toHaveBeenCalled();
	});

	it('stops listening when the plugin unloads', async () => {
		silenceConsole('warn');
		const workers = installVoiceWorker(({ id, kind }) =>
			kind === 'open' ? { id, kind: 'opened' } : null,
		);
		const plugin = voiceMemoryOver();
		const dialog = openDialog(plugin);
		await waitFor(() => workers[0]?.requests.length === 2);

		plugin.unload.cancel();

		await until(dialog, 'could not be listened to');
		expect(at(workers, 0).terminate).toHaveBeenCalledWith();
	});

	it('names the missing files and still renames', async () => {
		const workers = hearVoices();
		const plugin = voiceMemoryOver(new Map());
		const dialog = openDialog(plugin);
		await until(dialog, 'Two files are missing');

		nameBoth(dialog);
		await waitFor(() => noticeMessages().length > 0);

		expect(workers).toHaveLength(0);
		expect(await plugin.memory.store.people()).toEqual([]);
	});

	it('says why it could not listen, and why it remembered nothing', async () => {
		silenceConsole('warn');
		installVoiceWorker(({ id }) => ({
			id,
			kind: 'error',
			message: 'no memory left',
		}));
		const dialog = openDialog(voiceMemoryOver());
		await until(dialog, 'could not be listened to: no memory left');

		nameBoth(dialog);

		const why = 'The voices were not remembered: no memory left';
		await noticed(why);
		expect(noticeMessages()).toContain(why);
	});

	it('forgets the voices of a recording whose names are undone', async () => {
		hearVoices();
		const plugin = voiceMemoryOver();
		await plugin.memory.store.learn('talk.wav', [
			{ name: 'Alex', vector: [1, 0] },
		]);
		const dialog = openDialog(plugin, speakers, createFile('talk.wav'), [
			{ appliedAt: '2026-12-25T10:00:00.000Z', names: {} },
		]);
		await until(dialog, 'Recognized');

		rowButton(dialog, 'Undo last rename').click();
		await waitFor(() => noticeMessages().length > 0);

		await waitFor(
			async () => (await plugin.memory.store.people()).length === 0,
		);
		expect(await plugin.memory.store.people()).toEqual([]);
	});

	it('undoes the names even when the voices cannot be forgotten', async () => {
		silenceConsole('warn');
		hearVoices();
		const files = modelFilesInPlace();
		files.set(`${VOICE_FOLDER}/${VOICE_STORE_FILE}`, '{');
		const dialog = openDialog(
			voiceMemoryOver(files),
			speakers,
			createFile('talk.wav'),
			[{ appliedAt: '2026-12-25T10:00:00.000Z', names: {} }],
		);
		await until(dialog, 'could not be listened to');

		rowButton(dialog, 'Undo last rename').click();

		await noticed('The voices were not forgotten');
		expect(noticeMessages()).toHaveLength(2);
	});

	it('leaves the dialog as it was while it is off', async () => {
		const workers = hearVoices();
		const dialog = openDialog(voiceMemoryOver(modelFilesInPlace(), false));

		await waitFor(() => settingNames(dialog).includes('Speaker 1'));

		expect(settingNames(dialog)).not.toContain(STATUS);
		expect(workers).toHaveLength(0);
	});
});
