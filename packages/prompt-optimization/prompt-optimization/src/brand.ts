/** Branded Prompt Optimization identities. @module @deepseek-ai/dsh-prompt-optimization/brand */

import type { Branded } from '@deepseek-ai/dsh-brand'

/** Identifies one durable optimization study across Harness and kernel processes. */
export type StudyId = Branded<'PromptOptimizationStudyId'>

/**
 * Brand an already-validated string as a {@link StudyId}.
 * @param id - validated study identity.
 * @returns the same string with its compile-time study brand.
 */
export function StudyId(id: string): StudyId {
  return id as StudyId
}

/** Identifies one durable hypothesis ledger entry within one study. */
export type HypothesisId = Branded<'PromptOptimizationHypothesisId'>

/**
 * Brand an already-validated caller-provided string as a {@link HypothesisId}.
 * @param id - validated hypothesis identity.
 * @returns the same string with its compile-time hypothesis brand.
 */
export function HypothesisId(id: string): HypothesisId {
  return id as HypothesisId
}

/** Identifies one committed hypothesis action across the RPC boundary. */
export type HypothesisActionId = Branded<'PromptOptimizationHypothesisActionId'>

/**
 * Brand an already-validated string as a {@link HypothesisActionId}.
 * @param id - validated committed-action identity.
 * @returns the same string with its compile-time action brand.
 */
export function HypothesisActionId(id: string): HypothesisActionId {
  return id as HypothesisActionId
}


/** Identifies immutable content in the Prompt Optimization Artifact Store. */
export type ArtifactRef = Branded<'PromptOptimizationArtifactRef'>

/**
 * Brand an already-validated content-addressed artifact reference.
 * @param ref - validated `artifact:sha256:` reference.
 * @returns the same string with its compile-time Artifact brand.
 */
export function ArtifactRef(ref: string): ArtifactRef {
  return ref as ArtifactRef
}

/** Identifies one durable Candidate within a Study. */
export type CandidateId = Branded<'PromptOptimizationCandidateId'>

/**
 * Brand an already-validated Kernel-generated Candidate identity.
 * @param id - validated Candidate identity.
 * @returns the same string with its compile-time Candidate brand.
 */
export function CandidateId(id: string): CandidateId {
  return id as CandidateId
}

/** Identifies one Candidate materialization action. */
export type CandidateActionId = Branded<'PromptOptimizationCandidateActionId'>

/**
 * Brand an already-validated Candidate action identity.
 * @param id - validated committed-action identity.
 * @returns the same string with its compile-time action brand.
 */
export function CandidateActionId(id: string): CandidateActionId {
  return id as CandidateActionId
}

/** Identifies one durable Controller Lease generation. */
export type ControllerLeaseId = Branded<'PromptOptimizationControllerLeaseId'>

/**
 * Brand an already-validated string as a {@link ControllerLeaseId}.
 * @param id - validated Controller Lease identity.
 * @returns the same string with its compile-time lease brand.
 */
export function ControllerLeaseId(id: string): ControllerLeaseId {
  return id as ControllerLeaseId
}

/** Identifies one committed Controller Lease action. */
export type ControllerLeaseActionId = Branded<'PromptOptimizationControllerLeaseActionId'>

/**
 * Brand an already-validated string as a {@link ControllerLeaseActionId}.
 * @param id - validated Controller Lease action identity.
 * @returns the same string with its compile-time action brand.
 */
export function ControllerLeaseActionId(id: string): ControllerLeaseActionId {
  return id as ControllerLeaseActionId
}

/** Identifies one durable Candidate evaluation run. */
export type EvaluationRunId = Branded<'PromptOptimizationEvaluationRunId'>

/**
 * Brand an already-validated Kernel-generated evaluation run identity.
 * @param id - validated durable evaluation run identity.
 * @returns the same string with its compile-time evaluation run brand.
 */
export function EvaluationRunId(id: string): EvaluationRunId {
  return id as EvaluationRunId
}

/** Identifies one deterministic model call within a Selection Evaluation Run. */
export type EvaluationCallId = Branded<'PromptOptimizationEvaluationCallId'>

/**
 * Brand an already-validated Selection call identity.
 * @param id - validated deterministic evaluation call identity.
 * @returns the same string with its compile-time call brand.
 */
export function EvaluationCallId(id: string): EvaluationCallId {
  return id as EvaluationCallId
}

/** Identifies one durable evaluation launch or recovery action. */
export type EvaluationActionId = Branded<'PromptOptimizationEvaluationActionId'>

/**
 * Brand an already-validated evaluation action identity.
 * @param id - validated evaluation launch or recovery identity.
 * @returns the same string with its compile-time evaluation action brand.
 */
export function EvaluationActionId(id: string): EvaluationActionId {
  return id as EvaluationActionId
}

/** Identifies one exactly-once evaluation settlement. */
export type EvaluationSettlementId = Branded<'PromptOptimizationEvaluationSettlementId'>

/**
 * Brand an already-validated evaluation settlement identity.
 * @param id - validated evaluation settlement identity.
 * @returns the same string with its compile-time settlement brand.
 */
export function EvaluationSettlementId(id: string): EvaluationSettlementId {
  return id as EvaluationSettlementId
}
