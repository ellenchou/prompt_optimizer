/** Public Prompt Optimization service vocabulary. @module @deepseek-ai/dsh-prompt-optimization/types */

import type { GoalId } from '@deepseek-ai/dsh-goal/types'
import type { JobId } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  EvaluationActionId,
  EvaluationCallId,
  EvaluationRunId,
  EvaluationSettlementId,
  HypothesisActionId,
  HypothesisId,
  StudyId,
} from './brand.ts'


/** Caller-relative Controller Lease state for one observed Study. */
export type ControllerStatus = 'owned' | 'unbound' | 'held_by_other'

/** Controller authority derived from the current Session, Goal, and durable Lease. */
export interface ControllerAuthority {
  /** Whether the observing Session and Goal own the active Lease. */
  status: ControllerStatus
  /** Active Lease generation, omitted while the Study is unbound. */
  leaseGeneration?: number
}

/** Human-controlled durable Controller Lease operations. */
export type ControllerLeaseOperation = 'acquire' | 'transfer' | 'release'

/** Resulting durable state of one Controller Lease generation. */
export type ControllerLeaseStatus = 'active' | 'released'

/** Revision-fenced request for one human-authorized Controller Lease mutation. */
export interface ControllerLeaseRequest {
  /** Study whose Controller Lease changes. */
  studyId: StudyId
  /** Current monotonic Study revision expected by the caller. */
  expectedRevision: number
  /** Retry-stable idempotency key for exactly-once persistence. */
  idempotencyKey: string
  /** Explicit acquire, transfer, or release operation. */
  operation: ControllerLeaseOperation
  /** Caller-owned cancellation for the provider operation. */
  signal?: AbortSignal
}

/** Committed Controller Lease action and its Study revision transition. */
export interface ControllerLeaseAction {
  /** Action record schema version. */
  schemaVersion: 1
  /** Stable identity of this committed control action. */
  actionId: ControllerLeaseActionId
  /** Study whose control ownership changed. */
  studyId: StudyId
  /** Committed control operation. */
  operation: ControllerLeaseOperation
  /** Stable identity of the affected Lease generation. */
  leaseId: ControllerLeaseId
  /** Positive monotonic generation within the Study. */
  leaseGeneration: number
  /** Resulting state of the affected Lease generation. */
  status: ControllerLeaseStatus
  /** Harness Session bound by the operation. */
  harnessSessionId: SessionId
  /** Harness Goal bound by the operation. */
  goalId: GoalId
  /** Study revision consumed by the transaction. */
  previousRevision: number
  /** New monotonic Study revision. */
  newRevision: number
}

/** Durable lifecycle states visible in a blind study observation. */
export type StudyState =
  | 'ready'
  | 'exploring'
  | 'job_running'
  | 'gate_ready'
  | 'completed'
  | 'exhausted'
  | 'blocked'
  | 'failed'

/** Aggregate metric safe for model-visible study reasoning. */
export interface AggregateMetric {
  /** Stable snake_case metric identifier. */
  name: string
  /** Non-negative deterministic integer value, commonly basis points or a count. */
  value: number
}

/** Aggregated failure cluster with no raw example or per-example output. */
export interface FailureCluster {
  /** Opaque cluster identity. */
  clusterId: string
  /** Human-readable aggregate label. */
  label: string
  /** Number of evaluation cases assigned to the cluster. */
  count: number
  /** Cluster prevalence in basis points. */
  rateBps: number
  /** Opaque reference to aggregate evidence. */
  evidenceRef: ArtifactRef
}

/** Current hypothesis state visible to the autonomous researcher. */
export type HypothesisState = 'proposed' | 'active' | 'supported' | 'rejected' | 'inconclusive' | 'retired'

/** Single atomic hypothesis operation committed by the deterministic kernel. */
export type HypothesisOperation = 'propose' | 'revise' | 'retire'

/** Blind hypothesis summary with an explicit falsification condition. */
export interface Hypothesis {
  /** Caller-owned opaque hypothesis identity validated by the kernel. */
  hypothesisId: HypothesisId
  /** Current deterministic ledger status. */
  status: HypothesisState
  /** Sanitized hypothesis statement. */
  statement: string
  /** Bounded natural-language rejection condition. */
  falsificationCondition: string
  /** Opaque failure cluster identities the hypothesis targets. */
  targetClusterIds: string[]
  /** Opaque references to aggregate supporting or contradicting evidence. */
  evidenceRefs: ArtifactRef[]
}

/** Fields required by every revision-fenced hypothesis mutation. */
export interface HypothesisRequestBase {
  /** Study whose ledger is being written. */
  studyId: StudyId
  /** Current monotonic revision the caller expects. */
  expectedRevision: number
  /** Retry-safe idempotency key for exactly-once atomic writes. */
  idempotencyKey: string
  /** Caller-owned ledger identity validated by the kernel. */
  hypothesisId: HypothesisId
  /** Opaque evidence references supporting the mutation. */
  evidenceRefs: ArtifactRef[]
  /** Short non-sensitive research rationale persisted with the action. */
  rationale: string
  /** Caller-owned cancellation for the provider operation. */
  signal?: AbortSignal
}

/** Create one new hypothesis. */
export interface ProposeHypothesisRequest extends HypothesisRequestBase {
  operation: 'propose'
  /** Bounded hypothesis statement. */
  statement: string
  /** Bounded natural-language rejection condition. */
  falsificationCondition: string
  /** Failure cluster identities owned by this study. */
  targetClusterIds: string[]
}

/** Replace the mutable fields of an existing hypothesis. */
export interface ReviseHypothesisRequest extends HypothesisRequestBase {
  operation: 'revise'
  /** Replacement bounded hypothesis statement. */
  statement: string
  /** Replacement bounded natural-language rejection condition. */
  falsificationCondition: string
  /** Replacement failure cluster identities owned by this study. */
  targetClusterIds: string[]
}

/** Retire an existing mutable hypothesis without replacing its content. */
export interface RetireHypothesisRequest extends HypothesisRequestBase {
  operation: 'retire'
}

/** Revision-fenced request to commit one hypothesis operation. */
export type HypothesisRequest =
  | ProposeHypothesisRequest
  | ReviseHypothesisRequest
  | RetireHypothesisRequest

/** Committed hypothesis action and its revision transition. */
export interface HypothesisAction {
  /** Action record schema version. */
  schemaVersion: 1
  /** Stable identity of this committed action. */
  actionId: HypothesisActionId
  /** Study whose ledger was written. */
  studyId: StudyId
  /** Opaque hypothesis identity affected by the operation. */
  hypothesisId: HypothesisId
  /** Atomic hypothesis operation. */
  operation: HypothesisOperation
  /** Ledger status after the atomic commit. */
  status: HypothesisState
  /** Controller Lease that authorized the mutation. */
  controllerLeaseId: ControllerLeaseId
  /** Controller Lease generation that authorized the mutation. */
  controllerLeaseGeneration: number
  /** Study revision consumed by the transaction. */
  previousRevision: number
  /** New monotonic study revision. */
  newRevision: number
}

/** Durable state of one materialized Candidate. */
export type CandidateStatus = 'materialized'

/** Prompt identity attached to a Candidate without exposing its content or path. */
export interface CandidatePromptIdentity {
  /** Lowercase SHA-256 of the exact UTF-8 Prompt bytes. */
  sha256: string
  /** Content-addressed reference resolved only by the private Artifact Store. */
  artifactRef: ArtifactRef
}

/** Model-safe Candidate lineage and Prompt identity. */
export interface CandidateSummary {
  /** Kernel-generated stable Candidate identity. */
  candidateId: CandidateId
  /** Hypothesis this Candidate tests. */
  hypothesisId: HypothesisId
  /** Current durable Candidate state. */
  status: CandidateStatus
  /** One plus the maximum parent generation, or one without parents. */
  generation: number
  /** Ordered in-Study parent Candidates. */
  parentCandidateIds: CandidateId[]
  /** Opaque identity of the persisted Prompt content. */
  prompt: CandidatePromptIdentity
}

/** Current materialized Candidate frontier. */
export interface CandidateFrontier {
  /** Candidates in durable insertion order. */
  candidates: CandidateSummary[]
}

/** Atomic experiment operations implemented by the current development slice. */
export type ExperimentOperation = 'materialize_candidate' | 'screen_candidate' | 'evaluate_candidate'

/** Fields shared by Controller-owned revision-fenced experiment requests. */
export interface ExperimentRequestBase {
  /** Study receiving the experiment action. */
  studyId: StudyId
  /** Current monotonic Study revision expected by the caller. */
  expectedRevision: number
  /** Retry-stable idempotency key for exactly-once preparation. */
  idempotencyKey: string
  /** In-Study evidence motivating the action. */
  evidenceRefs: ArtifactRef[]
  /** Bounded non-sensitive research rationale persisted in the action audit. */
  rationale: string
  /** Caller-owned cancellation for preparation and Job publication. */
  signal?: AbortSignal
}

/** Revision-fenced request to persist one Candidate Prompt from a mutable Hypothesis. */
export interface MaterializeCandidateRequest extends ExperimentRequestBase {
  operation: 'materialize_candidate'
  /** Existing mutable Hypothesis the Candidate tests. */
  hypothesisId: HypothesisId
  /** Ordered in-Study parents; empty creates generation one. */
  parentCandidateIds: CandidateId[]
  /** Bounded Prompt text persisted privately as a content-addressed Artifact. */
  candidatePrompt: string
}

/** Revision-fenced request to start one deterministic Candidate screen. */
export interface ScreenCandidateRequest extends ExperimentRequestBase {
  operation: 'screen_candidate'
  /** Existing materialized Candidate to screen. */
  candidateId: CandidateId
  /** Closed repository-owned deterministic evaluation profile. */
  evaluationProfile: 'static-v1'
}

/** Revision-fenced request to compare one screened Candidate with the current checkpoint. */
export interface EvaluateCandidateRequest extends ExperimentRequestBase {
  operation: 'evaluate_candidate'
  /** Existing materialized Candidate with a successful static-v1 Screen. */
  candidateId: CandidateId
  /** Closed model-backed Selection profile. */
  evaluationProfile: 'selection-v1'
}

/** One atomic Candidate materialization, Screen, or Selection Evaluation request. */
export type ExperimentRequest = MaterializeCandidateRequest | ScreenCandidateRequest | EvaluateCandidateRequest

/** Hard-budget effect committed with a Candidate. */
export interface CandidateBudgetCommit {
  /** Budget counter changed by this action. */
  name: 'candidates'
  /** Units committed exactly once. */
  committed: 1
  /** Remaining units after the commit. */
  remaining: number
}

/** Committed Candidate materialization and exact Study revision transition. */
export interface CandidateAction {
  /** Action record schema version. */
  schemaVersion: 1
  /** Stable identity of the prepared and committed action. */
  actionId: CandidateActionId
  /** Study receiving the Candidate. */
  studyId: StudyId
  /** Atomic operation performed. */
  operation: 'materialize_candidate'
  /** Kernel-generated Candidate identity. */
  candidateId: CandidateId
  /** Hypothesis tested by the Candidate. */
  hypothesisId: HypothesisId
  /** Durable state after commit. */
  status: CandidateStatus
  /** Derived lineage generation. */
  generation: number
  /** Ordered in-Study parent Candidates. */
  parentCandidateIds: CandidateId[]
  /** Content-addressed Prompt Artifact. */
  promptArtifactRef: ArtifactRef
  /** Lowercase SHA-256 of the exact persisted Prompt bytes. */
  promptSha256: string
  /** Candidate hard-budget change committed with the revision. */
  budget: CandidateBudgetCommit
  /** Controller Lease authorizing the action. */
  controllerLeaseId: ControllerLeaseId
  /** Controller Lease generation authorizing the action. */
  controllerLeaseGeneration: number
  /** Study revision consumed by the action. */
  previousRevision: number
  /** New monotonic Study revision. */
  newRevision: number
}

/** Durable lifecycle state of one Screen Evaluation Run. */
export type EvaluationStatus = 'prepared' | 'running' | 'completed' | 'killed' | 'failed'

/** Data authority used by one Evaluation Run. */
export type EvaluationScope = 'screen' | 'selection'

/** Closed Evaluation profiles implemented by this slice. */
export type EvaluationProfile = 'static-v1' | 'selection-v1'

/** Hard resources reserved and settled by Evaluation Runs. */
export type EvaluationBudgetName = 'episodes' | 'model_calls' | 'selection_samples'

/** Budget reservation created before one asynchronous evaluation dispatch. */
export interface EvaluationBudgetReservation {
  /** Counter reserved by this run. */
  name: EvaluationBudgetName
  /** Units held before terminal settlement. */
  reserved: number
  /** Remaining uncommitted and unreserved units. */
  remaining: number
}

/** Started or replayed Harness Job for one durable evaluation attempt. */
export interface EvaluationAction {
  /** Action record schema version. */
  schemaVersion: 1
  /** Stable launch or recovery action identity. */
  actionId: EvaluationActionId
  /** Study receiving evaluation evidence. */
  studyId: StudyId
  /** Initial screen request or explicit recovery. */
  operation: 'screen_candidate' | 'evaluate_candidate' | 'recover'
  /** Durable Evaluation Run identity that survives Job loss. */
  evaluationRunId: EvaluationRunId
  /** Candidate evaluated by the run. */
  candidateId: CandidateId
  /** Whether this run is a structural Screen or trusted Selection comparison. */
  evaluationScope: EvaluationScope
  /** Closed deterministic evaluation profile. */
  evaluationProfile: EvaluationProfile
  /** Current attempt state returned by the provider. */
  status: EvaluationStatus | 'lost'
  /** Positive attempt number within the durable run. */
  attempt: number
  /** Process-local Harness Job identity for this attempt, omitted before binding. */
  jobId?: JobId
  /** Hard-budget reservations retained across recovery attempts. */
  budgets: EvaluationBudgetReservation[]
  /** Frozen Selection identities, present only for selection-v1. */
  selection?: {
    checkpointArtifactRef: ArtifactRef
    checkpointSha256: string
    candidateArtifactRef: ArtifactRef
    candidateSha256: string
    manifestArtifactRef: ArtifactRef
    manifestSha256: string
    sampleCount: number
    repeatCount: number
    evaluatorProvider: string
    evaluatorModel: string
    evaluatorMaxTokens: number
    evaluatorReasoningEffort?: string
  }
  /** Controller Lease authorizing the launch. */
  controllerLeaseId: ControllerLeaseId
  /** Controller Lease generation authorizing the launch. */
  controllerLeaseGeneration: number
  /** Study revision consumed by the launch action. */
  previousRevision: number
  /** New monotonic Study revision after durable preparation. */
  newRevision: number
}

/** Public result of one experiment request. */
export type ExperimentAction = CandidateAction | EvaluationAction

/** Explicit recovery request for a durable evaluation whose Harness Job was lost. */
export interface EvaluationRecoveryRequest {
  /** Study containing the non-terminal Evaluation Run. */
  studyId: StudyId
  /** Current monotonic Study revision expected by the caller. */
  expectedRevision: number
  /** Retry-stable idempotency key for one recovery attempt. */
  idempotencyKey: string
  /** Durable run to continue without another budget reservation. */
  evaluationRunId: EvaluationRunId
  /** Bounded non-sensitive reason for recovery. */
  rationale: string
  /** Caller-owned cancellation for recovery preparation and Job publication. */
  signal?: AbortSignal
}

/** Terminal budget settlement for one Evaluation Run. */
export interface EvaluationBudgetSettlement {
  /** Counter settled by the run. */
  name: EvaluationBudgetName
  /** Units committed on success. */
  committed: number
  /** Units released on cancellation or failure. */
  released: number
  /** Remaining units after settlement. */
  remaining: number
}

/** Exactly-once terminal evaluation result committed before the Harness Job settles. */
export interface EvaluationSettlement {
  /** Settlement record schema version. */
  schemaVersion: 1
  /** Stable settlement identity. */
  settlementId: EvaluationSettlementId
  /** Study receiving the terminal evaluation fact. */
  studyId: StudyId
  /** Durable Evaluation Run identity. */
  evaluationRunId: EvaluationRunId
  /** Candidate evaluated by the run. */
  candidateId: CandidateId
  /** Data authority used by this Evaluation Run. */
  evaluationScope: EvaluationScope
  /** Closed deterministic evaluation profile. */
  evaluationProfile: EvaluationProfile
  /** Terminal run status. */
  status: 'completed' | 'killed' | 'failed'
  /** Attempt that produced the terminal result. */
  attempt: number
  /** Aggregate model-safe metrics, present only on completion. */
  metrics?: AggregateMetric[]
  /** Opaque aggregate evidence, present only on completion. */
  evidenceRef?: ArtifactRef
  /** Stable failure or cancellation reason, absent on completion. */
  reasonCode?: string
  /** Budget effects committed with the terminal revision. */
  budgets: EvaluationBudgetSettlement[]
  /** Study revision before terminal settlement. */
  previousRevision: number
  /** New monotonic Study revision after settlement. */
  newRevision: number
}

/** Blind durable evaluation summary projected in Observation. */
export interface EvaluationSummary {
  /** Durable run identity. */
  evaluationRunId: EvaluationRunId
  /** Candidate evaluated by the run. */
  candidateId: CandidateId
  /** Data authority used by this Evaluation Run. */
  evaluationScope: EvaluationScope
  /** Closed deterministic profile. */
  evaluationProfile: EvaluationProfile
  /** Frozen trusted Selection manifest identity, present only for selection-v1. */
  selectionManifestSha256?: string
  /** Current durable run state. */
  status: EvaluationStatus
  /** Current or terminal attempt number. */
  attempt: number
  /** Aggregate metrics available after successful settlement. */
  aggregateMetrics?: AggregateMetric[]
  /** Opaque aggregate evidence available after successful settlement. */
  evidenceRef?: ArtifactRef
  /** Stable terminal failure reason. */
  reasonCode?: string
  /** Reservation or settlement state of every hard resource owned by the run. */
  budgets: {
    name: EvaluationBudgetName
    /** Total units reserved when the run was prepared. */
    amount: number
    /** Units already committed to durable external work. */
    committed: number
    /** Units returned when the run became terminal. */
    released: number
    /** Units still held by an active run. */
    reserved: number
    status: 'reserved' | 'committed' | 'released' | 'partially_committed'
  }[]
}

/** One hard resource counter enforced by the deterministic kernel. */
export interface BudgetCounter {
  /** Stable resource name. */
  name: string
  /** Non-negative hard limit. */
  hardLimit: number
  /** Amount already committed. */
  used: number
  /** Amount held by non-terminal asynchronous actions. */
  reserved: number
  /** Exact `hardLimit - used - reserved` remainder. */
  remaining: number
}

/** Hard-budget snapshot included in an observation. */
export interface BudgetSnapshot {
  /** Ordered resource counters. */
  counters: BudgetCounter[]
}

/** Closed action names the deterministic kernel recognizes in this phase. */
export type AllowedActionKind = 'propose_hypothesis' | 'request_experiment' | 'recover' | 'stop'

/** Authority attached to one currently admissible research direction. */
export type AllowedActionMode = 'execute' | 'suggest_only'

/** A research direction derived from the current authoritative study state. */
export interface AllowedAction {
  /** Closed research action name. */
  kind: AllowedActionKind
  /** Whether the installed slice can execute or only recommend the action. */
  mode: AllowedActionMode
  /** Sanitized explanation of why the direction is currently admissible. */
  reason: string
}

/** Explicit negative guarantees attached to every model-visible observation. */
export interface ObservationProtection {
  /** Always false: raw evaluation examples are excluded. */
  rawExamplesIncluded: false
  /** Always false: per-example model outputs are excluded. */
  perExampleOutputsIncluded: false
  /** Always false: protected-set metrics are excluded from ordinary observation. */
  protectedMetricsIncluded: false
  /** Always false: trusted Selection inputs are excluded. */
  selectionInputsIncluded: false
  /** Always false: per-call Selection outputs are excluded. */
  selectionOutputsIncluded: false
}

/** Revision-fenced blind snapshot returned by the deterministic kernel. */
export interface Observation {
  /** Observation schema version. */
  schemaVersion: 5
  /** Durable study identity. */
  studyId: StudyId
  /** Current monotonic study revision. */
  revision: number
  /** Current deterministic lifecycle state. */
  state: StudyState
  /** Human-authored optimization objective. */
  objective: string
  /** Identity of the current prompt without prompt content. */
  prompt: CandidatePromptIdentity
  /** Ordered model-safe aggregate metrics. */
  aggregateMetrics: AggregateMetric[]
  /** Ordered aggregate failure clusters. */
  failureClusters: FailureCluster[]
  /** Ordered hypothesis ledger summaries. */
  hypotheses: Hypothesis[]
  /** Materialized Candidate identities and lineage without Prompt content. */
  frontier: CandidateFrontier
  /** Durable aggregate evaluation runs without samples or worker diagnostics. */
  evaluations: EvaluationSummary[]
  /** Current hard-budget counters. */
  budget: BudgetSnapshot
  /** Caller-relative durable control authority. */
  controller: ControllerAuthority
  /** Research directions and authority derived for this revision. */
  allowedActions: AllowedAction[]
  /** Opaque aggregate artifact identities; never filesystem locators. */
  artifactRefs: ArtifactRef[]
  /** Negative data-exposure guarantees. */
  protection: ObservationProtection
}

/** Read request with an optional compare-only revision fence. */
export interface ObserveRequest {
  /** Study to observe. */
  studyId: StudyId
  /** Optional exact revision expected by the caller. */
  expectedRevision?: number
  /** Caller-owned cancellation for the provider operation. */
  signal?: AbortSignal
}

/** Model-safe scalar or identifier list attached to a stable capability error. */
export type PromptOptimizationErrorDetail = string | number | boolean | null | readonly string[]

/** Stable local-kernel error codes safe to surface through the tool pipeline. */
export type PromptOptimizationErrorCode =
  | 'INVALID_STUDY_ID'
  | 'INVALID_REVISION'
  | 'STUDY_NOT_FOUND'
  | 'STUDY_REVISION_MISMATCH'
  | 'INVALID_IDEMPOTENCY_KEY'
  | 'IDEMPOTENCY_CONFLICT'
  | 'INVALID_HYPOTHESIS_ID'
  | 'HYPOTHESIS_ALREADY_EXISTS'
  | 'HYPOTHESIS_NOT_FALSIFIABLE'
  | 'HYPOTHESIS_NOT_FOUND'
  | 'HYPOTHESIS_NOT_MUTABLE'
  | 'HYPOTHESIS_SCHEMA_INVALID'
  | 'CANDIDATE_SCHEMA_INVALID'
  | 'CANDIDATE_ALREADY_EXISTS'
  | 'INVALID_CANDIDATE_ID'
  | 'CANDIDATE_NOT_FOUND'
  | 'EVALUATION_SCHEMA_INVALID'
  | 'EVALUATION_PROFILE_INVALID'
  | 'INVALID_EVALUATION_RUN_ID'
  | 'EVALUATION_NOT_FOUND'
  | 'EVALUATION_ATTEMPT_STALE'
  | 'EVALUATION_ATTEMPT_CONFLICT'
  | 'EVALUATION_RESULT_INVALID'
  | 'EVALUATION_NOT_RECOVERABLE'
  | 'EVALUATION_PREREQUISITE_MISSING'
  | 'EVALUATION_ALREADY_EXISTS'
  | 'EVALUATION_OUTPUT_INVALID'
  | 'EVALUATION_CALL_SET_INVALID'
  | 'EVALUATION_CALL_SET_INCOMPLETE'
  | 'EVALUATION_CALL_CONFLICT'
  | 'SELECTION_MANIFEST_INVALID'
  | 'EVALUATION_ALREADY_RUNNING'
  | 'EVALUATION_RECOVERY_REQUIRED'
  | 'EVALUATOR_ROUTE_REQUIRED'
  | 'BUDGET_RESERVATION_INVALID'
  | 'INVALID_CANDIDATE_PROMPT'
  | 'CANDIDATE_PROMPT_TOO_LARGE'
  | 'FORBIDDEN_CANDIDATE_CONTENT'
  | 'INVALID_ARTIFACT_REF'
  | 'ARTIFACT_NOT_FOUND'
  | 'ARTIFACT_INTEGRITY_ERROR'
  | 'ARTIFACT_STORE_UNAVAILABLE'
  | 'BUDGET_COUNTER_NOT_FOUND'
  | 'BUDGET_EXHAUSTED'
  | 'ACTION_IN_PROGRESS'
  | 'UNKNOWN_REFERENCE'
  | 'FORBIDDEN_ARTIFACT_REF'
  | 'ACTION_NOT_ALLOWED'
  | 'INVALID_STATE'
  | 'OBSERVATION_LEAK'
  | 'BACKEND_UNAVAILABLE'
  | 'BACKEND_PROTOCOL_ERROR'
  | 'BACKEND_TIMEOUT'
  | 'CANCELLED'
  | 'CONTROLLER_AGENT_NOT_LIVE'
  | 'CONTROLLER_GOAL_REQUIRED'
  | 'CONTROLLER_GOAL_NOT_WRITABLE'
  | 'INVALID_CONTROLLER_CONTEXT'
  | 'CONTROLLER_LEASE_REQUIRED'
  | 'CONTROLLER_LEASE_HELD'
  | 'CONTROLLER_LEASE_NOT_FOUND'
  | 'CONTROLLER_LEASE_MISMATCH'
  | 'CONTROLLER_LEASE_OPERATION_INVALID'


declare module '@deepseek-ai/dsh-session/types' {
  interface SessionEventMap {
    /** Complete Controller Lease mutation committed for this Session and Goal. */
    'prompt-optimization/controller-change': {
      version: 1
      actionId: ControllerLeaseActionId
      studyId: StudyId
      operation: ControllerLeaseOperation
      leaseId: ControllerLeaseId
      leaseGeneration: number
      status: ControllerLeaseStatus
      harnessSessionId: SessionId
      goalId: GoalId
      previousRevision: number
      newRevision: number
    }
    /** Durable correlation between an Evaluation attempt and its process-local Harness Job. */
    'prompt-optimization/evaluation-job': {
      version: 1
      actionId: EvaluationActionId
      studyId: StudyId
      evaluationRunId: EvaluationRunId
      candidateId: CandidateId
      attempt: number
      jobId: JobId
      harnessSessionId: SessionId
      goalId: GoalId
      previousRevision: number
      newRevision: number
    }
    /** Private-data-safe reconstruction record appended before one Selection model dispatch. */
    'prompt-optimization/evaluation-llm-request': {
      version: 1
      studyId: StudyId
      evaluationRunId: EvaluationRunId
      candidateId: CandidateId
      attempt: number
      callId: EvaluationCallId
      arm: 'baseline' | 'candidate'
      repeatIndex: number
      requestTemplate: 'segmentation-boundaries-v1'
      promptArtifactRef: ArtifactRef
      selectionManifestRef: ArtifactRef
      selectionManifestSha256: string
      evaluatorProvider: string
      evaluatorModel: string
      evaluatorMaxTokens: number
      evaluatorReasoningEffort?: string
      systemPromptSha256: string
      userPromptSha256: string
    }
  }
}
