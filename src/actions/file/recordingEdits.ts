/**
 * The file actions that edit what belongs to a recording rather than its
 * audio: transcribing the parts that failed, generating and exporting its
 * chapters, and deleting it - on its own, or with its links.
 *
 * Each is written once and reached from every surface: the menu and the
 * palette tell the user in a notice, the command line answers with the same
 * sentence. Where a dialog stands between the user and the job (chapters,
 * export), the command line takes the dialog's choices as parameters.
 * @module actions/file/recordingEdits
 */

import type { CliData, CliFlags } from 'obsidian';
import { PLUGIN_LOG_PREFIX } from '../../constants';
import { errorMessage } from '../../errors';
import type { AudioRecorderSettings } from '../../settings/settingsSchema';
import {
	TranscriptionCancelledError,
	TranscriptionService,
	type TranscribeRunCost,
} from '../../transcription/TranscriptionService';
import { answerOnDefaultPreset } from '../../transcription/runPreset';
import {
	FailedPartRetry,
	serviceRunner,
	type RetryOutcome,
} from '../../transcription/retryFailedParts';
import {
	applyChapterRunChoices,
	commitChapterRunSettings,
} from '../../chapters/chapterRunSettings';
import {
	chapterExportText,
	ChapterExportView,
	writeChapterExportFile,
} from '../../chapters/chapterExportFiles';
import { timecodeLinkBuilder } from '../../obsidian/timecodeRefs';
import { moveToTrash } from '../../obsidian/trash';
import { removeReferences, wholeFileReferences } from '../../utils/LinkUpdater';
import { collectingNotify } from '../../utils/notify';
import {
	choiceParam,
	cliChoice,
	cliFlag,
	cliText,
	flagParam,
	valueParam,
} from '../../obsidian/cliArgs';
import type { ActionServices } from '../core/actionServices';
import type { FileContext } from './FileContext';
import type { TFile } from 'obsidian';
import { isRefusal } from '../../utils/refusal';

/**
 * One sentence saying what the top-up did.
 * @param outcome - What the retry reports
 * @returns The sentence
 */
export function describeRetryOutcome(outcome: RetryOutcome): string {
	if (outcome.blocked) {
		return outcome.blocked;
	}
	const plural = (count: number, noun: string): string =>
		`${String(count)} ${noun}${count === 1 ? '' : 's'}`;
	// Files are named whenever no note was written, so a top-up that wrote
	// nothing still says so rather than ending on "Recovered 0 segments".
	const written = [
		...(outcome.rewritten > 0 || outcome.updatedNotes === 0
			? [`rewrote ${plural(outcome.rewritten, 'transcript file')}`]
			: []),
		...(outcome.updatedNotes > 0
			? [`updated ${plural(outcome.updatedNotes, 'note')}`]
			: []),
	].join(' and ');
	const sentences = [
		`Recovered ${plural(outcome.recovered, 'segment')} and ${written}.`,
	];
	if (outcome.keptNotes > 0) {
		sentences.push(
			`${plural(outcome.keptNotes, 'note')} kept as before: no line in ${
				outcome.keptNotes === 1 ? 'it' : 'them'
			} carries a timecode link into the recording to place the recovered lines by.`,
		);
	}
	if (outcome.stillMissing.length > 0) {
		sentences.push(
			`${plural(outcome.stillMissing.length, 'part')} failed again.`,
		);
	}
	return sentences.join(' ');
}

/**
 * Tops up a recording's transcript with the parts that failed.
 *
 * Whether anything is missing cannot be known without reading the sidecar,
 * and an action's availability is decided synchronously, so the action is
 * offered wherever the sidecar was not read, and a recording with nothing
 * missing is told so. Offering it only after something warmed a cache would
 * hide it exactly when it is wanted.
 * @param file - The recording to top up
 * @param services - Injected services
 * @returns What happened, in one sentence; never throws
 */
export async function retryFailedParts(
	file: TFile,
	services: ActionServices,
): Promise<string> {
	// A top-up starts from the default preset as it stands now, as every run
	// that offers no pick does. The failed-parts record keeps no trace of the
	// preset or the engine of the run that lost them, so a transcript made
	// with another preset gets its parts from the default preset's engine.
	return answerOnDefaultPreset(services.getSettings(), (settings) =>
		retryOnSettings(file, services, settings),
	);
}

/**
 * Asks the engine for the parts that failed and counts what it charged in the
 * session total, also when the top-up was billed and then failed. A top-up
 * calls the same paid engine a full run does, so it is counted by the same
 * rule, priced against the stretches it sent rather than the whole recording.
 * @param file - The recording
 * @param services - The action services
 * @param settings - The settings of the top-up
 * @returns What the retry reports
 */
async function retryCounted(
	file: TFile,
	services: ActionServices,
	settings: AudioRecorderSettings,
): Promise<RetryOutcome> {
	const count = (
		cost: TranscribeRunCost | undefined,
		sentSeconds: number | null,
	): void => {
		if (cost) {
			services.transcriptionCosts?.recordRun(cost, settings, sentSeconds);
		}
	};

	// The last cumulative cost the engine reported, for a top-up that fails:
	// it has no outcome to read the cost from.
	let lastCost: TranscribeRunCost | undefined;

	const retry = new FailedPartRetry(
		services.app,
		file,
		services.recordingSidecar,
		serviceRunner(
			new TranscriptionService(services.app, () => settings, {
				costSink: services.transcriptionCosts,
			}),
			// The same sidecar the retry reads its failed parts from, so the
			// recovered segments come back under the speaker names the user
			// assigned rather than the engine's own labels.
			services.recordingSidecar,
			services.unloadToken,
			(cost) => {
				lastCost = cost;
			},
		),
		settings,
	);

	try {
		const outcome = await retry.retry();
		count(outcome.cost, outcome.sentSeconds);
		return outcome;
	} catch (error) {
		count(lastCost, null);
		throw error;
	}
}

/**
 * Transcribes the parts that failed on the settings given.
 * @param file - The recording
 * @param services - The action services
 * @param settings - The settings, read once: the service, the retry, the
 *   cost and the chapters see one copy
 * @returns What happened, in one sentence; never throws
 */
async function retryOnSettings(
	file: TFile,
	services: ActionServices,
	settings: AudioRecorderSettings,
): Promise<string> {
	try {
		const outcome = await retryCounted(file, services, settings);

		// Generated chapters were cut from the transcript with the gap, so a
		// top-up that filled any of it generates them again. Whether the run
		// made chapters is read from the recording rather than the stored
		// setting, because the dialog and the command line decide that per run
		// without storing it. A top-up that brought nothing back changed no
		// text and would pay the LLM for the same chapters. Left to finish in
		// the background, as after a run from the dialog: the generator reports
		// itself through notices and replaces only generated chapters. A
		// top-up that completed only a note hands over no transcript, and the
		// generator then reads the note's lines, the recovered ones included.
		if (
			outcome.recovered > 0 &&
			settings.transcriptionAutoChaptersEnabled &&
			(await services.autoChapters.hasExistingChapters(file))
		) {
			void services.autoChapters.generate(file, outcome.transcript, {
				runSettings: settings,
			});
		}
		return describeRetryOutcome(outcome);
	} catch (error) {
		if (error instanceof TranscriptionCancelledError) {
			return 'Transcribing the missing parts was cancelled.';
		}
		console.error(
			`${PLUGIN_LOG_PREFIX} Failed to transcribe the missing parts of ${file.path}:`,
			error,
		);
		return `Could not transcribe the missing parts: ${errorMessage(error)}`;
	}
}

/** Allows replacing chapters generated before. */
export const REPLACE_FLAG = 'replace';

/** The parameters of the chapters command, beyond its target. */
export const CHAPTER_PARAMS: CliFlags = {
	profile: valueParam(
		'<profile>',
		'Chapter guidance profile, or none. Kept as the default.',
	),
	llm: valueParam('<engine>', 'LLM engine. Kept as the default.'),
	model: valueParam('<model>', 'Model of that engine. Kept as the default.'),
	[REPLACE_FLAG]: flagParam('Replace the chapters generated before.'),
};

/**
 * Generates a recording's chapters from its transcript.
 *
 * The run starts from the default preset, as every run does. The choices are
 * the dialog's and, as there, the ones typed become the stored defaults.
 * Chapters generated before are kept unless `replace` is typed, the answer
 * the dialog asks for before replacing.
 * @param context - The recording
 * @param args - The arguments as typed
 * @returns The answer
 */
export async function generateChaptersFromCli(
	context: FileContext,
	args: CliData,
): Promise<string> {
	return answerOnDefaultPreset(context.services.getSettings(), (start) =>
		generateChaptersOnSettings(context, args, start),
	);
}

/**
 * Generates a recording's chapters on the settings given.
 * @param context - The recording
 * @param args - The arguments as typed
 * @param start - The settings, read once, the default preset over them
 * @returns The answer, without the preset's problem
 */
async function generateChaptersOnSettings(
	context: FileContext,
	args: CliData,
	start: AudioRecorderSettings,
): Promise<string> {
	const { file, services } = context;
	if (
		!cliFlag(args, REPLACE_FLAG) &&
		(await services.autoChapters.hasExistingChapters(file))
	) {
		return `${file.path} already has generated chapters. Add ${REPLACE_FLAG} to generate them again; bookmarks and chapters added by hand are kept.`;
	}
	const choices = {
		profile: cliText(args, 'profile'),
		llm: cliText(args, 'llm'),
		model: cliText(args, 'model'),
	};
	const run = { ...start };
	const refusal = applyChapterRunChoices(run, choices);
	if (refusal) {
		return refusal;
	}
	if (Object.values(choices).some((choice) => choice !== null)) {
		commitChapterRunSettings(services.getSettings(), start, run);
		await services.saveSettings();
	}
	const said = collectingNotify();
	await services.autoChapters.generate(file, undefined, {
		notify: said.notify,
		runSettings: run,
	});
	return said.messages.join('\n');
}

/** Every representation an export writes. */
const EXPORT_VIEWS: readonly ChapterExportView[] =
	Object.values(ChapterExportView);

/** Prints the representation instead of writing it. */
export const PRINT_FLAG = 'print';

/** The parameters of the export command, beyond its target. */
export const EXPORT_PARAMS: CliFlags = {
	format: choiceParam(
		EXPORT_VIEWS,
		'Timecoded list, cue sheet, or Markdown outline. Defaults to list.',
	),
	[PRINT_FLAG]: flagParam(
		'Print it instead of writing a file. The outline is always printed.',
	),
};

/**
 * Exports a recording's chapters and markers: the list or the cue sheet is
 * written beside the recording, as the dialog writes it; the outline, which
 * is Markdown for a note, is printed, ready for Obsidian's own `append`.
 * @param context - The recording and the note links resolve in
 * @param args - The arguments as typed
 * @returns The answer
 */
export async function exportChaptersFromCli(
	context: FileContext,
	args: CliData,
): Promise<string> {
	const { file, services, origin } = context;
	const view = cliChoice(args, 'format', EXPORT_VIEWS);
	if (isRefusal(view)) {
		return view.refusal;
	}
	const markers = await services.recordingSidecar.getMarkers(file.path);
	if (markers.length === 0) {
		return `${file.path} has no chapters or markers to export.`;
	}
	const source = {
		file,
		markers,
		linkBuilder: timecodeLinkBuilder(
			services.app,
			file,
			origin.note?.path ?? '',
		),
	};
	const chosen = view.value ?? ChapterExportView.List;
	if (chosen === ChapterExportView.Outline || cliFlag(args, PRINT_FLAG)) {
		return chapterExportText(chosen, source);
	}
	const written = await writeChapterExportFile(services.app, chosen, source);
	return `Markers written to ${written}.`;
}

/**
 * Deletes a recording together with its link in the note it was reached
 * through.
 *
 * With the link the menu or the cursor was on, exactly that link is removed,
 * from the open editor. Reached through a note alone - the command line names
 * a note, not a position in it - every link and embed of the whole recording
 * is removed from that note; links into it at a point, a transcript's `#t=`
 * timecodes, stay, since they are part of the lines around them.
 * @param context - The recording, its note, and the link when there is one
 * @returns What was done
 * @throws When the recording could not be moved to the trash
 */
export async function deleteRecordingWithLink(
	context: FileContext,
): Promise<string> {
	const { file, services } = context;
	const { note, link } = context.origin;
	const { app } = services;

	// The link the menu or the cursor was on goes with the recording when it
	// links the whole recording. A link into a part of it is not "the link"
	// to the recording, so the note's whole-file links go instead.
	if (link?.subpath === '') {
		await moveToTrash(app, file);

		// The note may have changed since the menu opened, while the delete
		// was being confirmed or the file moved
		const from = { line: link.line, ch: link.start };
		const to = { line: link.line, ch: link.end };
		if (link.editor.getRange(from, to) !== link.text) {
			return 'Recording deleted. The note changed meanwhile, so its link was left in place.';
		}

		link.editor.replaceRange('', from, to);
		return 'Recording and link deleted';
	}

	if (!note) {
		await moveToTrash(app, file);
		return 'Recording deleted';
	}

	// Found before the file goes: a link to a file that is gone resolves to
	// nothing and could no longer be told from any other.
	const found = wholeFileReferences(app, note, file);
	await moveToTrash(app, file);
	const removed = await removeReferences(app, note, found.references);

	const left: string[] = [];
	if (removed.skipped > 0) {
		left.push(
			`${String(removed.skipped)} link(s) changed since the note was last indexed and were left in place`,
		);
	}
	if (found.frontmatter > 0) {
		left.push(
			`${String(found.frontmatter)} link(s) in the properties were left in place`,
		);
	}

	return `Deleted ${file.path} and removed ${String(removed.removed)} link(s) to it from ${note.path}.${
		left.length > 0 ? ` ${left.join('; ')}.` : ''
	}`;
}
