/**
 * Where a finished transcript is written and how each line is formatted.
 * @module settings/sections/transcriptOutputSection
 */

import {
	labelsSpeakers,
	NO_SPEAKERS,
	optionHelp,
	optionUnsettable,
} from '../../transcription/runOptionHelp';
import {
	TRANSCRIPT_DESTINATION_LABELS,
	TRANSCRIPT_FILE_FORMAT_LABELS,
} from '../labels';
import type { AudioRecorderSettings } from '../settingsSchema';
import { SETTINGS_SECTION_CLASS } from './context';
import { TranscriptDestination } from '../../transcription/TranscriptTypes';
import type { SettingDefinition, SettingDefinitionItem } from 'obsidian';
import { optionLabel } from '../../transcription/runOptionTables';

/**
 * Where a finished transcript goes and how it is written. The speaker-related
 * rows are disabled without diarization in effect: they exist, the current
 * engine and settings just produce no speaker labels for them to format.
 * @param settings - Live settings, read by the predicates
 * @param openVoiceMemory - Opens the speaker memory dialog
 */
export function transcriptOutputGroup(
	settings: AudioRecorderSettings,
	openVoiceMemory: () => void,
): SettingDefinitionItem {
	const diarizes = (): boolean => labelsSpeakers(settings);

	const template = (
		key: string,
		name: string,
		desc: string,
		speakerOnly = false,
	): SettingDefinition => ({
		name,
		desc: speakerOnly && !diarizes() ? NO_SPEAKERS : desc,
		control: {
			type: 'text',
			key,
			validate: (value: string): string | undefined =>
				value.trim() === '' ? 'A template cannot be empty.' : undefined,
			...(speakerOnly ? { disabled: (): boolean => !diarizes() } : {}),
		},
	});

	return {
		type: 'group',
		cls: SETTINGS_SECTION_CLASS,
		heading: 'Transcript output',
		visible: (): boolean => settings.transcriptionEnabled,
		items: [
			{
				name: optionLabel('destination'),
				desc: optionHelp('destination', settings),
				control: {
					type: 'dropdown',
					key: 'transcriptDestination',
					options: TRANSCRIPT_DESTINATION_LABELS,
				},
			},
			{
				name: optionLabel('format'),
				desc: optionHelp('format', settings),
				visible: (): boolean =>
					settings.transcriptDestination !==
					TranscriptDestination.Note,
				control: {
					type: 'dropdown',
					key: 'transcriptFileFormat',
					options: TRANSCRIPT_FILE_FORMAT_LABELS,
				},
			},
			{
				name: optionLabel('heading'),
				desc: optionHelp('heading', settings),
				control: { type: 'text', key: 'transcriptHeading' },
			},
			{
				name: optionLabel('timestamps'),
				control: {
					type: 'toggle',
					key: 'transcriptIncludeTimestamps',
				},
			},
			{
				name: optionLabel('links'),
				desc: optionHelp('links', settings),
				control: { type: 'toggle', key: 'transcriptTimestampLinks' },
			},
			{
				name: optionLabel('speakers'),
				desc: optionHelp('speakers', settings),
				control: {
					type: 'toggle',
					key: 'transcriptIncludeSpeakers',
					disabled: (): boolean =>
						optionUnsettable('speakers', settings),
				},
			},
			{
				name: optionLabel('merge'),
				desc: optionHelp('merge', settings),
				control: {
					type: 'toggle',
					key: 'transcriptMergeConsecutiveSpeaker',
					disabled: (): boolean =>
						optionUnsettable('merge', settings),
				},
			},
			template(
				'transcriptTimestampFormat',
				'Timestamp format',
				'Template for the timestamp; {time} is the timecode or link.',
			),
			template(
				'transcriptSpeakerFormat',
				'Speaker format',
				'Template for the speaker label; {speaker} is the name.',
				true,
			),
			template(
				'transcriptLineFormat',
				'Line format',
				'Arrangement of {timestamp} {speaker} {text}.',
			),
			{
				name: 'Rename speakers',
				aliases: ['speaker names', 'labels'],
				desc: 'Add a "Rename speakers" action that replaces diarized labels with participant names in an existing transcript.',
				control: {
					type: 'toggle',
					key: 'transcriptionSpeakerRenameEnabled',
				},
			},
			{
				name: 'Remember voices',
				aliases: ['speaker memory', 'voiceprint', 'recognize speakers'],
				desc: 'Recognize people you have named before and fill in their names in "Rename speakers". Voices are compared on this device and kept in the plugin folder. A voice is biometric data, so ask the people you record.',
				visible: (): boolean =>
					settings.transcriptionSpeakerRenameEnabled,
				control: { type: 'toggle', key: 'speakerVoiceMemoryEnabled' },
			},
			{
				name: 'Recognize speakers after transcription',
				aliases: ['automatic speaker names', 'speaker memory'],
				desc: diarizes()
					? 'Listen to the speakers of every new transcript and write the names of the people recognized right away, without opening "Rename speakers". Needs the two files below.'
					: NO_SPEAKERS,
				visible: (): boolean =>
					settings.transcriptionSpeakerRenameEnabled &&
					settings.speakerVoiceMemoryEnabled,
				control: {
					type: 'toggle',
					key: 'speakerVoicesOnTranscribe',
					disabled: (): boolean => !diarizes(),
				},
			},
			{
				name: 'Manage remembered voices',
				aliases: ['speaker memory', 'voice model', 'forget voices'],
				desc: 'Add the two files recognition needs, see whose voices are remembered, and forget them.',
				visible: (): boolean =>
					settings.transcriptionSpeakerRenameEnabled,
				action: openVoiceMemory,
			},
		],
	};
}
