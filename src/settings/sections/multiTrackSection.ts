/**
 * Recording several inputs at once, and the device and channel choice each
 * track carries.
 * @module settings/sections/multiTrackSection
 */

import {
	isChannelModeSelectionSupported,
	isMultiTrackCaptureSupported,
} from '../../platform/capabilities';
import { MAX_TRACK_GAIN_DB, MIN_TRACK_GAIN_DB } from '../../constants';
import {
	CHANNEL_MODE_LABELS,
	TRACK_PROCESSING_LABELS,
	TRACK_SOURCE_KIND_LABELS,
} from '../labels';
import { stepperControl } from '../../obsidian/stepperControl';
import { multiTrackStatus, type PageStatus } from '../settingsAttention';
import type { AudioRecorderSettings } from '../settingsSchema';
import { TrackSourceKind } from '../settingsSchema';
import { OutputMode } from '../../types';
import type { SystemAudioGrantSupport } from '../../recording/systemAudioSupport';
import { type DeviceOptions, TRACK_ROWS_CLASS } from './context';
import { MAX_TRACK_COUNT, trackControlKey } from './controlKeys';
import { deviceRowDesc, sectionItems } from './rowHelpers';
import type { SettingGroupItem } from 'obsidian';

/**
 * What the source row says about recording this computer's own output.
 *
 * Whether the host can grant it is a fact of the installed build and of the
 * platform, so the row says which of the two answers applies here, with the
 * platform's own reason or the permission it asks for, rather than offering a
 * choice that would fail at the start of a recording. The option stays
 * selectable either way: a configuration synced from a machine that can do it
 * must survive a visit to a machine that cannot.
 * @param grant - What this build answers about granting the system output
 * @returns The row's description
 */
function systemAudioSourceDesc(grant: SystemAudioGrantSupport): string {
	const base = 'What this track records.';
	if (grant.refusal !== null) {
		return `${base} System audio is unavailable on this build. ${grant.refusal}`;
	}
	const permission = grant.permission === null ? '' : ` ${grant.permission}`;
	return `${base} System audio captures this computer's own output, so the other participants of a call reach the recording.${permission}`;
}

/**
 * Multi-track capture: the switch, how many tracks to offer, how they are
 * exported, and per track what it records, which input, its channel layout and
 * the processing it is captured with. Behind an entry of its own, since two
 * tracks alone are several device rows nobody configures twice. The
 * per-track rows are declared for every track the section can offer and
 * revealed by predicate, so changing the track count reveals rows instead of
 * rebuilding the tab.
 * @param settings - Live settings, read by the predicates
 * @param devices - Input devices as last enumerated
 * @param systemAudio - What this build answers about granting the system
 *   output, asked once for the whole tree
 */
export function multiTrackPage(
	settings: AudioRecorderSettings,
	devices: DeviceOptions,
	systemAudio: SystemAudioGrantSupport,
): SettingGroupItem {
	const available = isMultiTrackCaptureSupported();
	const active = (): boolean => settings.enableMultiTrack && available;
	// Said once for the whole section, as the capture support beside it is
	// read once. The answer is a fact of the platform and the installed build,
	// identical on all eight rows, and asking it costs a synchronous trip
	// through the remote module - which the framework would otherwise pay per
	// track, on every rebuild of the settings tree.
	const sourceDesc = systemAudioSourceDesc(systemAudio);
	const trackRows = (): SettingGroupItem[] => {
		const rows: SettingGroupItem[] = [];
		for (let track = 1; track <= MAX_TRACK_COUNT; track++) {
			const offered = (): boolean =>
				active() && track <= settings.maxTracks;
			// Where a track sits in the mix is only a question when there is a
			// mix: one file per track keeps every track exactly as captured.
			const mixed = (): boolean =>
				offered() && settings.outputMode === OutputMode.Single;
			// A place in the mix is bound to the track's device, exactly as
			// its channel layout is: the writer refuses one for a track with
			// no input, so a row that took the edit anyway accepted a number
			// and then showed the old one back.
			const unassigned = (): boolean =>
				!settings.trackAudioSources.get(track)?.deviceId;
			// A system-audio track is configured by being one, so it has no
			// device row and its placement rows are never blocked for want
			// of a device.
			const systemAudio = (): boolean =>
				settings.trackAudioSources.get(track)?.kind ===
				TrackSourceKind.SystemAudio;
			const unconfigured = (): boolean => !systemAudio() && unassigned();
			rows.push(
				{
					name: `Track ${String(track)} source`,
					aliases: ['system audio', 'loopback', 'desktop audio'],
					desc: sourceDesc,
					visible: offered,
					control: {
						type: 'dropdown',
						key: trackControlKey(track, 'kind'),
						options: TRACK_SOURCE_KIND_LABELS,
					},
				},
				{
					name: `Track ${String(track)} input`,
					aliases: ['audio source', 'device'],
					desc: deviceRowDesc(
						devices,
						`Input device recorded into track ${String(track)}.`,
						true,
					),
					visible: (): boolean => offered() && !systemAudio(),
					control: {
						type: 'dropdown',
						key: trackControlKey(track, 'deviceId'),
						options: devices.inputs,
					},
				},
				{
					name: `Track ${String(track)} channels`,
					aliases: ['channel layout', 'mono'],
					desc: `Channel layout recorded into track ${String(track)}: keep the device layout, or reduce it to mono.`,
					visible: (): boolean => offered() && !systemAudio(),
					control: {
						type: 'dropdown',
						key: trackControlKey(track, 'channelMode'),
						options: CHANNEL_MODE_LABELS,
						// A track with no device, or one whose device reports a
						// single capture channel, has no layout to choose.
						disabled: (): boolean =>
							!isChannelModeSelectionSupported() ||
							!devices.channelSelectable(
								settings.trackAudioSources.get(track)
									?.deviceId ?? '',
							),
					},
				},
				{
					name: `Track ${String(track)} processing`,
					aliases: [
						'noise suppression',
						'echo cancellation',
						'automatic gain control',
						'loopback',
						'system audio',
					],
					desc: `Browser filtering applied to track ${String(track)} as it is captured. A system-loopback input wants Raw: echo cancellation treats the far end of a call as this machine's own output and suppresses it.`,
					// Hidden on a system-audio track for the same reason the
					// device rows are. These filters are constraints of
					// getUserMedia, and such a track is granted by the host
					// instead, so the row would take an edit that reaches
					// nothing and report a choice the capture never made.
					visible: (): boolean => offered() && !systemAudio(),
					control: {
						type: 'dropdown',
						key: trackControlKey(track, 'processing'),
						options: TRACK_PROCESSING_LABELS,
						disabled: unconfigured,
					},
				},
				{
					name: `Track ${String(track)} level`,
					aliases: ['gain', 'volume', 'decibels'],
					desc: `Level applied to track ${String(track)} in the combined file, in decibels. A laptop microphone beside an interface is many decibels quieter, and the correction belongs to the track.`,
					visible: mixed,
					control: {
						type: 'number',
						key: trackControlKey(track, 'gainDb'),
						min: MIN_TRACK_GAIN_DB,
						max: MAX_TRACK_GAIN_DB,
						step: 1,
						disabled: unconfigured,
					},
				},
				{
					name: `Track ${String(track)} position`,
					aliases: ['pan', 'stereo', 'left', 'right'],
					desc: `Where track ${String(track)} sits in the combined file: -1 fully left, 0 centre, 1 fully right. A track placed off centre makes the combined file stereo.`,
					visible: mixed,
					control: {
						type: 'number',
						key: trackControlKey(track, 'pan'),
						min: -1,
						max: 1,
						step: 0.25,
						disabled: unconfigured,
					},
				},
			);
		}
		return rows;
	};
	return {
		type: 'page',
		name: 'Multi-track recording',
		desc: 'Recording several input devices at the same time.',
		displayValue: (): string =>
			active() ? `${String(settings.maxTracks)} tracks` : 'Off',
		// The track count alone reads the same whether the tracks have inputs
		// or not, and a track without one is what a recording is refused on.
		status: (): PageStatus => multiTrackStatus(settings),
		items: sectionItems(
			[
				{
					name: 'Enable multi-track recording',
					aliases: ['multitrack', 'interview', 'two mics'],
					desc: available
						? 'Record from several input devices at the same time.'
						: 'Not available on this device. Recording captures a single track from the default microphone.',
					control: {
						type: 'toggle',
						key: 'enableMultiTrack',
						disabled: !available,
					},
				},
				{
					name: 'Maximum tracks',
					desc: 'Number of simultaneous tracks to configure. Use only what you need.',
					visible: active,
					control: stepperControl({
						key: 'maxTracks',
						min: 1,
						max: MAX_TRACK_COUNT,
						step: 1,
					}),
				},
				{
					name: 'Output mode',
					desc: 'Export multi-track output as one combined file or one file per track.',
					visible: active,
					control: {
						type: 'dropdown',
						key: 'outputMode',
						options: {
							[OutputMode.Single]: 'Single file',
							[OutputMode.Multiple]: 'Multiple files',
						},
					},
				},
				{
					name: 'Match track levels',
					aliases: ['normalize', 'balance', 'levelling'],
					desc: 'Bring the tracks to a common level before combining them, so a quiet participant is not lost behind a loud one. Off by default: it is a judgement about the recording, and a session combined twice has to come out the same both times.',
					visible: (): boolean =>
						active() && settings.outputMode === OutputMode.Single,
					control: { type: 'toggle', key: 'mixAlignTrackLevels' },
				},
				...trackRows(),
			],
			TRACK_ROWS_CLASS,
		),
	};
}
