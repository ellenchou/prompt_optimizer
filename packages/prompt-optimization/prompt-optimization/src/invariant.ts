/** Prompt Optimization observation and commit relationship invariants. @module @deepseek-ai/dsh-prompt-optimization/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantFailure, InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type { CandidateAction, ControllerLeaseAction, EvaluationAction, EvaluationSettlement, HypothesisAction, Observation } from './types.ts'

const PACKAGE_NAME = '@deepseek-ai/dsh-prompt-optimization'

function hasExactEvaluationBudgetNames(
  scope: 'screen' | 'selection',
  names: readonly string[],
): boolean {
  const unique = new Set(names)
  return scope === 'screen'
    ? unique.size === 1 && unique.has('episodes')
    : unique.size === 3
      && unique.has('episodes')
      && unique.has('model_calls')
      && unique.has('selection_samples')
}

/** Cordis companion plugin name. */
export const name = 'prompt-optimization-invariant'
/** Services required before the companion can reserve package ownership. */
export const inject = ['invariants']

function validateObservation(observation: Observation, fail: InvariantFailure): void {
  if (!Number.isSafeInteger(observation.revision) || observation.revision < 1) {
    fail(`study ${JSON.stringify(observation.studyId)} revision must be a positive safe integer`)
  }
  if (observation.prompt.artifactRef !== `artifact:sha256:${observation.prompt.sha256}`
    || !observation.artifactRefs.includes(observation.prompt.artifactRef)) {
    fail(`study ${JSON.stringify(observation.studyId)} checkpoint Prompt identity is inconsistent`)
  }
  const hypothesisIds = new Set(observation.hypotheses.map(hypothesis => hypothesis.hypothesisId))
  const candidateIds = new Set<string>()
  for (const candidate of observation.frontier.candidates) {
    if (candidateIds.has(candidate.candidateId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats Candidate ${JSON.stringify(candidate.candidateId)}`)
    }
    candidateIds.add(candidate.candidateId)
    if (!hypothesisIds.has(candidate.hypothesisId)) {
      fail(`study ${JSON.stringify(observation.studyId)} Candidate ${JSON.stringify(candidate.candidateId)} references an unknown hypothesis`)
    }
    if (!Number.isSafeInteger(candidate.generation) || candidate.generation < 1) {
      fail(`study ${JSON.stringify(observation.studyId)} Candidate ${JSON.stringify(candidate.candidateId)} generation must be a positive safe integer`)
    }
    if (candidate.parentCandidateIds.includes(candidate.candidateId)) {
      fail(`study ${JSON.stringify(observation.studyId)} Candidate ${JSON.stringify(candidate.candidateId)} cannot parent itself`)
    }
    if (candidate.prompt.artifactRef !== `artifact:sha256:${candidate.prompt.sha256}`) {
      fail(`study ${JSON.stringify(observation.studyId)} Candidate ${JSON.stringify(candidate.candidateId)} Prompt identity is inconsistent`)
    }
    if (!observation.artifactRefs.includes(candidate.prompt.artifactRef)) {
      fail(`study ${JSON.stringify(observation.studyId)} Candidate ${JSON.stringify(candidate.candidateId)} Prompt Artifact is outside Study scope`)
    }
  }
  for (const candidate of observation.frontier.candidates) {
    for (const parent of candidate.parentCandidateIds) {
      if (!candidateIds.has(parent)) {
        fail(`study ${JSON.stringify(observation.studyId)} Candidate ${JSON.stringify(candidate.candidateId)} references an unknown parent`)
      }
    }
  }
  const evaluationRunIds = new Set<string>()
  let activeEvaluations = 0
  const reservedByBudget = new Map<string, number>()
  for (const evaluation of observation.evaluations) {
    if (evaluationRunIds.has(evaluation.evaluationRunId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)}`)
    }
    evaluationRunIds.add(evaluation.evaluationRunId)
    if (!candidateIds.has(evaluation.candidateId)) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} references an unknown Candidate`)
    }
    if (!Number.isSafeInteger(evaluation.attempt) || evaluation.attempt < 1) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} attempt must be a positive safe integer`)
    }
    if ((evaluation.evaluationScope === 'screen'
      && (evaluation.evaluationProfile !== 'static-v1' || evaluation.selectionManifestSha256 !== undefined))
      || (evaluation.evaluationScope === 'selection'
        && (evaluation.evaluationProfile !== 'selection-v1' || evaluation.selectionManifestSha256 === undefined))) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} scope is inconsistent`)
    }
    if (evaluation.budgets.length === 0
      || new Set(evaluation.budgets.map(budget => budget.name)).size !== evaluation.budgets.length
      || !hasExactEvaluationBudgetNames(
        evaluation.evaluationScope,
        evaluation.budgets.map(budget => budget.name),
      )) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} budgets are invalid`)
    }
    if (evaluation.status === 'prepared' || evaluation.status === 'running') activeEvaluations += 1
    if (evaluation.status === 'completed') {
      if (evaluation.aggregateMetrics === undefined || evaluation.evidenceRef === undefined
        || evaluation.reasonCode !== undefined
        || evaluation.budgets.some(budget => budget.status !== 'committed'
          || budget.committed !== budget.amount || budget.released !== 0 || budget.reserved !== 0)) {
        fail(`study ${JSON.stringify(observation.studyId)} completed Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} is inconsistent`)
      }
      if (!observation.artifactRefs.includes(evaluation.evidenceRef)) {
        fail(`study ${JSON.stringify(observation.studyId)} Evaluation evidence is outside Study scope`)
      }
    } else if (evaluation.status === 'killed' || evaluation.status === 'failed') {
      if (evaluation.aggregateMetrics !== undefined || evaluation.evidenceRef !== undefined
        || evaluation.reasonCode === undefined
        || evaluation.budgets.some(budget => budget.reserved !== 0
          || budget.committed + budget.released !== budget.amount
          || (budget.status === 'released'
            ? budget.committed !== 0 || budget.released !== budget.amount
            : budget.status === 'partially_committed'
              ? budget.committed === 0 || budget.released === 0
              : true))) {
        fail(`study ${JSON.stringify(observation.studyId)} terminal Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} is inconsistent`)
      }
    } else {
      if (evaluation.aggregateMetrics !== undefined || evaluation.evidenceRef !== undefined
        || evaluation.reasonCode !== undefined
        || evaluation.budgets.some(budget => budget.status !== 'reserved'
          || budget.released !== 0
          || budget.committed + budget.reserved !== budget.amount)) {
        fail(`study ${JSON.stringify(observation.studyId)} active Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} is inconsistent`)
      }
    }
    for (const budget of evaluation.budgets) {
      if (!Number.isSafeInteger(budget.amount) || budget.amount < 1) {
        fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} budget amount is invalid`)
      }
      if (![budget.committed, budget.released, budget.reserved].every(
        value => Number.isSafeInteger(value) && value >= 0,
      ) || budget.committed + budget.released + budget.reserved !== budget.amount) {
        fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} budget settlement is invalid`)
      }
      if (budget.status === 'reserved') {
        reservedByBudget.set(
          budget.name,
          (reservedByBudget.get(budget.name) ?? 0) + budget.reserved,
        )
      }
    }
  }
  if ((observation.state === 'job_running' && activeEvaluations !== 1)
    || (observation.state !== 'job_running' && activeEvaluations !== 0)) {
    fail(`study ${JSON.stringify(observation.studyId)} state does not match its active Evaluation Run count`)
  }
  const counterNames = new Set<string>()
  for (const counter of observation.budget.counters) {
    if (counterNames.has(counter.name)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats budget counter ${JSON.stringify(counter.name)}`)
    }
    counterNames.add(counter.name)
    if (counter.used + counter.reserved + counter.remaining !== counter.hardLimit) {
      fail(`study ${JSON.stringify(observation.studyId)} budget counter ${JSON.stringify(counter.name)} is inconsistent`)
    }
    if ((reservedByBudget.get(counter.name) ?? 0) !== counter.reserved) {
      fail(`study ${JSON.stringify(observation.studyId)} budget counter ${JSON.stringify(counter.name)} reservation total is inconsistent`)
    }
  }
  for (const name of reservedByBudget.keys()) {
    if (!counterNames.has(name)) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation reservation references unknown budget ${JSON.stringify(name)}`)
    }
  }
  const generation = observation.controller.leaseGeneration
  if (observation.controller.status === 'unbound') {
    if (generation !== undefined) {
      fail(`study ${JSON.stringify(observation.studyId)} unbound controller must omit its Lease generation`)
    }
  } else if (!Number.isSafeInteger(generation) || generation === undefined || generation < 1) {
    fail(`study ${JSON.stringify(observation.studyId)} bound controller must expose a positive safe Lease generation`)
  }
  for (const action of observation.allowedActions) {
    if (action.mode === 'execute' && action.kind === 'stop') {
      fail(`study ${JSON.stringify(observation.studyId)} grants unsupported execution authority to stop`)
    }
    if (action.mode === 'execute' && observation.controller.status !== 'owned') {
      fail(`study ${JSON.stringify(observation.studyId)} grants write execution without Controller Lease ownership`)
    }
    if (action.mode === 'execute' && action.kind === 'request_experiment') {
      const hasExperimentBudget = observation.budget.counters.some(
        counter => (counter.name === 'candidates' || counter.name === 'episodes') && counter.remaining >= 1,
      )
      if (!hasExperimentBudget) {
        fail(`study ${JSON.stringify(observation.studyId)} grants experiment execution without a remaining Candidate or episode budget`)
      }
    }
  }
  const protection: Readonly<Record<keyof Observation['protection'], boolean>> = observation.protection
  if (protection.rawExamplesIncluded
    || protection.perExampleOutputsIncluded
    || protection.protectedMetricsIncluded
    || protection.selectionInputsIncluded
    || protection.selectionOutputsIncluded) {
    fail(`study ${JSON.stringify(observation.studyId)} observation protection is not blind`)
  }
}

function validateRevisionTransition(
  subject: string,
  studyId: string,
  previousRevision: number,
  newRevision: number,
  fail: InvariantFailure,
): void {
  if (!Number.isSafeInteger(previousRevision) || previousRevision < 1) {
    fail(`study ${JSON.stringify(studyId)} ${subject} previous revision must be a positive safe integer`)
  }
  if (!Number.isSafeInteger(newRevision) || newRevision !== previousRevision + 1) {
    fail(`study ${JSON.stringify(studyId)} ${subject} must advance exactly one safe revision`)
  }
}

function validateHypothesisAction(action: HypothesisAction, fail: InvariantFailure): void {
  validateRevisionTransition(
    'hypothesis action',
    action.studyId,
    action.previousRevision,
    action.newRevision,
    fail,
  )
  if (action.actionId.length === 0 || action.hypothesisId.length === 0
    || action.controllerLeaseId.length === 0) {
    fail(`study ${JSON.stringify(action.studyId)} hypothesis action must record non-empty action, hypothesis, and Controller Lease identities`)
  }
  if (!Number.isSafeInteger(action.controllerLeaseGeneration) || action.controllerLeaseGeneration < 1) {
    fail(`study ${JSON.stringify(action.studyId)} hypothesis action must record a positive safe Controller Lease generation`)
  }
  if ((action.operation === 'propose' && action.status !== 'proposed')
    || (action.operation === 'revise' && action.status !== 'proposed' && action.status !== 'active')
    || (action.operation === 'retire' && action.status !== 'retired')) {
    fail(`study ${JSON.stringify(action.studyId)} hypothesis action status does not match its operation`)
  }
}

function validateCandidateAction(action: CandidateAction, fail: InvariantFailure): void {
  validateRevisionTransition(
    'Candidate action',
    action.studyId,
    action.previousRevision,
    action.newRevision,
    fail,
  )
  if (action.actionId.length === 0 || action.candidateId.length === 0
    || action.hypothesisId.length === 0 || action.controllerLeaseId.length === 0) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate action must record non-empty identities`)
  }
  if (!Number.isSafeInteger(action.generation) || action.generation < 1) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate generation must be a positive safe integer`)
  }
  if (!Number.isSafeInteger(action.controllerLeaseGeneration) || action.controllerLeaseGeneration < 1) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate action must record a positive safe Controller Lease generation`)
  }
  if (action.parentCandidateIds.includes(action.candidateId)) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate action cannot parent itself`)
  }
  if (action.promptArtifactRef !== `artifact:sha256:${action.promptSha256}`) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate action Prompt identity is inconsistent`)
  }
  if (!Number.isSafeInteger(action.budget.remaining) || action.budget.remaining < 0) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate action budget commit is invalid`)
  }
}

function validateEvaluationAction(action: EvaluationAction, fail: InvariantFailure): void {
  validateRevisionTransition(
    'Evaluation action',
    action.studyId,
    action.previousRevision,
    action.newRevision,
    fail,
  )
  if (action.actionId.length === 0 || action.evaluationRunId.length === 0
    || action.candidateId.length === 0 || action.controllerLeaseId.length === 0) {
    fail(`study ${JSON.stringify(action.studyId)} Evaluation action must record non-empty identities`)
  }
  if (!Number.isSafeInteger(action.attempt) || action.attempt < 1) {
    fail(`study ${JSON.stringify(action.studyId)} Evaluation attempt must be a positive safe integer`)
  }
  if (!Number.isSafeInteger(action.controllerLeaseGeneration) || action.controllerLeaseGeneration < 1) {
    fail(`study ${JSON.stringify(action.studyId)} Evaluation action must record a positive safe Controller Lease generation`)
  }
  if (action.status === 'running' && action.jobId === undefined) {
    fail(`study ${JSON.stringify(action.studyId)} running Evaluation action must record its Harness Job`)
  }
  if (action.status === 'prepared' && action.jobId !== undefined) {
    fail(`study ${JSON.stringify(action.studyId)} prepared Evaluation action must omit a Harness Job`)
  }
  const reservationAmounts = new Map(action.budgets.map(budget => [budget.name, budget.reserved]))
  const exactAmounts = action.evaluationScope === 'screen'
    ? reservationAmounts.get('episodes') === 1
    : action.selection !== undefined
      && reservationAmounts.get('episodes') === 1
      && reservationAmounts.get('model_calls') === 2 * action.selection.repeatCount
      && reservationAmounts.get('selection_samples') === 2 * action.selection.sampleCount * action.selection.repeatCount
  if (action.budgets.length === 0
    || new Set(action.budgets.map(budget => budget.name)).size !== action.budgets.length
    || !hasExactEvaluationBudgetNames(action.evaluationScope, action.budgets.map(budget => budget.name))
    || !exactAmounts
    || action.budgets.some(budget => !Number.isSafeInteger(budget.reserved)
      || budget.reserved < 1 || !Number.isSafeInteger(budget.remaining) || budget.remaining < 0)) {
    fail(`study ${JSON.stringify(action.studyId)} Evaluation reservations are invalid`)
  }
  if ((action.evaluationScope === 'screen'
    && (action.evaluationProfile !== 'static-v1' || action.selection !== undefined))
    || (action.evaluationScope === 'selection'
      && (action.evaluationProfile !== 'selection-v1' || action.selection === undefined))) {
    fail(`study ${JSON.stringify(action.studyId)} Evaluation action scope is inconsistent`)
  }
  if (action.selection !== undefined
    && (!Number.isSafeInteger(action.selection.evaluatorMaxTokens)
      || action.selection.evaluatorMaxTokens < 1
      || action.selection.checkpointArtifactRef !== `artifact:sha256:${action.selection.checkpointSha256}`
      || action.selection.candidateArtifactRef !== `artifact:sha256:${action.selection.candidateSha256}`
      || action.selection.manifestArtifactRef !== `artifact:sha256:${action.selection.manifestSha256}`)) {
    fail(`study ${JSON.stringify(action.studyId)} Selection evaluator identity is inconsistent`)
  }
}

function validateEvaluationSettlement(settlement: EvaluationSettlement, fail: InvariantFailure): void {
  validateRevisionTransition(
    'Evaluation settlement',
    settlement.studyId,
    settlement.previousRevision,
    settlement.newRevision,
    fail,
  )
  if (settlement.settlementId.length === 0 || settlement.evaluationRunId.length === 0
    || settlement.candidateId.length === 0) {
    fail(`study ${JSON.stringify(settlement.studyId)} Evaluation settlement must record non-empty identities`)
  }
  if (!Number.isSafeInteger(settlement.attempt) || settlement.attempt < 1) {
    fail(`study ${JSON.stringify(settlement.studyId)} Evaluation settlement attempt must be a positive safe integer`)
  }
  if (settlement.status === 'completed') {
    if (settlement.metrics === undefined || settlement.evidenceRef === undefined
      || settlement.reasonCode !== undefined
      || settlement.budgets.some(budget => budget.committed < 1 || budget.released !== 0)) {
      fail(`study ${JSON.stringify(settlement.studyId)} completed Evaluation settlement is inconsistent`)
    }
  } else if (settlement.metrics !== undefined || settlement.evidenceRef !== undefined
    || settlement.reasonCode === undefined
    || settlement.budgets.some(budget => budget.committed + budget.released < 1)) {
    fail(`study ${JSON.stringify(settlement.studyId)} unsuccessful Evaluation settlement is inconsistent`)
  }
  if (settlement.budgets.length === 0
    || new Set(settlement.budgets.map(budget => budget.name)).size !== settlement.budgets.length
    || !hasExactEvaluationBudgetNames(
      settlement.evaluationScope,
      settlement.budgets.map(budget => budget.name),
    )
    || settlement.budgets.some(budget => !Number.isSafeInteger(budget.remaining) || budget.remaining < 0)) {
    fail(`study ${JSON.stringify(settlement.studyId)} Evaluation settlement budgets are invalid`)
  }
  if ((settlement.evaluationScope === 'screen' && settlement.evaluationProfile !== 'static-v1')
    || (settlement.evaluationScope === 'selection' && settlement.evaluationProfile !== 'selection-v1')) {
    fail(`study ${JSON.stringify(settlement.studyId)} Evaluation settlement scope is inconsistent`)
  }
}

function validateControllerAction(action: ControllerLeaseAction, fail: InvariantFailure): void {
  validateRevisionTransition(
    'Controller Lease action',
    action.studyId,
    action.previousRevision,
    action.newRevision,
    fail,
  )
  if (action.actionId.length === 0 || action.leaseId.length === 0
    || action.harnessSessionId.length === 0 || action.goalId.length === 0) {
    fail(`study ${JSON.stringify(action.studyId)} Controller Lease action must record non-empty identities`)
  }
  if (!Number.isSafeInteger(action.leaseGeneration) || action.leaseGeneration < 1) {
    fail(`study ${JSON.stringify(action.studyId)} Controller Lease generation must be a positive safe integer`)
  }
  if ((action.operation === 'release' && action.status !== 'released')
    || (action.operation !== 'release' && action.status !== 'active')) {
    fail(`study ${JSON.stringify(action.studyId)} Controller Lease status does not match its operation`)
  }
}

/** Install checks over every successful observation and committed action event. */
const install: InvariantInstaller = (ctx: Context, fail: InvariantFailure) => {
  ctx.on('prompt-optimization/observed', (observation) => { validateObservation(observation, fail) })
  ctx.on('prompt-optimization/hypothesis-committed', (action) => { validateHypothesisAction(action, fail) })
  ctx.on('prompt-optimization/candidate-committed', (action) => { validateCandidateAction(action, fail) })
  ctx.on('prompt-optimization/evaluation-settled', (settlement) => {
    validateEvaluationSettlement(settlement, fail)
  })
  ctx.on('prompt-optimization/evaluation-started', ({ agent, action }) => {
    validateEvaluationAction(action, fail)
    const [recordedEvent, ...duplicateEvents] = agent.session.events.filter(
      event => event.type === 'prompt-optimization/evaluation-job'
        && event.data.actionId === action.actionId,
    )
    if (recordedEvent === undefined) {
      fail(`study ${JSON.stringify(action.studyId)} Evaluation start lacks its Session Event`)
      return
    }
    if (duplicateEvents.length > 0) {
      fail(`study ${JSON.stringify(action.studyId)} repeats Evaluation Session Event ${JSON.stringify(action.actionId)}`)
      return
    }
    const recorded = recordedEvent.data as SessionEvent<'prompt-optimization/evaluation-job'>['data']
    if (recorded.actionId !== action.actionId
      || recorded.studyId !== action.studyId
      || recorded.evaluationRunId !== action.evaluationRunId
      || recorded.candidateId !== action.candidateId
      || recorded.attempt !== action.attempt
      || recorded.jobId !== action.jobId
      || recorded.harnessSessionId !== agent.session.id
      || recorded.previousRevision !== action.previousRevision
      || recorded.newRevision !== action.newRevision) {
      fail(`study ${JSON.stringify(action.studyId)} Evaluation Session Event does not match the started action`)
    }
  })
  ctx.on('prompt-optimization/controller-lease-committed', ({ agent, action }) => {
    validateControllerAction(action, fail)
    if (agent.session.id !== action.harnessSessionId) {
      fail(`study ${JSON.stringify(action.studyId)} Controller Lease action targets a different Harness Session`)
    }
    const [recordedEvent, ...duplicateEvents] = agent.session.events.filter(
      event => event.type === 'prompt-optimization/controller-change'
        && event.data.actionId === action.actionId,
    )
    if (recordedEvent === undefined) {
      fail(`study ${JSON.stringify(action.studyId)} Controller Lease commit lacks its Session Event`)
      return
    }
    if (duplicateEvents.length > 0) {
      fail(`study ${JSON.stringify(action.studyId)} repeats Controller Lease Session Event ${JSON.stringify(action.actionId)}`)
      return
    }
    const recorded = recordedEvent.data as SessionEvent<'prompt-optimization/controller-change'>['data']
    if (recorded.actionId !== action.actionId
      || recorded.studyId !== action.studyId
      || recorded.operation !== action.operation
      || recorded.leaseId !== action.leaseId
      || recorded.leaseGeneration !== action.leaseGeneration
      || recorded.status !== action.status
      || recorded.harnessSessionId !== action.harnessSessionId
      || recorded.goalId !== action.goalId
      || recorded.previousRevision !== action.previousRevision
      || recorded.newRevision !== action.newRevision) {
      fail(`study ${JSON.stringify(action.studyId)} Controller Lease Session Event does not match the committed action`)
    }
  })
}

/**
 * Register this package's observation and commit invariants.
 * @param ctx - Cordis context carrying the invariant registry.
 * @returns the registration disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
