/**
 * Writes a recording file from pieces, holding a few of them in memory at a
 * time instead of the whole file.
 *
 * The one place a finished recording is put together from segments or from a
 * mix. The pieces are appended to a temporary file in the same folder, its size
 * is compared with what was written, and only then does it get the name of the
 * recording. A name without this module's suffix therefore always stands for a
 * whole file, and a caller that removes the segments after this resolved
 * removes copies.
 *
 * The temporary file is a visible one. Obsidian indexes it as it is written,
 * and a rename through the adapter moves that index entry at once, so the
 * recording has its TFile when the link to it is built, as it has after
 * `vault.createBinary`. A file whose name starts with a dot is not indexed, and
 * on mobile, where nothing watches the folder, it would stay unknown after the
 * rename.
 *
 * A crash in the middle leaves the temporary file and every segment it was made
 * from. It is never offered for recovery, only its segments are, and the next
 * launch removes it, see {@link removeAbandonedAssemblies}.
 * @module recording/assembledFile
 */

import type { App } from 'obsidian';
import {
	removeTemporaryArtifacts,
	resolveUniquePathInDirectory,
} from '../audio/RecordingFileManager';
import { concatArrayBuffers } from '../utils/buffers';
import { directoryOf, fileNameOf, movedPath } from '../utils/paths';
import { delay } from '../utils/TimeUtils';
import { ABANDONED_AFTER_MS } from './orphanedSegments';

/**
 * How much is gathered before it goes to disk. Every append makes Obsidian
 * read the file's size and tell every plugin that it changed, so a mix that
 * comes in windows of a megabyte is not written window by window.
 */
const APPEND_BYTES = 8 * 1024 * 1024;

/** How often the rename is tried, and how long the first pause is. */
const RENAME_ATTEMPTS = 5;
const RENAME_RETRY_MS = 200;

/** The end of a temporary file's name, with the tag of its device. */
const ASSEMBLY_NAME = /-aar(?<device>[0-9a-z]{8})-saving(?:_\d+)*\.tmp$/;

/** A file being written. A renamed folder changes both of its paths. */
interface Assembly {
	/** The temporary file, as it is on disk now. */
	temporary: string;
	/** The name it gets once it is whole. */
	path: string;
}

/** Where a window keeps the files it is writing. */
const IN_PROGRESS: unique symbol = Symbol.for(
	'advanced-audio-recorder.assemblies',
);

/**
 * The files being written by this window right now, by any load of the plugin:
 * one that was turned off or updated still finishes the save it had begun, and
 * the next one must not take that file for a leftover. Kept on the window, so
 * it is gone exactly when a file is abandoned, with a crash or a restart.
 */
const inProgress = ((window as Window & { [IN_PROGRESS]?: Set<Assembly> })[
	IN_PROGRESS
] ??= new Set<Assembly>());

/** What the console says of a temporary file that stays. */
const REMOVAL_FAILED = 'Failed to remove an unfinished recording file';

/**
 * A file that could not be written, for a caller that has another way to make
 * the audio: the disk refuses that one as well.
 */
export class AssembledFileError extends Error {
	constructor(path: string, cause: unknown) {
		super(
			`Could not write ${path}: ${cause instanceof Error ? cause.message : String(cause)}`,
			{ cause },
		);
		this.name = 'AssembledFileError';
	}
}

/** Where a file is written. */
export interface AssemblyTarget {
	/** Vault path of the finished file, which must be free. */
	readonly path: string;
	/** Tag of this device, which goes into the temporary name. */
	readonly device: string;
}

/**
 * Whether a path is the temporary name of a file being put together. Its
 * rename is a recording appearing, not one the user moved.
 * @param path - Vault path
 */
export function isAssemblyInProgress(path: string): boolean {
	return ASSEMBLY_NAME.test(path);
}

/**
 * Follows a rename in the files being written, which may take minutes: the
 * next append goes to where the temporary file is now, and the recording gets
 * its name in the folder as it is called now.
 * @param oldPath - Path of the renamed file or folder before the rename
 * @param newPath - Path after it
 */
export function followAssemblyRename(oldPath: string, newPath: string): void {
	for (const assembly of inProgress) {
		// The last step of an assembly is a rename too, and not one to follow:
		// a retry would take the finished recording for the temporary file.
		if (oldPath === assembly.temporary && newPath === assembly.path) {
			continue;
		}

		assembly.temporary = movedPath(assembly.temporary, oldPath, newPath);
		assembly.path = movedPath(assembly.path, oldPath, newPath);
	}
}

/**
 * Reads segment files one at a time, as the pieces of the file they make
 * together. For a stream that needs no header but its own.
 * @param paths - Segment files in capture order
 * @param app - Obsidian App instance
 */
export async function* segmentPieces(
	paths: readonly string[],
	app: App,
): AsyncGenerator<ArrayBuffer> {
	for (const path of paths) {
		yield await app.vault.adapter.readBinary(path);
	}
}

/**
 * Appends pieces to a file, a few megabytes at a time.
 * @param app - Obsidian App instance
 * @param assembly - The file, whose temporary one the first write creates
 * @param pieces - The pieces in order; each is kept until it is written
 * @returns How many bytes were written; no file was made when it is 0
 * @throws AssembledFileError when the disk refuses, or the error of the pieces
 */
async function appendPieces(
	app: App,
	assembly: Assembly,
	pieces: AsyncIterable<ArrayBuffer>,
): Promise<number> {
	const { adapter } = app.vault;
	let written = 0;
	let gathered: ArrayBuffer[] = [];
	let gatheredBytes = 0;

	const flush = async (): Promise<void> => {
		const [first] = gathered;
		if (first === undefined) {
			return;
		}

		const bytes =
			gathered.length === 1 ? first : concatArrayBuffers(gathered).buffer;
		gathered = [];
		gatheredBytes = 0;

		try {
			// The first write makes the file, so nothing is ever added to one
			// that was already there.
			await (written === 0
				? adapter.writeBinary(assembly.temporary, bytes)
				: adapter.appendBinary(assembly.temporary, bytes));
		} catch (error) {
			throw new AssembledFileError(assembly.temporary, error);
		}
		written += bytes.byteLength;
	};

	for await (const piece of pieces) {
		if (piece.byteLength === 0) {
			continue;
		}

		if (piece.byteLength >= APPEND_BYTES) {
			// Large enough to be written by itself. Joined with what waits, a
			// WAV header at the least, it would be held twice.
			await flush();
		}

		gathered.push(piece);
		gatheredBytes += piece.byteLength;
		if (gatheredBytes >= APPEND_BYTES) {
			await flush();
		}
	}

	await flush();
	return written;
}

/**
 * Gives a finished temporary file its name. Tried a few times, because a sync
 * client or a virus scanner that is reading the new file makes Windows refuse
 * the rename for a moment.
 * @param app - Obsidian App instance
 * @param assembly - The file, all of it on disk
 */
async function renameIntoPlace(app: App, assembly: Assembly): Promise<void> {
	for (let attempt = 1; ; attempt++) {
		try {
			await app.vault.adapter.rename(assembly.temporary, assembly.path);
			return;
		} catch (error) {
			if (attempt === RENAME_ATTEMPTS) {
				throw new AssembledFileError(assembly.path, error);
			}
			await delay(RENAME_RETRY_MS * attempt);
		}
	}
}

/**
 * Writes a file from pieces and gives it its name once all of it is on disk.
 * @param app - Obsidian App instance
 * @param target - Where to write
 * @param pieces - The pieces in order; the caller hands each one over
 * @returns Path of the file, which is another one than asked for when its
 *   folder was renamed meanwhile, or null when the pieces held nothing and no
 *   file was made
 * @throws AssembledFileError when the disk refuses, or the error of the
 *   pieces; neither leaves a file under the name of the recording
 */
export async function writeAssembledFile(
	app: App,
	target: AssemblyTarget,
	pieces: AsyncIterable<ArrayBuffer>,
): Promise<string | null> {
	const { path, device } = target;
	const temporary = await resolveUniquePathInDirectory(
		directoryOf(path),
		`${fileNameOf(path)}-aar${device}-saving.tmp`,
		app,
	);

	const assembly: Assembly = { temporary, path };
	inProgress.add(assembly);

	try {
		const written = await appendPieces(app, assembly, pieces);
		if (written === 0) {
			return null;
		}

		const size = (await app.vault.adapter.stat(assembly.temporary))?.size;
		if (size !== written) {
			throw new AssembledFileError(
				assembly.path,
				`${String(written)} bytes were written and ${String(size ?? 0)} are on disk`,
			);
		}

		await renameIntoPlace(app, assembly);
		return assembly.path;
	} catch (error) {
		// Not there yet when the first write failed. What stays is removed at
		// the next launch.
		const left = assembly.temporary;
		if (await app.vault.adapter.exists(left).catch(() => true)) {
			await removeTemporaryArtifacts([left], REMOVAL_FAILED, app);
		}

		throw error;
	} finally {
		inProgress.delete(assembly);
	}
}

/**
 * Removes the temporary files a crash left behind. Nothing in them is lost: the
 * segments go only after the rename, so they are all still there.
 *
 * A file of another device, brought by sync, may still be written there, and is
 * left alone until it has been quiet as long as an abandoned recording has to
 * be.
 * @param app - Obsidian App instance
 * @param device - Tag of this device
 */
export async function removeAbandonedAssemblies(
	app: App,
	device: string,
): Promise<void> {
	const writing = new Set([...inProgress].map(({ temporary }) => temporary));

	const abandoned = app.vault.getFiles().filter((file) => {
		const owner = ASSEMBLY_NAME.exec(file.name)?.groups?.device;
		if (owner === undefined || writing.has(file.path)) {
			return false;
		}

		return (
			owner === device ||
			Date.now() - file.stat.mtime > ABANDONED_AFTER_MS
		);
	});

	await removeTemporaryArtifacts(
		abandoned.map((file) => file.path),
		REMOVAL_FAILED,
		app,
	);
}
