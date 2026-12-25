/**
 * Holds the lint rules that took over from regular expressions run over the
 * sources to what those caught: each rule refuses every spelling given for it,
 * in the files it is meant for, and lets off the module that owns the thing.
 * @module tests/unit/localLintRules.test
 */

import { execFileSync } from 'child_process';
import { join } from 'path';
import { at } from '../helpers/assertions';

const ROOT = join(__dirname, '../..');
const SOURCE = 'src/ui/sample.ts';
const TEST = 'tests/unit/sample.test.ts';

/** What one rule is held to. */
interface RuleSamples {
	rule: string;
	/** Where the samples are linted as if they stood; plugin source if unset. */
	file?: string;
	/** Code the rule has to refuse. */
	refused: string[];
	/** Code that looks like it and is fine. */
	accepted?: string[];
	/** The one module the refused code is allowed in. */
	owner?: string;
}

const RULES: RuleSamples[] = [
	{
		rule: 'local/no-markdown-view-editor',
		owner: 'src/utils/noteViews.ts',
		refused: [
			"import { MarkdownView } from 'obsidian';\nexport const editor = (view: MarkdownView) => view.editor;",
			"import { MarkdownView } from 'obsidian';\nexport const editor = ({ editor }: MarkdownView) => editor;",
		],
		accepted: [
			'export const editor = (row: { editor: string }) => row.editor;',
		],
	},
	{
		rule: 'local/no-direct-trash-file',
		owner: 'src/obsidian/trash.ts',
		refused: [
			"import { App, TFile } from 'obsidian';\nexport const drop = (app: App, file: TFile) => app.fileManager.trashFile(file);",
			"import { FileManager } from 'obsidian';\nexport const drop = ({ trashFile }: FileManager) => trashFile;",
		],
		accepted: [
			'export const drop = (bin: { trashFile(): void }) => bin.trashFile();',
		],
	},
	{
		rule: 'local/no-non-ascii-typography',
		refused: ["const range = '1\u20132';", '// a \u2192 b\n'],
		accepted: ["const range = '1-2';", "const range = '1\\u20132';"],
	},
	{
		rule: 'local/no-non-ascii-typography',
		file: TEST,
		refused: ["const range = '1\u20132';"],
	},
	{
		rule: 'local/no-dashes-in-comments',
		refused: ['// --- Section ---\nconst a = 1;', '/* ---- */'],
		accepted: ["const rule = '---';", '// a -- b\n'],
	},
	{
		rule: 'local/no-dashes-in-comments',
		file: TEST,
		refused: ['// -----\n// Helpers\n// -----\n'],
	},
	{
		rule: 'local/no-control-characters',
		refused: ["const separator = '\u0000';", '// a bell \u0007\n'],
		accepted: ["const separator = '\\u0000';", 'const a = 1;\r\n\tf(a);'],
	},
	{
		rule: 'local/no-control-characters',
		file: TEST,
		refused: ["const separator = '\u001f';"],
	},
	{
		rule: 'local/no-stranded-doc-comment',
		refused: [
			'/**\n * Of b.\n */\n/** Of a. */\nconst a = 1;\nconst b = 2;',
			'/** Of b. */\n/**\n * Of a.\n */\nconst a = 1;\nconst b = 2;',
			'/** The module. */\n\n/** Of b. */\n\n/** Of a. */\nconst a = 1;\nconst b = 2;',
		],
		accepted: [
			'/**\n * The module.\n */\n\n/** Of a. */\nconst a = 1;',
			'/** Of a. */\nconst a = 1;\n\n/** Of b. */\nconst b = 2;',
		],
	},
	{
		rule: 'local/no-abstract-file-as-file',
		refused: [
			'const file = app.vault.getAbstractFileByPath(path);\nif (file instanceof TFile) { open(file); }',
			'if (app.vault.getAbstractFileByPath(path) instanceof TFile) { open(); }',
			'const found = vault.getAbstractFileByPath(path);\nconst file = found;\nif (file instanceof TFile) { open(file); }',
			'let file;\nfile = this.app.vault?.getAbstractFileByPath(path)!;\nconst found = file instanceof TFile ? file : null;',
		],
		accepted: [
			'const folder = app.vault.getAbstractFileByPath(path);\nif (folder instanceof TFolder) { open(folder); }',
			'const file = read(path);\nif (file instanceof TFile) { open(file); }',
			'let file = read(path);\nfile = file as A;\nfile = file as B;\nif (file instanceof TFile) { open(file); }',
		],
	},
	{
		rule: 'local/use-is-record',
		owner: 'src/utils/objects.ts',
		refused: [
			"const ok = typeof x === 'object' && x !== null;",
			"const ok = x !== null && typeof x === 'object';",
			"const ok = x && typeof x === 'object';",
			"const ok = typeof x !== 'object' || x === null;",
			"const ok = x === null || typeof x !== 'object';",
			"const ok = typeof parsed?.entries !== 'object' || parsed?.entries === null;",
			"const ok = typeof list[0] == 'object';",
			'const ok = typeof x === "object";',
			"const ok = 'object' === typeof x;",
			'function isRecord<T>(value: T) { return true; }',
			'const isRecord = (value: unknown) => true;',
		],
		accepted: ["const ok = typeof x === 'string';", 'isRecord(x);'],
	},
	{
		rule: 'local/use-map-words',
		owner: 'src/transcription/providers/responseUtils.ts',
		refused: [
			'export function mapWords(words: unknown[]) { return words; }',
		],
		accepted: ['mapWords(words);'],
	},
	{
		rule: 'local/use-writes-template-note',
		owner: 'src/transcription/llmPostProcess.ts',
		refused: [
			'const ok = settings.llmPostProcessTask === LlmTask.Template;',
			'const ok = settings.llmPostProcessEnabled && llmPostProcessTask === LlmTask.Template;',
			'const ok = LlmTask.Template !== run?.llmPostProcessTask;',
		],
		accepted: [
			'const ok = settings.llmPostProcessTask === LlmTask.Cleanup;',
		],
	},
	{
		rule: 'local/use-runs-post-processing',
		owner: 'src/transcription/llmPostProcess.ts',
		refused: [
			'const ok = s.transcriptionEnabled && s.llmPostProcessEnabled;',
			'const ok = llmPostProcessEnabled && this.settings.transcriptionEnabled;',
			'const ok = ready && s.transcriptionEnabled && s.llmPostProcessEnabled;',
		],
		accepted: ['const ok = ready && s.llmPostProcessEnabled;'],
	},
	{
		rule: 'local/no-route-reason-text',
		owner: 'src/templates/templateRouting.ts',
		refused: [
			'show(routeReasonText(route));',
			'function routeReasonText(route: string) { return route; }',
		],
	},
	{
		rule: 'local/use-profile-kind',
		owner: 'src/settings/profileKinds.ts',
		refused: ['const kind = PROFILE_KINDS.find((item) => item.id === id);'],
		accepted: ['const ids = PROFILE_KINDS.map((item) => item.id);'],
	},
	{
		rule: 'local/use-is-note-backed',
		owner: 'src/settings/profiles.ts',
		refused: [
			'const ok = profile.sourcePath === undefined;',
			'const ok = profile?.sourcePath !== undefined;',
		],
		accepted: ["const ok = profile.sourcePath === 'a.md';"],
	},
	{
		rule: 'local/use-new-profile-entries',
		owner: 'src/settings/profileResolution.ts',
		refused: ['const added = merged.slice(current.length);'],
		accepted: ['const tail = merged.slice(prefix.length);'],
	},
	{
		rule: 'local/no-hand-written-option-help',
		refused: [
			"row({ name: optionLabel('words'), desc: 'Times every word.' });",
			"row({\n\tname: runOptionName(param),\n\t// Why\n\taliases: ['a'],\n\tdesc: `Times ${unit}.`,\n});",
			"row({ name: optionLabel('words'), desc: 'Times ' + unit });",
			"engineChoiceRow(tab, optionLabel('words'), 'Times every word.');",
		],
		accepted: [
			"row({ name: optionLabel('words'), desc: optionHelp('words', s) });",
			"row({ name: 'Folder', desc: 'Where recordings go.' });",
		],
	},
	{
		rule: 'local/no-hand-written-none-label',
		owner: 'src/settings/profileKinds.ts',
		refused: [
			"const kind = { label: 'None (base prompt)' };",
			'const kind = { label: `None` };',
			"dropdown.addOption('', 'None');",
		],
		accepted: [
			"const kind = { label: 'Nonesuch' };",
			"dropdown.addOption('', kind.noneLabel);",
		],
	},
	{
		rule: 'local/no-counted-wait',
		file: TEST,
		refused: [
			'it("a", async () => { await Promise.resolve(); });',
			'it("a", async () => { await tick(); await drainPromises(); });',
			'it("a", async () => { for (let i = 0; i < 9; i++) { await tick(); } });',
			'it("a", async () => { for (let i = 0; i < 9; i++) await tick(); });',
			'it("a", async () => { for (const _ of Array(9)) { await tick(); } });',
			'it("a", async () => { for (const _ of Array(9)) await drainPromises(); });',
		],
		accepted: [
			'it("a", async () => { while (!done) { await tick(); } });',
			'it("a", async () => { await drainPromises(); });',
			'const read = () => Promise.resolve();',
		],
	},
	{
		rule: 'local/no-test-css-selector',
		file: TEST,
		refused: [
			"el(root, '.aar-player');",
			'el(root, `.aar-player ${child}`);',
		],
		accepted: ['el(root, PLAYBACK.volume);'],
	},
	{
		rule: 'local/no-hand-rolled-dom-extension',
		file: TEST,
		refused: [
			'proto.createEl = function (tag: string) { return tag; };',
			'element.setText = (text: string) => { element.textContent = text; };',
			"proto['createDiv'] = createDiv;",
			'const createEl = function () { return null; };',
		],
		accepted: ["root.createEl('div');"],
	},
	{
		rule: 'local/no-shadowed-obsidian-mock',
		file: TEST,
		refused: [
			"jest.mock('obsidian', () => ({ Notice: jest.fn() }));",
			"jest.mock('obsidian');",
		],
		accepted: [
			"jest.mock('obsidian', () => require('../mocks/modules/obsidianWithCapturingSetting'));",
			"jest.mock('src/ui/SplitModal', () => ({}));",
		],
	},
	{
		rule: 'jest/no-restricted-jest-methods',
		file: TEST,
		refused: ['afterEach(() => { jest.useRealTimers(); });'],
		accepted: ['beforeEach(() => { jest.useFakeTimers(); });'],
	},
	{
		rule: 'jest/valid-title',
		file: TEST,
		refused: [
			"it('should save', () => {});",
			'test("should save", () => {});',
			'it(`should save`, () => {});',
			"it.each([1])('should save %s', () => {});",
		],
		accepted: ["it('saves', () => {});"],
	},
	{
		rule: 'local/no-should-template-title',
		file: TEST,
		refused: [
			'it(`should save ${kind}`, () => {});',
			'it.each([1])(`should save ${kind}`, () => {});',
		],
		accepted: ['it(`saves ${kind}`, () => {});'],
	},
	{
		rule: 'jest/prefer-jest-mocked',
		file: TEST,
		refused: [
			'(read as jest.Mock).mockReturnValue(1);',
			'(read as unknown as jest.Mock).mockReturnValue(1);',
		],
		accepted: ['jest.mocked(read).mockReturnValue(1);'],
	},
	{
		rule: 'local/no-untyped-require-mock',
		file: TEST,
		refused: [
			"const { read } = jest.requireMock('src/a');",
			"jest.mocked(jest.requireMock('src/a').read).mockReturnValue(1);",
		],
		accepted: ["jest.requireMock<typeof import('src/a')>('src/a');"],
	},
];

/** One piece of code, where it stands, and whether its rule must refuse it. */
interface Sample {
	rule: string;
	file: string;
	code: string;
	refused: boolean;
}

const SAMPLES: Sample[] = RULES.flatMap(
	({ rule, file = SOURCE, refused, accepted = [], owner }) => [
		...refused.map((code) => ({ rule, file, code, refused: true })),
		...accepted.map((code) => ({ rule, file, code, refused: false })),
		...(owner
			? refused.map((code) => ({
					rule,
					file: owner,
					code,
					refused: false,
				}))
			: []),
	],
);

/** How often each sample breaks its rule, from one run of ESLint. */
const counts = JSON.parse(
	execFileSync(process.execPath, [join(ROOT, 'scripts/lint-samples.mjs')], {
		cwd: ROOT,
		input: JSON.stringify(SAMPLES),
		encoding: 'utf8',
	}),
) as number[];

describe('the lint rules that replaced scans of the sources', () => {
	it.each(
		SAMPLES.map((sample, index) => ({
			...sample,
			index,
			// Quoted, so a control character does not reach the terminal.
			quoted: JSON.stringify(sample.code),
		})),
	)('$rule on $file, refused $refused: $quoted', ({ index, refused }) => {
		expect(at(counts, index) > 0).toBe(refused);
	});
});
