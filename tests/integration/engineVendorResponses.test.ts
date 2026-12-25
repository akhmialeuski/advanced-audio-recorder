/**
 * Runs each engine's response mapper over the example its vendor publishes.
 * The bodies in the mappers' own suites are written by the hand that wrote the
 * mapper, so both can be wrong about the same field; these come from outside.
 */

import { mapAssemblyAiResponse } from 'src/transcription/providers/assemblyAiResponse';
import { mapDeepgramResponse } from 'src/transcription/providers/deepgramResponse';
import { mapGeminiResponse } from 'src/transcription/providers/geminiResponse';
import { mapWhisperCppJson } from 'src/transcription/providers/LocalWhisperProvider';
import { mapWhisperResponse } from 'src/transcription/providers/whisperResponse';
import * as fs from 'fs';
import {
	VENDOR_RESPONSES_DIR,
	vendorBody,
	vendorResponse,
} from '../helpers/vendorResponses';

describe('the vendor response files', () => {
	const names = fs
		.readdirSync(VENDOR_RESPONSES_DIR)
		.filter((file) => file.endsWith('.json'))
		.map((file) => file.replace(/\.json$/, ''));

	it.each(names)('says where %s came from and when', (name) => {
		const { origin, source, retrieved } = vendorResponse(name);

		expect(['documentation example', 'recorded answer']).toContain(origin);
		expect(source).toMatch(/^https:\/\//);
		expect(retrieved).toMatch(/^\d{4}-\d{2}-\d{2}$/);
	});

	it.each(names)('is named in the README: %s', (name) => {
		const readme = fs.readFileSync(
			`${VENDOR_RESPONSES_DIR}/README.md`,
			'utf8',
		);

		expect(readme).toContain(`\`${name}.json\``);
	});
});

describe('the engines on their documented responses', () => {
	it('reads a Whisper verbose_json transcription', () => {
		expect(mapWhisperResponse(vendorBody('whisper-verbose-json'))).toEqual({
			language: 'english',
			segments: [
				{
					start: 0,
					end: 3.319999933242798,
					text: 'The beach was a popular spot on a hot summer day.',
				},
			],
			usage: { audioSeconds: 3.32 },
		});
	});

	it('reads the JSON file whisper.cpp writes', () => {
		expect(mapWhisperCppJson(vendorBody('whisper-cpp'))).toEqual({
			language: 'en',
			segments: [
				{ start: 0, end: 0.85, text: 'And so my' },
				{ start: 0.85, end: 1.59, text: 'fellow' },
				{ start: 1.59, end: 4.14, text: 'Americans, ask' },
			],
		});
	});

	it('reads the speakers of a Voxtral diarization', () => {
		expect(mapWhisperResponse(vendorBody('voxtral-diarized'))).toEqual({
			language: undefined,
			segments: [
				{
					start: 0,
					end: 1.6,
					text: 'Thanks for calling Northwind Support.',
					speaker: 'speaker_1',
				},
				{
					start: 1.7,
					end: 2.4,
					text: 'This is Daniel.',
					speaker: 'speaker_1',
				},
				{
					start: 2.6,
					end: 3.5,
					text: 'How can I help you today?',
					speaker: 'speaker_1',
				},
				{
					start: 4.1,
					end: 4.8,
					text: 'Hi Daniel.',
					speaker: 'speaker_2',
				},
			],
		});
	});

	it('reads the flat transcript of a Deepgram answer without utterances', () => {
		expect(
			mapDeepgramResponse(vendorBody('deepgram-listen'), false),
		).toEqual({
			language: undefined,
			segments: [
				{
					start: 0,
					end: 0,
					text: "Yeah, as as much as, it's worth having a talk to the neighbors.",
				},
			],
			usage: { audioSeconds: 25.933313 },
		});
	});

	it('groups the words of the same Deepgram answer by speaker', () => {
		expect(
			mapDeepgramResponse(vendorBody('deepgram-listen'), true).segments,
		).toEqual([
			{ start: 0.08, end: 0.48, text: 'yeah as', speaker: 'Speaker 1' },
		]);
	});

	it('reads the turn of a Deepgram answer with utterances', () => {
		expect(
			mapDeepgramResponse(vendorBody('deepgram-utterances'), true)
				.segments,
		).toEqual([
			{
				start: 0.41874,
				end: 5.42518,
				text: 'four score and seven years ago, our fathers brought forth on this continent a new nation',
				speaker: 'Speaker 1',
				words: [{ text: 'four', start: 0.41874, end: 0.85742 }],
			},
		]);
	});

	it('reads the sentences of an AssemblyAI transcript in seconds', () => {
		const result = mapAssemblyAiResponse(
			vendorBody('assemblyai-transcript'),
			vendorBody('assemblyai-sentences'),
			true,
		);

		expect(result).toMatchObject({
			language: 'en_us',
			usage: { audioSeconds: 281 },
			segments: [
				{
					start: 0.25,
					end: 6.35,
					text: 'Smoke from hundreds of wildfires in Canada is triggering air quality alerts throughout the US.',
				},
				{
					start: 6.5,
					end: 11.05,
					text: 'Skylines from Maine to Maryland to Minnesota are gray and smoggy.',
				},
			],
		});

		expect(result.segments[0]?.words?.[0]).toEqual({
			text: 'Smoke',
			start: 0.25,
			end: 0.65,
		});

		// The example was made without speaker labels, so it names nobody
		expect(result.segments[0]).not.toHaveProperty('speaker');
	});

	it('reads the tokens Gemini billed for a recording it answered in prose', () => {
		const warn = jest.spyOn(console, 'warn').mockImplementation(() => {});

		const result = mapGeminiResponse(vendorBody('gemini-audio'), true);

		expect(result.segments).toEqual([]);
		expect(result.usage).toMatchObject({
			inputTokens: 754,
			outputTokens: 49,
		});
		expect(warn).toHaveBeenCalledWith(
			expect.stringContaining('non-JSON transcript'),
			expect.stringContaining('This clip is an audio recording'),
		);
	});
});
