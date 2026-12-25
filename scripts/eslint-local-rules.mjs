/**
 * The lint rules of this project's own, used by eslint.config.mjs as the
 * `local` plugin. What a rule here refuses once got into the code and cost
 * something; its description says what. tests/unit/localLintRules.test.ts holds
 * each to a sample it has to refuse.
 */

// Non-ASCII typography characters that must never appear in source: em/en
// dashes, curly quotes, arrows, multiplication sign, approximation sign, and
// the horizontal ellipsis. The codebase (comments and user-facing strings
// alike) uses their plain ASCII equivalents instead.
const NON_ASCII_TYPOGRAPHY = /[–—‘’“”…←→↔×≈]/;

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

/**
 * A rule that refuses a shape of code, given as an ESLint selector. Each is a
 * rule of its own rather than one more option of `no-restricted-syntax`, whose
 * options an entry for one file replaces wholesale, so a module that owns a
 * shape can be let off that shape alone.
 */
function forbidSyntax({ selector, description, message }) {
	return {
		meta: {
			type: 'problem',
			docs: { description },
			schema: [],
			messages: { forbidden: message },
		},
		create(context) {
			return {
				[selector](node) {
					context.report({ node, messageId: 'forbidden' });
				},
			};
		},
	};
}

/** A function declared under a name, in any of the ways there are. */
const declares = (name) =>
	`:matches(FunctionDeclaration, VariableDeclarator[init.type=/^(ArrowFunctionExpression|FunctionExpression)$/])[id.name="${name}"]`;

/** A value written out where it stands: a string, or one built from strings. */
const WRITTEN_OUT = ':matches(Literal, TemplateLiteral, BinaryExpression)';

/** A call that answers with the label of an option of a run. */
const OPTION_LABEL = '/^(optionLabel|runOptionName)$/';

/** An `await tick()` or `await drainPromises()` standing as a statement. */
const YIELD =
	'ExpressionStatement[expression.type="AwaitExpression"][expression.argument.callee.name=/^(tick|drainPromises)$/]';

/**
 * A loop whose number of turns is settled before it starts. A `while` waits for
 * a condition instead.
 */
const COUNTED_LOOP = ':matches(ForStatement, ForOfStatement)';

/** The elements Obsidian adds to the DOM that a suite once wrote by hand. */
const DOM_EXTENSION = '/^(createEl|createDiv|setText)$/';

/** What wraps an expression without changing which value it is. */
const WRAPPERS = new Set([
	'AwaitExpression',
	'ChainExpression',
	'TSAsExpression',
	'TSNonNullExpression',
]);

/**
 * Whether a value came from a lookup of any vault item: the call itself, or a
 * variable it was put in, by way of any others.
 * @param node - The value
 * @param sourceCode - The file it stands in
 * @param seen - The variables followed so far, so that one written from itself
 *   is not followed forever
 */
function fromAbstractLookup(node, sourceCode, seen = new Set()) {
	let value = node;
	while (WRAPPERS.has(value.type)) {
		value = value.expression ?? value.argument;
	}

	if (value.type === 'CallExpression') {
		return value.callee.property?.name === 'getAbstractFileByPath';
	}
	if (value.type !== 'Identifier') {
		return false;
	}

	let scope = sourceCode.getScope(value);
	while (scope && !scope.set.has(value.name)) {
		scope = scope.upper;
	}

	const variable = scope?.set.get(value.name);
	if (!variable || seen.has(variable)) {
		return false;
	}
	seen.add(variable);

	return variable.references.some(
		({ writeExpr }) =>
			writeExpr && fromAbstractLookup(writeExpr, sourceCode, seen),
	);
}

/** The `local` plugin. */
export const localRules = {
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
		'no-control-characters': {
			meta: {
				type: 'problem',
				docs: {
					description:
						'Disallow control characters other than tab and line ends: git takes a file holding one for binary, so its changes reach review without a diff.',
				},
				schema: [],
				messages: {
					control:
						'Control character U+{{code}}: git shows a file holding one as binary. Write it as an escape.',
				},
			},
			create(context) {
				const { sourceCode } = context;
				return {
					Program() {
						for (const match of sourceCode.text.matchAll(
							// eslint-disable-next-line no-control-regex -- finding control characters is what this rule does
							/[\x00-\x08\x0b\x0c\x0e-\x1f]/g,
						)) {
							context.report({
								loc: sourceCode.getLocFromIndex(match.index),
								messageId: 'control',
								data: {
									code: match[0]
										.charCodeAt(0)
										.toString(16)
										.padStart(4, '0'),
								},
							});
						}
					},
				};
			},
		},
		'no-stranded-doc-comment': {
			meta: {
				type: 'problem',
				docs: {
					description:
						'Disallow a doc comment above another one with nothing between them: a declaration put between a comment and what it documented leaves the first describing its new neighbour.',
				},
				schema: [],
				messages: {
					stranded:
						'This doc comment sits on top of another one, so it describes nothing. Move it to what it was written for, or delete it.',
				},
			},
			create(context) {
				const { sourceCode } = context;
				const isDoc = (comment) =>
					comment?.type === 'Block' && comment.value.startsWith('*');

				return {
					Program() {
						const comments = sourceCode.getAllComments();

						comments.forEach((comment, index) => {
							const next = comments[index + 1];
							if (
								isDoc(comment) &&
								isDoc(next) &&
								// The first comment of a file documents the
								// module when a blank line sets it apart.
								(index > 0 ||
									next.loc.start.line ===
										comment.loc.end.line + 1) &&
								sourceCode.text
									.slice(comment.range[1], next.range[0])
									.trim() === ''
							) {
								context.report({
									loc: comment.loc,
									messageId: 'stranded',
								});
							}
						});
					},
				};
			},
		},
		'no-abstract-file-as-file': {
			meta: {
				type: 'problem',
				docs: {
					description:
						'Disallow narrowing getAbstractFileByPath() to a TFile: getFileByPath() looks up a file.',
				},
				schema: [],
				messages: {
					narrowed:
						'Look a file up with getFileByPath(). Only a lookup that may meet a folder asks for an abstract file.',
				},
			},
			create(context) {
				return {
					'BinaryExpression[operator="instanceof"][right.name="TFile"]'(
						node,
					) {
						if (fromAbstractLookup(node.left, context.sourceCode)) {
							context.report({ node, messageId: 'narrowed' });
						}
					},
				};
			},
		},
		'use-is-record': forbidSyntax({
			// Every inline copy compares a typeof result with the object type
			// name, whatever stands around it, so that comparison is refused.
			selector: `BinaryExpression[operator=/^[!=]==?$/]:has(> UnaryExpression[operator="typeof"]):has(> Literal[value="object"]), ${declares('isRecord')}`,
			description:
				'Disallow checking for an object outside utils/objects: the copies disagreed on arrays.',
			message:
				'Narrow a value to an object with isRecord() from utils/objects.',
		}),
		'use-map-words': forbidSyntax({
			selector: declares('mapWords'),
			description:
				'Disallow a second mapWords: every engine maps its word list through the one in transcription/providers/responseUtils.',
			message:
				'Import mapWords() from transcription/providers/responseUtils.',
		}),
		'use-writes-template-note': forbidSyntax({
			selector:
				'BinaryExpression[operator=/^[!=]==?$/]:has(> :matches(Identifier[name="llmPostProcessTask"], MemberExpression[property.name="llmPostProcessTask"], ChainExpression[expression.property.name="llmPostProcessTask"])):has(> MemberExpression[object.name="LlmTask"][property.name="Template"])',
			description:
				'Disallow asking whether a run writes a template note anywhere but in transcription/llmPostProcess.',
			message:
				'Ask writesTemplateNote() from transcription/llmPostProcess.',
		}),
		'use-runs-post-processing': forbidSyntax({
			selector: ['transcriptionEnabled', 'llmPostProcessEnabled']
				.map((name) => `:has(Identifier[name="${name}"])`)
				.reduce(
					(selector, has) => selector + has,
					'LogicalExpression[operator="&&"]',
				),
			description:
				'Disallow asking whether post-processing runs anywhere but in transcription/llmPostProcess.',
			message:
				'Ask runsPostProcessing() from transcription/llmPostProcess.',
		}),
		'no-route-reason-text': forbidSyntax({
			selector: `CallExpression[callee.name="routeReasonText"], ${declares('routeReasonText')}`,
			description:
				'Disallow wording why a template applies outside templates/templateRouting.',
			message:
				'templates/templateRouting words the reason a template applies; show the sentence it gives.',
		}),
		'use-profile-kind': forbidSyntax({
			selector:
				'CallExpression[callee.object.name="PROFILE_KINDS"][callee.property.name="find"]',
			description:
				'Disallow looking a profile kind up by hand outside settings/profileKinds.',
			message:
				'Take the kind from profileKind() in settings/profileKinds.',
		}),
		'use-is-note-backed': forbidSyntax({
			// Fourteen readers once asked this each for themselves, and two
			// flows that grow a profile drifted apart under it.
			selector:
				'BinaryExpression[operator=/^[!=]==?$/]:has(> :matches(MemberExpression[property.name="sourcePath"], ChainExpression[expression.property.name="sourcePath"])):has(> Identifier[name="undefined"])',
			description:
				'Disallow comparing sourcePath with undefined outside settings/profiles.',
			message:
				'Ask isNoteBacked() from settings/profiles whether a profile is kept in a note.',
		}),
		'use-new-profile-entries': forbidSyntax({
			// A roster once answered "which names are new" in three places, so
			// the count reported and the write made could disagree.
			selector:
				'CallExpression[callee.property.name="slice"] > MemberExpression.arguments:first-child[object.name="current"][property.name="length"]',
			description:
				'Disallow slicing a merge at the current length outside settings/profileResolution.',
			message:
				'Take the new entries from newParticipantNames() or newDictionaryTerms() in settings/profileResolution.',
		}),
		'no-hand-written-option-help': forbidSyntax({
			// The settings, the dialog and the preset form once each wrote
			// their own sentence under an option's name, and they drifted.
			selector: [
				`ObjectExpression:has(> Property[key.name="name"][value.callee.name=${OPTION_LABEL}]) > Property[key.name="desc"] > ${WRITTEN_OUT}.value`,
				`CallExpression[callee.name=${OPTION_LABEL}] + ${WRITTEN_OUT}`,
			].join(', '),
			description:
				'Disallow a sentence written by hand on a row named for an option of a run.',
			message:
				"Take the sentence of an option's row from optionHelp() in transcription/runOptionHelp, or from a profile's text.",
		}),
		'no-hand-written-none-label': forbidSyntax({
			selector: [
				'Property[key.name="label"] >',
				'CallExpression[callee.property.name="addOption"][arguments.0.value=""] >',
			]
				.flatMap((parent) => [
					`${parent} Literal[value=/^None\\b/]`,
					`${parent} TemplateLiteral[quasis.0.value.raw=/^None\\b/]`,
				])
				.join(', '),
			description:
				'Disallow labelling None for a kind of profile outside settings/profileKinds.',
			message:
				'Offer None under the label its kind declares in settings/profileKinds.',
		}),
		'no-counted-wait': forbidSyntax({
			// A wait that counts turns holds only for the number of awaits the
			// code under test has today: one more there and the assertion runs
			// too early, or a test that nothing happened stops noticing.
			selector: [
				'ExpressionStatement > AwaitExpression > CallExpression[callee.object.name="Promise"][callee.property.name="resolve"][arguments.length=0]',
				`${YIELD} + ${YIELD}`,
				`${COUNTED_LOOP} > ${YIELD}`,
				`${COUNTED_LOOP} > BlockStatement > ${YIELD}`,
			].join(', '),
			description:
				'Disallow waiting for a number of awaits of the code under test.',
			message:
				'This waits for as many awaits as the code under test has today. Await its promise, waitFor() a condition, or call drainPromises() once (tests/helpers/async).',
		}),
		'no-untyped-require-mock': forbidSyntax({
			// Without the type the module is `any`, and jest.mocked() around
			// it takes a stub that answers what the real function never would.
			selector:
				'CallExpression[callee.object.name="jest"][callee.property.name="requireMock"]:not([typeArguments])',
			description:
				'Disallow jest.requireMock() without the type of the module.',
			message:
				"Name the module: jest.requireMock<typeof import('...')>('...').",
		}),
		'no-should-template-title': forbidSyntax({
			// jest/valid-title reads a title only when nothing is put into it.
			selector:
				'CallExpression:matches([callee.name=/^(it|test)$/], [callee.callee.object.name=/^(it|test)$/]) > TemplateLiteral.arguments:first-child[quasis.0.value.raw=/^\\s*should\\b/]',
			description:
				'Disallow a test title starting with "should" that has a value put into it.',
			message:
				'Name a test after what the code does, in the third person: "returns X", not "should return X".',
		}),
		'no-test-css-selector': forbidSyntax({
			selector:
				'Literal[value=/^\\.aar-/], TemplateElement:first-child[value.raw=/^\\.aar-/]',
			description: 'Disallow CSS classes of the plugin in test bodies.',
			message: 'Name the selector in tests/helpers/selectors.ts.',
		}),
		'no-hand-rolled-dom-extension': forbidSyntax({
			// Obsidian extends HTMLElement at runtime, and a suite that
			// reproduces a corner of that gets a subtly different one: a `cls`
			// that takes no array, a `createEl` that appends before it fills.
			selector: [
				`AssignmentExpression[left.property.name=${DOM_EXTENSION}][right.type=/Function/]`,
				`AssignmentExpression[left.property.value=${DOM_EXTENSION}]`,
				`VariableDeclarator[id.name=${DOM_EXTENSION}][init.type=/Function/]`,
			].join(', '),
			description:
				'Disallow writing the DOM methods Obsidian adds to elements in a suite.',
			message:
				'Extend elements through addObsidianDomExtensions in tests/mocks/domExtensions.ts.',
		}),
		'no-shadowed-obsidian-mock': forbidSyntax({
			// A partial inline double silently no-ops whatever it leaves out,
			// which is how a Setting that rendered nothing kept a whole
			// dialog's tests passing.
			selector:
				'CallExpression[callee.object.name="jest"][callee.property.name=/^(mock|doMock|setMock|unstable_mockModule)$/][arguments.0.value="obsidian"]:not(:has(Literal[value=/mocks\\/modules\\//]))',
			description:
				'Disallow replacing the shared Obsidian mock with an inline one.',
			message:
				'Extend tests/mocks/obsidian.ts, or spread it the way tests/mocks/modules/obsidianWithCapturingSetting.ts does.',
		}),
	},
};
