/**
 * Tests that every biasing engine routes the advanced two-pass context into
 * the request field its API supports: the generated bias sentence takes the
 * Whisper `prompt` (multipart) and whisper.cpp `--prompt` slots over the
 * plain dictionary join, Deepgram sends generated keyterms ahead of the
 * dictionary under the model's mechanism, and Gemini folds the sentence into
 * its instruction text. Outgoing requests are captured through the shared
 * requestUrl mock (and a fake Node surface for the local engine).
 * @module tests/unit/providerAdvancedBias.test
 */

import { WhisperApiProvider } from 'src/transcription/providers/WhisperApiProvider';
import { at, jsonBody } from '../helpers/assertions';
import { DeepgramProvider } from 'src/transcription/providers/DeepgramProvider';
import { GeminiProvider } from 'src/transcription/providers/GeminiProvider';
import { LocalWhisperProvider } from 'src/transcription/providers/LocalWhisperProvider';
import type { AudioPayload } from 'src/transcription/providers/TranscriptionProvider';
// Mock-only surface: these exist on the test double, not on Obsidian's
// API, so they are imported from the mock by path. Jest maps 'obsidian'
// to the same module, so both imports share one instance.
import {
	type MockRequestUrlParam,
	type MockRequestUrlResponse,
} from '../mocks/obsidian';
import { withRequestUrl } from '../helpers/network';
import { installNodeSurface, type NodeSurface } from '../helpers/nodeSurface';

const BIAS_SENTENCE =
	'Митинг про деплой и ревью, обсуждаются gRPC, CI/CD и Kubernetes.';

function payload(): AudioPayload {
	return {
		data: new ArrayBuffer(8),
		contentType: 'audio/wav',
		filename: 'rec.wav',
		offsetSeconds: 0,
	};
}

describe('WhisperApiProvider advanced bias', () => {
	/** Records every request and returns a minimal transcript. */
	function capture(): MockRequestUrlParam[] {
		const calls: MockRequestUrlParam[] = [];
		withRequestUrl((param): MockRequestUrlResponse => {
			calls.push(param);
			return {
				status: 200,
				headers: {},
				text: JSON.stringify({ text: 'hi' }),
			};
		});
		return calls;
	}

	it('sends the bias sentence as the prompt field, over the dictionary', async () => {
		const calls = capture();
		const provider = new WhisperApiProvider({
			baseUrl: 'https://whisper.example',
			apiKey: 'k',
			model: 'whisper-1',
		});

		await provider.transcribe(payload(), {
			diarize: false,
			wordTimestamps: false,
			dictionary: ['Kubernetes', 'gRPC'],
			biasPrompt: BIAS_SENTENCE,
		});

		const decoded = new TextDecoder().decode(
			at(calls, 0).body as ArrayBuffer,
		);
		expect(decoded).toContain('name="prompt"');
		expect(decoded).toContain(BIAS_SENTENCE);
		// The sentence replaces the comma-joined dictionary prompt; only one
		// prompt field may be sent.
		expect(decoded).not.toContain('Kubernetes, gRPC');
	});
});

describe('DeepgramProvider advanced bias', () => {
	/** Records every request and returns one valid utterance. */
	function capture(): MockRequestUrlParam[] {
		const calls: MockRequestUrlParam[] = [];
		withRequestUrl((param): MockRequestUrlResponse => {
			calls.push(param);
			return {
				status: 200,
				headers: {},
				text: JSON.stringify({
					results: {
						utterances: [{ transcript: 'hello', start: 0, end: 1 }],
					},
				}),
			};
		});
		return calls;
	}

	function provider(model: string): DeepgramProvider {
		return new DeepgramProvider({
			baseUrl: 'https://deepgram.example',
			apiKey: 'k',
			model,
		});
	}

	it('sends generated keyterms ahead of the dictionary on nova-3, deduplicated', async () => {
		const calls = capture();

		await provider('nova-3').transcribe(payload(), {
			diarize: false,
			wordTimestamps: false,
			dictionary: ['Иванов', 'kubernetes'],
			keyterms: ['Kubernetes', 'CI/CD'],
		});

		const params = new URL(at(calls, 0).url).searchParams;
		// Generated context first (it wins when limits trim), the dictionary
		// after it, and the case-insensitive duplicate sent only once.
		expect(params.getAll('keyterm')).toEqual([
			'Kubernetes',
			'CI/CD',
			'Иванов',
		]);
	});

	it('sends generated keyterms as keywords on nova-2', async () => {
		const calls = capture();

		await provider('nova-2').transcribe(payload(), {
			diarize: false,
			wordTimestamps: false,
			keyterms: ['Kubernetes', 'CI/CD'],
		});

		const params = new URL(at(calls, 0).url).searchParams;
		expect(params.getAll('keywords')).toEqual(['Kubernetes', 'CI/CD']);
		expect(params.getAll('keyterm')).toEqual([]);
	});
});

describe('GeminiProvider advanced bias', () => {
	/**
	 * Scripts the upload/poll/generate/delete flow and returns an accessor
	 * for the generateContent instruction text.
	 */
	function scriptFlow(): { instruction: () => string } {
		const calls: MockRequestUrlParam[] = [];
		const baseUrl = 'https://gemini.example';
		withRequestUrl((param): MockRequestUrlResponse => {
			calls.push(param);
			const url = param.url;
			if (url.endsWith('/upload/v1beta/files')) {
				return {
					status: 200,
					headers: { 'x-goog-upload-url': `${baseUrl}/session` },
					text: '',
				};
			}
			if (url === `${baseUrl}/session`) {
				return {
					status: 200,
					headers: {},
					text: JSON.stringify({
						file: {
							name: 'files/abc',
							uri: 'https://files.example/abc',
							state: 'ACTIVE',
						},
					}),
				};
			}
			if (
				(param.method ?? 'GET') === 'GET' &&
				url === `${baseUrl}/v1beta/files/abc`
			) {
				return {
					status: 200,
					headers: {},
					text: JSON.stringify({
						name: 'files/abc',
						uri: 'https://files.example/abc',
						state: 'ACTIVE',
					}),
				};
			}
			if (url.includes(':generateContent')) {
				return {
					status: 200,
					headers: {},
					text: JSON.stringify({
						candidates: [
							{
								finishReason: 'STOP',
								content: {
									parts: [
										{
											text: JSON.stringify({
												segments: [],
											}),
										},
									],
								},
							},
						],
					}),
				};
			}
			return { status: 200, headers: {}, text: '' };
		});
		return {
			instruction: (): string => {
				const gen = calls.find((call) =>
					call.url.includes(':generateContent'),
				);
				const body = jsonBody<{
					contents: { parts: { text?: string }[] }[];
				}>(gen);
				return at(body.contents, 0)
					.parts.map((part) => part.text ?? '')
					.join(' ');
			},
		};
	}

	it('folds the bias sentence into the instruction text', async () => {
		const flow = scriptFlow();
		const provider = new GeminiProvider({
			baseUrl: 'https://gemini.example',
			apiKey: 'k',
			model: 'gemini-2.5-flash',
		});

		await provider.transcribe(payload(), {
			diarize: false,
			wordTimestamps: false,
			biasPrompt: BIAS_SENTENCE,
		});

		const instruction = flow.instruction();
		expect(instruction).toContain('Context about this recording');
		expect(instruction).toContain(BIAS_SENTENCE);
	});
});

describe('LocalWhisperProvider advanced bias', () => {
	let node: NodeSurface;

	beforeEach(() => {
		node = installNodeSurface();
	});

	afterEach(() => {
		node.restore();
	});

	it('passes the bias sentence as --prompt, over the dictionary join', async () => {
		const provider = new LocalWhisperProvider({
			binaryPath: '/bin/whisper',
			modelPath: '/models/ggml.bin',
			extraArgs: [],
			processTimeoutMs: 60_000,
		});

		await provider.transcribe(payload(), {
			diarize: false,
			wordTimestamps: false,
			dictionary: ['Kubernetes', 'gRPC'],
			biasPrompt: BIAS_SENTENCE,
		});

		const args = node.lastArgs();
		const promptIndex = args.indexOf('--prompt');
		expect(promptIndex).toBeGreaterThanOrEqual(0);
		expect(args[promptIndex + 1]).toBe(BIAS_SENTENCE);
		expect(args).not.toContain('Kubernetes, gRPC');
	});

	it.each([
		{ name: 'the language the run declared', language: 'de', sent: 'de' },
		// Without -l whisper.cpp takes every recording for English.
		{ name: 'auto for a run that names none', sent: 'auto' },
	])('passes $name with -l', async ({ language, sent }) => {
		const provider = new LocalWhisperProvider({
			binaryPath: '/bin/whisper',
			modelPath: '/models/ggml.bin',
			extraArgs: [],
			processTimeoutMs: 60_000,
		});

		await provider.transcribe(payload(), {
			diarize: false,
			wordTimestamps: false,
			language,
		});

		const args = node.lastArgs();
		expect(args[args.indexOf('-l') + 1]).toBe(sent);
	});

	// extraArgs come last so a user who typed their own --prompt or -l wins;
	// the provider's own flags are defaults, not overrides.
	it('places the user extra arguments after its own', async () => {
		const provider = new LocalWhisperProvider({
			binaryPath: '/bin/whisper',
			modelPath: '/models/ggml.bin',
			extraArgs: ['--prompt', 'mine'],
			processTimeoutMs: 60_000,
		});

		await provider.transcribe(payload(), {
			diarize: false,
			wordTimestamps: false,
			biasPrompt: BIAS_SENTENCE,
		});

		const args = node.lastArgs();
		expect(args.lastIndexOf('--prompt')).toBeGreaterThan(
			args.indexOf('--prompt'),
		);
		expect(args.at(-1)).toBe('mine');
	});
});
