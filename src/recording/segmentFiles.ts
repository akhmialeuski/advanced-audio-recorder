/**
 * The names of the temporary segment files, written and read in one place.
 *
 * A segment says in its own name which device recorded it, in which session
 * and, for raw PCM, how its samples are stored. The journal says the same, and
 * is the normal way back to the files. The name is what is left when the
 * journal is lost: PCM without its rate and width is noise, and a file with no
 * device in its name could belong to a recording another device is making.
 *
 * `<base name>-aar<device>-<start>-part<n>.<container>.tmp`, or
 * `<base name>-aar<device>-<start>-<rate>x<channels>-<format>-pcm-part<n>.tmp`,
 * with `_<counter>` in front of `.tmp` when the name was taken.
 * @module recording/segmentFiles
 */

import { PCM_SAMPLE_BYTES, type PcmSampleFormat } from '../audio/pcm';
import type {
	RecorderStream,
	RecordingSessionConfig,
	RecordingTarget,
} from '../types';
import { sessionTimestamp } from '../utils/ids';

/** Characters of the device token a name carries. */
const DEVICE_TAG_LENGTH = 8;

const SEGMENT_NAME = new RegExp(
	'^(?<base>.+)-aar(?<device>[0-9a-z]{8})-(?<start>[0-9a-z]{1,9})' +
		`(?:-(?<rate>\\d+)x(?<channels>\\d+)-(?<format>${Object.keys(PCM_SAMPLE_BYTES).join('|')})-pcm)?` +
		'-part(?<index>\\d+)(?:\\.(?<container>[0-9a-z]+))?(?:_\\d+)*\\.tmp$',
);

/** What {@link SEGMENT_NAME} takes out of a name it matches. */
interface NameParts {
	readonly base: string;
	readonly device: string;
	readonly start: string;
	readonly index: string;
	readonly container?: string;
	readonly rate?: string;
	readonly channels?: string;
	readonly format?: PcmSampleFormat;
}

/** How the samples of a raw PCM segment are stored. */
export interface SegmentPcmLayout {
	readonly sampleRate: number;
	readonly channels: number;
	readonly format: PcmSampleFormat;
}

/** What a segment's name says about it. */
export interface SegmentName {
	/** Base name of the track it belongs to. */
	readonly fileBaseName: string;
	/** Tag of the device that recorded it, see {@link deviceTag}. */
	readonly device: string;
	/** When its session started, in epoch milliseconds. */
	readonly startedAt: number;
	/** The id its session has in the journal. */
	readonly sessionId: string;
	/** Its place in the track; counted from 1 again after an auto-split. */
	readonly index: number;
	/** Container of the recorder stream, null for raw PCM. */
	readonly container: string | null;
	/** How its samples are stored, null for a recorder stream. */
	readonly pcm: SegmentPcmLayout | null;
}

/**
 * The short form of a device's token that goes into names.
 * @param deviceId - The token naming the device
 * @returns Eight letters and digits
 */
export function deviceTag(deviceId: string): string {
	return deviceId
		.toLowerCase()
		.replace(/[^0-9a-z]/g, '')
		.slice(0, DEVICE_TAG_LENGTH)
		.padEnd(DEVICE_TAG_LENGTH, '0');
}

/**
 * Names the next segment of a track.
 * @param target - The track, whose base name and PCM layout go in
 * @param stream - The recorder stream the segment belongs to
 * @param session - The session it is recorded in
 * @param device - Tag of this device
 * @param container - Container of the recorder stream, null for raw PCM
 * @returns The file name
 */
export function segmentFileName(
	target: RecordingTarget,
	stream: RecorderStream,
	session: RecordingSessionConfig,
	device: string,
	container: string | null,
): string {
	const start = session.fileName.startedAt.toString(36);
	const stem = `${target.fileBaseName}-aar${device}-${start}`;
	// The number is taken only once the segment is written, so a flush that
	// failed is tried again under the same one
	const part = `part${String(stream.segmentIndex + 1)}`;
	if (container !== null) {
		return `${stem}-${part}.${container}.tmp`;
	}
	const rate = String(Math.round(target.pcmSampleRate));
	return `${stem}-${rate}x${String(target.pcmChannels)}-${target.pcmFormat}-pcm-${part}.tmp`;
}

/**
 * Reads the sample layout out of a raw PCM segment's name.
 * @param groups - The parts of the name
 * @returns The layout, or null for a recorder stream
 */
function pcmLayout(groups: NameParts): SegmentPcmLayout | null {
	return groups.format
		? {
				sampleRate: Number(groups.rate),
				channels: Number(groups.channels),
				format: groups.format,
			}
		: null;
}

/**
 * Reads a segment's name back.
 * @param fileName - Name of a file, without its folder
 * @returns What the name says, or null when this plugin did not write it
 */
export function parseSegmentFileName(fileName: string): SegmentName | null {
	const groups = SEGMENT_NAME.exec(fileName)?.groups as NameParts | undefined;
	if (!groups) {
		return null;
	}

	const container = groups.container ?? null;
	const pcm = pcmLayout(groups);
	// A recorder stream names its container and raw PCM its layout, never both
	if ((container === null) === (pcm === null)) {
		return null;
	}

	const startedAt = parseInt(groups.start, 36);
	return {
		fileBaseName: groups.base,
		device: groups.device,
		startedAt,
		sessionId: sessionTimestamp(new Date(startedAt)),
		index: Number(groups.index),
		container,
		pcm,
	};
}
