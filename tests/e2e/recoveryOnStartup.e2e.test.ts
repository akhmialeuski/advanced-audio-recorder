/**
 * What the plugin offers when a recording died with the app.
 *
 * A crash, a power loss, or a plugin reload mid-recording leaves temporary
 * files behind and a journal entry describing them. Everything about what
 * happens next - whether the user is even asked, what recovering reports, what
 * discarding reports - lives in closures the plugin hands to the recovery
 * dialog, and none of them had ever run.
 * @module tests/e2e/recoveryOnStartup.e2e.test
 */

import AudioRecorderPlugin from 'src/main';
import { at } from '../helpers/assertions';
import { noticeInstances, noticeMessages } from '../mocks/obsidian';
import {
	RecoveryModal,
	type RecoveryModalCallbacks,
} from 'src/ui/RecoveryModal';
import {
	collectRecoverableSessions,
	discardSession,
	recoverSession,
} from 'src/recording/RecoveryService';
import { flushMicrotasks } from '../helpers/async';
import { allEls, el } from '../helpers/dom';
import { loadPlugin } from '../helpers/pluginHarness';
import { MODAL } from '../helpers/selectors';

jest.mock('src/ui/RecoveryModal', () => ({
	RecoveryModal: jest.fn().mockImplementation(() => ({ open: jest.fn() })),
}));

/** A journal entry describing a session that never finished. */
function interruptedSession(
	id: string,
	tracks: {
		fileBaseName: string;
		segmentPaths: string[];
		partPaths?: string[];
	}[] = [
		{
			fileBaseName: `${id}-Track1`,
			segmentPaths: [`tmp/${id}.part1`],
			partPaths: [],
		},
	],
): { id: string; sessionId: string; tracks: typeof tracks } {
	return { id, sessionId: id, tracks };
}

/** Loads the plugin with the given interrupted sessions waiting for it. */
async function loadWithSessions(
	sessions: { id: string }[],
): Promise<AudioRecorderPlugin> {
	jest.mocked(collectRecoverableSessions).mockResolvedValue(
		sessions as never,
	);
	return (await loadPlugin()).plugin;
}

/** Answers the recovery dialog for one of the sessions it lists. */
async function answer(
	choice: keyof RecoveryModalCallbacks,
	index = 0,
): ReturnType<RecoveryModalCallbacks['onRecover']> {
	const [, sessions, callbacks] = at(
		jest.mocked(RecoveryModal).mock.calls,
		0,
	);
	return callbacks[choice](at(sessions, index));
}

describe('starting up after a clean shutdown', () => {
	it('asks nothing when no session was interrupted', async () => {
		await loadWithSessions([]);

		// Nothing to recover is the normal case; a dialog every launch would
		// be worse than useless.
		expect(RecoveryModal).not.toHaveBeenCalled();
	});
});

describe('starting up with an interrupted session', () => {
	it('offers to recover it', async () => {
		await loadWithSessions([interruptedSession('a')]);

		expect(RecoveryModal).toHaveBeenCalledTimes(1);
		const dialog = at(jest.mocked(RecoveryModal).mock.results, 0).value as {
			open: jest.Mock;
		};
		expect(dialog.open).toHaveBeenCalled();
	});

	it('carries on loading when the recovery check itself fails', async () => {
		const consoleError = jest
			.spyOn(console, 'error')
			.mockImplementation(() => undefined);
		jest.mocked(collectRecoverableSessions).mockRejectedValue(
			new Error('journal unreadable'),
		);

		await expect(loadPlugin()).resolves.toBeDefined();
		expect(consoleError).toHaveBeenCalledWith(
			expect.stringContaining('Recovery check failed'),
			expect.any(Error),
		);
	});
});

describe('recovering the interrupted session', () => {
	it('reports the files it brought back', async () => {
		await loadWithSessions([interruptedSession('a')]);
		jest.mocked(recoverSession).mockResolvedValue({
			recoveredPaths: ['Recordings/take.webm'],
			failedTracks: [],
			mergeFailed: false,
			remaining: null,
		});

		await answer('onRecover');

		expect(
			noticeMessages().some((message) =>
				message.includes('Recovered 1 audio file(s)'),
			),
		).toBe(true);
	});

	it('recovers the session it was asked about and no other', async () => {
		await loadWithSessions([
			interruptedSession('a'),
			interruptedSession('b'),
		]);

		await answer('onRecover', 1);

		expect(
			jest
				.mocked(recoverSession)
				.mock.calls.map(([session]) => session.sessionId),
		).toEqual(['b']);
	});

	it('says which tracks it could not bring back, and that they were kept', async () => {
		await loadWithSessions([interruptedSession('a')]);
		jest.mocked(recoverSession).mockResolvedValue({
			recoveredPaths: [],
			failedTracks: ['track 2'],
			mergeFailed: false,
			remaining: null,
		});

		await answer('onRecover');

		// Keeping the temporary files is the point: a failed recovery must
		// leave something to try again with.
		expect(
			noticeMessages().some((message) =>
				message.includes('kept for the next attempt'),
			),
		).toBe(true);
	});

	it('says the tracks stayed separate when they could not be mixed', async () => {
		await loadWithSessions([interruptedSession('a')]);
		jest.mocked(recoverSession).mockResolvedValue({
			recoveredPaths: ['Recordings/mic.webm', 'Recordings/line.webm'],
			failedTracks: [],
			mergeFailed: true,
			remaining: null,
		});

		await answer('onRecover');

		// Without the merged file each recording holds only one side of the
		// conversation, which nothing else on screen tells the user
		expect(
			noticeMessages().some((message) =>
				message.includes('Could not mix the recovered tracks'),
			),
		).toBe(true);
	});

	it('says a mix is running for as long as a session is being merged', async () => {
		const merging = {
			...interruptedSession('a'),
			mergedFileBaseName: 'recording-multitrack-a',
		};
		await loadWithSessions([merging]);
		let shownDuringRecovery: string[] = [];

		jest.mocked(recoverSession).mockImplementation(() => {
			shownDuringRecovery = noticeMessages();
			return Promise.resolve({
				recoveredPaths: [],
				failedTracks: [],
				mergeFailed: false,
				remaining: null,
			});
		});

		await answer('onRecover');

		// The merge decodes and encodes the whole session while the dialog
		// shows nothing but its buttons
		expect(shownDuringRecovery).toEqual([
			'Recovering audio and mixing the tracks into one file. A long recording can take a few minutes.',
		]);
		expect(at(noticeInstances, 0).timeout).toBe(0);
		expect(at(noticeInstances, 0).hide).toHaveBeenCalledTimes(1);
	});

	it('says nothing at all when there was nothing to bring back', async () => {
		await loadWithSessions([interruptedSession('a')]);
		jest.mocked(recoverSession).mockResolvedValue({
			recoveredPaths: [],
			failedTracks: [],
			mergeFailed: false,
			remaining: null,
		});

		await answer('onRecover');

		expect(noticeMessages()).toHaveLength(0);
	});
});

describe('discarding the interrupted session', () => {
	it('confirms the temporary files are gone', async () => {
		await loadWithSessions([interruptedSession('a')]);
		jest.mocked(discardSession).mockResolvedValue({
			failedPaths: [],
			remaining: null,
		});

		await answer('onDiscard');

		expect(noticeMessages()).toContain(
			'Temporary recording files were discarded.',
		);
	});

	it('discards the session it was asked about and no other', async () => {
		await loadWithSessions([
			interruptedSession('a'),
			interruptedSession('b'),
		]);

		await answer('onDiscard', 1);

		expect(
			jest
				.mocked(discardSession)
				.mock.calls.map(([session]) => session.sessionId),
		).toEqual(['b']);
	});

	it('names the files it could not remove rather than claiming success', async () => {
		await loadWithSessions([interruptedSession('a')]);
		jest.mocked(discardSession).mockResolvedValue({
			failedPaths: ['tmp/take.part1'],
			remaining: null,
		});

		await answer('onDiscard');

		expect(
			noticeMessages().some((message) =>
				message.includes('tmp/take.part1'),
			),
		).toBe(true);
	});
});

describe('a recovery that fails', () => {
	beforeEach(() => {
		// Every test here is about an error path, so the console noise the
		// plugin makes on purpose is silenced rather than printed.
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
	});

	it('counts the failed session tracks as unrecovered rather than dropping them', async () => {
		// The tracks of a session that threw were neither recovered nor
		// reported. Silence there reads as "nothing was lost", which is the
		// one thing recovery must never claim wrongly.
		await loadWithSessions([
			interruptedSession('a', [
				{ fileBaseName: 'a-Track1', segmentPaths: ['tmp/a.part1'] },
				{ fileBaseName: 'a-Track2', segmentPaths: ['tmp/a.part2'] },
			]),
		]);
		jest.mocked(recoverSession).mockRejectedValue(
			new Error('journal is read-only'),
		);

		await answer('onRecover');

		expect(
			noticeMessages().some((message) =>
				message.includes('Could not recover 2 track(s)'),
			),
		).toBe(true);
	});

	it('does not let the failure escape the dialog callback, and keeps the session', async () => {
		// Obsidian calls the modal's button handler without awaiting it, so a
		// rejection here is an unhandled promise rejection rather than
		// anything the user can act on.
		const session = interruptedSession('a');
		await loadWithSessions([session]);
		jest.mocked(recoverSession).mockRejectedValue(new Error('disk full'));

		await expect(answer('onRecover')).resolves.toBe(session);
	});
});

describe('a discard that fails', () => {
	beforeEach(() => {
		jest.spyOn(console, 'error').mockImplementation(() => undefined);
	});

	it('names the files of the session it could not discard', async () => {
		// Claiming the temporary files are gone when they are still on disk
		// leaves the user with a vault that quietly grows.
		await loadWithSessions([
			interruptedSession('a', [
				{ fileBaseName: 'a-Track1', segmentPaths: ['tmp/a.part1'] },
			]),
		]);
		jest.mocked(discardSession).mockRejectedValue(new Error('disk full'));

		await answer('onDiscard');

		expect(
			noticeMessages().some((message) => message.includes('tmp/a.part1')),
		).toBe(true);
	});
});

describe('the dialog after an answer that failed', () => {
	/** The dialog itself, over the answers the plugin gives it. */
	const openDialog = async (
		session: ReturnType<typeof interruptedSession>,
	): Promise<HTMLElement> => {
		const { RecoveryModal: RealModal } = jest.requireActual<
			typeof import('src/ui/RecoveryModal')
		>('src/ui/RecoveryModal');

		const { app } = await loadWithSessions([session]);
		const [, sessions, callbacks] = at(
			jest.mocked(RecoveryModal).mock.calls,
			0,
		);

		const modal = new RealModal(app, sessions, callbacks);
		modal.onOpen();
		return modal.contentEl;
	};

	/** Presses a button of the one session listed. */
	const press = async (dialog: HTMLElement, index: number): Promise<void> => {
		const row = el(dialog, MODAL.recoverySession);
		at(allEls<HTMLButtonElement>(row, 'button'), index).click();
		await flushMicrotasks();
	};

	it.each([
		['recover', recoverSession, 0],
		['discard', discardSession, 1],
	] as const)(
		'keeps the session listed after a failed %s, and takes another try',
		async (_name, action, button) => {
			jest.spyOn(console, 'error').mockImplementation(() => undefined);
			const dialog = await openDialog(interruptedSession('a'));

			const outcome = action as jest.Mock;
			outcome.mockRejectedValue(new Error('disk full'));
			await press(dialog, button);
			expect(allEls(dialog, MODAL.recoverySession)).toHaveLength(1);

			outcome.mockResolvedValue({
				recoveredPaths: [],
				failedTracks: [],
				mergeFailed: false,
				failedPaths: [],
				remaining: null,
			});
			await press(dialog, button);
			expect(action).toHaveBeenCalledTimes(2);
			expect(allEls(dialog, MODAL.recoverySession)).toHaveLength(0);
		},
	);
});
