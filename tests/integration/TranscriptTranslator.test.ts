/**
 * Tests for the segment-level transcript translation. The property that
 * matters is correspondence: every segment keeps its own start, end, and
 * speaker whatever the model answers, because a translated subtitle file is
 * worthless the moment a line slips against the clock.
 */

import { TranscriptTranslator } from 'src/transcription/llm/TranscriptTranslator';
import { AnswerEnding } from 'src/transcription/answerEnding';
import type { LlmProvider } from 'src/transcription/llm/LlmProvider';
import { LlmIncompleteAnswerError } from 'src/transcription/llm/llmResponse';
import type { AudioRecorderSettings } from 'src/settings/settingsSchema';
import type {
	Transcript,
	TranscriptSegment,
} from 'src/transcription/TranscriptTypes';
import { mergeSettings } from 'src/settings/settingsSerialization';
import { completed } from '../helpers/llmDoubles';
import { at } from '../helpers/assertions';
import { EngineLabel } from 'src/providers/providers';
import { LLM_PROVIDER_IDS } from 'src/constants';

const SETTINGS: AudioRecorderSettings = mergeSettings({
	llmPostProcessTask: 'translate',
	llmTranslateTargetLanguage: 'Spanish',
});

/** A transcript of the given lines, one segment per minute. */
function transcriptOf(
	lines: readonly (string | [string, string])[],
): Transcript {
	return {
		segments: lines.map((line, index): TranscriptSegment => {
			const [text, speaker] = Array.isArray(line)
				? line
				: [line, undefined];
			return {
				start: index * 60,
				end: index * 60 + 59,
				text,
				...(speaker ? { speaker } : {}),
			};
		}),
		speakers: [],
		language: 'en',
	};
}

interface Sut {
	translator: TranscriptTranslator;
	prompts: string[];
	/** What each completed call was accounted at, in call order. */
	billedUsd: (number | null)[];
}

/**
 * A translator over a provider that answers with whatever the script says
 * for each successive call.
 *
 * The provider reports no usage, so every call is accounted at the estimate,
 * which is what makes the recorded figures a readable proxy for the stretch of
 * audio each call was told it covers.
 * @param transcript - The transcript to translate
 * @param answers - One answer per call, in order; an error rejects its call
 * @param maxTokens - Output ceiling, which decides the chunking
 * @returns The translator, the user prompts it sent, and what it was billed
 */
function createSut(
	transcript: Transcript,
	answers: readonly (string | Error)[],
	maxTokens = 32000,
): Sut {
	const prompts: string[] = [];
	const billedUsd: (number | null)[] = [];
	let call = 0;

	const llm: LlmProvider = {
		id: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
		label: EngineLabel.OpenAi,
		complete: (prompt) => {
			prompts.push(prompt.user);
			const answer = answers[Math.min(call, answers.length - 1)] ?? '';
			call++;
			return answer instanceof Error
				? Promise.reject(answer)
				: Promise.resolve(completed(answer));
		},
	};

	return {
		translator: new TranscriptTranslator({
			transcript,
			settings: SETTINGS,
			llm,
			maxTokens,
			costSink: {
				recordLlmCall: (_provider, _step, usd) => {
					billedUsd.push(usd);
				},
			},
		}),
		prompts,
		billedUsd,
	};
}

describe('translating a transcript segment by segment', () => {
	it('puts each translated line back on the segment it came from', async () => {
		const source = transcriptOf(['Hello there', 'How are you']);
		const { translator } = createSut(source, ['0||Hola\n1||Como estas']);

		const { transcript: result } = await translator.translate();

		expect(result.segments).toEqual([
			{ start: 0, end: 59, text: 'Hola' },
			{ start: 60, end: 119, text: 'Como estas' },
		]);
	});

	it('keeps the timings and the speakers whatever the model answers', async () => {
		const source = transcriptOf([
			['Hello there', 'Speaker 1'],
			['How are you', 'Speaker 2'],
		]);
		// The model rewrote the speaker field and reordered the lines
		const { translator } = createSut(source, [
			'1|Hablante 2|Como estas\n0|Hablante 1|Hola',
		]);

		const { transcript: result } = await translator.translate();

		expect(result.segments).toEqual([
			{ start: 0, end: 59, text: 'Hola', speaker: 'Speaker 1' },
			{ start: 60, end: 119, text: 'Como estas', speaker: 'Speaker 2' },
		]);
	});

	it('names the language it translated into', async () => {
		const { translator } = createSut(transcriptOf(['Hello']), ['0||Hola']);

		expect((await translator.translate()).language).toBe('Spanish');
	});

	it('translates into English when no language is configured', async () => {
		const translator = new TranscriptTranslator({
			transcript: transcriptOf(['Hola']),
			settings: mergeSettings({ llmTranslateTargetLanguage: '  ' }),
			llm: {
				id: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
				label: EngineLabel.OpenAi,
				complete: () => Promise.resolve(completed('0||Hello')),
			},
			maxTokens: 32000,
		});

		expect((await translator.translate()).language).toBe('English');
	});

	it('sends the segments as numbered lines with their speakers', async () => {
		const source = transcriptOf([['Hello there', 'Speaker 1'], 'And you']);
		const { translator, prompts } = createSut(source, [
			'0|Speaker 1|Hola\n1||Y tu',
		]);

		await translator.translate();

		expect(at(prompts, 0)).toBe('0|Speaker 1|Hello there\n1||And you');
	});

	it('flattens a segment that spans lines, so one segment is one line', async () => {
		const source = transcriptOf(['Hello\nthere']);
		const { translator, prompts } = createSut(source, ['0||Hola']);

		await translator.translate();

		expect(at(prompts, 0)).toBe('0||Hello there');
	});
});

describe('an answer that does not line up', () => {
	/** Silences the warning the mismatch path writes. */
	function quietWarn(): jest.SpyInstance {
		return jest.spyOn(console, 'warn').mockImplementation(() => {
			// The recovered transcript is the assertion.
		});
	}

	it('asks again when the model dropped a line', async () => {
		const warn = quietWarn();
		const source = transcriptOf(['Hello', 'World']);
		const { translator, prompts } = createSut(source, [
			'0||Hola',
			'0||Hola\n1||Mundo',
		]);

		const { transcript: result } = await translator.translate();

		expect(prompts).toHaveLength(2);
		expect(result.segments.map((s) => s.text)).toEqual(['Hola', 'Mundo']);
		warn.mockRestore();
	});

	it('asks the second time only for the lines still missing', async () => {
		const warn = quietWarn();
		const source = transcriptOf(['Hello', 'World', 'Again']);
		// The second call answers nothing at all: what the first one got has
		// been paid for, and repeating the whole run and taking the newer
		// answer instead threw it away
		const { translator, prompts } = createSut(source, [
			'0||Hola\n1||Mundo',
			'',
		]);

		const { transcript: result } = await translator.translate();

		expect(at(prompts, 1)).toBe('2||Again');
		expect(result.segments.map((s) => s.text)).toEqual([
			'Hola',
			'Mundo',
			'Again',
		]);
		warn.mockRestore();
	});

	it('keeps the original text of a line the model never answered for', async () => {
		const warn = quietWarn();
		const source = transcriptOf(['Hello', 'World']);
		const { translator } = createSut(source, ['0||Hola']);

		const { transcript: result } = await translator.translate();

		// A partly translated transcript with correct timings beats one whose
		// lines have slipped
		expect(result.segments.map((s) => s.text)).toEqual(['Hola', 'World']);
		warn.mockRestore();
	});

	it('drops the spoken language only from the lines it translated', async () => {
		const warn = quietWarn();
		const source: Transcript = {
			segments: [
				{ start: 0, end: 59, text: 'Добрий день', language: 'uk' },
				{ start: 60, end: 119, text: 'Dzień dobry', language: 'pl' },
			],
			speakers: [],
			language: 'pl',
		};
		const { translator } = createSut(source, ['0||Buenos dias']);

		const { transcript: result } = await translator.translate();

		// The translated line is in Spanish now, which the transcript's own
		// language says; the untranslated one is still Polish.
		expect(result.segments.map((s) => s.language)).toEqual([
			undefined,
			'pl',
		]);
		warn.mockRestore();
	});

	it.each([
		{ case: 'a line with no fields', answer: 'Hola' },
		{ case: 'a line numbered with words', answer: 'one||Hola' },
		{ case: 'a preamble the model added', answer: 'Here you go:\n0||Hola' },
	])('ignores $case', async ({ answer }) => {
		const warn = quietWarn();
		const { translator } = createSut(transcriptOf(['Hello']), [answer]);

		const { transcript: result } = await translator.translate();

		expect(at(result.segments, 0).text).toBe(
			answer.includes('0||') ? 'Hola' : 'Hello',
		);
		warn.mockRestore();
	});

	it('ignores a line naming a segment this call did not ask about', async () => {
		const warn = quietWarn();
		const source = transcriptOf(['Hello', 'World']);
		const { translator } = createSut(source, [
			'0||Hola\n1||Mundo\n7||Invented',
		]);

		const { transcript: result } = await translator.translate();

		expect(result.segments).toHaveLength(2);
		warn.mockRestore();
	});

	it('keeps the original for a line the model answered with nothing', async () => {
		const warn = quietWarn();
		const { translator } = createSut(transcriptOf(['Hello']), ['0||']);

		expect(
			at((await translator.translate()).transcript.segments, 0).text,
		).toBe('Hello');
		warn.mockRestore();
	});
});

describe('an answer the model did not finish', () => {
	/** An answer that ended before it was whole. */
	const unfinished = (ending: AnswerEnding): LlmIncompleteAnswerError =>
		new LlmIncompleteAnswerError(`ended: ${ending}`, {}, ending);

	const GAPS = [
		{ name: 'refused', ending: AnswerEnding.Refused },
		{ name: 'broken off', ending: AnswerEnding.Interrupted },
	];

	beforeEach(() => {
		jest.spyOn(console, 'warn').mockImplementation(() => undefined);
	});

	it.each(GAPS)(
		'is asked for once more when it was $name',
		async ({ ending }) => {
			const { translator, prompts } = createSut(
				transcriptOf(['One', 'Two']),
				[unfinished(ending), '0||Uno\n1||Dos'],
			);

			const { transcript: result } = await translator.translate();

			expect(prompts).toHaveLength(2);
			expect(result.segments.map((segment) => segment.text)).toEqual([
				'Uno',
				'Dos',
			]);
		},
	);

	it.each(GAPS)(
		'costs only its own chunk when it was $name twice',
		async ({ ending }) => {
			const long = 'word '.repeat(40).trim();
			const { translator, prompts } = createSut(
				transcriptOf([long, long]),
				['0||Uno', unfinished(ending)],
				120,
			);

			const { transcript: result } = await translator.translate();

			expect(prompts).toHaveLength(3);
			expect(result.segments.map((segment) => segment.text)).toEqual([
				'Uno',
				long,
			]);
			// No notice says why the stretch stayed as it was, so the log does.
			expect(console.warn).toHaveBeenCalledWith(
				expect.stringContaining('A translation call gave no lines.'),
				expect.objectContaining({ message: `ended: ${ending}` }),
			);
		},
	);

	it('says why when the model declined all of it', async () => {
		const declined = unfinished(AnswerEnding.Refused);
		const { translator } = createSut(transcriptOf(['One']), [declined]);

		await expect(translator.translate()).rejects.toBe(declined);
	});

	it('fails at once when it was cut at the output limit', async () => {
		const cut = unfinished(AnswerEnding.OutputLimit);
		const { translator, prompts } = createSut(transcriptOf(['One']), [cut]);

		await expect(translator.translate()).rejects.toBe(cut);
		expect(prompts).toHaveLength(1);
	});
});

describe('a transcript too long for one answer', () => {
	it('splits it into calls that fit the output ceiling', async () => {
		const source = transcriptOf(['Hello', 'World', 'Again']);
		// Tiny ceiling, so every line is its own call
		const { translator, prompts } = createSut(
			source,
			['0||Hola', '1||Mundo', '2||Otra vez'],
			8,
		);

		const { transcript: result } = await translator.translate();

		expect(prompts).toHaveLength(3);
		expect(result.segments.map((s) => s.text)).toEqual([
			'Hola',
			'Mundo',
			'Otra vez',
		]);
	});

	it('numbers a later chunk by its place in the transcript, not in the chunk', async () => {
		const source = transcriptOf(['Hello', 'World']);
		const { translator, prompts } = createSut(
			source,
			['0||Hola', '1||Mundo'],
			8,
		);

		await translator.translate();

		// The second call still says 1, so its answer lands on the second
		// segment rather than overwriting the first
		expect(at(prompts, 1)).toBe('1||World');
	});

	it('sizes each chunk by the audio it covers, not by how far in it reaches', async () => {
		// Both chunks hold one 59-second segment, so both cost the same to
		// translate. Sizing a chunk by the end offset of its last segment
		// instead charged every chunk for the whole recording up to it, and a
		// transcript split four ways was estimated at two and a half times the
		// audio it holds.
		const { translator, billedUsd } = createSut(
			transcriptOf(['Hello', 'World']),
			['0||Hola', '1||Mundo'],
			8,
		);

		await translator.translate();

		expect(billedUsd).toHaveLength(2);
		expect(at(billedUsd, 1)).toBe(at(billedUsd, 0));
	});

	it('sends one call for a transcript that fits', async () => {
		const source = transcriptOf(['Hello', 'World', 'Again']);
		const { translator, prompts } = createSut(source, [
			'0||Hola\n1||Mundo\n2||Otra vez',
		]);

		await translator.translate();

		expect(prompts).toHaveLength(1);
	});

	it('sends nothing for a transcript with no segments', async () => {
		const { translator, prompts } = createSut(transcriptOf([]), ['']);

		expect((await translator.translate()).transcript.segments).toEqual([]);
		expect(prompts).toHaveLength(0);
	});
});
