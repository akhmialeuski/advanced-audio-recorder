/**
 * Runs the built plugin in real Obsidian, see docs/dev/testing.md.
 *
 * The service downloads Obsidian from its GitHub releases into
 * `.obsidian-cache/`, opens a copy of `vault/` with a fresh profile, and never
 * touches an Obsidian installed on this machine.
 * @module tests/smoke/wdio.conf
 */

import fs from 'node:fs';
import path from 'node:path';

const ROOT = path.resolve(__dirname, '../..');

/**
 * Where Linux programs keep their data, the system trash among it. Obsidian
 * inherits it, so what a check deletes stays out of the trash of whoever runs
 * it, and a check can break the trash (`trash.smoke.ts`).
 */
process.env.XDG_DATA_HOME = path.join(ROOT, '.obsidian-cache/data');
fs.mkdirSync(process.env.XDG_DATA_HOME, { recursive: true });

/** Where a failed check leaves its screenshot. */
const FAILURES = path.join(ROOT, 'smoke-failures');

/**
 * Keeps what the window showed when a check or a hook failed. One that skips
 * itself has not passed either, but nothing went wrong in it.
 * @param title - What ran
 * @param result - How it ended
 */
async function keepFailure(
	title: string,
	{ passed, skipped }: { passed: boolean; skipped?: boolean },
): Promise<void> {
	if (passed || skipped) {
		return;
	}

	fs.mkdirSync(FAILURES, { recursive: true });
	const name = `${browser.getObsidianVersion()} ${title}`;
	await browser.saveScreenshot(
		path.join(FAILURES, `${name.replace(/[^\w.]+/g, '-')}.png`),
	);
}

/**
 * The versions to run in: the oldest the manifest promises, on the oldest
 * Electron that still opens it, and the newest public one. A person who never
 * reinstalls Obsidian has a new app on an old Electron, so both ends matter.
 */
const versions = process.env.OBSIDIAN_VERSION
	? [process.env.OBSIDIAN_VERSION]
	: ['earliest', 'latest'];

/** The checks of Obsidian on the desktop. */
const DESKTOP_SPECS = path.join(__dirname, '*.smoke.ts');

/** The checks of Obsidian as a phone shows it. */
const MOBILE_SPECS = path.join(__dirname, '*.mobile.ts');

/** A microphone that beeps once a second, and nobody to ask. */
const FAKE_MICROPHONE = [
	'--use-fake-device-for-media-stream',
	'--use-fake-ui-for-media-stream',
];

/**
 * The app of a version.
 * @param version - The app, and the installer it runs on
 * @param emulateMobile - Whether it shows itself as it does on a phone
 */
function obsidian(
	version: string,
	emulateMobile: boolean,
): WebdriverIO.Capabilities {
	return {
		browserName: 'obsidian',
		browserVersion: version,
		'wdio:obsidianOptions': {
			installerVersion: version,
			plugins: ['./dist'],
			vault: 'tests/smoke/vault',
			emulateMobile,
		},
		'goog:chromeOptions': {
			args: FAKE_MICROPHONE,
			...(emulateMobile && {
				mobileEmulation: { deviceMetrics: { width: 390, height: 844 } },
			}),
		},
		// An exclusion holds for a file named by `--spec` too, which
		// `wdio:specs` does not
		'wdio:exclude': [emulateMobile ? DESKTOP_SPECS : MOBILE_SPECS],
	};
}

export const config: WebdriverIO.Config = {
	runner: 'local',
	framework: 'mocha',
	rootDir: ROOT,
	specs: [DESKTOP_SPECS, MOBILE_SPECS],
	maxInstances: 1,
	capabilities: versions.flatMap((version) => [
		obsidian(version, false),
		obsidian(version, true),
	]),
	services: ['obsidian'],
	reporters: ['obsidian'],
	cacheDir: path.join(ROOT, '.obsidian-cache'),
	mochaOpts: { ui: 'bdd', timeout: 120_000 },
	logLevel: 'error',
	afterTest: (test, _context, result) => keepFailure(test.title, result),
	// The hooks start the app and record, so most of what a new Obsidian
	// breaks fails in one of them, and afterTest hears nothing of it.
	afterHook: (hook, _context, result) => keepFailure(hook.title, result),
};
