/**
 * Tests for the Remembered voices dialog: what it asks for before the files
 * are there, taking them in, and forgetting people.
 * @module tests/integration/VoiceMemoryModal.test
 */

import { VoiceMemoryModal } from 'src/ui/VoiceMemoryModal';
import type { VoiceMemory } from 'src/voices/VoiceMemory';
import {
	VOICE_MODEL_FILE,
	VOICE_MODEL_FILES,
	VOICE_RUNTIME_FILE,
} from 'src/voices/voiceModelFiles';
import { VOICE_STORE_FILE } from 'src/voices/VoiceStore';
import { modalInstances, noticeMessages } from '../mocks/obsidian';
import { at } from '../helpers/assertions';
import { waitFor } from '../helpers/async';
import { allEls, el } from '../helpers/dom';
import { partial } from '../helpers/doubles';
import {
	hasSettingRow,
	rowButton,
	rowDescription,
	settingNames,
	settingRow,
} from '../helpers/settingRows';
import {
	modelFilesInPlace,
	VOICE_FOLDER,
	voiceMemoryOver,
} from '../helpers/voiceDoubles';

/** Opens the dialog over a plugin folder and waits until it is drawn. */
async function openDialog(
	files = modelFilesInPlace(),
	names: string[] = [],
): Promise<{ dialog: HTMLElement; memory: VoiceMemory }> {
	const { app, memory } = voiceMemoryOver(files);
	if (names.length > 0) {
		await memory.store.learn(
			'a.wav',
			names.map((name) => ({ name, vector: [1] })),
		);
	}
	const modal = new VoiceMemoryModal(app, memory);
	modal.open();
	await waitFor(() => hasSettingRow(modal.contentEl, 'People'));
	return { dialog: modal.contentEl, memory };
}

/** Hands files to the dialog's picker. */
function choose(dialog: HTMLElement, files: File[]): void {
	const input = el<HTMLInputElement>(dialog, 'input');
	Object.defineProperty(input, 'files', { value: files });
	input.dispatchEvent(new Event('change'));
}

/** Presses a button of the confirmation, the dialog opened last. */
function answerConfirmation(button: string): void {
	rowButton(at(modalInstances.slice(-1), 0).modalEl, button).click();
}

/** A chosen file that reads as the given bytes. */
const chosen = (
	name: string,
	arrayBuffer: () => Promise<ArrayBuffer> = () =>
		Promise.resolve(new ArrayBuffer(1)),
): File => partial<File>({ name, arrayBuffer });

describe('VoiceMemoryModal', () => {
	it('links the files that are missing', async () => {
		const { dialog } = await openDialog(new Map());

		expect(
			allEls<HTMLAnchorElement>(dialog, 'a').map(({ href }) => href),
		).toEqual(VOICE_MODEL_FILES.map(({ url }) => url));
		expect(rowDescription(settingRow(dialog, VOICE_MODEL_FILE.title))).toBe(
			'25.3 MB',
		);
	});

	it.each([
		['warns where only WAV can be listened to', false],
		['says nothing of formats where every one can', true],
	])('%s', async (_what, decodes) => {
		if (decodes) {
			Object.assign(window, { AudioDecoder: class {} });
		}

		const { dialog } = await openDialog(new Map());
		Reflect.deleteProperty(window, 'AudioDecoder');

		expect(
			hasSettingRow(dialog, 'Only WAV recordings on this device'),
		).toBe(!decodes);
	});

	it('opens the file picker', async () => {
		const { dialog } = await openDialog(new Map());
		const clicked = jest.fn();
		el(dialog, 'input').addEventListener('click', clicked);

		rowButton(dialog, 'Choose files').click();

		expect(clicked).toHaveBeenCalledTimes(1);
	});

	it('takes the chosen files in and asks for no more', async () => {
		const files = new Map<string, string | ArrayBuffer>();
		const { dialog, memory } = await openDialog(files);
		jest.spyOn(memory.files, 'add').mockImplementation(() => {
			modelFilesInPlace().forEach((data, path) => files.set(path, data));
			return Promise.resolve(VOICE_RUNTIME_FILE);
		});

		choose(dialog, [chosen('ort.wasm')]);
		await waitFor(() => allEls(dialog, 'a').length === 0);

		expect(hasSettingRow(dialog, 'Add the downloaded files')).toBe(false);
		expect(noticeMessages()).toEqual([]);
	});

	it.each([
		['is another file', null, 'talk.wav is not one of the two files'],
		['cannot be stored', new Error('disk full'), 'disk full'],
	])('says so when a chosen file %s', async (_what, failure, said) => {
		const { dialog, memory } = await openDialog(new Map());
		const add = jest.spyOn(memory.files, 'add');
		if (failure) {
			add.mockRejectedValue(failure);
		} else {
			add.mockResolvedValue(null);
		}

		choose(dialog, [chosen('talk.wav')]);

		await waitFor(() => noticeMessages().length > 0);
		expect(at(noticeMessages(), 0)).toContain(said);
	});

	it('says how voices get remembered while there are none', async () => {
		const { dialog } = await openDialog();

		expect(rowDescription(settingRow(dialog, 'People'))).toContain(
			'Nobody yet',
		);
		expect(dialog.textContent).not.toContain('Forget everyone');
	});

	it('forgets one person', async () => {
		const { dialog, memory } = await openDialog(modelFilesInPlace(), [
			'Alex',
			'Maria',
		]);

		el(
			settingRow(dialog, 'Alex'),
			'[aria-label="Forget the voice of Alex"]',
		).click();
		await waitFor(() => !settingNames(dialog).includes('Alex'));

		expect(await memory.store.people()).toEqual([
			{ name: 'Maria', vectors: [[1]] },
		]);
	});

	it.each([
		['once that is confirmed', 'Forget everyone', 0],
		['not when it is cancelled', 'Cancel', 1],
	])('forgets everyone %s', async (_when, answer, left) => {
		const { dialog, memory } = await openDialog(modelFilesInPlace(), [
			'Alex',
		]);

		rowButton(dialog, 'Forget everyone').click();
		answerConfirmation(answer);
		await waitFor(
			async () => (await memory.store.people()).length === left,
		);

		expect(await memory.store.people()).toHaveLength(left);
	});

	it('says why the voices cannot be read, and what changing them failed on', async () => {
		const files = modelFilesInPlace();
		files.set(`${VOICE_FOLDER}/${VOICE_STORE_FILE}`, '{"samples": 1}');
		const { dialog, memory } = await openDialog(files);
		jest.spyOn(memory.store, 'clear').mockRejectedValue(
			new Error('read-only'),
		);

		rowButton(dialog, 'Forget everyone').click();
		answerConfirmation('Forget everyone');
		await waitFor(() => noticeMessages().length > 0);

		expect(rowDescription(settingRow(dialog, 'People'))).toContain(
			'does not hold remembered voices',
		);
		expect(at(noticeMessages(), 0)).toBe(
			'Failed to change the remembered voices: read-only',
		);
	});
});
