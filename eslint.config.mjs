import eslint from '@eslint/js';
import tseslint from 'typescript-eslint';
import obsidianmd from 'eslint-plugin-obsidianmd';
import prettier from 'eslint-plugin-prettier';
import eslintConfigPrettier from 'eslint-config-prettier';
import globals from 'globals';
import jest from 'eslint-plugin-jest';

// Non-ASCII typography characters that must never appear in source: em/en
// dashes, curly quotes, arrows, multiplication sign, approximation sign, and
// the horizontal ellipsis. The codebase (comments and user-facing strings
// alike) uses their plain ASCII equivalents instead.
const NON_ASCII_TYPOGRAPHY = /[–—‘’“”…←→↔×≈]/;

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

/**
 * A rule that refuses one member of one Obsidian class, read as a property or
 * taken by destructuring, for members a single module of the plugin owns.
 */
function forbidMember({ type, member, description, message }) {
    return {
        meta: {
            type: 'problem',
            docs: { description },
            schema: [],
            messages: { forbidden: message },
        },
        create(context) {
            const services = context.sourceCode.parserServices;
            if (!services?.program) {
                return {};
            }
            const isOwner = (node) => {
                const found = services.getTypeAtLocation(node);
                return (found.isUnion() ? found.types : [found]).some(
                    (part) => part.getSymbol()?.getName() === type,
                );
            };
            const isMember = (node, computed) =>
                !computed && node.type === 'Identifier' && node.name === member;
            return {
                MemberExpression(node) {
                    if (
                        isMember(node.property, node.computed) &&
                        isOwner(node.object)
                    ) {
                        context.report({ node, messageId: 'forbidden' });
                    }
                },
                ObjectPattern(node) {
                    const taken = node.properties.some(
                        (property) =>
                            property.type === 'Property' &&
                            isMember(property.key, property.computed),
                    );
                    if (taken && isOwner(node)) {
                        context.report({ node, messageId: 'forbidden' });
                    }
                },
            };
        },
    };
}

// Local plugin: ban banner/divider comments (a run of three or more dashes).
// It inspects comment tokens only, so dashes inside string literals (e.g. a
// multipart boundary or YAML front-matter in a test fixture) are never flagged.
const localRules = {
    rules: {
        'no-markdown-view-editor': forbidMember({
            type: 'MarkdownView',
            member: 'editor',
            description:
                'Disallow reading MarkdownView.editor outside utils/noteViews: in Reading view that editor is hidden, and a write to it never reaches the note and raises no error.',
            message:
                'MarkdownView.editor also exists in Reading view, where a write to it is silently lost. Take the editor from findNoteEditor(), activeNote() or editorOf() in utils/noteViews, and write through the vault when they return none.',
        }),
        'no-direct-trash-file': forbidMember({
            type: 'FileManager',
            member: 'trashFile',
            description:
                'Disallow FileManager.trashFile outside obsidian/trash: it resolves to false for a file that stayed, which a caller that only awaits it takes for a delete.',
            message:
                'FileManager.trashFile resolves to false when the file could not be moved to the trash. Use moveToTrash() in obsidian/trash, which throws for a file that stayed.',
        }),
        'no-non-ascii-typography': {
            meta: {
                type: 'problem',
                docs: {
                    description:
                        'Disallow non-ASCII typography (em/en dashes, curly quotes, arrows) anywhere in source; use plain ASCII equivalents.',
                },
                schema: [],
                messages: {
                    nonAscii:
                        'Non-ASCII typography character "{{char}}"; use its plain ASCII equivalent (e.g. "-", "\'", "->", "x", "~").',
                },
            },
            create(context) {
                return {
                    Program() {
                        const text = context.sourceCode.text;
                        const pattern = new RegExp(
                            NON_ASCII_TYPOGRAPHY.source,
                            'g',
                        );
                        for (const match of text.matchAll(pattern)) {
                            context.report({
                                loc: {
                                    start: context.sourceCode.getLocFromIndex(
                                        match.index,
                                    ),
                                    end: context.sourceCode.getLocFromIndex(
                                        match.index + 1,
                                    ),
                                },
                                messageId: 'nonAscii',
                                data: { char: match[0] },
                            });
                        }
                    },
                };
            },
        },
        'no-dashes-in-comments': {
            meta: {
                type: 'problem',
                docs: {
                    description:
                        'Disallow a run of three or more dashes in comments (banner/divider comments).',
                },
                schema: [],
                messages: {
                    dashes: 'Avoid "---" or longer dash runs in comments; use a plain descriptive comment instead.',
                },
            },
            create(context) {
                return {
                    Program() {
                        for (const comment of context.sourceCode.getAllComments()) {
                            if (/-{3,}/.test(comment.value)) {
                                context.report({
                                    loc: comment.loc,
                                    messageId: 'dashes',
                                });
                            }
                        }
                    },
                };
            },
        },
    },
};

/** An `await tick()` or `await drainPromises()` standing as a statement. */
const YIELD =
    'ExpressionStatement[expression.type="AwaitExpression"][expression.argument.callee.name=/^(tick|drainPromises)$/]';

/**
 * A wait that counts turns holds only for the number of awaits the code under
 * test has today: one more there and the assertion runs too early, or a test
 * that nothing happened stops noticing that it does.
 */
const COUNTED_WAITS = [
    {
        selector:
            'ExpressionStatement > AwaitExpression > CallExpression[callee.object.name="Promise"][callee.property.name="resolve"][arguments.length=0]',
        message:
            'This waits for one await of the code under test. Await its promise, waitFor() a condition, or drainPromises() from tests/helpers/async.',
    },
    {
        selector: `${YIELD} + ${YIELD}, ForStatement > BlockStatement > ${YIELD}`,
        message:
            'Yielding a number of turns guesses how many the code under test takes. Await its promise or waitFor() a condition.',
    },
];

const SOURCE_FILES = 'src/**/*.ts';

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
                __AUDIO_ENGINE_SOURCE__: 'readonly',
                __AUDIO_ENGINE_GLOBAL__: 'readonly',
            },
            parserOptions: {
                project: './tsconfig.eslint.json',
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
        // Ban banner/divider comments in plugin source. Scoped to src/ so the
        // pre-existing banner comments in some test files do not have to be
        // cleaned up in the same change; production code stays free of them.
        files: ['src/**/*.ts'],
        plugins: { local: localRules },
        rules: {
            'local/no-dashes-in-comments': 'error',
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
        // in comments and user-facing strings alike.
        files: ['src/**/*.ts', 'tests/**/*.ts'],
        plugins: { local: localRules },
        rules: {
            'local/no-non-ascii-typography': 'error',
        },
    },
    eslintConfigPrettier,

    {
        ignores: [
            'dist/**',
            'coverage/**',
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
        plugins: { jest },
        languageOptions: {
            globals: globals.jest,
        },
        rules: {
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
            'no-restricted-syntax': ['error', ...COUNTED_WAITS],
            // Awaiting is the difference between asserting and hoping.
            'jest/no-conditional-in-test': 'off',
            'jest/prefer-to-be': 'error',
            'jest/prefer-to-contain': 'error',
            'jest/prefer-to-have-length': 'error',
            // `as jest.Mock` erases the type of the function it is written on, so
            // a stub answering what the real one never would compiles.
            // jest.mocked() keeps the type and refuses such an answer.
            'jest/prefer-jest-mocked': 'error',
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
);
