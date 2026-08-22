/**
 * Hypothesis-capable model Consumer for the Prompt Optimization capability.
 * @module @deepseek-ai/dsh-tool-prompt-optimization
 */

import type { Context } from '@deepseek-ai/cordis'
import { HypothesisId, StudyId, type HypothesisRequest, type Observation } from '@deepseek-ai/dsh-prompt-optimization'
import { defineTool } from '@deepseek-ai/dsh-tools'
import type { GenericCallView } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-system-prompt'

export const name = 'tool-prompt-optimization'
export const inject = ['promptOptimization', 'tools', 'systemPrompt']

const STUDY_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/
const HYPOTHESIS_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/
const IDEMPOTENCY_KEY = /^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/
const ARTIFACT_REF_PATTERN = /^artifact:sha256:[0-9a-f]{64}$/

const HYPOTHESIS_WRITE_GUIDANCE = 'Prompt Optimization is hypothesis-capable. Call prompt_optimization_observe before each hypothesis write, then use prompt_optimization_hypothesis with the observed revision, a retry-stable idempotency key, an explicit caller-owned hypothesis id, in-study evidence, and a rationale. Propose and revise also require a statement, a rejection condition, and target failure clusters; retire accepts none of those replacement fields. The deterministic kernel validates request structure, references, state, and revision ownership before one atomic commit. It does not perform experiments or claim semantic proof of falsifiability.'

/** Model-facing snake_case observation value. */
export interface PublicObservation {
  schema_version: 1
  study_id: string
  revision: number
  state: Observation['state']
  objective: string
  prompt: { sha256: string }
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
  budget: { counters: Array<{ name: string; hard_limit: number; used: number; remaining: number }> }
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
    schema_version: { type: 'integer', required: true, enum: [1] },
    study_id: { type: 'string', required: true },
    revision: { type: 'integer', required: true },
    state: {
      type: 'string',
      required: true,
      enum: ['ready', 'exploring', 'gate_ready', 'completed', 'exhausted', 'blocked', 'failed'],
    },
    objective: { type: 'string', required: true },
    prompt: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: { sha256: { type: 'string', required: true } },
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
              remaining: { type: 'integer', required: true },
            },
          },
        },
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
            enum: ['propose_hypothesis', 'request_experiment', 'stop'],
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
    schema_version: 1,
    study_id: value.studyId,
    revision: value.revision,
    state: value.state,
    objective: value.objective,
    prompt: value.prompt,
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
    budget: {
      counters: value.budget.counters.map(counter => ({
        name: counter.name,
        hard_limit: counter.hardLimit,
        used: counter.used,
        remaining: counter.remaining,
      })),
    },
    allowed_actions: value.allowedActions.map(action => ({ ...action })),
    artifact_refs: [...value.artifactRefs],
    protection: {
      raw_examples_included: false,
      per_example_outputs_included: false,
      protected_metrics_included: false,
    },
  }
}

/* v8 ignore next 3 -- only the ignored schema-closed default calls this guard. */
function assertNever(value: never): never {
  throw new Error(`unsupported hypothesis operation: ${String(value)}`)
}

/**
 * Register the hypothesis-capable system guidance and write tools.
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
    description: 'Read one revision-fenced, blind Prompt Optimization study snapshot. The result contains only aggregate metrics, failure clusters, hypothesis summaries, hard-budget counters, current action authority, and opaque artifact references. It never returns raw dev/protected examples, per-example outputs, protected metrics, or filesystem paths.',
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
      const observation = await ctx.promptOptimization.observe({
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
      if (args.rationale.trim().length === 0) {
        throw new Error('rationale must be non-empty')
      }
      const common = {
        studyId: StudyId(args.study_id),
        expectedRevision: args.expected_revision,
        idempotencyKey: args.idempotency_key,
        hypothesisId: HypothesisId(args.hypothesis_id),
        evidenceRefs: args.evidence_refs,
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
      const hypothesis = await ctx.promptOptimization.commitHypothesis(request)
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
}
