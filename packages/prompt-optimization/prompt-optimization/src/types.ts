/** Public Prompt Optimization service vocabulary. @module @deepseek-ai/dsh-prompt-optimization/types */

import type { HypothesisActionId, HypothesisId, StudyId } from './brand.ts'

/** Durable lifecycle states visible in a blind study observation. */
export type StudyState =
  | 'ready'
  | 'exploring'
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
  evidenceRef: string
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
  evidenceRefs: string[]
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
  evidenceRefs: string[]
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
  /** Study revision consumed by the transaction. */
  previousRevision: number
  /** New monotonic study revision. */
  newRevision: number
}

/** One hard resource counter enforced by the deterministic kernel. */
export interface BudgetCounter {
  /** Stable resource name. */
  name: string
  /** Non-negative hard limit. */
  hardLimit: number
  /** Amount already committed. */
  used: number
  /** Exact `hardLimit - used` remainder. */
  remaining: number
}

/** Hard-budget snapshot included in an observation. */
export interface BudgetSnapshot {
  /** Ordered resource counters. */
  counters: BudgetCounter[]
}

/** Closed action names the deterministic kernel recognizes in this phase. */
export type AllowedActionKind = 'propose_hypothesis' | 'request_experiment' | 'stop'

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
}

/** Revision-fenced blind snapshot returned by the deterministic kernel. */
export interface Observation {
  /** Observation schema version. */
  schemaVersion: 1
  /** Durable study identity. */
  studyId: StudyId
  /** Current monotonic study revision. */
  revision: number
  /** Current deterministic lifecycle state. */
  state: StudyState
  /** Human-authored optimization objective. */
  objective: string
  /** Identity of the current prompt without prompt content. */
  prompt: { sha256: string }
  /** Ordered model-safe aggregate metrics. */
  aggregateMetrics: AggregateMetric[]
  /** Ordered aggregate failure clusters. */
  failureClusters: FailureCluster[]
  /** Ordered hypothesis ledger summaries. */
  hypotheses: Hypothesis[]
  /** Current hard-budget counters. */
  budget: BudgetSnapshot
  /** Research directions and authority derived for this revision. */
  allowedActions: AllowedAction[]
  /** Opaque aggregate artifact identities; never filesystem locators. */
  artifactRefs: string[]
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
  | 'UNKNOWN_REFERENCE'
  | 'FORBIDDEN_ARTIFACT_REF'
  | 'ACTION_NOT_ALLOWED'
  | 'INVALID_STATE'
  | 'OBSERVATION_LEAK'
  | 'BACKEND_UNAVAILABLE'
  | 'BACKEND_PROTOCOL_ERROR'
  | 'BACKEND_TIMEOUT'
  | 'CANCELLED'
