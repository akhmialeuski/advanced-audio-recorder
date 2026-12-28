import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import obsidianmd from 'eslint-plugin-obsidianmd';
import prettier from 'eslint-plugin-prettier';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import jest from 'eslint-plugin-jest';
import { localRules } from './scripts/eslint-local-rules.mjs';

// The restricted imports the obsidianmd recommended set ships, so the
// mediabunny entry below extends them instead of replacing them.
const OBSIDIAN_RESTRICTED_IMPORTS = obsidianmd.configs.recommended
    .map((entry) => entry.rules?.['@typescript-eslint/no-restricted-imports'])
    .find(Array.isArray);
if (!OBSIDIAN_RESTRICTED_IMPORTS) {
    throw new Error(
        'eslint-plugin-obsidianmd no longer configures @typescript-eslint/no-restricted-imports; revisit the mediabunny restriction.',
    );
}

const SOURCE_FILES = 'src/**/*.ts';
const TEST_FILES = 'tests/**/*.test.ts';

/**
 * What one module of src/ alone may spell, by the rule that keeps it out of
 * every other: a copy of it can drift from the module that owns the answer.
 */
const OWNED = {
    'local/use-is-record': 'src/utils/objects.ts',
    'local/use-map-words': 'src/transcription/providers/responseUtils.ts',
    'local/use-writes-template-note': 'src/transcription/llmPostProcess.ts',
    'local/use-runs-post-processing': 'src/transcription/llmPostProcess.ts',
    'local/no-route-reason-text': 'src/templates/templateRouting.ts',
    'local/use-profile-kind': 'src/settings/profileKinds.ts',
    'local/use-is-note-backed': 'src/settings/profiles.ts',
    'local/use-new-profile-entries': 'src/settings/profileResolution.ts',
};

/**
 * Narrow an entry of the obsidianmd recommended set to plugin source. A scope
 * the entry already has is kept and intersected, never replaced: some entries
 * exist to switch rules off for one kind of file, and the one for LICENSE, given
 * all of src/, would silently turn every type-aware rule off there. Entries that
 * name single files (manifest.json, package.json, LICENSE) stay as they are.
 */
function scopeToSource(entry) {
    if (!entry.rules) {
        return entry;
    }
    if (!entry.files) {
        return { ...entry, files: [SOURCE_FILES] };
    }
    if (entry.files.flat().every((pattern) => !pattern.includes('*'))) {
        return entry;
    }

    return {
        ...entry,
        files: entry.files.map((pattern) => [SOURCE_FILES, pattern].flat()),
    };
}

export default tseslint.config(
    {
        // Language-specific sets, so they stop at the files of that language:
        // the obsidianmd set below also lints manifests and LICENSE, whose
        // parsers offer no comments or tokens for these rules to read.
        files: ['**/*.ts'],
        extends: [
            eslint.configs.recommended,
            ...tseslint.configs.recommended,
        ],
    },
    // Obsidian Plugin Rules (Recommended), narrowed to plugin source. The
    // settings-tab, command and promise rules are taken at the levels it ships.
    ...obsidianmd.configs.recommended.map(scopeToSource),
    {
        files: [SOURCE_FILES],
        rules: {
            // The typings are newer than minAppVersion, so the compiler accepts
            // a call the oldest supported app does not have. This rule reads
            // minAppVersion from manifest.json and is what refuses it; stated
            // here so an update of the recommended set cannot drop it.
            'obsidianmd/no-unsupported-api': 'error',
            // Obsidian 1.16.0 deprecates instanceOf() because its own
            // `instanceof` works across windows from then on. The apps from
            // minAppVersion to 1.15 have no such `instanceof`, so there
            // instanceOf() is the only check that holds in a popout. Drop
            // this with minAppVersion 1.16.0.
            '@typescript-eslint/no-deprecated': [
                'warn',
                {
                    allow: [
                        { from: 'lib', name: 'caretRangeFromPoint' },
                        {
                            from: 'package',
                            package: 'obsidian',
                            name: 'instanceOf',
                        },
                    ],
                },
            ],
        },
    },
    {
        // Typed linting applies to TypeScript sources only: the
        // obsidianmd recommended config also lints JSON manifests,
        // where type-aware rules cannot run
        files: ['**/*.ts'],
        plugins: {
            prettier,
        },
        languageOptions: {
            globals: {
                ...globals.browser,
                ...globals.node,
                ...globals.es2021,
                // Build-time globals injected by esbuild (see
                // esbuild.config.mjs and src/globals.d.ts)
                __ENCODING_WORKER_SOURCE__: 'readonly',
                __VOICE_WORKER_SOURCE__: 'readonly',
                __AUDIO_ENGINE_SOURCE__: 'readonly',
                __AUDIO_ENGINE_GLOBAL__: 'readonly',
            },
            parserOptions: {
                project: [
                    './tsconfig.eslint.json',
                    './tests/smoke/tsconfig.json',
                ],
            },
        },
        rules: {
            // Prettier integration
            'prettier/prettier': 'error',

            // Strict Type Safety
            '@typescript-eslint/no-explicit-any': 'error',
            '@typescript-eslint/no-floating-promises': 'error',
            '@typescript-eslint/no-require-imports': 'error',
            '@typescript-eslint/no-unsafe-function-type': 'error',
            '@typescript-eslint/no-base-to-string': 'error',
            '@typescript-eslint/await-thenable': 'error',
            '@typescript-eslint/no-unnecessary-type-assertion': 'error',
            '@typescript-eslint/unbound-method': 'error',

            // Console usage
            'no-console': ['error', { allow: ['warn', 'error', 'debug'] }],

            // Obsidian Plugin Rules
            // ignoreWords keeps audio units/format acronyms the default
            // dictionary lacks; listing them is additive (DEFAULT_ACRONYMS
            // such as API/URL are unaffected) and preserves their exact
            // mixed casing (dB, dBFS) instead of lowercasing them.
            'obsidianmd/ui/sentence-case': [
                'warn',
                { ignoreWords: ['WAV', 'dB', 'dBFS'] },
            ],
        },
    },
    {
        // A static value import of mediabunny or of its encoders makes esbuild
        // run their module initializers at the bundle's top level, which
        // Obsidian times as the plugin's load on every start. Plugin code
        // takes engine values from `await loadAudioEngine()` where they are
        // used, and audioEngine.ts alone decides how the engine is loaded.
        // Type imports cost nothing at runtime. The runtime module is the one
        // place that imports the packages.
        files: ['src/**/*.ts'],
        ignores: ['src/audio/mediabunnyRuntime.ts'],
        rules: {
            '@typescript-eslint/no-restricted-imports': [
                'error',
                {
                    paths: [
                        ...OBSIDIAN_RESTRICTED_IMPORTS.slice(1),
                        {
                            name: 'mediabunny',
                            allowTypeImports: true,
                            message:
                                'Take mediabunny values from await loadAudioEngine() where they are used: a static import runs mediabunny at plugin load.',
                        },
                    ],
                    patterns: [
                        {
                            group: ['**/mediabunnyRuntime', '@mediabunny/*'],
                            allowTypeImports: true,
                            message:
                                'Take engine values from await loadAudioEngine() where they are used: a static import runs the engine at plugin load.',
                        },
                    ],
                },
            ],
        },
    },
    {
        // The size limits of src/, the only place these numbers are set. Code
        // lines only, so JSDoc never pushes a function or a file over. Debt
        // that predates the gate is recorded in .config/eslint-suppressions.json and
        // may shrink but not grow.
        files: ['src/**/*.ts'],
        rules: {
            complexity: ['error', 8],
            'max-params': ['error', 5],
            'max-lines': [
                'error',
                { max: 500, skipComments: true, skipBlankLines: true },
            ],
            'max-lines-per-function': [
                'error',
                { max: 50, skipComments: true, skipBlankLines: true },
            ],
        },
    },
    {
        // A Markdown view keeps its editor in Reading view, hidden: a write
        // to it raises no error and never reaches the note, which is how a
        // finished transcript was once reported as inserted and lost. Only
        // utils/noteViews reads the property, and it hands the editor out for
        // a view in editing mode alone, so every other module has to deal
        // with the case where there is none.
        files: ['src/**/*.ts'],
        ignores: ['src/utils/noteViews.ts'],
        plugins: { local: localRules },
        rules: {
            'local/no-markdown-view-editor': 'error',
        },
    },
    {
        // A delete the system trash refused is answered with false, not with
        // an error, which is how links to a recording that was still there
        // were once removed and the delete reported as done. obsidian/trash
        // alone calls the method and turns that answer into a throw.
        files: ['src/**/*.ts'],
        ignores: ['src/obsidian/trash.ts'],
        plugins: { local: localRules },
        rules: {
            'local/no-direct-trash-file': 'error',
        },
    },
    {
        // Non-ASCII typography is banned everywhere (source and tests),
        // in comments and user-facing strings alike, and so are banner
        // comments and what makes git show a file as binary.
        files: ['src/**/*.ts', 'tests/**/*.ts'],
        plugins: { local: localRules },
        rules: {
            'local/no-non-ascii-typography': 'error',
            'local/no-dashes-in-comments': 'error',
            'local/no-control-characters': 'error',
            'local/no-stranded-doc-comment': 'error',
        },
    },
    ...Object.entries(OWNED).map(([rule, owner]) => ({
        files: [SOURCE_FILES],
        ignores: [owner],
        plugins: { local: localRules },
        rules: { [rule]: 'error' },
    })),
    {
        files: [SOURCE_FILES],
        plugins: { local: localRules },
        rules: {
            'local/no-abstract-file-as-file': 'error',
        },
    },
    {
        // The surfaces that draw the options of a run.
        files: ['src/settings/**/*.ts', 'src/ui/**/*.ts'],
        plugins: { local: localRules },
        rules: {
            'local/no-hand-written-option-help': 'error',
        },
    },
    {
        files: ['src/settings/**/*.ts', 'src/ui/**/*.ts'],
        ignores: ['src/settings/profileKinds.ts'],
        plugins: { local: localRules },
        rules: {
            'local/no-hand-written-none-label': 'error',
        },
    },
    eslintConfigPrettier,

    {
        ignores: [
            'dist/**',
            'coverage/**',
            '.obsidian-cache/**',
            '.stryker-tmp/**',
            'node_modules/**',
            '**/*.config.mjs',
            '.agent/**',
            'eslint.config.mjs',
            'scripts/**',
            '*.js',
            '*.mjs',
        ],
    },
    {
        files: ['tests/**/*.ts'],
        plugins: { jest, local: localRules },
        languageOptions: {
            globals: globals.jest,
        },
        rules: {
            // scripts/layer-check.mjs tells the layer of a test by its imports
            // from src/, and it knows them by the alias.
            '@typescript-eslint/no-restricted-imports': [
                'error',
                {
                    patterns: [
                        {
                            regex: '^(\\.\\./)+src/',
                            message:
                                'Import from src/ through its alias, which is how the layer check counts it.',
                        },
                    ],
                },
            ],
            // A suite is only worth what its weakest test is worth, and these
            // are the ways a test quietly stops being one. Errors, not
            // warnings: a warning in a 3000-test suite is invisible.
            'jest/no-focused-tests': 'error',
            'jest/no-disabled-tests': 'error',
            // A test with no expectation passes forever, including after the
            // behaviour it was written for is deleted.
            'jest/expect-expect': [
                'error',
                {
                    assertFunctionNames: [
                        'expect',
                        // Fails the type check rather than the run.
                        'expectTypeOf',
                        // Helpers that assert on the caller's behalf.
                        'expectFirstInPalette',
                        'settingRow',
                        'defined',
                    ],
                },
            ],
            // An expectation inside an if or a catch can be skipped without
            // the test failing, which is the same as not having it.
            'jest/no-conditional-expect': 'error',
            'jest/valid-expect': 'error',
            'jest/valid-expect-in-promise': 'error',
            'jest/no-standalone-expect': 'error',
            'jest/no-identical-title': 'error',
            // One naming convention, checked rather than agreed. A title in
            // the third person states the contract - "returns null for an
            // empty path" - where "should return null" states an intention
            // about the code instead of a fact about it.
            'jest/valid-title': [
                'error',
                {
                    mustNotMatch: {
                        it: [
                            '^should\\b',
                            'Name a test after what the code does, in the third person: "returns X", not "should return X".',
                        ],
                        test: [
                            '^should\\b',
                            'Name a test after what the code does, in the third person: "returns X", not "should return X".',
                        ],
                    },
                },
            ],
            'jest/no-done-callback': 'error',
            'local/no-counted-wait': 'error',
            // Awaiting is the difference between asserting and hoping.
            'jest/no-conditional-in-test': 'off',
            'jest/prefer-to-be': 'error',
            'jest/prefer-to-contain': 'error',
            'jest/prefer-to-have-length': 'error',
            // `as jest.Mock` erases the type of the function it is written on, so
            // a stub answering what the real one never would compiles.
            // jest.mocked() keeps the type and refuses such an answer.
            'jest/prefer-jest-mocked': 'error',
            'local/no-untyped-require-mock': 'error',
            // Guards the parametrisation pass: a run of tests that differ
            // only by their inputs belongs in a table.
            'jest/prefer-each': 'warn',
            'jest/require-top-level-describe': 'off',
            // Test files need unbound methods for jest mocks
            '@typescript-eslint/unbound-method': 'off',
            // Test mocks may require type assertions and flexible typing
            '@typescript-eslint/no-explicit-any': 'warn',
            '@typescript-eslint/no-unsafe-function-type': 'off',
            // Test files may use require for jest.mock
            '@typescript-eslint/no-require-imports': 'off',
            // Mock files use _prefixed params to indicate intentionally unused args
            '@typescript-eslint/no-unused-vars': [
                'error',
                {
                    argsIgnorePattern: '^_',
                    varsIgnorePattern: '^_',
                },
            ],
        },
    },
    {
        // Mocha runs these, and it has no `it.each`.
        files: ['tests/smoke/**/*.ts'],
        rules: { 'jest/prefer-each': 'off' },
    },
    {
        // What only a suite is held to: the helpers and mocks beside them are
        // where these belong.
        files: [TEST_FILES],
        plugins: { jest, local: localRules },
        rules: {
            'local/no-should-template-title': 'error',
            'local/no-test-css-selector': 'error',
            'local/no-hand-rolled-dom-extension': 'error',
            'local/no-shadowed-obsidian-mock': 'error',
            // A restore written by hand is skipped by the assertion that
            // fails before it, and the suite that forgets one leaks its clock.
            'jest/no-restricted-jest-methods': [
                'error',
                {
                    useRealTimers:
                        'Delete it; tests/setupAfterEnv.ts restores real timers after every test.',
                },
            ],
        },
    },
);
