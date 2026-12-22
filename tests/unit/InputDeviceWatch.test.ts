/**
 * Tests for the list of audio inputs a surface keeps current: enumerated on
 * start, again when the system reports a change, and reported only when it
 * really differs.
 */

import { InputDeviceWatch } from 'src/recording/InputDeviceWatch';
import { at } from '../helpers/assertions';
import { deferred, flushMicrotasks } from '../helpers/async';
import { mediaDevice, withMediaDevices } from '../helpers/mediaMocks';

/** Turns an enumeration takes to reach the watcher. */
const SETTLE = 10;

const devices = withMediaDevices(() => ({
	enumerateDevices: jest
		.fn()
		.mockResolvedValue([mediaDevice('mic-1', 'Desk')]),
	addEventListener: jest.fn(),
	removeEventListener: jest.fn(),
}));

/** Reports a device change, as the system does. */
async function changeDevices(...list: MediaDeviceInfo[]): Promise<void> {
	devices().enumerateDevices.mockResolvedValue(list);
	const [, handler] = at(devices().addEventListener.mock.calls, 0) as [
		string,
		() => void,
	];
	handler();
	await flushMicrotasks(SETTLE);
}

/** A watch that has read the first list. */
async function startedWatch(): Promise<{
	watch: InputDeviceWatch;
	onChange: jest.Mock;
}> {
	const onChange = jest.fn();
	const watch = new InputDeviceWatch(onChange);
	watch.start();
	await flushMicrotasks(SETTLE);
	return { watch, onChange };
}

/** Labels of the inputs the watch knows. */
function labels(watch: InputDeviceWatch): string[] {
	return watch.snapshot.devices.map((device) => device.label);
}

describe('watching the audio inputs', () => {
	it('knows of no input, and of no answer, before it starts', () => {
		const watch = new InputDeviceWatch(jest.fn());

		expect(labels(watch)).toEqual([]);
		expect(watch.snapshot.enumerationSucceeded).toBe(false);
	});

	it('reports the inputs it finds on start', async () => {
		const { watch, onChange } = await startedWatch();

		expect(labels(watch)).toEqual(['Desk']);
		expect(onChange).toHaveBeenCalledTimes(1);
	});

	it('stays quiet when a later read finds the same inputs', async () => {
		const { watch, onChange } = await startedWatch();

		watch.start();
		await flushMicrotasks(SETTLE);

		expect(onChange).toHaveBeenCalledTimes(1);
		expect(devices().addEventListener).toHaveBeenCalledTimes(1);
	});

	it('reports an input that was plugged in', async () => {
		const { watch, onChange } = await startedWatch();

		await changeDevices(
			mediaDevice('mic-1', 'Desk'),
			mediaDevice('mic-2', 'Headset'),
		);

		expect(labels(watch)).toEqual(['Desk', 'Headset']);
		expect(onChange).toHaveBeenCalledTimes(2);
	});

	it('removes the listener it added when it stops', async () => {
		const { watch } = await startedWatch();

		watch.stop();

		expect(devices().removeEventListener.mock.calls).toEqual(
			devices().addEventListener.mock.calls,
		);
	});

	it('drops an answer that arrives after it stopped', async () => {
		const answer = deferred<MediaDeviceInfo[]>();
		devices().enumerateDevices.mockReturnValue(answer.promise);
		const { watch, onChange } = await startedWatch();

		watch.stop();
		answer.resolve([mediaDevice('mic-1', 'Desk')]);
		await flushMicrotasks(SETTLE);

		expect(onChange).not.toHaveBeenCalled();
		expect(labels(watch)).toEqual([]);
	});
});

describe('watching where there is no device API', () => {
	it('still answers that nothing could be enumerated', async () => {
		Object.defineProperty(navigator, 'mediaDevices', {
			value: undefined,
			configurable: true,
		});

		const { watch } = await startedWatch();
		watch.stop();

		expect(watch.snapshot.enumerationSucceeded).toBe(false);
	});
});
