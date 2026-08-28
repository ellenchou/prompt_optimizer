/**
 * Service Definition for blind Prompt Optimization observation, Controller-owned writes, and approved protected Gates.
 * @module @deepseek-ai/dsh-prompt-optimization
 */

import { Context } from '@deepseek-ai/cordis'
import { Remote, TypertRemoteService } from '@deepseek-ai/dsh-typert-protocol'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {
  CandidateAction,
  CandidatePoolAction,
  CompletionCertificate,
  ControllerLeaseAction,
  DatasetImportAction,
  DatasetImportCommitRemoteRequest,
  DatasetImportCommitRequest,
  DatasetImportPreview,
  DatasetImportPreviewRemoteRequest,
  DatasetImportPreviewRequest,
  DatasetSourceList,
  DatasetSourceListRemoteRequest,
  DatasetSourceListRequest,
  ContinuationDirectiveAction,
  ContinuationDirectiveRequest,
  EvaluationAction,
  EvaluationRecoveryRequest,
  EvaluationSettlement,
  ExperimentAction,
  EpisodeAction,
  ControllerLeaseRequest,
  ExperimentRequest,
  HypothesisAction,
  HypothesisRequest,
  GateRequest,
  GoalCompletionAuthorizationRequest,
  Observation,
  ObserveRequest,
  PromptOptimizationErrorCode,
  PromptOptimizationErrorDetail,
} from './types.ts'

export {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  CandidatePoolActionId,
  CompletionCertificateId,
  EpisodeActionId,
  EpisodeId,
  EvaluationCallId,
  EvaluatorBackendId,
  EvaluationActionId,
  EvaluationRunId,
  EvaluationSettlementId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  DatasetImportActionId,
  DatasetImportPreviewId,
  DatasetSourceHandleId,
  DirectiveActionId,
  DirectiveId,
  HypothesisActionId,
  HypothesisId,
  SampleId,
  StudyId,
} from './brand.ts'
export type {
  ArtifactRef as ArtifactRefType,
  CandidateActionId as CandidateActionIdType,
  CandidateId as CandidateIdType,
  CandidatePoolActionId as CandidatePoolActionIdType,
  CompletionCertificateId as CompletionCertificateIdType,
  EpisodeActionId as EpisodeActionIdType,
  EpisodeId as EpisodeIdType,
  EvaluationCallId as EvaluationCallIdType,
  EvaluatorBackendId as EvaluatorBackendIdType,
  EvaluationActionId as EvaluationActionIdType,
  EvaluationRunId as EvaluationRunIdType,
  EvaluationSettlementId as EvaluationSettlementIdType,
  ControllerLeaseActionId as ControllerLeaseActionIdType,
  ControllerLeaseId as ControllerLeaseIdType,
  DatasetImportActionId as DatasetImportActionIdType,
  DatasetImportPreviewId as DatasetImportPreviewIdType,
  DatasetSourceHandleId as DatasetSourceHandleIdType,
  DirectiveActionId as DirectiveActionIdType,
  DirectiveId as DirectiveIdType,
  HypothesisActionId as HypothesisActionIdType,
  HypothesisId as HypothesisIdType,
  SampleId as SampleIdType,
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
  CandidatePoolAction,
  CandidatePoolRequest,
  CandidateBudgetCommit,
  CandidateFrontier,
  CandidatePromptIdentity,
  CandidateStatus,
  CandidateSummary,
  CandidatePool,
  CandidatePoolRankingSummary,
  CompletionCertificate,
  CompletionCertificateBase,
  ExhaustionCompletionCertificate,
  ExhaustionReasonCode,
  PromotionCompletionCertificate,
  ControllerAuthority,
  ContinuationDirectiveAction,
  ContinuationDirectiveOperation,
  ContinuationDirectiveRequest,
  ContinuationDirectiveSummary,
  ContinuationNextAction,
  ControllerLeaseAction,
  ControllerLeaseOperation,
  ControllerLeaseRequest,
  ControllerLeaseStatus,
  ControllerStatus,
  DatasetImportAction,
  DatasetImportBudgetEstimate,
  DatasetImportCommitRemoteRequest,
  DatasetImportCommitRequest,
  DatasetImportIssue,
  DatasetImportPreview,
  DatasetImportPreviewRemoteRequest,
  DatasetImportPreviewRequest,
  DatasetOverlapSummary,
  DatasetSourceEntry,
  DatasetSourceList,
  DatasetSourceListRemoteRequest,
  DatasetSourceListRequest,
  DatasetSplit,
  DatasetSplitPreview,
  StudyDatasetSourceHandles,
  EvaluationAction,
  EvaluationBackendMetadata,
  EvaluationEvidenceGrade,
  EvaluationExecutionIdentity,
  EvaluationExecutionIdentityValue,
  EvaluationExecutionMode,
  EvaluationBudgetReservation,
  EvaluationBudgetSettlement,
  EvaluationBudgetName,
  EvaluationProfile,
  EvaluationScope,
  EvaluationRecoveryRequest,
  EvaluationSettlement,
  EvaluationStatus,
  EvaluationSummary,
  EpisodeAction,
  EpisodeStatus,
  EpisodeSummary,
  ExperimentAction,
  ExperimentOperation,
  ExperimentRequest,
  ExperimentRequestBase,
  EvaluateCandidateRequest,
  EvaluateFinalistRequest,
  FailureCluster,
  CausalLedgerSummary,
  FinalistDecisionSummary,
  MaterializeCandidateRequest,
  OpenEpisodeRequest,
  ScreenCandidateRequest,
  Hypothesis,
  HypothesisAction,
  HypothesisOperation,
  HypothesisRequest,
  HypothesisRequestBase,
  GateRequest,
  GoalCompletionAuthorizationRequest,
  ProposeHypothesisRequest,
  RetireHypothesisRequest,
  ReviseHypothesisRequest,
  HypothesisState,
  Observation,
  ObservationProtection,
  ObserveRequest,
  PromotionSummary,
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
     * Announce one human-authorized dataset import after the Study and immutable manifests commit.
     * @param payload.agent - exact live Agent whose Session owns the import event.
     * @param payload.action - redacted durable import action.
     * @mode emit
     */
    'prompt-optimization/datasets-imported'(payload: { agent: Agent; action: DatasetImportAction }): void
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
     * Announce one evidence-grounded continuation directive after its durable commit.
     * @param action - validated directive action returned to the caller.
     * @mode emit
     */
    'prompt-optimization/directive-committed'(action: ContinuationDirectiveAction): void
    /**
     * Announce one bounded CandidatePool Episode after its durable revision commit.
     * @param action - validated Episode action returned to the caller.
     * @mode emit
     */
    'prompt-optimization/episode-committed'(action: EpisodeAction): void
    /**
     * Announce one Candidate after its Prompt Artifact, budget charge, and Study revision commit.
     * Delivery is at least once across provider restarts; consumers deduplicate by `actionId`.
     * @param action - validated Candidate action returned to the caller.
     * @mode emit
     */
    'prompt-optimization/candidate-committed'(action: CandidateAction): void
    /**
     * Announce one deterministic CandidatePool shortlist or Pareto finalist action.
     * @param action - validated CandidatePool action returned to the caller.
     * @mode emit
     */
    'prompt-optimization/candidate-pool-committed'(action: CandidatePoolAction): void
    /**
     * Announce one durable evaluation attempt after its Harness Job is bound.
     * @param payload.agent - exact live Agent that owns the Job.
     * @param payload.action - validated evaluation launch or recovery action.
     * @mode emit
     */
    'prompt-optimization/evaluation-started'(payload: { agent: Agent; action: EvaluationAction }): void
    /**
     * Announce one terminal evaluation settlement after public result and budget facts commit.
     * Protected settlements expose only their deterministic Gate decision, never protected metrics or evidence.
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
export abstract class PromptOptimizationService extends TypertRemoteService {
  constructor(ctx: Context) {
    if (new.target === PromptOptimizationService) {
      throw new Error('@deepseek-ai/dsh-prompt-optimization is an abstract capability; load @deepseek-ai/dsh-prompt-optimization-local')
    }
    super(ctx, 'promptOptimization')
  }

  /**
   * List bounded JSONL sources in the Workspace that owns this live Session.
   * @param agent - exact live Agent whose Session must belong to the Workspace.
   * @param request - Workspace identity and relative-path search query.
   * @returns opaque source handles without absolute filesystem paths.
   */
  abstract listDatasetSources(agent: Agent, request: DatasetSourceListRequest): Promise<DatasetSourceList>

  /**
   * Validate four selected dataset sources without creating a Study.
   * @param agent - exact live Agent whose Session owns the source handles.
   * @param request - Study identity, Workspace identity, and four source handles.
   * @returns a redacted short-lived preview used to fence the commit.
   */
  abstract previewDatasetImport(agent: Agent, request: DatasetImportPreviewRequest): Promise<DatasetImportPreview>

  /**
   * Atomically create one Study from a valid dataset import preview.
   * @param agent - exact live Agent whose Session owns the preview.
   * @param request - preview identity, source fingerprint, and idempotency key.
   * @returns the durable redacted import action.
   */
  abstract commitDatasetImport(agent: Agent, request: DatasetImportCommitRequest): Promise<DatasetImportAction>

  /**
   * List bounded JSONL sources through the generated browser Remote.
   * @param agent - exact live Agent resolved from the Session wire identity.
   * @param request - Workspace identity and relative-path search query.
   * @param signal - transport cancellation for discovery.
   * @returns opaque Workspace source handles without absolute paths.
   * @internal
   */
  @Remote('listDatasetSources')
  remoteExportListDatasetSources(
    agent: Agent,
    request: DatasetSourceListRemoteRequest,
    signal: AbortSignal,
  ): Promise<DatasetSourceList> {
    return this.listDatasetSources(agent, { ...request, signal })
  }

  /**
   * Validate four selected Workspace sources through the generated browser Remote.
   * @param agent - exact live Agent resolved from the Session wire identity.
   * @param request - Study identity, Workspace identity, and source handles.
   * @param signal - transport cancellation for preview work.
   * @returns the redacted short-lived import preview.
   * @internal
   */
  @Remote('previewDatasetImport')
  remoteExportPreviewDatasetImport(
    agent: Agent,
    request: DatasetImportPreviewRemoteRequest,
    signal: AbortSignal,
  ): Promise<DatasetImportPreview> {
    return this.previewDatasetImport(agent, { ...request, signal })
  }

  /**
   * Commit one preview-fenced Study import through the generated browser Remote.
   * @param agent - exact live Agent resolved from the Session wire identity.
   * @param request - preview identity, source fingerprint, and idempotency key.
   * @param signal - transport cancellation for the commit request.
   * @returns the durable redacted dataset import action.
   * @internal
   */
  @Remote('commitDatasetImport')
  remoteExportCommitDatasetImport(
    agent: Agent,
    request: DatasetImportCommitRemoteRequest,
    signal: AbortSignal,
  ): Promise<DatasetImportAction> {
    return this.commitDatasetImport(agent, { ...request, signal })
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
   * Commit one evidence-grounded strategic direction without executing its recommended next action.
   * @param agent - exact live Agent whose Session and Goal must own the Lease.
   * @param request - revision-fenced directive over one settled Episode.
   * @returns the committed directive and its next atomic action.
   */
  abstract commitDirective(
    agent: Agent,
    request: ContinuationDirectiveRequest,
  ): Promise<ContinuationDirectiveAction>

  /**
   * Commit one bounded CandidatePool transition or start one asynchronous Screen, Selection, or dev Evaluation.
   * @param agent - exact live Agent whose Session and Goal must own the Lease.
   * @param request - closed experiment operation with its revision, identity, and evidence fields.
   * @returns a committed Episode, Candidate, or ranking action, or a durable Evaluation Run bound to a Harness Job.
   */
  abstract commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction>

  /**
   * Request one human-approved protected Gate for the sole dev-eligible gate-ready finalist.
   * @param agent - exact live Agent whose Session and Goal own the Lease.
   * @param request - revision-fenced Candidate, evidence, and rationale.
   * @returns a durable protected Evaluation Run bound to a Harness Job.
   */
  abstract requestGate(agent: Agent, request: GateRequest): Promise<EvaluationAction>

  /**
   * Revalidate the unique promotion or hard-budget exhaustion certificate bound to the current Session, Goal, and objective.
   * @param agent - exact live Agent supplying trusted Session and Goal state.
   * @param request - exact current Goal identity, revision, and cancellation.
   * @returns the revalidated model-safe completion certificate.
   */
  abstract authorizeGoalCompletion(
    agent: Agent,
    request: GoalCompletionAuthorizationRequest,
  ): Promise<CompletionCertificate>

  /**
   * Start a new Harness Job attempt for one lost or safely retryable Evaluation Run.
   * @param agent - exact live Agent whose Session and Goal must own the Lease.
   * @param request - revision-fenced, idempotent recovery request.
   * @returns the durable run and newly bound process-local Job attempt.
   */
  abstract recoverEvaluation(agent: Agent, request: EvaluationRecoveryRequest): Promise<EvaluationAction>
}

export default PromptOptimizationService
