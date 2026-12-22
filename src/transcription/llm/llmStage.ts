/**
 * Wires the LLM calls one stage of a run makes to that run: how they are
 * built, where their spending goes, and what the progress line says.
 * @module transcription/llm/llmStage
 */

import { TRANSCRIBE_CHUNK_PROGRESS_CEILING } from '../../constants';
import type { CancellationToken } from '../../utils/cancellation';
import { llmRetryProgress } from '../retryPolicy';
import type { TemplatePassEngine } from '../templatePassSetup';
import type { LlmCallScope } from './llmStep';

/** The run an LLM stage belongs to. */
export interface LlmStageRun {
	/**
	 * Cancellation for the run, so a Cancel pressed here ends the request
	 * instead of leaving it to its own timeout and the bill.
	 */
	readonly token: CancellationToken;
	/** The run's progress line. */
	readonly onProgress?:
		((fraction: number, label: string) => void) | undefined;
	/** Builds the model a stage calls, and counts what it spends. */
	readonly engine: TemplatePassEngine;
}

/**
 * Names the LLM stage on the progress line and wires its calls to the run:
 * the cancel, the spending, and the line while a refused call waits.
 * @param run - The run the stage belongs to
 * @param running - What the line says while the stage runs
 */
export function openLlmStage(run: LlmStageRun, running: string): LlmCallScope {
	const report = (label: string): void => {
		run.onProgress?.(TRANSCRIBE_CHUNK_PROGRESS_CEILING, label);
	};
	report(running);
	return {
		signal: run.token.signal,
		costSink: run.engine.costSink,
		retryObserver: llmRetryProgress(report, running),
	};
}
