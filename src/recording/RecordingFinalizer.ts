/**
 * Finalization stage of the recording pipeline: turns flushed segment
 * files and remaining buffers into final audio files, mixes
 * multi-track sessions, cleans up temporary artifacts, inserts note
 * links, and reports deduplicated save progress.
 * @module recording/RecordingFinalizer
 */

import { Notice } from 'obsidian';
import type { App } from 'obsidian';
import { renderRecordingFileName } from './recordingFileName';
import type {
	InsertionContext,
	RecordingSaveResult,
	RecordingSessionConfig,
	RecordingTarget,
	SaveProgress,
	TrackFileGroup,
} from '../types';
import type { AudioRecorderSettings } from '../settings/settingsSchema';
import { OutputMode } from '../types';
import {
	PLUGIN_LOG_PREFIX,
	FORMAT_WAV,
	MERGED_FILE_SOURCE_NAME,
} from '../constants';
import { DebugLogger } from '../utils/DebugLogger';
import {
	wavPiecesFromPcmSegmentFiles,
	WAV_SIZE_LIMIT_MESSAGE,
	WavSizeLimitError,
} from '../audio/WavEncoder';
import {
	resolveUniquePath,
	saveAudioFile,
	removeTemporaryArtifacts,
	cleanupIntermediateFiles,
} from '../audio/RecordingFileManager';
import {
	isOfflineOnlyFormat,
	mergeAudioTracks,
} from '../audio/AudioFormatConverter';
import type { EncodingWorkerClient } from '../audio/EncodingWorkerClient';
import {
	mergedFileFormat,
	mergePlacement,
	streamMixToWav,
} from './mergeOutput';
import { buildPartFileName } from './AudioSplitter';
import { segmentPieces, writeAssembledFile } from './assembledFile';
import { insertFileLinks } from './NoteInserter';
import {
	pcmSegmentsAsWavBlob,
	readSegmentsAsBlob,
	transcodeRecording,
} from './segmentTranscoding';
import type { TrackWriteQueue } from './TrackWriteQueue';
import { SessionJournal } from './SessionJournal';

/**
 * Finalizes recording sessions into vault audio files.
 */
export class RecordingFinalizer {
	/** Session configuration set by beginSession. */
	private session: RecordingSessionConfig | null = null;
	/** Last save-progress percent reported to the status bar. */
	private lastProgressPercent = -1;
	/** Last save-progress description reported to the status bar. */
	private lastProgressDescription = '';

	/**
	 * Creates a new RecordingFinalizer.
	 * @param app - The Obsidian App instance
	 * @param settings - Plugin settings (live reference)
	 * @param writeQueue - Write queue used to flush remaining buffers
	 * @param debugLogger - Debug logger
	 * @param onProgress - Receives deduplicated save-progress updates; left
	 *   out where nothing waits on this finalizer, as for the parts a rotation
	 *   writes while the session still records
	 * @param journal - Crash-recovery journal tracking segment files
	 */
	constructor(
		private readonly app: App,
		private settings: AudioRecorderSettings,
		private readonly writeQueue: TrackWriteQueue,
		private readonly debugLogger: DebugLogger,
		private readonly onProgress:
			((progress: SaveProgress) => void) | undefined,
		private readonly journal: SessionJournal = new SessionJournal(
			null,
			app,
		),
		private readonly getWorkerClient: () => EncodingWorkerClient | null = () =>
			null,
	) {}

	/**
	 * Updates the live settings reference.
	 * @param settings - New settings
	 */
	updateSettings(settings: AudioRecorderSettings): void {
		this.settings = settings;
	}

	/**
	 * Starts a new recording session: stores the session snapshot and
	 * resets the progress deduplication.
	 * @param session - Session configuration snapshot
	 */
	beginSession(session: RecordingSessionConfig): void {
		this.session = session;
		this.lastProgressPercent = -1;
		this.lastProgressDescription = '';
	}

	/**
	 * Returns the active session configuration.
	 * @throws Error when called outside a recording session
	 */
	private requireSession(): RecordingSessionConfig {
		if (!this.session) {
			throw new Error('No active recording session');
		}
		return this.session;
	}

	/**
	 * Reports save progress, skipping updates whose whole percent and
	 * description did not change. Encoders may emit progress per audio
	 * frame (hundreds of thousands of calls for a long recording), and
	 * every accepted update touches the DOM.
	 * @param percent - Progress percentage (0-100)
	 * @param description - Progress phase description
	 */
	reportProgress(percent: number, description: string): void {
		const wholePercent = Math.round(percent);
		if (
			wholePercent === this.lastProgressPercent &&
			description === this.lastProgressDescription
		) {
			return;
		}
		this.lastProgressPercent = wholePercent;
		this.lastProgressDescription = description;
		this.onProgress?.({ percent: wholePercent, description });
	}

	/**
	 * Finalizes a stopped recording session: flushes remaining buffers,
	 * produces the final file(s) - per track or mixed - and inserts the
	 * note links.
	 * @param targets - Recording targets of the session
	 * @param insertionContext - Where to insert the file links
	 * @returns The written audio paths and the note the links landed in
	 */
	async saveRecording(
		targets: RecordingTarget[],
		insertionContext: InsertionContext | null,
	): Promise<RecordingSaveResult> {
		const session = this.requireSession();
		const fileLinks: string[] = [];
		const trackFiles: TrackFileGroup[] = [];

		this.reportProgress(20, 'Flushing buffers...');

		const soloTarget = targets.length === 1 ? targets[0] : undefined;
		if (session.outputMode === OutputMode.Single) {
			if (soloTarget) {
				const paths = await this.finalizeTrackFiles(soloTarget);
				const files = [...soloTarget.partPaths, ...paths];
				fileLinks.push(...files);
				trackFiles.push({ trackIndex: 0, files });
			} else {
				if (!session.isWavPcm) {
					await Promise.all(
						targets.map((target) =>
							this.writeQueue.flushChunkBuffer(target),
						),
					);
				}
				if (session.isWavPcm) {
					await Promise.all(
						targets.map((target) =>
							this.writeQueue.flushPcmBuffer(target),
						),
					);
				}
				this.reportProgress(40, 'Mixing tracks...');
				// Computed once from the session snapshot and passed all
				// the way to the encoder, so the file extension and the
				// encoded content can never diverge
				const targetFormat = mergedFileFormat(session.outputFormat);
				if (
					targetFormat === FORMAT_WAV &&
					session.outputFormat !== FORMAT_WAV
				) {
					this.debugLogger.log(
						'Multi-track single output falls back to WAV (encoding unavailable)',
						{
							requestedFormat: session.outputFormat,
						},
					);
					new Notice(
						'Merged multi-track output saved as .wav (encoding unavailable for this format).',
					);
				}
				const filePath = await this.writeMergedFile(
					targets,
					targetFormat,
				);
				if (filePath) {
					this.reportProgress(80, 'Cleaning up...');
					await this.cleanupTemporarySegments(
						targets.flatMap((target) => target.segmentPaths),
						() => cleanupIntermediateFiles(targets, this.app),
					);
					fileLinks.push(filePath);
					// One merged file carries every track's timeline, so all
					// markers resolve against this single file (part ordinal 0).
					trackFiles.push({ trackIndex: 0, files: [filePath] });
				} else {
					// An empty merged blob writes no final file; the
					// segment files are the only copy of the captured
					// audio, so they are kept and reported instead of
					// being silently orphaned in the vault
					const keptPaths = targets.flatMap(
						(target) => target.segmentPaths,
					);
					if (keptPaths.length > 0) {
						console.error(
							`${PLUGIN_LOG_PREFIX} Merged output was empty; temporary segment files were kept:`,
							keptPaths,
						);
						new Notice(
							`Merged recording was empty. Temporary track files were kept: ${keptPaths.join(', ')}`,
						);
					}
				}
			}
		} else {
			const refusedTracks: string[] = [];
			const keptSegments: string[] = [];
			for (
				let trackIndex = 0;
				trackIndex < targets.length;
				trackIndex++
			) {
				const target = targets[trackIndex];
				if (!target) {
					continue;
				}
				// A track the container cannot hold is that track's problem
				// and no sibling's: each writes its own file, each faces the
				// ceiling alone, and a mono track beside a stereo one reaches
				// it hours later. Letting the first refusal end the loop cost
				// every track after it a save it had already earned. Only this
				// one failure is caught, because only this one is about the
				// track: a vault that will not take the write is about the
				// session and still ends it.
				try {
					const paths = await this.finalizeTrackFiles(target);
					const files = [...target.partPaths, ...paths];
					fileLinks.push(...files);
					trackFiles.push({ trackIndex, files });
				} catch (error) {
					if (!(error instanceof WavSizeLimitError)) {
						throw error;
					}
					refusedTracks.push(target.fileBaseName);
					keptSegments.push(...target.segmentPaths);
				}
			}
			if (refusedTracks.length > 0) {
				// The refusal happens before the assembly removes anything, so
				// this track's PCM segments are still on disk and are the only
				// copy of its audio. Reported the way the merged branch above
				// reports its own leftovers: the paths to the console, where a
				// list of them fits, and the reason to the user.
				console.error(
					`${PLUGIN_LOG_PREFIX} Track too long for a WAV container; its PCM segments were kept:`,
					keptSegments,
				);
				new Notice(
					`${refusedTracks.join(', ')}: ${WAV_SIZE_LIMIT_MESSAGE}`,
				);
			}
		}

		const saved = fileLinks.length > 0;
		const notePath = saved
			? await insertFileLinks(fileLinks, insertionContext, this.app)
			: null;
		new Notice(
			saved
				? `Saved ${String(fileLinks.length)} audio file(s)`
				: 'No audio data recorded',
		);
		return { audioPaths: fileLinks, notePath, trackFiles };
	}

	/**
	 * Mixes the tracks into the session's one file.
	 *
	 * PCM sessions mixing to WAV stream from disk to disk in bounded memory;
	 * everything else (compressed outputs, MediaRecorder sessions) uses the Web
	 * Audio mix, which is also the platform's resampler.
	 * @param targets - Recording targets with their buffers flushed
	 * @param targetFormat - The format the file is written in
	 * @returns Path of the file, or null when the mix held nothing
	 */
	private async writeMergedFile(
		targets: RecordingTarget[],
		targetFormat: string,
	): Promise<string | null> {
		const session = this.requireSession();
		const fileName = `${renderRecordingFileName(session, {
			source: MERGED_FILE_SOURCE_NAME,
		})}.${targetFormat}`;
		if (session.isWavPcm && targetFormat === FORMAT_WAV) {
			const streamed = await this.tryStreamMixToWav(targets, fileName);
			if (streamed !== null) {
				return streamed;
			}
		}
		const mergedAudio = await mergeAudioTracks(
			targets,
			targetFormat,
			session.bitrate,
			session.isWavPcm,
			(target) => this.buildPcmTrackWavBlob(target),
			(target) => this.buildTrackBlob(target),
			(percent, description) => {
				this.reportProgress(percent, description);
			},
			mergePlacement(session.trackMix, session.alignTrackLevels),
		);
		this.reportProgress(60, 'Writing file...');
		return saveAudioFile(mergedAudio, fileName, this.app, this.settings);
	}

	/**
	 * Builds the final track file name, appending the part suffix when
	 * the session was auto-split (the residual after the last rotation
	 * becomes the next part number). Uses the base name snapshotted at
	 * session start so the residual matches its sibling part files even
	 * when the file prefix setting changed mid-recording.
	 * @param target - Recording target
	 * @param extension - File extension without the dot
	 */
	private buildTrackFileName(
		target: RecordingTarget,
		extension: string,
	): string {
		const session = this.requireSession();
		if (target.partIndex > 0) {
			return buildPartFileName(
				target.fileBaseName,
				session.partSuffix,
				target.partIndex + 1,
				extension,
			);
		}
		return `${target.fileBaseName}.${extension}`;
	}

	/**
	 * Finalizes one track into its final file(s) at session stop.
	 * @param target - Recording target to finalize
	 * @returns Paths of the created files
	 */
	private async finalizeTrackFiles(
		target: RecordingTarget,
	): Promise<string[]> {
		const session = this.requireSession();
		const fileLinks: string[] = [];
		if (session.isWavPcm) {
			this.reportProgress(20, 'Flushing buffers...');
			await this.writeQueue.flushPcmBuffer(target);
			if (target.segmentPaths.length === 0) {
				return fileLinks;
			}
			this.reportProgress(40, 'Assembling audio...');
			const fileName = this.buildTrackFileName(target, FORMAT_WAV);
			const filePath = await resolveUniquePath(
				fileName,
				this.app,
				this.settings,
			);
			this.reportProgress(60, 'Writing file...');
			await this.assembleWavFile(target, filePath);
			fileLinks.push(filePath);
			return fileLinks;
		}

		const fileName = this.buildTrackFileName(target, session.outputFormat);
		const filePath = await this.finalizeMediaTrackToFile(
			target,
			fileName,
			true,
		);
		if (filePath) {
			fileLinks.push(filePath);
		}
		return fileLinks;
	}

	/**
	 * Finalizes buffered MediaRecorder data of one track into a final
	 * audio file: flushes the chunk buffer to segment files and hands
	 * them to finalizeSegmentsToFile. Used at stop; part rotation
	 * finalizes detached snapshots directly instead.
	 * @param target - Recording target to finalize
	 * @param fileName - Final file name
	 * @param reportProgress - Whether to emit save-progress status updates
	 * @returns Final file path, or null when no audio data is buffered
	 */
	private async finalizeMediaTrackToFile(
		target: RecordingTarget,
		fileName: string,
		reportProgress: boolean = false,
	): Promise<string | null> {
		await this.writeQueue.flushChunkBuffer(target);
		const filePath = await this.finalizeSegmentsToFile(
			target.segmentPaths,
			fileName,
			reportProgress,
		);
		if (filePath) {
			target.segmentPaths = [];
			target.segmentIndex = 0;
		}
		return filePath;
	}

	/**
	 * Writes a list of raw segment files into one final audio file in the
	 * session output format, then removes the temporary segments
	 * (segments that cannot be removed are reported and left on disk; the
	 * final file is always kept). Operates on an explicit segment list so
	 * part rotation can finalize a detached snapshot while the next part is
	 * recording.
	 * @param segmentPaths - Segment files in capture order
	 * @param fileName - Final file name
	 * @param reportProgress - Whether to emit save-progress status
	 * updates (must stay false during rotation: the Saving status would
	 * tear down the status bar recording controls)
	 * @returns Final file path, or null when the segments hold no data
	 */
	async finalizeSegmentsToFile(
		segmentPaths: string[],
		fileName: string,
		reportProgress: boolean = false,
	): Promise<string | null> {
		const session = this.requireSession();
		if (segmentPaths.length === 0) {
			return null;
		}
		const report = (percent: number, description: string): void => {
			if (reportProgress) {
				this.reportProgress(percent, description);
			}
		};
		// Recorded in the format it is saved in, so its bytes go to the file as
		// they are and never have to be in memory together
		const filePath =
			session.outputFormat !== FORMAT_WAV &&
			!isOfflineOnlyFormat(session.outputFormat, session.recorderFormat)
				? await this.joinSegmentsToFile(segmentPaths, fileName, report)
				: await this.transcodeSegmentsToFile(
						segmentPaths,
						fileName,
						report,
					);
		if (filePath === null) {
			return null;
		}

		report(80, 'Cleaning up...');
		await this.cleanupTemporarySegments(segmentPaths, () =>
			removeTemporaryArtifacts(
				segmentPaths,
				'Failed to remove segment file after finalization',
				this.app,
			),
		);

		return filePath;
	}

	/**
	 * Joins the segments of a recorder stream into the file they are cut from.
	 * @param segmentPaths - Segment files in capture order
	 * @param fileName - Final file name
	 * @param report - Reports save progress
	 * @returns Final file path, or null when the segments hold no data
	 */
	private async joinSegmentsToFile(
		segmentPaths: string[],
		fileName: string,
		report: (percent: number, description: string) => void,
	): Promise<string | null> {
		const path = await resolveUniquePath(fileName, this.app, this.settings);
		report(60, 'Writing file...');
		const written = await writeAssembledFile(
			this.app,
			{ path, device: this.journal.device },
			segmentPieces(segmentPaths, this.app),
		);
		return written ? path : null;
	}

	/**
	 * Writes the segments of a recorder stream in the session's output format.
	 * @param segmentPaths - Segment files in capture order
	 * @param fileName - Final file name
	 * @param report - Reports save progress
	 * @returns Final file path, or null when the segments hold no data
	 */
	private async transcodeSegmentsToFile(
		segmentPaths: string[],
		fileName: string,
		report: (percent: number, description: string) => void,
	): Promise<string | null> {
		const session = this.requireSession();
		const blob = await readSegmentsAsBlob(
			segmentPaths,
			session.recorderMimeType,
			this.app,
		);
		if (blob.size === 0) {
			return null;
		}
		const path = await resolveUniquePath(fileName, this.app, this.settings);
		const output = await transcodeRecording(
			blob,
			session,
			this.getWorkerClient(),
			report,
		);
		report(60, 'Writing file...');
		await this.app.vault.createBinary(path, output);
		return path;
	}

	/**
	 * Assembles the flushed PCM segments of a target into a WAV file
	 * and removes the consumed segments.
	 * @param target - Recording target whose segments to assemble
	 * @param filePath - Path of the WAV file to create
	 */
	async assembleWavFile(
		target: RecordingTarget,
		filePath: string,
	): Promise<void> {
		await writeAssembledFile(
			this.app,
			{ path: filePath, device: this.journal.device },
			wavPiecesFromPcmSegmentFiles(
				target.segmentPaths,
				{
					channels: target.pcmChannels,
					sampleRate: target.pcmSampleRate,
					format: target.pcmFormat,
				},
				this.app,
			),
		);

		await this.cleanupTemporarySegments(target.segmentPaths, () =>
			removeTemporaryArtifacts(
				target.segmentPaths,
				'Failed to remove PCM segment file after WAV assembly',
				this.app,
			),
		);
	}

	/**
	 * Removes a finished session's temporary segments, strikes the ones that
	 * went from the recovery journal, and reports the ones that stayed.
	 *
	 * The saved file is kept whatever happens here. It already contains all
	 * captured audio, while a segment that was removed exists nowhere else, so
	 * rolling the file back would lose that audio permanently and leave part
	 * bookkeeping pointing at files that are gone. A segment that refused to go
	 * stays journaled instead, and the next launch offers it for recovery.
	 * @param paths - Segment paths the removal was asked to take
	 * @param remove - Removal to run, which answers with the paths it could not
	 * take
	 */
	private async cleanupTemporarySegments(
		paths: readonly string[],
		remove: () => Promise<string[]>,
	): Promise<void> {
		const failedPaths = await remove();
		this.journal.removeSegments(
			this.requireSession().sessionId,
			paths.filter((path) => !failedPaths.includes(path)),
		);
		if (failedPaths.length > 0) {
			console.error(
				`${PLUGIN_LOG_PREFIX} Temporary segment files could not be removed:`,
				failedPaths,
			);
			new Notice(
				`Recording saved, but temporary files could not be removed: ${failedPaths.join(', ')}`,
			);
		}
	}

	/**
	 * Attempts the bounded-memory streaming mix of flushed PCM tracks
	 * into a WAV file. Returns null when the tracks cannot be
	 * stream-mixed (no data, a missing segment) or the mix fails -
	 * the caller then uses the Web Audio path.
	 * @param targets - Recording targets with flushed PCM segments
	 * @param fileName - Name of the mixed file
	 * @returns Path of the file, or null to fall back
	 */
	private async tryStreamMixToWav(
		targets: RecordingTarget[],
		fileName: string,
	): Promise<string | null> {
		const session = this.requireSession();
		const tracks = targets
			// The placement is read before the filter, because it is aligned
			// with the session's tracks and a track that flushed nothing must
			// not shift the one after it into its place.
			.map((target, index) => ({
				segmentPaths: target.segmentPaths,
				channels: target.pcmChannels,
				sampleRate: target.pcmSampleRate,
				...(session.trackMix[index] ?? {}),
			}))
			.filter((track) => track.segmentPaths.length > 0);
		const path = await resolveUniquePath(fileName, this.app, this.settings);
		const target = { path, device: this.journal.device };
		// A mix past the container ceiling is refused here rather than
		// answered by the fallback, and the refusal names auto-split, which
		// is what the user can act on.
		const written = await streamMixToWav(tracks, target, this.app, {
			onProgress: (percent) => {
				this.reportProgress(
					40 + Math.round(percent * 0.2),
					'Mixing tracks...',
				);
			},
			alignLevels: session.alignTrackLevels,
			format: session.pcmFormat,
		});
		if (!written) {
			this.debugLogger.log('Mixing through the Web Audio route', {
				reason: 'the streaming mixer did not take these tracks',
				tracks: tracks.length,
			});
			return null;
		}
		this.debugLogger.log('Mixed through the streaming route', {
			tracks: tracks.length,
			alignLevels: session.alignTrackLevels,
		});
		return path;
	}

	/**
	 * Builds a WAV blob from the flushed PCM segments of a target,
	 * flushing any remaining buffered PCM data first.
	 * @param target - Recording target
	 * @returns WAV blob, or null when the target holds no audio
	 */
	private async buildPcmTrackWavBlob(
		target: RecordingTarget,
	): Promise<Blob | null> {
		if (
			target.segmentPaths.length === 0 &&
			target.pcmBuffers.length === 0
		) {
			return null;
		}

		await this.writeQueue.flushPcmBuffer(target);

		if (target.segmentPaths.length === 0) {
			return null;
		}

		return pcmSegmentsAsWavBlob(target, this.app);
	}

	/**
	 * Builds a single blob from the flushed segments and remaining
	 * buffered chunks of a MediaRecorder target.
	 * @param target - Recording target
	 * @returns Combined blob, or null when the target holds no audio
	 */
	private async buildTrackBlob(
		target: RecordingTarget,
	): Promise<Blob | null> {
		const session = this.requireSession();
		if (
			target.segmentPaths.length === 0 &&
			target.bufferedChunks.length === 0
		) {
			return null;
		}

		const type = session.recorderMimeType;
		const blob = await readSegmentsAsBlob(
			target.segmentPaths,
			type,
			this.app,
		);

		return new Blob([blob, ...target.bufferedChunks], { type });
	}
}
