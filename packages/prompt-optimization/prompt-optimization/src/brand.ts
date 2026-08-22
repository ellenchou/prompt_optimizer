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
