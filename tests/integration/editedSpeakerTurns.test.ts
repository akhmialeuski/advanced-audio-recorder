/**
 * Splitting a line through the dialog, down to the roster on disk: speaker
 * memory must no longer listen to the original speaker where the split gave
 * the words to somebody else.
 * @module tests/integration/editedSpeakerTurns.test
 */

import { RecordingSidecarStore } from 'src/sidecar/RecordingSidecarStore';
import { TranscriptSplitModal } from 'src/ui/TranscriptSplitModal';
import { planVoiceClips } from 'src/voices/voiceClips';
import { waitFor } from '../helpers/async';
import { rowButton } from '../helpers/settingRows';
import {
	AUDIO_PATH,
	createSut,
	openLineDialog,
	pick,
} from '../helpers/transcriptEditHarness';

it('listens to the speaker of a split line only where they still talk', async () => {
	const sut = createSut();
	const store = new RecordingSidecarStore(sut.app);
	await store.setSpeakers(AUDIO_PATH, [
		{ label: 'Speaker 1', longestTurns: [{ start: 5, end: 13 }] },
		{ label: 'Speaker 2', name: 'Bob' },
	]);
	sut.sidecar.addSpeakers.mockImplementation(store.addSpeakers.bind(store));
	sut.sidecar.updateLongestTurns.mockImplementation(
		store.updateLongestTurns.bind(store),
	);

	sut.editor.select('Wait, I have a question.');
	const modal = await openLineDialog(sut, TranscriptSplitModal);
	pick(modal, 'Spoken by', 'new');
	rowButton(modal.contentEl, 'Split').click();

	const roster = async (): Promise<unknown[]> =>
		(await store.getTranscript(AUDIO_PATH)).speakers;
	await waitFor(async () => (await roster()).length === 3);
	await waitFor(() => sut.sidecar.updateLongestTurns.mock.calls.length === 1);

	const { speakers } = await store.getTranscript(AUDIO_PATH);
	const [original, , added] = speakers;
	expect(original?.longestTurns).toEqual([
		{ start: 11, end: 13 },
		{ start: 5, end: 6 },
	]);
	expect(added?.longestTurns).toEqual([{ start: 6, end: 11 }]);
	expect(original && planVoiceClips(original)).toEqual([
		{ start: 11.2, end: 12.8 },
	]);
});
