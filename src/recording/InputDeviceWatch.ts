/**
 * The audio inputs as a surface that lists them needs them: enumerated when it
 * opens, again whenever the system reports a change, and reported only when
 * the list really differs from the one last reported.
 * @module recording/InputDeviceWatch
 */

import {
	audioDeviceApi,
	getAudioInputDeviceSnapshot,
	type AudioInputDeviceSnapshot,
} from './AudioStreamHandler';

/** What is known before the first enumeration answers. */
const EMPTY_DEVICE_SNAPSHOT: AudioInputDeviceSnapshot = {
	enumerationSucceeded: false,
	devices: [],
	channelLimits: new Map(),
};

/** Keeps the list of audio inputs current while it is on screen. */
export class InputDeviceWatch {
	/**
	 * The last enumeration, with the capture channels each device reports,
	 * read without opening the microphone.
	 */
	snapshot: AudioInputDeviceSnapshot = EMPTY_DEVICE_SNAPSHOT;
	/**
	 * Device-change listener, null while not watching. Registered via
	 * addEventListener so other consumers of the event are not overwritten.
	 */
	private handler: (() => void) | null = null;
	/** The list last reported, as a comparable string. */
	private signature = '';
	/**
	 * Latest enumeration; older async results are discarded. Stopping bumps it
	 * as well, so everything in flight at that moment is stale by the time it
	 * resolves. A second "is it watching" flag beside it would be the same
	 * guard written twice, and the two could disagree.
	 */
	private generation = 0;

	/** @param onChange - Told when the list of inputs changed */
	constructor(private readonly onChange: () => void) {}

	/**
	 * Enumerates the inputs, and starts watching them unless that is done.
	 *
	 * The device API is absent outside a secure context and in some embedded
	 * WebViews, where there is nothing to watch; the snapshot then still says
	 * that the enumeration failed.
	 */
	start(): void {
		const devices = audioDeviceApi();
		if (devices && !this.handler) {
			this.handler = (): void => {
				void this.refresh();
			};
			devices.addEventListener('devicechange', this.handler);
		}
		void this.refresh();
	}

	/** Stops watching and drops an enumeration still in flight. */
	stop(): void {
		this.generation++;
		const devices = audioDeviceApi();
		if (devices && this.handler) {
			devices.removeEventListener('devicechange', this.handler);
		}
		this.handler = null;
	}

	/** Reads the inputs again and reports them when they changed. */
	private async refresh(): Promise<void> {
		const generation = ++this.generation;
		const snapshot = await getAudioInputDeviceSnapshot();
		if (generation !== this.generation) {
			return;
		}

		this.snapshot = snapshot;
		// Compared by content, because a render enumerates again and an
		// unconditional report would never settle.
		const signature = snapshot.devices
			.map((device) => `${device.deviceId}:${device.label}`)
			.join('|');
		if (signature === this.signature) {
			return;
		}

		this.signature = signature;
		this.onChange();
	}
}
