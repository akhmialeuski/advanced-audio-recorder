/**
 * What a row of the recordings view says about one recording, worked out from
 * its sidecar without touching the DOM or the vault.
 * @module bases/recordingsRow
 */

import { MARKER_KIND, type PlayerMarker } from '../markers/markerModel';
import type {
	FailedPartsSection,
	TranscriptSection,
} from '../sidecar/recordingSidecarModel';

/** What the sidecar adds to a row. */
export interface StoredDetails {
	/** Whether the recording was transcribed, and what the run lost. */
	readonly transcript: string;
	/** The speakers, by the names they were given. */
	readonly speakers: string;
	/** How many chapters and bookmarks it has. */
	readonly marks: string;
	/** Paths of the notes its transcript was written into, latest first. */
	readonly transcriptNotes: readonly string[];
}

/** The row of a recording whose sidecar exists and cannot be read. */
export const UNREADABLE_DETAILS: StoredDetails = {
	transcript: 'Stored data unreadable',
	speakers: '',
	marks: '',
	transcriptNotes: [],
};

/** What {@link storedDetails} reads. */
export interface StoredSources {
	/** The recording's markers and chapters. */
	readonly markers: readonly PlayerMarker[];
	/** The transcript section of its sidecar. */
	readonly transcript: TranscriptSection;
	/** The parts the last run lost, or null when it came back whole. */
	readonly failedParts: FailedPartsSection | null;
}

/**
 * Words a recording's stored data for its row.
 * @param sources - What the sidecar holds
 * @returns The text of each column
 */
export function storedDetails(sources: StoredSources): StoredDetails {
	const { markers, transcript, failedParts } = sources;
	const chapters = markers.filter(
		(marker) => marker.kind === MARKER_KIND.chapter,
	).length;

	return {
		transcript: transcriptText(transcript, failedParts),
		speakers: transcript.speakers
			.map(({ label, name }) => name ?? label)
			.join(', '),
		marks: [
			...counted(chapters, 'chapter'),
			...counted(markers.length - chapters, 'bookmark'),
		].join(', '),
		transcriptNotes: [...transcript.noteOutputs]
			.sort((a, b) => b.writtenAt.localeCompare(a.writtenAt))
			.map((output) => output.path),
	};
}

/**
 * Whether there is a transcript. A run that lost parts still wrote the rest,
 * so what is missing is named beside the answer.
 */
function transcriptText(
	transcript: TranscriptSection,
	failedParts: FailedPartsSection | null,
): string {
	const written =
		transcript.provenance !== undefined ||
		transcript.noteOutputs.length > 0 ||
		transcript.fileOutputs.length > 0;
	const lost = failedParts?.parts.length ?? 0;
	return [
		written ? 'Yes' : 'No',
		...(lost > 0 ? [`${counted(lost, 'part').join('')} failed`] : []),
	].join(', ');
}

/** "3 chapters", or nothing for none. */
function counted(count: number, noun: string): string[] {
	return count === 0
		? []
		: [`${String(count)} ${noun}${count === 1 ? '' : 's'}`];
}
