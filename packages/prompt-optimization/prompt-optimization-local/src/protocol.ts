/** Local Python-kernel wire validation. @module @deepseek-ai/dsh-prompt-optimization-local/protocol */

import { z } from 'zod'
import { GoalId } from '@deepseek-ai/dsh-goal'
import { JobId } from '@deepseek-ai/dsh-jobs'
import { SessionId } from '@deepseek-ai/dsh-session'
import { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  CandidatePoolActionId,
  CompletionCertificateId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  DatasetImportActionId,
  DatasetImportPreviewId,
  DatasetSourceHandleId,
  DirectiveActionId,
  DirectiveId,
  EpisodeActionId,
  EpisodeId,
  EvaluationActionId,
  EvaluatorBackendId,
  EvaluationRunId,
  EvaluationSettlementId,
  HypothesisActionId,
  HypothesisId,
  StudyId,
  type CandidateAction,
  type CandidatePoolAction,
  type CompletionCertificate,
  type ExhaustionCompletionCertificate,
  type PromotionCompletionCertificate,
  type ControllerLeaseAction,
  type DatasetImportAction,
  type DatasetImportPreview,
  type DatasetSourceList,
  type ContinuationDirectiveAction,
  type EpisodeAction,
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
const evaluatorTemperature = z.number().min(0).max(2)
const hypothesisStates = z.enum(['proposed', 'active', 'supported', 'rejected', 'inconclusive', 'retired'])
const hypothesisOperations = z.enum(['propose', 'revise', 'retire'])
const clusterReference = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/)
const hypothesisActionId = z.string().regex(/^hypothesis-action-[0-9a-f]{64}$/)
const candidateId = z.string().regex(/^candidate-[0-9a-f]{64}$/)
const candidateActionId = z.string().regex(/^candidate-action-[0-9a-f]{64}$/)
const candidatePoolActionId = z.string().regex(/^candidate-pool-action-[0-9a-f]{64}$/)
const episodeId = z.string().regex(/^episode-[0-9a-f]{64}$/)
const episodeActionId = z.string().regex(/^episode-action-[0-9a-f]{64}$/)
const sha256 = z.string().regex(/^[0-9a-f]{64}$/)
const controllerLeaseId = z.string().regex(/^controller-lease-[0-9a-f]{64}$/)
const controllerActionId = z.string().regex(/^controller-action-[0-9a-f]{64}$/)
const directiveActionId = z.string().regex(/^directive-action-[0-9a-f]{64}$/)
const directiveId = z.string().regex(/^directive-[0-9a-f]{64}$/)
const evaluationActionId = z.string().regex(/^evaluation-(?:action|recovery)-[0-9a-f]{64}$/)
const evaluationRunId = z.string().regex(/^evaluation-run-[0-9a-f]{64}$/)
const evaluationCallId = z.string().regex(/^evaluation-call-[0-9a-f]{64}$/)
const evaluationSettlementId = z.string().regex(/^evaluation-settlement-[0-9a-f]{64}$/)
const completionCertificateId = z.string().regex(/^completion-certificate-[0-9a-f]{64}$/)
const datasetSourceHandleId = z.string().regex(/^dataset-source-[0-9a-f]{64}$/)
const datasetImportPreviewId = z.string().regex(/^dataset-preview-[0-9a-f]{64}$/)
const datasetImportActionId = z.string().regex(/^dataset-import-action-[0-9a-f]{64}$/)
const datasetSplit = z.enum(['opt_train', 'opt_val', 'dev', 'protected'])
const evaluationJobId = z.string().regex(/^prompt-optimization-evaluation-[1-9][0-9]*$/)
const evaluationScope = z.enum(['screen', 'selection', 'development', 'protected'])
const evaluationProfile = z.enum(['static-v1', 'opt-train-screen-v1', 'selection-v1', 'dev-v1', 'protected-v1'])
const evaluatorBackendId = z.string().regex(/^[a-z0-9][a-z0-9._-]{0,127}$/)
const evaluatorEvidenceGrade = z.enum(['advisory', 'authoritative'])
const evaluatorExecutionMode = z.enum(['online', 'batch'])
const evaluatorExecutionIdentity = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  z.union([z.string().min(1).max(1024), z.number(), z.boolean()]),
).refine(value => Object.keys(value).length >= 1 && Object.keys(value).length <= 32)
const evaluatorMetadataShape = {
  evaluator_backend_id: evaluatorBackendId,
  evaluator_evidence_grade: evaluatorEvidenceGrade,
  evaluator_execution_mode: evaluatorExecutionMode,
  evaluator_execution_identity: evaluatorExecutionIdentity,
} as const
const hardBudgetName = z.string().min(1).refine(value => value.trim().length > 0)
const evaluationBudgetName = z.enum(['episodes', 'model_calls', 'screening_samples', 'selection_samples', 'development_samples', 'gate_requests', 'protected_runs'])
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
  scope: 'screen' | 'selection' | 'development' | 'protected',
  profile: 'static-v1' | 'opt-train-screen-v1' | 'selection-v1' | 'dev-v1' | 'protected-v1',
  budgets: readonly { readonly name: z.infer<typeof evaluationBudgetName> }[],
): boolean {
  const names = new Set(budgets.map(budget => budget.name))
  if (scope === 'screen') {
    return profile === 'static-v1'
      ? names.size === 1 && names.has('episodes')
      : names.size === 3
        && names.has('episodes')
        && names.has('model_calls')
        && names.has('screening_samples')
  }
  if (scope === 'selection' || scope === 'development') {
    return names.size === 3
      && names.has('episodes')
      && names.has('model_calls')
      && names.has(scope === 'development' ? 'development_samples' : 'selection_samples')
  }
  return names.size === 3
    && names.has('gate_requests')
    && names.has('model_calls')
    && names.has('protected_runs')
}
const safeInteger = z.number().int().min(Number.MIN_SAFE_INTEGER).max(Number.MAX_SAFE_INTEGER)
const metricRecord = z.record(z.string().regex(/^[a-z][a-z0-9_]{0,63}$/), safeInteger)
const nonnegativeMetricRecord = z.record(
  z.string().regex(/^[a-z][a-z0-9_]{0,63}$/),
  z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
)
const controllerIdentity = z.string().min(1).max(256)
  .refine(value => value === value.trim() && !Array.from(value).some(character => character.charCodeAt(0) < 32))
const workspaceRelativeDatasetPath = z.string().min(1).max(4096).refine((value) => {
  if (value.startsWith('/') || value.startsWith('\\') || value.includes('\\')) return false
  return value.split('/').every(part => part.length > 0 && part !== '.' && part !== '..')
})
const datasetSourceListSchema = z.strictObject({
  sources: z.array(z.strictObject({
    handle_id: datasetSourceHandleId,
    relative_path: workspaceRelativeDatasetPath,
    size_bytes: z.number().int().nonnegative().max(64 * 1024 * 1024),
    stat_fingerprint: sha256,
  })).max(200),
  truncated: z.boolean(),
}).superRefine((value, ctx) => {
  const handles = new Set<string>()
  const paths = new Set<string>()
  for (const [index, source] of value.sources.entries()) {
    if (handles.has(source.handle_id) || paths.has(source.relative_path)) {
      ctx.addIssue({ code: 'custom', path: ['sources', index], message: 'dataset source is duplicated' })
    }
    handles.add(source.handle_id)
    paths.add(source.relative_path)
  }
})

const datasetSplitPreviewSchema = z.strictObject({
  sample_count: z.number().int().nonnegative().max(20_000),
  line_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  byte_size: z.number().int().nonnegative().max(64 * 1024 * 1024),
  issue_count: z.number().int().nonnegative().max(32),
  issues: z.array(z.strictObject({
    line: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    code: z.string().min(1).max(128),
  })).max(32),
  source_sha256: sha256,
}).refine(value => value.issue_count === value.issues.length && value.line_count >= value.sample_count)

const datasetImportPreviewSchema = z.strictObject({
  schema_version: z.literal(2),
  preview_id: datasetImportPreviewId,
  study_id: clusterReference,
  workspace_id: z.string().min(1),
  source_fingerprint: sha256,
  valid: z.boolean(),
  splits: z.strictObject({
    opt_train: datasetSplitPreviewSchema,
    opt_val: datasetSplitPreviewSchema,
    dev: datasetSplitPreviewSchema,
    protected: datasetSplitPreviewSchema,
  }),
  overlaps: z.array(z.strictObject({
    left_split: datasetSplit,
    right_split: datasetSplit,
    count: positiveSafeInteger,
    input_set_sha256: sha256,
  })),
  estimated_minimum_budget: z.strictObject({
    screening_samples: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    selection_samples: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    development_samples: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    protected_samples: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    inference_requests: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
  }),
  budget_shortfalls: z.array(z.strictObject({
    name: evaluationBudgetName,
    required: positiveSafeInteger,
    available: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    shortfall: positiveSafeInteger,
  }).refine(value => value.available + value.shortfall === value.required)),
  expires_at: positiveSafeInteger,
}).refine(value => !value.valid || (value.overlaps.length === 0
  && value.budget_shortfalls.length === 0
  && Object.values(value.splits).every(split => split.issue_count === 0 && split.sample_count > 0)))

const datasetImportActionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: datasetImportActionId,
  study_id: clusterReference,
  revision: positiveSafeInteger,
  workspace_id: z.string().min(1),
  sample_counts: z.strictObject({
    opt_train: positiveSafeInteger.max(20_000),
    opt_val: positiveSafeInteger.max(20_000),
    dev: positiveSafeInteger.max(20_000),
    protected: positiveSafeInteger.max(20_000),
  }),
  source_fingerprint: sha256,
})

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
  episode_id: episodeId,
  candidate_ordinal: positiveSafeInteger.max(8),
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

const episodeActionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: episodeActionId,
  study_id: clusterReference,
  operation: z.literal('open_episode'),
  episode_id: episodeId,
  hypothesis_id: clusterReference,
  status: z.literal('open'),
  candidate_limit: positiveSafeInteger.min(2).max(8),
  candidate_count: z.literal(0),
  controller_lease_id: controllerLeaseId,
  controller_lease_generation: positiveSafeInteger,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)

const candidatePoolActionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: candidatePoolActionId,
  study_id: clusterReference,
  operation: z.enum(['select_candidates', 'select_finalist']),
  episode_id: episodeId,
  status: z.enum(['shortlisted', 'finalist_selected', 'closed']),
  selected_candidate_ids: z.array(candidateId).max(3),
  finalist_candidate_id: candidateId.optional(),
  report_ref: artifactRef,
  report_sha256: sha256,
  controller_lease_id: controllerLeaseId,
  controller_lease_generation: positiveSafeInteger,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => value.report_ref === `artifact:sha256:${value.report_sha256}`)
  .refine((value) => {
    if (value.operation === 'select_candidates') {
      return value.finalist_candidate_id === undefined
        && ((value.status === 'shortlisted' && value.selected_candidate_ids.length >= 2)
          || (value.status === 'closed' && value.selected_candidate_ids.length === 0))
    }
    if (value.status === 'finalist_selected') {
      return value.finalist_candidate_id !== undefined
        && value.selected_candidate_ids.includes(value.finalist_candidate_id)
    }
    return value.status === 'closed'
      && value.finalist_candidate_id === undefined
      && value.selected_candidate_ids.length === 0
  })

const evaluationActionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: evaluationActionId,
  study_id: clusterReference,
  operation: z.enum(['screen_candidate', 'evaluate_candidate', 'evaluate_finalist', 'request_gate', 'recover']),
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
  screen: z.strictObject({
    checkpoint_artifact_ref: artifactRef,
    checkpoint_sha256: sha256,
    candidate_artifact_ref: artifactRef,
    candidate_sha256: sha256,
    manifest_artifact_ref: artifactRef,
    manifest_sha256: sha256,
    sample_count: positiveSafeInteger,
    repeat_count: z.literal(1),
    ...evaluatorMetadataShape,
    evaluator_provider: controllerIdentity,
    evaluator_model: controllerIdentity,
    evaluator_max_tokens: positiveSafeInteger,
    evaluator_temperature: evaluatorTemperature.optional(),
    evaluator_reasoning_effort: controllerIdentity.optional(),
  }).refine(value => value.checkpoint_artifact_ref === `artifact:sha256:${value.checkpoint_sha256}`)
    .refine(value => value.candidate_artifact_ref === `artifact:sha256:${value.candidate_sha256}`)
    .refine(value => value.manifest_artifact_ref === `artifact:sha256:${value.manifest_sha256}`)
    .optional(),
  selection: z.strictObject({
    checkpoint_artifact_ref: artifactRef,
    checkpoint_sha256: sha256,
    candidate_artifact_ref: artifactRef,
    candidate_sha256: sha256,
    manifest_artifact_ref: artifactRef,
    manifest_sha256: sha256,
    sample_count: positiveSafeInteger,
    repeat_count: positiveSafeInteger.min(3).max(5),
    ...evaluatorMetadataShape,
    evaluator_provider: controllerIdentity,
    evaluator_model: controllerIdentity,
    evaluator_max_tokens: positiveSafeInteger,
    evaluator_temperature: evaluatorTemperature.optional(),
    evaluator_reasoning_effort: controllerIdentity.optional(),
  }).refine(value => value.checkpoint_artifact_ref === `artifact:sha256:${value.checkpoint_sha256}`)
    .refine(value => value.candidate_artifact_ref === `artifact:sha256:${value.candidate_sha256}`)
    .refine(value => value.manifest_artifact_ref === `artifact:sha256:${value.manifest_sha256}`)
    .optional(),
  development: z.strictObject({
    checkpoint_artifact_ref: artifactRef,
    checkpoint_sha256: sha256,
    candidate_artifact_ref: artifactRef,
    candidate_sha256: sha256,
    manifest_artifact_ref: artifactRef,
    manifest_sha256: sha256,
    sample_count: positiveSafeInteger,
    repeat_count: positiveSafeInteger.min(3).max(5),
    ...evaluatorMetadataShape,
    evaluator_provider: controllerIdentity,
    evaluator_model: controllerIdentity,
    evaluator_max_tokens: positiveSafeInteger,
    evaluator_temperature: evaluatorTemperature.optional(),
    evaluator_reasoning_effort: controllerIdentity.optional(),
  }).refine(value => value.checkpoint_artifact_ref === `artifact:sha256:${value.checkpoint_sha256}`)
    .refine(value => value.candidate_artifact_ref === `artifact:sha256:${value.candidate_sha256}`)
    .refine(value => value.manifest_artifact_ref === `artifact:sha256:${value.manifest_sha256}`)
    .optional(),
  protected: z.strictObject({
    sample_count: positiveSafeInteger,
    repeat_count: positiveSafeInteger.min(3).max(5),
    ...evaluatorMetadataShape,
    evaluator_provider: controllerIdentity,
    evaluator_model: controllerIdentity,
    evaluator_max_tokens: positiveSafeInteger,
    evaluator_temperature: evaluatorTemperature.optional(),
    evaluator_reasoning_effort: controllerIdentity.optional(),
  }).optional(),
  controller_lease_id: controllerLeaseId,
  controller_lease_generation: positiveSafeInteger,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => value.status === 'prepared' ? value.job_id === undefined : true)
  .refine(value => value.status === 'running' ? value.job_id !== undefined : true)
  .refine(value => new Set(value.budgets.map(item => item.name)).size === value.budgets.length)
  .refine(value => hasExactEvaluationBudgetNames(value.evaluation_scope, value.evaluation_profile, value.budgets))
  .refine((value) => {
    const amounts = new Map(value.budgets.map(item => [item.name, item.reserved]))
    if (value.evaluation_scope === 'screen') {
      if (value.evaluation_profile === 'static-v1') return amounts.get('episodes') === 1
      if (value.screen === undefined) return false
      return amounts.get('episodes') === 1
        && amounts.get('model_calls') === 2 * value.screen.repeat_count
        && amounts.get('screening_samples') === 2 * value.screen.sample_count * value.screen.repeat_count
    }
    if (value.evaluation_scope === 'selection') {
      if (value.selection === undefined) return false
      return amounts.get('episodes') === 1
        && amounts.get('model_calls') === 2 * value.selection.repeat_count
        && amounts.get('selection_samples') === 2 * value.selection.sample_count * value.selection.repeat_count
    }
    if (value.evaluation_scope === 'development') {
      if (value.development === undefined) return false
      return amounts.get('episodes') === 1
        && amounts.get('model_calls') === 2 * value.development.repeat_count
        && amounts.get('development_samples') === 2 * value.development.sample_count * value.development.repeat_count
    }
    if (value.protected === undefined) return false
    return amounts.get('gate_requests') === 1
      && amounts.get('protected_runs') === 1
      && amounts.get('model_calls') === 2 * value.protected.repeat_count
  })
  .refine(value => value.evaluation_scope === 'screen'
    ? value.evaluation_profile === 'static-v1'
      ? value.screen === undefined && value.selection === undefined
        && value.development === undefined && value.protected === undefined
      : value.evaluation_profile === 'opt-train-screen-v1'
        && value.screen !== undefined && value.selection === undefined
        && value.development === undefined && value.protected === undefined
    : value.evaluation_scope === 'selection'
      ? value.evaluation_profile === 'selection-v1' && value.screen === undefined
        && value.selection !== undefined && value.development === undefined && value.protected === undefined
      : value.evaluation_scope === 'development'
        ? value.evaluation_profile === 'dev-v1' && value.screen === undefined
          && value.selection === undefined && value.development !== undefined && value.protected === undefined
        : value.evaluation_profile === 'protected-v1' && value.screen === undefined
          && value.selection === undefined && value.development === undefined && value.protected !== undefined)
  .refine(value => value.operation === 'recover'
    || (value.evaluation_scope === 'screen' && value.operation === 'screen_candidate')
    || (value.evaluation_scope === 'selection' && value.operation === 'evaluate_candidate')
    || (value.evaluation_scope === 'development' && value.operation === 'evaluate_finalist')
    || (value.evaluation_scope === 'protected' && value.operation === 'request_gate'))

/** Strict wire parser for one public promotion Completion Certificate. */
export const promotionCompletionCertificateSchema = z.strictObject({
  schema_version: z.literal(1),
  certificate_id: completionCertificateId,
  certificate_sha256: sha256,
  study_id: clusterReference,
  study_revision: positiveSafeInteger,
  terminal_state: z.literal('completed'),
  outcome: z.literal('promoted'),
  candidate_id: candidateId,
  evaluation_run_id: evaluationRunId,
  goal_id: controllerIdentity,
  goal_objective_sha256: sha256,
  metrics_summary_sha256: sha256,
  protected_decision_sha256: sha256,
  budget_audit_sha256: sha256,
  artifact_manifest_sha256: sha256,
}).refine(value => value.certificate_id === `completion-certificate-${value.certificate_sha256}`)

/** Strict wire parser for one public hard-budget exhaustion certificate. */
export const exhaustionCompletionCertificateSchema = z.strictObject({
  schema_version: z.literal(1),
  certificate_id: completionCertificateId,
  certificate_sha256: sha256,
  study_id: clusterReference,
  study_revision: positiveSafeInteger,
  terminal_state: z.literal('exhausted'),
  outcome: z.literal('exhausted'),
  directive_id: directiveId,
  episode_id: episodeId,
  hypothesis_id: clusterReference,
  reason_codes: z.array(z.literal('NEXT_EPISODE_BUDGET_INSUFFICIENT')).min(1),
  insufficient_budget_names: z.array(hardBudgetName).min(1),
  goal_id: controllerIdentity,
  goal_objective_sha256: sha256,
  exhaustion_summary_sha256: sha256,
  budget_audit_sha256: sha256,
  artifact_manifest_sha256: sha256,
}).refine(value => value.certificate_id === `completion-certificate-${value.certificate_sha256}`)
  .refine(value => new Set(value.reason_codes).size === value.reason_codes.length)
  .refine(value => new Set(value.insufficient_budget_names).size === value.insufficient_budget_names.length)

/** Strict wire parser for either terminal Completion Certificate outcome. */
export const completionCertificateSchema = z.union([
  promotionCompletionCertificateSchema,
  exhaustionCompletionCertificateSchema,
])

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
  causal_evidence_ref: artifactRef.optional(),
  finalist_decision: z.strictObject({
    decision: z.enum(['eligible', 'reject']),
    reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    gate_band: z.enum(['low', 'mid', 'high']),
    reason_codes: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)),
    decision_hash: sha256,
    report_ref: artifactRef,
  }).refine(value => value.report_ref === `artifact:sha256:${value.decision_hash}`).optional(),
  reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/).optional(),
  gate_decision: z.strictObject({
    decision: z.enum(['pass', 'veto']),
    reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    decision_hash: sha256,
    repeat_count: positiveSafeInteger.min(3).max(5),
    promoted: z.boolean(),
  }).refine(value => value.promoted === (value.decision === 'pass')).optional(),
  completion_certificate: promotionCompletionCertificateSchema.optional(),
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
  .refine(value => hasExactEvaluationBudgetNames(value.evaluation_scope, value.evaluation_profile, value.budgets))
  .refine(value => value.evaluation_scope === 'screen'
    ? value.evaluation_profile === 'static-v1' || value.evaluation_profile === 'opt-train-screen-v1'
    : value.evaluation_scope === 'selection'
      ? value.evaluation_profile === 'selection-v1'
      : value.evaluation_scope === 'development'
        ? value.evaluation_profile === 'dev-v1'
        : value.evaluation_profile === 'protected-v1')
  .refine(value => value.status === 'completed'
    ? value.reason_code === undefined && (value.evaluation_scope === 'protected'
      ? value.metrics === undefined && value.evidence_ref === undefined
        && value.causal_evidence_ref === undefined && value.finalist_decision === undefined
        && value.gate_decision !== undefined
      : value.evaluation_scope === 'selection'
        ? value.metrics !== undefined && value.evidence_ref !== undefined
          && value.causal_evidence_ref !== undefined && value.finalist_decision === undefined
          && value.gate_decision === undefined
        : value.evaluation_scope === 'development'
          ? value.metrics !== undefined && value.evidence_ref !== undefined
            && value.causal_evidence_ref === undefined && value.finalist_decision !== undefined
            && value.gate_decision === undefined
          : value.metrics !== undefined && value.evidence_ref !== undefined
            && value.causal_evidence_ref === undefined && value.finalist_decision === undefined
            && value.gate_decision === undefined)
    : value.metrics === undefined && value.evidence_ref === undefined
      && value.causal_evidence_ref === undefined && value.finalist_decision === undefined
      && value.gate_decision === undefined && value.reason_code !== undefined)
  .refine(value => value.status === 'completed'
    ? value.budgets.every(item => item.committed > 0 && item.released === 0)
    : value.budgets.every(item => item.committed + item.released > 0))
  .refine(value => value.status === 'completed' && value.evaluation_scope === 'protected'
    ? value.gate_decision?.decision === 'pass'
      ? value.completion_certificate !== undefined
        && value.completion_certificate.study_id === value.study_id
        && value.completion_certificate.study_revision === value.new_revision
        && value.completion_certificate.candidate_id === value.candidate_id
        && value.completion_certificate.evaluation_run_id === value.evaluation_run_id
        && value.completion_certificate.protected_decision_sha256 === value.gate_decision.decision_hash
      : value.completion_certificate === undefined
    : value.completion_certificate === undefined)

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
  gate_decision: z.strictObject({
    decision: z.enum(['pass', 'veto']),
    reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    decision_hash: sha256,
    repeat_count: positiveSafeInteger.min(3).max(5),
    promoted: z.boolean(),
  }).optional(),
}).refine(value => value.evidence_artifact_ref === `artifact:sha256:${value.evidence_sha256}`)
  .refine(value => value.evaluation_profile === 'protected-v1'
    ? value.gate_decision !== undefined
    : value.gate_decision === undefined)
  .refine(value => value.gate_decision === undefined
    || (value.gate_decision.decision_hash === value.evidence_sha256
      && value.gate_decision.promoted === (value.gate_decision.decision === 'pass')))

/** Strict private opt_train Screen work returned only to the Local Provider worker. */
export const screenWorkSchema = z.strictObject({
  schema_version: z.literal(1),
  study_id: clusterReference,
  evaluation_run_id: evaluationRunId,
  candidate_id: candidateId,
  evaluation_scope: z.literal('screen'),
  evaluation_profile: z.literal('opt-train-screen-v1'),
  request_template: z.literal('segmentation-slash-v1'),
  ...evaluatorMetadataShape,
  evaluator_provider: controllerIdentity,
  evaluator_model: controllerIdentity,
  evaluator_max_tokens: positiveSafeInteger,
  evaluator_temperature: evaluatorTemperature.optional(),
  evaluator_reasoning_effort: controllerIdentity.optional(),
  checkpoint_prompt: z.strictObject({
    artifact_ref: artifactRef, sha256, system_prompt: z.string().min(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  candidate_prompt: z.strictObject({
    artifact_ref: artifactRef, sha256, system_prompt: z.string().min(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  screen_manifest: z.strictObject({
    artifact_ref: artifactRef, sha256, sample_count: positiveSafeInteger, repeat_count: z.literal(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  user_prompt: z.string().min(1),
  calls: z.array(z.strictObject({
    call_id: evaluationCallId, arm: z.enum(['baseline', 'candidate']), repeat_index: z.literal(1),
  })).max(2),
})

/** Strict private Selection work returned only to the Local Provider worker. */
export const selectionWorkSchema = z.strictObject({
  schema_version: z.literal(1),
  study_id: clusterReference,
  evaluation_run_id: evaluationRunId,
  candidate_id: candidateId,
  evaluation_scope: z.literal('selection'),
  evaluation_profile: z.literal('selection-v1'),
  request_template: z.literal('segmentation-slash-v1'),
  ...evaluatorMetadataShape,
  evaluator_provider: controllerIdentity,
  evaluator_model: controllerIdentity,
  evaluator_max_tokens: positiveSafeInteger,
  evaluator_temperature: evaluatorTemperature.optional(),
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
    repeat_count: positiveSafeInteger.min(3).max(5),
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

/** Strict private independent dev work returned only to the Local Provider worker. */
export const developmentWorkSchema = z.strictObject({
  schema_version: z.literal(1),
  study_id: clusterReference,
  evaluation_run_id: evaluationRunId,
  candidate_id: candidateId,
  evaluation_scope: z.literal('development'),
  evaluation_profile: z.literal('dev-v1'),
  request_template: z.literal('segmentation-slash-v1'),
  ...evaluatorMetadataShape,
  evaluator_provider: controllerIdentity,
  evaluator_model: controllerIdentity,
  evaluator_max_tokens: positiveSafeInteger,
  evaluator_temperature: evaluatorTemperature.optional(),
  evaluator_reasoning_effort: controllerIdentity.optional(),
  checkpoint_prompt: z.strictObject({
    artifact_ref: artifactRef, sha256, system_prompt: z.string().min(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  candidate_prompt: z.strictObject({
    artifact_ref: artifactRef, sha256, system_prompt: z.string().min(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  dev_manifest: z.strictObject({
    artifact_ref: artifactRef, sha256, sample_count: positiveSafeInteger,
    repeat_count: positiveSafeInteger.min(3).max(5),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  user_prompt: z.string().min(1),
  calls: z.array(z.strictObject({
    call_id: evaluationCallId, arm: z.enum(['baseline', 'candidate']),
    repeat_index: positiveSafeInteger.max(5),
  })),
}).superRefine((value, ctx) => {
  const ids = new Set<string>()
  const coordinates = new Set<string>()
  for (const [index, call] of value.calls.entries()) {
    const coordinate = `${call.arm}:${call.repeat_index}`
    if (call.repeat_index > value.dev_manifest.repeat_count) {
      ctx.addIssue({ code: 'custom', path: ['calls', index, 'repeat_index'], message: 'dev call exceeds repeat count' })
    }
    if (ids.has(call.call_id) || coordinates.has(coordinate)) {
      ctx.addIssue({ code: 'custom', path: ['calls', index], message: 'dev work repeats a call coordinate' })
    }
    ids.add(call.call_id)
    coordinates.add(coordinate)
  }
  if (value.calls.length > 2 * value.dev_manifest.repeat_count) {
    ctx.addIssue({ code: 'custom', path: ['calls'], message: 'dev work exceeds the frozen call count' })
  }
})

/** Strict private protected work returned only to the Local Provider worker. */
export const protectedWorkSchema = z.strictObject({
  schema_version: z.literal(1),
  study_id: clusterReference,
  evaluation_run_id: evaluationRunId,
  candidate_id: candidateId,
  evaluation_scope: z.literal('protected'),
  evaluation_profile: z.literal('protected-v1'),
  request_template: z.literal('segmentation-slash-v1'),
  ...evaluatorMetadataShape,
  evaluator_provider: controllerIdentity,
  evaluator_model: controllerIdentity,
  evaluator_max_tokens: positiveSafeInteger,
  evaluator_temperature: evaluatorTemperature.optional(),
  evaluator_reasoning_effort: controllerIdentity.optional(),
  checkpoint_prompt: z.strictObject({
    artifact_ref: artifactRef, sha256, system_prompt: z.string().min(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  candidate_prompt: z.strictObject({
    artifact_ref: artifactRef, sha256, system_prompt: z.string().min(1),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  protected_manifest: z.strictObject({
    artifact_ref: artifactRef, sha256, sample_count: positiveSafeInteger, repeat_count: positiveSafeInteger.min(3).max(5),
  }).refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
  user_prompt: z.string().min(1),
  calls: z.array(z.strictObject({
    call_id: evaluationCallId, arm: z.enum(['baseline', 'candidate']), repeat_index: positiveSafeInteger.max(5),
  })),
}).superRefine((value, ctx) => {
  const ids = new Set<string>()
  const coordinates = new Set<string>()
  for (const [index, call] of value.calls.entries()) {
    const coordinate = `${call.arm}:${call.repeat_index}`
    if (call.repeat_index > value.protected_manifest.repeat_count) {
      ctx.addIssue({ code: 'custom', path: ['calls', index, 'repeat_index'], message: 'protected call exceeds repeat count' })
    }
    if (ids.has(call.call_id) || coordinates.has(coordinate)) {
      ctx.addIssue({ code: 'custom', path: ['calls', index], message: 'protected work repeats a call coordinate' })
    }
    ids.add(call.call_id); coordinates.add(coordinate)
  }
  if (value.calls.length > 2 * value.protected_manifest.repeat_count) {
    ctx.addIssue({ code: 'custom', path: ['calls'], message: 'protected work exceeds the frozen call count' })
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

const directiveActionSchema = z.strictObject({
  schema_version: z.literal(1),
  action_id: directiveActionId,
  directive_id: directiveId,
  study_id: clusterReference,
  operation: z.enum(['continue', 'reframe_hypothesis', 'switch_domain', 'mark_exhausted']),
  episode_id: episodeId,
  hypothesis_id: clusterReference,
  target_cluster_ids: z.array(clusterReference).max(8),
  evidence_refs: z.array(artifactRef).min(1).max(8),
  next_action: z.enum(['open_episode', 'revise_hypothesis', 'propose_hypothesis', 'stop']),
  study_state: z.enum(['exploring', 'exhausted']),
  completion_certificate: exhaustionCompletionCertificateSchema.optional(),
  controller_lease_id: controllerLeaseId,
  controller_lease_generation: positiveSafeInteger,
  previous_revision: positiveSafeInteger,
  new_revision: positiveSafeInteger,
}).refine(value => value.new_revision === value.previous_revision + 1)
  .refine(value => new Set(value.target_cluster_ids).size === value.target_cluster_ids.length)
  .refine(value => new Set(value.evidence_refs).size === value.evidence_refs.length)
  .refine(value => value.operation === 'mark_exhausted'
    ? value.target_cluster_ids.length === 0 && value.next_action === 'stop'
      && value.study_state === 'exhausted' && value.completion_certificate !== undefined
      && value.completion_certificate.study_id === value.study_id
      && value.completion_certificate.study_revision === value.new_revision
      && value.completion_certificate.directive_id === value.directive_id
      && value.completion_certificate.episode_id === value.episode_id
      && value.completion_certificate.hypothesis_id === value.hypothesis_id
    : value.target_cluster_ids.length > 0 && value.study_state === 'exploring'
      && value.completion_certificate === undefined
      && ((value.operation === 'continue' && value.next_action === 'open_episode')
        || (value.operation === 'reframe_hypothesis' && value.next_action === 'revise_hypothesis')
        || (value.operation === 'switch_domain' && value.next_action === 'propose_hypothesis')))

const observationSchema = z.strictObject({
  schema_version: z.literal(12),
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
  candidate_pool: z.strictObject({
    episodes: z.array(z.strictObject({
      episode_id: episodeId,
      hypothesis_id: clusterReference,
      status: z.enum(['open', 'selection', 'finalist_selected', 'closed']),
      candidate_limit: positiveSafeInteger.min(2).max(8),
      candidate_ids: z.array(candidateId).max(8),
      selected_candidate_id: candidateId.optional(),
      created_revision: positiveSafeInteger,
      closed_revision: positiveSafeInteger.optional(),
    })).superRefine((episodes, ctx) => {
      const ids = new Set<string>()
      for (const [index, episode] of episodes.entries()) {
        if (ids.has(episode.episode_id)) {
          ctx.addIssue({ code: 'custom', path: [index, 'episode_id'], message: 'Episode identity is duplicated' })
        }
        ids.add(episode.episode_id)
        if (episode.candidate_ids.length > episode.candidate_limit) {
          ctx.addIssue({ code: 'custom', path: [index, 'candidate_ids'], message: 'CandidatePool exceeds its limit' })
        }
        if (((episode.status === 'open' || episode.status === 'selection') && (episode.selected_candidate_id !== undefined || episode.closed_revision !== undefined))
          || (episode.status === 'finalist_selected' && (episode.selected_candidate_id === undefined || episode.closed_revision !== undefined))
          || (episode.status === 'closed' && episode.closed_revision === undefined)) {
          ctx.addIssue({ code: 'custom', path: [index, 'status'], message: 'Episode lifecycle fields are inconsistent' })
        }
      }
    }),
    rankings: z.array(z.strictObject({
      action_id: candidatePoolActionId,
      operation: z.enum(['select_candidates', 'select_finalist']),
      episode_id: episodeId,
      status: z.enum(['shortlisted', 'finalist_selected', 'closed']),
      selected_candidate_ids: z.array(candidateId).max(3),
      finalist_candidate_id: candidateId.optional(),
      report_ref: artifactRef,
      report_sha256: sha256,
      committed_revision: positiveSafeInteger,
    }).refine(value => value.report_ref === `artifact:sha256:${value.report_sha256}`)
      .refine((value) => {
        if (value.operation === 'select_candidates') {
          return value.finalist_candidate_id === undefined
            && ((value.status === 'shortlisted' && value.selected_candidate_ids.length >= 2)
              || (value.status === 'closed' && value.selected_candidate_ids.length === 0))
        }
        if (value.status === 'finalist_selected') {
          return value.finalist_candidate_id !== undefined
            && value.selected_candidate_ids.includes(value.finalist_candidate_id)
        }
        return value.status === 'closed'
          && value.finalist_candidate_id === undefined
          && value.selected_candidate_ids.length === 0
      })),
  }),
  frontier: z.strictObject({
    candidates: z.array(z.strictObject({
      candidate_id: candidateId,
      episode_id: episodeId,
      candidate_ordinal: positiveSafeInteger.max(8),
      hypothesis_id: clusterReference,
      status: z.enum(['materialized', 'screen_passed', 'screen_rejected', 'shortlisted', 'screened_out', 'evaluated', 'pareto_rejected', 'finalist', 'ineligible', 'gate_ready', 'promoted', 'vetoed']),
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
    evaluator_backend_id: evaluatorBackendId.optional(),
    evaluator_evidence_grade: evaluatorEvidenceGrade.optional(),
    evaluator_execution_mode: evaluatorExecutionMode.optional(),
    screen_manifest_sha256: sha256.optional(),
    selection_manifest_sha256: sha256.optional(),
    dev_manifest_sha256: sha256.optional(),
    status: z.enum(['prepared', 'running', 'completed', 'killed', 'failed']),
    attempt: positiveSafeInteger,
    aggregate_metrics: metricRecord.optional(),
    evidence_ref: artifactRef.optional(),
    reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/).optional(),
    gate_decision: z.strictObject({
      decision: z.enum(['pass', 'veto']), reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
      repeat_count: positiveSafeInteger.min(3).max(5), decision_hash: sha256, promoted: z.boolean(),
    }).refine(value => value.promoted === (value.decision === 'pass')).optional(),
    budgets: z.array(observationEvaluationBudgetSchema).min(1),
  }).refine(value => value.status === 'completed'
    ? value.reason_code === undefined && (value.evaluation_scope === 'protected'
      ? value.aggregate_metrics === undefined && value.evidence_ref === undefined && value.gate_decision !== undefined
      : value.aggregate_metrics !== undefined && value.evidence_ref !== undefined && value.gate_decision === undefined)
    : value.aggregate_metrics === undefined && value.evidence_ref === undefined && value.gate_decision === undefined
      && (value.status === 'killed' || value.status === 'failed' ? value.reason_code !== undefined : value.reason_code === undefined))
    .refine(value => value.evaluation_profile === 'static-v1'
      ? value.evaluator_backend_id === undefined
        && value.evaluator_evidence_grade === undefined
        && value.evaluator_execution_mode === undefined
      : value.evaluator_backend_id !== undefined
        && value.evaluator_evidence_grade !== undefined
        && value.evaluator_execution_mode !== undefined)
    .refine(value => new Set(value.budgets.map(item => item.name)).size === value.budgets.length)
    .refine(value => hasExactEvaluationBudgetNames(value.evaluation_scope, value.evaluation_profile, value.budgets))
    .refine(value => value.evaluation_scope === 'screen'
      ? (value.evaluation_profile === 'static-v1' && value.screen_manifest_sha256 === undefined)
        || (value.evaluation_profile === 'opt-train-screen-v1' && value.screen_manifest_sha256 !== undefined)
      : value.evaluation_scope === 'selection'
        ? value.evaluation_profile === 'selection-v1' && value.selection_manifest_sha256 !== undefined
          && value.screen_manifest_sha256 === undefined && value.dev_manifest_sha256 === undefined
        : value.evaluation_scope === 'development'
          ? value.evaluation_profile === 'dev-v1' && value.dev_manifest_sha256 !== undefined
            && value.screen_manifest_sha256 === undefined && value.selection_manifest_sha256 === undefined
          : value.evaluation_profile === 'protected-v1' && value.selection_manifest_sha256 === undefined
            && value.screen_manifest_sha256 === undefined && value.dev_manifest_sha256 === undefined)),
  causal_ledger: z.array(z.strictObject({
    evaluation_run_id: evaluationRunId,
    candidate_id: candidateId,
    hypothesis_id: clusterReference,
    hypothesis_outcome: z.enum(['supported', 'rejected', 'inconclusive']),
    aligned_sample_count: positiveSafeInteger,
    outcome_counts: z.strictObject({
      fixed_badcase: z.number().int().nonnegative(),
      new_regression: z.number().int().nonnegative(),
      persistent_failure: z.number().int().nonnegative(),
      retained_correct: z.number().int().nonnegative(),
      unstable: z.number().int().nonnegative(),
    }),
    cluster_outcomes: z.array(z.strictObject({
      cluster_id: clusterReference,
      outcome_counts: z.record(z.string(), z.number().int().nonnegative()),
    })),
    reflection: z.strictObject({
      schema_version: z.literal(1),
      prioritized_failing_clusters: z.array(z.strictObject({
        cluster_id: clusterReference,
        unresolved_count: z.number().int().positive().max(Number.MAX_SAFE_INTEGER),
        new_regression_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        persistent_failure_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        unstable_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      })),
      unclustered_failure_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      parse_failure_count: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      candidate_hard_validity_bps: z.number().int().min(0).max(10_000),
      delta_combined_score_bps: z.strictObject({
        overall: z.number().int().min(-10_000).max(10_000),
        target: z.number().int().min(-10_000).max(10_000),
        guard: z.number().int().min(-10_000).max(10_000),
      }),
      transition_counts: z.strictObject({
        fixed_badcase: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        new_regression: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
        persistent_failure: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
      }),
    }),
    evidence_ref: artifactRef,
    committed_revision: positiveSafeInteger,
  })),
  finalist_decisions: z.array(z.strictObject({
    evaluation_run_id: evaluationRunId,
    candidate_id: candidateId,
    episode_id: episodeId,
    decision: z.enum(['eligible', 'reject']),
    reason_code: z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/),
    gate_band: z.enum(['low', 'mid', 'high']),
    reason_codes: z.array(z.string().regex(/^[A-Z][A-Z0-9_]{0,63}$/)),
    decision_hash: sha256,
    report_ref: artifactRef,
    committed_revision: positiveSafeInteger,
  }).refine(value => value.report_ref === `artifact:sha256:${value.decision_hash}`)),
  directives: z.array(z.strictObject({
    directive_id: directiveId,
    operation: z.enum(['continue', 'reframe_hypothesis', 'switch_domain', 'mark_exhausted']),
    episode_id: episodeId,
    hypothesis_id: clusterReference,
    target_cluster_ids: z.array(clusterReference).max(8),
    evidence_refs: z.array(artifactRef).min(1).max(8),
    next_action: z.enum(['open_episode', 'revise_hypothesis', 'propose_hypothesis', 'stop']),
    committed_revision: positiveSafeInteger,
  }).refine(value => value.operation === 'mark_exhausted'
    ? value.target_cluster_ids.length === 0 && value.next_action === 'stop'
    : value.target_cluster_ids.length > 0
      && ((value.operation === 'continue' && value.next_action === 'open_episode')
        || (value.operation === 'reframe_hypothesis' && value.next_action === 'revise_hypothesis')
        || (value.operation === 'switch_domain' && value.next_action === 'propose_hypothesis')))),
  promotion: z.strictObject({
    candidate_id: candidateId, evaluation_run_id: evaluationRunId,
    prompt: z.strictObject({ sha256, artifact_ref: artifactRef })
      .refine(value => value.artifact_ref === `artifact:sha256:${value.sha256}`),
    protected_decision_hash: sha256, promoted_revision: positiveSafeInteger,
  }).nullable(),
  completion_certificate: completionCertificateSchema.nullable(),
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
    kind: z.enum(['propose_hypothesis', 'request_experiment', 'choose_direction', 'request_gate', 'recover', 'complete_goal', 'stop']),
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
    protected_inputs_included: z.literal(false),
    protected_outputs_included: z.literal(false),
  }),
}).superRefine((value, ctx) => {
  const certificate = value.completion_certificate
  if (value.state === 'completed') {
    if (value.promotion === null || certificate?.outcome !== 'promoted') {
      ctx.addIssue({ code: 'custom', path: ['completion_certificate'], message: 'completed Study requires promotion certificate' })
      return
    }
    if (certificate.study_id !== value.study_id
      || certificate.study_revision !== value.revision
      || certificate.candidate_id !== value.promotion.candidate_id
      || certificate.evaluation_run_id !== value.promotion.evaluation_run_id
      || certificate.protected_decision_sha256 !== value.promotion.protected_decision_hash) {
      ctx.addIssue({ code: 'custom', path: ['completion_certificate'], message: 'completion certificate does not match promotion' })
    }
    return
  }
  if (value.state === 'exhausted') {
    if (value.promotion !== null || certificate?.outcome !== 'exhausted') {
      ctx.addIssue({ code: 'custom', path: ['completion_certificate'], message: 'exhausted Study requires exhaustion certificate' })
      return
    }
    const directive = value.directives.find(item => item.directive_id === certificate.directive_id)
    if (certificate.study_id !== value.study_id
      || certificate.study_revision !== value.revision
      || directive?.operation !== 'mark_exhausted'
      || directive.episode_id !== certificate.episode_id
      || directive.hypothesis_id !== certificate.hypothesis_id) {
      ctx.addIssue({ code: 'custom', path: ['completion_certificate'], message: 'completion certificate does not match exhaustion directive' })
    }
    return
  }
  if (certificate !== null) {
    ctx.addIssue({ code: 'custom', path: ['completion_certificate'], message: 'non-terminal Study cannot carry completion certificate' })
  }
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

function projectCompletionCertificate(
  value: z.infer<typeof completionCertificateSchema>,
): CompletionCertificate {
  const common = {
    schemaVersion: 1 as const,
    certificateId: CompletionCertificateId(value.certificate_id),
    certificateSha256: value.certificate_sha256,
    studyId: StudyId(value.study_id),
    studyRevision: value.study_revision,
    goalId: GoalId(value.goal_id),
    goalObjectiveSha256: value.goal_objective_sha256,
    budgetAuditSha256: value.budget_audit_sha256,
    artifactManifestSha256: value.artifact_manifest_sha256,
  }
  if (value.outcome === 'promoted') {
    return {
      ...common,
      terminalState: 'completed',
      outcome: 'promoted',
      candidateId: CandidateId(value.candidate_id),
      evaluationRunId: EvaluationRunId(value.evaluation_run_id),
      metricsSummarySha256: value.metrics_summary_sha256,
      protectedDecisionSha256: value.protected_decision_sha256,
    } satisfies PromotionCompletionCertificate
  }
  return {
    ...common,
    terminalState: 'exhausted',
    outcome: 'exhausted',
    directiveId: DirectiveId(value.directive_id),
    episodeId: EpisodeId(value.episode_id),
    hypothesisId: HypothesisId(value.hypothesis_id),
    reasonCodes: value.reason_codes,
    insufficientBudgetNames: value.insufficient_budget_names,
    exhaustionSummarySha256: value.exhaustion_summary_sha256,
  } satisfies ExhaustionCompletionCertificate
}

/**
 * Parse one strict model-safe completion certificate.
 * @param raw - untrusted result member from the Python response.
 * @returns the validated typed completion certificate.
 */
export function parseCompletionCertificate(raw: unknown): CompletionCertificate {
  return projectCompletionCertificate(completionCertificateSchema.parse(raw))
}

/**
 * Parse and project bounded Workspace dataset source handles.
 * @param raw - untrusted result member from the Python response.
 * @returns validated display-safe sources with private opaque handles.
 */
export function parseDatasetSourceList(raw: unknown): DatasetSourceList {
  const value = datasetSourceListSchema.parse(raw)
  return {
    sources: value.sources.map(source => ({
      handleId: DatasetSourceHandleId(source.handle_id),
      relativePath: source.relative_path,
      sizeBytes: source.size_bytes,
      statFingerprint: source.stat_fingerprint,
    })),
    truncated: value.truncated,
  }
}

/**
 * Parse and project one redacted dataset import preview.
 * @param raw - untrusted result member from the Python response.
 * @returns the validated preview and commit fingerprint.
 */
export function parseDatasetImportPreview(raw: unknown): DatasetImportPreview {
  const value = datasetImportPreviewSchema.parse(raw)
  const split = (name: keyof typeof value.splits) => {
    const item = value.splits[name]
    return {
      sampleCount: item.sample_count,
      lineCount: item.line_count,
      byteSize: item.byte_size,
      issueCount: item.issue_count,
      issues: item.issues,
      sourceSha256: item.source_sha256,
    }
  }
  return {
    schemaVersion: 2,
    previewId: DatasetImportPreviewId(value.preview_id),
    studyId: StudyId(value.study_id),
    workspaceId: WorkspaceId(value.workspace_id),
    sourceFingerprint: value.source_fingerprint,
    valid: value.valid,
    splits: {
      opt_train: split('opt_train'),
      opt_val: split('opt_val'),
      dev: split('dev'),
      protected: split('protected'),
    },
    overlaps: value.overlaps.map(overlap => ({
      leftSplit: overlap.left_split,
      rightSplit: overlap.right_split,
      count: overlap.count,
      inputSetSha256: overlap.input_set_sha256,
    })),
    estimatedMinimumBudget: {
      screeningSamples: value.estimated_minimum_budget.screening_samples,
      selectionSamples: value.estimated_minimum_budget.selection_samples,
      developmentSamples: value.estimated_minimum_budget.development_samples,
      protectedSamples: value.estimated_minimum_budget.protected_samples,
      inferenceRequests: value.estimated_minimum_budget.inference_requests,
    },
    budgetShortfalls: value.budget_shortfalls.map(shortfall => ({
      name: shortfall.name,
      required: shortfall.required,
      available: shortfall.available,
      shortfall: shortfall.shortfall,
    })),
    expiresAt: value.expires_at,
  }
}

/**
 * Parse and project one durable dataset import action.
 * @param raw - untrusted result member from the Python response.
 * @returns the validated committed import identity and split counts.
 */
export function parseDatasetImportAction(raw: unknown): DatasetImportAction {
  const value = datasetImportActionSchema.parse(raw)
  return {
    schemaVersion: 1,
    actionId: DatasetImportActionId(value.action_id),
    studyId: StudyId(value.study_id),
    revision: value.revision,
    workspaceId: WorkspaceId(value.workspace_id),
    sampleCounts: value.sample_counts,
    sourceFingerprint: value.source_fingerprint,
  }
}

/**
 * Parse and project one strict wire observation into the TypeScript service vocabulary.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed observation.
 */
export function parseObservation(raw: unknown): Observation {
  const value = observationSchema.parse(raw)
  return {
    schemaVersion: 12,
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
    candidatePool: {
      episodes: value.candidate_pool.episodes.map(episode => ({
        episodeId: EpisodeId(episode.episode_id),
        hypothesisId: HypothesisId(episode.hypothesis_id),
        status: episode.status,
        candidateLimit: episode.candidate_limit,
        candidateIds: episode.candidate_ids.map(CandidateId),
        ...episode.selected_candidate_id === undefined
          ? {}
          : { selectedCandidateId: CandidateId(episode.selected_candidate_id) },
        createdRevision: episode.created_revision,
        ...episode.closed_revision === undefined ? {} : { closedRevision: episode.closed_revision },
      })),
      rankings: value.candidate_pool.rankings.map(ranking => ({
        actionId: CandidatePoolActionId(ranking.action_id),
        operation: ranking.operation,
        episodeId: EpisodeId(ranking.episode_id),
        status: ranking.status,
        selectedCandidateIds: ranking.selected_candidate_ids.map(CandidateId),
        ...ranking.finalist_candidate_id === undefined
          ? {}
          : { finalistCandidateId: CandidateId(ranking.finalist_candidate_id) },
        reportRef: ArtifactRef(ranking.report_ref),
        reportSha256: ranking.report_sha256,
        committedRevision: ranking.committed_revision,
      })),
    },
    frontier: {
      candidates: value.frontier.candidates.map(candidate => ({
        candidateId: CandidateId(candidate.candidate_id),
        episodeId: EpisodeId(candidate.episode_id),
        candidateOrdinal: candidate.candidate_ordinal,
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
      ...evaluation.evaluator_backend_id === undefined ? {} : { evaluatorBackendId: EvaluatorBackendId(evaluation.evaluator_backend_id) },
      ...evaluation.evaluator_evidence_grade === undefined ? {} : { evaluatorEvidenceGrade: evaluation.evaluator_evidence_grade },
      ...evaluation.evaluator_execution_mode === undefined ? {} : { evaluatorExecutionMode: evaluation.evaluator_execution_mode },
      ...evaluation.screen_manifest_sha256 === undefined
        ? {}
        : { screenManifestSha256: evaluation.screen_manifest_sha256 },
      ...evaluation.selection_manifest_sha256 === undefined
        ? {}
        : { selectionManifestSha256: evaluation.selection_manifest_sha256 },
      ...evaluation.dev_manifest_sha256 === undefined
        ? {}
        : { devManifestSha256: evaluation.dev_manifest_sha256 },
      status: evaluation.status,
      attempt: evaluation.attempt,
      ...evaluation.aggregate_metrics === undefined ? {} : {
        aggregateMetrics: Object.entries(evaluation.aggregate_metrics)
          .sort(([left], [right]) => left.localeCompare(right))
          .map(([name, metricValue]) => ({ name, value: metricValue })),
      },
      ...evaluation.evidence_ref === undefined ? {} : { evidenceRef: ArtifactRef(evaluation.evidence_ref) },
      ...evaluation.reason_code === undefined ? {} : { reasonCode: evaluation.reason_code },
      ...evaluation.gate_decision === undefined ? {} : {
        gateDecision: {
          decision: evaluation.gate_decision.decision,
          reasonCode: evaluation.gate_decision.reason_code,
          decisionHash: evaluation.gate_decision.decision_hash,
          repeatCount: evaluation.gate_decision.repeat_count,
          promoted: evaluation.gate_decision.promoted,
        },
      },
      budgets: evaluation.budgets,
    })),
    causalLedger: value.causal_ledger.map(entry => ({
      evaluationRunId: EvaluationRunId(entry.evaluation_run_id),
      candidateId: CandidateId(entry.candidate_id),
      hypothesisId: HypothesisId(entry.hypothesis_id),
      hypothesisOutcome: entry.hypothesis_outcome,
      alignedSampleCount: entry.aligned_sample_count,
      outcomeCounts: entry.outcome_counts,
      clusterOutcomes: entry.cluster_outcomes.map(cluster => ({
        clusterId: cluster.cluster_id,
        outcomeCounts: cluster.outcome_counts,
      })),
      reflection: {
        schemaVersion: 1,
        prioritizedFailingClusters: entry.reflection.prioritized_failing_clusters.map(cluster => ({
          clusterId: cluster.cluster_id,
          unresolvedCount: cluster.unresolved_count,
          newRegressionCount: cluster.new_regression_count,
          persistentFailureCount: cluster.persistent_failure_count,
          unstableCount: cluster.unstable_count,
        })),
        unclusteredFailureCount: entry.reflection.unclustered_failure_count,
        parseFailureCount: entry.reflection.parse_failure_count,
        candidateHardValidityBps: entry.reflection.candidate_hard_validity_bps,
        deltaCombinedScoreBps: entry.reflection.delta_combined_score_bps,
        transitionCounts: {
          fixedBadcase: entry.reflection.transition_counts.fixed_badcase,
          newRegression: entry.reflection.transition_counts.new_regression,
          persistentFailure: entry.reflection.transition_counts.persistent_failure,
        },
      },
      evidenceRef: ArtifactRef(entry.evidence_ref),
      committedRevision: entry.committed_revision,
    })),
    finalistDecisions: value.finalist_decisions.map(decision => ({
      evaluationRunId: EvaluationRunId(decision.evaluation_run_id),
      candidateId: CandidateId(decision.candidate_id),
      episodeId: EpisodeId(decision.episode_id),
      decision: decision.decision,
      reasonCode: decision.reason_code,
      gateBand: decision.gate_band,
      reasonCodes: decision.reason_codes,
      decisionHash: decision.decision_hash,
      reportRef: ArtifactRef(decision.report_ref),
      committedRevision: decision.committed_revision,
    })),
    directives: value.directives.map(directive => ({
      directiveId: DirectiveId(directive.directive_id),
      operation: directive.operation,
      episodeId: EpisodeId(directive.episode_id),
      hypothesisId: HypothesisId(directive.hypothesis_id),
      targetClusterIds: directive.target_cluster_ids,
      evidenceRefs: directive.evidence_refs.map(ArtifactRef),
      nextAction: directive.next_action,
      committedRevision: directive.committed_revision,
    })),
    promotion: value.promotion === null ? null : {
      candidateId: CandidateId(value.promotion.candidate_id),
      evaluationRunId: EvaluationRunId(value.promotion.evaluation_run_id),
      prompt: { sha256: value.promotion.prompt.sha256, artifactRef: ArtifactRef(value.promotion.prompt.artifact_ref) },
      protectedDecisionHash: value.promotion.protected_decision_hash,
      promotedRevision: value.promotion.promoted_revision,
    },
    completionCertificate: value.completion_certificate === null
      ? null
      : projectCompletionCertificate(value.completion_certificate),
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
      protectedInputsIncluded: false,
      protectedOutputsIncluded: false,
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
 * Parse and project one strict Episode action into the service vocabulary.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed Episode action.
 */
export function parseEpisodeAction(raw: unknown): EpisodeAction {
  const value = episodeActionSchema.parse(raw)
  return {
    schemaVersion: 1,
    actionId: EpisodeActionId(value.action_id),
    studyId: StudyId(value.study_id),
    operation: value.operation,
    episodeId: EpisodeId(value.episode_id),
    hypothesisId: HypothesisId(value.hypothesis_id),
    status: value.status,
    candidateLimit: value.candidate_limit,
    candidateCount: value.candidate_count,
    controllerLeaseId: ControllerLeaseId(value.controller_lease_id),
    controllerLeaseGeneration: value.controller_lease_generation,
    previousRevision: value.previous_revision,
    newRevision: value.new_revision,
  }
}

/**
 * Parse and project one strict CandidatePool action into the service vocabulary.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed CandidatePool action.
 */
export function parseCandidatePoolAction(raw: unknown): CandidatePoolAction {
  const value = candidatePoolActionSchema.parse(raw)
  return {
    schemaVersion: 1,
    actionId: CandidatePoolActionId(value.action_id),
    studyId: StudyId(value.study_id),
    operation: value.operation,
    episodeId: EpisodeId(value.episode_id),
    status: value.status,
    selectedCandidateIds: value.selected_candidate_ids.map(CandidateId),
    ...value.finalist_candidate_id === undefined
      ? {}
      : { finalistCandidateId: CandidateId(value.finalist_candidate_id) },
    reportRef: ArtifactRef(value.report_ref),
    reportSha256: value.report_sha256,
    controllerLeaseId: ControllerLeaseId(value.controller_lease_id),
    controllerLeaseGeneration: value.controller_lease_generation,
    previousRevision: value.previous_revision,
    newRevision: value.new_revision,
  }
}

/**
 * Parse and project one strict continuation directive action.
 * @param raw - untrusted result member from the Python response.
 * @returns a strict typed continuation directive action.
 */
export function parseDirectiveAction(raw: unknown): ContinuationDirectiveAction {
  const value = directiveActionSchema.parse(raw)
  return {
    schemaVersion: 1,
    actionId: DirectiveActionId(value.action_id),
    directiveId: DirectiveId(value.directive_id),
    studyId: StudyId(value.study_id),
    operation: value.operation,
    episodeId: EpisodeId(value.episode_id),
    hypothesisId: HypothesisId(value.hypothesis_id),
    targetClusterIds: value.target_cluster_ids,
    evidenceRefs: value.evidence_refs.map(ArtifactRef),
    nextAction: value.next_action,
    studyState: value.study_state,
    ...value.completion_certificate === undefined ? {} : {
      completionCertificate: projectCompletionCertificate(
        value.completion_certificate,
      ) as ExhaustionCompletionCertificate,
    },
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
    episodeId: EpisodeId(value.episode_id),
    candidateOrdinal: value.candidate_ordinal,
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
    ...value.screen === undefined ? {} : {
      screen: {
        checkpointArtifactRef: ArtifactRef(value.screen.checkpoint_artifact_ref),
        checkpointSha256: value.screen.checkpoint_sha256,
        candidateArtifactRef: ArtifactRef(value.screen.candidate_artifact_ref),
        candidateSha256: value.screen.candidate_sha256,
        manifestArtifactRef: ArtifactRef(value.screen.manifest_artifact_ref),
        manifestSha256: value.screen.manifest_sha256,
        sampleCount: value.screen.sample_count,
        repeatCount: value.screen.repeat_count,
        evaluatorBackendId: EvaluatorBackendId(value.screen.evaluator_backend_id),
        evaluatorEvidenceGrade: value.screen.evaluator_evidence_grade,
        evaluatorExecutionMode: value.screen.evaluator_execution_mode,
        evaluatorExecutionIdentity: value.screen.evaluator_execution_identity,
        evaluatorProvider: value.screen.evaluator_provider,
        evaluatorModel: value.screen.evaluator_model,
        evaluatorMaxTokens: value.screen.evaluator_max_tokens,
        ...value.screen.evaluator_temperature === undefined
          ? {}
          : { evaluatorTemperature: value.screen.evaluator_temperature },
        ...value.screen.evaluator_reasoning_effort === undefined
          ? {}
          : { evaluatorReasoningEffort: value.screen.evaluator_reasoning_effort },
      },
    },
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
        evaluatorBackendId: EvaluatorBackendId(value.selection.evaluator_backend_id),
        evaluatorEvidenceGrade: value.selection.evaluator_evidence_grade,
        evaluatorExecutionMode: value.selection.evaluator_execution_mode,
        evaluatorExecutionIdentity: value.selection.evaluator_execution_identity,
        evaluatorProvider: value.selection.evaluator_provider,
        evaluatorModel: value.selection.evaluator_model,
        evaluatorMaxTokens: value.selection.evaluator_max_tokens,
        ...value.selection.evaluator_temperature === undefined
          ? {}
          : { evaluatorTemperature: value.selection.evaluator_temperature },
        ...value.selection.evaluator_reasoning_effort === undefined
          ? {}
          : { evaluatorReasoningEffort: value.selection.evaluator_reasoning_effort },
      },
    },
    ...value.development === undefined ? {} : {
      development: {
        checkpointArtifactRef: ArtifactRef(value.development.checkpoint_artifact_ref),
        checkpointSha256: value.development.checkpoint_sha256,
        candidateArtifactRef: ArtifactRef(value.development.candidate_artifact_ref),
        candidateSha256: value.development.candidate_sha256,
        manifestArtifactRef: ArtifactRef(value.development.manifest_artifact_ref),
        manifestSha256: value.development.manifest_sha256,
        sampleCount: value.development.sample_count,
        repeatCount: value.development.repeat_count,
        evaluatorBackendId: EvaluatorBackendId(value.development.evaluator_backend_id),
        evaluatorEvidenceGrade: value.development.evaluator_evidence_grade,
        evaluatorExecutionMode: value.development.evaluator_execution_mode,
        evaluatorExecutionIdentity: value.development.evaluator_execution_identity,
        evaluatorProvider: value.development.evaluator_provider,
        evaluatorModel: value.development.evaluator_model,
        evaluatorMaxTokens: value.development.evaluator_max_tokens,
        ...value.development.evaluator_temperature === undefined
          ? {}
          : { evaluatorTemperature: value.development.evaluator_temperature },
        ...value.development.evaluator_reasoning_effort === undefined
          ? {}
          : { evaluatorReasoningEffort: value.development.evaluator_reasoning_effort },
      },
    },
    ...value.protected === undefined ? {} : {
      protected: {
        sampleCount: value.protected.sample_count,
        repeatCount: value.protected.repeat_count,
        evaluatorBackendId: EvaluatorBackendId(value.protected.evaluator_backend_id),
        evaluatorEvidenceGrade: value.protected.evaluator_evidence_grade,
        evaluatorExecutionMode: value.protected.evaluator_execution_mode,
        evaluatorExecutionIdentity: value.protected.evaluator_execution_identity,
        evaluatorProvider: value.protected.evaluator_provider,
        evaluatorModel: value.protected.evaluator_model,
        evaluatorMaxTokens: value.protected.evaluator_max_tokens,
        ...value.protected.evaluator_temperature === undefined
          ? {}
          : { evaluatorTemperature: value.protected.evaluator_temperature },
        ...value.protected.evaluator_reasoning_effort === undefined
          ? {}
          : { evaluatorReasoningEffort: value.protected.evaluator_reasoning_effort },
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
    ...value.causal_evidence_ref === undefined ? {} : { causalEvidenceRef: ArtifactRef(value.causal_evidence_ref) },
    ...value.finalist_decision === undefined ? {} : {
      finalistDecision: {
        decision: value.finalist_decision.decision,
        reasonCode: value.finalist_decision.reason_code,
        gateBand: value.finalist_decision.gate_band,
        reasonCodes: value.finalist_decision.reason_codes,
        decisionHash: value.finalist_decision.decision_hash,
        reportRef: ArtifactRef(value.finalist_decision.report_ref),
      },
    },
    ...value.reason_code === undefined ? {} : { reasonCode: value.reason_code },
    ...value.gate_decision === undefined ? {} : {
      gateDecision: {
        decision: value.gate_decision.decision,
        reasonCode: value.gate_decision.reason_code,
        decisionHash: value.gate_decision.decision_hash,
        repeatCount: value.gate_decision.repeat_count,
        promoted: value.gate_decision.promoted,
      },
    },
    ...value.completion_certificate === undefined ? {} : {
      completionCertificate: projectCompletionCertificate(
        value.completion_certificate,
      ) as PromotionCompletionCertificate,
    },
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
 * Validate private Screen work before any model request is dispatched.
 * @param raw - untrusted result member from the Python response.
 * @returns validated private Screen work.
 */
export function parseScreenWork(raw: unknown): z.infer<typeof screenWorkSchema> {
  return screenWorkSchema.parse(raw)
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
 * Validate private development work before any evaluator request is dispatched.
 * @param raw - untrusted result member from the Python response.
 * @returns validated private development work.
 */
export function parseDevelopmentWork(raw: unknown): z.infer<typeof developmentWorkSchema> {
  return developmentWorkSchema.parse(raw)
}

/**
 * Validate private protected work before any evaluator request is dispatched.
 * @param raw - untrusted result member from the Python response.
 * @returns validated private protected work.
 */
export function parseProtectedWork(raw: unknown): z.infer<typeof protectedWorkSchema> {
  return protectedWorkSchema.parse(raw)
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
