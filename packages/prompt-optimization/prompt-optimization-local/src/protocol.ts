/** Local Python-kernel wire validation. @module @deepseek-ai/dsh-prompt-optimization-local/protocol */

import { z } from 'zod'
import {
  HypothesisActionId,
  HypothesisId,
  StudyId,
  type HypothesisAction,
  type Observation,
  type PromptOptimizationErrorDetail,
} from '@deepseek-ai/dsh-prompt-optimization'

const artifactRef = z.string().regex(/^artifact:sha256:[0-9a-f]{64}$/)
const scalar = z.union([z.string(), z.number(), z.boolean(), z.null()])
const errorDetail = z.union([scalar, z.array(z.string())])
const positiveSafeInteger = z.number().int().positive().max(Number.MAX_SAFE_INTEGER)
const hypothesisStates = z.enum(['proposed', 'active', 'supported', 'rejected', 'inconclusive', 'retired'])
const hypothesisOperations = z.enum(['propose', 'revise', 'retire'])
const clusterReference = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/)
const actionId = z.string().regex(/^hypothesis-action-[0-9a-f]{64}$/)
const actionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: actionId,
  study_id: clusterReference,
  hypothesis_id: clusterReference,
  operation: hypothesisOperations,
  status: hypothesisStates,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => value.operation !== 'propose' || value.status === 'proposed')
  .refine(value => value.operation !== 'revise' || value.status === 'proposed' || value.status === 'active')
  .refine(value => value.operation !== 'retire' || value.status === 'retired')

const observationSchema = z.strictObject({
  schema_version: z.literal(1),
  study_id: clusterReference,
  revision: positiveSafeInteger,
  state: z.enum(['ready', 'exploring', 'gate_ready', 'completed', 'exhausted', 'blocked', 'failed']),
  objective: z.string().min(1),
  prompt: z.strictObject({ sha256: z.string().regex(/^[0-9a-f]{64}$/) }),
  aggregate_metrics: z.record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER)),
  failure_clusters: z.array(z.strictObject({
    cluster_id: clusterReference,
    label: z.string().min(1),
    count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    rate_bps: z.number().int().min(0).max(10_000),
    evidence_ref: artifactRef,
  })),
  hypotheses: z.array(z.strictObject({
    hypothesis_id: clusterReference,
    status: hypothesisStates,
    statement: z.string().min(1),
    falsification_condition: z.string().min(1),
    target_cluster_ids: z.array(clusterReference),
    evidence_refs: z.array(artifactRef),
  })),
  budget: z.strictObject({
    counters: z.array(z.strictObject({
      name: z.string().min(1),
      hard_limit: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      used: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      remaining: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    })),
  }),
  allowed_actions: z.array(z.strictObject({
    kind: z.enum(['propose_hypothesis', 'request_experiment', 'stop']),
    mode: z.enum(['execute', 'suggest_only']),
    reason: z.string().min(1),
  })),
  artifact_refs: z.array(artifactRef),
  protection: z.strictObject({
    raw_examples_included: z.literal(false),
    per_example_outputs_included: z.literal(false),
    protected_metrics_included: z.literal(false),
  }),
})

const responseSchema = z.discriminatedUnion('ok', [
  z.strictObject({ version: z.literal(1), ok: z.literal(true), result: z.unknown() }),
  z.strictObject({
    version: z.literal(1),
    ok: z.literal(false),
    error: z.strictObject({
      code: z.string().min(1),
      message: z.string().min(1),
      details: z.record(z.string(), errorDetail),
    }),
  }),
])

/** Validated model-safe kernel error response. */
export interface KernelFailure {
  readonly code: string
  readonly message: string
  readonly details: Record<string, PromptOptimizationErrorDetail>
}

/**
 * Parse the response envelope without trusting Python-process output.
 * @param raw - complete UTF-8 stdout text.
 * @returns the validated success or failure envelope.
 */
export function parseResponse(raw: string):
  | { readonly ok: true; readonly result: unknown }
  | { readonly ok: false; readonly error: KernelFailure } {
  const decoded = JSON.parse(raw) as unknown
  const response = responseSchema.parse(decoded)
  return response.ok ? { ok: true, result: response.result } : { ok: false, error: response.error }
}

/**
 * Parse and project one strict wire observation into the TypeScript service vocabulary.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed observation.
 */
export function parseObservation(raw: unknown): Observation {
  const value = observationSchema.parse(raw)
  return {
    schemaVersion: 1,
    studyId: StudyId(value.study_id),
    revision: value.revision,
    state: value.state,
    objective: value.objective,
    prompt: value.prompt,
    aggregateMetrics: Object.entries(value.aggregate_metrics)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, metricValue]) => ({ name, value: metricValue })),
    failureClusters: value.failure_clusters.map(cluster => ({
      clusterId: cluster.cluster_id,
      label: cluster.label,
      count: cluster.count,
      rateBps: cluster.rate_bps,
      evidenceRef: cluster.evidence_ref,
    })),
    hypotheses: value.hypotheses.map(hypothesis => ({
      hypothesisId: HypothesisId(hypothesis.hypothesis_id),
      status: hypothesis.status,
      statement: hypothesis.statement,
      falsificationCondition: hypothesis.falsification_condition,
      targetClusterIds: hypothesis.target_cluster_ids,
      evidenceRefs: hypothesis.evidence_refs,
    })),
    budget: {
      counters: value.budget.counters.map(counter => ({
        name: counter.name,
        hardLimit: counter.hard_limit,
        used: counter.used,
        remaining: counter.remaining,
      })),
    },
    allowedActions: value.allowed_actions,
    artifactRefs: value.artifact_refs,
    protection: {
      rawExamplesIncluded: false,
      perExampleOutputsIncluded: false,
      protectedMetricsIncluded: false,
    },
  }
}

/**
 * Parse and project one strict hypothesis action into the TypeScript service vocabulary.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed hypothesis action.
 */
export function parseHypothesisAction(raw: unknown): HypothesisAction {
  const value = actionSchema.parse(raw)
  return {
    schemaVersion: 1,
    actionId: HypothesisActionId(value.action_id),
    studyId: StudyId(value.study_id),
    hypothesisId: HypothesisId(value.hypothesis_id),
    operation: value.operation,
    status: value.status,
    previousRevision: value.previous_revision,
    newRevision: value.new_revision,
  }
}
