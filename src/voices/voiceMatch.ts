/**
 * Whose voice a vector is. A voice model turns speech into a vector, and two
 * clips of one person point in nearly the same direction, so recognizing a
 * voice is comparing directions.
 *
 * Pure and free of I/O: the store keeps the vectors and the dialog shows the
 * answer.
 * @module voices/voiceMatch
 */

/** A voice as the model describes it, of length one. */
export type VoiceVector = readonly number[];

/** One remembered person: their name and a vector per recording heard. */
export interface KnownVoice {
	readonly name: string;
	readonly vectors: readonly VoiceVector[];
}

/** A remembered person a voice was recognized as. */
export interface VoiceMatch {
	readonly name: string;
	/** Cosine similarity to the remembered voice, at most 1. */
	readonly similarity: number;
}

/**
 * Similarity a voice needs to be recognized. Measured on nine real meetings
 * with the clips planVoiceClips picks, each speaker against everyone in the
 * other meetings: a stranger reached 0.56 at most, and 21 of 25 returning
 * voices scored 0.65 or more. A missed voice costs one name typed by hand, a
 * wrong one puts words in somebody's mouth, so the line stands clear of the
 * highest stranger.
 */
export const VOICE_MATCH_THRESHOLD = 0.6;

/**
 * Averages vectors into one of length one.
 * @param vectors - Vectors of the same voice, at least one
 * @returns Their common direction
 */
export function averageVoice(
	vectors: readonly ArrayLike<number>[],
): VoiceVector {
	const sum = Array.from(vectors[0] ?? [], () => 0);
	for (const vector of vectors) {
		// Each is scaled to length one first, so a loud clip has no more say
		const length = Math.hypot(...Array.from(vector)) || 1;
		sum.forEach((value, index) => {
			sum[index] = value + (vector[index] ?? 0) / length;
		});
	}

	const length = Math.hypot(...sum) || 1;
	return sum.map((value) => value / length);
}

/**
 * Compares two voices.
 * @param left - One vector of length one
 * @param right - The other
 * @returns Their cosine similarity, 0 when they come from different models
 */
export function voiceSimilarity(left: VoiceVector, right: VoiceVector): number {
	return left.length === right.length
		? left.reduce(
				(sum, value, index) => sum + value * (right[index] ?? 0),
				0,
			)
		: 0;
}

/**
 * Finds the remembered person a voice belongs to.
 * @param voice - The voice heard
 * @param known - Everyone remembered
 * @returns The closest person, or null when nobody is close enough
 */
export function matchVoice(
	voice: VoiceVector,
	known: readonly KnownVoice[],
): VoiceMatch | null {
	let best: VoiceMatch | null = null;
	for (const { name, vectors } of known) {
		const similarity = voiceSimilarity(voice, averageVoice(vectors));
		if (
			similarity >= VOICE_MATCH_THRESHOLD &&
			similarity > (best?.similarity ?? 0)
		) {
			best = { name, similarity };
		}
	}
	return best;
}
