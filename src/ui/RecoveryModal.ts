/**
 * Modal offering recovery of recording sessions that were interrupted
 * by a crash, power loss, or plugin unload. Pure form: the actual
 * recovery and discard work is injected as callbacks, and closing the
 * modal without a decision leaves the journal untouched so the prompt
 * returns on the next launch.
 * @module ui/RecoveryModal
 */

import { App, Notice, Setting, type ButtonComponent } from 'obsidian';
import { PluginModal } from './PluginModal';
import { MS_PER_SECOND, PLUGIN_LOG_PREFIX } from '../constants';
import { formatTimecode } from '../utils/TimeUtils';
import type { JournalSession } from '../recording/api';

/**
 * What the dialog does with one interrupted session. It answers with what is
 * left of the session to act on, or null when the session is settled.
 */
type SessionAction = (
	session: JournalSession,
) => Promise<JournalSession | null>;

/**
 * Actions the user can take on an interrupted session. Each answers for one
 * session: what is right for a leftover of a saved recording deletes the only
 * copy of an unfinished one listed beside it.
 */
export interface RecoveryModalCallbacks {
	/** Recovers a session into playable audio files. */
	onRecover: SessionAction;
	/** Discards the files of a session. */
	onDiscard: SessionAction;
}

/**
 * One line describing what an interrupted session left on disk. The
 * two capture modes leave different things behind, and the choice the
 * user is about to make differs with them: rotation parts are the
 * recording, so a discard deletes them, while auto-split parts are
 * output the user already has and are only mentioned. A rotation
 * session that never finished a part is neither: it is described by
 * the unfinished stream it did leave.
 * @param session - Interrupted session as returned by the collect step
 * @returns Text of the session line
 */
function describeSession(session: JournalSession): string {
	const startedAt = new Date(session.startedAt).toLocaleString();

	const segmentCount = session.tracks.reduce(
		(sum, track) => sum + track.segmentPaths.length,
		0,
	);
	const partCount = session.tracks.reduce(
		(sum, track) => sum + track.partPaths.length,
		0,
	);

	const recorded =
		session.recordedMs === undefined
			? ''
			: `, ${formatTimecode(session.recordedMs / MS_PER_SECOND)} recorded`;

	if (session.orphaned) {
		// Found by file name alone, so whether a save already used the files
		// is the one thing the user has to be told before discarding them
		return `${startedAt} - ${String(segmentCount)} temporary segment(s) of ${String(session.tracks.length)} track(s) with no record of their recording. If this recording is already saved in your vault, discard them.`;
	}

	if (session.captureMode === 'rotation' && partCount > 0) {
		const residue =
			segmentCount > 0
				? ` The unfinished part left ${String(segmentCount)} temporary segment(s), which are recovered too.`
				: '';
		return `${startedAt}${recorded} - ${String(partCount)} part file(s) hold this recording. Recovering keeps them, discarding deletes them.${residue}`;
	}

	if (session.captureMode === 'rotation') {
		// Interrupted before its first rotation, or left with the parts
		// deleted: the unfinished stream is the whole of what survived,
		// and it is reassembled the way any other stream is
		return `${startedAt} - an unfinished recording of ${String(segmentCount)} temporary segment(s), reassembled into one file.`;
	}

	const parts =
		partCount > 0
			? ` ${String(partCount)} already saved part file(s) are safe and stay untouched.`
			: '';
	return `${startedAt}${recorded} - ${String(session.tracks.length)} track(s), ${String(segmentCount)} temporary segment(s).${parts}`;
}

/**
 * Modal listing interrupted recording sessions, each with its own recover and
 * discard actions.
 */
export class RecoveryModal extends PluginModal {
	/** The row of every session still waiting for an answer. */
	private readonly rows = new Map<JournalSession, Setting>();

	/** Every action button, disabled while one of them works. */
	private readonly buttons: ButtonComponent[] = [];

	/**
	 * Creates a new RecoveryModal.
	 * @param app - The Obsidian App instance
	 * @param sessions - Interrupted sessions with recoverable files
	 * @param callbacks - Recover and discard actions
	 */
	constructor(
		app: App,
		private readonly sessions: JournalSession[],
		private readonly callbacks: RecoveryModalCallbacks,
	) {
		super(app);
	}

	override onOpen(): void {
		const { contentEl } = this;
		contentEl.empty();

		new Setting(contentEl)
			.setName('Interrupted recording found')
			.setHeading();
		contentEl.createEl('p', {
			text: 'What each unfinished recording wrote to disk is listed below. Recover or discard them one by one.',
			cls: 'aar-recovery-intro',
		});

		for (const session of this.sessions) {
			this.rows.set(session, this.renderSession(session));
		}

		// Closing without a decision keeps the journal untouched: the
		// prompt returns on the next launch
		this.renderActions({
			text: 'Decide later',
			onClick: () => {
				this.close();
			},
		});
	}

	/**
	 * Renders one session with the two answers it can get.
	 * @param session - The interrupted session
	 * @returns The row, to remove once the session is settled
	 */
	private renderSession(session: JournalSession): Setting {
		const row = new Setting(this.contentEl).setDesc(
			describeSession(session),
		);
		row.settingEl.addClass('aar-recovery-session');

		this.addAction(row, 'Recover audio', session, this.callbacks.onRecover);
		this.addAction(row, 'Discard', session, this.callbacks.onDiscard);
		return row;
	}

	/**
	 * Adds a button that answers for one session.
	 * @param row - The row of the session
	 * @param text - Button text
	 * @param session - The interrupted session
	 * @param action - Recover or discard callback
	 */
	private addAction(
		row: Setting,
		text: string,
		session: JournalSession,
		action: SessionAction,
	): void {
		row.addButton((button) => {
			this.buttons.push(button);
			button.setButtonText(text).onClick(() => {
				void this.runExclusive(() => this.answer(session, action));
			});
		});
	}

	/**
	 * Runs an action on a session and takes its row away, closing the dialog
	 * after the last one. A session the action could not settle keeps a row
	 * that says what is left of it, so the user can try again or give the
	 * other answer. A failing action is contained here: the call sites
	 * are fire-and-forget click handlers, where a rejection would surface as
	 * an unhandled rejection. Its row stays as it was.
	 * @param session - The interrupted session
	 * @param action - Recover or discard callback
	 */
	private async answer(
		session: JournalSession,
		action: SessionAction,
	): Promise<void> {
		this.setButtonsDisabled(true);
		try {
			const left = await action(session);

			const row = this.rows.get(session);
			this.rows.delete(session);
			if (left) {
				const next = this.renderSession(left);
				row?.settingEl.replaceWith(next.settingEl);
				this.rows.set(left, next);
			} else {
				row?.settingEl.remove();
			}

			if (this.rows.size === 0) {
				this.close();
			}
		} catch (error) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Recovery action failed:`,
				error,
			);
			new Notice(
				'The recovery action failed. Check the console for details.',
			);
		} finally {
			this.setButtonsDisabled(false);
		}
	}

	/**
	 * Shows whether the dialog takes an answer now.
	 * @param disabled - True while an action works
	 */
	private setButtonsDisabled(disabled: boolean): void {
		for (const button of this.buttons) {
			button.setDisabled(disabled);
		}
	}
}
