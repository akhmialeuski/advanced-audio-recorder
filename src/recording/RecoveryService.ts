/**
 * Startup recovery for recording sessions that died mid-recording
 * (crash, power loss, plugin unload). Reads the session journal,
 * prunes entries whose files no longer exist, and either hands the
 * surviving audio back to the user or discards it. What survives
 * is raw mid-stream segments that have to be reassembled, and, where
 * the session was cut into parts, the parts that are already complete
 * files. A mobile session can leave both. Each track is recovered without transcoding, because a
 * raw reassembled container is the safest artifact a truncated stream can
 * produce. A session that merges its tracks also gets the merged file a
 * normal stop would have written, mixed from the PCM segments or decoded
 * and encoded from those raw tracks, which stay beside it.
 * @module recording/RecoveryService
 */

import type { App } from 'obsidian';
import { PLUGIN_LOG_PREFIX, FORMAT_WAV } from '../constants';
import { directoryOf } from '../utils/paths';
import { wavPiecesFromPcmSegmentFiles } from '../audio/WavEncoder';
import { normalizePcmSampleFormat } from '../audio/pcm';
import {
	removeTemporaryArtifacts,
	resolveUniquePathInDirectory,
} from '../audio/RecordingFileManager';
import { mergeAudioTracks } from '../audio/AudioFormatConverter';
import type { TrackMix } from '../types';
import {
	type AssemblyTarget,
	removeAbandonedAssemblies,
	segmentPieces,
	writeAssembledFile,
} from './assembledFile';
import {
	mergedFileFormat,
	mergePlacement,
	streamMixToWav,
} from './mergeOutput';
import { sessionsOnDisk } from './orphanedSegments';
import { JOURNAL_VERSION } from './SessionJournal';
import type {
	JournalSession,
	JournalTrack,
	SessionJournal,
} from './SessionJournal';

/**
 * Outcome of recovering one session.
 */
export interface RecoveryResult {
	/** Paths of the recovered audio files. */
	recoveredPaths: string[];
	/** Base names of tracks that could not be recovered. */
	failedTracks: string[];
	/**
	 * True when the session merges its tracks and the merge of the recovered
	 * tracks failed. Each track is still recovered as its own file.
	 */
	mergeFailed: boolean;
	/** What is left to recover or discard, or null when nothing is. */
	remaining: JournalSession | null;
}

/**
 * Outcome of discarding one session.
 */
export interface DiscardResult {
	/** Paths that could not be removed. */
	failedPaths: string[];
	/** What is left to recover or discard, or null when nothing is. */
	remaining: JournalSession | null;
}

/** One track recovered from its segments, as the merge takes it. */
interface RecoveredTrack {
	/** Vault path of the recovered file. */
	path: string;
	/** The journaled track, which holds its place in the merged file. */
	track: JournalTrack;
}

/**
 * Mixes a recovered PCM session from the segments still on disk, the
 * bounded-memory route its stop takes to a WAV. The segments are headerless
 * PCM, so the surviving ones mix whatever was lost between them.
 * @param tracks - Tracks recovered from segments, in track order
 * @param mixes - Level and position of each track, in the same order
 * @param alignLevels - Whether the tracks are brought to one level first
 * @param target - Where the mixed file is written
 * @param app - Obsidian App instance
 * @returns Path of the file, or null when the session is not PCM or the
 * streaming mixer does not take it
 * @throws WavSizeLimitError when the mix would pass the WAV container ceiling
 */
async function streamMixPcmSegments(
	tracks: readonly RecoveredTrack[],
	mixes: readonly TrackMix[],
	alignLevels: boolean,
	target: AssemblyTarget,
	app: App,
): Promise<string | null> {
	if (!tracks.every(({ track }) => track.isPcm)) {
		return null;
	}

	return streamMixToWav(
		tracks.map(({ track }, index) => ({
			segmentPaths: track.segmentPaths,
			channels: track.pcmChannels,
			sampleRate: track.pcmSampleRate,
			...mixes[index],
		})),
		target,
		app,
		{
			alignLevels,
			// One width for the session: every track is captured by one setting
			format: normalizePcmSampleFormat(tracks[0]?.track.pcmFormat),
		},
	);
}

/**
 * Merges the tracks of an interrupted session into the one file a normal
 * stop would have written, through the same merge, placement and format as
 * {@link module:recording/RecordingFinalizer}. A PCM session written as WAV
 * is mixed from its segments in bounded memory, which is why the caller
 * removes them only afterwards. For any other session the recovered track
 * files are read back rather than held from the recovery loop, so only the
 * merge itself holds the session's audio at once.
 * @throws WavSizeLimitError when the mix would pass the WAV container ceiling
 * @param session - Journaled session with a merged file name
 * @param format - Format of the merged file
 * @param tracks - Tracks recovered from segments, in track order
 * @param target - Where the merged file is written
 * @param app - Obsidian App instance
 * @returns Path of the merged file
 */
async function mergeRecoveredTracks(
	session: JournalSession,
	format: string,
	tracks: readonly RecoveredTrack[],
	target: AssemblyTarget,
	app: App,
): Promise<string> {
	const mixes = tracks.map(({ track }): TrackMix => ({
		gainDb: track.gainDb ?? 0,
		pan: track.pan ?? 0,
	}));
	const alignLevels = session.alignTrackLevels ?? false;

	const streamed =
		format === FORMAT_WAV
			? await streamMixPcmSegments(
					tracks,
					mixes,
					alignLevels,
					target,
					app,
				)
			: null;
	if (streamed !== null) {
		return streamed;
	}

	const readTrack = async (track: RecoveredTrack): Promise<Blob> =>
		new Blob([await app.vault.adapter.readBinary(track.path)]);
	const merged = await mergeAudioTracks(
		tracks,
		format,
		session.bitrate,
		false,
		readTrack,
		readTrack,
		undefined,
		mergePlacement(mixes, alignLevels),
	);

	await app.vault.createBinary(target.path, await merged.arrayBuffer());
	return target.path;
}

/**
 * Adds the merged file to a recovery when a normal stop of the session would
 * have written one. A failed merge is reported on the result and leaves the
 * recovered tracks as they are.
 *
 * A rotation session's tracks are sets of parts, which this merge does not
 * join, so they stay one set per track. A track that failed would be missing
 * from the mix, and a merged file lacking one voice passes for the whole
 * conversation, so the session then stays one file per track. The same holds
 * for a track that left nothing on disk, which the journal no longer lists:
 * the session then holds fewer tracks than it recorded, and the missing
 * merged file is reported.
 * @param session - Journaled session
 * @param tracks - Tracks recovered from segments, in track order
 * @param result - The recovery's outcome, extended in place
 * @param device - Tag of this device
 * @param app - Obsidian App instance
 */
async function mergeAsStopWould(
	session: JournalSession,
	tracks: readonly RecoveredTrack[],
	result: RecoveryResult,
	device: string,
	app: App,
): Promise<void> {
	const baseName = ownsPartFiles(session)
		? undefined
		: session.mergedFileBaseName;
	if (baseName === undefined || result.failedTracks.length > 0) {
		return;
	}

	// A track that never flushed a segment was pruned before this recovery
	// began and is no failed track, yet its voice is missing all the same
	const [firstTrack] = tracks;
	if (
		firstTrack === undefined ||
		tracks.length !== session.mergedTrackCount
	) {
		result.mergeFailed = true;
		return;
	}

	try {
		const format = mergedFileFormat(session.outputFormat);
		const path = await resolveUniquePathInDirectory(
			directoryOf(firstTrack.path),
			`${baseName}.${format}`,
			app,
		);

		result.recoveredPaths.push(
			await mergeRecoveredTracks(
				session,
				format,
				tracks,
				{ path, device },
				app,
			),
		);
	} catch (error) {
		console.error(
			`${PLUGIN_LOG_PREFIX} Failed to merge recovered tracks:`,
			session.sessionId,
			error,
		);
		result.mergeFailed = true;
	}
}

/**
 * Whether the session's part files are the interrupted recording
 * itself. They are on the rotation capture mode, where the platform
 * cuts the recording by size, so they are pieces of it; on the stream mode
 * they are auto-split deliverables the user asked for, which recovery
 * reports on but never creates, moves, or deletes. A journal written before the field
 * existed can only have come from the stream mode.
 * @param session - Journaled session
 * @returns True when recovery owns the part files
 */
function ownsPartFiles(session: JournalSession): boolean {
	return session.captureMode === 'rotation';
}

/**
 * Keeps the paths that still exist on disk, in their journaled order.
 * @param paths - Journaled file paths
 * @param app - Obsidian App instance
 * @returns The subset that is still there
 */
async function survivingPaths(paths: string[], app: App): Promise<string[]> {
	const existing: string[] = [];
	for (const path of paths) {
		if (await app.vault.adapter.exists(path)) {
			existing.push(path);
		}
	}
	return existing;
}

/**
 * Drops from a track the files that no longer exist.
 * @param track - Journaled track
 * @param ownsParts - Whether its part files are the recording
 * @param app - Obsidian App instance
 * @returns The track, or null when recovery has nothing left to act on
 */
async function pruneTrack(
	track: JournalTrack,
	ownsParts: boolean,
	app: App,
): Promise<JournalTrack | null> {
	const segmentPaths = await survivingPaths(track.segmentPaths, app);

	// Part files are pruned on every session, so an entry pointing
	// at a file the user has since deleted never survives. They
	// keep a track alive only where recovery acts on them: on the
	// stream mode they are auto-split output that recovery reports
	// and never assembles, moves, or removes, so a track holding
	// nothing else has no answer to give the dialog's buttons.
	const partPaths = await survivingPaths(track.partPaths, app);

	if (segmentPaths.length === 0 && !(ownsParts && partPaths.length > 0)) {
		return null;
	}

	// A MediaRecorder stream is only playable from its first
	// segment (it carries the container header); losing it makes
	// the segments discard-only. Once lost it stays lost: the pruned
	// journal starts at a later segment, which must not pass for the
	// first one on the launch after a "Decide later".
	const headerLost =
		!track.isPcm &&
		segmentPaths.length > 0 &&
		(track.headerLost === true ||
			segmentPaths[0] !== track.segmentPaths[0]);

	return { ...track, segmentPaths, partPaths, headerLost };
}

/**
 * Prunes the files of every session, and the sessions left with none.
 * @param sessions - Sessions as journaled or found
 * @param app - Obsidian App instance
 * @returns The sessions recovery can act on
 */
async function pruneSessions(
	sessions: readonly JournalSession[],
	app: App,
): Promise<JournalSession[]> {
	const pruned: JournalSession[] = [];

	for (const session of sessions) {
		const tracks: JournalTrack[] = [];
		for (const track of session.tracks) {
			const kept = await pruneTrack(track, ownsPartFiles(session), app);
			if (kept) {
				tracks.push(kept);
			}
		}

		if (tracks.length > 0) {
			pruned.push({ ...session, tracks });
		}
	}

	return pruned;
}

/**
 * Reads the journaled sessions a recovery may work from.
 * A corrupt journal is deleted - nothing in it is actionable, and the
 * segments it named are found by their names. One that could not be read, or
 * was written by a newer plugin version, is left untouched, and so is every
 * file it may name.
 * @param journal - Session journal
 * @returns The sessions, or null when nothing may be decided from this journal
 */
async function readableSessions(
	journal: SessionJournal,
): Promise<JournalSession[] | null> {
	const { data, corrupt, unreadable } = await journal.readJournal();

	if (unreadable) {
		return null;
	}

	if (corrupt) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Recording journal is corrupt; removing it`,
		);
		await journal.discardJournalFile();
	}

	if (data && data.version > JOURNAL_VERSION) {
		console.warn(
			`${PLUGIN_LOG_PREFIX} Recording journal was written by a newer plugin version; leaving it untouched`,
		);
		return null;
	}

	return data?.sessions ?? [];
}

/**
 * Collects the sessions that still have recoverable files on disk: the
 * journaled ones, and the ones whose segments no journal entry names.
 * Prunes segments and part files that no longer exist, and drops the
 * tracks (and sessions) left holding nothing recovery can act on,
 * persisting the pruned journal: a crash before the first flush
 * therefore self-clears without prompting, and so does one that left
 * auto-split deliverables and no unfinished stream behind them.
 * A session still recording, here or on another device, is neither
 * offered nor changed.
 *
 * A file whose assembly the crash cut short is removed first: everything in it
 * is still in the segments offered here.
 * @param journal - Session journal
 * @param app - Obsidian App instance
 * @returns Sessions worth offering recovery for
 */
export async function collectRecoverableSessions(
	journal: SessionJournal,
	app: App,
): Promise<JournalSession[]> {
	await removeAbandonedAssemblies(app, journal.device);
	const sessions = await readableSessions(journal);
	if (!sessions) {
		return [];
	}

	const { offered, orphaned, withheld } = sessionsOnDisk(
		journal,
		sessions,
		app,
	);

	const pruned = await pruneSessions(offered, app);
	if (sessions.length > 0) {
		await journal.replaceSessions([...withheld, ...pruned]);
	}

	// Not journaled: the next launch finds them again as long as they exist
	return [...pruned, ...(await pruneSessions(orphaned, app))];
}

/**
 * Ends an answer to one session: what is left of it goes to the journal, and
 * back to the caller to be answered again.
 * @param journal - Session journal
 * @param session - The answered session
 * @param tracks - The tracks that still have files to act on
 * @returns What is left of the session, or null when it is settled
 */
async function settleAnswer(
	journal: SessionJournal,
	session: JournalSession,
	tracks: JournalTrack[],
): Promise<JournalSession | null> {
	const rest = { ...session, tracks };
	await journal.settleSession(rest);
	return tracks.length > 0 ? rest : null;
}

/** Where and as what a recovered track is written. */
interface RecoveryTarget {
	/** Folder the recording was going to. */
	directory: string;
	/** Container of the session's recorder streams. */
	recorderFormat: string;
	/** Tag of this device. */
	device: string;
}

/**
 * Puts the segments of one track back into the file they were cut from: a WAV
 * for PCM, the recorder's own container for the rest. Read and written a segment
 * at a time, because an interrupted long recording holds gigabytes.
 * @param track - Track with at least one segment
 * @param target - Where the file goes and what it is
 * @param app - Obsidian App instance
 * @returns Path of the recovered file
 * @throws When the segments hold nothing, or could not be read or written
 */
async function recoverTrackFile(
	track: JournalTrack,
	target: RecoveryTarget,
	app: App,
): Promise<string> {
	const path = await resolveUniquePathInDirectory(
		target.directory,
		`${track.fileBaseName}-recovered.${track.isPcm ? FORMAT_WAV : target.recorderFormat}`,
		app,
	);

	const pieces = track.isPcm
		? wavPiecesFromPcmSegmentFiles(
				track.segmentPaths,
				{
					channels: track.pcmChannels,
					sampleRate: track.pcmSampleRate,
					// A journal written before the width became a choice
					// names none, and every such session was sixteen bits.
					format: normalizePcmSampleFormat(track.pcmFormat),
				},
				app,
			)
		: segmentPieces(track.segmentPaths, app);

	const written = await writeAssembledFile(
		app,
		{ path, device: target.device },
		pieces,
	);
	if (written === null) {
		throw new Error('The segments hold no audio');
	}

	return written;
}

/**
 * Recovers one interrupted session. A rotation session's part files
 * are already complete recordings carrying the names the normal
 * finalization would have given them, so recovering them means keeping
 * them and naming the set back to the user. Whatever segments a
 * session left are reassembled: PCM tracks into WAV files,
 * MediaRecorder tracks byte-concatenated into their recorder container
 * format. Reassembled output lands in the directory of the first
 * segment - where the user was recording - not in the currently
 * configured save folder, which may have changed since the crash.
 * Successfully recovered tracks leave the journal; tracks whose
 * segments failed stay for the next launch.
 * @param session - Session to recover (as returned by collect)
 * @param journal - Session journal
 * @param app - Obsidian App instance
 * @returns Recovered file paths, unrecoverable track names and what is left
 */
export async function recoverSession(
	session: JournalSession,
	journal: SessionJournal,
	app: App,
): Promise<RecoveryResult> {
	const result: RecoveryResult = {
		recoveredPaths: [],
		failedTracks: [],
		mergeFailed: false,
		remaining: null,
	};
	const remainingTracks: JournalTrack[] = [];
	const adoptsParts = ownsPartFiles(session);
	const recoveredTracks: RecoveredTrack[] = [];

	for (const track of session.tracks) {
		if (adoptsParts) {
			result.recoveredPaths.push(...track.partPaths);
		}

		// An adopted part is settled whatever happens to the segments of
		// the same track, so a track kept for a retry keeps only those
		const journaled = adoptsParts ? { ...track, partPaths: [] } : track;

		try {
			const [firstSegmentPath] = track.segmentPaths;
			if (firstSegmentPath === undefined) {
				continue;
			}

			if (!track.isPcm && track.headerLost) {
				// No container header - the data is not playable
				result.failedTracks.push(track.fileBaseName);
				remainingTracks.push(journaled);
				continue;
			}

			const outputPath = await recoverTrackFile(
				track,
				{
					directory: directoryOf(firstSegmentPath),
					recorderFormat: session.recorderFormat,
					device: journal.device,
				},
				app,
			);
			result.recoveredPaths.push(outputPath);
			recoveredTracks.push({ path: outputPath, track });
		} catch (error) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Failed to recover track:`,
				track.fileBaseName,
				error,
			);
			result.failedTracks.push(track.fileBaseName);
			remainingTracks.push(journaled);
		}
	}

	await mergeAsStopWould(
		session,
		recoveredTracks,
		result,
		journal.device,
		app,
	);

	// Only now, because the merge of a PCM session streams from the segments,
	// and a recovery cut short during the merge is offered again while they
	// and the journal entry are still there
	await removeTemporaryArtifacts(
		recoveredTracks.flatMap(({ track }) => track.segmentPaths),
		'Failed to remove recovered segment file',
		app,
	);

	result.remaining = await settleAnswer(journal, session, remainingTracks);
	return result;
}

/**
 * Discards the files of one interrupted session that the user turned
 * down. Segments always go. Part files go only on the rotation capture
 * mode, where they are the recording being turned down; on the stream
 * mode they are auto-split output the user already has and they are
 * never touched. Anything that could not be removed stays journaled
 * for a retry on the next launch.
 * @param session - Session to discard (as returned by collect)
 * @param journal - Session journal
 * @param app - Obsidian App instance
 * @returns Paths that could not be removed, and what is left of the session
 */
export async function discardSession(
	session: JournalSession,
	journal: SessionJournal,
	app: App,
): Promise<DiscardResult> {
	const discardsParts = ownsPartFiles(session);
	const doomed = session.tracks.flatMap((track) => [
		...track.segmentPaths,
		...(discardsParts ? track.partPaths : []),
	]);
	const failedPaths = await removeTemporaryArtifacts(
		doomed,
		'Failed to discard a file of an interrupted recording',
		app,
	);

	const failed = new Set(failedPaths);
	const remainingTracks = session.tracks
		.map((track) => ({
			...track,
			segmentPaths: track.segmentPaths.filter((path) => failed.has(path)),
			partPaths: discardsParts
				? track.partPaths.filter((path) => failed.has(path))
				: track.partPaths,
		}))
		.filter(
			(track) =>
				track.segmentPaths.length > 0 ||
				(discardsParts && track.partPaths.length > 0),
		);

	return {
		failedPaths,
		remaining: await settleAnswer(journal, session, remainingTracks),
	};
}
