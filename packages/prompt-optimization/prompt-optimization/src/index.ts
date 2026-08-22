/**
 * Service Definition for blind Prompt Optimization study observation and hypothesis writes.
 * @module @deepseek-ai/dsh-prompt-optimization
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type {
  HypothesisAction,
  HypothesisRequest,
  Observation,
  ObserveRequest,
  PromptOptimizationErrorCode,
  PromptOptimizationErrorDetail,
} from './types.ts'

export { HypothesisActionId, HypothesisId, StudyId } from './brand.ts'
export type {
  HypothesisActionId as HypothesisActionIdType,
  HypothesisId as HypothesisIdType,
  StudyId as StudyIdType,
} from './brand.ts'
export type {
  AggregateMetric,
  AllowedAction,
  AllowedActionKind,
  AllowedActionMode,
  BudgetCounter,
  BudgetSnapshot,
  FailureCluster,
  Hypothesis,
  HypothesisAction,
  HypothesisOperation,
  HypothesisRequest,
  HypothesisRequestBase,
  ProposeHypothesisRequest,
  RetireHypothesisRequest,
  ReviseHypothesisRequest,
  HypothesisState,
  Observation,
  ObservationProtection,
  ObserveRequest,
  PromptOptimizationErrorCode,
  PromptOptimizationErrorDetail,
  StudyState,
} from './types.ts'

declare module '@deepseek-ai/cordis' {
  interface Context {
    promptOptimization: PromptOptimizationService
  }

  interface Events {
    /**
     * Observe one successfully validated blind study snapshot after the provider
     * has accepted its complete RPC response.
     * @param observation - validated observation returned to the caller.
     * @mode emit
     */
    'prompt-optimization/observed'(observation: Observation): void
    /**
     * Announce one committed hypothesis action after the provider returns its
     * new revision and complete idempotent commit record.
     * @param action - validated hypothesis action returned to the caller.
     * @mode emit
     */
    'prompt-optimization/hypothesis-committed'(action: HypothesisAction): void
  }
}

/** Error with a stable model-safe code and optional non-sensitive JSON details. */
export class PromptOptimizationError extends Error {
  /**
   * @param message - model-safe failure message.
   * @param code - stable capability error code.
   * @param details - optional model-safe scalar or identifier-list details.
   */
  constructor(
    message: string,
    readonly code: PromptOptimizationErrorCode,
    readonly details: Readonly<Record<string, PromptOptimizationErrorDetail>> = {},
  ) {
    super(message)
    this.name = 'PromptOptimizationError'
  }
}

/** Abstract blind-observation service; implementations own persistence and protocol mechanics. */
export abstract class PromptOptimizationService extends Service {
  constructor(ctx: Context) {
    if (new.target === PromptOptimizationService) {
      throw new Error('@deepseek-ai/dsh-prompt-optimization is an abstract capability; load @deepseek-ai/dsh-prompt-optimization-local')
    }
    super(ctx, 'promptOptimization')
  }

  /**
   * Read a revision-fenced observation containing only aggregate, model-safe facts.
   * @param request - study identity, optional revision fence, and cancellation.
   * @returns the complete blind observation.
   */
  abstract observe(request: ObserveRequest): Promise<Observation>

  /**
   * Commit one atomic hypothesis operation under a revision fence and idempotency key.
   * @param request - study identity, revision fence, operation, and cancellation.
   * @returns the committed hypothesis action.
   */
  abstract commitHypothesis(request: HypothesisRequest): Promise<HypothesisAction>
}

export default PromptOptimizationService
