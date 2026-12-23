/**
 * Unit tests for RecoveryModal module.
 * @module tests/unit/RecoveryModal.test
 */

import { RecoveryModal } from 'src/ui/RecoveryModal';
import { at } from '../helpers/assertions';
import type { JournalSession } from 'src/recording/SessionJournal';
import { App, Notice } from 'obsidian';
import { deferred, flushMicrotasks } from '../helpers/async';
import { allEls, el, textsOf } from '../helpers/dom';
import { MODAL } from '../helpers/selectors';

const createSession = (
	overrides: Partial<JournalSession> = {},
): JournalSession => ({
	sessionId: 'session-1',
	startedAt: 1765533600000,
	outputFormat: 'webm',
	recorderFormat: 'webm',
	bitrate: 128000,
	tracks: [
		{
			fileBaseName: 'recording-Track1-stamp',
			isPcm: false,
			pcmChannels: 1,
			pcmSampleRate: 44100,
			segmentPaths: ['a.tmp', 'b.tmp'],
			partPaths: ['part1.webm'],
		},
	],
	...overrides,
});

describe('RecoveryModal', () => {
	let onRecover: jest.Mock;
	let onDiscard: jest.Mock;

	const openModal = (sessions: JournalSession[]): RecoveryModal => {
		const modal = new RecoveryModal(new App(), sessions, {
			onRecover,
			onDiscard,
		});
		// The dialog closes itself when a choice is made; watch that here since
		// the shared Modal's close is a plain method.
		jest.spyOn(modal, 'close');
		modal.onOpen();
		return modal;
	};

	/**
	 * Presses a button and lets what it started finish.
	 * @param root - The dialog, or the row of one session
	 * @param text - Exact button text
	 */
	const press = async (root: ParentNode, text: string): Promise<void> => {
		const button = allEls(root, 'button').find(
			(entry) => entry.textContent === text,
		);
		if (!button) {
			throw new Error(`Button "${text}" not rendered`);
		}
		button.click();
		await flushMicrotasks();
	};

	/** The row of each session still waiting for an answer. */
	const rowsOf = (modal: RecoveryModal): HTMLElement[] =>
		allEls(modal.contentEl, MODAL.recoverySession);

	beforeEach(() => {
		onRecover = jest.fn().mockResolvedValue(null);
		onDiscard = jest.fn().mockResolvedValue(null);
	});

	it('renders session details with the saved-parts note', () => {
		const modal = openModal([createSession()]);

		const line = el(modal.contentEl, MODAL.recoverySession);
		expect(line.textContent).toContain('1 track(s)');
		expect(line.textContent).toContain('2 temporary segment(s)');
		expect(line.textContent).toContain('1 already saved part file(s)');
	});

	it('omits the parts note when no parts were saved', () => {
		const session = createSession();
		at(session.tracks, 0).partPaths = [];
		const modal = openModal([session]);

		expect(
			el(modal.contentEl, MODAL.recoverySession).textContent,
		).not.toContain('already saved part');
	});

	it('names the parts as the recording itself for a rotation session', () => {
		const modal = openModal([
			createSession({
				captureMode: 'rotation',
				tracks: [
					{
						fileBaseName: 'recording-Track1-stamp',
						isPcm: false,
						pcmChannels: 1,
						pcmSampleRate: 44100,
						segmentPaths: [],
						partPaths: ['part1.webm', 'part2.webm'],
					},
				],
			}),
		]);

		// Here a discard deletes finished audio, so the dialog has to say so
		// before the user presses it
		const line = el(modal.contentEl, MODAL.recoverySession);
		expect(line.textContent).toContain(
			'2 part file(s) hold this recording',
		);
		expect(line.textContent).toContain('discarding deletes them');
	});

	it('mentions the unfinished part of a rotation session', () => {
		const modal = openModal([
			createSession({
				captureMode: 'rotation',
				tracks: [
					{
						fileBaseName: 'recording-Track1-stamp',
						isPcm: false,
						pcmChannels: 1,
						pcmSampleRate: 44100,
						segmentPaths: ['a.tmp'],
						partPaths: ['part1.webm'],
					},
				],
			}),
		]);

		// A rotation only leaves a segment when the app died inside one, and
		// that audio is recovered along with the finished parts
		expect(
			el(modal.contentEl, MODAL.recoverySession).textContent,
		).toContain('1 temporary segment(s), which are recovered too');
	});

	it('warns that files found without a journal may be saved already', () => {
		const session = createSession({ orphaned: true });

		const modal = openModal([session]);

		expect(modal.contentEl.textContent).toContain(
			'with no record of their recording. If this recording is already saved in your vault, discard them.',
		);
	});

	it('describes a rotation session that finished no part by its stream', () => {
		const session = createSession({ captureMode: 'rotation' });
		at(session.tracks, 0).partPaths = [];
		const modal = openModal([session]);

		// A phone unloaded before its first rotation leaves the stream and
		// nothing else, where "0 part file(s) hold this recording" would be
		// both untrue and self-contradictory
		const line = el(modal.contentEl, MODAL.recoverySession);
		expect(line.textContent).toContain('2 temporary segment(s)');
		expect(line.textContent).not.toContain('hold this recording');
	});

	it('shows the recorded length the journal kept', () => {
		const modal = openModal([createSession({ recordedMs: 900_000 })]);

		expect(
			el(modal.contentEl, MODAL.recoverySession).textContent,
		).toContain('15:00 recorded');
	});

	it('says nothing about length where the journal has none', () => {
		const modal = openModal([createSession()]);

		expect(
			el(modal.contentEl, MODAL.recoverySession).textContent,
		).not.toContain('recorded');
	});

	it.each(['Recover audio', 'Discard'])(
		'answers "%s" for the one session, and closes after the last',
		async (text) => {
			const saved = createSession({ orphaned: true });
			const unfinished = createSession({ sessionId: 'session-2' });
			const modal = openModal([saved, unfinished]);
			const [chosen, other] =
				text === 'Discard'
					? [onDiscard, onRecover]
					: [onRecover, onDiscard];

			await press(at(rowsOf(modal), 0), text);

			// The files of the session beside it exist nowhere else
			expect(chosen.mock.calls).toEqual([[saved]]);
			expect(rowsOf(modal)).toHaveLength(1);
			expect(modal.close).not.toHaveBeenCalled();

			await press(at(rowsOf(modal), 0), text);

			expect(chosen.mock.calls).toEqual([[saved], [unfinished]]);
			expect(other).not.toHaveBeenCalled();
			expect(modal.close).toHaveBeenCalledTimes(1);
		},
	);

	it('has no button that answers for every session at once', () => {
		const modal = openModal([createSession(), createSession()]);

		for (const row of rowsOf(modal)) {
			expect(textsOf(row, 'button')).toEqual([
				'Recover audio',
				'Discard',
			]);
			row.remove();
		}

		expect(textsOf(modal.contentEl, 'button')).toEqual(['Decide later']);
	});

	it('closes without callbacks on decide later', async () => {
		const modal = openModal([createSession()]);

		await press(modal.contentEl, 'Decide later');

		expect(onRecover).not.toHaveBeenCalled();
		expect(onDiscard).not.toHaveBeenCalled();
		expect(modal.close).toHaveBeenCalled();
	});

	it('takes no other answer while an action runs', async () => {
		const recovery = deferred<null>();
		onRecover.mockReturnValue(recovery.promise);
		const modal = openModal([createSession(), createSession()]);
		const first = at(rowsOf(modal), 0);
		const second = at(rowsOf(modal), 1);

		await press(first, 'Recover audio');
		const discard = at(allEls<HTMLButtonElement>(second, 'button'), 1);
		expect(discard.disabled).toBe(true);

		recovery.resolve(null);
		await flushMicrotasks();

		expect(discard.disabled).toBe(false);
		await press(second, 'Discard');
		expect(onRecover).toHaveBeenCalledTimes(1);
		expect(onDiscard).toHaveBeenCalledTimes(1);
	});

	it('shows what an action left of a session, and answers for that', async () => {
		const other = createSession({ sessionId: 'session-2' });
		const session = createSession();
		const left = createSession({
			tracks: [{ ...at(session.tracks, 0), segmentPaths: ['b.tmp'] }],
		});
		onRecover.mockResolvedValueOnce(left);
		const modal = openModal([session, other]);

		await press(at(rowsOf(modal), 0), 'Recover audio');

		// In its own place, above the session listed after it
		expect(rowsOf(modal)).toHaveLength(2);
		expect(at(rowsOf(modal), 0).textContent).toContain(
			'1 temporary segment(s)',
		);

		await press(at(rowsOf(modal), 0), 'Discard');

		expect(onDiscard.mock.calls).toEqual([[left]]);
		expect(rowsOf(modal)).toHaveLength(1);
		expect(modal.close).not.toHaveBeenCalled();
	});

	it('reports a failing action and keeps its session to try again', async () => {
		const errorSpy = jest.spyOn(console, 'error').mockImplementation();
		onRecover.mockRejectedValueOnce(new Error('vault unavailable'));
		const modal = openModal([createSession()]);

		await press(modal.contentEl, 'Recover audio');

		// The click handler fires-and-forgets the action: a rejection
		// must be contained here, not surface as an unhandled rejection
		expect(errorSpy).toHaveBeenCalledWith(
			expect.stringContaining('Recovery action failed'),
			expect.objectContaining({ message: 'vault unavailable' }),
		);
		expect(Notice).toHaveBeenCalledWith(
			'The recovery action failed. Check the console for details.',
		);
		expect(modal.close).not.toHaveBeenCalled();

		await press(modal.contentEl, 'Discard');

		expect(onDiscard).toHaveBeenCalledTimes(1);
		expect(modal.close).toHaveBeenCalledTimes(1);
	});
});
