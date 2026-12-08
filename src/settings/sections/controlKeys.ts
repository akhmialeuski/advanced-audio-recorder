/**
 * Control keys for the rows that address an entry of a list rather than a
 * settings property.
 *
 * A track and a profile are entries, so their rows cannot be keyed by a
 * property name the way every other row is. Both encode the entry they address
 * into the key itself, and both need to be read back out of it when a value is
 * written, so the pair of builder and parser lives together here and is
 * re-exported from the definitions module the tab already imports.
 * @module settings/sections/controlKeys
 */

/** Highest track count the multi-track section offers. */
export const MAX_TRACK_COUNT = 8;

/** One field of a track's audio source that a settings row addresses. */
export type TrackControlField =
	'deviceId' | 'channelMode' | 'gainDb' | 'pan' | 'processing' | 'kind';

/**
 * Track fields the recording's channel layout is built from.
 *
 * A track-list session takes its layout from the widest of its tracks, and
 * goes stereo for a track placed off centre in a combined file, so four of the
 * six fields move that answer: the layout itself, the placement, and the two
 * that decide whether the track is in the list at all. A track's level and its
 * processing move nothing the settings tab reads, which is why the fields are
 * named here rather than the whole type being taken.
 */
export const LAYOUT_TRACK_FIELDS: ReadonlySet<TrackControlField> =
	new Set<TrackControlField>(['deviceId', 'channelMode', 'pan', 'kind']);

/** Control key for one field of one track's audio source. */
export const trackControlKey = (
	track: number,
	field: TrackControlField,
): string => `track.${String(track)}.${field}`;

/**
 * Reads a track control key back into the track and field it addresses.
 * @param key - A key produced by {@link trackControlKey}
 * @returns The track number and field, or undefined for any other key
 */
export function parseTrackControlKey(
	key: string,
): { track: number; field: TrackControlField } | undefined {
	const match =
		/^track\.(\d+)\.(deviceId|channelMode|gainDb|pan|processing|kind)$/.exec(
			key,
		);
	if (!match) {
		return undefined;
	}
	return {
		track: Number(match[1]),
		field: match[2] as TrackControlField,
	};
}

/**
 * Control key for one field of one profile. A profile is an entry in a stored
 * list rather than a settings property, so the key carries the id of the entry
 * it addresses, the way a track control key carries its track number.
 * @param base - Key naming the field, e.g. `dictionaryProfile.terms`
 * @param id - Id of the profile the field belongs to
 */
export const profileControlKey = (base: string, id: string): string =>
	`${base}#${id}`;

/**
 * Reads a profile control key back into the field and the profile it addresses.
 * @param key - A key produced by {@link profileControlKey}
 * @returns The base key and the profile id, or undefined for any other key
 */
export function parseProfileControlKey(
	key: string,
): { base: string; id: string } | undefined {
	const separator = key.indexOf('#');
	if (separator <= 0 || separator === key.length - 1) {
		return undefined;
	}
	return {
		base: key.slice(0, separator),
		id: key.slice(separator + 1),
	};
}

/**
 * Control key for one option of one profile whose body is shown as a form.
 * @param base - Key namespace of the kind's options
 * @param param - The option the row edits
 * @param id - Id of the profile the row belongs to
 */
export const optionControlKey = (
	base: string,
	param: string,
	id: string,
): string => profileControlKey(`${base}.${param}`, id);

/**
 * Reads an option control key back into the option and the profile.
 * @param key - A key produced by {@link optionControlKey}
 * @param base - Key namespace of the kind's options
 * @returns The option and the profile id, or undefined for any other key
 */
export function parseOptionControlKey(
	key: string,
	base: string,
): { param: string; id: string } | undefined {
	const parsed = parseProfileControlKey(key);
	const prefix = `${base}.`;
	if (!parsed?.base.startsWith(prefix)) {
		return undefined;
	}
	return { param: parsed.base.slice(prefix.length), id: parsed.id };
}
