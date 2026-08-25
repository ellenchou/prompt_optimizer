/**
 * Service Definition for blind Prompt Optimization observation and Controller-owned writes.
 * @module @deepseek-ai/dsh-prompt-optimization
 */

import { Context, Service } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {
  CandidateAction,
  ControllerLeaseAction,
  EvaluationAction,
  EvaluationRecoveryRequest,
  EvaluationSettlement,
  ExperimentAction,
  ControllerLeaseRequest,
  ExperimentRequest,
  HypothesisAction,
  HypothesisRequest,
  Observation,
  ObserveRequest,
  PromptOptimizationErrorCode,
  PromptOptimizationErrorDetail,
} from './types.ts'

export {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  EvaluationCallId,
  EvaluationActionId,
  EvaluationRunId,
  EvaluationSettlementId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  HypothesisActionId,
  HypothesisId,
  StudyId,
} from './brand.ts'
export type {
  ArtifactRef as ArtifactRefType,
  CandidateActionId as CandidateActionIdType,
  CandidateId as CandidateIdType,
  EvaluationCallId as EvaluationCallIdType,
  EvaluationActionId as EvaluationActionIdType,
  EvaluationRunId as EvaluationRunIdType,
  EvaluationSettlementId as EvaluationSettlementIdType,
  ControllerLeaseActionId as ControllerLeaseActionIdType,
  ControllerLeaseId as ControllerLeaseIdType,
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
  CandidateAction,
  CandidateBudgetCommit,
  CandidateFrontier,
  CandidatePromptIdentity,
  CandidateStatus,
  CandidateSummary,
  ControllerAuthority,
  ControllerLeaseAction,
  ControllerLeaseOperation,
  ControllerLeaseRequest,
  ControllerLeaseStatus,
  ControllerStatus,
  EvaluationAction,
  EvaluationBudgetReservation,
  EvaluationBudgetSettlement,
  EvaluationBudgetName,
  EvaluationProfile,
  EvaluationScope,
  EvaluationRecoveryRequest,
  EvaluationSettlement,
  EvaluationStatus,
  EvaluationSummary,
  ExperimentAction,
  ExperimentOperation,
  ExperimentRequest,
  ExperimentRequestBase,
  EvaluateCandidateRequest,
  FailureCluster,
  MaterializeCandidateRequest,
  ScreenCandidateRequest,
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
     * Announce a Controller Lease mutation after the Kernel commit and matching
     * unique Session Event have both been published. Delivery is at least once
     * across provider restarts; consumers deduplicate by `actionId`.
     * @param payload.agent - exact live Agent whose Session owns the event.
     * @param payload.action - validated Controller Lease action.
     * @mode emit
     */
    'prompt-optimization/controller-lease-committed'(payload: {
      agent: Agent
      action: ControllerLeaseAction
    }): void
    /**
     * Announce one committed hypothesis action after the provider returns its
     * new revision and complete idempotent commit record. Delivery is at least
     * once across provider restarts; consumers deduplicate by `actionId`.
     * @param action - validated hypothesis action returned to the caller.
     * @mode emit
     */
    'prompt-optimization/hypothesis-committed'(action: HypothesisAction): void
    /**
     * Announce one Candidate after its Prompt Artifact, budget charge, and Study revision commit.
     * Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.
     * @param action - validated Candidate action returned to the caller.
     * @mode emit
     */
    'prompt-optimization/candidate-committed'(action: CandidateAction): void
    /**
     * Announce one durable evaluation attempt after its Harness Job is bound.
     * @param payload.agent - exact live Agent that owns the Job.
     * @param payload.action - validated evaluation launch or recovery action.
     * @mode emit
     */
    'prompt-optimization/evaluation-started'(payload: { agent: Agent; action: EvaluationAction }): void
    /**
     * Announce one terminal evaluation settlement after metrics and budget facts commit.
     * @param settlement - validated terminal evaluation result.
     * @mode emit
     */
    'prompt-optimization/evaluation-settled'(settlement: EvaluationSettlement): void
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
   * @param agent - exact live Agent supplying caller-relative Session and Goal identity.
   * @param request - study identity, optional revision fence, and cancellation.
   * @returns the complete blind observation.
   */
  abstract observe(agent: Agent, request: ObserveRequest): Promise<Observation>

  /**
   * Commit one human-authorized Controller Lease mutation for an exact live Agent and current Goal.
   * @param agent - exact live Agent supplying Session and Goal identity.
   * @param request - Study revision fence, operation, idempotency key, and cancellation.
   * @returns the committed Controller Lease action.
   */
  abstract commitControllerLease(agent: Agent, request: ControllerLeaseRequest): Promise<ControllerLeaseAction>

  /**
   * Commit one atomic hypothesis operation under a revision fence, idempotency key, and Controller Lease.
   * @param agent - exact live Agent whose Session and Goal must own the Lease.
   * @param request - study identity, revision fence, operation, and cancellation.
   * @returns the committed hypothesis action.
   */
  abstract commitHypothesis(agent: Agent, request: HypothesisRequest): Promise<HypothesisAction>

  /**
   * Commit one bounded Candidate materialization or start one asynchronous Screen or Selection Evaluation.
   * @param agent - exact live Agent whose Session and Goal must own the Lease.
   * @param request - closed experiment operation with its revision, identity, and evidence fields.
   * @returns a committed Candidate action or a durable Evaluation Run bound to a Harness Job.
   */
  abstract commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction>

  /**
   * Start a new Harness Job attempt for one durable non-terminal Evaluation Run.
   * @param agent - exact live Agent whose Session and Goal must own the Lease.
   * @param request - revision-fenced, idempotent recovery request.
   * @returns the durable run and newly bound process-local Job attempt.
   */
  abstract recoverEvaluation(agent: Agent, request: EvaluationRecoveryRequest): Promise<EvaluationAction>
}

export default PromptOptimizationService
