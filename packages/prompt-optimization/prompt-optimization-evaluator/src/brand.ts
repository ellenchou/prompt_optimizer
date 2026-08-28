/** Evaluator identity adapter. @module @deepseek-ai/dsh-prompt-optimization-evaluator/brand */

import type { EvaluatorBackendId } from '@deepseek-ai/dsh-prompt-optimization/brand'

/** Evaluator backend identity used by the registry package. */
export type PromptOptimizationEvaluatorBackendId = EvaluatorBackendId

/**
 * Brand an already-validated evaluator backend identity.
 * @param id - validated backend identity.
 * @returns the same string with the shared evaluator backend brand.
 */
export function PromptOptimizationEvaluatorBackendId(id: string): PromptOptimizationEvaluatorBackendId {
  return id as PromptOptimizationEvaluatorBackendId
}
