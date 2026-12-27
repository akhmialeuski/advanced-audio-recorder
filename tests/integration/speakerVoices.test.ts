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
import { NEVER_CANCELLED } from 'src/utils/cancellation';
import type { VoiceMemory } from 'src/voices/VoiceMemory';
import { VOICE_STORE_FILE } from 'src/voices/VoiceStore';
import { noticeMessages } from '../mocks/obsidian';
import { at } from '../helpers/assertions';
import { deferred, drainPromises, waitFor } from '../helpers/async';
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

jest.mock('src/voices/voiceClips', () => {
	const actual = jest.requireActual<typeof import('src/voices/voiceClips')>(
		'src/voices/voiceClips',
	);
	return {
		...actual,
		withVoiceClips: (
			_app: unknown,
			_file: unknown,
			use: (read: (clip: { start: number }) => unknown) => unknown,
		): unknown =>
			use(({ start }) =>
				Promise.resolve(
					// The recording ends at a minute: nothing is read past it
					start < 60
						? new Float32Array(actual.VOICE_CLIP_MIN_SAMPLES).fill(
								Math.floor(start),
							)
						: new Float32Array(0),
				),
			),
	};
});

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

/**
 * Puts a worker in place that gives each second a voice of its own, and
 * refuses a clip without sound as the real one does.
 */
const hearVoices = (): VoiceWorkerDouble[] =>
	installVoiceWorker((request) => {
		const { id } = request;
		if (request.kind === 'open') {
			return { id, kind: 'opened' };
		}
		if (request.samples.length === 0) {
			return { id, kind: 'error', message: 'The clip is too short' };
		}

		return {
			id,
			kind: 'vector',
			vector:
				request.samples[0] === 10
					? Float32Array.of(1, 0)
					: Float32Array.of(0, 1),
		};
	});

/** Opens Rename speakers over a recording. */
function openDialog(
	{ app, memory }: { app: App; memory: VoiceMemory },
	roster: SpeakerEntry[] = speakers,
	file: TFile = createFile('talk.wav'),
	history: { appliedAt: string; names: Record<string, string> }[] = [],
): HTMLElement {
	const modal = dialogOver({ app, memory }, roster, file, history);
	modal.open();
	return modal.contentEl;
}

/** Rename speakers over a recording, not opened yet. */
function dialogOver(
	{ app, memory }: { app: App; memory: VoiceMemory },
	roster: SpeakerEntry[] = speakers,
	file: TFile = createFile('talk.wav'),
	history: { appliedAt: string; names: Record<string, string> }[] = [],
): SpeakerRenameModal {
	const settings = mergeSettings({});
	return new SpeakerRenameModal(app, file, {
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

/** A recording whose last rename can be undone. */
const renamedOnce = [{ appliedAt: '2026-12-25T10:00:00.000Z', names: {} }];

/**
 * Holds the listening back until it is released.
 * @returns Lets it go on
 */
function holdListening(memory: VoiceMemory): () => void {
	const release = deferred<void>();
	const read = memory.files.read.bind(memory.files);

	jest.spyOn(memory.files, 'read').mockImplementation(async () => {
		await release.promise;
		return read();
	});
	return () => {
		release.resolve();
	};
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
		const plugin = voiceMemoryOver();
		hearVoices();
		const release = holdListening(plugin.memory);
		const dialog = openDialog(plugin);
		await until(dialog, 'Listening');

		nameBoth(dialog);
		await waitFor(() => noticeMessages().length > 0);
		release();
		await noticed('Voices remembered');

		expect(await plugin.memory.store.people()).toHaveLength(2);
	});

	it('keeps the names undone while it was still listening for them', async () => {
		const plugin = voiceMemoryOver();
		const workers = hearVoices();
		const release = holdListening(plugin.memory);
		const file = createFile('talk.wav');
		const dialog = openDialog(plugin, speakers, file);
		await until(dialog, 'Listening');

		nameBoth(dialog);
		const again = openDialog(plugin, speakers, file, renamedOnce);
		await until(again, 'Listening');
		rowButton(again, 'Undo last rename').click();
		await waitFor(() => noticeMessages().length === 2);

		release();
		await waitFor(() => workers[0]?.terminate.mock.calls.length === 1);
		await drainPromises();

		expect(await plugin.memory.store.people()).toEqual([]);
		expect(noticeMessages()).toHaveLength(2);
	});

	it('recognizes the others when one speaker has no sound', async () => {
		hearVoices();
		const plugin = voiceMemoryOver();
		await plugin.memory.store.learn('earlier.wav', [
			{ name: 'Alex', vector: [1, 0] },
		]);

		const dialog = openDialog(plugin, [
			speaker('Speaker 1', 10),
			speaker('Speaker 2', 70),
		]);
		await until(dialog, 'Recognized by voice: 1 of 2');

		expect(rowInput(settingRow(dialog, 'Speaker 1')).value).toBe('Alex');
		expect(rowInput(settingRow(dialog, 'Speaker 2')).value).toBe('');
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

	it('starts no worker when it is closed before it is drawn', async () => {
		const workers = hearVoices();
		const modal = dialogOver(voiceMemoryOver());

		modal.open();
		modal.close();
		await drainPromises();

		expect(workers).toHaveLength(0);
		expect(modal.contentEl.childElementCount).toBe(0);
	});

	it('starts no worker when it is closed while the files are read', async () => {
		const warned = silenceConsole('warn');
		const workers = hearVoices();
		const plugin = voiceMemoryOver();
		const release = holdListening(plugin.memory);
		const dialog = openDialog(plugin);
		await until(dialog, 'Listening');

		rowButton(dialog, 'Cancel').click();
		release();
		await drainPromises();

		expect(workers).toHaveLength(0);
		expect(warned).not.toHaveBeenCalled();
	});

	it('remembers nobody under a label typed as the name', async () => {
		hearVoices();
		const plugin = voiceMemoryOver();
		const dialog = openDialog(plugin, [
			speaker('Speaker 1', 10, 'Maria'),
			speaker('Speaker 2', 20, 'Alex'),
		]);
		await until(dialog, 'No voice was recognized');

		rowInput(settingRow(dialog, 'Speaker 1')).value = 'Speaker 1';
		rowButton(dialog, 'Apply').click();
		await noticed('Voices remembered');

		expect(noticeMessages()).toContain('Voices remembered: Alex.');
		expect(await plugin.memory.store.people()).toEqual([
			{ name: 'Alex', vectors: [[0, 1]] },
		]);
	});

	it('ends with the plugin, saying and writing nothing after it', async () => {
		const warned = silenceConsole('warn');
		const workers = installVoiceWorker(({ id, kind }) =>
			kind === 'open' ? { id, kind: 'opened' } : null,
		);
		const plugin = voiceMemoryOver();
		await plugin.memory.store.learn('talk.wav', [
			{ name: 'Priya', vector: [1, 0] },
		]);

		const dialog = openDialog(plugin, [
			speaker('Speaker 1', 10, 'Priya'),
			speaker('Speaker 2', 20),
		]);
		await waitFor(() => workers[0]?.requests.length === 2);

		nameBoth(dialog);
		await waitFor(() => noticeMessages().length === 1);
		await waitFor(
			async () => (await plugin.memory.store.people()).length === 0,
		);

		plugin.unload.cancel();
		await waitFor(() => at(workers, 0).terminate.mock.calls.length > 1);
		await drainPromises();

		expect(noticeMessages()).toHaveLength(1);
		expect(warned).not.toHaveBeenCalled();
		expect(await plugin.memory.store.people()).toEqual([]);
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
		const dialog = openDialog(
			plugin,
			speakers,
			createFile('talk.wav'),
			renamedOnce,
		);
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
			renamedOnce,
		);
		await until(dialog, 'could not be listened to');

		rowButton(dialog, 'Undo last rename').click();

		await noticed('The voices were not forgotten');
		expect(noticeMessages()).toHaveLength(2);
	});

	it.each([
		['undone', 'Undo last rename'],
		['corrected', 'Apply'],
	])(
		'forgets the voices of names %s while it is off',
		async (_what, button) => {
			const plugin = voiceMemoryOver(modelFilesInPlace(), false);
			await plugin.memory.store.learn('talk.wav', [
				{ name: 'Alex', vector: [1, 0] },
			]);
			const dialog = openDialog(
				plugin,
				[speaker('Speaker 1', 10, 'Alex')],
				createFile('talk.wav'),
				renamedOnce,
			);
			await waitFor(() => settingNames(dialog).includes('Speaker 1'));

			rowInput(settingRow(dialog, 'Speaker 1')).value = 'Maria';
			rowButton(dialog, button).click();
			await waitFor(
				async () => (await plugin.memory.store.people()).length === 0,
			);

			expect(await plugin.memory.store.people()).toEqual([]);
		},
	);

	it.each([
		['named', undefined],
		['renamed', 'Maria'],
	])(
		'keeps the voice of a speaker whose name stays when another is %s while it is off',
		async (_what, before) => {
			const plugin = voiceMemoryOver(modelFilesInPlace(), false);
			await plugin.memory.store.learn('talk.wav', [
				{ name: 'Alex', vector: [1, 0] },
				...(before ? [{ name: before, vector: [0, 1] }] : []),
			]);
			const dialog = openDialog(plugin, [
				speaker('Speaker 1', 10, 'Alex'),
				speaker('Speaker 2', 20, before),
			]);
			await waitFor(() => settingNames(dialog).includes('Speaker 2'));

			rowInput(settingRow(dialog, 'Speaker 2')).value = 'Priya';
			rowButton(dialog, 'Apply').click();
			await waitFor(() => noticeMessages().length > 0);

			expect(await plugin.memory.store.people()).toEqual([
				{ name: 'Alex', vectors: [[1, 0]] },
			]);
		},
	);

	it('leaves the dialog as it was while it is off', async () => {
		const workers = hearVoices();
		const dialog = openDialog(voiceMemoryOver(modelFilesInPlace(), false));

		await waitFor(() => settingNames(dialog).includes('Speaker 1'));

		expect(settingNames(dialog)).not.toContain(STATUS);
		expect(workers).toHaveLength(0);
	});
});

describe('speaker memory after a transcription', () => {
	/** Asks who the two speakers of a new recording are. */
	const ask = (memory: VoiceMemory): Promise<ReadonlyMap<string, string>> =>
		memory.recognizeSpeakers(
			createFile('new.wav'),
			speakers,
			jest.fn(),
			NEVER_CANCELLED,
		);

	it('names the people it knows, the surest first', async () => {
		hearVoices();
		const { memory } = voiceMemoryOver();
		await memory.store.learn('old.wav', [
			{ name: 'Alex', vector: [0.8, 0.6] },
			{ name: 'Maria', vector: [0, 1] },
		]);
		const before = await memory.store.people();

		const names = await ask(memory);

		expect([...names]).toEqual([
			['Speaker 2', 'Maria'],
			['Speaker 1', 'Alex'],
		]);
		// Only names the user applied teach a voice
		expect(await memory.store.people()).toEqual(before);
	});

	it.each([
		['its files are missing', new Map(), 'two files are missing'],
		[
			'nobody is remembered',
			modelFilesInPlace(),
			'nobody is remembered yet',
		],
	])('says so without listening when %s', async (_what, files, reason) => {
		const workers = hearVoices();

		await expect(ask(voiceMemoryOver(files).memory)).rejects.toThrow(
			reason,
		);
		expect(workers).toHaveLength(0);
	});
});
