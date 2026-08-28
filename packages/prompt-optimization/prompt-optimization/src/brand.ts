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

/** Identifies one durable optimization Episode and its bounded CandidatePool. */
export type EpisodeId = Branded<'PromptOptimizationEpisodeId'>

/**
 * Brand an already-validated Kernel-generated Episode identity.
 * @param id - validated Episode identity.
 * @returns the same string with its compile-time Episode brand.
 */
export function EpisodeId(id: string): EpisodeId {
  return id as EpisodeId
}

/** Identifies one committed Episode mutation. */
export type EpisodeActionId = Branded<'PromptOptimizationEpisodeActionId'>

/**
 * Brand an already-validated Episode action identity.
 * @param id - validated Episode action identity.
 * @returns the same string with its compile-time action brand.
 */
export function EpisodeActionId(id: string): EpisodeActionId {
  return id as EpisodeActionId
}


/** Identifies one committed CandidatePool ranking action. */
export type CandidatePoolActionId = Branded<'PromptOptimizationCandidatePoolActionId'>

/**
 * Brand an already-validated CandidatePool action identity.
 * @param id - validated CandidatePool action identity.
 * @returns the same string with its compile-time action brand.
 */
export function CandidatePoolActionId(id: string): CandidatePoolActionId {
  return id as CandidatePoolActionId
}

/** Identifies one durable continuation directive. */
export type DirectiveId = Branded<'PromptOptimizationDirectiveId'>

/**
 * Brand an already-validated Kernel-generated continuation directive identity.
 * @param id - validated directive identity.
 * @returns the same string with its compile-time directive brand.
 */
export function DirectiveId(id: string): DirectiveId {
  return id as DirectiveId
}

/** Identifies one committed continuation directive action. */
export type DirectiveActionId = Branded<'PromptOptimizationDirectiveActionId'>

/**
 * Brand an already-validated continuation action identity.
 * @param id - validated directive action identity.
 * @returns the same string with its compile-time action brand.
 */
export function DirectiveActionId(id: string): DirectiveActionId {
  return id as DirectiveActionId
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

/** Identifies one deterministic promotion completion certificate. */
export type CompletionCertificateId = Branded<'PromptOptimizationCompletionCertificateId'>

/**
 * Brand an already-validated completion certificate identity.
 * @param id - validated `completion-certificate-<sha256>` identity.
 * @returns the same string with its compile-time certificate brand.
 */
export function CompletionCertificateId(id: string): CompletionCertificateId {
  return id as CompletionCertificateId
}
/** Identifies one opaque Workspace dataset source selected by a human. */
export type DatasetSourceHandleId = Branded<'PromptOptimizationDatasetSourceHandleId'>

/**
 * Brand an already-validated dataset source handle.
 * @param id - validated opaque source handle.
 * @returns the same string with its compile-time source-handle brand.
 */
export function DatasetSourceHandleId(id: string): DatasetSourceHandleId {
  return id as DatasetSourceHandleId
}

/** Identifies one short-lived validated dataset import preview. */
export type DatasetImportPreviewId = Branded<'PromptOptimizationDatasetImportPreviewId'>

/**
 * Brand an already-validated dataset import preview identity.
 * @param id - validated preview identity.
 * @returns the same string with its compile-time preview brand.
 */
export function DatasetImportPreviewId(id: string): DatasetImportPreviewId {
  return id as DatasetImportPreviewId
}

/** Identifies one committed dataset import action. */
export type DatasetImportActionId = Branded<'PromptOptimizationDatasetImportActionId'>

/**
 * Brand an already-validated dataset import action identity.
 * @param id - validated import action identity.
 * @returns the same string with its compile-time import-action brand.
 */
export function DatasetImportActionId(id: string): DatasetImportActionId {
  return id as DatasetImportActionId
}

/** Identifies one private sample within an imported dataset manifest. */
export type SampleId = Branded<'PromptOptimizationSampleId'>

/**
 * Brand an already-validated private sample identity.
 * @param id - validated private sample identity.
 * @returns the same string with its compile-time sample brand.
 */
export function SampleId(id: string): SampleId {
  return id as SampleId
}

/** Identifies one registered Prompt Optimization evaluator backend. */
export type EvaluatorBackendId = Branded<'PromptOptimizationEvaluatorBackendId'>

/**
 * Brand an already-validated evaluator backend identity.
 * @param id - validated backend identity.
 * @returns the same string with its compile-time evaluator backend brand.
 */
export function EvaluatorBackendId(id: string): EvaluatorBackendId {
  return id as EvaluatorBackendId
}
