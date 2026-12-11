/**
 * Guards the source tree against bytes that stop it being source.
 *
 * A control character inside a string literal is valid TypeScript and compiles
 * without complaint, but git classifies any file holding one as binary. The
 * module then reaches review as `Bin 0 -> 7436 bytes` instead of its contents:
 * no diff to read, no blame to follow, and no textual merge when two branches
 * touch it. A separator that has to be unprintable belongs in the source as an
 * escape, which is what this checks nobody has gone back on.
 */

import { readFileSync, readdirSync } from 'fs';
import { join, relative } from 'path';

/** The trees whose files are shipped or compiled, and so must stay text. */
const SCANNED_ROOTS = ['src', 'tests'].map((dir) =>
	join(__dirname, '../..', dir),
);

/** The shipped tree, whose doc comments are the ones a reader navigates by. */
const SOURCE_ROOT = join(__dirname, '../..', 'src');

/**
 * The only C0 control bytes a text file legitimately holds: tab, line feed,
 * and carriage return. Every other byte below 0x20, NUL above all, is what
 * makes git stop treating the file as text.
 */
const ALLOWED_CONTROL_BYTES = new Set([0x09, 0x0a, 0x0d]);

/**
 * Every TypeScript file under a directory, walked rather than globbed so the
 * check covers files added after it was written.
 * @param dir - Directory to walk
 * @returns Absolute paths of the TypeScript files below it
 */
function typeScriptFiles(dir: string): string[] {
	const found: string[] = [];
	for (const entry of readdirSync(dir, { withFileTypes: true })) {
		const full = join(dir, entry.name);
		if (entry.isDirectory()) {
			found.push(...typeScriptFiles(full));
		} else if (entry.name.endsWith('.ts')) {
			found.push(full);
		}
	}
	return found;
}

describe('the source tree stays text', () => {
	it('holds no control byte that would make git call a module binary', () => {
		const offenders = SCANNED_ROOTS.flatMap(typeScriptFiles)
			.map((file) => ({
				file,
				at: readFileSync(file).findIndex(
					(byte) => byte < 0x20 && !ALLOWED_CONTROL_BYTES.has(byte),
				),
			}))
			.filter((found) => found.at >= 0)
			.map(
				(found) =>
					`${relative(join(__dirname, '../..'), found.file)} at byte ${String(found.at)}`,
			);

		expect(offenders).toEqual([]);
	});
});

describe('every doc comment still describes the thing under it', () => {
	// A declaration inserted between a doc comment and what it documented
	// leaves two blocks with nothing in between: the first now describes its
	// new neighbour, and the thing it was written for is left undocumented.
	// The compiler is happy, the prose is silently wrong, and an editor
	// hovering the symbol shows a paragraph about something else. Four of
	// these arrived in one branch, which is why it is checked rather than
	// noticed.
	it('has no comment block left stranded above another one', () => {
		const stranded = typeScriptFiles(SOURCE_ROOT).flatMap((file) => {
			const lines = readFileSync(file, 'utf-8').split('\n');
			return lines
				.map((line, index) => ({ line, index }))
				.filter(
					({ line, index }) =>
						line.trim() === '*/' &&
						(lines[index + 1] ?? '').trim().startsWith('/**'),
				)
				.map(
					({ index }) =>
						`${relative(join(__dirname, '../..'), file)} at line ${String(index + 1)}`,
				);
		});

		expect(stranded).toEqual([]);
	});
});

describe('helpers that once had copies are declared once', () => {
	// isRecord had three copies that disagreed on arrays, and the engine
	// mappers each mapped their word lists. A new file that needs one imports
	// it instead of writing another copy.
	it.each([
		['isRecord', join('utils', 'objects.ts')],
		['mapWords', join('transcription', 'providers', 'responseUtils.ts')],
	])('declares %s only in %s', (name, home) => {
		const declared = typeScriptFiles(SOURCE_ROOT)
			.filter((file) =>
				new RegExp(`function ${name}[(<]`).test(
					readFileSync(file, 'utf-8'),
				),
			)
			.map((file) => relative(SOURCE_ROOT, file));

		expect(declared).toEqual([home]);
	});
});

describe('a file is looked up as a file', () => {
	// Obsidian has getFileByPath for a file. Looking up any item and then
	// checking `instanceof TFile` is the older spelling of the same thing,
	// and two copies of it outlived the API that replaced them. Only a lookup
	// that may meet a folder asks for an abstract file.
	it('never narrows getAbstractFileByPath to a TFile', () => {
		const narrowed =
			/getAbstractFileByPath\([^)]*\)[^]{0,80}?instanceof TFile/;
		const offenders = typeScriptFiles(SOURCE_ROOT)
			.filter((file) => narrowed.test(readFileSync(file, 'utf-8')))
			.map((file) => relative(SOURCE_ROOT, file));

		expect(offenders).toEqual([]);
	});
});

// Every inline copy of the isRecord rule compares a typeof result with the
// object type name, whatever order and operators surround it, so the row
// refuses that comparison rather than listing the spellings around it.
const OBJECT_CHECK = /typeof\s+[\w.?[\]]+\s*[!=]==?\s*['"]object['"]/;

describe('rules that once had inline copies are asked through their helper', () => {
	// Each rule below was written out again at its call sites, and the copies
	// could drift from the helper that owns it. Only the owner spells it.
	it.each([
		[
			'a run that writes a template note',
			/llmPostProcessTask\s*===\s*LlmTask\.Template/,
			join('transcription', 'llmPostProcess.ts'),
		],
		[
			'a value narrowed to an object',
			OBJECT_CHECK,
			join('utils', 'objects.ts'),
		],
		[
			'the reason a template applies',
			/routeReasonText\(/,
			join('templates', 'templateRouting.ts'),
		],
		[
			'whether post-processing runs',
			/transcriptionEnabled\s*&&\s*[\w.]*llmPostProcessEnabled|llmPostProcessEnabled\s*&&\s*[\w.]*transcriptionEnabled/,
			join('transcription', 'llmPostProcess.ts'),
		],
		[
			'a profile kind looked up by id',
			/PROFILE_KINDS\.find\(/,
			join('settings', 'profileKinds.ts'),
		],
	])('spells %s only in its owner', (_rule, pattern, owner) => {
		const spelled = typeScriptFiles(SOURCE_ROOT)
			.filter((file) => pattern.test(readFileSync(file, 'utf-8')))
			.map((file) => relative(SOURCE_ROOT, file));

		expect(spelled).toEqual([owner]);
	});
});

describe('the object-check row sees every spelling of the check', () => {
	it.each([
		"typeof x === 'object' && x !== null",
		"x !== null && typeof x === 'object'",
		"x && typeof x === 'object'",
		"typeof x !== 'object' || x === null",
		"x === null || typeof x !== 'object'",
		"typeof parsed?.entries !== 'object' || parsed?.entries === null",
		"typeof list[0] == 'object'",
		'typeof x === "object"',
	])('refuses %s', (spelling) => {
		expect(OBJECT_CHECK.test(spelling)).toBe(true);
	});
});

describe('one place says what a note-backed profile is', () => {
	// Fourteen readers once asked `sourcePath === undefined` each for
	// themselves, and two flows that grow a profile drifted apart under it:
	// one drew the settings again after it grew, the other did not. The
	// question now has one answer, isNoteBacked, so a reader that asks it
	// differently, or a new meaning of "kept in a note", cannot creep in.
	it('compares sourcePath with undefined only in settings/profiles', () => {
		const asked = /\.sourcePath\s*[!=]==\s*undefined/;
		const offenders = typeScriptFiles(SOURCE_ROOT)
			.filter((file) => !file.endsWith(join('settings', 'profiles.ts')))
			.filter((file) => asked.test(readFileSync(file, 'utf-8')))
			.map((file) => relative(SOURCE_ROOT, file));

		expect(offenders).toEqual([]);
	});
});

describe('one place says which entries of a profile are new', () => {
	// A roster once answered "which names are new" in three places: the
	// profile update compared lengths, the note append and the growth flow
	// each sliced a merge. The count a caller reported and the write it made
	// could then disagree. A dictionary and a roster now each answer it in
	// one function in settings/profileResolution.
	it('slices a merge at the current length only in settings/profileResolution', () => {
		const sliced = /\.slice\(\s*current\.length\s*\)/;
		const offenders = typeScriptFiles(SOURCE_ROOT)
			.filter(
				(file) =>
					!file.endsWith(join('settings', 'profileResolution.ts')),
			)
			.filter((file) => sliced.test(readFileSync(file, 'utf-8')))
			.map((file) => relative(SOURCE_ROOT, file));

		expect(offenders).toEqual([]);
	});
});
