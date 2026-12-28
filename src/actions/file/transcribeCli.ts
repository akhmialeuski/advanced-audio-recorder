/**
 * Transcription started from the command line.
 *
 * The command runs the same transcription the dialog and the queue run, with
 * no dialog: a transcription is a paid job that can run for minutes, so it
 * shows its progress in a notice with a Cancel, as a conversion or a split
 * started from the command line does. What the dialog lets the user change for
 * one run, the command line takes as parameters, so the run is the one the
 * dialog would have made with the same choices - starting, as the dialog
 * does, from the default preset unless another one or none is named; the
 * `dialog` flag opens the dialog instead, for choices made in the app.
 *
 * The answer comes back at once by default, saying the run was started. With
 * `wait` the command answers once the run is over, with where the transcript
 * went - which is what a script that goes on to read the transcript needs.
 * @module actions/file/transcribeCli
 */

import type { CliData, CliFlags } from 'obsidian';
import { transcriptionRefusal } from '../../settings/settingsAttention';
import { ProfileKindId, setSelectedProfileId } from '../../settings/profiles';
import { Notice } from 'obsidian';
import {
	runOutcomeNotice,
	TranscriptDestination,
	type TranscriptionRunOutcome,
} from '../../transcription/api';
import type { TranscriptionRun } from '../../transcription/runOptions';
import {
	CHOICES,
	LANGUAGE,
	LANGUAGE_PARAM,
	MODELS,
	NUMBERS,
	PROFILES,
	SWITCHES,
	TEXTS,
} from '../../transcription/runOptionTables';
import {
	PRESET_PARAM,
	runWithPreset,
	withPresetProblem,
	type PresetRun,
} from '../../transcription/runPreset';
import { JobProgressNotice } from '../../ui/JobProgressNotice';
import {
	choiceParam,
	cliFlag,
	flagParam,
	SWITCH_OFF,
	SWITCH_ON,
	valueParam,
	WAIT_FLAG,
} from '../../obsidian/cliArgs';
import type { FileContext } from './FileContext';
import { isRefusal } from '../../utils/refusal';

/** The parameters of the transcribe command, beyond its target. */
export const TRANSCRIBE_PARAMS: CliFlags = {
	[LANGUAGE_PARAM]: valueParam('<codes>', LANGUAGE.description),
	...Object.fromEntries(
		MODELS.map((option) => [
			option.param,
			valueParam('<id>', option.description),
		]),
	),
	[PRESET_PARAM]: valueParam(
		'<preset>',
		'Transcription preset the run starts from, by name; the default preset when left out, none for the general settings. Other parameters override it.',
	),
	...Object.fromEntries(
		CHOICES.map((option) => [
			option.param,
			choiceParam(option.values, option.description),
		]),
	),
	...Object.fromEntries(
		SWITCHES.map((option) => [
			option.param,
			choiceParam([SWITCH_ON, SWITCH_OFF], option.description),
		]),
	),
	...Object.fromEntries(
		TEXTS.map((option) => [
			option.param,
			valueParam('<text>', option.description),
		]),
	),
	...Object.fromEntries(
		NUMBERS.map((option) => [
			option.param,
			valueParam(
				`<${String(option.min)}-${String(option.max)}>`,
				option.description,
			),
		]),
	),
	...Object.fromEntries(
		PROFILES.map((option) => [
			option.param,
			valueParam('<profile>', option.description),
		]),
	),
	[WAIT_FLAG]: flagParam(
		'Answer once the transcript is written, not once the run started.',
	),
};

/** A transcript written as a file, which always sits beside its recording. */
const BESIDE = 'a transcript file next to the recording';

/**
 * Where a destination puts the transcript, in words.
 * @param destination - The run's destination
 * @param notePath - The note it was written for, '' for none
 */
function transcriptPlace(destination: string, notePath: string): string {
	if (notePath === '') {
		// Nothing goes into a note without one; every destination is a file.
		return BESIDE;
	}
	switch (destination) {
		case TranscriptDestination.Note:
			return notePath;
		case TranscriptDestination.Both:
			return `${notePath} and ${BESIDE}`;
		case TranscriptDestination.Link:
			return `${BESIDE}, linked from ${notePath}`;
		default:
			return BESIDE;
	}
}

/**
 * Says where a finished run put the transcript.
 * @param path - The recording
 * @param outcome - How the run ended
 */
export function describeTranscriptionOutcome(
	path: string,
	outcome: TranscriptionRunOutcome,
): string {
	if (outcome.status === 'cancelled') {
		return `Transcription of ${path} was cancelled in Obsidian.`;
	}
	if (outcome.status === 'failed') {
		return `Transcription of ${path} failed: ${outcome.message}`;
	}
	const where = transcriptPlace(outcome.destination, outcome.notePath);
	const missing =
		outcome.missingParts === 0
			? ''
			: ` ${String(outcome.missingParts)} part${
					outcome.missingParts === 1 ? '' : 's'
				} failed and can be transcribed again with retry-failed.`;
	return `Transcribed ${path} into ${where}.${missing}`;
}

/**
 * Keeps the profiles typed for a run as the next defaults, as a pick in the
 * dialog is. The run itself, and the chapters that follow it, read the run's
 * own copy.
 * @param context - The recording, for the settings and their saving
 * @param picks - The profiles typed
 */
async function keepPicks(
	{ services }: FileContext,
	picks: TranscriptionRun['picks'],
): Promise<void> {
	if (picks.length === 0) {
		return;
	}
	const live = services.getSettings();
	for (const pick of picks) {
		setSelectedProfileId(live, pick.kind, pick.id);
	}
	await services.saveSettings();
}

/**
 * Starts a transcription from the command line.
 *
 * The note the transcript goes into is the one the command named, never
 * whichever note happens to be active in the app: a script cannot see which
 * one that is. With no note named, a transcript meant for a note is written as
 * a file next to the recording, as the dialog does when no note is open.
 * @param context - The recording and the note it was reached through
 * @param args - The arguments as typed
 * @returns The answer
 */
export async function transcribeFromCli(
	context: FileContext,
	args: CliData,
): Promise<string> {
	const read = runWithPreset(context.services.getSettings(), args);
	if (isRefusal(read)) {
		return read.refusal;
	}
	// Every answer past the preset says why the default one was left out,
	// a refusal most of all: it names the general engine the run fell to.
	return withPresetProblem(
		read.value.presetProblem,
		await transcribePresetRun(
			context,
			read.value,
			cliFlag(args, WAIT_FLAG),
		),
	);
}

/**
 * Runs a transcription on the preset it was read with.
 * @param context - The recording and the note it was reached through
 * @param run - The run, with the preset under it
 * @param wait - Whether the answer waits for the run to end
 * @returns The answer, without the preset's problem
 */
async function transcribePresetRun(
	context: FileContext,
	run: PresetRun,
	wait: boolean,
): Promise<string> {
	const { file, services } = context;
	const live = services.getSettings();
	// Asked before anything opens: the same conditions the run refuses on, so
	// a job that cannot work is answered with its reason rather than started.
	const refusal = transcriptionRefusal(run.apply(live));
	if (refusal) {
		return refusal;
	}
	await keepPicks(context, run.picks);
	// Told where the run is seen, as the dialog shows it on its Preset row,
	// and in the answer, for a script that reads no notice.
	if (run.presetProblem !== null) {
		new Notice(run.presetProblem);
	}
	const settled = JobProgressNotice.around(
		`Transcribing "${file.name}"`,
		async (onProgress, token) => {
			const outcome = await services.transcriber.transcribe({
				file,
				settings: run.apply(services.getSettings()),
				notePath: context.origin.note?.path ?? '',
				// A template typed here is a pick for the run, as the dialog's
				// is, and wins over the note's rules. One a preset states is
				// not: a preset saved from a template run states the one the
				// run had, and would shadow every rule of every note.
				templatePicked: run.picks.some(
					(pick) => pick.kind === ProfileKindId.LlmTemplate,
				),
				// Nothing measured the recording first, so an engine that
				// reports no usage leaves the run unpriced rather than guessed.
				durationSeconds: () => null,
				token,
				onProgress: (fraction, label) => {
					onProgress(
						`${label} ${String(Math.round(fraction * 100))}%`,
						fraction,
					);
				},
			});
			// Whoever watches the app is told how it ended, as the dialog
			// tells them; the answer on the terminal comes only with wait.
			const notice = runOutcomeNotice(outcome);
			if (notice !== null) {
				new Notice(notice);
			}
			return outcome;
		},
	);
	return wait
		? describeTranscriptionOutcome(file.path, await settled)
		: `Started transcribing ${file.path} in Obsidian.`;
}
