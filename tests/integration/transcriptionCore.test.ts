/**
 * Tests for the smaller pure transcription helpers: chunk planning,
 * Whisper/LLM response mapping, prompt building, file paths, and
 * provider-factory validation.
 */

import {
	planChunks,
	secondsWithinRequestBytes,
} from 'src/transcription/audioChunks';
import { at, defined } from '../helpers/assertions';
import { mapWhisperResponse } from 'src/transcription/providers/whisperResponse';
import { mapWhisperCppJson } from 'src/transcription/providers/LocalWhisperProvider';
import {
	extractAnthropicText,
	extractOpenAiText,
} from 'src/transcription/llm/llmResponse';
import { buildPostProcessPrompt } from 'src/transcription/llmPostProcess';
import { buildTranscriptFilePath } from 'src/transcription/transcriptOutput';
import {
	createLlmProvider,
	createTranscriptionProvider,
	parseArgs,
	ProviderConfigError,
} from 'src/transcription/factories';
import { mergeSettings } from 'src/settings/settingsSerialization';
import {
	TRANSCRIBE_BYTES_PER_SEC,
	DEFAULT_LLM_CLEANUP_PROMPT,
	DEFAULT_LLM_SUMMARY_PROMPT,
	LLM_PROVIDER_IDS,
	TRANSCRIPTION_PROVIDER_IDS,
} from 'src/constants';
import { WAV_HEADER_SIZE } from 'src/audio/WavEncoder';

describe('secondsWithinRequestBytes', () => {
	it('leaves room for the WAV header each part carries', () => {
		// 10 s of PCM plus the 44-byte header is over a 10 s budget, so the
		// longest part that still fits the request is 9 s.
		expect(secondsWithinRequestBytes(10 * TRANSCRIBE_BYTES_PER_SEC)).toBe(
			9,
		);
	});

	it('never goes below a single second', () => {
		expect(secondsWithinRequestBytes(WAV_HEADER_SIZE)).toBe(1);
	});
});

describe('planChunks', () => {
	it('returns nothing for non-positive duration', () => {
		expect(planChunks(0, 30)).toEqual([]);
		expect(planChunks(Number.NaN, 30)).toEqual([]);
	});

	it('returns one chunk when the file fits', () => {
		const plans = planChunks(60, 100);
		expect(plans).toEqual([{ index: 0, startSeconds: 0, endSeconds: 60 }]);
	});

	it('returns one chunk for a recording of exactly the limit', () => {
		expect(planChunks(900, 900)).toEqual([
			{ index: 0, startSeconds: 0, endSeconds: 900 },
		]);
	});

	// A greedy walk answered 901 s with a 900 s part and a 1 s part: a second
	// request, its instruction tokens paid in full, for a second of audio.
	it('divides a recording just past the limit into equal parts', () => {
		const plans = planChunks(901, 900);

		expect(plans).toHaveLength(2);
		expect(at(plans, 0).endSeconds).toBeCloseTo(450.5);
		expect(at(plans, 1).startSeconds).toBeCloseTo(450.5);
		expect(at(plans, 1).endSeconds).toBe(901);
	});

	it('covers the whole recording with parts that tile', () => {
		const plans = planChunks(25, 9);

		expect(at(plans, 0).startSeconds).toBe(0);
		expect(at(plans, plans.length - 1).endSeconds).toBe(25);
		for (let i = 1; i < plans.length; i++) {
			expect(at(plans, i).startSeconds).toBe(at(plans, i - 1).endSeconds);
		}
	});

	it('keeps every part within the byte limit once the WAV header is added', () => {
		const maxBytes = 10 * TRANSCRIBE_BYTES_PER_SEC;
		const plans = planChunks(25, secondsWithinRequestBytes(maxBytes));

		for (const plan of plans) {
			const pcmBytes =
				(plan.endSeconds - plan.startSeconds) *
				TRANSCRIBE_BYTES_PER_SEC;
			expect(pcmBytes + WAV_HEADER_SIZE).toBeLessThanOrEqual(maxBytes);
		}
	});
});

describe('mapWhisperResponse', () => {
	it('maps verbose_json segments with speaker and words', () => {
		const result = mapWhisperResponse({
			language: 'en',
			segments: [
				{
					start: 0,
					end: 1.5,
					text: ' Hello ',
					speaker: 'SPEAKER_00',
					words: [{ word: 'Hello', start: 0, end: 1 }],
				},
				{ start: 1.5, end: 2, text: '' },
			],
		});
		expect(result.language).toBe('en');
		expect(result.segments).toHaveLength(1);
		expect(at(result.segments, 0).text).toBe('Hello');
		expect(at(result.segments, 0).speaker).toBe('SPEAKER_00');
		expect(at(defined(at(result.segments, 0).words), 0).text).toBe('Hello');
	});

	it('falls back to the flat text when no segments are present', () => {
		const result = mapWhisperResponse({ text: 'just text' });
		expect(result.segments).toEqual([
			{ start: 0, end: 0, text: 'just text' },
		]);
	});

	it('tolerates malformed bodies', () => {
		expect(mapWhisperResponse(null).segments).toEqual([]);
		expect(mapWhisperResponse('nope').segments).toEqual([]);
	});
});

describe('mapWhisperCppJson', () => {
	it('maps transcription items with millisecond offsets to seconds', () => {
		const result = mapWhisperCppJson({
			transcription: [
				{ offsets: { from: 0, to: 1500 }, text: ' Hi ' },
				{ offsets: { from: 1500, to: 3000 }, text: '' },
			],
		});
		expect(result.segments).toEqual([{ start: 0, end: 1.5, text: 'Hi' }]);
	});
});

describe('LLM response extractors', () => {
	// A provider that changes its envelope, an error body returned with a 200,
	// or a truncated response all arrive here as something other than the
	// happy shape. Every one of them must read as "no text", never as a crash
	// in the middle of a paid run.
	it.each([
		{
			name: 'a chat completion',
			body: { choices: [{ message: { content: ' hi ' } }] },
			expected: 'hi',
		},
		{ name: 'no choices at all', body: { choices: [] }, expected: '' },
		{
			name: 'choices that are not an array',
			body: { choices: {} },
			expected: '',
		},
		{
			name: 'a choice with no message',
			body: { choices: [{}] },
			expected: '',
		},
		{
			name: 'a message with no content',
			body: { choices: [{ message: {} }] },
			expected: '',
		},
		{
			name: 'content that is not a string',
			body: { choices: [{ message: { content: 42 } }] },
			expected: '',
		},
		{
			name: 'a list of chunks, without the reasoning',
			body: {
				choices: [
					{
						message: {
							content: [
								{
									type: 'thinking',
									thinking: [{ type: 'text', text: 'hm' }],
								},
								{ type: 'text', text: ' a' },
								null,
								{ type: 'text', text: 7 },
								{ type: 'text', text: 'b ' },
							],
						},
					},
				],
			},
			expected: 'ab',
		},
		{ name: 'a body that is not an object', body: 'oops', expected: '' },
		{ name: 'a null body', body: null, expected: '' },
	])('reads $name as "$expected" (OpenAI)', ({ body, expected }) => {
		expect(extractOpenAiText(body)).toBe(expected);
	});

	it.each([
		{
			name: 'text blocks, joined',
			body: {
				content: [
					{ type: 'text', text: 'a' },
					{ type: 'thinking', text: 'ignored' },
					{ type: 'text', text: 'b' },
				],
			},
			expected: 'ab',
		},
		{
			name: 'a single block with surrounding space',
			body: { content: [{ type: 'text', text: '  hi  ' }] },
			expected: 'hi',
		},
		{ name: 'an empty content array', body: { content: [] }, expected: '' },
		{
			name: 'content that is not an array',
			body: { content: 'hi' },
			expected: '',
		},
		{
			name: 'a block that is not an object',
			body: { content: ['hi'] },
			expected: '',
		},
		{
			name: 'a text block whose text is not a string',
			body: { content: [{ type: 'text', text: 42 }] },
			expected: '',
		},
		{ name: 'a body that is not an object', body: 7, expected: '' },
	])('reads $name as "$expected" (Anthropic)', ({ body, expected }) => {
		expect(extractAnthropicText(body)).toBe(expected);
	});
});

describe('buildPostProcessPrompt', () => {
	it('builds a cleanup prompt that preserves content and language', () => {
		const prompt = buildPostProcessPrompt('raw text', {
			task: 'cleanup',
			language: 'ru',
		});
		expect(prompt.user).toBe('raw text');
		expect(prompt.system.toLowerCase()).toContain('punctuation');
		expect(prompt.system).toContain('ru');
	});

	it('keeps each line in its own language when the segments switch language', () => {
		// Naming one language told the model to bring the lines in the other
		// one over into it, so a mixed transcript names all of them instead.
		const prompt = buildPostProcessPrompt('raw text', {
			task: 'cleanup',
			language: 'pl',
			segmentLanguages: ['uk', 'pl'],
		});
		expect(prompt.system).toContain(
			'The transcript mixes uk, pl. Keep every line in the language it is written in',
		);
		expect(prompt.system).not.toContain('respond in that same language');
	});

	it('names the one language when every segment is in it', () => {
		const prompt = buildPostProcessPrompt('raw text', {
			task: 'cleanup',
			language: 'pl',
			segmentLanguages: ['pl'],
		});
		expect(prompt.system).toContain(
			'The transcript language is pl; respond in that same language.',
		);
	});

	it('names the target language in the translation prompt', () => {
		const prompt = buildPostProcessPrompt('0||Hello', {
			task: 'translate',
			targetLanguage: 'Spanish',
		});
		expect(prompt.user).toBe('0||Hello');
		expect(prompt.system).toContain('Spanish');
		// The wire format is what keeps a translated line on its own segment,
		// so the instruction has to describe it.
		expect(prompt.system).toContain('number|speaker|text');
	});

	it('translates into English when the run named no language', () => {
		expect(
			buildPostProcessPrompt('0||Hola', { task: 'translate' }).system,
		).toContain('English');
	});

	it('uses the profile translation prompt over the built-in one', () => {
		expect(
			buildPostProcessPrompt('0||Hello', {
				task: 'translate',
				translatePrompt: 'Render it as a shanty.',
				targetLanguage: 'Spanish',
			}).system,
		).toBe('Render it as a shanty. Translate into Spanish.');
	});

	it('uses the custom instruction for the custom task', () => {
		const prompt = buildPostProcessPrompt('x', {
			task: 'custom',
			customInstruction: 'Bullet it',
		});
		expect(prompt.system).toBe('Bullet it');
	});

	it('appends the glossary spellings to the cleanup prompt only', () => {
		const cleanup = buildPostProcessPrompt('t', {
			task: 'cleanup',
			glossary: ['Kubernetes', 'CI/CD'],
		});
		expect(cleanup.system).toContain('Kubernetes, CI/CD');
		// A summary rewords anyway, so the glossary clause stays out of it.
		const summary = buildPostProcessPrompt('t', {
			task: 'summary',
			glossary: ['Kubernetes'],
		});
		expect(summary.system).not.toContain('Kubernetes');
	});

	it('omits the glossary clause when no terms are configured', () => {
		const prompt = buildPostProcessPrompt('t', { task: 'cleanup' });
		expect(prompt.system).not.toContain('canonical spelling');
	});

	it('uses the provided cleanup template and appends the language', () => {
		const prompt = buildPostProcessPrompt('t', {
			task: 'cleanup',
			language: 'es',
			cleanupPrompt: 'MY CLEANUP BASE',
		});
		expect(prompt.system).toContain('MY CLEANUP BASE');
		expect(prompt.system).toContain('es');
	});

	it('uses the provided summary template', () => {
		const prompt = buildPostProcessPrompt('t', {
			task: 'summary',
			summaryPrompt: 'MY SUMMARY BASE',
		});
		expect(prompt.system).toContain('MY SUMMARY BASE');
	});

	it('falls back to the shipped default when a template is empty', () => {
		// Clearing the field in settings leaves an empty string; the request must
		// still carry a usable system prompt rather than sending none.
		const cleanup = buildPostProcessPrompt('t', {
			task: 'cleanup',
			cleanupPrompt: '',
		});
		expect(cleanup.system).toContain(DEFAULT_LLM_CLEANUP_PROMPT);
		const summary = buildPostProcessPrompt('t', {
			task: 'summary',
			summaryPrompt: '   ',
		});
		expect(summary.system).toContain(DEFAULT_LLM_SUMMARY_PROMPT);
	});

	// The engine may not report a language (a whole-file run with detection
	// off), and a summary written in the wrong language is unusable.
	it('asks for the summary in the transcript language when none was detected', () => {
		const prompt = buildPostProcessPrompt('t', { task: 'summary' });

		expect(prompt.system).toContain(
			'in the same language as the transcript',
		);
	});

	it('names the detected language in the summary instruction', () => {
		const prompt = buildPostProcessPrompt('t', {
			task: 'summary',
			language: 'de',
		});

		expect(prompt.system).toContain('Write the summary in de.');
	});

	it.each([
		{ name: 'was cleared', customInstruction: '' },
		{ name: 'is only whitespace', customInstruction: '   ' },
	])(
		'falls back to a usable instruction when the custom one $name',
		({ customInstruction }) => {
			const prompt = buildPostProcessPrompt('t', {
				task: 'custom',
				customInstruction,
			});

			expect(prompt.system).toBe(
				'Process the following transcript as instructed.',
			);
		},
	);

	it('falls back to a usable instruction when none was ever set', () => {
		const prompt = buildPostProcessPrompt('t', { task: 'custom' });

		expect(prompt.system).toBe(
			'Process the following transcript as instructed.',
		);
	});
});

describe('buildTranscriptFilePath', () => {
	it('uses a .transcript.json suffix for JSON', () => {
		expect(buildTranscriptFilePath('audio/rec.webm', 'json')).toBe(
			'audio/rec.transcript.json',
		);
	});
	it('uses the conventional extension for subtitle formats', () => {
		expect(buildTranscriptFilePath('audio/rec.webm', 'srt')).toBe(
			'audio/rec.srt',
		);
		expect(buildTranscriptFilePath('rec.mp3', 'vtt')).toBe('rec.vtt');
	});

	// A translation is written beside the original rather than over it, so
	// the two cannot collide and be told apart only by a bare _1 suffix.
	it('names the language of a translation', () => {
		expect(
			buildTranscriptFilePath('audio/rec.webm', 'srt', 'Spanish'),
		).toBe('audio/rec.Spanish.srt');
		expect(
			buildTranscriptFilePath('audio/rec.webm', 'json', 'Spanish'),
		).toBe('audio/rec.Spanish.transcript.json');
	});

	it.each([
		{
			case: 'a language written with spaces',
			language: 'Brazilian Portuguese',
			expected: 'rec.Brazilian-Portuguese.srt',
		},
		{
			case: 'a language written in its own script',
			language: 'Русский',
			expected: 'rec.Русский.srt',
		},
		{
			case: 'a dot, which would otherwise split the extension',
			language: 'en.US',
			expected: 'rec.en-US.srt',
		},
		{
			case: 'a slash, which would otherwise move the file',
			language: 'pt/br',
			expected: 'rec.pt-br.srt',
		},
	])('carries $case into the file name', ({ language, expected }) => {
		expect(buildTranscriptFilePath('rec.webm', 'srt', language)).toBe(
			expected,
		);
	});

	it.each([
		{ case: 'no language at all', language: undefined },
		{ case: 'a blank language', language: '   ' },
		{ case: 'a language of only separators', language: '///' },
	])('names nothing for $case', ({ language }) => {
		expect(buildTranscriptFilePath('rec.webm', 'srt', language)).toBe(
			'rec.srt',
		);
	});
});

describe('parseArgs', () => {
	it('splits on whitespace and drops empties', () => {
		expect(parseArgs('  -t 4   -l en ')).toEqual(['-t', '4', '-l', 'en']);
		expect(parseArgs('')).toEqual([]);
	});
});

describe('provider factories', () => {
	it('requires a Whisper API key', () => {
		const settings = mergeSettings({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.WHISPER_API,
			whisperApiKey: '',
		});
		expect(() => createTranscriptionProvider(settings)).toThrow(
			ProviderConfigError,
		);
	});

	it('requires local whisper paths', () => {
		const settings = mergeSettings({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			localWhisperBinaryPath: '',
			localWhisperModelPath: '',
		});
		expect(() => createTranscriptionProvider(settings)).toThrow(
			ProviderConfigError,
		);
	});

	it('requires a Deepgram API key', () => {
		const settings = mergeSettings({
			transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
			deepgramApiKey: '',
		});
		expect(() => createTranscriptionProvider(settings)).toThrow(
			ProviderConfigError,
		);
	});

	it('builds a whole-file Deepgram provider with a key', () => {
		const provider = createTranscriptionProvider(
			mergeSettings({
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
				deepgramApiKey: 'dg-test',
			}),
		);
		expect(provider.id).toBe(TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM);
		expect(
			provider.capabilities.originalContainers.accepts({
				contentType: 'audio/webm',
				extension: 'webm',
			}),
		).toBe(true);
		expect(provider.capabilities.diarization).toBe('native');
	});

	it('requires a key for every LLM provider', () => {
		expect(() =>
			createLlmProvider(
				mergeSettings({
					llmProvider: LLM_PROVIDER_IDS.ANTHROPIC,
					anthropicApiKey: '',
				}),
			),
		).toThrow(ProviderConfigError);
		expect(() =>
			createLlmProvider(
				mergeSettings({
					llmProvider: LLM_PROVIDER_IDS.GEMINI,
					geminiApiKey: '',
				}),
			),
		).toThrow(ProviderConfigError);
		expect(() =>
			createLlmProvider(
				mergeSettings({
					llmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
					whisperApiKey: '',
				}),
			),
		).toThrow(ProviderConfigError);
	});

	it('builds each LLM provider from its shared vendor key', () => {
		expect(
			createLlmProvider(
				mergeSettings({
					llmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
					whisperApiKey: 'sk-test',
				}),
			).id,
		).toBe(LLM_PROVIDER_IDS.OPENAI_COMPATIBLE);
		expect(
			createLlmProvider(
				mergeSettings({
					llmProvider: LLM_PROVIDER_IDS.ANTHROPIC,
					anthropicApiKey: 'ak-test',
				}),
			).id,
		).toBe(LLM_PROVIDER_IDS.ANTHROPIC);
		expect(
			createLlmProvider(
				mergeSettings({
					llmProvider: LLM_PROVIDER_IDS.GEMINI,
					geminiApiKey: 'gm-test',
				}),
			).id,
		).toBe(LLM_PROVIDER_IDS.GEMINI);
	});
});
