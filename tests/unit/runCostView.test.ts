/**
 * Tests for what the transcribe dialog says about money before a run, asked
 * of the functions that word it rather than of the dialog.
 */

import { LLM_PROVIDER_IDS, TRANSCRIPTION_PROVIDER_IDS } from 'src/constants';
import {
	type AudioRecorderSettings,
	DEFAULT_SETTINGS,
} from 'src/settings/settingsSchema';
import {
	type PricedRunView,
	runCostView,
	sessionSpendingText,
} from 'src/transcription/runCostView';
import { SessionCostTracker } from 'src/transcription/SessionCostTracker';

const UNMEASURED = { finished: false, durationSeconds: null };
const UNREADABLE = { finished: true, durationSeconds: null };
const TEN_MINUTES = { finished: true, durationSeconds: 600 };

/** A run on Deepgram nova-3, varied as a case needs. */
function deepgramRun(
	overrides: Partial<AudioRecorderSettings> = {},
): AudioRecorderSettings {
	return {
		...DEFAULT_SETTINGS,
		transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.DEEPGRAM,
		deepgramModel: 'nova-3',
		llmPostProcessEnabled: false,
		...overrides,
	};
}

/** The view of a run the estimate is expected to price. */
function pricedView(
	overrides: Partial<AudioRecorderSettings> = {},
	length = TEN_MINUTES as {
		finished: boolean;
		durationSeconds: number | null;
	},
): PricedRunView {
	const view = runCostView(deepgramRun(overrides), length, false);
	if (view.status !== 'priced') {
		throw new Error(`The run was not priced but ${view.status}`);
	}
	return view;
}

describe('whether a run is priced', () => {
	const LOCAL = {
		transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
	};
	const OFF = { transcriptionShowCostEstimates: false };

	it.each([
		{ name: 'estimates are off', run: OFF, status: 'off' },
		{ name: 'its length is unknown', run: {}, status: 'measuring' },
		{ name: 'no line needs its length', run: LOCAL, status: 'priced' },
		{
			name: 'it starts by itself',
			run: {},
			automatic: true,
			status: 'skipped',
		},
		{
			name: 'it started by itself and was measured since',
			run: {},
			automatic: true,
			length: TEN_MINUTES,
			status: 'priced',
		},
		{
			name: 'its length could not be read',
			run: {},
			length: UNREADABLE,
			status: 'priced',
		},
	] satisfies {
		name: string;
		run: Partial<AudioRecorderSettings>;
		automatic?: boolean;
		length?: { finished: boolean; durationSeconds: number | null };
		status: string;
	}[])('is $status when $name', ({ run, automatic, length, status }) => {
		const view = runCostView(
			deepgramRun(run),
			length ?? UNMEASURED,
			automatic ?? false,
		);

		expect(view.status).toBe(status);
	});
});

describe('the estimate of a run', () => {
	it('prices the transcription and sums it up', () => {
		const view = pricedView();

		expect(view.lines).toEqual([
			'Transcription - Deepgram (nova-3): ~$0.04',
		]);
		expect(view.total).toBe('Estimated total for this run: ~$0.04');
		expect(view.hasLlmSteps).toBe(false);
	});

	it.each([
		{
			name: 'a free engine',
			run: {
				transcriptionProvider: TRANSCRIPTION_PROVIDER_IDS.LOCAL_WHISPER,
			},
			said: 'no API cost',
		},
		{
			name: 'an unreadable recording',
			run: {},
			length: UNREADABLE,
			said: 'estimate unavailable (duration unreadable)',
		},
		{
			name: 'an unknown model',
			run: { deepgramModel: 'my-own-model' },
			said: 'no built-in rate',
		},
	])('says why $name has no price', ({ run, length, said }) => {
		const view = pricedView(run, length ?? TEN_MINUTES);

		expect(view.lines.join('\n')).toContain(said);
	});

	it('gives no total when nothing was priced', () => {
		const view = pricedView({}, UNREADABLE);

		expect(view.total).toBeNull();
	});

	it('says when the total leaves a part out', () => {
		const view = pricedView({
			llmPostProcessEnabled: true,
			llmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
			llmOpenAiModel: 'my-own-model',
		});

		expect(view.hasLlmSteps).toBe(true);
		expect(view.total).toBe(
			'Estimated total for this run: ~$0.04 (excludes unpriced parts)',
		);
	});

	it('links one pricing page per provider, however many steps it bills', () => {
		const view = pricedView({
			llmPostProcessEnabled: true,
			llmProvider: LLM_PROVIDER_IDS.OPENAI_COMPATIBLE,
			llmOpenAiModel: 'gpt-4o-mini',
			transcriptionAutoChaptersEnabled: true,
			transcriptionAutoChaptersOnTranscribe: true,
		});

		expect(view.lines.length).toBeGreaterThan(2);
		expect(view.pricing.map((link) => link.providerName)).toEqual([
			'Deepgram',
			'OpenAI',
		]);
	});
});

describe('the spending of a session', () => {
	it('is not mentioned without a counter', () => {
		expect(sessionSpendingText(undefined)).toBeNull();
	});

	it('is not mentioned before anything was recorded', () => {
		expect(sessionSpendingText(new SessionCostTracker())).toBeNull();
	});

	it.each([
		{ name: 'measured alone', unpriced: 0, estimated: 0, notes: '' },
		{
			name: 'with one of each',
			unpriced: 1,
			estimated: 1,
			notes: ' (1 run not priced, 1 step estimated)',
		},
		{
			name: 'with several estimated',
			unpriced: 0,
			estimated: 2,
			notes: ' (2 steps estimated)',
		},
		{
			name: 'with several unpriced',
			unpriced: 2,
			estimated: 0,
			notes: ' (2 runs not priced)',
		},
	])(
		'says how much of it is known $name',
		({ unpriced, estimated, notes }) => {
			const tracker = new SessionCostTracker();
			tracker.add('deepgram', 0.5);
			for (let run = 0; run < unpriced; run++) {
				tracker.add('deepgram', null);
			}
			for (let step = 0; step < estimated; step++) {
				tracker.add('openai', 0, true);
			}

			expect(sessionSpendingText(tracker)).toBe(
				`Spent this session: ~$0.50${notes}`,
			);
		},
	);
});
