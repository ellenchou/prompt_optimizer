/** Public Prompt Optimization service vocabulary. @module @deepseek-ai/dsh-prompt-optimization/types */

import type { GoalId } from '@deepseek-ai/dsh-goal/types'
import type { JobId } from '@deepseek-ai/dsh-jobs/brand'
import type { SessionId } from '@deepseek-ai/dsh-session/types'
import type { WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import type {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  CandidatePoolActionId,
  CompletionCertificateId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  DatasetImportActionId,
  DatasetImportPreviewId,
  DatasetSourceHandleId,
  DirectiveActionId,
  DirectiveId,
  EpisodeActionId,
  EpisodeId,
  EvaluationActionId,
  EvaluationCallId,
  EvaluatorBackendId,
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

/** Fixed dataset roles used by the optimization funnel. */
export type DatasetSplit = 'opt_train' | 'opt_val' | 'dev' | 'protected'

/** Opaque source selected from the current Session's Workspace. */
export interface DatasetSourceEntry {
  /** Expiring handle used by preview and commit; never a filesystem path. */
  handleId: DatasetSourceHandleId
  /** Workspace-relative path shown only to the human operator. */
  relativePath: string
  /** File size captured with the handle. */
  sizeBytes: number
  /** Hash of the file identity and stat fields used for replacement detection. */
  statFingerprint: string
}

/** Human request for bounded JSONL discovery inside one Workspace. */
export interface DatasetSourceListRemoteRequest {
  /** Workspace currently bound to the Prompt Optimization Session. */
  workspaceId: WorkspaceId
  /** Case-insensitive relative-path filter. */
  query: string
}

/** Provider request for bounded JSONL discovery inside one Workspace. */
export interface DatasetSourceListRequest extends DatasetSourceListRemoteRequest {
  /** Workspace currently bound to the Prompt Optimization Session. */
  workspaceId: WorkspaceId
  /** Case-insensitive relative-path filter. */
  query: string
  /** Caller-owned cancellation for filesystem discovery. */
  signal?: AbortSignal
}

/** Bounded source discovery result. */
export interface DatasetSourceList {
  sources: DatasetSourceEntry[]
  /** Whether the configured discovery limit may have omitted later matches. */
  truncated: boolean
}

/** Four explicit opaque source handles required to initialize one Study. */
export interface StudyDatasetSourceHandles {
  optTrain: DatasetSourceHandleId
  optVal: DatasetSourceHandleId
  dev: DatasetSourceHandleId
  protected: DatasetSourceHandleId
}

/** Redacted validation issue for one JSONL line. */
export interface DatasetImportIssue {
  line: number
  code: string
}

/** Human-visible validation summary for one split. */
export interface DatasetSplitPreview {
  sampleCount: number
  lineCount: number
  byteSize: number
  issueCount: number
  issues: DatasetImportIssue[]
  /** Content hash used only for human preview and preview fencing. */
  sourceSha256: string
}

/** Cross-split duplicate-input summary without input content. */
export interface DatasetOverlapSummary {
  leftSplit: DatasetSplit
  rightSplit: DatasetSplit
  count: number
  inputSetSha256: string
}

/** Minimum resource estimate for the default full Candidate funnel. */
export interface DatasetImportBudgetEstimate {
  screeningSamples: number
  selectionSamples: number
  developmentSamples: number
  protectedSamples: number
  inferenceRequests: number
}

/** Hard-budget deficit that prevents one minimum complete Candidate funnel. */
export interface DatasetImportBudgetShortfall {
  name: EvaluationBudgetName
  required: number
  available: number
  shortfall: number
}

/** Request to validate selected sources without creating a Study. */
export interface DatasetImportPreviewRemoteRequest {
  studyId: StudyId
  workspaceId: WorkspaceId
  sources: StudyDatasetSourceHandles
}

/** Provider request to validate selected sources without creating a Study. */
export interface DatasetImportPreviewRequest extends DatasetImportPreviewRemoteRequest {
  studyId: StudyId
  workspaceId: WorkspaceId
  sources: StudyDatasetSourceHandles
  signal?: AbortSignal
}

/** Short-lived preview that fences source identity for a later commit. */
export interface DatasetImportPreview {
  schemaVersion: 2
  previewId: DatasetImportPreviewId
  studyId: StudyId
  workspaceId: WorkspaceId
  sourceFingerprint: string
  valid: boolean
  splits: Record<DatasetSplit, DatasetSplitPreview>
  overlaps: DatasetOverlapSummary[]
  estimatedMinimumBudget: DatasetImportBudgetEstimate
  budgetShortfalls: DatasetImportBudgetShortfall[]
  expiresAt: number
}

/** Idempotent human request to create a Study from a valid preview. */
export interface DatasetImportCommitRemoteRequest {
  studyId: StudyId
  workspaceId: WorkspaceId
  previewId: DatasetImportPreviewId
  sourceFingerprint: string
  idempotencyKey: string
}

/** Provider request to create a Study from a valid import preview. */
export interface DatasetImportCommitRequest extends DatasetImportCommitRemoteRequest {
  studyId: StudyId
  workspaceId: WorkspaceId
  previewId: DatasetImportPreviewId
  sourceFingerprint: string
  idempotencyKey: string
  signal?: AbortSignal
}

/** Durable Study initialization result safe for Session logging. */
export interface DatasetImportAction {
  schemaVersion: 1
  actionId: DatasetImportActionId
  studyId: StudyId
  revision: number
  workspaceId: WorkspaceId
  sampleCounts: Record<DatasetSplit, number>
  sourceFingerprint: string
}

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

/** Agent-selected strategy after one settled CandidatePool Episode. */
export type ContinuationDirectiveOperation =
  | 'continue'
  | 'reframe_hypothesis'
  | 'switch_domain'
  | 'mark_exhausted'

/** Next atomic action recommended by one committed continuation directive. */
export type ContinuationNextAction =
  | 'open_episode'
  | 'revise_hypothesis'
  | 'propose_hypothesis'
  | 'stop'

/** Revision-fenced request to record one evidence-grounded strategic direction. */
export interface ContinuationDirectiveRequest {
  studyId: StudyId
  expectedRevision: number
  idempotencyKey: string
  operation: ContinuationDirectiveOperation
  episodeId: EpisodeId
  targetClusterIds: string[]
  evidenceRefs: ArtifactRef[]
  rationale: string
  signal?: AbortSignal
}

/** Committed continuation directive and exact Study revision transition. */
export interface ContinuationDirectiveAction {
  schemaVersion: 1
  actionId: DirectiveActionId
  directiveId: DirectiveId
  studyId: StudyId
  operation: ContinuationDirectiveOperation
  episodeId: EpisodeId
  hypothesisId: HypothesisId
  targetClusterIds: string[]
  evidenceRefs: ArtifactRef[]
  nextAction: ContinuationNextAction
  studyState: 'exploring' | 'exhausted'
  /** Terminal exhaustion proof, present only for mark_exhausted. */
  completionCertificate?: ExhaustionCompletionCertificate
  controllerLeaseId: ControllerLeaseId
  controllerLeaseGeneration: number
  previousRevision: number
  newRevision: number
}

/** Model-safe persisted continuation decision. */
export interface ContinuationDirectiveSummary {
  directiveId: DirectiveId
  operation: ContinuationDirectiveOperation
  episodeId: EpisodeId
  hypothesisId: HypothesisId
  targetClusterIds: string[]
  evidenceRefs: ArtifactRef[]
  nextAction: ContinuationNextAction
  committedRevision: number
}

/** Durable lifecycle state of one bounded optimization Episode. */
export type EpisodeStatus = 'open' | 'selection' | 'finalist_selected' | 'closed'

/** Model-safe CandidatePool summary for one Episode. */
export interface EpisodeSummary {
  /** Kernel-generated stable Episode identity. */
  episodeId: EpisodeId
  /** Hypothesis explored by every Candidate in the Episode. */
  hypothesisId: HypothesisId
  /** Current deterministic Episode lifecycle state. */
  status: EpisodeStatus
  /** Maximum number of Candidates accepted into this pool. */
  candidateLimit: number
  /** Candidate identities in stable ordinal order. */
  candidateIds: CandidateId[]
  /** Unique Pareto finalist when selection has completed. */
  selectedCandidateId?: CandidateId
  /** Study revision that created the Episode. */
  createdRevision: number
  /** Study revision that closed the Episode. */
  closedRevision?: number
}

/** Model-safe summary of one deterministic CandidatePool ranking action. */
export interface CandidatePoolRankingSummary {
  actionId: CandidatePoolActionId
  operation: 'select_candidates' | 'select_finalist'
  episodeId: EpisodeId
  status: 'shortlisted' | 'finalist_selected' | 'closed'
  selectedCandidateIds: CandidateId[]
  finalistCandidateId?: CandidateId
  reportRef: ArtifactRef
  reportSha256: string
  committedRevision: number
}

/** Durable CandidatePool grouped by optimization Episode. */
export interface CandidatePool {
  /** Episodes in durable insertion order. */
  episodes: EpisodeSummary[]
  /** Deterministic Screen Top-K and Pareto decisions in commit order. */
  rankings: CandidatePoolRankingSummary[]
}

/** Durable state of one materialized Candidate. */
export type CandidateStatus =
  | 'materialized'
  | 'screen_passed'
  | 'screen_rejected'
  | 'shortlisted'
  | 'screened_out'
  | 'evaluated'
  | 'pareto_rejected'
  | 'finalist'
  | 'ineligible'
  | 'gate_ready'
  | 'promoted'
  | 'vetoed'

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
  /** Episode CandidatePool containing this Candidate. */
  episodeId: EpisodeId
  /** One-based stable position within the Episode CandidatePool. */
  candidateOrdinal: number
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
export type ExperimentOperation =
  | 'open_episode'
  | 'materialize_candidate'
  | 'screen_candidate'
  | 'select_candidates'
  | 'evaluate_candidate'
  | 'select_finalist'
  | 'evaluate_finalist'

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

/** Revision-fenced request to open one bounded CandidatePool for a hypothesis. */
export interface OpenEpisodeRequest extends ExperimentRequestBase {
  operation: 'open_episode'
  /** Existing mutable hypothesis explored by the Episode. */
  hypothesisId: HypothesisId
  /** Maximum number of Candidates accepted into the Episode. */
  candidateLimit: number
}

/** Revision-fenced request to persist one Candidate Prompt from a mutable Hypothesis. */
export interface MaterializeCandidateRequest extends ExperimentRequestBase {
  operation: 'materialize_candidate'
  /** Open Episode whose CandidatePool receives the Candidate. */
  episodeId: EpisodeId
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
  evaluationProfile: 'static-v1' | 'opt-train-screen-v1'
  /** Required evidence authority for model-backed Screen; omitted defaults to authoritative. */
  evidenceGrade?: EvaluationEvidenceGrade
}

/** Revision-fenced deterministic CandidatePool ranking request. */
export interface CandidatePoolRequest extends ExperimentRequestBase {
  /** Deterministic Screen Top-K or Pareto finalist operation. */
  operation: 'select_candidates' | 'select_finalist'
  /** Episode whose CandidatePool evidence is ranked. */
  episodeId: EpisodeId
}

/** Revision-fenced request to compare one screened Candidate with the current checkpoint. */
export interface EvaluateCandidateRequest extends ExperimentRequestBase {
  operation: 'evaluate_candidate'
  /** Existing Candidate shortlisted by deterministic Screen Top-K. */
  candidateId: CandidateId
  /** Closed model-backed Selection profile. */
  evaluationProfile: 'selection-v1'
}

/** Revision-fenced K-repeat dev Evaluation for one selected Pareto finalist. */
export interface EvaluateFinalistRequest extends ExperimentRequestBase {
  operation: 'evaluate_finalist'
  /** Unique Pareto finalist selected for independent dev validation. */
  candidateId: CandidateId
  /** Closed model-backed independent dev profile. */
  evaluationProfile: 'dev-v1'
}

/** One atomic Candidate materialization, Screen, or Selection Evaluation request. */
export type ExperimentRequest =
  | OpenEpisodeRequest
  | MaterializeCandidateRequest
  | ScreenCandidateRequest
  | CandidatePoolRequest
  | EvaluateCandidateRequest
  | EvaluateFinalistRequest

/** Committed Episode creation and exact Study revision transition. */
export interface EpisodeAction {
  /** Action record schema version. */
  schemaVersion: 1
  /** Stable identity of this committed action. */
  actionId: EpisodeActionId
  /** Study receiving the Episode. */
  studyId: StudyId
  /** Atomic Episode operation performed. */
  operation: 'open_episode'
  /** Kernel-generated Episode identity. */
  episodeId: EpisodeId
  /** Hypothesis explored by the Episode. */
  hypothesisId: HypothesisId
  /** Episode state immediately after creation. */
  status: 'open'
  /** Maximum CandidatePool size. */
  candidateLimit: number
  /** Initial CandidatePool population. */
  candidateCount: 0
  /** Controller Lease authorizing the action. */
  controllerLeaseId: ControllerLeaseId
  /** Controller Lease generation authorizing the action. */
  controllerLeaseGeneration: number
  /** Study revision consumed by the action. */
  previousRevision: number
  /** New monotonic Study revision. */
  newRevision: number
}

/** Committed deterministic CandidatePool ranking and exact Study revision transition. */
export interface CandidatePoolAction {
  /** Action record schema version. */
  schemaVersion: 1
  /** Stable identity of this committed ranking action. */
  actionId: CandidatePoolActionId
  /** Study whose CandidatePool changed. */
  studyId: StudyId
  /** Screen Top-K or Pareto finalist operation. */
  operation: 'select_candidates' | 'select_finalist'
  /** Episode whose CandidatePool changed. */
  episodeId: EpisodeId
  /** Episode status after Top-K/Pareto selection; Screen may close with no viable shortlist. */
  status: 'shortlisted' | 'finalist_selected' | 'closed'
  /** Candidate identities selected by the deterministic ranking. */
  selectedCandidateIds: CandidateId[]
  /** Unique Pareto finalist, present only when finalist selection succeeds. */
  finalistCandidateId?: CandidateId
  /** Immutable aggregate ranking report. */
  reportRef: ArtifactRef
  /** Lowercase SHA-256 of the exact report bytes. */
  reportSha256: string
  /** Controller Lease authorizing the action. */
  controllerLeaseId: ControllerLeaseId
  /** Controller Lease generation authorizing the action. */
  controllerLeaseGeneration: number
  /** Study revision consumed by the action. */
  previousRevision: number
  /** New monotonic Study revision. */
  newRevision: number
}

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
  /** Episode CandidatePool receiving the Candidate. */
  episodeId: EpisodeId
  /** One-based stable position within the Episode CandidatePool. */
  candidateOrdinal: number
  /** Hypothesis tested by the Candidate. */
  hypothesisId: HypothesisId
  /** Durable state immediately after materialization. */
  status: 'materialized'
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

/** Durable lifecycle state of one Evaluation Run. */
export type EvaluationStatus = 'prepared' | 'running' | 'completed' | 'killed' | 'failed'

/** Data authority used by one Evaluation Run. */
export type EvaluationScope = 'screen' | 'selection' | 'development' | 'protected'

/** Closed Evaluation profiles implemented by this slice. */
export type EvaluationProfile = 'static-v1' | 'opt-train-screen-v1' | 'selection-v1' | 'dev-v1' | 'protected-v1'

/** Hard resources reserved and settled by Evaluation Runs. */
export type EvaluationBudgetName = 'episodes' | 'model_calls' | 'screening_samples' | 'selection_samples' | 'development_samples' | 'gate_requests' | 'protected_runs'

/** Research authority carried by model-backed evaluation evidence. */
export type EvaluationEvidenceGrade = 'advisory' | 'authoritative'

/** Execution mechanism selected for one model-backed Evaluation Run. */
export type EvaluationExecutionMode = 'online' | 'batch'

/** Non-secret scalar allowed in a backend-specific durable execution identity. */
export type EvaluationExecutionIdentityValue = string | number | boolean

/** Backend-owned non-secret identity sufficient to reconstruct one evaluator route. */
export type EvaluationExecutionIdentity = Readonly<Record<string, EvaluationExecutionIdentityValue>>

/** Frozen evaluator metadata shared by every model-backed Evaluation profile. */
export interface EvaluationBackendMetadata {
  /** Registered backend selected before budget reservation. */
  evaluatorBackendId: EvaluatorBackendId
  /** Authority of evidence produced by this run. */
  evaluatorEvidenceGrade: EvaluationEvidenceGrade
  /** Online or batch execution mechanism. */
  evaluatorExecutionMode: EvaluationExecutionMode
  /** Backend-owned non-secret route identity persisted by the Kernel. */
  evaluatorExecutionIdentity: EvaluationExecutionIdentity
  /** Model-provider route retained for audit and compatibility with current evidence records. */
  evaluatorProvider: string
  /** Model identity retained for audit and compatibility with current evidence records. */
  evaluatorModel: string
  /** Frozen maximum output-token count. */
  evaluatorMaxTokens: number
  /** Optional frozen sampling temperature. */
  evaluatorTemperature?: number
  /** Optional frozen reasoning effort. */
  evaluatorReasoningEffort?: string
}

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
  /** Initial Screen, Selection, dev, or protected Gate request, or explicit recovery. */
  operation: 'screen_candidate' | 'evaluate_candidate' | 'evaluate_finalist' | 'request_gate' | 'recover'
  /** Durable Evaluation Run identity that survives Job loss. */
  evaluationRunId: EvaluationRunId
  /** Candidate evaluated by the run. */
  candidateId: CandidateId
  /** Whether this run is a Screen, Selection comparison, dev comparison, or protected Gate. */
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
  /** Frozen opt_train Screen identities, present only for opt-train-screen-v1. */
  screen?: {
    checkpointArtifactRef: ArtifactRef
    checkpointSha256: string
    candidateArtifactRef: ArtifactRef
    candidateSha256: string
    manifestArtifactRef: ArtifactRef
    manifestSha256: string
    sampleCount: number
    /** The single paired repeat required by opt-train-screen-v1. */
    repeatCount: number
  } & EvaluationBackendMetadata
  /** Frozen Selection identities, present only for selection-v1. */
  selection?: {
    checkpointArtifactRef: ArtifactRef
    checkpointSha256: string
    candidateArtifactRef: ArtifactRef
    candidateSha256: string
    manifestArtifactRef: ArtifactRef
    manifestSha256: string
    sampleCount: number
    /** Frozen paired repeat count between three and five. */
    repeatCount: number
  } & EvaluationBackendMetadata
  /** Frozen independent dev identities, present only for dev-v1. */
  development?: {
    checkpointArtifactRef: ArtifactRef
    checkpointSha256: string
    candidateArtifactRef: ArtifactRef
    candidateSha256: string
    manifestArtifactRef: ArtifactRef
    manifestSha256: string
    sampleCount: number
    /** Frozen paired repeat count between three and five. */
    repeatCount: number
  } & EvaluationBackendMetadata
  /** Protected execution metadata without manifest identity or sample content. */
  protected?: ({
    sampleCount: number
    /** Frozen paired repeat count between three and five. */
    repeatCount: number
  } & EvaluationBackendMetadata)
  /** Controller Lease authorizing the launch. */
  controllerLeaseId: ControllerLeaseId
  /** Controller Lease generation authorizing the launch. */
  controllerLeaseGeneration: number
  /** Study revision consumed by the launch action. */
  previousRevision: number
  /** New monotonic Study revision after durable preparation. */
  newRevision: number
}

/** Revision-fenced request for an approved protected Gate evaluation. */
export interface GateRequest extends ExperimentRequestBase {
  /** Sole gate-ready finalist backed by an eligible independent-dev decision. */
  candidateId: CandidateId
}

/** Public result of one experiment request. */
export type ExperimentAction = EpisodeAction | CandidateAction | CandidatePoolAction | EvaluationAction

/** Explicit retry request for a lost non-terminal or safely retryable terminal Evaluation. */
export interface EvaluationRecoveryRequest {
  /** Study containing the recoverable Evaluation Run. */
  studyId: StudyId
  /** Current monotonic Study revision expected by the caller. */
  expectedRevision: number
  /** Retry-stable idempotency key for one recovery attempt. */
  idempotencyKey: string
  /** Durable run whose missing work and frozen evaluator route must be retained. */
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
  /** Aggregate metrics for completed Screen or Selection runs; protected values stay private. */
  metrics?: AggregateMetric[]
  /** Opaque aggregate evidence, present only on completion. */
  evidenceRef?: ArtifactRef
  /** Opaque opt_val-only causal evidence produced by a completed Selection run. */
  causalEvidenceRef?: ArtifactRef
  /** Deterministic opt_val/dev eligibility result for a completed finalist run. */
  finalistDecision?: {
    decision: 'eligible' | 'reject'
    reasonCode: string
    gateBand: 'low' | 'mid' | 'high'
    reasonCodes: string[]
    decisionHash: string
    reportRef: ArtifactRef
  }
  /** Stable failure or cancellation reason, absent on completion. */
  reasonCode?: string
  /** Deterministic protected decision, present only for a completed protected run. */
  gateDecision?: {
    decision: 'pass' | 'veto'
    reasonCode: string
    decisionHash: string
    /** Paired repeat count between three and five. */
    repeatCount: number
    promoted: boolean
  }
  /** Promotion certificate present only on completed protected pass. */
  completionCertificate?: PromotionCompletionCertificate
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
  /** Registered backend used by a model-backed run; absent for static-v1. */
  evaluatorBackendId?: EvaluatorBackendId
  /** Evidence authority used by a model-backed run; absent for static-v1. */
  evaluatorEvidenceGrade?: EvaluationEvidenceGrade
  /** Execution mechanism used by a model-backed run; absent for static-v1. */
  evaluatorExecutionMode?: EvaluationExecutionMode
  /** Frozen trusted opt_train Screen manifest identity, present only for model-backed Screen. */
  screenManifestSha256?: string
  /** Frozen trusted Selection manifest identity, present only for selection-v1. */
  selectionManifestSha256?: string
  /** Frozen trusted independent dev manifest identity, present only for dev-v1. */
  devManifestSha256?: string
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
  /** Protected pass/veto summary without protected metrics or evidence reference. */
  gateDecision?: {
    decision: 'pass' | 'veto'
    reasonCode: string
    decisionHash: string
    /** Paired repeat count between three and five. */
    repeatCount: number
    promoted: boolean
  }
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
export type AllowedActionKind = 'propose_hypothesis' | 'request_experiment' | 'choose_direction' | 'request_gate' | 'recover' | 'complete_goal' | 'stop'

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

/** Stable reason emitted when no complete Candidate funnel fits remaining hard budgets. */
export type ExhaustionReasonCode = 'NEXT_EPISODE_BUDGET_INSUFFICIENT'

/** Fields shared by every deterministic terminal Completion Certificate. */
export interface CompletionCertificateBase {
  /** Certificate payload schema version. */
  schemaVersion: 1
  /** Content-derived certificate identity. */
  certificateId: CompletionCertificateId
  /** SHA-256 of the private canonical certificate body. */
  certificateSha256: string
  /** Terminal Study covered by the certificate. */
  studyId: StudyId
  /** Terminal Study revision covered by the certificate. */
  studyRevision: number
  /** Harness Goal bound by the terminal Controller action. */
  goalId: GoalId
  /** SHA-256 of the exact Goal objective frozen by the provider. */
  goalObjectiveSha256: string
  /** Hash of hard-budget counters and terminal reservations. */
  budgetAuditSha256: string
  /** Hash of every Study-owned public and private Artifact identity. */
  artifactManifestSha256: string
}

/** Deterministic, model-safe proof that one governed promotion completed a Study. */
export interface PromotionCompletionCertificate extends CompletionCertificateBase {
  terminalState: 'completed'
  outcome: 'promoted'
  /** Promoted Candidate identity. */
  candidateId: CandidateId
  /** Protected Evaluation Run whose passing Gate authorized promotion. */
  evaluationRunId: EvaluationRunId
  /** Hash of public Evaluation, ranking, causal, finalist, and Gate facts. */
  metricsSummarySha256: string
  /** Hash of the authoritative protected Gate decision. */
  protectedDecisionSha256: string
}

/** Deterministic proof that remaining hard budgets cannot fund another full funnel. */
export interface ExhaustionCompletionCertificate extends CompletionCertificateBase {
  terminalState: 'exhausted'
  outcome: 'exhausted'
  /** Directive that atomically terminated the Study. */
  directiveId: DirectiveId
  /** Failed Episode whose aggregate evidence supports the stop decision. */
  episodeId: EpisodeId
  /** Hypothesis explored by the failed Episode. */
  hypothesisId: HypothesisId
  /** Stable deterministic reasons for exhaustion. */
  reasonCodes: ExhaustionReasonCode[]
  /** Hard counters that cannot fund the minimum next funnel. */
  insufficientBudgetNames: string[]
  /** Hash of requirements, remaining budgets, and cited aggregate evidence. */
  exhaustionSummarySha256: string
}

/** Deterministic terminal proof accepted by Goal completion policy. */
export type CompletionCertificate =
  | PromotionCompletionCertificate
  | ExhaustionCompletionCertificate

/** Trusted live-Goal identity used by the completion policy. */
export interface GoalCompletionAuthorizationRequest {
  /** Exact Goal identity returned by the Goal service. */
  goalId: GoalId
  /** Exact current Goal revision checked before authorization. */
  goalRevision: number
  /** Caller-owned cancellation for Kernel revalidation. */
  signal?: AbortSignal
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
  /** Always false: protected inputs are excluded. */
  protectedInputsIncluded: false
  /** Always false: protected evaluator outputs are excluded. */
  protectedOutputsIncluded: false
}

/** Promoted Candidate identity without protected metrics or evidence content. */
export interface PromotionSummary {
  candidateId: CandidateId
  evaluationRunId: EvaluationRunId
  prompt: CandidatePromptIdentity
  protectedDecisionHash: string
  promotedRevision: number
}

/** One aggregate failure cluster prioritized for the next research round. */
export interface CausalReflectionCluster {
  clusterId: string
  unresolvedCount: number
  newRegressionCount: number
  persistentFailureCount: number
  unstableCount: number
}

/** Protected-safe aggregate evidence for the next autonomous research round. */
export interface CausalReflectionSummary {
  schemaVersion: 1
  prioritizedFailingClusters: CausalReflectionCluster[]
  unclusteredFailureCount: number
  parseFailureCount: number
  candidateHardValidityBps: number
  deltaCombinedScoreBps: {
    overall: number
    target: number
    guard: number
  }
  transitionCounts: {
    fixedBadcase: number
    newRegression: number
    persistentFailure: number
  }
}

/** Aggregate opt_val-only causal result for one Candidate. */
export interface CausalLedgerSummary {
  evaluationRunId: EvaluationRunId
  candidateId: CandidateId
  hypothesisId: HypothesisId
  hypothesisOutcome: 'supported' | 'rejected' | 'inconclusive'
  alignedSampleCount: number
  outcomeCounts: Record<'fixed_badcase' | 'new_regression' | 'persistent_failure' | 'retained_correct' | 'unstable', number>
  clusterOutcomes: Array<{
    clusterId: string
    outcomeCounts: Record<string, number>
  }>
  reflection: CausalReflectionSummary
  evidenceRef: ArtifactRef
  committedRevision: number
}

/** Aggregate K-repeat opt_val/dev eligibility decision for one Pareto finalist. */
export interface FinalistDecisionSummary {
  evaluationRunId: EvaluationRunId
  candidateId: CandidateId
  episodeId: EpisodeId
  decision: 'eligible' | 'reject'
  reasonCode: string
  gateBand: 'low' | 'mid' | 'high'
  reasonCodes: string[]
  decisionHash: string
  reportRef: ArtifactRef
  committedRevision: number
}

/** Revision-fenced blind snapshot returned by the deterministic kernel. */
export interface Observation {
  /** Observation schema version. */
  schemaVersion: 12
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
  /** Durable Episode and CandidatePool state. */
  candidatePool: CandidatePool
  /** Materialized Candidate identities and lineage without Prompt content. */
  frontier: CandidateFrontier
  /** Durable aggregate evaluation runs without samples or worker diagnostics. */
  evaluations: EvaluationSummary[]
  /** Selection-only causal evidence summaries without sample identities or content. */
  causalLedger: CausalLedgerSummary[]
  /** Independent dev eligibility decisions for Pareto finalists. */
  finalistDecisions: FinalistDecisionSummary[]
  /** Agent-selected evidence-grounded continuation decisions in commit order. */
  directives: ContinuationDirectiveSummary[]
  /** Atomic promoted Candidate, absent before a protected Gate pass. */
  promotion: PromotionSummary | null
  /** Revalidated promotion or hard-budget exhaustion certificate, absent before a terminal outcome. */
  completionCertificate: CompletionCertificate | null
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
  | 'EPISODE_SCHEMA_INVALID'
  | 'INVALID_EPISODE_ID'
  | 'EPISODE_NOT_FOUND'
  | 'EPISODE_NOT_OPEN'
  | 'EPISODE_ALREADY_OPEN'
  | 'EPISODE_HYPOTHESIS_MISMATCH'
  | 'DIRECTIVE_SCHEMA_INVALID'
  | 'DIRECTIVE_NOT_ALLOWED'
  | 'DIRECTIVE_EVIDENCE_REQUIRED'
  | 'EXHAUSTION_NOT_PROVEN'
  | 'EXHAUSTION_REQUIRED'
  | 'EPISODE_NOT_CONTINUABLE'
  | 'CONTINUATION_DIRECTIVE_REQUIRED'
  | 'CANDIDATE_POOL_FULL'
  | 'CANDIDATE_POOL_SCHEMA_INVALID'
  | 'CANDIDATE_POOL_INSUFFICIENT'
  | 'CANDIDATE_POOL_INCOMPLETE'
  | 'CANDIDATE_NOT_SHORTLISTED'
  | 'EPISODE_NOT_SELECTING'
  | 'PARETO_POLICY_INVALID'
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
  | 'SCREEN_MANIFEST_INVALID'
  | 'SELECTION_MANIFEST_INVALID'
  | 'DEV_MANIFEST_INVALID'
  | 'FINALIST_POLICY_INVALID'
  | 'FINALIST_EVIDENCE_INSUFFICIENT'
  | 'CANDIDATE_NOT_FINALIST'
  | 'EPISODE_FINALIST_MISMATCH'
  | 'EVALUATION_ALREADY_RUNNING'
  | 'EVALUATION_RECOVERY_REQUIRED'
  | 'EVALUATOR_ROUTE_REQUIRED'
  | 'EVALUATOR_BACKEND_DUPLICATE'
  | 'EVALUATOR_BACKEND_INVALID'
  | 'EVALUATOR_BACKEND_MISSING'
  | 'EVALUATOR_BACKEND_UNAVAILABLE'
  | 'EVALUATOR_BACKEND_AMBIGUOUS'
  | 'EVALUATOR_BACKEND_MISMATCH'
  | 'EVALUATOR_RESULT_INVALID'
  | 'EVALUATOR_REQUEST_FAILED'
  | 'EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS'
  | 'EVALUATOR_UPLOAD_FAILED'
  | 'EVALUATOR_QUERY_RETRY_EXHAUSTED'
  | 'EVALUATOR_RESULT_DOWNLOAD_FAILED'
  | 'EVALUATOR_CREDENTIAL_UNAVAILABLE'
  | 'EVALUATOR_EVIDENCE_INSUFFICIENT'
  | 'GATE_SCHEMA_INVALID'
  | 'CANDIDATE_NOT_GATE_READY'
  | 'GATE_FINALIST_INVALID'
  | 'CANDIDATE_ALREADY_PROMOTED'
  | 'PROTECTED_MANIFEST_INVALID'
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
  | 'COMPLETION_CERTIFICATE_NOT_FOUND'
  | 'COMPLETION_CERTIFICATE_INVALID'
  | 'COMPLETION_CERTIFICATE_AMBIGUOUS'
  | 'GOAL_OBJECTIVE_MISMATCH'
  | 'DATASET_SOURCE_NOT_FOUND'
  | 'DATASET_SOURCE_OUTSIDE_WORKSPACE'
  | 'DATASET_SOURCE_LINK_FORBIDDEN'
  | 'DATASET_SOURCE_CHANGED'
  | 'DATASET_SOURCE_TOO_LARGE'
  | 'DATASET_SOURCE_EXPIRED'
  | 'DATASET_ENCODING_INVALID'
  | 'DATASET_JSONL_INVALID'
  | 'DATASET_SCHEMA_INVALID'
  | 'DATASET_BUDGET_INSUFFICIENT'
  | 'DATASET_EMPTY'
  | 'DATASET_SAMPLE_DUPLICATE'
  | 'DATASET_SPLIT_OVERLAP'
  | 'DATASET_IMPORT_PREVIEW_STALE'
  | 'DATASET_IMPORT_ALREADY_COMMITTED'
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
    /** Redacted human-authorized dataset import that created one immutable Study. */
    'prompt-optimization/datasets-imported': {
      version: 1
      actionId: DatasetImportActionId
      studyId: StudyId
      revision: number
      workspaceId: WorkspaceId
      sampleCounts: Record<DatasetSplit, number>
    }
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
    /** Private-data-safe reconstruction record appended before one opt_train Screen model dispatch. */
    'prompt-optimization/screen-evaluation-llm-request': {
      version: 1
      studyId: StudyId
      evaluationRunId: EvaluationRunId
      candidateId: CandidateId
      attempt: number
      callId: EvaluationCallId
      arm: 'baseline' | 'candidate'
      repeatIndex: number
      requestTemplate: 'segmentation-slash-v1'
      promptArtifactRef: ArtifactRef
      screenManifestRef: ArtifactRef
      screenManifestSha256: string
      evaluatorBackendId: EvaluatorBackendId
      evaluatorEvidenceGrade: EvaluationEvidenceGrade
      evaluatorExecutionMode: EvaluationExecutionMode
      evaluatorProvider: string
      evaluatorModel: string
      evaluatorMaxTokens: number
      evaluatorTemperature?: number
      evaluatorReasoningEffort?: string
      systemPromptSha256: string
      userPromptSha256: string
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
      requestTemplate: 'segmentation-slash-v1'
      promptArtifactRef: ArtifactRef
      selectionManifestRef: ArtifactRef
      selectionManifestSha256: string
      evaluatorBackendId: EvaluatorBackendId
      evaluatorEvidenceGrade: EvaluationEvidenceGrade
      evaluatorExecutionMode: EvaluationExecutionMode
      evaluatorProvider: string
      evaluatorModel: string
      evaluatorMaxTokens: number
      evaluatorTemperature?: number
      evaluatorReasoningEffort?: string
      systemPromptSha256: string
      userPromptSha256: string
    }
    /** Private-data-safe reconstruction record appended before one independent dev dispatch. */
    'prompt-optimization/development-evaluation-llm-request': {
      version: 1
      studyId: StudyId
      evaluationRunId: EvaluationRunId
      candidateId: CandidateId
      attempt: number
      callId: EvaluationCallId
      arm: 'baseline' | 'candidate'
      repeatIndex: number
      requestTemplate: 'segmentation-slash-v1'
      promptArtifactRef: ArtifactRef
      devManifestRef: ArtifactRef
      devManifestSha256: string
      evaluatorBackendId: EvaluatorBackendId
      evaluatorEvidenceGrade: EvaluationEvidenceGrade
      evaluatorExecutionMode: EvaluationExecutionMode
      evaluatorProvider: string
      evaluatorModel: string
      evaluatorMaxTokens: number
      evaluatorTemperature?: number
      evaluatorReasoningEffort?: string
      systemPromptSha256: string
      userPromptSha256: string
    }
    /** Private-data-safe reconstruction record for one protected evaluator dispatch. */
    'prompt-optimization/protected-evaluation-llm-request': {
      version: 1
      studyId: StudyId
      evaluationRunId: EvaluationRunId
      candidateId: CandidateId
      attempt: number
      callId: EvaluationCallId
      arm: 'baseline' | 'candidate'
      repeatIndex: number
      requestTemplate: 'segmentation-slash-v1'
      promptArtifactRef: ArtifactRef
      protectedManifestRef: ArtifactRef
      protectedManifestSha256: string
      evaluatorBackendId: EvaluatorBackendId
      evaluatorEvidenceGrade: EvaluationEvidenceGrade
      evaluatorExecutionMode: EvaluationExecutionMode
      evaluatorProvider: string
      evaluatorModel: string
      evaluatorMaxTokens: number
      evaluatorTemperature?: number
      evaluatorReasoningEffort?: string
      systemPromptSha256: string
      userPromptSha256: string
    }
  }
}
