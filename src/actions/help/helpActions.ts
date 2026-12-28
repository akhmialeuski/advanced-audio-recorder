/**
 * Actions that explain the plugin rather than act on audio. They belong to no
 * file, no session and no playback, which is why they are their own list: the
 * release notes are read while nothing is recording and nothing is playing,
 * and most often right after an update, when there is no recording to speak of
 * yet.
 * @module actions/help/helpActions
 */

import type { CliData } from 'obsidian';
import { COMMAND_IDS } from '../../constants';
import { releaseNotesSince } from '../../release/releaseNotes';
import { cliText, valueParam } from '../../obsidian/cliArgs';
import type { ActionFamily, PluginCommand } from '../core/PluginAction';

/** What an action about the plugin itself needs. */
export interface HelpServices {
	/** Shows every release the bundle carries notes for. */
	readonly showReleaseNotes: () => void;
}

/**
 * An action that explains the plugin rather than acting on audio. Its context
 * always resolves, since it is bound to nothing in the vault at all.
 */
export type HelpAction = PluginCommand<HelpServices>;

/** Needs nothing beyond the plugin being loaded. */
const always = (): boolean => true;

/** Every action about the plugin itself, in palette order. */
export const HELP_ACTIONS: readonly HelpAction[] = [
	{
		commandId: COMMAND_IDS.showReleaseNotes,
		title: "Show what's new",
		aliases: [
			'plugin release notes',
			'plugin changelog',
			'what changed in the new version',
			'что нового показать',
		],
		// Not `sparkles`, which the chapter generation already carries: two
		// commands under one glyph is two commands nobody can tell apart in
		// the palette.
		icon: 'megaphone',
		isAvailable: always,
		run: (services): void => {
			services.showReleaseNotes();
		},
		cli: {
			name: 'whats-new',
			description: 'Print the release notes of the plugin.',
			params: {
				since: valueParam(
					'<version>',
					'Only the releases after this one.',
				),
			},
			opensDialog: true,
			execute: (_services: HelpServices, args: CliData): string => {
				const since = cliText(args, 'since');
				// Every release the bundle carries notes for, as the palette
				// command shows them, unless the command asks for fewer.
				if (since === null) {
					return releaseNotesSince('');
				}
				return (
					releaseNotesSince(since) ||
					`No release notes after ${since}.`
				);
			},
		},
	},
];

/**
 * The help actions as a family: bound to nothing, so always offered.
 * @param services - Help services
 * @returns The family
 */
export function helpActionFamily(
	services: HelpServices,
): ActionFamily<HelpServices> {
	return {
		actions: HELP_ACTIONS,
		activeTargets: () => [services],
		cliTarget: { params: {}, resolve: () => ({ value: [services] }) },
		describe: () => 'the plugin',
	};
}
