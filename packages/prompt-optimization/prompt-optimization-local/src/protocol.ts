/** Local Python-kernel wire validation. @module @deepseek-ai/dsh-prompt-optimization-local/protocol */

import { z } from 'zod'
import { GoalId } from '@deepseek-ai/dsh-goal'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { SessionId } from '@deepseek-ai/dsh-session'
import {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  EvaluationActionId,
  EvaluationRunId,
  EvaluationSettlementId,
  HypothesisActionId,
  HypothesisId,
  StudyId,
  type CandidateAction,
  type ControllerLeaseAction,
  type EvaluationAction,
  type EvaluationSettlement,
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
const hypothesisActionId = z.string().regex(/^hypothesis-action-[0-9a-f]{64}$/)
const candidateId = z.string().regex(/^candidate-[0-9a-f]{64}$/)
const candidateActionId = z.string().regex(/^candidate-action-[0-9a-f]{64}$/)
const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const controllerLeaseId = z.string().regex(/^controller-lease-[0-9a-f]{64}$/)
const controllerActionId = z.string().regex(/^controller-action-[0-9a-f]{64}$/)
const evaluationActionId = z.string().regex(/^evaluation-(?:action|recovery)-[0-9a-f]{64}$/)
const evaluationRunId = z.string().regex(/^evaluation-run-[0-9a-f]{64}$/)
const evaluationCallId = z.string().regex(/^evaluation-call-[0-9a-f]{64}$/)
const evaluationSettlementId = z.string().regex(/^evaluation-settlement-[0-9a-f]{64}$/)
const evaluationJobId = z.string().regex(/^prompt-optimization-evaluation-[1-9][0-9]*$/)
const evaluationScope = z.enum(['screen', 'selection'])
const evaluationProfile = z.enum(['static-v1', 'selection-v1'])
const evaluationBudgetName = z.enum(['episodes', 'model_calls', 'selection_samples'])
const observationEvaluationBudgetSchema = z.strictObject({
  name: evaluationBudgetName,
  amount: positiveSafeInteger,
  committed: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  released: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  reserved: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  status: z.enum(['reserved', 'committed', 'released', 'partially_committed']),
}).refine(value => value.committed + value.released + value.reserved === value.amount)
  .refine(value => value.status === 'reserved'
    ? value.released === 0
    : value.status === 'committed'
      ? value.committed === value.amount && value.released === 0 && value.reserved === 0
      : value.status === 'released'
        ? value.committed === 0 && value.released === value.amount && value.reserved === 0
        : value.committed > 0 && value.released > 0 && value.reserved === 0)

function hasExactEvaluationBudgetNames(
  scope: 'screen' | 'selection',
  budgets: readonly { readonly name: 'episodes' | 'model_calls' | 'selection_samples' }[],
): boolean {
  const names = new Set(budgets.map(budget => budget.name))
  return scope === 'screen'
    ? names.size === 1 && names.has('episodes')
    : names.size === 3
      && names.has('episodes')
      && names.has('model_calls')
      && names.has('selection_samples')
}
const safeInteger = z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)
const metricRecord = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), safeInteger)
const nonnegativeMetricRecord = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
)
const controllerIdentity = z.string().min(1).max(256)
  .refine(value => value === value.trim() && !Array.from(value).some(character => character.charCodeAt(0) < 32))
const actionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: hypothesisActionId,
  study_id: clusterReference,
  hypothesis_id: clusterReference,
  operation: hypothesisOperations,
  status: hypothesisStates,
  controller_lease_id: controllerLeaseId,
  controller_lease_generation: positiveSafeInteger,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => value.operation !== 'propose' || value.status === 'proposed')
  .refine(value => value.operation !== 'revise' || value.status === 'proposed' || value.status === 'active')
  .refine(value => value.operation !== 'retire' || value.status === 'retired')

const candidateActionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: candidateActionId,
  study_id: clusterReference,
  operation: z.literal('materialize_candidate'),
  candidate_id: candidateId,
  hypothesis_id: clusterReference,
  status: z.literal('materialized'),
  generation: positiveSafeInteger,
  parent_candidate_ids: z.array(candidateId),
  prompt_artifact_ref: artifactRef,
  prompt_sha256: sha256,
  budget: z.strictObject({
    name: z.literal('candidates'),
    committed: z.literal(1),
    remaining: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }),
  controller_lease_id: controllerLeaseId,
  controller_lease_generation: positiveSafeInteger,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => value.prompt_artifact_ref === `artifact:sha256:${value.prompt_sha256}`)
  .refine(value => !value.parent_candidate_ids.includes(value.candidate_id))

const evaluationActionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: evaluationActionId,
  study_id: clusterReference,
  operation: z.enum(['screen_candidate', 'evaluate_candidate', 'recover']),
  evaluation_run_id: evaluationRunId,
  candidate_id: candidateId,
  evaluation_scope: evaluationScope,
  evaluation_profile: evaluationProfile,
  status: z.enum(['prepared', 'running', 'completed', 'killed', 'failed', 'lost']),
  attempt: positiveSafeInteger,
  job_id: evaluationJobId.optional(),
  budgets: z.array(z.strictObject({
    name: evaluationBudgetName,
    reserved: positiveSafeInteger,
    remaining: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  })).min(1),
  selection: z.strictObject({
    checkpoint_artifact_ref: artifactRef,
    checkpoint_sha256: sha256,
    candidate_artifact_ref: artifactRef,
    candidate_sha256: sha256,
    manifest_artifact_ref: artifactRef,
    manifest_sha256: sha256,
    sample_count: positiveSafeInteger,
    repeat_count: positiveSafeInteger,
    evaluator_provider: controllerIdentity,
    evaluator_model: controllerIdentity,
    evaluator_max_tokens: positiveSafeInteger,
    evaluator_reasoning_effort: controllerIdentity.optional(),
  }).refine(value => value.checkpoint_artifact_ref === `artifact:sha256:${value.checkpoint_sha256}`)
    .refine(value => value.candidate_artifact_ref === `artifact:sha256:${value.candidate_sha256}`)
    .refine(value => value.manifest_artifact_ref === `artifact:sha256:${value.manifest_sha256}`)
    .optional(),
  controller_lease_id: controllerLeaseId,
  controller_lease_generation: positiveSafeInteger,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => value.status === 'prepared' ? value.job_id === undefined : true)
  .refine(value => value.status === 'running' ? value.job_id !== undefined : true)
  .refine(value => new Set(value.budgets.map(item => item.name)).size === value.budgets.length)
  .refine(value => hasExactEvaluationBudgetNames(value.evaluation_scope, value.budgets))
  .refine((value) => {
    const amounts = new Map(value.budgets.map(item => [item.name, item.reserved]))
    if (value.evaluation_scope === 'screen') return amounts.get('episodes') === 1
    if (value.selection === undefined) return false
    return amounts.get('episodes') === 1
      && amounts.get('model_calls') === 2 * value.selection.repeat_count
      && amounts.get('selection_samples') === 2 * value.selection.sample_count * value.selection.repeat_count
  })
  .refine(value => value.evaluation_scope === 'screen'
    ? value.evaluation_profile === 'static-v1' && value.selection === undefined
    : value.evaluation_profile === 'selection-v1' && value.selection !== undefined)

const evaluationSettlementSchema = z.strictObject({
  schema_version: z.literal(1),
  settlement_id: evaluationSettlementId,
  study_id: clusterReference,
  evaluation_run_id: evaluationRunId,
  candidate_id: candidateId,
  evaluation_scope: evaluationScope,
  evaluation_profile: evaluationProfile,
  status: z.enum(['completed', 'killed', 'failed']),
  attempt: positiveSafeInteger,
  metrics: metricRecord.optional(),
  evidence_ref: artifactRef.optional(),
  reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/).optional(),
  budgets: z.array(z.strictObject({
    name: evaluationBudgetName,
    committed: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    released: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    remaining: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  })).min(1),
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => new Set(value.budgets.map(item => item.name)).size === value.budgets.length)
  .refine(value => hasExactEvaluationBudgetNames(value.evaluation_scope, value.budgets))
  .refine(value => value.evaluation_scope === 'screen'
    ? value.evaluation_profile === 'static-v1'
    : value.evaluation_profile === 'selection-v1')
  .refine(value => value.status === 'completed'
    ? value.metrics !== undefined && value.evidence_ref !== undefined && value.reason_code === undefined
    : value.metrics === undefined && value.evidence_ref === undefined && value.reason_code !== undefined)
  .refine(value => value.status === 'completed'
    ? value.budgets.every(item => item.committed > 0 && item.released === 0)
    : value.budgets.every(item => item.committed + item.released > 0))

/** Strict wire schema for the private Evaluation worker result. */
export const evaluationWorkerResultSchema = z.strictObject({
  schema_version: z.literal(1),
  study_id: clusterReference,
  evaluation_run_id: evaluationRunId,
  candidate_id: candidateId,
  evaluation_profile: evaluationProfile,
  metrics: metricRecord,
  evidence_artifact_ref: artifactRef,
  evidence_sha256: sha256,
  evidence_byte_size: positiveSafeInteger,
}).refine(value => value.evidence_artifact_ref === `artifact:sha256:${value.evidence_sha256}`)

/** Strict private Selection work returned only to the Local Provider worker. */
export const selectionWorkSchema = z.strictObject({
  schema_version: z.literal(1),
  study_id: clusterReference,
  evaluation_run_id: evaluationRunId,
  candidate_id: candidateId,
  evaluation_profile: z.literal('selection-v1'),
  request_template: z.literal('segmentation-boundaries-v1'),
  evaluator_provider: controllerIdentity,
  evaluator_model: controllerIdentity,
  evaluator_max_tokens: positiveSafeInteger,
  evaluator_reasoning_effort: controllerIdentity.optional(),
  checkpoint_prompt: z.strictObject({
    artifact_ref: artifactRef,
    sha256,
    system_prompt: z.string().min(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  candidate_prompt: z.strictObject({
    artifact_ref: artifactRef,
    sha256,
    system_prompt: z.string().min(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  selection_manifest: z.strictObject({
    artifact_ref: artifactRef,
    sha256,
    sample_count: positiveSafeInteger,
    repeat_count: positiveSafeInteger.max(5),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  user_prompt: z.string().min(1),
  calls: z.array(z.strictObject({
    call_id: evaluationCallId,
    arm: z.enum(['baseline', 'candidate']),
    repeat_index: positiveSafeInteger.max(5),
  })),
}).superRefine((value, ctx) => {
  const callIds = new Set<string>()
  const coordinates = new Set<string>()
  for (const [index, call] of value.calls.entries()) {
    const coordinate = `${call.arm}:${call.repeat_index}`
    if (call.repeat_index > value.selection_manifest.repeat_count) {
      ctx.addIssue({
        code: 'custom',
        path: ['calls', index, 'repeat_index'],
        message: 'Selection call repeat_index exceeds the frozen repeat count',
      })
    }
    if (callIds.has(call.call_id)) {
      ctx.addIssue({
        code: 'custom',
        path: ['calls', index, 'call_id'],
        message: 'Selection work repeats a call_id',
      })
    }
    if (coordinates.has(coordinate)) {
      ctx.addIssue({
        code: 'custom',
        path: ['calls', index],
        message: 'Selection work repeats an arm/repeat coordinate',
      })
    }
    callIds.add(call.call_id)
    coordinates.add(coordinate)
  }
  if (value.calls.length > 2 * value.selection_manifest.repeat_count) {
    ctx.addIssue({
      code: 'custom',
      path: ['calls'],
      message: 'Selection work exceeds the frozen call count',
    })
  }
})

/** Strict private acknowledgement for one persisted Selection model output. */
export const selectionCallRecordSchema = z.strictObject({
  schema_version: z.literal(1),
  study_id: clusterReference,
  evaluation_run_id: evaluationRunId,
  call_id: evaluationCallId,
  output_sha256: sha256,
  recorded: z.boolean(),
})

const controllerActionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: controllerActionId,
  study_id: clusterReference,
  operation: z.enum(['acquire', 'transfer', 'release']),
  lease_id: controllerLeaseId,
  lease_generation: positiveSafeInteger,
  status: z.enum(['active', 'released']),
  harness_session_id: controllerIdentity,
  goal_id: controllerIdentity,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => value.operation === 'release' ? value.status === 'released' : value.status === 'active')

const observationSchema = z.strictObject({
  schema_version: z.literal(5),
  study_id: clusterReference,
  revision: positiveSafeInteger,
  state: z.enum(['ready', 'exploring', 'job_running', 'gate_ready', 'completed', 'exhausted', 'blocked', 'failed']),
  objective: z.string().min(1),
  prompt: z.strictObject({
    sha256,
    artifact_ref: artifactRef,
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  aggregate_metrics: nonnegativeMetricRecord,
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
  frontier: z.strictObject({
    candidates: z.array(z.strictObject({
      candidate_id: candidateId,
      hypothesis_id: clusterReference,
      status: z.literal('materialized'),
      generation: positiveSafeInteger,
      parent_candidate_ids: z.array(candidateId),
      prompt: z.strictObject({
        sha256,
        artifact_ref: artifactRef,
      }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
    }).refine(value => !value.parent_candidate_ids.includes(value.candidate_id))),
  }),
  evaluations: z.array(z.strictObject({
    evaluation_run_id: evaluationRunId,
    candidate_id: candidateId,
    evaluation_scope: evaluationScope,
    evaluation_profile: evaluationProfile,
    selection_manifest_sha256: sha256.optional(),
    status: z.enum(['prepared', 'running', 'completed', 'killed', 'failed']),
    attempt: positiveSafeInteger,
    aggregate_metrics: metricRecord.optional(),
    evidence_ref: artifactRef.optional(),
    reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/).optional(),
    budgets: z.array(observationEvaluationBudgetSchema).min(1),
  }).refine(value => value.status === 'completed'
    ? value.aggregate_metrics !== undefined && value.evidence_ref !== undefined && value.reason_code === undefined
    : value.aggregate_metrics === undefined && value.evidence_ref === undefined
      && (value.status === 'killed' || value.status === 'failed' ? value.reason_code !== undefined : value.reason_code === undefined))
    .refine(value => new Set(value.budgets.map(item => item.name)).size === value.budgets.length)
    .refine(value => hasExactEvaluationBudgetNames(value.evaluation_scope, value.budgets))
    .refine(value => value.evaluation_scope === 'screen'
      ? value.evaluation_profile === 'static-v1' && value.selection_manifest_sha256 === undefined
      : value.evaluation_profile === 'selection-v1' && value.selection_manifest_sha256 !== undefined)),
  budget: z.strictObject({
    counters: z.array(z.strictObject({
      name: z.string().min(1),
      hard_limit: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      used: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      reserved: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      remaining: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    })),
  }),
  controller: z.strictObject({
    status: z.enum(['owned', 'unbound', 'held_by_other']),
    lease_generation: positiveSafeInteger.optional(),
  }).refine(value => value.status === 'unbound'
    ? value.lease_generation === undefined
    : value.lease_generation !== undefined),
  allowed_actions: z.array(z.strictObject({
    kind: z.enum(['propose_hypothesis', 'request_experiment', 'recover', 'stop']),
    mode: z.enum(['execute', 'suggest_only']),
    reason: z.string().min(1),
  })),
  artifact_refs: z.array(artifactRef),
  protection: z.strictObject({
    raw_examples_included: z.literal(false),
    per_example_outputs_included: z.literal(false),
    protected_metrics_included: z.literal(false),
    selection_inputs_included: z.literal(false),
    selection_outputs_included: z.literal(false),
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
    schemaVersion: 5,
    studyId: StudyId(value.study_id),
    revision: value.revision,
    state: value.state,
    objective: value.objective,
    prompt: {
      sha256: value.prompt.sha256,
      artifactRef: ArtifactRef(value.prompt.artifact_ref),
    },
    aggregateMetrics: Object.entries(value.aggregate_metrics)
      .sort(([left], [right]) => left.localeCompare(right))
      .map(([name, metricValue]) => ({ name, value: metricValue })),
    failureClusters: value.failure_clusters.map(cluster => ({
      clusterId: cluster.cluster_id,
      label: cluster.label,
      count: cluster.count,
      rateBps: cluster.rate_bps,
      evidenceRef: ArtifactRef(cluster.evidence_ref),
    })),
    hypotheses: value.hypotheses.map(hypothesis => ({
      hypothesisId: HypothesisId(hypothesis.hypothesis_id),
      status: hypothesis.status,
      statement: hypothesis.statement,
      falsificationCondition: hypothesis.falsification_condition,
      targetClusterIds: hypothesis.target_cluster_ids,
      evidenceRefs: hypothesis.evidence_refs.map(ArtifactRef),
    })),
    frontier: {
      candidates: value.frontier.candidates.map(candidate => ({
        candidateId: CandidateId(candidate.candidate_id),
        hypothesisId: HypothesisId(candidate.hypothesis_id),
        status: candidate.status,
        generation: candidate.generation,
        parentCandidateIds: candidate.parent_candidate_ids.map(CandidateId),
        prompt: {
          sha256: candidate.prompt.sha256,
          artifactRef: ArtifactRef(candidate.prompt.artifact_ref),
        },
      })),
    },
    evaluations: value.evaluations.map(evaluation => ({
      evaluationRunId: EvaluationRunId(evaluation.evaluation_run_id),
      candidateId: CandidateId(evaluation.candidate_id),
      evaluationScope: evaluation.evaluation_scope,
      evaluationProfile: evaluation.evaluation_profile,
      ...evaluation.selection_manifest_sha256 === undefined
        ? {}
        : { selectionManifestSha256: evaluation.selection_manifest_sha256 },
      status: evaluation.status,
      attempt: evaluation.attempt,
      ...evaluation.aggregate_metrics === undefined ? {} : {
        aggregateMetrics: Object.entries(evaluation.aggregate_metrics)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([name, metricValue]) => ({ name, value: metricValue })),
      },
      ...evaluation.evidence_ref === undefined ? {} : { evidenceRef: ArtifactRef(evaluation.evidence_ref) },
      ...evaluation.reason_code === undefined ? {} : { reasonCode: evaluation.reason_code },
      budgets: evaluation.budgets,
    })),
    budget: {
      counters: value.budget.counters.map(counter => ({
        name: counter.name,
        hardLimit: counter.hard_limit,
        used: counter.used,
        reserved: counter.reserved,
        remaining: counter.remaining,
      })),
    },
    controller: {
      status: value.controller.status,
      ...value.controller.lease_generation === undefined
        ? {}
        : { leaseGeneration: value.controller.lease_generation },
    },
    allowedActions: value.allowed_actions,
    artifactRefs: value.artifact_refs.map(ArtifactRef),
    protection: {
      rawExamplesIncluded: false,
      perExampleOutputsIncluded: false,
      protectedMetricsIncluded: false,
      selectionInputsIncluded: false,
      selectionOutputsIncluded: false,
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
    controllerLeaseId: ControllerLeaseId(value.controller_lease_id),
    controllerLeaseGeneration: value.controller_lease_generation,
    previousRevision: value.previous_revision,
    newRevision: value.new_revision,
  }
}

/**
 * Parse and project one strict Candidate action into the service vocabulary.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed Candidate action.
 */
export function parseCandidateAction(raw: unknown): CandidateAction {
  const value = candidateActionSchema.parse(raw)
  return {
    schemaVersion: 1,
    actionId: CandidateActionId(value.action_id),
    studyId: StudyId(value.study_id),
    operation: value.operation,
    candidateId: CandidateId(value.candidate_id),
    hypothesisId: HypothesisId(value.hypothesis_id),
    status: value.status,
    generation: value.generation,
    parentCandidateIds: value.parent_candidate_ids.map(CandidateId),
    promptArtifactRef: ArtifactRef(value.prompt_artifact_ref),
    promptSha256: value.prompt_sha256,
    budget: value.budget,
    controllerLeaseId: ControllerLeaseId(value.controller_lease_id),
    controllerLeaseGeneration: value.controller_lease_generation,
    previousRevision: value.previous_revision,
    newRevision: value.new_revision,
  }
}

/**
 * Parse one strict Evaluation launch or recovery action.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed Evaluation action.
 */
export function parseEvaluationAction(raw: unknown): EvaluationAction {
  const value = evaluationActionSchema.parse(raw)
  return {
    schemaVersion: 1,
    actionId: EvaluationActionId(value.action_id),
    studyId: StudyId(value.study_id),
    operation: value.operation,
    evaluationRunId: EvaluationRunId(value.evaluation_run_id),
    candidateId: CandidateId(value.candidate_id),
    evaluationScope: value.evaluation_scope,
    evaluationProfile: value.evaluation_profile,
    status: value.status,
    attempt: value.attempt,
    ...value.job_id === undefined ? {} : { jobId: JobId(value.job_id) },
    budgets: value.budgets,
    ...value.selection === undefined ? {} : {
      selection: {
        checkpointArtifactRef: ArtifactRef(value.selection.checkpoint_artifact_ref),
        checkpointSha256: value.selection.checkpoint_sha256,
        candidateArtifactRef: ArtifactRef(value.selection.candidate_artifact_ref),
        candidateSha256: value.selection.candidate_sha256,
        manifestArtifactRef: ArtifactRef(value.selection.manifest_artifact_ref),
        manifestSha256: value.selection.manifest_sha256,
        sampleCount: value.selection.sample_count,
        repeatCount: value.selection.repeat_count,
        evaluatorProvider: value.selection.evaluator_provider,
        evaluatorModel: value.selection.evaluator_model,
        evaluatorMaxTokens: value.selection.evaluator_max_tokens,
        ...value.selection.evaluator_reasoning_effort === undefined
          ? {}
          : { evaluatorReasoningEffort: value.selection.evaluator_reasoning_effort },
      },
    },
    controllerLeaseId: ControllerLeaseId(value.controller_lease_id),
    controllerLeaseGeneration: value.controller_lease_generation,
    previousRevision: value.previous_revision,
    newRevision: value.new_revision,
  }
}

/**
 * Parse one strict terminal Evaluation settlement.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed Evaluation settlement.
 */
export function parseEvaluationSettlement(raw: unknown): EvaluationSettlement {
  const value = evaluationSettlementSchema.parse(raw)
  return {
    schemaVersion: 1,
    settlementId: EvaluationSettlementId(value.settlement_id),
    studyId: StudyId(value.study_id),
    evaluationRunId: EvaluationRunId(value.evaluation_run_id),
    candidateId: CandidateId(value.candidate_id),
    evaluationScope: value.evaluation_scope,
    evaluationProfile: value.evaluation_profile,
    status: value.status,
    attempt: value.attempt,
    ...value.metrics === undefined ? {} : {
      metrics: Object.entries(value.metrics)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, metricValue]) => ({ name, value: metricValue })),
    },
    ...value.evidence_ref === undefined ? {} : { evidenceRef: ArtifactRef(value.evidence_ref) },
    ...value.reason_code === undefined ? {} : { reasonCode: value.reason_code },
    budgets: value.budgets,
    previousRevision: value.previous_revision,
    newRevision: value.new_revision,
  }
}

/**
 * Strictly validate one worker result before it reaches the Kernel settlement RPC.
 * @param raw - untrusted JSON read from the worker process.
 * @returns the validated worker result in Kernel wire vocabulary.
 */
export function parseEvaluationWorkerResult(raw: unknown): z.infer<typeof evaluationWorkerResultSchema> {
  return evaluationWorkerResultSchema.parse(raw)
}

/**
 * Validate private Selection work before any model request is dispatched.
 * @param raw - untrusted result member from the Python response.
 * @returns validated private Selection work.
 */
export function parseSelectionWork(raw: unknown): z.infer<typeof selectionWorkSchema> {
  return selectionWorkSchema.parse(raw)
}

/**
 * Validate one private Selection call-record acknowledgement.
 * @param raw - untrusted result member from the Python response.
 * @returns validated call-record acknowledgement.
 */
export function parseSelectionCallRecord(raw: unknown): z.infer<typeof selectionCallRecordSchema> {
  return selectionCallRecordSchema.parse(raw)
}

/**
 * Parse and project one strict Controller Lease action into the service vocabulary.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed Controller Lease action.
 */
export function parseControllerLeaseAction(raw: unknown): ControllerLeaseAction {
  const value = controllerActionSchema.parse(raw)
  return {
    schemaVersion: 1,
    actionId: ControllerLeaseActionId(value.action_id),
    studyId: StudyId(value.study_id),
    operation: value.operation,
    leaseId: ControllerLeaseId(value.lease_id),
    leaseGeneration: value.lease_generation,
    status: value.status,
    harnessSessionId: SessionId(value.harness_session_id),
    goalId: GoalId(value.goal_id),
    previousRevision: value.previous_revision,
    newRevision: value.new_revision,
  }
}
