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

/** Materialized Candidate identity and lineage in one blind observation. */
export interface ObservationCandidateView {
  readonly id: string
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
  readonly selectionManifestHash?: string | undefined
  readonly status: string
  readonly attempt: number
  readonly metrics: readonly ObservationMetricView[]
  readonly evidenceRef?: string | undefined
  readonly reasonCode?: string | undefined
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
  readonly candidates: readonly ObservationCandidateView[]
  readonly evaluations: readonly ObservationEvaluationView[]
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

/** Frozen trusted identities shown for one Selection Evaluation. */
export interface ExperimentSelectionView {
  readonly checkpointHash: string
  readonly manifestHash: string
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
  readonly operation?: 'materialize_candidate' | 'screen_candidate' | 'evaluate_candidate' | 'recover' | undefined
  readonly hypothesisId?: string | undefined
  readonly candidateId?: string | undefined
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
  readonly selection?: ExperimentSelectionView | undefined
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
    const hypothesisId = text(item.hypothesis_id)
    const status = text(item.status)
    const generation = integer(item.generation)
    const prompt = object(item.prompt)
    const promptHash = text(prompt?.sha256)
    const artifactRef = text(prompt?.artifact_ref)
    return id === undefined || hypothesisId === undefined || status === undefined
      || generation === undefined || promptHash === undefined || artifactRef === undefined
      ? []
      : [{
        id,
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
      ...text(item.selection_manifest_sha256) === undefined
        ? {}
        : { selectionManifestHash: text(item.selection_manifest_sha256) },
      status,
      attempt,
      metrics: metricViews(item.aggregate_metrics),
      ...text(item.evidence_ref) === undefined ? {} : { evidenceRef: text(item.evidence_ref) },
      ...text(item.reason_code) === undefined ? {} : { reasonCode: text(item.reason_code) },
      budgets,
    }]
  })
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
    candidates: candidateViews(result?.frontier),
    evaluations: evaluationViews(result?.evaluations),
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

function experimentOperation(value: unknown): ExperimentToolViewModel['operation'] {
  return value === 'materialize_candidate' || value === 'screen_candidate'
    || value === 'evaluate_candidate' || value === 'recover'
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
  const selection = experimentSelectionView(result?.selection)
  const failed = failure(block)
  const previousRevision = integer(result?.previous_revision)
  const newRevision = integer(result?.new_revision)
  const parsedOperation = experimentOperation(result?.operation) ?? experimentOperation(args?.operation)
    ?? (toolName(block) === 'prompt_optimization_recover'
      ? 'recover'
      : undefined)
  const generation = integer(result?.generation)
  const promptArtifactRef = text(result?.prompt_artifact_ref)
  const promptHash = text(result?.prompt_sha256)
  const candidateId = text(result?.candidate_id) ?? text(args?.candidate_id)
  const evaluationRunId = text(result?.evaluation_run_id) ?? text(args?.evaluation_run_id)
  const evaluationScope = text(result?.evaluation_scope)
  const evaluationProfile = text(result?.evaluation_profile) ?? text(args?.evaluation_profile)
  const attempt = integer(result?.attempt)
  const materialized = parsedOperation === 'materialize_candidate'
    && text(result?.hypothesis_id) !== undefined
    && result?.status === 'materialized'
    && generation !== undefined
    && promptArtifactRef !== undefined
    && promptHash !== undefined
    && budget?.name === 'candidates'
    && budget.committed === 1
    && integer(budget.remaining) !== undefined
  const screenEvaluation = (parsedOperation === 'screen_candidate' || parsedOperation === 'recover')
    && evaluationRunId !== undefined
    && evaluationScope === 'screen'
    && evaluationProfile === 'static-v1'
    && attempt !== undefined
    && budgets.length > 0
    && budgets.every(item => item.name === 'episodes' && item.reserved === 1)
    && selection === undefined
  const selectionEvaluation = (parsedOperation === 'evaluate_candidate' || parsedOperation === 'recover')
    && evaluationRunId !== undefined
    && evaluationScope === 'selection'
    && evaluationProfile === 'selection-v1'
    && attempt !== undefined
    && budgets.length === 3
    && selection !== undefined
  const validResult = result !== undefined
    && text(result.study_id) !== undefined
    && parsedOperation !== undefined
    && candidateId !== undefined
    && previousRevision !== undefined
    && newRevision !== undefined
    && (materialized || screenEvaluation || selectionEvaluation)
  return {
    state: toolState(block),
    studyId: text(result?.study_id) ?? text(args?.study_id) ?? block.callId,
    expectedRevision: integer(args?.expected_revision),
    operation: parsedOperation,
    hypothesisId: text(result?.hypothesis_id) ?? text(args?.hypothesis_id),
    candidateId,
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
    selection,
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
