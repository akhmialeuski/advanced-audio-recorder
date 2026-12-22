/**
 * Reads the vendors' own example responses kept in tests/fixtures.
 * @module tests/helpers/vendorResponses
 */

import * as fs from 'fs';
import * as path from 'path';

/** Where the examples are; the README beside them says what each one is. */
export const VENDOR_RESPONSES_DIR = path.join(
	__dirname,
	'../fixtures/vendorResponses',
);

/** One example, and where it was taken from. */
export interface VendorResponse {
	/** What it is: an example a vendor published, or a recorded answer. */
	readonly origin: string;
	/** The page it is on. */
	readonly source: string;
	/** The day it was taken, as YYYY-MM-DD. */
	readonly retrieved: string;
	/** The response body, as the parsers get it. */
	readonly body: unknown;
}

/**
 * Reads one example with what is known of its origin.
 * @param name - Its file name without the extension
 * @returns The example
 */
export function vendorResponse(name: string): VendorResponse {
	return JSON.parse(
		fs.readFileSync(
			path.join(VENDOR_RESPONSES_DIR, `${name}.json`),
			'utf8',
		),
	) as VendorResponse;
}

/**
 * Reads the body of one example.
 * @param name - Its file name without the extension
 * @returns The response body
 */
export function vendorBody(name: string): unknown {
	return vendorResponse(name).body;
}
