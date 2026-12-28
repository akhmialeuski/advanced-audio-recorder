/**
 * Which stretches of a recording a speaker's voice is taken from, and reading
 * them as the sound the voice model takes.
 * @module voices/voiceClips
 */

import type { App, TFile } from 'obsidian';
import type { AudioBufferSink } from 'mediabunny';
import { VOICE_CLIPS_PER_SPEAKER } from '../constants';
import { loadAudioEngine } from '../audio/audioEngine';
import { resourceSource, withMediaInput } from '../audio/mediaInput';
import { renderMono16k } from '../audio/mono16k';
import type { SpeakerEntry } from '../sidecar/recordingSidecarModel';
import { listenedTurns } from '../sidecar/storedSpeakerTurns';
import type { SpeakerTurn } from '../transcription/transcriptModel';
import { VOICE_SAMPLE_RATE } from './voiceFeatures';

/** Longest clip, in seconds; the model's time grows with it. */
const CLIP_MAX_SECONDS = 6;

/** Shortest clip that still tells voices apart, in seconds. */
const CLIP_MIN_SECONDS = 1.5;

/**
 * Samples of that clip. A recording that ends or falls silent early gives
 * fewer, and what they hold is no voice.
 */
export const VOICE_CLIP_MIN_SAMPLES = CLIP_MIN_SECONDS * VOICE_SAMPLE_RATE;

/**
 * Seconds left out at each end of a turn, where the other speaker is often
 * still heard. A short turn gives up a tenth.
 */
const TURN_EDGE_SECONDS = 0.5;

/**
 * Cuts a turn into clips, from its middle outwards. Engines place the border
 * between two speakers up to some seconds off, so the start and the end of a
 * turn may hold the other one, and the middle is the last place that does.
 * @param turn - The turn
 * @returns The clips, the one furthest from both borders first
 */
function clipsOfTurn({ start, end }: SpeakerTurn): SpeakerTurn[] {
	const edge = Math.min(TURN_EDGE_SECONDS, (end - start) / 10);
	const [first, last] = [start + edge, end - edge];
	const length = Math.min(CLIP_MAX_SECONDS, last - first);
	if (length < CLIP_MIN_SECONDS) {
		return [];
	}

	const middle = (start + end - length) / 2;
	const clips: SpeakerTurn[] = [{ start: middle, end: middle + length }];
	for (
		let away = length;
		middle - away >= first && clips.length < VOICE_CLIPS_PER_SPEAKER;
		away += length
	) {
		for (const from of [middle - away, middle + away]) {
			clips.push({ start: from, end: from + length });
		}
	}

	return clips;
}

/**
 * Picks the clips a speaker is listened to in: the middle of each of their
 * longest turns, then the stretches beside it when there are too few.
 * @param entry - The speaker's roster entry
 * @returns The clips, none for a speaker who never talks long enough
 */
export function planVoiceClips(entry: SpeakerEntry): SpeakerTurn[] {
	const turns = listenedTurns(entry).map(clipsOfTurn);

	const picked: SpeakerTurn[] = [];
	const rounds = Math.max(0, ...turns.map((clips) => clips.length));
	for (let round = 0; round < rounds; round++) {
		picked.push(...turns.flatMap((clips) => clips.slice(round, round + 1)));
	}
	return picked.slice(0, VOICE_CLIPS_PER_SPEAKER);
}

/**
 * Whether this device reads a stretch out of a compressed recording. Without
 * the web view's own decoder only WAV is read, which needs none: that is an
 * iPhone or iPad before iOS 26.
 */
export function readsCompressedClips(): boolean {
	return 'AudioDecoder' in window;
}

/** Joins decoded pieces into one buffer. */
function joinBuffers(pieces: readonly AudioBuffer[]): AudioBuffer | null {
	const [first] = pieces;
	if (!first) {
		return null;
	}

	const joined = new AudioBuffer({
		numberOfChannels: first.numberOfChannels,
		length: pieces.reduce((sum, piece) => sum + piece.length, 0),
		sampleRate: first.sampleRate,
	});

	let offset = 0;
	for (const piece of pieces) {
		for (let channel = 0; channel < first.numberOfChannels; channel++) {
			joined.copyToChannel(
				piece.getChannelData(channel),
				channel,
				offset,
			);
		}
		offset += piece.length;
	}

	return joined;
}

/**
 * Decodes one clip and resamples it to one channel at the model's rate.
 * @param sink - Decoder of the recording's audio track
 * @param clip - The stretch to read
 * @returns The samples, none where the recording has no sound there
 */
async function readClip(
	sink: AudioBufferSink,
	{ start, end }: SpeakerTurn,
): Promise<Float32Array> {
	const pieces: AudioBuffer[] = [];
	for await (const { buffer } of sink.buffers(start, end)) {
		pieces.push(buffer);
	}

	const joined = joinBuffers(pieces);
	return joined ? renderMono16k(joined) : new Float32Array(0);
}

/** Reads one clip of the opened recording. */
export type ClipReader = (clip: SpeakerTurn) => Promise<Float32Array>;

/**
 * Opens a recording and hands over a reader of its clips. Only the clips are
 * decoded, so an hour-long meeting costs no more than a short one.
 * @param app - Obsidian App
 * @param file - The recording
 * @param use - What reads the clips, while the recording is open
 * @returns What it returned
 * @throws Error when this device cannot decode the recording by stretches
 */
export async function withVoiceClips<T>(
	app: App,
	file: TFile,
	use: (read: ClipReader) => Promise<T>,
): Promise<T> {
	const { AudioBufferSink } = await loadAudioEngine();
	const source = await resourceSource(app.vault.getResourcePath(file));

	return withMediaInput(source, async (input) => {
		const track = await input.getPrimaryAudioTrack();
		if (!track || !(await track.canDecode())) {
			throw new Error(`This device cannot decode ${file.name}`);
		}
		const sink = new AudioBufferSink(track);
		return use((clip) => readClip(sink, clip));
	});
}
