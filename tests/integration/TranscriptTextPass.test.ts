/**
 * The text pass on its own: what a finished transcript becomes on its way to
 * the note, in what order the user is told and the model is asked, and what
 * is left when the model fails or the run is cancelled.
 * @module tests/integration/TranscriptTextPass.test
 */

import { TFile } from 'obsidian';
import { mergeSettings } from 'src/settings/settingsSerialization';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import { LlmTask } from 'src/transcription/llmPostProcess';
import {
	TranscriptTextPass,
	type TranscriptTextRequest,
} from 'src/transcription/TranscriptTextPass';
import { CancellationSource, NEVER_CANCELLED } from 'src/utils/cancellation';
import { outcomeOf } from '../helpers/async';
import { createMockApp } from '../helpers/createApp';
import { partial } from '../helpers/doubles';
import { completed } from '../helpers/llmDoubles';
import { seg, transcriptOf } from '../helpers/transcriptFixtures';
import { noticeMessages } from '../mocks/obsidian';

/** A part the engine refused, the second half of the recording. */
const LOST_PART = {
	label: 'part 2/2',
	message: 'engine refused',
	startSeconds: 60,
	endSeconds: 120,
};

/**
 * Builds a pass over a one-line transcript.
 * @param settings - Settings over the defaults
 * @param request - What the run hands the pass, over an ordinary run
 * @returns The pass and the doubles behind it
 */
function createSut(
	settings: Partial<AudioRecorderSettings> = {},
	request: Partial<TranscriptTextRequest> = {},
): { pass: TranscriptTextPass; complete: jest.Mock; onProgress: jest.Mock } {
	const complete = jest.fn(async () => completed('from the model'));
	const onProgress = jest.fn();
	const { app } = createMockApp();

	const pass = new TranscriptTextPass({
		app,
		read: { settings: mergeSettings(settings), unread: new Set() },
		recording: partial<TFile>({ path: 'rec.webm', name: 'rec.webm' }),
		notePath: 'Note.md',
		transcript: transcriptOf(seg(0, 5, 'as heard')),
		missingParts: [],
		postProcessing: true,
		token: NEVER_CANCELLED,
		onProgress,
		engine: {
			createLlm: () =>
				partial<
					ReturnType<TranscriptTextRequest['engine']['createLlm']>
				>({ complete }),
			costSink: undefined,
		},
		...request,
	});

	return { pass, complete, onProgress };
}

describe('TranscriptTextPass', () => {
	it('only renders the transcript when the run asks no model', async () => {
		const { pass, complete } = createSut({}, { postProcessing: false });

		const text = await pass.run();

		expect(text.markdown).toContain('as heard');
		expect(text.notePath).toBe('Note.md');
		expect(complete).not.toHaveBeenCalled();
	});

	it('writes a cleanup over the transcript', async () => {
		const { pass, onProgress } = createSut({
			llmPostProcessTask: LlmTask.Cleanup,
		});

		const text = await pass.run();

		expect(text.markdown).toBe('from the model');
		expect(onProgress).toHaveBeenCalledWith(
			expect.any(Number),
			'Post-processing with LLM...',
		);
	});

	it('writes a summary above the transcript', async () => {
		const { pass } = createSut({ llmPostProcessTask: LlmTask.Summary });

		const { markdown } = await pass.run();

		expect(markdown).toMatch(
			/^### Summary\n\nfrom the model\n\n### Transcript\n\n[^]*as heard/,
		);
	});

	it('puts the warning about missing parts above what the model wrote', async () => {
		const { pass } = createSut(
			{ llmPostProcessTask: LlmTask.Cleanup },
			{ missingParts: [LOST_PART] },
		);

		const { markdown } = await pass.run();

		expect(markdown).toMatch(/engine refused[^]*from the model$/);
	});

	it('tells about missing parts before the model is asked', async () => {
		const { pass, complete } = createSut(
			{ llmPostProcessTask: LlmTask.Cleanup },
			{ missingParts: [LOST_PART] },
		);
		let toldBefore: string[] = [];
		complete.mockImplementation(async () => {
			toldBefore = noticeMessages();
			return completed('from the model');
		});

		await pass.run();

		expect(toldBefore).toEqual([expect.stringContaining('part 2/2')]);
	});

	it('keeps the transcript when the model fails', async () => {
		const { pass, complete } = createSut({
			llmPostProcessTask: LlmTask.Cleanup,
		});
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);
		complete.mockRejectedValue(new Error('bad key'));

		const { markdown } = await pass.run();

		expect(markdown).toContain('as heard');
		expect(noticeMessages()).toEqual([expect.stringContaining('bad key')]);
	});

	it('asks no model once the run is cancelled', async () => {
		const cancel = new CancellationSource();
		cancel.cancel();
		const { pass, complete } = createSut(
			{ llmPostProcessTask: LlmTask.Cleanup },
			{ token: cancel.token },
		);

		const outcome = await outcomeOf(pass.run());

		expect(outcome).toHaveProperty(
			'error.name',
			'TranscriptionCancelledError',
		);
		expect(complete).not.toHaveBeenCalled();
	});
});
