/**
 * Finds segment files the session journal does not list.
 *
 * A segment is written before the journal names it, so a crash between the two
 * leaves one unlisted, and a journal lost together with its backup leaves all
 * of them. They are found by name (see {@link module:recording/segmentFiles}),
 * which only this plugin writes, so no other file is ever offered.
 *
 * A recording in progress is never touched. On this device it is one the
 * journal holds open. On another device, whose files arrive by sync, nothing
 * here can say whether it still runs, or is paused for an hour: that device
 * offers it itself, and this one only once it has been quiet for
 * {@link ABANDONED_AFTER_MS}.
 * @module recording/orphanedSegments
 */

import type { App } from 'obsidian';
import { FORMAT_WAV, FORMAT_WEBM } from '../constants';
import { parseSegmentFileName, type SegmentName } from './segmentFiles';
import type {
	JournalSession,
	JournalTrack,
	SessionJournal,
} from './SessionJournal';

/**
 * How long another device's recording has to be quiet before this device takes
 * it for abandoned: the device was replaced, or forgot its token. No recording
 * is paused for a week.
 */
export const ABANDONED_AFTER_MS = 7 * 24 * 60 * 60 * 1000;

/** One segment file found in the vault. */
interface FoundSegment {
	readonly path: string;
	readonly modifiedAt: number;
	readonly name: SegmentName;
}

/** The journaled and found sessions a launch may offer, and those it may not. */
export interface SessionsOnDisk {
	/** Journaled sessions to offer, with the unlisted segments of each. */
	readonly offered: JournalSession[];
	/** Sessions put together from segments no journal entry names. */
	readonly orphaned: JournalSession[];
	/** Journaled sessions still open, here or on another device. */
	readonly withheld: JournalSession[];
}

/** Names a session across devices. */
function sessionKey(device: string, sessionId: string): string {
	return `${device}/${sessionId}`;
}

/**
 * Groups items by a key, in their order.
 * @param items - What to group
 * @param keyOf - The key of one item
 * @returns The items of each key
 */
function groupBy<T>(
	items: readonly T[],
	keyOf: (item: T) => string,
): Map<string, T[]> {
	const groups = new Map<string, T[]>();
	for (const item of items) {
		const group = groups.get(keyOf(item));
		if (group) {
			group.push(item);
		} else {
			groups.set(keyOf(item), [item]);
		}
	}
	return groups;
}

/**
 * Lists the segment files of the vault from Obsidian's index, which holds
 * every file whatever its extension. The whole vault rather than the recording
 * folder, because that folder can be the one of any note.
 * @param app - The Obsidian App instance
 * @returns Every file named as a segment
 */
function findSegments(app: App): FoundSegment[] {
	return app.vault.getFiles().flatMap((file) => {
		const name = parseSegmentFileName(file.name);
		return name
			? [{ path: file.path, modifiedAt: file.stat.mtime, name }]
			: [];
	});
}

/**
 * Puts the segments of one track in capture order.
 *
 * Their numbers give it, and start over only where auto-split finished a part.
 * A number found twice therefore means that segments of a finished part were
 * left behind, and joining two parts byte by byte would give a file that stops
 * playing where the second begins. Only then is the time of writing asked, and
 * each start over begins a run of its own.
 * @param segments - The track's segments, in any order
 * @returns One run per recorder stream, each in capture order
 */
function captureRuns(segments: readonly FoundSegment[]): FoundSegment[][] {
	const byNumber = (a: FoundSegment, b: FoundSegment): number =>
		a.name.index - b.name.index;
	const numbers = new Set(segments.map(({ name }) => name.index));
	if (numbers.size === segments.length) {
		return [[...segments].sort(byNumber)];
	}
	const runs: FoundSegment[][] = [];
	let run: FoundSegment[] = [];
	let last = Number.POSITIVE_INFINITY;
	for (const segment of [...segments].sort(
		(a, b) => a.modifiedAt - b.modifiedAt || byNumber(a, b),
	)) {
		if (segment.name.index <= last) {
			run = [];
			runs.push(run);
		}
		run.push(segment);
		last = segment.name.index;
	}
	return runs;
}

/**
 * What the journal says about a run of segments. The first segment of a
 * recorder stream carries the container header, so a run that starts later
 * cannot be played.
 * @param run - Segments of one stream, in capture order
 * @returns The fields of its journal track
 */
function runFields(
	run: readonly FoundSegment[],
): Pick<JournalTrack, 'segmentPaths' | 'headerLost'> {
	const [first] = run;
	return {
		segmentPaths: run.map(({ path }) => path),
		headerLost: first?.name.pcm === null && first.name.index !== 1,
	};
}

/**
 * Builds the tracks of segments nothing describes but their names.
 * @param segments - Segments of one session
 * @returns One track per recorder stream
 */
function tracksFromNames(segments: readonly FoundSegment[]): JournalTrack[] {
	const byTrack = groupBy(segments, ({ name }) => name.fileBaseName);
	return [...byTrack].flatMap(([fileBaseName, own]) => {
		const pcm = own[0]?.name.pcm ?? null;
		return captureRuns(own).map((run): JournalTrack => ({
			fileBaseName,
			isPcm: pcm !== null,
			pcmChannels: pcm?.channels ?? 1,
			pcmSampleRate: pcm?.sampleRate ?? 0,
			...(pcm ? { pcmFormat: pcm.format } : {}),
			partPaths: [],
			...runFields(run),
		}));
	});
}

/**
 * Adds the segments a journaled session does not list to its tracks.
 * @param session - The journaled session
 * @param segments - Every segment of it found on disk
 * @returns The session, unchanged when the journal lists them all
 */
function withUnlistedSegments(
	session: JournalSession,
	segments: readonly FoundSegment[],
): JournalSession {
	const listed = new Set(
		session.tracks.flatMap((track) => track.segmentPaths),
	);
	const unlisted = groupBy(
		segments.filter(({ path }) => !listed.has(path)),
		({ name }) => name.fileBaseName,
	);
	const tracks = session.tracks.flatMap((track) => {
		const found = unlisted.get(track.fileBaseName);
		if (!found) {
			return [track];
		}
		// Once each: two tracks may share a name after an earlier launch
		// split one into the streams it was made of
		unlisted.delete(track.fileBaseName);
		const known = segments.filter(({ path }) =>
			track.segmentPaths.includes(path),
		);
		return captureRuns([...known, ...found]).map((run) => ({
			...track,
			...runFields(run),
		}));
	});
	return {
		...session,
		// A track the journal no longer lists, because it had no file yet
		tracks: [...tracks, ...tracksFromNames([...unlisted.values()].flat())],
	};
}

/**
 * Builds a session from the names of its segments.
 * @param segments - Every segment of the session, at least one
 * @returns The session, or null for none
 */
function sessionFromNames(
	segments: readonly FoundSegment[],
): JournalSession | null {
	const [first] = segments;
	if (!first) {
		return null;
	}
	const { sessionId, startedAt, device, container } = first.name;
	return {
		sessionId,
		startedAt,
		device,
		orphaned: true,
		captureMode: 'stream',
		outputFormat: container ?? FORMAT_WAV,
		recorderFormat: container ?? FORMAT_WEBM,
		// Read only by a merge, which needs the journal to know there was one
		bitrate: 0,
		tracks: tracksFromNames(segments),
	};
}

/**
 * Whether this launch may offer a session: one of this device that is not
 * open, or one of another device that has been quiet for so long that nobody
 * can still be recording it.
 * @param journal - Session journal
 * @param session - The session, its device filled in
 * @param segments - Its segments found on disk
 */
function mayOffer(
	journal: SessionJournal,
	session: JournalSession,
	segments: readonly FoundSegment[],
): boolean {
	if ((session.device ?? journal.device) === journal.device) {
		return !journal.isOpen(session.sessionId);
	}
	const lastSign = segments.reduce(
		(latest, { modifiedAt }) => Math.max(latest, modifiedAt),
		session.startedAt,
	);
	return Date.now() - lastSign > ABANDONED_AFTER_MS;
}

/**
 * Sorts the journaled sessions into those this launch may offer and those it
 * has to leave alone, and finds the segments no entry names.
 * @param journal - Session journal, which knows the sessions open right now
 * @param sessions - Every session the journal file holds
 * @param app - The Obsidian App instance
 * @returns The sessions to offer and to withhold
 */
export function sessionsOnDisk(
	journal: SessionJournal,
	sessions: readonly JournalSession[],
	app: App,
): SessionsOnDisk {
	const found = groupBy(findSegments(app), ({ name }) =>
		sessionKey(name.device, name.sessionId),
	);
	const offered: JournalSession[] = [];
	const withheld: JournalSession[] = [];
	for (const session of sessions) {
		// Journals written before the field existed name no device
		const key = sessionKey(
			session.device ?? journal.device,
			session.sessionId,
		);
		const segments = found.get(key) ?? [];
		found.delete(key);
		if (mayOffer(journal, session, segments)) {
			offered.push(withUnlistedSegments(session, segments));
		} else {
			withheld.push(session);
		}
	}
	const orphaned = [...found.values()].flatMap((segments) => {
		const session = sessionFromNames(segments);
		return session && mayOffer(journal, session, segments) ? [session] : [];
	});
	return { offered, orphaned, withheld };
}
