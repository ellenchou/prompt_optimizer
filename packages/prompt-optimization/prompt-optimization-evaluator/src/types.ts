/** Prompt Optimization evaluator provider vocabulary. @module @deepseek-ai/dsh-prompt-optimization-evaluator/types */

import type { Agent } from '@deepseek-ai/dsh-agent'
import type {
  ArtifactRef,
  CandidateId,
  EvaluationCallId,
  EvaluatorBackendId,
  EvaluationEvidenceGrade,
  EvaluationExecutionIdentity,
  EvaluationExecutionIdentityValue,
  EvaluationExecutionMode,
  EvaluationProfile,
  EvaluationRunId,
  EvaluationScope,
  StudyId,
} from '@deepseek-ai/dsh-prompt-optimization'

/** Research authority carried by evaluator evidence. */
export type EvaluatorEvidenceGrade = EvaluationEvidenceGrade

/** Execution mechanism used by an evaluator backend. */
export type EvaluatorExecutionMode = EvaluationExecutionMode

/** Non-secret scalar persisted to reconstruct one backend execution. */
export type EvaluatorExecutionIdentityValue = EvaluationExecutionIdentityValue

/** Backend-owned, non-secret execution identity frozen by the Kernel. */
export type EvaluatorExecutionIdentity = EvaluationExecutionIdentity

/** Durable backend identity selected before an Evaluation Run is prepared. */
export interface PreparedEvaluator {
  /** Stable registered backend identity. */
  readonly backendId: EvaluatorBackendId
  /** Research authority of evidence produced by this backend. */
  readonly evidenceGrade: EvaluatorEvidenceGrade
  /** Online or batch execution mechanism. */
  readonly executionMode: EvaluatorExecutionMode
  /** Backend-owned non-secret fields required to reproduce the exact request route. */
  readonly executionIdentity: EvaluatorExecutionIdentity
}

/** Inputs used by a backend to freeze one Evaluation Run's execution identity. */
export interface EvaluatorPrepareRequest {
  readonly evaluationScope: EvaluationScope
  readonly evaluationProfile: Exclude<EvaluationProfile, 'static-v1'>
  readonly signal?: AbortSignal
}

/** Immutable Prompt Artifact supplied to an evaluator. */
export interface EvaluatorPrompt {
  readonly artifactRef: ArtifactRef
  readonly sha256: string
  readonly systemPrompt: string
}

/** Private manifest identity supplied to an evaluator backend. */
export interface EvaluatorManifest {
  readonly artifactRef: ArtifactRef
  readonly sha256: string
  readonly sampleCount: number
  readonly repeatCount: number
}

/** One deterministic missing call in a paired Evaluation Run. */
export interface EvaluatorCall {
  readonly callId: EvaluationCallId
  readonly arm: 'baseline' | 'candidate'
  readonly repeatIndex: number
}

/** Complete private work passed to one selected evaluator backend. */
export interface EvaluatorExecutionRequest {
  readonly agent: Agent
  readonly evaluator: PreparedEvaluator
  readonly studyId: StudyId
  readonly evaluationRunId: EvaluationRunId
  readonly candidateId: CandidateId
  readonly evaluationScope: EvaluationScope
  readonly evaluationProfile: Exclude<EvaluationProfile, 'static-v1'>
  readonly attempt: number
  readonly requestTemplate: 'segmentation-slash-v1'
  readonly checkpointPrompt: EvaluatorPrompt
  readonly candidatePrompt: EvaluatorPrompt
  readonly manifest: EvaluatorManifest
  readonly userPrompt: string
  readonly calls: readonly EvaluatorCall[]
  readonly signal: AbortSignal
}

/** One completed evaluator output, still private until the Kernel scores it. */
export interface EvaluatorCallResult {
  readonly callId: EvaluationCallId
  readonly outputText: string
}

/** Complete output set for one evaluator execution request. */
export interface EvaluatorExecutionResult {
  readonly calls: readonly EvaluatorCallResult[]
}

/** Swappable Prompt Optimization evaluator implementation. */
export interface PromptOptimizationEvaluatorBackend {
  readonly id: EvaluatorBackendId
  readonly evidenceGrade: EvaluatorEvidenceGrade
  readonly executionMode: EvaluatorExecutionMode
  readonly supportsCancellation: boolean
  readonly supportsRecovery: boolean
  /** Cheap local readiness check; it must not make network calls. */
  available(): boolean
  /** Resolve deployment and Agent settings into a non-secret durable identity. */
  prepare(agent: Agent, request: EvaluatorPrepareRequest): Promise<EvaluatorExecutionIdentity>
  /** Execute every requested call and return exactly one private output for each call identity. */
  execute(request: EvaluatorExecutionRequest): Promise<EvaluatorExecutionResult>
}
