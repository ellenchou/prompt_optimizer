/**
 * Candidate-capable model Consumer for the Prompt Optimization capability.
 * @module @deepseek-ai/dsh-tool-prompt-optimization
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  ArtifactRef, CandidateId, EvaluationRunId, HypothesisId, StudyId,
  type EvaluationAction, type EvaluationRecoveryRequest, type ExperimentRequest,
  type HypothesisRequest, type Observation,
} from '@deepseek-ai/dsh-prompt-optimization'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'

export const name = 'tool-prompt-optimization'
export const inject = ['promptOptimization', 'tools', 'systemPrompt']

const STUDY_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/
const HYPOTHESIS_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/
const CANDIDATE_ID = /^candidate-[0-9a-f]{64}$/
const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const ARTIFACT_REF_PATTERN = /^artifact:sha256:[0-9a-f]{64}$/
const MAX_CANDIDATE_PROMPT_BYTES = 131_072
const MAX_PARENT_CANDIDATES = 8

const HYPOTHESIS_WRITE_GUIDANCE = 'Prompt Optimization supports durable hypotheses, Candidate materialization, asynchronous static Screen Evaluation, and paired selection-v1 quality comparison. Call prompt_optimization_observe before every write. Writes are executable only when the current Harness Session and active Goal own the Study Controller Lease. Use prompt_optimization_hypothesis for falsifiable hypotheses. Use prompt_optimization_experiment for exactly one materialize_candidate, screen_candidate, or evaluate_candidate action. A Screen or Selection Evaluation returns a Harness Job id; do not poll it while independent work remains. After its completion notice, call job_output once, then re-observe the Study before choosing another action. evaluate_candidate requires a successful static-v1 Screen and compares the Candidate with the frozen checkpoint on trusted Selection data. Use prompt_optimization_recover only when observation allows recover and the recorded Job is no longer present. The kernel owns durable identities, private Selection data and call records, deterministic scoring, Artifact persistence, hard-budget reservation and settlement, revision fencing, and recovery. This slice does not run protected evaluation, promote a Candidate, or complete the Goal.'


/** Model-facing snake_case observation value. */
export interface PublicObservation {
  schema_version: 5
  study_id: string
  revision: number
  state: Observation['state']
  objective: string
  prompt: { sha256: string; artifact_ref: string }
  aggregate_metrics: Array<{ name: string; value: number }>
  failure_clusters: Array<{
    cluster_id: string
    label: string
    count: number
    rate_bps: number
    evidence_ref: string
  }>
  hypotheses: Array<{
    hypothesis_id: string
    status: Observation['hypotheses'][number]['status']
    statement: string
    falsification_condition: string
    target_cluster_ids: string[]
    evidence_refs: string[]
  }>
  frontier: {
    candidates: Array<{
      candidate_id: string
      hypothesis_id: string
      status: Observation['frontier']['candidates'][number]['status']
      generation: number
      parent_candidate_ids: string[]
      prompt: { sha256: string; artifact_ref: string }
    }>
  }
  evaluations: Array<{
    evaluation_run_id: string
    candidate_id: string
    evaluation_scope: 'screen' | 'selection'
    evaluation_profile: 'static-v1' | 'selection-v1'
    selection_manifest_sha256?: string
    status: Observation['evaluations'][number]['status']
    attempt: number
    aggregate_metrics?: Array<{ name: string; value: number }>
    evidence_ref?: string
    reason_code?: string
    budgets: Array<{
      name: 'episodes' | 'model_calls' | 'selection_samples'
      amount: number
      committed: number
      released: number
      reserved: number
      status: 'reserved' | 'committed' | 'released' | 'partially_committed'
    }>
  }>
  budget: { counters: Array<{ name: string; hard_limit: number; used: number; reserved: number; remaining: number }> }
  controller: {
    status: Observation['controller']['status']
    lease_generation?: number
  }
  allowed_actions: Array<{
    kind: Observation['allowedActions'][number]['kind']
    mode: Observation['allowedActions'][number]['mode']
    reason: string
  }>
  artifact_refs: string[]
  protection: {
    raw_examples_included: false
    per_example_outputs_included: false
    protected_metrics_included: false
    selection_inputs_included: false
    selection_outputs_included: false
  }
}

const METRIC_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    name: { type: 'string', required: true },
    value: { type: 'integer', required: true },
  },
} as const

const ARTIFACT_REF = { type: 'string' } as const

const OBSERVATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schema_version: { type: 'integer', required: true, enum: [5] },
    study_id: { type: 'string', required: true },
    revision: { type: 'integer', required: true },
    state: {
      type: 'string',
      required: true,
      enum: ['ready', 'exploring', 'job_running', 'gate_ready', 'completed', 'exhausted', 'blocked', 'failed'],
    },
    objective: { type: 'string', required: true },
    prompt: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        sha256: { type: 'string', required: true },
        artifact_ref: { type: 'string', required: true },
      },
    },
    aggregate_metrics: { type: 'array', required: true, items: METRIC_SCHEMA },
    failure_clusters: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          cluster_id: { type: 'string', required: true },
          label: { type: 'string', required: true },
          count: { type: 'integer', required: true },
          rate_bps: { type: 'integer', required: true },
          evidence_ref: { ...ARTIFACT_REF, required: true },
        },
      },
    },
    hypotheses: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          hypothesis_id: { type: 'string', required: true },
          status: {
            type: 'string',
            required: true,
            enum: ['proposed', 'active', 'supported', 'rejected', 'inconclusive', 'retired'],
          },
          statement: { type: 'string', required: true },
          falsification_condition: { type: 'string', required: true },
          target_cluster_ids: { type: 'array', required: true, items: { type: 'string' } },
          evidence_refs: { type: 'array', required: true, items: ARTIFACT_REF },
        },
      },
    },
    frontier: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        candidates: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              candidate_id: { type: 'string', required: true },
              hypothesis_id: { type: 'string', required: true },
              status: { type: 'string', required: true, enum: ['materialized'] },
              generation: { type: 'integer', required: true },
              parent_candidate_ids: { type: 'array', required: true, items: { type: 'string' } },
              prompt: {
                type: 'object',
                required: true,
                additionalProperties: false,
                properties: {
                  sha256: { type: 'string', required: true },
                  artifact_ref: { ...ARTIFACT_REF, required: true },
                },
              },
            },
          },
        },
      },
    },
    evaluations: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          evaluation_run_id: { type: 'string', required: true },
          candidate_id: { type: 'string', required: true },
          evaluation_scope: { type: 'string', required: true, enum: ['screen', 'selection'] },
          evaluation_profile: { type: 'string', required: true, enum: ['static-v1', 'selection-v1'] },
          selection_manifest_sha256: { type: 'string' },
          status: { type: 'string', required: true, enum: ['prepared', 'running', 'completed', 'killed', 'failed'] },
          attempt: { type: 'integer', required: true },
          aggregate_metrics: { type: 'array', items: METRIC_SCHEMA },
          evidence_ref: { type: 'string' },
          reason_code: { type: 'string' },
          budgets: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                name: { type: 'string', required: true, enum: ['episodes', 'model_calls', 'selection_samples'] },
                amount: { type: 'integer', required: true },
                committed: { type: 'integer', required: true },
                released: { type: 'integer', required: true },
                reserved: { type: 'integer', required: true },
                status: { type: 'string', required: true, enum: ['reserved', 'committed', 'released', 'partially_committed'] },
              },
            },
          },
        },
      },
    },
    budget: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        counters: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              name: { type: 'string', required: true },
              hard_limit: { type: 'integer', required: true },
              used: { type: 'integer', required: true },
              reserved: { type: 'integer', required: true },
              remaining: { type: 'integer', required: true },
            },
          },
        },
      },
    },
    controller: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        status: {
          type: 'string',
          required: true,
          enum: ['owned', 'unbound', 'held_by_other'],
        },
        lease_generation: { type: 'integer' },
      },
    },
    allowed_actions: {
      type: 'array',
      required: true,
      items: {
        type: 'object',
        additionalProperties: false,
        properties: {
          kind: {
            type: 'string',
            required: true,
            enum: ['propose_hypothesis', 'request_experiment', 'recover', 'stop'],
          },
          mode: { type: 'string', required: true, enum: ['execute', 'suggest_only'] },
          reason: { type: 'string', required: true },
        },
      },
    },
    artifact_refs: { type: 'array', required: true, items: ARTIFACT_REF },
    protection: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        raw_examples_included: { type: 'boolean', required: true, enum: [false] },
        per_example_outputs_included: { type: 'boolean', required: true, enum: [false] },
        protected_metrics_included: { type: 'boolean', required: true, enum: [false] },
        selection_inputs_included: { type: 'boolean', required: true, enum: [false] },
        selection_outputs_included: { type: 'boolean', required: true, enum: [false] },
      },
    },
  },
} as const

/**
 * Project the typed service observation into the canonical tool value.
 * @param value - strict observation returned by the Service Provider.
 * @returns the model-facing snake_case value.
 */
export function publicObservation(value: Observation): PublicObservation {
  return {
    schema_version: 5,
    study_id: value.studyId,
    revision: value.revision,
    state: value.state,
    objective: value.objective,
    prompt: { sha256: value.prompt.sha256, artifact_ref: value.prompt.artifactRef },
    aggregate_metrics: value.aggregateMetrics.map(metric => ({ ...metric })),
    failure_clusters: value.failureClusters.map(cluster => ({
      cluster_id: cluster.clusterId,
      label: cluster.label,
      count: cluster.count,
      rate_bps: cluster.rateBps,
      evidence_ref: cluster.evidenceRef,
    })),
    hypotheses: value.hypotheses.map(hypothesis => ({
      hypothesis_id: hypothesis.hypothesisId,
      status: hypothesis.status,
      statement: hypothesis.statement,
      falsification_condition: hypothesis.falsificationCondition,
      target_cluster_ids: [...hypothesis.targetClusterIds],
      evidence_refs: [...hypothesis.evidenceRefs],
    })),
    frontier: {
      candidates: value.frontier.candidates.map(candidate => ({
        candidate_id: candidate.candidateId,
        hypothesis_id: candidate.hypothesisId,
        status: candidate.status,
        generation: candidate.generation,
        parent_candidate_ids: [...candidate.parentCandidateIds],
        prompt: {
          sha256: candidate.prompt.sha256,
          artifact_ref: candidate.prompt.artifactRef,
        },
      })),
    },
    evaluations: value.evaluations.map(evaluation => ({
      evaluation_run_id: evaluation.evaluationRunId,
      candidate_id: evaluation.candidateId,
      evaluation_scope: evaluation.evaluationScope,
      evaluation_profile: evaluation.evaluationProfile,
      ...evaluation.selectionManifestSha256 === undefined
        ? {}
        : { selection_manifest_sha256: evaluation.selectionManifestSha256 },
      status: evaluation.status,
      attempt: evaluation.attempt,
      ...evaluation.aggregateMetrics === undefined ? {} : {
        aggregate_metrics: evaluation.aggregateMetrics.map(metric => ({ ...metric })),
      },
      ...evaluation.evidenceRef === undefined ? {} : { evidence_ref: evaluation.evidenceRef },
      ...evaluation.reasonCode === undefined ? {} : { reason_code: evaluation.reasonCode },
      budgets: evaluation.budgets.map(budget => ({ ...budget })),
    })),
    budget: {
      counters: value.budget.counters.map(counter => ({
        name: counter.name,
        hard_limit: counter.hardLimit,
        used: counter.used,
        reserved: counter.reserved,
        remaining: counter.remaining,
      })),
    },
    controller: {
      status: value.controller.status,
      ...value.controller.leaseGeneration === undefined
        ? {}
        : { lease_generation: value.controller.leaseGeneration },
    },
    allowed_actions: value.allowedActions.map(action => ({ ...action })),
    artifact_refs: [...value.artifactRefs],
    protection: {
      raw_examples_included: false,
      per_example_outputs_included: false,
      protected_metrics_included: false,
      selection_inputs_included: false,
      selection_outputs_included: false,
    },
  }
}

/** Require the Agent identity supplied by the model tool pipeline. */
function requireAgent(agent: Agent | undefined): Agent {
  if (agent === undefined) throw new Error('Prompt Optimization tools require a calling Agent')
  return agent
}

function requireWellFormedUnicode(value: string, name: string): void {
  if (!value.isWellFormed()) throw new Error(`${name} must contain valid Unicode text`)
}

/* v8 ignore next 3 -- only the ignored schema-closed default calls this guard. */
function assertNever(value: never): never {
  throw new Error(`unsupported closed operation: ${String(value)}`)
}

const EVALUATION_ACTION_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schema_version: { type: 'integer', required: true, enum: [1] },
    action_id: { type: 'string', required: true },
    study_id: { type: 'string', required: true },
    operation: { type: 'string', required: true, enum: ['screen_candidate', 'evaluate_candidate', 'recover'] },
    evaluation_run_id: { type: 'string', required: true },
    candidate_id: { type: 'string', required: true },
    evaluation_scope: { type: 'string', required: true, enum: ['screen', 'selection'] },
    evaluation_profile: { type: 'string', required: true, enum: ['static-v1', 'selection-v1'] },
    status: { type: 'string', required: true, enum: ['prepared', 'running', 'completed', 'killed', 'failed', 'lost'] },
    attempt: { type: 'integer', required: true },
    job_id: { type: 'string' },
    budgets: {
      type: 'array', required: true,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          name: { type: 'string', required: true, enum: ['episodes', 'model_calls', 'selection_samples'] },
          reserved: { type: 'integer', required: true },
          remaining: { type: 'integer', required: true },
        },
      },
    },
    selection: {
      type: 'object', additionalProperties: false,
      properties: {
        checkpoint_sha256: { type: 'string', required: true },
        manifest_sha256: { type: 'string', required: true },
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_provider: { type: 'string', required: true },
        evaluator_model: { type: 'string', required: true },
      },
    },
    previous_revision: { type: 'integer', required: true },
    new_revision: { type: 'integer', required: true },
  },
} as const

const EXPERIMENT_ACTION_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schema_version: { type: 'integer', required: true, enum: [1] },
    action_id: { type: 'string', required: true },
    study_id: { type: 'string', required: true },
    operation: { type: 'string', required: true, enum: ['materialize_candidate', 'screen_candidate', 'evaluate_candidate'] },
    candidate_id: { type: 'string', required: true },
    hypothesis_id: { type: 'string' },
    status: { type: 'string', required: true, enum: ['materialized', 'prepared', 'running', 'completed', 'killed', 'failed', 'lost'] },
    generation: { type: 'integer' },
    parent_candidate_ids: { type: 'array', items: { type: 'string' } },
    prompt_artifact_ref: { type: 'string' },
    prompt_sha256: { type: 'string' },
    evaluation_run_id: { type: 'string' },
    evaluation_scope: { type: 'string', enum: ['screen', 'selection'] },
    evaluation_profile: { type: 'string', enum: ['static-v1', 'selection-v1'] },
    attempt: { type: 'integer' },
    job_id: { type: 'string' },
    budget: {
      type: 'object', additionalProperties: false,
      properties: {
        name: { type: 'string', required: true, enum: ['candidates', 'episodes'] },
        committed: { type: 'integer' },
        reserved: { type: 'integer' },
        remaining: { type: 'integer', required: true },
      },
    },
    budgets: {
      type: 'array',
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          name: { type: 'string', required: true, enum: ['episodes', 'model_calls', 'selection_samples'] },
          reserved: { type: 'integer', required: true },
          remaining: { type: 'integer', required: true },
        },
      },
    },
    selection: {
      type: 'object', additionalProperties: false,
      properties: {
        checkpoint_sha256: { type: 'string', required: true },
        manifest_sha256: { type: 'string', required: true },
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_provider: { type: 'string', required: true },
        evaluator_model: { type: 'string', required: true },
      },
    },
    previous_revision: { type: 'integer', required: true },
    new_revision: { type: 'integer', required: true },
  },
} as const

function validateStudyRevisionAndIdempotency(
  studyId: string,
  expectedRevision: number,
  idempotencyKey: string,
): void {
  if (!STUDY_ID.test(studyId)) throw new Error('study_id must be a valid Prompt Optimization study id')
  if (!Number.isSafeInteger(expectedRevision) || expectedRevision < 1) {
    throw new Error('expected_revision must be a positive safe integer')
  }
  if (!IDEMPOTENCY_KEY.test(idempotencyKey)) {
    throw new Error('idempotency_key must be a retry-safe identifier')
  }
}

function validateExperimentCommon(args: {
  readonly study_id: string
  readonly expected_revision: number
  readonly idempotency_key: string
  readonly evidence_refs: readonly string[]
  readonly rationale: string
}): void {
  validateStudyRevisionAndIdempotency(args.study_id, args.expected_revision, args.idempotency_key)
  if (args.evidence_refs.length === 0
    || args.evidence_refs.some(ref => !ARTIFACT_REF_PATTERN.test(ref))) {
    throw new Error('evidence_refs must contain in-study opaque artifact references')
  }
  requireWellFormedUnicode(args.rationale, 'rationale')
  if (args.rationale.trim().length === 0) throw new Error('rationale must be non-empty')
}

function publicEvaluationAction<Operation extends EvaluationAction['operation']>(
  action: EvaluationAction,
  operation: Operation,
) {
  return {
    schema_version: 1 as const,
    action_id: action.actionId,
    study_id: action.studyId,
    operation,
    evaluation_run_id: action.evaluationRunId,
    candidate_id: action.candidateId,
    evaluation_scope: action.evaluationScope,
    evaluation_profile: action.evaluationProfile,
    status: action.status,
    attempt: action.attempt,
    ...action.jobId === undefined ? {} : { job_id: action.jobId },
    budgets: action.budgets.map(budget => ({ ...budget })),
    ...action.selection === undefined ? {} : {
      selection: {
        checkpoint_sha256: action.selection.checkpointSha256,
        manifest_sha256: action.selection.manifestSha256,
        sample_count: action.selection.sampleCount,
        repeat_count: action.selection.repeatCount,
        evaluator_provider: action.selection.evaluatorProvider,
        evaluator_model: action.selection.evaluatorModel,
      },
    },
    previous_revision: action.previousRevision,
    new_revision: action.newRevision,
  }
}

/**
 * Register Candidate-capable guidance plus observation and write tools.
 * @param ctx - Consumer context carrying the service, tool registry, and prompt registry.
 */
export function apply(ctx: Context): void {
  ctx.systemPrompt.section({
    name: 'tool:prompt-optimization',
    order: 116,
    text: HYPOTHESIS_WRITE_GUIDANCE,
  })
  ctx.tools.register(defineTool({
    name: 'prompt_optimization_observe',
    description: 'Read one revision-fenced, blind Prompt Optimization study snapshot. The result contains aggregate metrics, failure clusters, hypothesis summaries, Candidate identity and lineage, hard-budget counters, current action authority, and opaque Artifact references. It never returns Candidate Prompt content, raw dev/protected examples, per-example outputs, protected metrics, or filesystem paths.',
    parameters: {
      study_id: {
        type: 'string',
        required: true,
        description: 'Exact study id supplied by the human or trusted deployment.',
      },
      expected_revision: {
        type: 'integer',
        description: 'Optional positive revision fence; a stale value fails instead of returning a different revision.',
      },
    },
    output: {
      schema: OBSERVATION_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      if (!STUDY_ID.test(args.study_id)) {
        throw new Error('study_id must be a valid Prompt Optimization study id')
      }
      if (args.expected_revision !== undefined
        && (!Number.isSafeInteger(args.expected_revision) || args.expected_revision < 1)) {
        throw new Error('expected_revision must be a positive safe integer')
      }
      const observation = await ctx.promptOptimization.observe(requireAgent(exec.agent), {
        studyId: StudyId(args.study_id),
        ...args.expected_revision === undefined ? {} : { expectedRevision: args.expected_revision },
        signal: exec.signal,
      })
      return publicObservation(observation)
    },
    isConcurrencySafe: () => true,
    presentCall: (args): GenericCallView => ({
      card: 'generic',
      title: `Observe Prompt Optimization study ${args.study_id}`,
      kind: 'read',
      rawInput: args.study_id,
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'prompt_optimization_hypothesis',
    description: 'Commit one atomic hypothesis operation under a strict revision fence and idempotency key. The deterministic kernel validates bounded request fields, in-study references, lifecycle state, and action authority. The call returns the persisted action and revision transition, performs no experiment, and never executes candidates.',
    parameters: {
      study_id: {
        type: 'string',
        required: true,
        description: 'Exact study id supplied by the human or trusted deployment.',
      },
      expected_revision: {
        type: 'integer',
        required: true,
        description: 'Positive revision fence; the write fails when the study moved on.',
      },
      idempotency_key: {
        type: 'string',
        required: true,
        description: 'Retry-safe id for exactly-once persistence.',
      },
      operation: {
        type: 'string',
        required: true,
        enum: ['propose', 'revise', 'retire'],
        description: 'Atomic hypothesis operation.',
      },
      hypothesis_id: {
        type: 'string',
        required: true,
        description: 'Caller-owned ledger identity required for every operation.',
      },
      statement: {
        type: 'string',
        description: 'Bounded hypothesis statement for propose and revise.',
      },
      falsification_condition: {
        type: 'string',
        description: 'Observable rejection signal for propose and revise.',
      },
      target_cluster_ids: {
        type: 'array',
        items: { type: 'string' },
        description: 'Failure cluster identities the hypothesis targets.',
      },
      evidence_refs: {
        type: 'array',
        required: true,
        items: { type: 'string' },
        description: 'One or more opaque artifact references already attached to the study.',
      },
      rationale: {
        type: 'string',
        required: true,
        description: 'Non-empty research rationale recorded with the write.',
      },
    },
    output: {
      schema: {
        type: 'object',
        additionalProperties: false,
        properties: {
          schema_version: { type: 'integer', required: true, enum: [1] },
          action_id: { type: 'string', required: true },
          study_id: { type: 'string', required: true },
          hypothesis_id: { type: 'string', required: true },
          operation: { type: 'string', required: true, enum: ['propose', 'revise', 'retire'] },
          status: { type: 'string', required: true, enum: ['proposed', 'active', 'supported', 'rejected', 'inconclusive', 'retired'] },
          previous_revision: { type: 'integer', required: true },
          new_revision: { type: 'integer', required: true },
        },
      },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      if (!STUDY_ID.test(args.study_id)) {
        throw new Error('study_id must be a valid Prompt Optimization study id')
      }
      if (!Number.isSafeInteger(args.expected_revision) || args.expected_revision < 1) {
        throw new Error('expected_revision must be a positive safe integer')
      }
      if (!IDEMPOTENCY_KEY.test(args.idempotency_key)) {
        throw new Error('idempotency_key must be a retry-safe identifier')
      }
      if (!HYPOTHESIS_ID.test(args.hypothesis_id)) {
        throw new Error('hypothesis_id must be a valid hypothesis identity')
      }
      if (args.evidence_refs.length === 0) {
        throw new Error('evidence_refs must contain at least one in-study artifact reference')
      }
      for (const ref of args.evidence_refs) {
        if (!ARTIFACT_REF_PATTERN.test(ref)) throw new Error('evidence_refs must use opaque artifact references')
      }
      requireWellFormedUnicode(args.rationale, 'rationale')
      if (args.rationale.trim().length === 0) {
        throw new Error('rationale must be non-empty')
      }
      const common = {
        studyId: StudyId(args.study_id),
        expectedRevision: args.expected_revision,
        idempotencyKey: args.idempotency_key,
        hypothesisId: HypothesisId(args.hypothesis_id),
        evidenceRefs: args.evidence_refs.map(ArtifactRef),
        rationale: args.rationale,
        signal: exec.signal,
      }
      let request: HypothesisRequest
      switch (args.operation) {
        case 'propose':
        case 'revise': {
          if (args.statement === undefined || args.falsification_condition === undefined
            || args.target_cluster_ids === undefined || args.target_cluster_ids.length === 0) {
            throw new Error('propose and revise require statement, falsification_condition, and target_cluster_ids')
          }
          requireWellFormedUnicode(args.statement, 'statement')
          requireWellFormedUnicode(args.falsification_condition, 'falsification_condition')
          for (const ref of args.target_cluster_ids) {
            if (!HYPOTHESIS_ID.test(ref)) throw new Error('target_cluster_ids must use opaque cluster identities')
          }
          request = {
            ...common,
            operation: args.operation,
            statement: args.statement,
            falsificationCondition: args.falsification_condition,
            targetClusterIds: args.target_cluster_ids,
          }
          break
        }
        case 'retire':
          if (args.statement !== undefined || args.falsification_condition !== undefined
            || args.target_cluster_ids !== undefined) {
            throw new Error('retire does not accept statement, falsification_condition, or target_cluster_ids')
          }
          request = { ...common, operation: 'retire' }
          break
        /* v8 ignore next 2 -- the tool schema closes the operation union before execution. */
        default:
          return assertNever(args.operation)
      }
      const hypothesis = await ctx.promptOptimization.commitHypothesis(requireAgent(exec.agent), request)
      return {
        schema_version: 1 as const,
        action_id: hypothesis.actionId,
        study_id: hypothesis.studyId,
        hypothesis_id: hypothesis.hypothesisId,
        operation: hypothesis.operation,
        status: hypothesis.status,
        previous_revision: hypothesis.previousRevision,
        new_revision: hypothesis.newRevision,
      }
    },
    isConcurrencySafe: () => false,
    presentCall: (args): GenericCallView => ({
      card: 'generic',
      title: `Commit Prompt Optimization hypothesis ${args.operation}`,
      kind: 'execute',
      rawInput: args.study_id,
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'prompt_optimization_experiment',
    description: 'Commit exactly one Prompt Optimization experiment action. materialize_candidate persists a bounded Candidate Prompt. screen_candidate starts deterministic structural validation. evaluate_candidate compares a screened Candidate with the frozen checkpoint through a Harness background Job on trusted selection-v1 data. Re-observe after the Job completion notice before choosing another research action.',
    parameters: {
      study_id: {
        type: 'string', required: true,
        description: 'Exact Study id supplied by the human or trusted deployment.',
      },
      expected_revision: {
        type: 'integer', required: true,
        description: 'Positive Study revision consumed by this atomic experiment action.',
      },
      idempotency_key: {
        type: 'string', required: true,
        description: 'Retry-stable identity for exactly-once preparation.',
      },
      operation: {
        type: 'string', required: true, enum: ['materialize_candidate', 'screen_candidate', 'evaluate_candidate'],
        description: 'Materialize one Candidate, start a deterministic Screen, or start a paired Selection Evaluation.',
      },
      hypothesis_id: {
        type: 'string',
        description: 'Required only for materialize_candidate: existing mutable Hypothesis tested by the Candidate.',
      },
      parent_candidate_ids: {
        type: 'array', items: { type: 'string' },
        description: 'Required only for materialize_candidate: ordered in-Study parents; empty creates generation one.',
      },
      candidate_prompt: {
        type: 'string',
        description: 'Required only for materialize_candidate: bounded Prompt persisted as a private Artifact.',
      },
      candidate_id: {
        type: 'string',
        description: 'Required for screen_candidate and evaluate_candidate: materialized Candidate identity.',
      },
      evaluation_profile: {
        type: 'string', enum: ['static-v1', 'selection-v1'],
        description: 'Required for evaluation actions: static-v1 for Screen or selection-v1 for paired quality comparison.',
      },
      evidence_refs: {
        type: 'array', required: true, items: { type: 'string' },
        description: 'One or more in-Study opaque evidence references motivating the action.',
      },
      rationale: {
        type: 'string', required: true,
        description: 'Non-sensitive research rationale for the action.',
      },
    },
    output: {
      schema: EXPERIMENT_ACTION_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      validateExperimentCommon(args)
      let request: ExperimentRequest
      switch (args.operation) {
        case 'materialize_candidate': {
          if (args.hypothesis_id === undefined || args.parent_candidate_ids === undefined
            || args.candidate_prompt === undefined) {
            throw new Error('materialize_candidate requires hypothesis_id, parent_candidate_ids, and candidate_prompt')
          }
          if (args.candidate_id !== undefined || args.evaluation_profile !== undefined) {
            throw new Error('materialize_candidate does not accept candidate_id or evaluation_profile')
          }
          if (!HYPOTHESIS_ID.test(args.hypothesis_id)) {
            throw new Error('hypothesis_id must be a valid hypothesis identity')
          }
          if (args.parent_candidate_ids.length > MAX_PARENT_CANDIDATES) {
            throw new Error(`parent_candidate_ids cannot exceed ${MAX_PARENT_CANDIDATES} entries`)
          }
          if (new Set(args.parent_candidate_ids).size !== args.parent_candidate_ids.length
            || args.parent_candidate_ids.some(id => !CANDIDATE_ID.test(id))) {
            throw new Error('parent_candidate_ids must contain unique Candidate identities')
          }
          const candidatePrompt = args.candidate_prompt
          requireWellFormedUnicode(candidatePrompt, 'candidate_prompt')
          if (candidatePrompt.trim().length < 10) {
            throw new Error('candidate_prompt must contain at least 10 characters of substance')
          }
          if (new TextEncoder().encode(candidatePrompt).byteLength > MAX_CANDIDATE_PROMPT_BYTES) {
            throw new Error(`candidate_prompt cannot exceed ${MAX_CANDIDATE_PROMPT_BYTES} UTF-8 bytes`)
          }
          request = {
            studyId: StudyId(args.study_id),
            expectedRevision: args.expected_revision,
            idempotencyKey: args.idempotency_key,
            operation: 'materialize_candidate',
            hypothesisId: HypothesisId(args.hypothesis_id),
            parentCandidateIds: args.parent_candidate_ids.map(CandidateId),
            candidatePrompt,
            evidenceRefs: args.evidence_refs.map(ArtifactRef),
            rationale: args.rationale,
            signal: exec.signal,
          }
          break
        }
        case 'screen_candidate':
          if (args.candidate_id === undefined || args.evaluation_profile === undefined) {
            throw new Error('screen_candidate requires candidate_id and evaluation_profile')
          }
          if (args.evaluation_profile !== 'static-v1') {
            throw new Error('screen_candidate requires evaluation_profile static-v1')
          }
          if (args.hypothesis_id !== undefined || args.parent_candidate_ids !== undefined
            || args.candidate_prompt !== undefined) {
            throw new Error('screen_candidate does not accept Candidate materialization fields')
          }
          if (!CANDIDATE_ID.test(args.candidate_id)) {
            throw new Error('candidate_id must be a valid Candidate identity')
          }
          request = {
            studyId: StudyId(args.study_id),
            expectedRevision: args.expected_revision,
            idempotencyKey: args.idempotency_key,
            operation: 'screen_candidate',
            candidateId: CandidateId(args.candidate_id),
            evaluationProfile: args.evaluation_profile,
            evidenceRefs: args.evidence_refs.map(ArtifactRef),
            rationale: args.rationale,
            signal: exec.signal,
          }
          break
        case 'evaluate_candidate':
          if (args.candidate_id === undefined || args.evaluation_profile === undefined) {
            throw new Error('evaluate_candidate requires candidate_id and evaluation_profile')
          }
          if (args.evaluation_profile !== 'selection-v1') {
            throw new Error('evaluate_candidate requires evaluation_profile selection-v1')
          }
          if (args.hypothesis_id !== undefined || args.parent_candidate_ids !== undefined
            || args.candidate_prompt !== undefined) {
            throw new Error('evaluate_candidate does not accept Candidate materialization fields')
          }
          if (!CANDIDATE_ID.test(args.candidate_id)) {
            throw new Error('candidate_id must be a valid Candidate identity')
          }
          request = {
            studyId: StudyId(args.study_id),
            expectedRevision: args.expected_revision,
            idempotencyKey: args.idempotency_key,
            operation: 'evaluate_candidate',
            candidateId: CandidateId(args.candidate_id),
            evaluationProfile: args.evaluation_profile,
            evidenceRefs: args.evidence_refs.map(ArtifactRef),
            rationale: args.rationale,
            signal: exec.signal,
          }
          break
        /* v8 ignore next 2 -- the Tool schema closes the operation union. */
        default:
          return assertNever(args.operation)
      }
      const action = await ctx.promptOptimization.commitExperiment(requireAgent(exec.agent), request)
      return action.operation === 'materialize_candidate'
        ? {
          schema_version: 1 as const,
          action_id: action.actionId,
          study_id: action.studyId,
          operation: action.operation,
          candidate_id: action.candidateId,
          hypothesis_id: action.hypothesisId,
          status: action.status,
          generation: action.generation,
          parent_candidate_ids: [...action.parentCandidateIds],
          prompt_artifact_ref: action.promptArtifactRef,
          prompt_sha256: action.promptSha256,
          budget: action.budget,
          previous_revision: action.previousRevision,
          new_revision: action.newRevision,
        }
        : action.operation === 'screen_candidate' || action.operation === 'evaluate_candidate'
          ? publicEvaluationAction(action, action.operation)
          : (() => { throw new Error('Prompt Optimization service returned an unexpected Evaluation action') })()
    },
    isConcurrencySafe: () => false,
    presentCall: (args): GenericCallView => ({
      card: 'generic',
      title: args.operation === 'screen_candidate'
        ? 'Start Prompt Optimization Screen Evaluation'
        : args.operation === 'evaluate_candidate'
          ? 'Start Prompt Optimization Selection Evaluation'
          : 'Materialize Prompt Optimization Candidate',
      kind: 'execute',
      rawInput: args.study_id,
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'prompt_optimization_recover',
    description: 'Start a new Harness Job attempt for one durable non-terminal Evaluation Run whose recorded process-local Job no longer exists. The Kernel preserves the same Evaluation Run and budget reservation, marks the prior attempt lost, and advances the Study revision.',
    parameters: {
      study_id: { type: 'string', required: true, description: 'Study containing the recoverable Evaluation Run.' },
      expected_revision: { type: 'integer', required: true, description: 'Current positive Study revision.' },
      idempotency_key: { type: 'string', required: true, description: 'Retry-stable identity for this recovery attempt.' },
      evaluation_run_id: { type: 'string', required: true, description: 'Durable Evaluation Run identity from observation.' },
      rationale: { type: 'string', required: true, description: 'Non-sensitive reason the prior Harness Job is considered lost.' },
    },
    output: {
      schema: EVALUATION_ACTION_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      validateStudyRevisionAndIdempotency(args.study_id, args.expected_revision, args.idempotency_key)
      if (!/^evaluation-run-[0-9a-f]{64}$/.test(args.evaluation_run_id)) {
        throw new Error('evaluation_run_id must be a valid Evaluation Run identity')
      }
      requireWellFormedUnicode(args.rationale, 'rationale')
      if (args.rationale.trim().length === 0) throw new Error('rationale must be non-empty')
      const request: EvaluationRecoveryRequest = {
        studyId: StudyId(args.study_id),
        expectedRevision: args.expected_revision,
        idempotencyKey: args.idempotency_key,
        evaluationRunId: EvaluationRunId(args.evaluation_run_id),
        rationale: args.rationale,
        signal: exec.signal,
      }
      const action = await ctx.promptOptimization.recoverEvaluation(requireAgent(exec.agent), request)
      if (action.operation !== 'recover') {
        throw new Error('Prompt Optimization service returned a non-recovery Evaluation action')
      }
      return publicEvaluationAction(action, 'recover')
    },
    isConcurrencySafe: () => false,
    presentCall: (args): GenericCallView => ({
      card: 'generic',
      title: 'Recover Prompt Optimization Evaluation',
      kind: 'execute',
      rawInput: args.evaluation_run_id,
    }),
  }))

}
