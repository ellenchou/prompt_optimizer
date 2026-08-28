/**
 * Candidate-capable model Consumer for the Prompt Optimization capability.
 * @module @deepseek-ai/dsh-tool-prompt-optimization
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  ArtifactRef,
  CandidateId,
  EpisodeId,
  EvaluationRunId,
  HypothesisId,
  StudyId,
  type ContinuationDirectiveRequest,
  type EvaluationAction,
  type EvaluationRecoveryRequest,
  type ExhaustionCompletionCertificate,
  type ExperimentRequest,
  type GateRequest,
  type HypothesisRequest,
  type Observation,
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

const PUBLIC_SCREEN_METRICS = new Set([
  'screen_pass_bps',
  'static_screen_pass_bps',
  'screen_utility_bps',
  'positive_direction_bps',
  'new_regression_advisory_exceeded_bps',
  'parse_failure_count',
  'new_regression_count',
  'new_regression_rate_bps',
  'overall_delta_combined_score_bps',
  'target_delta_combined_score_bps',
  'guard_delta_combined_score_bps',
  'target_delta_boundary_f1_bps',
])

const PUBLIC_PAIRED_METRICS = new Set([
  'selection_sample_count',
  'selection_repeat_count',
  'selection_call_count',
  'parse_failure_count',
  'fixed_badcase_count',
  'new_regression_count',
  'new_regression_rate_bps',
  'persistent_failure_count',
  'retained_correct_count',
  'unstable_sample_count',
  'overall_candidate_hard_validity_bps',
  'overall_delta_combined_score_bps',
  'overall_delta_combined_score_std_bps',
  'overall_delta_combined_score_sem_bps',
  'overall_delta_combined_score_lcb_bps',
  'overall_delta_combined_score_ucb_bps',
  'overall_delta_exact_match_bps',
  'overall_delta_exact_match_lcb_bps',
  'target_delta_boundary_f1_bps',
  'target_delta_boundary_f1_std_bps',
  'target_delta_boundary_f1_sem_bps',
  'target_delta_boundary_f1_lcb_bps',
  'target_delta_boundary_f1_ucb_bps',
  'guard_delta_boundary_f1_bps',
  'guard_delta_boundary_f1_lcb_bps',
])

const HYPOTHESIS_WRITE_GUIDANCE = 'Prompt Optimization supports durable hypotheses, bounded multi-Candidate Episodes, model-backed opt_train Screen, deterministic Top-K and Pareto selection, paired opt_val and independent dev Evaluation, evidence-grounded continuation directives, a human-approved protected Gate, and promotion or Kernel-proven exhaustion completion certificates. Call prompt_optimization_observe before every write. Writes are executable only when the current Harness Session and active Goal own the Study Controller Lease. Use prompt_optimization_hypothesis for falsifiable hypotheses, prompt_optimization_experiment for open_episode, materialize_candidate, screen_candidate, select_candidates, evaluate_candidate, select_finalist, or evaluate_finalist, and prompt_optimization_directive after a settled unsuccessful Episode. Commit that directive before reopening, revising, or retiring its source Hypothesis; unrelated Hypotheses remain independently actionable. Use opt-train-screen-v1 for Candidate screening. Set evidence_grade to advisory for a small online probe that cannot advance the Candidate funnel, or omit it/request authoritative for promotion-bearing evaluation through the deployment-selected backend. The deployment-owned manifest and evaluator identity are frozen before the background Job starts. After a Screen, Selection, or dev Job completes, call job_output once and re-observe before choosing another action. Commit deterministic Top-K after all Screens settle, evaluate every shortlisted Candidate on opt_val, select one Pareto finalist, and run independent dev validation. Only when dev produces the sole gate-ready finalist, call prompt_optimization_request_gate; the Harness asks the user for one-shot approval before any Gate budget is reserved or protected work starts. A protected Gate returns a Harness Job id; collect it through job_output, then re-observe for the aggregate pass/veto reason, promotion state, and completion certificate. After a protected pass or Kernel-proven hard-budget exhaustion, only call get_goal and update_goal complete when the observation contains the matching terminal certificate. Use prompt_optimization_recover only when observation allows recover and the recorded Job is no longer active; the same action may retry a terminal failed or killed attempt when the Kernel marks it safely retryable. The kernel owns durable identities, private Screen, Selection, and protected data, deterministic scoring, Artifact persistence, hard-budget reservation and settlement, revision fencing, promotion, and recovery. Never request private paths, samples, outputs, evaluator overrides, threshold overrides, or direct promotion.'

function publicEvaluationMetrics(
  evaluation: Observation['evaluations'][number],
): Array<{ name: string; value: number }> | undefined {
  if (evaluation.aggregateMetrics === undefined) return undefined
  if (evaluation.evaluationProfile === 'static-v1') {
    return evaluation.aggregateMetrics.map(metric => ({ ...metric }))
  }
  const names = evaluation.evaluationScope === 'screen'
    ? PUBLIC_SCREEN_METRICS
    : PUBLIC_PAIRED_METRICS
  return evaluation.aggregateMetrics
    .filter(metric => names.has(metric.name))
    .map(metric => ({ ...metric }))
}


/** Model-facing snake_case observation value. */
export interface PublicObservation {
  schema_version: 12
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
  candidate_pool: {
    episodes: Array<{
      episode_id: string
      hypothesis_id: string
      status: Observation['candidatePool']['episodes'][number]['status']
      candidate_limit: number
      candidate_ids: string[]
      selected_candidate_id?: string
      created_revision: number
      closed_revision?: number
    }>
    rankings: Array<{
      action_id: string
      operation: 'select_candidates' | 'select_finalist'
      episode_id: string
      status: 'shortlisted' | 'finalist_selected' | 'closed'
      selected_candidate_ids: string[]
      finalist_candidate_id?: string
      report_ref: string
      report_sha256: string
      committed_revision: number
    }>
  }
  frontier: {
    candidates: Array<{
      candidate_id: string
      episode_id: string
      candidate_ordinal: number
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
    evaluation_scope: 'screen' | 'selection' | 'development' | 'protected'
    evaluation_profile: 'static-v1' | 'opt-train-screen-v1' | 'selection-v1' | 'dev-v1' | 'protected-v1'
    evaluator_backend_id?: string
    evaluator_evidence_grade?: 'advisory' | 'authoritative'
    evaluator_execution_mode?: 'online' | 'batch'
    screen_manifest_sha256?: string
    selection_manifest_sha256?: string
    dev_manifest_sha256?: string
    status: Observation['evaluations'][number]['status']
    attempt: number
    aggregate_metrics?: Array<{ name: string; value: number }>
    evidence_ref?: string
    reason_code?: string
    gate_decision?: {
      decision: 'pass' | 'veto'
      reason_code: string
      decision_hash: string
      repeat_count: number
      promoted: boolean
    }
    budgets: Array<{
      name: 'episodes' | 'model_calls' | 'screening_samples' | 'selection_samples' | 'development_samples' | 'gate_requests' | 'protected_runs'
      amount: number
      committed: number
      released: number
      reserved: number
      status: 'reserved' | 'committed' | 'released' | 'partially_committed'
    }>
  }>
  causal_ledger: Array<{
    evaluation_run_id: string
    candidate_id: string
    hypothesis_id: string
    hypothesis_outcome: 'supported' | 'rejected' | 'inconclusive'
    aligned_sample_count: number
    outcome_counts: {
      fixed_badcase: number
      new_regression: number
      persistent_failure: number
      retained_correct: number
      unstable: number
    }
    cluster_outcomes: Array<{
      cluster_id: string
      outcome_counts: Partial<Record<'fixed_badcase' | 'new_regression' | 'persistent_failure' | 'retained_correct' | 'unstable', number>>
    }>
    reflection: {
      schema_version: 1
      prioritized_failing_clusters: Array<{
        cluster_id: string
        unresolved_count: number
        new_regression_count: number
        persistent_failure_count: number
        unstable_count: number
      }>
      unclustered_failure_count: number
      parse_failure_count: number
      candidate_hard_validity_bps: number
      delta_combined_score_bps: { overall: number; target: number; guard: number }
      transition_counts: {
        fixed_badcase: number
        new_regression: number
        persistent_failure: number
      }
    }
    evidence_ref: string
    committed_revision: number
  }>
  finalist_decisions: Array<{
    evaluation_run_id: string
    candidate_id: string
    episode_id: string
    decision: 'eligible' | 'reject'
    reason_code: string
    gate_band: 'low' | 'mid' | 'high'
    reason_codes: string[]
    decision_hash: string
    report_ref: string
    committed_revision: number
  }>
  directives: Array<{
    directive_id: string
    operation: 'continue' | 'reframe_hypothesis' | 'switch_domain' | 'mark_exhausted'
    episode_id: string
    hypothesis_id: string
    target_cluster_ids: string[]
    evidence_refs: string[]
    next_action: 'open_episode' | 'revise_hypothesis' | 'propose_hypothesis' | 'stop'
    committed_revision: number
  }>
  promotion: null | {
    candidate_id: string
    evaluation_run_id: string
    prompt: { sha256: string; artifact_ref: string }
    protected_decision_hash: string
    promoted_revision: number
  }
  completion_certificate: null | ({
    schema_version: 1
    certificate_id: string
    certificate_sha256: string
    study_id: string
    study_revision: number
    goal_id: string
    goal_objective_sha256: string
    budget_audit_sha256: string
    artifact_manifest_sha256: string
  } & ({
    terminal_state: 'completed'
    outcome: 'promoted'
    candidate_id: string
    evaluation_run_id: string
    metrics_summary_sha256: string
    protected_decision_sha256: string
  } | {
    terminal_state: 'exhausted'
    outcome: 'exhausted'
    directive_id: string
    episode_id: string
    hypothesis_id: string
    reason_codes: string[]
    insufficient_budget_names: string[]
    exhaustion_summary_sha256: string
  }))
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
    protected_inputs_included: false
    protected_outputs_included: false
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

const EXHAUSTION_COMPLETION_CERTIFICATE_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schema_version: { type: 'integer', required: true, enum: [1] },
    certificate_id: { type: 'string', required: true },
    certificate_sha256: { type: 'string', required: true },
    study_id: { type: 'string', required: true },
    study_revision: { type: 'integer', required: true },
    terminal_state: { type: 'string', required: true, enum: ['exhausted'] },
    outcome: { type: 'string', required: true, enum: ['exhausted'] },
    directive_id: { type: 'string', required: true },
    episode_id: { type: 'string', required: true },
    hypothesis_id: { type: 'string', required: true },
    reason_codes: { type: 'array', required: true, items: { type: 'string' } },
    insufficient_budget_names: { type: 'array', required: true, items: { type: 'string' } },
    goal_id: { type: 'string', required: true },
    goal_objective_sha256: { type: 'string', required: true },
    exhaustion_summary_sha256: { type: 'string', required: true },
    budget_audit_sha256: { type: 'string', required: true },
    artifact_manifest_sha256: { type: 'string', required: true },
  },
} as const

function publicExhaustionCertificate(value: ExhaustionCompletionCertificate) {
  return {
    schema_version: value.schemaVersion,
    certificate_id: value.certificateId,
    certificate_sha256: value.certificateSha256,
    study_id: value.studyId,
    study_revision: value.studyRevision,
    terminal_state: value.terminalState,
    outcome: value.outcome,
    directive_id: value.directiveId,
    episode_id: value.episodeId,
    hypothesis_id: value.hypothesisId,
    reason_codes: [...value.reasonCodes],
    insufficient_budget_names: [...value.insufficientBudgetNames],
    goal_id: value.goalId,
    goal_objective_sha256: value.goalObjectiveSha256,
    exhaustion_summary_sha256: value.exhaustionSummarySha256,
    budget_audit_sha256: value.budgetAuditSha256,
    artifact_manifest_sha256: value.artifactManifestSha256,
  }
}

const OBSERVATION_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schema_version: { type: 'integer', required: true, enum: [12] },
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
    candidate_pool: {
      type: 'object',
      required: true,
      additionalProperties: false,
      properties: {
        episodes: {
          type: 'array',
          required: true,
          items: {
            type: 'object',
            additionalProperties: false,
            properties: {
              episode_id: { type: 'string', required: true },
              hypothesis_id: { type: 'string', required: true },
              status: { type: 'string', required: true, enum: ['open', 'selection', 'finalist_selected', 'closed'] },
              candidate_limit: { type: 'integer', required: true },
              candidate_ids: { type: 'array', required: true, items: { type: 'string' } },
              selected_candidate_id: { type: 'string' },
              created_revision: { type: 'integer', required: true },
              closed_revision: { type: 'integer' },
            },
          },
        },
        rankings: {
          type: 'array', required: true,
          items: {
            type: 'object', additionalProperties: false,
            properties: {
              action_id: { type: 'string', required: true },
              operation: { type: 'string', required: true, enum: ['select_candidates', 'select_finalist'] },
              episode_id: { type: 'string', required: true },
              status: { type: 'string', required: true, enum: ['shortlisted', 'finalist_selected', 'closed'] },
              selected_candidate_ids: { type: 'array', required: true, items: { type: 'string' } },
              finalist_candidate_id: { type: 'string' },
              report_ref: { type: 'string', required: true },
              report_sha256: { type: 'string', required: true },
              committed_revision: { type: 'integer', required: true },
            },
          },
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
              episode_id: { type: 'string', required: true },
              candidate_ordinal: { type: 'integer', required: true },
              hypothesis_id: { type: 'string', required: true },
              status: { type: 'string', required: true, enum: ['materialized', 'screen_passed', 'screen_rejected', 'shortlisted', 'screened_out', 'evaluated', 'pareto_rejected', 'finalist', 'ineligible', 'gate_ready', 'promoted', 'vetoed'] },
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
          evaluation_scope: { type: 'string', required: true, enum: ['screen', 'selection', 'development', 'protected'] },
          evaluation_profile: { type: 'string', required: true, enum: ['static-v1', 'opt-train-screen-v1', 'selection-v1', 'dev-v1', 'protected-v1'] },
          evaluator_backend_id: { type: 'string' },
          evaluator_evidence_grade: { type: 'string', enum: ['advisory', 'authoritative'] },
          evaluator_execution_mode: { type: 'string', enum: ['online', 'batch'] },
          screen_manifest_sha256: { type: 'string' },
          selection_manifest_sha256: { type: 'string' },
          dev_manifest_sha256: { type: 'string' },
          status: { type: 'string', required: true, enum: ['prepared', 'running', 'completed', 'killed', 'failed'] },
          attempt: { type: 'integer', required: true },
          aggregate_metrics: { type: 'array', items: METRIC_SCHEMA },
          evidence_ref: { type: 'string' },
          reason_code: { type: 'string' },
          gate_decision: {
            type: 'object',
            additionalProperties: false,
            properties: {
              decision: { type: 'string', required: true, enum: ['pass', 'veto'] },
              reason_code: { type: 'string', required: true },
              decision_hash: { type: 'string', required: true },
              repeat_count: { type: 'integer', required: true },
              promoted: { type: 'boolean', required: true },
            },
          },
          budgets: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                name: { type: 'string', required: true, enum: ['episodes', 'model_calls', 'screening_samples', 'selection_samples', 'development_samples', 'gate_requests', 'protected_runs'] },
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
    causal_ledger: {
      type: 'array', required: true,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          evaluation_run_id: { type: 'string', required: true },
          candidate_id: { type: 'string', required: true },
          hypothesis_id: { type: 'string', required: true },
          hypothesis_outcome: { type: 'string', required: true, enum: ['supported', 'rejected', 'inconclusive'] },
          aligned_sample_count: { type: 'integer', required: true },
          outcome_counts: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              fixed_badcase: { type: 'integer', required: true },
              new_regression: { type: 'integer', required: true },
              persistent_failure: { type: 'integer', required: true },
              retained_correct: { type: 'integer', required: true },
              unstable: { type: 'integer', required: true },
            },
          },
          cluster_outcomes: {
            type: 'array', required: true,
            items: {
              type: 'object', additionalProperties: false,
              properties: {
                cluster_id: { type: 'string', required: true },
                outcome_counts: {
                  type: 'object', required: true, additionalProperties: false,
                  properties: {
                    fixed_badcase: { type: 'integer' },
                    new_regression: { type: 'integer' },
                    persistent_failure: { type: 'integer' },
                    retained_correct: { type: 'integer' },
                    unstable: { type: 'integer' },
                  },
                },
              },
            },
          },
          reflection: {
            type: 'object', required: true, additionalProperties: false,
            properties: {
              schema_version: { type: 'integer', required: true, enum: [1] },
              prioritized_failing_clusters: {
                type: 'array', required: true,
                items: {
                  type: 'object', additionalProperties: false,
                  properties: {
                    cluster_id: { type: 'string', required: true },
                    unresolved_count: { type: 'integer', required: true },
                    new_regression_count: { type: 'integer', required: true },
                    persistent_failure_count: { type: 'integer', required: true },
                    unstable_count: { type: 'integer', required: true },
                  },
                },
              },
              unclustered_failure_count: { type: 'integer', required: true },
              parse_failure_count: { type: 'integer', required: true },
              candidate_hard_validity_bps: { type: 'integer', required: true },
              delta_combined_score_bps: {
                type: 'object', required: true, additionalProperties: false,
                properties: {
                  overall: { type: 'integer', required: true },
                  target: { type: 'integer', required: true },
                  guard: { type: 'integer', required: true },
                },
              },
              transition_counts: {
                type: 'object', required: true, additionalProperties: false,
                properties: {
                  fixed_badcase: { type: 'integer', required: true },
                  new_regression: { type: 'integer', required: true },
                  persistent_failure: { type: 'integer', required: true },
                },
              },
            },
          },
          evidence_ref: { type: 'string', required: true },
          committed_revision: { type: 'integer', required: true },
        },
      },
    },
    finalist_decisions: {
      type: 'array', required: true,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          evaluation_run_id: { type: 'string', required: true },
          candidate_id: { type: 'string', required: true },
          episode_id: { type: 'string', required: true },
          decision: { type: 'string', required: true, enum: ['eligible', 'reject'] },
          reason_code: { type: 'string', required: true },
          gate_band: { type: 'string', required: true, enum: ['low', 'mid', 'high'] },
          reason_codes: { type: 'array', required: true, items: { type: 'string' } },
          decision_hash: { type: 'string', required: true },
          report_ref: { type: 'string', required: true },
          committed_revision: { type: 'integer', required: true },
        },
      },
    },
    directives: {
      type: 'array', required: true,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          directive_id: { type: 'string', required: true },
          operation: { type: 'string', required: true, enum: ['continue', 'reframe_hypothesis', 'switch_domain', 'mark_exhausted'] },
          episode_id: { type: 'string', required: true },
          hypothesis_id: { type: 'string', required: true },
          target_cluster_ids: { type: 'array', required: true, items: { type: 'string' } },
          evidence_refs: { type: 'array', required: true, items: { type: 'string' } },
          next_action: { type: 'string', required: true, enum: ['open_episode', 'revise_hypothesis', 'propose_hypothesis', 'stop'] },
          committed_revision: { type: 'integer', required: true },
        },
      },
    },
    promotion: {
      required: true,
      oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            candidate_id: { type: 'string', required: true },
            evaluation_run_id: { type: 'string', required: true },
            prompt: {
              type: 'object',
              required: true,
              additionalProperties: false,
              properties: {
                sha256: { type: 'string', required: true },
                artifact_ref: { type: 'string', required: true },
              },
            },
            protected_decision_hash: { type: 'string', required: true },
            promoted_revision: { type: 'integer', required: true },
          },
        },
        { type: 'null' },
      ],
    },
    completion_certificate: {
      required: true,
      oneOf: [
        {
          type: 'object',
          additionalProperties: false,
          properties: {
            schema_version: { type: 'integer', required: true, enum: [1] },
            certificate_id: { type: 'string', required: true },
            certificate_sha256: { type: 'string', required: true },
            study_id: { type: 'string', required: true },
            study_revision: { type: 'integer', required: true },
            goal_id: { type: 'string', required: true },
            goal_objective_sha256: { type: 'string', required: true },
            budget_audit_sha256: { type: 'string', required: true },
            artifact_manifest_sha256: { type: 'string', required: true },
            terminal_state: { type: 'string', required: true, enum: ['completed'] },
            outcome: { type: 'string', required: true, enum: ['promoted'] },
            candidate_id: { type: 'string', required: true },
            evaluation_run_id: { type: 'string', required: true },
            metrics_summary_sha256: { type: 'string', required: true },
            protected_decision_sha256: { type: 'string', required: true },
          },
        },
        EXHAUSTION_COMPLETION_CERTIFICATE_SCHEMA,
        { type: 'null' },
      ],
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
            enum: ['propose_hypothesis', 'request_experiment', 'choose_direction', 'request_gate', 'recover', 'complete_goal', 'stop'],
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
        protected_inputs_included: { type: 'boolean', required: true, enum: [false] },
        protected_outputs_included: { type: 'boolean', required: true, enum: [false] },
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
    schema_version: 12,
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
    candidate_pool: {
      episodes: value.candidatePool.episodes.map(episode => ({
        episode_id: episode.episodeId,
        hypothesis_id: episode.hypothesisId,
        status: episode.status,
        candidate_limit: episode.candidateLimit,
        candidate_ids: [...episode.candidateIds],
        ...episode.selectedCandidateId === undefined
          ? {}
          : { selected_candidate_id: episode.selectedCandidateId },
        created_revision: episode.createdRevision,
        ...episode.closedRevision === undefined ? {} : { closed_revision: episode.closedRevision },
      })),
      rankings: value.candidatePool.rankings.map(ranking => ({
        action_id: ranking.actionId,
        operation: ranking.operation,
        episode_id: ranking.episodeId,
        status: ranking.status,
        selected_candidate_ids: [...ranking.selectedCandidateIds],
        ...ranking.finalistCandidateId === undefined
          ? {}
          : { finalist_candidate_id: ranking.finalistCandidateId },
        report_ref: ranking.reportRef,
        report_sha256: ranking.reportSha256,
        committed_revision: ranking.committedRevision,
      })),
    },
    frontier: {
      candidates: value.frontier.candidates.map(candidate => ({
        candidate_id: candidate.candidateId,
        episode_id: candidate.episodeId,
        candidate_ordinal: candidate.candidateOrdinal,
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
    evaluations: value.evaluations.map((evaluation) => {
      const aggregateMetrics = publicEvaluationMetrics(evaluation)
      return {
        evaluation_run_id: evaluation.evaluationRunId,
        candidate_id: evaluation.candidateId,
        evaluation_scope: evaluation.evaluationScope,
        evaluation_profile: evaluation.evaluationProfile,
        ...evaluation.evaluatorBackendId === undefined
          ? {}
          : { evaluator_backend_id: evaluation.evaluatorBackendId },
        ...evaluation.evaluatorEvidenceGrade === undefined
          ? {}
          : { evaluator_evidence_grade: evaluation.evaluatorEvidenceGrade },
        ...evaluation.evaluatorExecutionMode === undefined
          ? {}
          : { evaluator_execution_mode: evaluation.evaluatorExecutionMode },
        ...evaluation.screenManifestSha256 === undefined
          ? {}
          : { screen_manifest_sha256: evaluation.screenManifestSha256 },
        ...evaluation.selectionManifestSha256 === undefined
          ? {}
          : { selection_manifest_sha256: evaluation.selectionManifestSha256 },
        ...evaluation.devManifestSha256 === undefined
          ? {}
          : { dev_manifest_sha256: evaluation.devManifestSha256 },
        status: evaluation.status,
        attempt: evaluation.attempt,
        ...aggregateMetrics === undefined ? {} : { aggregate_metrics: aggregateMetrics },
        ...evaluation.evidenceRef === undefined ? {} : { evidence_ref: evaluation.evidenceRef },
        ...evaluation.reasonCode === undefined ? {} : { reason_code: evaluation.reasonCode },
        ...evaluation.gateDecision === undefined ? {} : {
          gate_decision: {
            decision: evaluation.gateDecision.decision,
            reason_code: evaluation.gateDecision.reasonCode,
            decision_hash: evaluation.gateDecision.decisionHash,
            repeat_count: evaluation.gateDecision.repeatCount,
            promoted: evaluation.gateDecision.promoted,
          },
        },
        budgets: evaluation.budgets.map(budget => ({ ...budget })),
      }
    }),
    causal_ledger: value.causalLedger.map(entry => ({
      evaluation_run_id: entry.evaluationRunId,
      candidate_id: entry.candidateId,
      hypothesis_id: entry.hypothesisId,
      hypothesis_outcome: entry.hypothesisOutcome,
      aligned_sample_count: entry.alignedSampleCount,
      outcome_counts: { ...entry.outcomeCounts },
      cluster_outcomes: entry.clusterOutcomes.map(cluster => ({
        cluster_id: cluster.clusterId,
        outcome_counts: { ...cluster.outcomeCounts },
      })),
      reflection: {
        schema_version: 1,
        prioritized_failing_clusters: entry.reflection.prioritizedFailingClusters.map(cluster => ({
          cluster_id: cluster.clusterId,
          unresolved_count: cluster.unresolvedCount,
          new_regression_count: cluster.newRegressionCount,
          persistent_failure_count: cluster.persistentFailureCount,
          unstable_count: cluster.unstableCount,
        })),
        unclustered_failure_count: entry.reflection.unclusteredFailureCount,
        parse_failure_count: entry.reflection.parseFailureCount,
        candidate_hard_validity_bps: entry.reflection.candidateHardValidityBps,
        delta_combined_score_bps: { ...entry.reflection.deltaCombinedScoreBps },
        transition_counts: {
          fixed_badcase: entry.reflection.transitionCounts.fixedBadcase,
          new_regression: entry.reflection.transitionCounts.newRegression,
          persistent_failure: entry.reflection.transitionCounts.persistentFailure,
        },
      },
      evidence_ref: entry.evidenceRef,
      committed_revision: entry.committedRevision,
    })),
    finalist_decisions: value.finalistDecisions.map(decision => ({
      evaluation_run_id: decision.evaluationRunId,
      candidate_id: decision.candidateId,
      episode_id: decision.episodeId,
      decision: decision.decision,
      reason_code: decision.reasonCode,
      gate_band: decision.gateBand,
      reason_codes: [...decision.reasonCodes],
      decision_hash: decision.decisionHash,
      report_ref: decision.reportRef,
      committed_revision: decision.committedRevision,
    })),
    directives: value.directives.map(directive => ({
      directive_id: directive.directiveId,
      operation: directive.operation,
      episode_id: directive.episodeId,
      hypothesis_id: directive.hypothesisId,
      target_cluster_ids: [...directive.targetClusterIds],
      evidence_refs: [...directive.evidenceRefs],
      next_action: directive.nextAction,
      committed_revision: directive.committedRevision,
    })),
    promotion: value.promotion === null ? null : {
      candidate_id: value.promotion.candidateId,
      evaluation_run_id: value.promotion.evaluationRunId,
      prompt: {
        sha256: value.promotion.prompt.sha256,
        artifact_ref: value.promotion.prompt.artifactRef,
      },
      protected_decision_hash: value.promotion.protectedDecisionHash,
      promoted_revision: value.promotion.promotedRevision,
    },
    completion_certificate: value.completionCertificate === null
      ? null
      : value.completionCertificate.outcome === 'promoted'
        ? {
          schema_version: value.completionCertificate.schemaVersion,
          certificate_id: value.completionCertificate.certificateId,
          certificate_sha256: value.completionCertificate.certificateSha256,
          study_id: value.completionCertificate.studyId,
          study_revision: value.completionCertificate.studyRevision,
          terminal_state: value.completionCertificate.terminalState,
          outcome: value.completionCertificate.outcome,
          candidate_id: value.completionCertificate.candidateId,
          evaluation_run_id: value.completionCertificate.evaluationRunId,
          goal_id: value.completionCertificate.goalId,
          goal_objective_sha256: value.completionCertificate.goalObjectiveSha256,
          metrics_summary_sha256: value.completionCertificate.metricsSummarySha256,
          protected_decision_sha256: value.completionCertificate.protectedDecisionSha256,
          budget_audit_sha256: value.completionCertificate.budgetAuditSha256,
          artifact_manifest_sha256: value.completionCertificate.artifactManifestSha256,
        }
        : publicExhaustionCertificate(value.completionCertificate),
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
      protected_inputs_included: false,
      protected_outputs_included: false,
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

const DIRECTIVE_ACTION_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schema_version: { type: 'integer', required: true, enum: [1] },
    action_id: { type: 'string', required: true },
    directive_id: { type: 'string', required: true },
    study_id: { type: 'string', required: true },
    operation: { type: 'string', required: true, enum: ['continue', 'reframe_hypothesis', 'switch_domain', 'mark_exhausted'] },
    episode_id: { type: 'string', required: true },
    hypothesis_id: { type: 'string', required: true },
    target_cluster_ids: { type: 'array', required: true, items: { type: 'string' } },
    evidence_refs: { type: 'array', required: true, items: { type: 'string' } },
    next_action: { type: 'string', required: true, enum: ['open_episode', 'revise_hypothesis', 'propose_hypothesis', 'stop'] },
    study_state: { type: 'string', required: true, enum: ['exploring', 'exhausted'] },
    completion_certificate: EXHAUSTION_COMPLETION_CERTIFICATE_SCHEMA,
    previous_revision: { type: 'integer', required: true },
    new_revision: { type: 'integer', required: true },
  },
} as const

const EVALUATION_ACTION_OUTPUT_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  properties: {
    schema_version: { type: 'integer', required: true, enum: [1] },
    action_id: { type: 'string', required: true },
    study_id: { type: 'string', required: true },
    operation: { type: 'string', required: true, enum: ['screen_candidate', 'evaluate_candidate', 'evaluate_finalist', 'request_gate', 'recover'] },
    evaluation_run_id: { type: 'string', required: true },
    candidate_id: { type: 'string', required: true },
    evaluation_scope: { type: 'string', required: true, enum: ['screen', 'selection', 'development', 'protected'] },
    evaluation_profile: { type: 'string', required: true, enum: ['static-v1', 'opt-train-screen-v1', 'selection-v1', 'dev-v1', 'protected-v1'] },
    status: { type: 'string', required: true, enum: ['prepared', 'running', 'completed', 'killed', 'failed', 'lost'] },
    attempt: { type: 'integer', required: true },
    job_id: { type: 'string' },
    budgets: {
      type: 'array', required: true,
      items: {
        type: 'object', additionalProperties: false,
        properties: {
          name: { type: 'string', required: true, enum: ['episodes', 'model_calls', 'screening_samples', 'selection_samples', 'development_samples', 'gate_requests', 'protected_runs'] },
          reserved: { type: 'integer', required: true },
          remaining: { type: 'integer', required: true },
        },
      },
    },
    screen: {
      type: 'object', additionalProperties: false,
      properties: {
        checkpoint_sha256: { type: 'string', required: true },
        manifest_sha256: { type: 'string', required: true },
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_backend_id: { type: 'string', required: true },
        evaluator_evidence_grade: { type: 'string', required: true, enum: ['advisory', 'authoritative'] },
        evaluator_execution_mode: { type: 'string', required: true, enum: ['online', 'batch'] },
        evaluator_provider: { type: 'string', required: true },
        evaluator_model: { type: 'string', required: true },
      },
    },
    selection: {
      type: 'object', additionalProperties: false,
      properties: {
        checkpoint_sha256: { type: 'string', required: true },
        manifest_sha256: { type: 'string', required: true },
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_backend_id: { type: 'string', required: true },
        evaluator_evidence_grade: { type: 'string', required: true, enum: ['advisory', 'authoritative'] },
        evaluator_execution_mode: { type: 'string', required: true, enum: ['online', 'batch'] },
        evaluator_provider: { type: 'string', required: true },
        evaluator_model: { type: 'string', required: true },
      },
    },
    development: {
      type: 'object', additionalProperties: false,
      properties: {
        checkpoint_sha256: { type: 'string', required: true },
        manifest_sha256: { type: 'string', required: true },
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_backend_id: { type: 'string', required: true },
        evaluator_evidence_grade: { type: 'string', required: true, enum: ['advisory', 'authoritative'] },
        evaluator_execution_mode: { type: 'string', required: true, enum: ['online', 'batch'] },
        evaluator_provider: { type: 'string', required: true },
        evaluator_model: { type: 'string', required: true },
      },
    },
    protected: {
      type: 'object', additionalProperties: false,
      properties: {
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_backend_id: { type: 'string', required: true },
        evaluator_evidence_grade: { type: 'string', required: true, enum: ['advisory', 'authoritative'] },
        evaluator_execution_mode: { type: 'string', required: true, enum: ['online', 'batch'] },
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
    operation: { type: 'string', required: true, enum: ['open_episode', 'materialize_candidate', 'screen_candidate', 'select_candidates', 'evaluate_candidate', 'select_finalist', 'evaluate_finalist'] },
    episode_id: { type: 'string' },
    candidate_limit: { type: 'integer' },
    candidate_count: { type: 'integer' },
    candidate_ordinal: { type: 'integer' },
    candidate_id: { type: 'string' },
    hypothesis_id: { type: 'string' },
    status: { type: 'string', required: true, enum: ['open', 'materialized', 'shortlisted', 'finalist_selected', 'closed', 'prepared', 'running', 'completed', 'killed', 'failed', 'lost'] },
    generation: { type: 'integer' },
    parent_candidate_ids: { type: 'array', items: { type: 'string' } },
    prompt_artifact_ref: { type: 'string' },
    prompt_sha256: { type: 'string' },
    selected_candidate_ids: { type: 'array', items: { type: 'string' } },
    finalist_candidate_id: { type: 'string' },
    report_ref: { type: 'string' },
    report_sha256: { type: 'string' },
    evaluation_run_id: { type: 'string' },
    evaluation_scope: { type: 'string', enum: ['screen', 'selection', 'development'] },
    evaluation_profile: { type: 'string', enum: ['static-v1', 'opt-train-screen-v1', 'selection-v1', 'dev-v1'] },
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
          name: { type: 'string', required: true, enum: ['episodes', 'model_calls', 'screening_samples', 'selection_samples', 'development_samples'] },
          reserved: { type: 'integer', required: true },
          remaining: { type: 'integer', required: true },
        },
      },
    },
    screen: {
      type: 'object', additionalProperties: false,
      properties: {
        checkpoint_sha256: { type: 'string', required: true },
        manifest_sha256: { type: 'string', required: true },
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_backend_id: { type: 'string', required: true },
        evaluator_evidence_grade: { type: 'string', required: true, enum: ['advisory', 'authoritative'] },
        evaluator_execution_mode: { type: 'string', required: true, enum: ['online', 'batch'] },
        evaluator_provider: { type: 'string', required: true },
        evaluator_model: { type: 'string', required: true },
      },
    },
    selection: {
      type: 'object', additionalProperties: false,
      properties: {
        checkpoint_sha256: { type: 'string', required: true },
        manifest_sha256: { type: 'string', required: true },
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_backend_id: { type: 'string', required: true },
        evaluator_evidence_grade: { type: 'string', required: true, enum: ['advisory', 'authoritative'] },
        evaluator_execution_mode: { type: 'string', required: true, enum: ['online', 'batch'] },
        evaluator_provider: { type: 'string', required: true },
        evaluator_model: { type: 'string', required: true },
      },
    },
    development: {
      type: 'object', additionalProperties: false,
      properties: {
        checkpoint_sha256: { type: 'string', required: true },
        manifest_sha256: { type: 'string', required: true },
        sample_count: { type: 'integer', required: true },
        repeat_count: { type: 'integer', required: true },
        evaluator_backend_id: { type: 'string', required: true },
        evaluator_evidence_grade: { type: 'string', required: true, enum: ['advisory', 'authoritative'] },
        evaluator_execution_mode: { type: 'string', required: true, enum: ['online', 'batch'] },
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
    ...action.screen === undefined ? {} : {
      screen: {
        checkpoint_sha256: action.screen.checkpointSha256,
        manifest_sha256: action.screen.manifestSha256,
        sample_count: action.screen.sampleCount,
        repeat_count: action.screen.repeatCount,
        evaluator_backend_id: action.screen.evaluatorBackendId,
        evaluator_evidence_grade: action.screen.evaluatorEvidenceGrade,
        evaluator_execution_mode: action.screen.evaluatorExecutionMode,
        evaluator_provider: action.screen.evaluatorProvider,
        evaluator_model: action.screen.evaluatorModel,
      },
    },
    ...action.selection === undefined ? {} : {
      selection: {
        checkpoint_sha256: action.selection.checkpointSha256,
        manifest_sha256: action.selection.manifestSha256,
        sample_count: action.selection.sampleCount,
        repeat_count: action.selection.repeatCount,
        evaluator_backend_id: action.selection.evaluatorBackendId,
        evaluator_evidence_grade: action.selection.evaluatorEvidenceGrade,
        evaluator_execution_mode: action.selection.evaluatorExecutionMode,
        evaluator_provider: action.selection.evaluatorProvider,
        evaluator_model: action.selection.evaluatorModel,
      },
    },
    ...action.development === undefined ? {} : {
      development: {
        checkpoint_sha256: action.development.checkpointSha256,
        manifest_sha256: action.development.manifestSha256,
        sample_count: action.development.sampleCount,
        repeat_count: action.development.repeatCount,
        evaluator_backend_id: action.development.evaluatorBackendId,
        evaluator_evidence_grade: action.development.evaluatorEvidenceGrade,
        evaluator_execution_mode: action.development.evaluatorExecutionMode,
        evaluator_provider: action.development.evaluatorProvider,
        evaluator_model: action.development.evaluatorModel,
      },
    },
    ...action.protected === undefined ? {} : {
      protected: {
        sample_count: action.protected.sampleCount,
        repeat_count: action.protected.repeatCount,
        evaluator_backend_id: action.protected.evaluatorBackendId,
        evaluator_evidence_grade: action.protected.evaluatorEvidenceGrade,
        evaluator_execution_mode: action.protected.evaluatorExecutionMode,
        evaluator_provider: action.protected.evaluatorProvider,
        evaluator_model: action.protected.evaluatorModel,
      },
    },
    previous_revision: action.previousRevision,
    new_revision: action.newRevision,
  }
}

function publicExperimentEvaluationAction(
  action: EvaluationAction,
  operation: 'screen_candidate' | 'evaluate_candidate' | 'evaluate_finalist',
) {
  if (action.evaluationScope === 'protected'
    || action.evaluationProfile === 'protected-v1'
    || action.protected !== undefined) {
    throw new Error('Prompt Optimization service returned a protected action through the experiment method')
  }
  const budgets = action.budgets.map((budget) => {
    switch (budget.name) {
      case 'gate_requests':
      case 'protected_runs':
        throw new Error('Prompt Optimization service returned protected budget accounting through the experiment method')
      case 'episodes':
      case 'model_calls':
      case 'screening_samples':
      case 'selection_samples':
      case 'development_samples':
        return { name: budget.name, reserved: budget.reserved, remaining: budget.remaining }
      /* v8 ignore next 2 -- EvaluationBudgetName is a closed union validated at the Provider boundary. */
      default:
        return assertNever(budget.name)
    }
  })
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
    budgets,
    ...action.screen === undefined ? {} : {
      screen: {
        checkpoint_sha256: action.screen.checkpointSha256,
        manifest_sha256: action.screen.manifestSha256,
        sample_count: action.screen.sampleCount,
        repeat_count: action.screen.repeatCount,
        evaluator_backend_id: action.screen.evaluatorBackendId,
        evaluator_evidence_grade: action.screen.evaluatorEvidenceGrade,
        evaluator_execution_mode: action.screen.evaluatorExecutionMode,
        evaluator_provider: action.screen.evaluatorProvider,
        evaluator_model: action.screen.evaluatorModel,
      },
    },
    ...action.selection === undefined ? {} : {
      selection: {
        checkpoint_sha256: action.selection.checkpointSha256,
        manifest_sha256: action.selection.manifestSha256,
        sample_count: action.selection.sampleCount,
        repeat_count: action.selection.repeatCount,
        evaluator_backend_id: action.selection.evaluatorBackendId,
        evaluator_evidence_grade: action.selection.evaluatorEvidenceGrade,
        evaluator_execution_mode: action.selection.evaluatorExecutionMode,
        evaluator_provider: action.selection.evaluatorProvider,
        evaluator_model: action.selection.evaluatorModel,
      },
    },
    ...action.development === undefined ? {} : {
      development: {
        checkpoint_sha256: action.development.checkpointSha256,
        manifest_sha256: action.development.manifestSha256,
        sample_count: action.development.sampleCount,
        repeat_count: action.development.repeatCount,
        evaluator_backend_id: action.development.evaluatorBackendId,
        evaluator_evidence_grade: action.development.evaluatorEvidenceGrade,
        evaluator_execution_mode: action.development.evaluatorExecutionMode,
        evaluator_provider: action.development.evaluatorProvider,
        evaluator_model: action.development.evaluatorModel,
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
    name: 'prompt_optimization_directive',
    description: 'Commit exactly one evidence-grounded strategic decision after a settled CandidatePool Episode. This records continue, reframe_hypothesis, switch_domain, or mark_exhausted and returns control to the Agent; it never creates a Hypothesis, Episode, Candidate, Evaluation, Gate, or promotion automatically.',
    parameters: {
      study_id: { type: 'string', required: true, description: 'Study receiving the directive.' },
      expected_revision: { type: 'integer', required: true, description: 'Current positive Study revision.' },
      idempotency_key: { type: 'string', required: true, description: 'Retry-stable identity for exactly-once persistence.' },
      operation: {
        type: 'string', required: true,
        enum: ['continue', 'reframe_hypothesis', 'switch_domain', 'mark_exhausted'],
        description: 'One strategic decision; its recommended next action remains a separate tool call.',
      },
      episode_id: { type: 'string', required: true, description: 'Settled Episode supplying the decision evidence.' },
      target_cluster_ids: {
        type: 'array', required: true, items: { type: 'string' },
        description: 'Known aggregate failure clusters for every operation except mark_exhausted, which requires an empty array.',
      },
      evidence_refs: {
        type: 'array', required: true, items: { type: 'string' },
        description: 'CandidatePool, opt_val causal, or finalist report references from the Episode.',
      },
      rationale: { type: 'string', required: true, description: 'Non-sensitive rationale for this strategic decision.' },
    },
    output: {
      schema: DIRECTIVE_ACTION_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      validateStudyRevisionAndIdempotency(args.study_id, args.expected_revision, args.idempotency_key)
      if (!/^episode-[0-9a-f]{64}$/.test(args.episode_id)) {
        throw new Error('episode_id must be a valid Episode identity')
      }
      if (args.target_cluster_ids.length > 8
        || new Set(args.target_cluster_ids).size !== args.target_cluster_ids.length
        || args.target_cluster_ids.some(clusterId => !HYPOTHESIS_ID.test(clusterId))) {
        throw new Error('target_cluster_ids must contain at most 8 unique cluster identities')
      }
      if (args.operation === 'mark_exhausted') {
        if (args.target_cluster_ids.length !== 0) {
          throw new Error('mark_exhausted requires an empty target_cluster_ids array')
        }
      } else if (args.target_cluster_ids.length === 0) {
        throw new Error('continuation directives require at least one target cluster')
      }
      if (args.evidence_refs.length === 0 || args.evidence_refs.length > 8
        || new Set(args.evidence_refs).size !== args.evidence_refs.length
        || args.evidence_refs.some(ref => !ARTIFACT_REF_PATTERN.test(ref))) {
        throw new Error('evidence_refs must contain at most 8 unique opaque artifact references')
      }
      requireWellFormedUnicode(args.rationale, 'rationale')
      if (args.rationale.trim().length === 0) throw new Error('rationale must be non-empty')
      const request: ContinuationDirectiveRequest = {
        studyId: StudyId(args.study_id),
        expectedRevision: args.expected_revision,
        idempotencyKey: args.idempotency_key,
        operation: args.operation,
        episodeId: EpisodeId(args.episode_id),
        targetClusterIds: args.target_cluster_ids,
        evidenceRefs: args.evidence_refs.map(ArtifactRef),
        rationale: args.rationale,
        signal: exec.signal,
      }
      const action = await ctx.promptOptimization.commitDirective(requireAgent(exec.agent), request)
      return {
        schema_version: 1 as const,
        action_id: action.actionId,
        directive_id: action.directiveId,
        study_id: action.studyId,
        operation: action.operation,
        episode_id: action.episodeId,
        hypothesis_id: action.hypothesisId,
        target_cluster_ids: [...action.targetClusterIds],
        evidence_refs: [...action.evidenceRefs],
        next_action: action.nextAction,
        study_state: action.studyState,
        ...action.completionCertificate === undefined
          ? {}
          : { completion_certificate: publicExhaustionCertificate(action.completionCertificate) },
        previous_revision: action.previousRevision,
        new_revision: action.newRevision,
      }
    },
    isConcurrencySafe: () => false,
    presentCall: (args): GenericCallView => ({
      card: 'generic',
      title: `Commit Prompt Optimization direction: ${args.operation}`,
      kind: 'execute',
      rawInput: args.study_id,
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'prompt_optimization_experiment',
    description: 'Commit exactly one Prompt Optimization experiment action. Open a bounded Episode, materialize and screen multiple Candidates, deterministically select the Screen Top-K, evaluate each shortlisted Candidate on opt_val, select one Pareto finalist, then run independent dev validation. Supply only the operation-specific fields named by each parameter description and omit every other operation-specific field. Re-observe after every mutation or Job completion before choosing another research action.',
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
        type: 'string', required: true, enum: ['open_episode', 'materialize_candidate', 'screen_candidate', 'select_candidates', 'evaluate_candidate', 'select_finalist', 'evaluate_finalist'],
        description: 'Open an Episode, materialize or screen a Candidate, commit Screen Top-K, start opt_val Evaluation, commit a Pareto finalist, or run its independent dev-v1 Evaluation.',
      },
      episode_id: {
        type: 'string',
        description: 'Use only with materialize_candidate, select_candidates, or select_finalist. Omit for open_episode, screen_candidate, evaluate_candidate, and evaluate_finalist.',
      },
      candidate_limit: {
        type: 'integer',
        description: 'Use only with open_episode: maximum CandidatePool size from 2 through 8. Omit for every other operation.',
      },
      hypothesis_id: {
        type: 'string',
        description: 'Use only with open_episode or materialize_candidate: existing mutable Hypothesis tested by the Episode and Candidate. Omit for every other operation.',
      },
      parent_candidate_ids: {
        type: 'array', items: { type: 'string' },
        description: 'Use only with materialize_candidate: ordered in-Study parents; empty creates generation one. Omit for every other operation.',
      },
      candidate_prompt: {
        type: 'string',
        description: 'Use only with materialize_candidate: bounded Prompt persisted as a private Artifact. Omit for every other operation.',
      },
      candidate_id: {
        type: 'string',
        description: 'Use only with screen_candidate, evaluate_candidate, or evaluate_finalist: materialized Candidate identity. Omit for open_episode, materialize_candidate, select_candidates, and select_finalist.',
      },
      evaluation_profile: {
        type: 'string', enum: ['opt-train-screen-v1', 'selection-v1', 'dev-v1'],
        description: 'Use only with screen_candidate, evaluate_candidate, or evaluate_finalist: respectively opt-train-screen-v1, selection-v1, or dev-v1. Omit for open_episode, materialize_candidate, select_candidates, and select_finalist.',
      },
      evidence_grade: {
        type: 'string', enum: ['advisory', 'authoritative'],
        description: 'Use only with screen_candidate. advisory runs a low-cost probe that cannot unlock Top-K; authoritative produces funnel-eligible evidence. Omit to request authoritative.',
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
        case 'open_episode': {
          if (args.hypothesis_id === undefined || args.candidate_limit === undefined) {
            throw new Error('open_episode requires hypothesis_id and candidate_limit')
          }
          if (args.episode_id !== undefined || args.parent_candidate_ids !== undefined
            || args.candidate_prompt !== undefined || args.candidate_id !== undefined
            || args.evaluation_profile !== undefined || args.evidence_grade !== undefined) {
            throw new Error('open_episode does not accept Candidate or Evaluation fields')
          }
          if (!HYPOTHESIS_ID.test(args.hypothesis_id)) {
            throw new Error('hypothesis_id must be a valid hypothesis identity')
          }
          if (!Number.isSafeInteger(args.candidate_limit)
            || args.candidate_limit < 2 || args.candidate_limit > 8) {
            throw new Error('candidate_limit must be an integer from 2 through 8')
          }
          request = {
            studyId: StudyId(args.study_id),
            expectedRevision: args.expected_revision,
            idempotencyKey: args.idempotency_key,
            operation: 'open_episode',
            hypothesisId: HypothesisId(args.hypothesis_id),
            candidateLimit: args.candidate_limit,
            evidenceRefs: args.evidence_refs.map(ArtifactRef),
            rationale: args.rationale,
            signal: exec.signal,
          }
          break
        }
        case 'materialize_candidate': {
          if (args.episode_id === undefined || args.hypothesis_id === undefined || args.parent_candidate_ids === undefined
            || args.candidate_prompt === undefined) {
            throw new Error('materialize_candidate requires episode_id, hypothesis_id, parent_candidate_ids, and candidate_prompt')
          }
          if (args.candidate_id !== undefined || args.evaluation_profile !== undefined
            || args.evidence_grade !== undefined) {
            throw new Error('materialize_candidate does not accept candidate_id or evaluation_profile; evidence_grade is Screen-only')
          }
          if (!HYPOTHESIS_ID.test(args.hypothesis_id)) {
            throw new Error('hypothesis_id must be a valid hypothesis identity')
          }
          if (!/^episode-[0-9a-f]{64}$/.test(args.episode_id)) {
            throw new Error('episode_id must be a valid Episode identity')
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
            episodeId: EpisodeId(args.episode_id),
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
          if (args.evaluation_profile !== 'opt-train-screen-v1') {
            throw new Error('screen_candidate requires evaluation_profile opt-train-screen-v1')
          }
          if (args.episode_id !== undefined || args.candidate_limit !== undefined
            || args.hypothesis_id !== undefined || args.parent_candidate_ids !== undefined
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
            ...args.evidence_grade === undefined ? {} : { evidenceGrade: args.evidence_grade },
            evidenceRefs: args.evidence_refs.map(ArtifactRef),
            rationale: args.rationale,
            signal: exec.signal,
          }
          break
        case 'select_candidates':
        case 'select_finalist':
          if (args.episode_id === undefined) {
            throw new Error(`${args.operation} requires episode_id`)
          }
          if (args.hypothesis_id !== undefined || args.candidate_limit !== undefined
            || args.parent_candidate_ids !== undefined || args.candidate_prompt !== undefined
            || args.candidate_id !== undefined || args.evaluation_profile !== undefined
            || args.evidence_grade !== undefined) {
            throw new Error(`${args.operation} accepts only episode_id and common experiment fields`)
          }
          if (!/^episode-[0-9a-f]{64}$/.test(args.episode_id)) {
            throw new Error('episode_id must be a valid Episode identity')
          }
          request = {
            studyId: StudyId(args.study_id),
            expectedRevision: args.expected_revision,
            idempotencyKey: args.idempotency_key,
            operation: args.operation,
            episodeId: EpisodeId(args.episode_id),
            evidenceRefs: args.evidence_refs.map(ArtifactRef),
            rationale: args.rationale,
            signal: exec.signal,
          }
          break
        case 'evaluate_finalist':
          if (args.candidate_id === undefined || args.evaluation_profile !== 'dev-v1') {
            throw new Error('evaluate_finalist requires candidate_id and evaluation_profile dev-v1')
          }
          if (args.episode_id !== undefined || args.candidate_limit !== undefined
            || args.hypothesis_id !== undefined || args.parent_candidate_ids !== undefined
            || args.candidate_prompt !== undefined || args.evidence_grade !== undefined) {
            throw new Error('evaluate_finalist does not accept Episode or Candidate materialization fields; evidence_grade is Screen-only')
          }
          if (!CANDIDATE_ID.test(args.candidate_id)) {
            throw new Error('candidate_id must be a valid Candidate identity')
          }
          request = {
            studyId: StudyId(args.study_id),
            expectedRevision: args.expected_revision,
            idempotencyKey: args.idempotency_key,
            operation: 'evaluate_finalist',
            candidateId: CandidateId(args.candidate_id),
            evaluationProfile: 'dev-v1',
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
          if (args.episode_id !== undefined || args.candidate_limit !== undefined
            || args.hypothesis_id !== undefined || args.parent_candidate_ids !== undefined
            || args.candidate_prompt !== undefined || args.evidence_grade !== undefined) {
            throw new Error('evaluate_candidate does not accept Candidate materialization fields; evidence_grade is Screen-only')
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
      return action.operation === 'open_episode'
        ? {
          schema_version: 1 as const,
          action_id: action.actionId,
          study_id: action.studyId,
          operation: action.operation,
          episode_id: action.episodeId,
          hypothesis_id: action.hypothesisId,
          status: action.status,
          candidate_limit: action.candidateLimit,
          candidate_count: action.candidateCount,
          previous_revision: action.previousRevision,
          new_revision: action.newRevision,
        }
        : action.operation === 'materialize_candidate'
          ? {
            schema_version: 1 as const,
            action_id: action.actionId,
            study_id: action.studyId,
            operation: action.operation,
            candidate_id: action.candidateId,
            episode_id: action.episodeId,
            candidate_ordinal: action.candidateOrdinal,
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
          : action.operation === 'select_candidates' || action.operation === 'select_finalist'
            ? {
              schema_version: 1 as const,
              action_id: action.actionId,
              study_id: action.studyId,
              operation: action.operation,
              episode_id: action.episodeId,
              status: action.status,
              selected_candidate_ids: [...action.selectedCandidateIds],
              ...action.finalistCandidateId === undefined
                ? {}
                : { finalist_candidate_id: action.finalistCandidateId },
              report_ref: action.reportRef,
              report_sha256: action.reportSha256,
              previous_revision: action.previousRevision,
              new_revision: action.newRevision,
            }
            : action.operation === 'screen_candidate' || action.operation === 'evaluate_candidate'
          || action.operation === 'evaluate_finalist'
              ? publicExperimentEvaluationAction(action, action.operation)
              : (() => { throw new Error('Prompt Optimization service returned an unexpected Evaluation action') })()
    },
    isConcurrencySafe: () => false,
    presentCall: (args): GenericCallView => ({
      card: 'generic',
      title: args.operation === 'screen_candidate'
        ? 'Start Prompt Optimization Screen Evaluation'
        : args.operation === 'evaluate_candidate'
          ? 'Start Prompt Optimization Selection Evaluation'
          : args.operation === 'evaluate_finalist'
            ? 'Start Prompt Optimization Finalist Dev Evaluation'
            : args.operation === 'select_candidates'
              ? 'Select Prompt Optimization Candidates'
              : args.operation === 'select_finalist'
                ? 'Select Prompt Optimization Finalist'
                : args.operation === 'open_episode'
                  ? 'Open Prompt Optimization Episode'
                  : 'Materialize Prompt Optimization Candidate',
      kind: 'execute',
      rawInput: args.study_id,
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'prompt_optimization_request_gate',
    description: 'Request one human-approved protected Gate for the sole gate-ready finalist. Approval occurs before the service call, so rejection consumes no Gate or protected-run budget. The evaluator route and protected manifest are deployment-owned; the tool accepts no path, sample, threshold, evaluator, or direct-promotion override. The returned Harness Job exposes only aggregate pass/veto and promotion status after completion.',
    parameters: {
      study_id: { type: 'string', required: true, description: 'Study containing the sole gate-ready finalist.' },
      expected_revision: { type: 'integer', required: true, description: 'Current positive Study revision.' },
      idempotency_key: { type: 'string', required: true, description: 'Retry-stable identity for this Gate request.' },
      candidate_id: { type: 'string', required: true, description: 'Sole gate-ready Candidate identity.' },
      evidence_refs: {
        type: 'array', required: true, items: { type: 'string' },
        description: 'One or more in-Study aggregate evidence references supporting Gate readiness.',
      },
      rationale: { type: 'string', required: true, description: 'Non-sensitive rationale shown in the durable Gate audit.' },
    },
    output: {
      schema: EVALUATION_ACTION_OUTPUT_SCHEMA,
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value, null, 2) }],
    },
    async execute(args, exec) {
      validateExperimentCommon(args)
      if (!CANDIDATE_ID.test(args.candidate_id)) {
        throw new Error('candidate_id must be a valid Candidate identity')
      }
      const request: GateRequest = {
        studyId: StudyId(args.study_id),
        expectedRevision: args.expected_revision,
        idempotencyKey: args.idempotency_key,
        candidateId: CandidateId(args.candidate_id),
        evidenceRefs: args.evidence_refs.map(ArtifactRef),
        rationale: args.rationale,
        signal: exec.signal,
      }
      const action = await ctx.promptOptimization.requestGate(requireAgent(exec.agent), request)
      if (action.operation !== 'request_gate') {
        throw new Error('Prompt Optimization service returned a non-Gate Evaluation action')
      }
      return publicEvaluationAction(action, 'request_gate')
    },
    isConcurrencySafe: () => false,
    presentCall: (args): GenericCallView => ({
      card: 'generic',
      title: 'Request Prompt Optimization Protected Gate',
      kind: 'execute',
      rawInput: args.candidate_id,
    }),
  }))
  ctx.tools.register(defineTool({
    name: 'prompt_optimization_recover',
    description: 'Start a new Harness Job attempt for one durable Evaluation Run after its process-local Job is lost or its terminal failure is safely retryable. The Kernel preserves the Run, frozen evaluator route, completed private calls, and budget accounting, then advances the Study revision.',
    parameters: {
      study_id: { type: 'string', required: true, description: 'Study containing the recoverable Evaluation Run.' },
      expected_revision: { type: 'integer', required: true, description: 'Current positive Study revision.' },
      idempotency_key: { type: 'string', required: true, description: 'Retry-stable identity for this recovery attempt.' },
      evaluation_run_id: { type: 'string', required: true, description: 'Durable Evaluation Run identity from observation.' },
      rationale: { type: 'string', required: true, description: 'Non-sensitive reason the prior Job was lost or its terminal attempt should be retried.' },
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
