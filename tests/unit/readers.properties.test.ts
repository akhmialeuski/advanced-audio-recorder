/**
 * Properties of the readers of what a vendor or a model answered. They declare
 * no error: a body they cannot read gives less, and never throws.
 */

import * as fc from 'fast-check';
import { parseJsonAnswer } from 'src/transcription/llm/jsonAnswer';
import { mapAssemblyAiResponse } from 'src/transcription/providers/assemblyAiResponse';
import { mapDeepgramResponse } from 'src/transcription/providers/deepgramResponse';
import { mapWhisperResponse } from 'src/transcription/providers/whisperResponse';
import { expectForAll } from '../helpers/property';

/** Text that keeps running into fences and brackets. */
const markedText = fc
	.array(
		fc.oneof(
			fc.string(),
			fc.constantFrom('```', '```json\n', '[', ']', '{', '}', '"', '[1]'),
		),
	)
	.map((parts) => parts.join(''));

/** What a reader gets back out of a value that went through JSON. */
function throughJson(value: unknown): unknown {
	return JSON.parse(JSON.stringify(value)) as unknown;
}

describe('the reader of a JSON answer', () => {
	it('gives a value of the kind asked for, or nothing, for any text', () => {
		expectForAll(markedText, (answer) => {
			expect(Array.isArray(parseJsonAnswer(answer, 'array') ?? [])).toBe(
				true,
			);
			expect(Array.isArray(parseJsonAnswer(answer, 'object') ?? {})).toBe(
				false,
			);
		});
	});

	it.each([
		{ wrapping: 'nothing', wrap: (json: string) => json },
		{
			wrapping: 'a sentence',
			wrap: (json: string) => `Here it is:\n${json}\nDone.`,
		},
		{
			wrapping: 'a code fence',
			wrap: (json: string) => `Here:\n\`\`\`json\n${json}\n\`\`\``,
		},
	])('gives back the whole value wrapped in $wrapping', ({ wrap }) => {
		const value = fc.oneof(markedText, fc.jsonValue({ maxDepth: 2 }));

		expectForAll(fc.array(value), (list) => {
			expect(
				parseJsonAnswer(wrap(JSON.stringify(list)), 'array'),
			).toEqual(throughJson(list));
		});
		expectForAll(fc.dictionary(fc.string(), value), (record) => {
			expect(
				parseJsonAnswer(wrap(JSON.stringify(record)), 'object'),
			).toEqual(throughJson(record));
		});
	});
});

describe('the engine response mappers', () => {
	const junk = fc.jsonValue({ maxDepth: 2 });
	const orJunk = <T>(value: fc.Arbitrary<T>): fc.Arbitrary<unknown> =>
		fc.oneof({ weight: 4, arbitrary: value }, junk);

	const timed = {
		start: orJunk(fc.double()),
		end: orJunk(fc.double()),
		speaker: orJunk(fc.oneof(fc.nat(3), fc.constantFrom('A', ''))),
	};

	const word = fc.record(
		{ ...timed, word: orJunk(fc.string()), text: orJunk(fc.string()) },
		{ requiredKeys: [] },
	);
	const entry = fc.record(
		{
			...timed,
			text: orJunk(fc.string()),
			transcript: orJunk(fc.string()),
			words: orJunk(fc.array(orJunk(word), { maxLength: 4 })),
		},
		{ requiredKeys: [] },
	);

	const entries = orJunk(fc.array(orJunk(entry), { maxLength: 4 }));

	it.each([
		{
			engine: 'Whisper',
			read: (list: unknown, rest: unknown) =>
				mapWhisperResponse({
					segments: list,
					speaker_segments: rest,
					duration: rest,
					text: rest,
				}),
		},
		{
			engine: 'Deepgram with utterances',
			read: (list: unknown, rest: unknown) =>
				mapDeepgramResponse(
					{ metadata: rest, results: { utterances: list } },
					true,
				),
		},
		{
			engine: 'Deepgram without utterances',
			read: (list: unknown, rest: unknown) =>
				mapDeepgramResponse(
					{
						results: {
							channels: [
								{
									alternatives: [
										{ words: list, transcript: rest },
									],
								},
							],
						},
					},
					true,
				),
		},
		{
			engine: 'AssemblyAI',
			read: (list: unknown, rest: unknown) =>
				mapAssemblyAiResponse(rest, { sentences: list }, true),
		},
	])('$engine: only lines with text and a finite time', ({ read }) => {
		expectForAll(fc.tuple(entries, junk), ([list, rest]) => {
			for (const { text, start, end } of read(list, rest).segments) {
				expect(text.trim()).not.toBe('');
				expect(Number.isFinite(start)).toBe(true);
				expect(Number.isFinite(end)).toBe(true);
			}
		});
	});
});
