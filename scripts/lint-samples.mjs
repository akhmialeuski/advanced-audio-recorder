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

import { existsSync } from 'node:fs';
import { text } from 'node:stream/consumers';
import { rulesEslint } from './rules-eslint.mjs';

const samples = JSON.parse(await text(process.stdin));
const eslint = rulesEslint(
	samples.map(({ rule }) => rule),
	{},
	{
		// The rules on a member of an Obsidian class ask for its type. A sample
		// that stands where there is no file belongs to no project of its own.
		projectService: {
			allowDefaultProject: [
				...new Set(samples.map(({ file }) => file)),
			].filter((file) => !existsSync(file)),
		},
	},
);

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
