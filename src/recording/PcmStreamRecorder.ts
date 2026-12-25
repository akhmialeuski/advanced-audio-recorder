/**
 * Real-time PCM audio capture using AudioWorkletNode.
 * Captures raw interleaved PCM data from a MediaStream, in the sample
 * representation the session records in, for direct WAV encoding - avoiding
 * memory-intensive post-hoc decoding of compressed formats for long
 * recordings.
 * @module recording/PcmStreamRecorder
 */

import {
	DEFAULT_SAMPLE_RATE,
	PCM_FLUSH_TIMEOUT_MS,
	PLUGIN_LOG_PREFIX,
} from '../constants';
import { ChannelMode, isMonoChannelMode } from '../audio/downmix';
import { PCM_SAMPLE_BYTES, PcmSampleFormat } from '../audio/pcm';
import { isRecord } from '../utils/objects';

/**
 * Number of interleaved samples to accumulate before posting.
 * 4096 at 44100 Hz ~ 93 ms (~11 posts/sec), matching the old
 * ScriptProcessorNode cadence and avoiding main-thread overload
 * from the 128-sample render quantum (~344 calls/sec).
 */
const WORKLET_BUFFER_SIZE = 4096;

/**
 * Inline AudioWorklet processor source code.
 * Runs on the audio rendering thread, converts the float32 input to the
 * interleaved PCM representation the session records in (via
 * processorOptions.sampleFormat), buffers it, and posts full chunks back via
 * MessagePort. Supports pause/resume/flush via port messages. A mono channel
 * mode (via processorOptions.channelMode) downmixes during capture: averaging
 * all input channels or keeping one picked channel, so segments and the final
 * WAV are mono at the source. Exported for the worklet-logic unit tests, which
 * evaluate this source against a stub AudioWorkletProcessor.
 *
 * The buffer is a plain byte array with a DataView over it rather than a typed
 * array of samples, because one of the three representations - twenty-four bit
 * integers - has no typed array at all, and because a DataView states the
 * little-endian byte order a WAV file needs instead of inheriting whatever the
 * machine happens to use.
 */
export const WORKLET_PROCESSOR_SOURCE = `
const BUFFER_SIZE = ${String(WORKLET_BUFFER_SIZE)};
const SAMPLE_WIDTH = {
	'${PcmSampleFormat.Int16}': ${String(PCM_SAMPLE_BYTES[PcmSampleFormat.Int16])},
	'${PcmSampleFormat.Int24}': ${String(PCM_SAMPLE_BYTES[PcmSampleFormat.Int24])},
	'${PcmSampleFormat.Float32}': ${String(PCM_SAMPLE_BYTES[PcmSampleFormat.Float32])},
};

class PcmCaptureProcessor extends AudioWorkletProcessor {
	constructor(options) {
		super();
		this._paused = false;
		this._bytes = null;
		this._view = null;
		this._writeIndex = 0;
		this._channels = 0;
		const opts = (options && options.processorOptions) || {};
		this._mode = opts.channelMode || '${ChannelMode.Source}';
		this._format = SAMPLE_WIDTH[opts.sampleFormat]
			? opts.sampleFormat
			: '${PcmSampleFormat.Int16}';
		this._width = SAMPLE_WIDTH[this._format];
		this.port.onmessage = (e) => {
			if (e.data.type === 'pause') {
				this._paused = true;
				this._postPartial();
			}
			if (e.data.type === 'resume') this._paused = false;
			if (e.data.type === 'flush') this._flush();
		};
	}

	_allocate(outChannels) {
		this._channels = outChannels;
		this._bytes = new Uint8Array(BUFFER_SIZE * outChannels * this._width);
		this._view = new DataView(this._bytes.buffer);
		this._writeIndex = 0;
	}

	_postPartial() {
		if (this._bytes && this._writeIndex > 0) {
			const chunk = this._bytes.slice(0, this._writeIndex);
			this.port.postMessage(chunk.buffer, [chunk.buffer]);
			this._writeIndex = 0;
		}
	}

	_flush() {
		this._postPartial();
		this.port.postMessage({ type: 'flushed' });
	}

	_postFull() {
		this.port.postMessage(this._bytes.buffer, [this._bytes.buffer]);
		this._allocate(this._channels);
	}

	// The one place a captured float becomes a stored sample. Every channel
	// mode below hands its samples here, so the representation is applied
	// once however the channels were reduced to reach it.
	_write(sample) {
		// A render quantum that does not divide the buffer would otherwise
		// run a sample off the end of it, which a DataView answers by
		// throwing on the audio thread. The quantum is 128 frames today and
		// the buffer a whole number of those, so this costs a comparison.
		if (this._writeIndex + this._width > this._bytes.length) {
			this._postFull();
		}
		const at = this._writeIndex;
		this._writeIndex = at + this._width;
		if (this._format === '${PcmSampleFormat.Float32}') {
			// Written past full scale on purpose: keeping an overloaded take
			// recoverable by normalizing it later is what this format is for.
			this._view.setFloat32(at, sample, true);
			return;
		}
		const clamped = Math.max(-1, Math.min(1, sample));
		if (this._format === '${PcmSampleFormat.Int24}') {
			const value =
				(clamped < 0 ? clamped * 0x800000 : clamped * 0x7fffff) | 0;
			this._view.setUint8(at, value & 0xff);
			this._view.setUint8(at + 1, (value >> 8) & 0xff);
			this._view.setUint8(at + 2, (value >> 16) & 0xff);
			return;
		}
		this._view.setInt16(
			at,
			clamped < 0 ? clamped * 0x8000 : clamped * 0x7fff,
			true,
		);
	}

	process(inputs) {
		if (this._paused) return true;
		const input = inputs[0];
		if (!input || input.length === 0) return true;

		const numChannels = input.length;
		const numSamples = input[0].length;
		const outChannels =
			this._mode === '${ChannelMode.Source}' ? numChannels : 1;

		if (!this._bytes || this._channels !== outChannels) {
			this._allocate(outChannels);
		}

		if (this._mode === '${ChannelMode.Source}') {
			for (let i = 0; i < numSamples; i++) {
				for (let ch = 0; ch < numChannels; ch++) {
					this._write(input[ch][i]);
				}
			}
		} else if (this._mode === '${ChannelMode.MonoMix}') {
			for (let i = 0; i < numSamples; i++) {
				let sum = 0;
				for (let ch = 0; ch < numChannels; ch++) {
					sum += input[ch][i];
				}
				this._write(sum / numChannels);
			}
		} else {
			// Picked channel, clamped so a right pick on a mono
			// input records that input instead of silence
			const pick = Math.min(
				this._mode === '${ChannelMode.MonoRight}' ? 1 : 0,
				numChannels - 1,
			);
			const channel = input[pick];
			for (let i = 0; i < numSamples; i++) {
				this._write(channel[i]);
			}
		}

		if (this._writeIndex >= this._bytes.length) {
			this._postFull();
		}

		return true;
	}
}

registerProcessor('pcm-capture-processor', PcmCaptureProcessor);
`;

/** Registered processor name matching the worklet source. */
const PROCESSOR_NAME = 'pcm-capture-processor';

/**
 * Callback type for receiving interleaved PCM data chunks.
 */
export type PcmChunkCallback = (data: ArrayBuffer) => void;

/**
 * Captures raw PCM audio from a MediaStream in real-time.
 *
 * Uses AudioWorkletNode to intercept audio samples on the audio
 * rendering thread, converts the float32 render quantum to the
 * interleaved representation the session records in, and delivers
 * chunks to the main thread via MessagePort. Output is muted through
 * a zero-gain node to prevent speaker playback.
 */
export class PcmStreamRecorder {
	private audioContext: AudioContext | null = null;
	private sourceNode: MediaStreamAudioSourceNode | null = null;
	private workletNode: AudioWorkletNode | null = null;
	/** The stop in progress, if any. */
	private stopping: Promise<void> | null = null;
	private gainNode: GainNode | null = null;
	private workletBlobUrl: string | null = null;
	private channelCount: number = 1;
	private actualSampleRate: number = DEFAULT_SAMPLE_RATE;

	/**
	 * Creates a new PcmStreamRecorder.
	 * @param stream - MediaStream to capture audio from
	 * @param requestedSampleRate - Desired sample rate in Hz
	 * @param onChunk - Callback for receiving interleaved PCM data
	 * @param channelMode - Channel layout: pass the source through or
	 * downmix to mono in the capture worklet
	 * @param sampleFormat - How one captured sample is stored, which is what
	 * the WAV assembled from these chunks will declare
	 */
	constructor(
		private stream: MediaStream,
		private requestedSampleRate: number,
		private onChunk: PcmChunkCallback,
		private readonly channelMode: ChannelMode = ChannelMode.Source,
		private readonly sampleFormat: PcmSampleFormat = PcmSampleFormat.Int16,
	) {}

	/**
	 * Number of audio channels being captured.
	 */
	get channels(): number {
		return this.channelCount;
	}

	/**
	 * Actual sample rate of the AudioContext (may differ from requested).
	 */
	get sampleRate(): number {
		return this.actualSampleRate;
	}

	/**
	 * Starts capturing PCM audio data.
	 * Registers the AudioWorklet processor via inline Blob URL,
	 * then connects source -> worklet -> gain(0) -> destination.
	 * A failure releases everything acquired up to that point: the
	 * caller has no handle to clean a partially started recorder, and
	 * an unreleased AudioContext counts against a global limit while
	 * the worklet blob URL would never be revoked.
	 */
	async start(): Promise<void> {
		try {
			this.audioContext = new AudioContext({
				sampleRate: this.requestedSampleRate,
			});
			this.actualSampleRate = this.audioContext.sampleRate;

			// Register the inline worklet processor
			const blob = new Blob([WORKLET_PROCESSOR_SOURCE], {
				type: 'application/javascript',
			});
			this.workletBlobUrl = URL.createObjectURL(blob);
			await this.audioContext.audioWorklet.addModule(this.workletBlobUrl);

			this.sourceNode = this.audioContext.createMediaStreamSource(
				this.stream,
			);

			// MediaStreamAudioSourceNode.channelCount is an input-mixing
			// attribute and stays at its default (commonly 2) even when
			// the source track is mono, so the negotiated track setting
			// decides the width of the file. The source may still deliver
			// another width, which the explicit mode below mixes to this one.
			const trackChannels = this.stream
				.getAudioTracks()[0]
				?.getSettings().channelCount;
			const sourceChannels =
				typeof trackChannels === 'number' && trackChannels > 0
					? trackChannels
					: this.sourceNode.channelCount;

			this.channelCount = isMonoChannelMode(this.channelMode)
				? 1
				: sourceChannels;

			this.workletNode = new AudioWorkletNode(
				this.audioContext,
				PROCESSOR_NAME,
				{
					numberOfInputs: 1,
					numberOfOutputs: 1,
					channelCount: sourceChannels,
					// The default mode, 'max', ignores the count and hands
					// the worklet what the source delivers. With voice
					// processing on, Chromium calls the track of a stereo
					// microphone mono and still delivers two channels, which
					// made a WAV twice as long as the recording.
					channelCountMode: 'explicit',
					processorOptions: {
						channelMode: this.channelMode,
						sampleFormat: this.sampleFormat,
					},
				},
			);

			// Receive PCM data from the worklet thread
			this.workletNode.port.onmessage = (event: MessageEvent): void => {
				if (event.data instanceof ArrayBuffer) {
					this.onChunk(event.data);
				}
			};

			// Mute output to prevent playback through speakers
			this.gainNode = this.audioContext.createGain();
			this.gainNode.gain.value = 0;

			// Connect: source -> worklet -> gain(0) -> destination
			this.sourceNode.connect(this.workletNode);
			this.workletNode.connect(this.gainNode);
			this.gainNode.connect(this.audioContext.destination);
		} catch (error) {
			await this.releaseResources();
			throw error;
		}
	}

	/**
	 * Pauses PCM capture. The worklet posts what it had gathered, so a pause
	 * leaves no audio on its side, and discards frames until the resume.
	 */
	pause(): void {
		this.workletNode?.port.postMessage({ type: 'pause' });
	}

	/**
	 * Resumes PCM capture after a pause.
	 */
	resume(): void {
		this.workletNode?.port.postMessage({ type: 'resume' });
	}

	/**
	 * Flushes any remaining buffered samples from the worklet. A
	 * watchdog resolves the wait if the `flushed` acknowledgement never
	 * arrives (dead audio subsystem), so stop() always reaches
	 * releaseResources() and the AudioContext and worklet blob URL are
	 * freed. The MediaRecorder path guards its stop event the same way.
	 */
	private async flushWorklet(): Promise<void> {
		const node = this.workletNode;
		if (!node) {
			return;
		}
		return new Promise<void>((resolve) => {
			const prev = node.port.onmessage;
			const finish = (): void => {
				window.clearTimeout(watchdog);
				node.port.onmessage = prev;
				resolve();
			};
			const watchdog = window.setTimeout(() => {
				console.warn(
					`${PLUGIN_LOG_PREFIX} PCM flush acknowledgement timed out; releasing resources anyway`,
				);
				finish();
			}, PCM_FLUSH_TIMEOUT_MS);
			node.port.onmessage = (event: MessageEvent): void => {
				if (isRecord(event.data) && event.data.type === 'flushed') {
					finish();
					return;
				}
				if (prev) {
					prev.call(node.port, event);
				}
			};
			node.port.postMessage({ type: 'flush' });
		});
	}

	/**
	 * Stops PCM capture and releases all audio resources. A call that arrives
	 * while a stop is running waits for that one, because its last audio is
	 * still on the way.
	 */
	stop(): Promise<void> {
		this.stopping ??= this.shutDown().finally(() => {
			this.stopping = null;
		});
		return this.stopping;
	}

	/** Collects the last audio, then releases the capture. */
	private async shutDown(): Promise<void> {
		await this.flushWorklet();
		await this.releaseResources();
	}

	/**
	 * Disconnects the audio graph, closes the AudioContext, and revokes
	 * the worklet blob URL. Never throws: it runs both on the normal
	 * stop path and inside the start() failure path, where a secondary
	 * error must not mask the original one.
	 */
	private async releaseResources(): Promise<void> {
		if (this.workletNode) {
			this.workletNode.port.onmessage = null;
			this.workletNode.disconnect();
			this.workletNode = null;
		}
		if (this.sourceNode) {
			this.sourceNode.disconnect();
			this.sourceNode = null;
		}
		if (this.gainNode) {
			this.gainNode.disconnect();
			this.gainNode = null;
		}
		if (this.audioContext) {
			try {
				await this.audioContext.close();
			} catch (error) {
				console.warn(
					`${PLUGIN_LOG_PREFIX} Failed to close AudioContext:`,
					error,
				);
			}
			this.audioContext = null;
		}
		if (this.workletBlobUrl) {
			URL.revokeObjectURL(this.workletBlobUrl);
			this.workletBlobUrl = null;
		}
	}
}
