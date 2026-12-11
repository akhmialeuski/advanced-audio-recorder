/**
 * The source files a test scans, walked rather than globbed so a check
 * covers files added after it was written. One walker for every scan, so
 * they cannot disagree on which files there are.
 * @module tests/helpers/sourceFiles
 */

import { readdirSync } from 'fs';
import { join } from 'path';

/**
 * Every TypeScript file under a directory.
 * @param dir - Directory to walk
 * @returns Paths of the TypeScript files below it, joined onto dir
 */
export function typeScriptFiles(dir: string): string[] {
	return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			return typeScriptFiles(full);
		}
		return entry.name.endsWith('.ts') ? [full] : [];
	});
}
