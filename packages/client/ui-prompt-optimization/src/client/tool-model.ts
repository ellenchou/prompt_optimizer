import type {
  RunningToolCall, ToolCallBlock, ToolResultNode,
} from '@deepseek-ai/dsh-client-runtime/client'

/** Tool lifecycle state rendered by the Prompt Optimization rows. */
export type PromptOptimizationToolState = 'running' | 'ok' | 'error' | 'stopped'

/** Aggregate metric in one blind observation. */
export interface ObservationMetricView {
  readonly name: string
  readonly value: number
}

/** Failure-cluster summary in one blind observation. */
export interface ObservationClusterView {
  readonly id: string
  readonly label: string
  readonly count: number
  readonly rateBps: number
  readonly evidenceRef: string
}

/** Hypothesis summary in one blind observation. */
export interface ObservationHypothesisView {
  readonly id: string
  readonly status: string
  readonly statement: string
  readonly falsificationCondition: string
  readonly targetClusterIds: readonly string[]
  readonly evidenceRefs: readonly string[]
}

/** Bounded CandidatePool Episode in one blind observation. */
export interface ObservationEpisodeView {
  readonly id: string
  readonly hypothesisId: string
  readonly status: string
  readonly candidateLimit: number
  readonly candidateIds: readonly string[]
  readonly selectedCandidateId?: string | undefined
  readonly createdRevision: number
  readonly closedRevision?: number | undefined
}

/** Deterministic Screen Top-K or Pareto ranking in one blind observation. */
export interface ObservationRankingView {
  readonly actionId: string
  readonly operation: string
  readonly episodeId: string
  readonly status: string
  readonly selectedCandidateIds: readonly string[]
  readonly finalistCandidateId?: string | undefined
  readonly reportRef: string
  readonly reportHash: string
  readonly committedRevision: number
}

/** Aggregate unresolved cluster used to steer the next research round. */
export interface ObservationCausalReflectionClusterView {
  readonly clusterId: string
  readonly unresolvedCount: number
  readonly newRegressionCount: number
  readonly persistentFailureCount: number
  readonly unstableCount: number
}

/** Protected-safe aggregate reflection evidence in one blind observation. */
export interface ObservationCausalReflectionView {
  readonly prioritizedFailingClusters: readonly ObservationCausalReflectionClusterView[]
  readonly unclusteredFailureCount: number
  readonly parseFailureCount: number
  readonly candidateHardValidityBps: number
  readonly overallDeltaCombinedScoreBps: number
  readonly targetDeltaCombinedScoreBps: number
  readonly guardDeltaCombinedScoreBps: number
}

/** Aggregate opt_val causal outcome in one blind observation. */
export interface ObservationCausalView {
  readonly evaluationRunId: string
  readonly candidateId: string
  readonly hypothesisId: string
  readonly hypothesisOutcome: string
  readonly alignedSampleCount: number
  readonly outcomeCounts: Readonly<Record<string, number>>
  readonly reflection?: ObservationCausalReflectionView | undefined
  readonly evidenceRef: string
  readonly committedRevision: number
}

/** Independent dev eligibility decision in one blind observation. */
export interface ObservationFinalistDecisionView {
  readonly evaluationRunId: string
  readonly candidateId: string
  readonly episodeId: string
  readonly decision: string
  readonly reasonCode: string
  readonly gateBand: string
  readonly reasonCodes: readonly string[]
  readonly decisionHash: string
  readonly reportRef: string
  readonly committedRevision: number
}

/** Agent-selected continuation direction in one blind observation. */
export interface ObservationDirectiveView {
  readonly id: string
  readonly operation: string
  readonly episodeId: string
  readonly hypothesisId: string
  readonly targetClusterIds: readonly string[]
  readonly evidenceRefs: readonly string[]
  readonly nextAction: string
  readonly committedRevision: number
}

/** Materialized Candidate identity and lineage in one blind observation. */
export interface ObservationCandidateView {
  readonly id: string
  readonly episodeId: string
  readonly candidateOrdinal: number
  readonly hypothesisId: string
  readonly status: string
  readonly generation: number
  readonly parentCandidateIds: readonly string[]
  readonly promptHash: string
  readonly artifactRef: string
}

/** Hard-budget effect owned by one durable Evaluation Run. */
export interface ObservationEvaluationBudgetView {
  readonly name: string
  readonly amount: number
  readonly committed: number
  readonly released: number
  readonly reserved: number
  readonly status: string
}

/** Durable aggregate Evaluation Run in one blind observation. */
export interface ObservationEvaluationView {
  readonly id: string
  readonly candidateId: string
  readonly scope: string
  readonly profile: string
  readonly screenManifestHash?: string | undefined
  readonly selectionManifestHash?: string | undefined
  readonly devManifestHash?: string | undefined
  readonly status: string
  readonly attempt: number
  readonly metrics: readonly ObservationMetricView[]
  readonly evidenceRef?: string | undefined
  readonly reasonCode?: string | undefined
  readonly gateDecision?: {
    readonly decision: 'pass' | 'veto'
    readonly reasonCode: string
    readonly decisionHash: string
    readonly repeatCount: number
    readonly promoted: boolean
  } | undefined
  readonly budgets: readonly ObservationEvaluationBudgetView[]
}

/** Hard-budget counter in one blind observation. */
export interface ObservationBudgetView {
  readonly name: string
  readonly hardLimit: number
  readonly used: number
  readonly reserved: number
  readonly remaining: number
}

/** Allowed research direction in one blind observation. */
export interface ObservationActionView {
  readonly kind: string
  readonly mode: string
  readonly reason: string
}

/** Promoted Candidate identity shown without protected metrics or evidence. */
export interface ObservationPromotionView {
  readonly candidateId: string
  readonly evaluationRunId: string
  readonly promptHash: string
  readonly artifactRef: string
  readonly protectedDecisionHash: string
  readonly promotedRevision: number
}

/** Public terminal proof shown without protected evidence or Session identity. */
export type ObservationCertificateView = {
  readonly certificateId: string
  readonly certificateHash: string
  readonly studyId: string
  readonly studyRevision: number
  readonly goalId: string
  readonly goalObjectiveHash: string
  readonly budgetAuditHash: string
  readonly artifactManifestHash: string
} & ({
  readonly outcome: 'promoted'
  readonly candidateId: string
  readonly evaluationRunId: string
  readonly metricsSummaryHash: string
  readonly protectedDecisionHash: string
} | {
  readonly outcome: 'exhausted'
  readonly directiveId: string
  readonly episodeId: string
  readonly hypothesisId: string
  readonly reasonCodes: readonly string[]
  readonly insufficientBudgetNames: readonly string[]
  readonly exhaustionSummaryHash: string
})

/** Parsed display data for `prompt_optimization_observe`. */
export interface ObservationToolViewModel {
  readonly state: PromptOptimizationToolState
  readonly studyId: string
  readonly expectedRevision?: number | undefined
  readonly revision?: number | undefined
  readonly studyState?: string | undefined
  readonly objective?: string | undefined
  readonly promptHash?: string | undefined
  readonly promptArtifactRef?: string | undefined
  readonly controllerStatus?: 'owned' | 'unbound' | 'held_by_other' | undefined
  readonly leaseGeneration?: number | undefined
  readonly metrics: readonly ObservationMetricView[]
  readonly clusters: readonly ObservationClusterView[]
  readonly hypotheses: readonly ObservationHypothesisView[]
  readonly episodes: readonly ObservationEpisodeView[]
  readonly rankings: readonly ObservationRankingView[]
  readonly candidates: readonly ObservationCandidateView[]
  readonly evaluations: readonly ObservationEvaluationView[]
  readonly causalLedger: readonly ObservationCausalView[]
  readonly finalistDecisions: readonly ObservationFinalistDecisionView[]
  readonly directives: readonly ObservationDirectiveView[]
  readonly promotion?: ObservationPromotionView | undefined
  readonly certificate?: ObservationCertificateView | undefined
  readonly budgets: readonly ObservationBudgetView[]
  readonly actions: readonly ObservationActionView[]
  readonly protectionExcluded: boolean
  readonly errorCode?: string | undefined
  readonly errorText?: string | undefined
  readonly malformed: boolean
}

/** Parsed display data for `prompt_optimization_hypothesis`. */
export interface HypothesisToolViewModel {
  readonly state: PromptOptimizationToolState
  readonly studyId: string
  readonly expectedRevision?: number | undefined
  readonly operation?: 'propose' | 'revise' | 'retire' | undefined
  readonly hypothesisId: string
  readonly statement?: string | undefined
  readonly falsificationCondition?: string | undefined
  readonly targetClusterIds: readonly string[]
  readonly evidenceRefs: readonly string[]
  readonly rationale?: string | undefined
  readonly resultingStatus?: string | undefined
  readonly previousRevision?: number | undefined
  readonly newRevision?: number | undefined
  readonly errorCode?: string | undefined
  readonly errorText?: string | undefined
  readonly malformed: boolean
}

/** One Evaluation hard-budget reservation shown in an action row. */
export interface ExperimentBudgetView {
  readonly name: string
  readonly reserved: number
  readonly remaining: number
}

/** Frozen trusted identities shown for one model-backed Evaluation. */
export interface ExperimentSelectionView {
  readonly checkpointHash: string
  readonly manifestHash: string
  readonly sampleCount: number
  readonly repeatCount: number
  readonly evaluatorProvider: string
  readonly evaluatorModel: string
}

/** Public execution metadata for one protected Gate without manifest identity. */
export interface ExperimentProtectedView {
  readonly sampleCount: number
  readonly repeatCount: number
  readonly evaluatorProvider: string
  readonly evaluatorModel: string
}

/** Parsed display data for `prompt_optimization_experiment`. */
export interface ExperimentToolViewModel {
  readonly state: PromptOptimizationToolState
  readonly studyId: string
  readonly expectedRevision?: number | undefined
  readonly operation?: 'open_episode' | 'materialize_candidate' | 'screen_candidate' | 'select_candidates' | 'evaluate_candidate' | 'select_finalist' | 'evaluate_finalist' | 'request_gate' | 'recover' | undefined
  readonly hypothesisId?: string | undefined
  readonly episodeId?: string | undefined
  readonly candidateLimit?: number | undefined
  readonly candidateCount?: number | undefined
  readonly candidateId?: string | undefined
  readonly candidateOrdinal?: number | undefined
  readonly selectedCandidateIds: readonly string[]
  readonly finalistCandidateId?: string | undefined
  readonly reportRef?: string | undefined
  readonly reportHash?: string | undefined
  readonly evaluationRunId?: string | undefined
  readonly evaluationScope?: string | undefined
  readonly evaluationProfile?: string | undefined
  readonly attempt?: number | undefined
  readonly jobId?: string | undefined
  readonly resultingStatus?: string | undefined
  readonly generation?: number | undefined
  readonly parentCandidateIds: readonly string[]
  readonly evidenceRefs: readonly string[]
  readonly rationale?: string | undefined
  readonly promptArtifactRef?: string | undefined
  readonly promptHash?: string | undefined
  readonly budgetName?: string | undefined
  readonly budgetCommitted?: number | undefined
  readonly budgetReserved?: number | undefined
  readonly budgetRemaining?: number | undefined
  readonly budgets: readonly ExperimentBudgetView[]
  readonly screen?: ExperimentSelectionView | undefined
  readonly selection?: ExperimentSelectionView | undefined
  readonly development?: ExperimentSelectionView | undefined
  readonly protected?: ExperimentProtectedView | undefined
  readonly previousRevision?: number | undefined
  readonly newRevision?: number | undefined
  readonly errorCode?: string | undefined
  readonly errorText?: string | undefined
  readonly malformed: boolean
}

/** Parsed display data for `prompt_optimization_directive`. */
export interface DirectiveToolViewModel {
  readonly state: PromptOptimizationToolState
  readonly studyId: string
  readonly expectedRevision?: number | undefined
  readonly operation?: 'continue' | 'reframe_hypothesis' | 'switch_domain' | 'mark_exhausted' | undefined
  readonly directiveId?: string | undefined
  readonly episodeId?: string | undefined
  readonly hypothesisId?: string | undefined
  readonly targetClusterIds: readonly string[]
  readonly evidenceRefs: readonly string[]
  readonly nextAction?: string | undefined
  readonly studyState?: string | undefined
  readonly rationale?: string | undefined
  readonly previousRevision?: number | undefined
  readonly newRevision?: number | undefined
  readonly errorCode?: string | undefined
  readonly errorText?: string | undefined
  readonly malformed: boolean
}

type JsonObject = Record<string, unknown>

function object(value: unknown): JsonObject | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as JsonObject
    : undefined
}

function text(value: unknown): string | undefined {
  return typeof value === 'string' ? value : undefined
}

function integer(value: unknown): number | undefined {
  return Number.isSafeInteger(value) ? value as number : undefined
}

function strings(value: unknown): string[] {
  return Array.isArray(value) && value.every(item => typeof item === 'string')
    ? [...value]
    : []
}

function objects(value: unknown): JsonObject[] {
  if (!Array.isArray(value)) return []
  const result: JsonObject[] = []
  for (const item of value) {
    const candidate = object(item)
    if (candidate !== undefined) result.push(candidate)
  }
  return result
}

function parseObject(raw: string): JsonObject | undefined {
  try {
    return object(JSON.parse(raw))
  } catch {
    return undefined
  }
}

function argsRaw(block: ToolCallBlock): string {
  return ('kind' in block ? block.call?.argsRaw : block.argsRaw) ?? ''
}

function toolName(block: ToolCallBlock): string | undefined {
  return 'kind' in block ? block.call?.name : block.name
}

function resultText(block: ToolResultNode): string {
  const parts = block.content.map(content => content.type === 'text'
    ? content.text
    : JSON.stringify(content, null, 2))
  if (parts.length === 0 && block.error !== undefined) {
    return `${block.error.name}: ${block.error.code}`
  }
  return parts.join('\n')
}

function resultObject(block: ToolCallBlock): JsonObject | undefined {
  if (!('kind' in block) || block.isError) return undefined
  return parseObject(resultText(block))
}

function toolState(block: ToolCallBlock): PromptOptimizationToolState {
  if (!('kind' in block)) return 'running'
  if (block.error?.code === 'interrupted') return 'stopped'
  return block.isError ? 'error' : 'ok'
}

function failure(block: ToolCallBlock): { code?: string; text?: string } {
  if (!('kind' in block) || !block.isError) return {}
  const errorText = resultText(block)
  return {
    ...block.error?.code === undefined ? {} : { code: block.error.code },
    ...errorText === '' ? {} : { text: errorText },
  }
}

function metricViews(value: unknown): ObservationMetricView[] {
  return objects(value).flatMap((item) => {
    const name = text(item.name)
    const number = integer(item.value)
    return name === undefined || number === undefined ? [] : [{ name, value: number }]
  })
}

function clusterViews(value: unknown): ObservationClusterView[] {
  return objects(value).flatMap((item) => {
    const id = text(item.cluster_id)
    const label = text(item.label)
    const count = integer(item.count)
    const rateBps = integer(item.rate_bps)
    const evidenceRef = text(item.evidence_ref)
    return id === undefined || label === undefined || count === undefined
      || rateBps === undefined || evidenceRef === undefined
      ? []
      : [{ id, label, count, rateBps, evidenceRef }]
  })
}

function hypothesisViews(value: unknown): ObservationHypothesisView[] {
  return objects(value).flatMap((item) => {
    const id = text(item.hypothesis_id)
    const status = text(item.status)
    const statement = text(item.statement)
    const falsificationCondition = text(item.falsification_condition)
    if (id === undefined || status === undefined || statement === undefined
      || falsificationCondition === undefined) return []
    return [{
      id,
      status,
      statement,
      falsificationCondition,
      targetClusterIds: strings(item.target_cluster_ids),
      evidenceRefs: strings(item.evidence_refs),
    }]
  })
}

function candidateViews(value: unknown): ObservationCandidateView[] {
  const candidates = object(value)?.candidates
  return objects(candidates).flatMap((item) => {
    const id = text(item.candidate_id)
    const episodeId = text(item.episode_id)
    const candidateOrdinal = integer(item.candidate_ordinal)
    const hypothesisId = text(item.hypothesis_id)
    const status = text(item.status)
    const generation = integer(item.generation)
    const prompt = object(item.prompt)
    const promptHash = text(prompt?.sha256)
    const artifactRef = text(prompt?.artifact_ref)
    return id === undefined || episodeId === undefined || candidateOrdinal === undefined
      || hypothesisId === undefined || status === undefined || generation === undefined
      || promptHash === undefined || artifactRef === undefined
      ? []
      : [{
        id,
        episodeId,
        candidateOrdinal,
        hypothesisId,
        status,
        generation,
        parentCandidateIds: strings(item.parent_candidate_ids),
        promptHash,
        artifactRef,
      }]
  })
}

function observationEvaluationBudgetViews(value: unknown): ObservationEvaluationBudgetView[] {
  return objects(value).flatMap((item) => {
    const name = text(item.name)
    const amount = integer(item.amount)
    const committed = integer(item.committed)
    const released = integer(item.released)
    const reserved = integer(item.reserved)
    const status = text(item.status)
    return name === undefined || amount === undefined || committed === undefined
      || released === undefined || reserved === undefined || status === undefined
      ? []
      : [{ name, amount, committed, released, reserved, status }]
  })
}

function gateDecisionView(value: unknown): ObservationEvaluationView['gateDecision'] {
  const decision = object(value)
  const kind = text(decision?.decision)
  const reasonCode = text(decision?.reason_code)
  const decisionHash = text(decision?.decision_hash)
  const repeatCount = integer(decision?.repeat_count)
  const promoted = decision?.promoted
  return (kind !== 'pass' && kind !== 'veto') || reasonCode === undefined
    || decisionHash === undefined || repeatCount === undefined || typeof promoted !== 'boolean'
    ? undefined
    : { decision: kind, reasonCode, decisionHash, repeatCount, promoted }
}

function evaluationViews(value: unknown): ObservationEvaluationView[] {
  return objects(value).flatMap((item) => {
    const id = text(item.evaluation_run_id)
    const candidateId = text(item.candidate_id)
    const scope = text(item.evaluation_scope)
    const profile = text(item.evaluation_profile)
    const status = text(item.status)
    const attempt = integer(item.attempt)
    const budgets = observationEvaluationBudgetViews(item.budgets)
    if (id === undefined || candidateId === undefined || scope === undefined
      || profile === undefined || status === undefined || attempt === undefined
      || budgets.length === 0) return []
    return [{
      id,
      candidateId,
      scope,
      profile,
      ...text(item.screen_manifest_sha256) === undefined
        ? {}
        : { screenManifestHash: text(item.screen_manifest_sha256) },
      ...text(item.selection_manifest_sha256) === undefined
        ? {}
        : { selectionManifestHash: text(item.selection_manifest_sha256) },
      ...text(item.dev_manifest_sha256) === undefined
        ? {}
        : { devManifestHash: text(item.dev_manifest_sha256) },
      status,
      attempt,
      metrics: metricViews(item.aggregate_metrics),
      ...text(item.evidence_ref) === undefined ? {} : { evidenceRef: text(item.evidence_ref) },
      ...text(item.reason_code) === undefined ? {} : { reasonCode: text(item.reason_code) },
      ...gateDecisionView(item.gate_decision) === undefined ? {} : { gateDecision: gateDecisionView(item.gate_decision) },
      budgets,
    }]
  })
}

function episodeViews(value: unknown): ObservationEpisodeView[] {
  return objects(object(value)?.episodes).flatMap((item) => {
    const id = text(item.episode_id)
    const hypothesisId = text(item.hypothesis_id)
    const status = text(item.status)
    const candidateLimit = integer(item.candidate_limit)
    const createdRevision = integer(item.created_revision)
    return id === undefined || hypothesisId === undefined || status === undefined
      || candidateLimit === undefined || createdRevision === undefined
      ? []
      : [{
        id, hypothesisId, status, candidateLimit,
        candidateIds: strings(item.candidate_ids),
        ...text(item.selected_candidate_id) === undefined ? {} : { selectedCandidateId: text(item.selected_candidate_id) },
        createdRevision,
        ...integer(item.closed_revision) === undefined ? {} : { closedRevision: integer(item.closed_revision) },
      }]
  })
}

function rankingViews(value: unknown): ObservationRankingView[] {
  return objects(object(value)?.rankings).flatMap((item) => {
    const actionId = text(item.action_id)
    const operation = text(item.operation)
    const episodeId = text(item.episode_id)
    const status = text(item.status)
    const reportRef = text(item.report_ref)
    const reportHash = text(item.report_sha256)
    const committedRevision = integer(item.committed_revision)
    return actionId === undefined || operation === undefined || episodeId === undefined
      || status === undefined || reportRef === undefined || reportHash === undefined
      || committedRevision === undefined
      ? []
      : [{
        actionId, operation, episodeId, status,
        selectedCandidateIds: strings(item.selected_candidate_ids),
        ...text(item.finalist_candidate_id) === undefined ? {} : { finalistCandidateId: text(item.finalist_candidate_id) },
        reportRef, reportHash, committedRevision,
      }]
  })
}

function countRecord(value: unknown): Readonly<Record<string, number>> {
  const source = object(value)
  if (source === undefined) return {}
  return Object.fromEntries(Object.entries(source).flatMap(([key, candidate]) => {
    const parsed = integer(candidate)
    return parsed === undefined ? [] : [[key, parsed]]
  }))
}

function causalReflectionView(value: unknown): ObservationCausalReflectionView | undefined {
  const source = object(value)
  const delta = object(source?.delta_combined_score_bps)
  const parseFailureCount = integer(source?.parse_failure_count)
  const candidateHardValidityBps = integer(source?.candidate_hard_validity_bps)
  const unclusteredFailureCount = integer(source?.unclustered_failure_count)
  const overallDeltaCombinedScoreBps = integer(delta?.overall)
  const targetDeltaCombinedScoreBps = integer(delta?.target)
  const guardDeltaCombinedScoreBps = integer(delta?.guard)
  if (parseFailureCount === undefined || candidateHardValidityBps === undefined
    || unclusteredFailureCount === undefined || overallDeltaCombinedScoreBps === undefined
    || targetDeltaCombinedScoreBps === undefined || guardDeltaCombinedScoreBps === undefined) return undefined
  const prioritizedFailingClusters = objects(source?.prioritized_failing_clusters).flatMap((cluster) => {
    const clusterId = text(cluster.cluster_id)
    const unresolvedCount = integer(cluster.unresolved_count)
    const newRegressionCount = integer(cluster.new_regression_count)
    const persistentFailureCount = integer(cluster.persistent_failure_count)
    const unstableCount = integer(cluster.unstable_count)
    return clusterId === undefined || unresolvedCount === undefined
      || newRegressionCount === undefined || persistentFailureCount === undefined
      || unstableCount === undefined
      ? []
      : [{ clusterId, unresolvedCount, newRegressionCount, persistentFailureCount, unstableCount }]
  })
  return {
    prioritizedFailingClusters, unclusteredFailureCount, parseFailureCount,
    candidateHardValidityBps, overallDeltaCombinedScoreBps,
    targetDeltaCombinedScoreBps, guardDeltaCombinedScoreBps,
  }
}

function causalViews(value: unknown): ObservationCausalView[] {
  return objects(value).flatMap((item) => {
    const evaluationRunId = text(item.evaluation_run_id)
    const candidateId = text(item.candidate_id)
    const hypothesisId = text(item.hypothesis_id)
    const hypothesisOutcome = text(item.hypothesis_outcome)
    const alignedSampleCount = integer(item.aligned_sample_count)
    const evidenceRef = text(item.evidence_ref)
    const committedRevision = integer(item.committed_revision)
    const reflection = causalReflectionView(item.reflection)
    return evaluationRunId === undefined || candidateId === undefined || hypothesisId === undefined
      || hypothesisOutcome === undefined || alignedSampleCount === undefined
      || evidenceRef === undefined || committedRevision === undefined
      ? []
      : [{
        evaluationRunId, candidateId, hypothesisId, hypothesisOutcome, alignedSampleCount,
        outcomeCounts: countRecord(item.outcome_counts),
        ...reflection === undefined ? {} : { reflection },
        evidenceRef, committedRevision,
      }]
  })
}

function finalistDecisionViews(value: unknown): ObservationFinalistDecisionView[] {
  return objects(value).flatMap((item) => {
    const evaluationRunId = text(item.evaluation_run_id)
    const candidateId = text(item.candidate_id)
    const episodeId = text(item.episode_id)
    const decision = text(item.decision)
    const reasonCode = text(item.reason_code)
    const gateBand = text(item.gate_band)
    const decisionHash = text(item.decision_hash)
    const reportRef = text(item.report_ref)
    const committedRevision = integer(item.committed_revision)
    return evaluationRunId === undefined || candidateId === undefined || episodeId === undefined
      || decision === undefined || reasonCode === undefined || gateBand === undefined
      || decisionHash === undefined || reportRef === undefined || committedRevision === undefined
      ? []
      : [{
        evaluationRunId, candidateId, episodeId, decision, reasonCode, gateBand,
        reasonCodes: strings(item.reason_codes), decisionHash, reportRef, committedRevision,
      }]
  })
}

function directiveViews(value: unknown): ObservationDirectiveView[] {
  return objects(value).flatMap((item) => {
    const id = text(item.directive_id)
    const operation = text(item.operation)
    const episodeId = text(item.episode_id)
    const hypothesisId = text(item.hypothesis_id)
    const nextAction = text(item.next_action)
    const committedRevision = integer(item.committed_revision)
    return id === undefined || operation === undefined || episodeId === undefined
      || hypothesisId === undefined || nextAction === undefined || committedRevision === undefined
      ? []
      : [{
        id, operation, episodeId, hypothesisId,
        targetClusterIds: strings(item.target_cluster_ids),
        evidenceRefs: strings(item.evidence_refs),
        nextAction, committedRevision,
      }]
  })
}

function promotionView(value: unknown): ObservationPromotionView | undefined {
  const promotion = object(value)
  const prompt = object(promotion?.prompt)
  const candidateId = text(promotion?.candidate_id)
  const evaluationRunId = text(promotion?.evaluation_run_id)
  const promptHash = text(prompt?.sha256)
  const artifactRef = text(prompt?.artifact_ref)
  const protectedDecisionHash = text(promotion?.protected_decision_hash)
  const promotedRevision = integer(promotion?.promoted_revision)
  return candidateId === undefined || evaluationRunId === undefined || promptHash === undefined
    || artifactRef === undefined || protectedDecisionHash === undefined || promotedRevision === undefined
    ? undefined
    : { candidateId, evaluationRunId, promptHash, artifactRef, protectedDecisionHash, promotedRevision }
}

function certificateView(value: unknown): ObservationCertificateView | undefined {
  const certificate = object(value)
  if (certificate === undefined) return undefined
  const certificateId = text(certificate.certificate_id)
  const certificateHash = text(certificate.certificate_sha256)
  const studyId = text(certificate.study_id)
  const studyRevision = integer(certificate.study_revision)
  const goalId = text(certificate.goal_id)
  const goalObjectiveHash = text(certificate.goal_objective_sha256)
  const budgetAuditHash = text(certificate.budget_audit_sha256)
  const artifactManifestHash = text(certificate.artifact_manifest_sha256)
  if (certificate.schema_version !== 1 || certificateId === undefined
    || certificateHash === undefined || studyId === undefined || studyRevision === undefined
    || goalId === undefined || goalObjectiveHash === undefined
    || budgetAuditHash === undefined || artifactManifestHash === undefined) return undefined
  if (certificate.terminal_state === 'completed' && certificate.outcome === 'promoted') {
    const candidateId = text(certificate.candidate_id)
    const evaluationRunId = text(certificate.evaluation_run_id)
    const metricsSummaryHash = text(certificate.metrics_summary_sha256)
    const protectedDecisionHash = text(certificate.protected_decision_sha256)
    return candidateId === undefined || evaluationRunId === undefined
      || metricsSummaryHash === undefined || protectedDecisionHash === undefined
      ? undefined
      : {
        certificateId, certificateHash, studyId, studyRevision, outcome: 'promoted',
        candidateId, evaluationRunId, goalId, goalObjectiveHash, metricsSummaryHash,
        protectedDecisionHash, budgetAuditHash, artifactManifestHash,
      }
  }
  if (certificate.terminal_state !== 'exhausted' || certificate.outcome !== 'exhausted') return undefined
  const directiveId = text(certificate.directive_id)
  const episodeId = text(certificate.episode_id)
  const hypothesisId = text(certificate.hypothesis_id)
  const reasonCodes = strings(certificate.reason_codes)
  const insufficientBudgetNames = strings(certificate.insufficient_budget_names)
  const exhaustionSummaryHash = text(certificate.exhaustion_summary_sha256)
  return directiveId === undefined || episodeId === undefined || hypothesisId === undefined
    || reasonCodes.length === 0 || insufficientBudgetNames.length === 0
    || exhaustionSummaryHash === undefined
    ? undefined
    : {
      certificateId, certificateHash, studyId, studyRevision, outcome: 'exhausted',
      directiveId, episodeId, hypothesisId, reasonCodes, insufficientBudgetNames,
      exhaustionSummaryHash, goalId, goalObjectiveHash, budgetAuditHash, artifactManifestHash,
    }
}

function budgetViews(value: unknown): ObservationBudgetView[] {
  const counters = object(value)?.counters
  return objects(counters).flatMap((item) => {
    const name = text(item.name)
    const hardLimit = integer(item.hard_limit)
    const used = integer(item.used)
    const reserved = integer(item.reserved)
    const remaining = integer(item.remaining)
    return name === undefined || hardLimit === undefined || used === undefined
      || reserved === undefined || remaining === undefined
      ? []
      : [{ name, hardLimit, used, reserved, remaining }]
  })
}

function actionViews(value: unknown): ObservationActionView[] {
  return objects(value).flatMap((item) => {
    const kind = text(item.kind)
    const mode = text(item.mode)
    const reason = text(item.reason)
    return kind === undefined || mode === undefined || reason === undefined
      ? []
      : [{ kind, mode, reason }]
  })
}

function controllerStatus(value: unknown): ObservationToolViewModel['controllerStatus'] {
  const candidate = text(object(value)?.status)
  return candidate === 'owned' || candidate === 'unbound' || candidate === 'held_by_other'
    ? candidate
    : undefined
}

function protectionExcluded(value: unknown): boolean {
  const protection = object(value)
  return protection?.raw_examples_included === false
    && protection.per_example_outputs_included === false
    && protection.protected_metrics_included === false
    && protection.selection_inputs_included === false
    && protection.selection_outputs_included === false
    && protection.protected_inputs_included === false
    && protection.protected_outputs_included === false
}

/**
 * Derive one Observe row from its immutable call/result slice.
 * @param block - durable Prompt Optimization Observe call and optional result.
 * @returns parsed presentation values with explicit malformed and failure states.
 */
export function observationToolView(block: ToolCallBlock): ObservationToolViewModel {
  const args = parseObject(argsRaw(block))
  const result = resultObject(block)
  const controller = object(result?.controller)
  const prompt = object(result?.prompt)
  const failed = failure(block)
  const studyId = text(result?.study_id) ?? text(args?.study_id) ?? block.callId
  const revision = integer(result?.revision)
  const parsedController = controllerStatus(result?.controller)
  const validResult = result !== undefined && text(result.study_id) !== undefined
    && revision !== undefined && parsedController !== undefined
  return {
    state: toolState(block),
    studyId,
    expectedRevision: integer(args?.expected_revision),
    revision,
    studyState: text(result?.state),
    objective: text(result?.objective),
    promptHash: text(prompt?.sha256),
    promptArtifactRef: text(prompt?.artifact_ref),
    controllerStatus: parsedController,
    leaseGeneration: integer(controller?.lease_generation),
    metrics: metricViews(result?.aggregate_metrics),
    clusters: clusterViews(result?.failure_clusters),
    hypotheses: hypothesisViews(result?.hypotheses),
    episodes: episodeViews(result?.candidate_pool),
    rankings: rankingViews(result?.candidate_pool),
    candidates: candidateViews(result?.frontier),
    evaluations: evaluationViews(result?.evaluations),
    causalLedger: causalViews(result?.causal_ledger),
    finalistDecisions: finalistDecisionViews(result?.finalist_decisions),
    directives: directiveViews(result?.directives),
    promotion: promotionView(result?.promotion),
    certificate: certificateView(result?.completion_certificate),
    budgets: budgetViews(result?.budget),
    actions: actionViews(result?.allowed_actions),
    protectionExcluded: protectionExcluded(result?.protection),
    errorCode: failed.code,
    errorText: failed.text,
    malformed: 'kind' in block && !block.isError && !validResult,
  }
}

function operation(value: unknown): HypothesisToolViewModel['operation'] {
  return value === 'propose' || value === 'revise' || value === 'retire' ? value : undefined
}

/**
 * Derive one Hypothesis row from its immutable call/result slice.
 * @param block - durable Prompt Optimization Hypothesis call and optional result.
 * @returns parsed presentation values with explicit malformed and failure states.
 */
export function hypothesisToolView(block: ToolCallBlock): HypothesisToolViewModel {
  const args = parseObject(argsRaw(block))
  const result = resultObject(block)
  const failed = failure(block)
  const previousRevision = integer(result?.previous_revision)
  const newRevision = integer(result?.new_revision)
  const validResult = result !== undefined
    && text(result.study_id) !== undefined
    && text(result.hypothesis_id) !== undefined
    && operation(result.operation) !== undefined
    && previousRevision !== undefined
    && newRevision !== undefined
  return {
    state: toolState(block),
    studyId: text(result?.study_id) ?? text(args?.study_id) ?? block.callId,
    expectedRevision: integer(args?.expected_revision),
    operation: operation(result?.operation) ?? operation(args?.operation),
    hypothesisId: text(result?.hypothesis_id) ?? text(args?.hypothesis_id) ?? block.callId,
    statement: text(args?.statement),
    falsificationCondition: text(args?.falsification_condition),
    targetClusterIds: strings(args?.target_cluster_ids),
    evidenceRefs: strings(args?.evidence_refs),
    rationale: text(args?.rationale),
    resultingStatus: text(result?.status),
    previousRevision,
    newRevision,
    errorCode: failed.code,
    errorText: failed.text,
    malformed: 'kind' in block && !block.isError && !validResult,
  }
}

function directiveOperation(value: unknown): DirectiveToolViewModel['operation'] {
  return value === 'continue' || value === 'reframe_hypothesis'
    || value === 'switch_domain' || value === 'mark_exhausted'
    ? value
    : undefined
}

/**
 * Derive one continuation directive row from immutable Tool data.
 * @param block - durable Prompt Optimization directive call and optional result.
 * @returns parsed directive, evidence, next-action, and revision values.
 */
export function directiveToolView(block: ToolCallBlock): DirectiveToolViewModel {
  const args = parseObject(argsRaw(block))
  const result = resultObject(block)
  const failed = failure(block)
  const previousRevision = integer(result?.previous_revision)
  const newRevision = integer(result?.new_revision)
  const parsedOperation = directiveOperation(result?.operation) ?? directiveOperation(args?.operation)
  const validResult = result !== undefined
    && text(result.study_id) !== undefined
    && text(result.directive_id) !== undefined
    && text(result.episode_id) !== undefined
    && text(result.hypothesis_id) !== undefined
    && parsedOperation !== undefined
    && text(result.next_action) !== undefined
    && previousRevision !== undefined
    && newRevision !== undefined
  return {
    state: toolState(block),
    studyId: text(result?.study_id) ?? text(args?.study_id) ?? block.callId,
    expectedRevision: integer(args?.expected_revision),
    operation: parsedOperation,
    directiveId: text(result?.directive_id),
    episodeId: text(result?.episode_id) ?? text(args?.episode_id),
    hypothesisId: text(result?.hypothesis_id),
    targetClusterIds: strings(result?.target_cluster_ids ?? args?.target_cluster_ids),
    evidenceRefs: strings(result?.evidence_refs ?? args?.evidence_refs),
    nextAction: text(result?.next_action),
    studyState: text(result?.study_state),
    rationale: text(args?.rationale),
    previousRevision,
    newRevision,
    errorCode: failed.code,
    errorText: failed.text,
    malformed: 'kind' in block && !block.isError && !validResult,
  }
}

function experimentOperation(value: unknown): ExperimentToolViewModel['operation'] {
  return value === 'open_episode' || value === 'materialize_candidate' || value === 'screen_candidate'
    || value === 'select_candidates' || value === 'evaluate_candidate' || value === 'select_finalist'
    || value === 'evaluate_finalist' || value === 'request_gate' || value === 'recover'
    ? value
    : undefined
}

function experimentBudgetViews(value: unknown): ExperimentBudgetView[] {
  return objects(value).flatMap((item) => {
    const name = text(item.name)
    const reserved = integer(item.reserved)
    const remaining = integer(item.remaining)
    return name === undefined || reserved === undefined || remaining === undefined
      ? []
      : [{ name, reserved, remaining }]
  })
}

function experimentSelectionView(value: unknown): ExperimentSelectionView | undefined {
  const selection = object(value)
  const checkpointHash = text(selection?.checkpoint_sha256)
  const manifestHash = text(selection?.manifest_sha256)
  const sampleCount = integer(selection?.sample_count)
  const repeatCount = integer(selection?.repeat_count)
  const evaluatorProvider = text(selection?.evaluator_provider)
  const evaluatorModel = text(selection?.evaluator_model)
  return checkpointHash === undefined || manifestHash === undefined
    || sampleCount === undefined || repeatCount === undefined
    || evaluatorProvider === undefined || evaluatorModel === undefined
    ? undefined
    : { checkpointHash, manifestHash, sampleCount, repeatCount, evaluatorProvider, evaluatorModel }
}

function experimentProtectedView(value: unknown): ExperimentProtectedView | undefined {
  const protectedValue = object(value)
  const sampleCount = integer(protectedValue?.sample_count)
  const repeatCount = integer(protectedValue?.repeat_count)
  const evaluatorProvider = text(protectedValue?.evaluator_provider)
  const evaluatorModel = text(protectedValue?.evaluator_model)
  return sampleCount === undefined || repeatCount === undefined
    || evaluatorProvider === undefined || evaluatorModel === undefined
    ? undefined
    : { sampleCount, repeatCount, evaluatorProvider, evaluatorModel }
}

/**
 * Derive one Candidate or Evaluation action row without exposing Candidate Prompt content.
 * @param block - durable Prompt Optimization experiment or recovery call and optional result.
 * @returns parsed Candidate, Evaluation, Job, budget, and revision values.
 */
export function experimentToolView(block: ToolCallBlock): ExperimentToolViewModel {
  const args = parseObject(argsRaw(block))
  const result = resultObject(block)
  const budget = object(result?.budget)
  const budgets = experimentBudgetViews(result?.budgets)
  const screen = experimentSelectionView(result?.screen)
  const selection = experimentSelectionView(result?.selection)
  const development = experimentSelectionView(result?.development)
  const protectedValue = experimentProtectedView(result?.protected)
  const failed = failure(block)
  const previousRevision = integer(result?.previous_revision)
  const newRevision = integer(result?.new_revision)
  const parsedOperation = experimentOperation(result?.operation) ?? experimentOperation(args?.operation)
    ?? (toolName(block) === 'prompt_optimization_recover'
      ? 'recover'
      : toolName(block) === 'prompt_optimization_request_gate'
        ? 'request_gate'
        : undefined)
  const generation = integer(result?.generation)
  const promptArtifactRef = text(result?.prompt_artifact_ref)
  const promptHash = text(result?.prompt_sha256)
  const episodeId = text(result?.episode_id) ?? text(args?.episode_id)
  const candidateId = text(result?.candidate_id) ?? text(args?.candidate_id)
  const candidateOrdinal = integer(result?.candidate_ordinal)
  const evaluationRunId = text(result?.evaluation_run_id) ?? text(args?.evaluation_run_id)
  const evaluationScope = text(result?.evaluation_scope)
  const evaluationProfile = text(result?.evaluation_profile) ?? text(args?.evaluation_profile)
  const attempt = integer(result?.attempt)
  const opened = parsedOperation === 'open_episode'
    && episodeId !== undefined
    && text(result?.hypothesis_id) !== undefined
    && integer(result?.candidate_limit) !== undefined
    && integer(result?.candidate_count) !== undefined
  const materialized = parsedOperation === 'materialize_candidate'
    && episodeId !== undefined
    && text(result?.hypothesis_id) !== undefined
    && candidateOrdinal !== undefined
    && result?.status === 'materialized'
    && generation !== undefined
    && promptArtifactRef !== undefined
    && promptHash !== undefined
    && budget?.name === 'candidates'
    && budget.committed === 1
    && integer(budget.remaining) !== undefined
  const ranked = (parsedOperation === 'select_candidates' || parsedOperation === 'select_finalist')
    && episodeId !== undefined
    && text(result?.report_ref) !== undefined
    && text(result?.report_sha256) !== undefined
  const screenEvaluation = (parsedOperation === 'screen_candidate' || parsedOperation === 'recover')
    && evaluationRunId !== undefined
    && evaluationScope === 'screen'
    && (evaluationProfile === 'static-v1' || evaluationProfile === 'opt-train-screen-v1')
    && attempt !== undefined
    && budgets.length > 0
    && (evaluationProfile === 'static-v1' ? screen === undefined : screen !== undefined)
    && selection === undefined && development === undefined && protectedValue === undefined
  const selectionEvaluation = (parsedOperation === 'evaluate_candidate' || parsedOperation === 'recover')
    && evaluationRunId !== undefined
    && evaluationScope === 'selection'
    && evaluationProfile === 'selection-v1'
    && attempt !== undefined
    && budgets.length === 3
    && screen === undefined && selection !== undefined && development === undefined && protectedValue === undefined
  const developmentEvaluation = (parsedOperation === 'evaluate_finalist' || parsedOperation === 'recover')
    && evaluationRunId !== undefined
    && evaluationScope === 'development'
    && evaluationProfile === 'dev-v1'
    && attempt !== undefined
    && budgets.length === 3
    && screen === undefined && selection === undefined && development !== undefined && protectedValue === undefined
  const protectedEvaluation = (parsedOperation === 'request_gate' || parsedOperation === 'recover')
    && evaluationRunId !== undefined
    && evaluationScope === 'protected'
    && evaluationProfile === 'protected-v1'
    && attempt !== undefined
    && budgets.length === 3
    && screen === undefined && selection === undefined && development === undefined && protectedValue !== undefined
  const validResult = result !== undefined
    && text(result.study_id) !== undefined
    && parsedOperation !== undefined
    && previousRevision !== undefined
    && newRevision !== undefined
    && (opened || materialized || ranked || screenEvaluation || selectionEvaluation
      || developmentEvaluation || protectedEvaluation)
  return {
    state: toolState(block),
    studyId: text(result?.study_id) ?? text(args?.study_id) ?? block.callId,
    expectedRevision: integer(args?.expected_revision),
    operation: parsedOperation,
    hypothesisId: text(result?.hypothesis_id) ?? text(args?.hypothesis_id),
    episodeId,
    candidateLimit: integer(result?.candidate_limit ?? args?.candidate_limit),
    candidateCount: integer(result?.candidate_count),
    candidateId,
    candidateOrdinal,
    selectedCandidateIds: strings(result?.selected_candidate_ids),
    finalistCandidateId: text(result?.finalist_candidate_id),
    reportRef: text(result?.report_ref),
    reportHash: text(result?.report_sha256),
    evaluationRunId,
    evaluationScope,
    evaluationProfile,
    attempt,
    jobId: text(result?.job_id),
    resultingStatus: text(result?.status),
    generation,
    parentCandidateIds: strings(result?.parent_candidate_ids ?? args?.parent_candidate_ids),
    evidenceRefs: strings(args?.evidence_refs),
    rationale: text(args?.rationale),
    promptArtifactRef,
    promptHash,
    budgetName: text(budget?.name),
    budgetCommitted: integer(budget?.committed),
    budgetReserved: integer(budget?.reserved),
    budgetRemaining: integer(budget?.remaining),
    budgets,
    screen,
    selection,
    development,
    protected: protectedValue,
    previousRevision,
    newRevision,
    errorCode: failed.code,
    errorText: failed.text,
    malformed: 'kind' in block && !block.isError && !validResult,
  }
}

/**
 * Create a running Tool block for component tests and other pure callers.
 * @param name - Prompt Optimization Tool registration name.
 * @param args - JSON arguments to serialize into the running call.
 * @returns an immutable running Tool block with deterministic test identity.
 */
export function runningPromptOptimizationCall(
  name: string,
  args: JsonObject,
): RunningToolCall {
  return {
    callId: 'prompt-optimization-call',
    name,
    argsRaw: JSON.stringify(args),
    turn: 1,
    step: 1,
    time: 0,
    callView: null,
    subCalls: [],
  }
}
