/**
 * Lints pieces of code under the project's config and says how often each
 * breaks its rule, for tests/unit/localLintRules.test.ts: the config is an ES
 * module, which jest cannot load.
 *
 * Reads a JSON list of `{ rule, file, code }` on standard input, `file` being
 * the path the code is linted as, and writes the list of counts.
 *
 * Usage: node scripts/lint-samples.mjs < samples.json
 */

import { text } from 'node:stream/consumers';
import { untypedEslint } from './untyped-eslint.mjs';

const samples = JSON.parse(await text(process.stdin));
const eslint = untypedEslint(samples.map(({ rule }) => rule));
const counts = [];
for (const { rule, file, code } of samples) {
	const [result] = await eslint.lintText(code, { filePath: file });
	const fatal = result?.messages.find((message) => message.fatal);
	if (!result || fatal) {
		throw new Error(`${file}: ${fatal?.message ?? 'not linted'}\n${code}`);
	}
	counts.push(
		result.messages.filter((message) => message.ruleId === rule).length,
	);
}
process.stdout.write(JSON.stringify(counts));
