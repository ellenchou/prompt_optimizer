/** Prompt Optimization observation and commit relationship invariants. @module @deepseek-ai/dsh-prompt-optimization/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantFailure, InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import type {
  CandidateAction,
  CandidatePoolAction,
  CompletionCertificate,
  ControllerLeaseAction,
  ContinuationDirectiveAction,
  EpisodeAction,
  EvaluationAction,
  EvaluationSettlement,
  HypothesisAction,
  Observation,
} from './types.ts'

const PACKAGE_NAME = '@deepseek-ai/dsh-prompt-optimization'
const SHA256 = /^[0-9a-f]{64}$/
const REASON_CODE = /^[A-Z][A-Z0-9_]{0,63}$/

function isNonEmptyIdentity(value: string): boolean {
  return value.length > 0 && value === value.trim()
}


function isNonNegativeSafeInteger(value: number): boolean {
  return Number.isSafeInteger(value) && value >= 0
}

function compareCausalPriority(
  left: readonly [number, number, number, number, string],
  right: readonly [number, number, number, number, string],
): number {
  for (let index = 0; index < 4; index += 1) {
    const difference = Number(left[index]) - Number(right[index])
    if (difference !== 0) return difference
  }
  return left[4].localeCompare(right[4])
}

function isEvaluatorTemperature(value: number | undefined): boolean {
  return value === undefined || (Number.isFinite(value) && value >= 0 && value <= 2)
}

function validateCompletionCertificate(
  certificate: CompletionCertificate,
  fail: InvariantFailure,
): void {
  const commonInvalid = certificate.certificateId !== `completion-certificate-${certificate.certificateSha256}`
    || !SHA256.test(certificate.certificateSha256)
    || !Number.isSafeInteger(certificate.studyRevision)
    || certificate.studyRevision < 1
    || !isNonEmptyIdentity(certificate.studyId)
    || !isNonEmptyIdentity(certificate.goalId)
    || !SHA256.test(certificate.goalObjectiveSha256)
    || !SHA256.test(certificate.budgetAuditSha256)
    || !SHA256.test(certificate.artifactManifestSha256)
  const terminalState: string = certificate.terminalState
  const outcomeInvalid = certificate.outcome === 'promoted'
    ? terminalState !== 'completed'
      || !isNonEmptyIdentity(certificate.candidateId)
      || !isNonEmptyIdentity(certificate.evaluationRunId)
      || !SHA256.test(certificate.metricsSummarySha256)
      || !SHA256.test(certificate.protectedDecisionSha256)
    : terminalState !== 'exhausted'
      || !isNonEmptyIdentity(certificate.directiveId)
      || !isNonEmptyIdentity(certificate.episodeId)
      || !isNonEmptyIdentity(certificate.hypothesisId)
      || certificate.reasonCodes.length < 1
      || new Set(certificate.reasonCodes).size !== certificate.reasonCodes.length
      || certificate.reasonCodes.some(code => !REASON_CODE.test(code))
      || certificate.insufficientBudgetNames.length < 1
      || new Set(certificate.insufficientBudgetNames).size !== certificate.insufficientBudgetNames.length
      || certificate.insufficientBudgetNames.some(name => !isNonEmptyIdentity(name))
      || !SHA256.test(certificate.exhaustionSummarySha256)
  if (commonInvalid || outcomeInvalid) {
    fail(`study ${JSON.stringify(certificate.studyId)} completion certificate is invalid`)
  }
}

function hasExactEvaluationBudgetNames(
  scope: 'screen' | 'selection' | 'development' | 'protected',
  profile: EvaluationAction['evaluationProfile'],
  names: readonly string[],
): boolean {
  const unique = new Set(names)
  if (scope === 'screen') {
    return profile === 'static-v1'
      ? unique.size === 1 && unique.has('episodes')
      : unique.size === 3
        && unique.has('episodes')
        && unique.has('model_calls')
        && unique.has('screening_samples')
  }
  if (scope === 'selection' || scope === 'development') {
    return unique.size === 3
      && unique.has('episodes')
      && unique.has('model_calls')
      && unique.has(scope === 'development' ? 'development_samples' : 'selection_samples')
  }
  return unique.size === 3
    && unique.has('gate_requests')
    && unique.has('model_calls')
    && unique.has('protected_runs')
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
  const episodeIds = new Set<string>()
  const episodesById = new Map<string, Observation['candidatePool']['episodes'][number]>()
  for (const episode of observation.candidatePool.episodes) {
    if (episodeIds.has(episode.episodeId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats Episode ${JSON.stringify(episode.episodeId)}`)
    }
    episodeIds.add(episode.episodeId)
    episodesById.set(episode.episodeId, episode)
    if (!hypothesisIds.has(episode.hypothesisId)) {
      fail(`study ${JSON.stringify(observation.studyId)} Episode ${JSON.stringify(episode.episodeId)} references an unknown hypothesis`)
    }
    if (!Number.isSafeInteger(episode.candidateLimit)
      || episode.candidateLimit < 2 || episode.candidateLimit > 8
      || episode.candidateIds.length > episode.candidateLimit
      || new Set(episode.candidateIds).size !== episode.candidateIds.length) {
      fail(`study ${JSON.stringify(observation.studyId)} Episode ${JSON.stringify(episode.episodeId)} CandidatePool is invalid`)
    }
    if (!Number.isSafeInteger(episode.createdRevision) || episode.createdRevision < 1
      || (episode.closedRevision !== undefined
        && (!Number.isSafeInteger(episode.closedRevision)
          || episode.closedRevision < episode.createdRevision))) {
      fail(`study ${JSON.stringify(observation.studyId)} Episode ${JSON.stringify(episode.episodeId)} revisions are invalid`)
    }
    if (((episode.status === 'open' || episode.status === 'selection')
      && (episode.selectedCandidateId !== undefined || episode.closedRevision !== undefined))
      || (episode.status === 'finalist_selected'
        && (episode.selectedCandidateId === undefined || episode.closedRevision !== undefined))
      || (episode.status === 'closed' && episode.closedRevision === undefined)) {
      fail(`study ${JSON.stringify(observation.studyId)} Episode ${JSON.stringify(episode.episodeId)} lifecycle is inconsistent`)
    }
  }
  if (observation.candidatePool.episodes.filter(episode => episode.status !== 'closed').length > 1) {
    fail(`study ${JSON.stringify(observation.studyId)} has multiple non-terminal Episodes`)
  }
  const candidateIds = new Set<string>()
  const candidatesById = new Map<string, Observation['frontier']['candidates'][number]>()
  for (const candidate of observation.frontier.candidates) {
    if (candidateIds.has(candidate.candidateId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats Candidate ${JSON.stringify(candidate.candidateId)}`)
    }
    candidateIds.add(candidate.candidateId)
    candidatesById.set(candidate.candidateId, candidate)
    const episode = episodesById.get(candidate.episodeId)
    if (episode === undefined || !episode.candidateIds.includes(candidate.candidateId)) {
      fail(`study ${JSON.stringify(observation.studyId)} Candidate ${JSON.stringify(candidate.candidateId)} is outside its Episode CandidatePool`)
    }
    if (!Number.isSafeInteger(candidate.candidateOrdinal)
      || candidate.candidateOrdinal < 1 || candidate.candidateOrdinal > episode.candidateLimit) {
      fail(`study ${JSON.stringify(observation.studyId)} Candidate ${JSON.stringify(candidate.candidateId)} ordinal is invalid`)
    }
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
  for (const episode of observation.candidatePool.episodes) {
    for (const candidateId of episode.candidateIds) {
      const candidate = candidatesById.get(candidateId)
      if (candidate === undefined || candidate.episodeId !== episode.episodeId) {
        fail(`study ${JSON.stringify(observation.studyId)} Episode ${JSON.stringify(episode.episodeId)} references an inconsistent Candidate`)
      }
    }
    const selectedStatus = episode.selectedCandidateId === undefined
      ? undefined
      : candidatesById.get(episode.selectedCandidateId)?.status
    if (episode.selectedCandidateId !== undefined
      && (!episode.candidateIds.includes(episode.selectedCandidateId)
        || selectedStatus === undefined
        || !['finalist', 'ineligible', 'gate_ready', 'promoted', 'vetoed'].includes(selectedStatus))) {
      fail(`study ${JSON.stringify(observation.studyId)} Episode ${JSON.stringify(episode.episodeId)} finalist is inconsistent`)
    }
  }
  const rankingActionIds = new Set<string>()
  for (const ranking of observation.candidatePool.rankings) {
    const episode = episodesById.get(ranking.episodeId)
    if (rankingActionIds.has(ranking.actionId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats CandidatePool ranking ${JSON.stringify(ranking.actionId)}`)
    }
    rankingActionIds.add(ranking.actionId)
    if (episode === undefined) {
      fail(`study ${JSON.stringify(observation.studyId)} CandidatePool ranking references an unknown Episode`)
      continue
    }
    if (ranking.selectedCandidateIds.some(candidateId => !episode.candidateIds.includes(candidateId))) {
      fail(`study ${JSON.stringify(observation.studyId)} CandidatePool ranking references a Candidate outside its Episode`)
    }
    if (ranking.reportRef !== `artifact:sha256:${ranking.reportSha256}`
      || !observation.artifactRefs.includes(ranking.reportRef)) {
      fail(`study ${JSON.stringify(observation.studyId)} CandidatePool ranking report is outside Study scope`)
    }
    if (!Number.isSafeInteger(ranking.committedRevision)
      || ranking.committedRevision < episode.createdRevision
      || ranking.committedRevision > observation.revision) {
      fail(`study ${JSON.stringify(observation.studyId)} CandidatePool ranking revision is invalid`)
    }
    if (ranking.operation === 'select_candidates') {
      if (ranking.finalistCandidateId !== undefined
        || !((ranking.status === 'shortlisted' && ranking.selectedCandidateIds.length >= 2)
          || (ranking.status === 'closed' && ranking.selectedCandidateIds.length === 0))) {
        fail(`study ${JSON.stringify(observation.studyId)} Screen Top-K ranking is inconsistent`)
      }
    } else if (ranking.status === 'finalist_selected') {
      if (ranking.finalistCandidateId === undefined
        || !ranking.selectedCandidateIds.includes(ranking.finalistCandidateId)
        || episode.selectedCandidateId !== ranking.finalistCandidateId) {
        fail(`study ${JSON.stringify(observation.studyId)} Pareto finalist ranking is inconsistent`)
      }
    } else if (ranking.status !== 'closed'
      || ranking.finalistCandidateId !== undefined
      || ranking.selectedCandidateIds.length !== 0) {
      fail(`study ${JSON.stringify(observation.studyId)} closed Pareto ranking is inconsistent`)
    }
  }
  const evaluationRunIds = new Set<string>()
  const evaluationsById = new Map<string, Observation['evaluations'][number]>()
  let activeEvaluations = 0
  const reservedByBudget = new Map<string, number>()
  for (const evaluation of observation.evaluations) {
    if (evaluationRunIds.has(evaluation.evaluationRunId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)}`)
    }
    evaluationRunIds.add(evaluation.evaluationRunId)
    evaluationsById.set(evaluation.evaluationRunId, evaluation)
    if (!candidateIds.has(evaluation.candidateId)) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} references an unknown Candidate`)
    }
    if (!Number.isSafeInteger(evaluation.attempt) || evaluation.attempt < 1) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} attempt must be a positive safe integer`)
    }
    if ((evaluation.evaluationScope === 'screen'
      && ((evaluation.evaluationProfile === 'static-v1' && evaluation.screenManifestSha256 !== undefined)
        || (evaluation.evaluationProfile === 'opt-train-screen-v1' && evaluation.screenManifestSha256 === undefined)
        || !['static-v1', 'opt-train-screen-v1'].includes(evaluation.evaluationProfile)
        || evaluation.selectionManifestSha256 !== undefined
        || evaluation.devManifestSha256 !== undefined))
      || (evaluation.evaluationScope === 'selection'
        && (evaluation.evaluationProfile !== 'selection-v1'
          || evaluation.selectionManifestSha256 === undefined
          || evaluation.screenManifestSha256 !== undefined
          || evaluation.devManifestSha256 !== undefined))
      || (evaluation.evaluationScope === 'development'
        && (evaluation.evaluationProfile !== 'dev-v1'
          || evaluation.devManifestSha256 === undefined
          || evaluation.screenManifestSha256 !== undefined
          || evaluation.selectionManifestSha256 !== undefined))
      || (evaluation.evaluationScope === 'protected'
        && (evaluation.evaluationProfile !== 'protected-v1'
          || evaluation.screenManifestSha256 !== undefined
          || evaluation.selectionManifestSha256 !== undefined
          || evaluation.devManifestSha256 !== undefined))) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} scope is inconsistent`)
    }
    if (evaluation.budgets.length === 0
      || new Set(evaluation.budgets.map(budget => budget.name)).size !== evaluation.budgets.length
      || !hasExactEvaluationBudgetNames(
        evaluation.evaluationScope,
        evaluation.evaluationProfile,
        evaluation.budgets.map(budget => budget.name),
      )) {
      fail(`study ${JSON.stringify(observation.studyId)} Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} budgets are invalid`)
    }
    if (evaluation.status === 'prepared' || evaluation.status === 'running') activeEvaluations += 1
    if (evaluation.status === 'completed') {
      const protectedComplete = evaluation.evaluationScope === 'protected'
        && evaluation.aggregateMetrics === undefined
        && evaluation.evidenceRef === undefined
        && evaluation.gateDecision !== undefined
      const ordinaryComplete = evaluation.evaluationScope !== 'protected'
        && evaluation.aggregateMetrics !== undefined
        && evaluation.evidenceRef !== undefined
        && evaluation.gateDecision === undefined
      if ((!protectedComplete && !ordinaryComplete)
        || evaluation.reasonCode !== undefined
        || evaluation.budgets.some(budget => budget.status !== 'committed'
          || budget.committed !== budget.amount || budget.released !== 0 || budget.reserved !== 0)) {
        fail(`study ${JSON.stringify(observation.studyId)} completed Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} is inconsistent`)
      }
      if (evaluation.evidenceRef !== undefined && !observation.artifactRefs.includes(evaluation.evidenceRef)) {
        fail(`study ${JSON.stringify(observation.studyId)} Evaluation evidence is outside Study scope`)
      }
    } else if (evaluation.status === 'killed' || evaluation.status === 'failed') {
      if (evaluation.aggregateMetrics !== undefined || evaluation.evidenceRef !== undefined
        || evaluation.gateDecision !== undefined || evaluation.reasonCode === undefined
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
        || evaluation.gateDecision !== undefined || evaluation.reasonCode !== undefined
        || evaluation.budgets.some(budget => budget.status !== 'reserved'
          || budget.released !== 0
          || budget.committed + budget.reserved !== budget.amount)) {
        fail(`study ${JSON.stringify(observation.studyId)} active Evaluation Run ${JSON.stringify(evaluation.evaluationRunId)} is inconsistent`)
      }
    }
    if (evaluation.gateDecision !== undefined) {
      const decision = evaluation.gateDecision
      if (evaluation.evaluationScope !== 'protected'
        || evaluation.status !== 'completed'
        || !REASON_CODE.test(decision.reasonCode)
        || !SHA256.test(decision.decisionHash)
        || !Number.isSafeInteger(decision.repeatCount)
        || decision.repeatCount < 3
        || decision.repeatCount > 5
        || decision.promoted !== (decision.decision === 'pass')) {
        fail(`study ${JSON.stringify(observation.studyId)} protected Gate decision is inconsistent`)
      }
      const candidate = candidatesById.get(evaluation.candidateId)
      if ((decision.decision === 'pass' && candidate?.status !== 'promoted')
        || (decision.decision === 'veto' && candidate?.status !== 'vetoed')) {
        fail(`study ${JSON.stringify(observation.studyId)} protected Gate decision does not match its Candidate state`)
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
  const causalEvaluationIds = new Set<string>()
  for (const entry of observation.causalLedger) {
    const evaluation = evaluationsById.get(entry.evaluationRunId)
    const candidate = candidatesById.get(entry.candidateId)
    if (causalEvaluationIds.has(entry.evaluationRunId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats causal ledger Evaluation ${JSON.stringify(entry.evaluationRunId)}`)
    }
    causalEvaluationIds.add(entry.evaluationRunId)
    if (evaluation?.evaluationScope !== 'selection'
      || evaluation.status !== 'completed'
      || evaluation.candidateId !== entry.candidateId
      || candidate?.hypothesisId !== entry.hypothesisId) {
      fail(`study ${JSON.stringify(observation.studyId)} causal ledger references inconsistent opt_val evidence`)
    }
    const outcomeTotal = Object.values(entry.outcomeCounts).reduce((sum, count) => sum + count, 0)
    const reflection = entry.reflection
    const deltaValues = Object.values(reflection.deltaCombinedScoreBps)
    const reflectionCounts = reflection.transitionCounts
    const reflectionCountsMatch = reflectionCounts.fixedBadcase === entry.outcomeCounts.fixed_badcase
      && reflectionCounts.newRegression === entry.outcomeCounts.new_regression
      && reflectionCounts.persistentFailure === entry.outcomeCounts.persistent_failure
    const clusterById = new Map(entry.clusterOutcomes.map(cluster => [cluster.clusterId, cluster]))
    const prioritizedIds = new Set<string>()
    let previousPriority: readonly [number, number, number, number, string] | undefined
    let prioritizedInvalid = false
    for (const cluster of reflection.prioritizedFailingClusters) {
      const aggregate = clusterById.get(cluster.clusterId)
      const expectedNewRegressions = aggregate?.outcomeCounts.new_regression ?? 0
      const expectedPersistentFailures = aggregate?.outcomeCounts.persistent_failure ?? 0
      const expectedUnstable = aggregate?.outcomeCounts.unstable ?? 0
      const priority: readonly [number, number, number, number, string] = [
        -cluster.unresolvedCount,
        -cluster.newRegressionCount,
        -cluster.persistentFailureCount,
        -cluster.unstableCount,
        cluster.clusterId,
      ]
      if (prioritizedIds.has(cluster.clusterId)
        || ![
          cluster.unresolvedCount,
          cluster.newRegressionCount,
          cluster.persistentFailureCount,
          cluster.unstableCount,
        ].every(isNonNegativeSafeInteger)
        || cluster.unresolvedCount < 1
        || cluster.unresolvedCount !== cluster.newRegressionCount
          + cluster.persistentFailureCount + cluster.unstableCount
        || cluster.newRegressionCount !== expectedNewRegressions
        || cluster.persistentFailureCount !== expectedPersistentFailures
        || cluster.unstableCount !== expectedUnstable
        || (previousPriority !== undefined
          && compareCausalPriority(previousPriority, priority) > 0)) {
        prioritizedInvalid = true
      }
      prioritizedIds.add(cluster.clusterId)
      previousPriority = priority
    }
    if (!Number.isSafeInteger(entry.alignedSampleCount)
      || entry.alignedSampleCount < 1
      || outcomeTotal !== entry.alignedSampleCount
      || ![
        reflection.unclusteredFailureCount,
        reflection.parseFailureCount,
        reflectionCounts.fixedBadcase,
        reflectionCounts.newRegression,
        reflectionCounts.persistentFailure,
      ].every(isNonNegativeSafeInteger)
      || !Number.isSafeInteger(reflection.candidateHardValidityBps)
      || reflection.candidateHardValidityBps < 0
      || reflection.candidateHardValidityBps > 10_000
      || deltaValues.length !== 3
      || !deltaValues.every(value => Number.isSafeInteger(value) && value >= -10_000 && value <= 10_000)
      || !reflectionCountsMatch
      || prioritizedInvalid
      || !observation.artifactRefs.includes(entry.evidenceRef)
      || !Number.isSafeInteger(entry.committedRevision)
      || entry.committedRevision < 1
      || entry.committedRevision > observation.revision) {
      fail(`study ${JSON.stringify(observation.studyId)} causal ledger aggregate is inconsistent`)
    }
  }
  const finalistEvaluationIds = new Set<string>()
  const eligibleFinalistIds = new Set<string>()
  for (const decision of observation.finalistDecisions) {
    const evaluation = evaluationsById.get(decision.evaluationRunId)
    const episode = episodesById.get(decision.episodeId)
    const candidate = candidatesById.get(decision.candidateId)
    if (finalistEvaluationIds.has(decision.evaluationRunId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats finalist decision Evaluation ${JSON.stringify(decision.evaluationRunId)}`)
    }
    finalistEvaluationIds.add(decision.evaluationRunId)
    if (evaluation?.evaluationScope !== 'development'
      || evaluation.status !== 'completed'
      || evaluation.candidateId !== decision.candidateId
      || episode === undefined
      || candidate?.episodeId !== decision.episodeId
      || episode.selectedCandidateId !== decision.candidateId) {
      fail(`study ${JSON.stringify(observation.studyId)} finalist decision references inconsistent dev evidence`)
    }
    if (!REASON_CODE.test(decision.reasonCode)
      || decision.reasonCodes.some(reason => !REASON_CODE.test(reason))
      || !SHA256.test(decision.decisionHash)
      || decision.reportRef !== `artifact:sha256:${decision.decisionHash}`
      || !observation.artifactRefs.includes(decision.reportRef)
      || !Number.isSafeInteger(decision.committedRevision)
      || decision.committedRevision < 1
      || decision.committedRevision > observation.revision) {
      fail(`study ${JSON.stringify(observation.studyId)} finalist decision aggregate is inconsistent`)
    }
    if (decision.decision === 'eligible') eligibleFinalistIds.add(decision.candidateId)
    const expectedStatuses = decision.decision === 'eligible'
      ? ['gate_ready', 'promoted', 'vetoed']
      : ['ineligible']
    if (!expectedStatuses.includes(candidate.status)) {
      fail(`study ${JSON.stringify(observation.studyId)} finalist decision does not match its Candidate state`)
    }
  }
  const directiveIds = new Set<string>()
  const directedEpisodeIds = new Set<string>()
  for (const directive of observation.directives) {
    if (directiveIds.has(directive.directiveId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats continuation directive ${JSON.stringify(directive.directiveId)}`)
    }
    if (directedEpisodeIds.has(directive.episodeId)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats a continuation decision for Episode ${JSON.stringify(directive.episodeId)}`)
    }
    directiveIds.add(directive.directiveId)
    directedEpisodeIds.add(directive.episodeId)
    const episode = episodesById.get(directive.episodeId)
    if (episode === undefined || episode.hypothesisId !== directive.hypothesisId) {
      fail(`study ${JSON.stringify(observation.studyId)} continuation directive references an inconsistent Episode`)
    }
    if (directive.targetClusterIds.some(clusterId => !observation.failureClusters.some(cluster => cluster.clusterId === clusterId))
      || directive.evidenceRefs.some(ref => !observation.artifactRefs.includes(ref))
      || !Number.isSafeInteger(directive.committedRevision)
      || directive.committedRevision < 1
      || directive.committedRevision > observation.revision) {
      fail(`study ${JSON.stringify(observation.studyId)} continuation directive evidence is inconsistent`)
    }
    const expectedNextAction = directive.operation === 'continue'
      ? 'open_episode'
      : directive.operation === 'reframe_hypothesis'
        ? 'revise_hypothesis'
        : directive.operation === 'switch_domain'
          ? 'propose_hypothesis'
          : 'stop'
    if (directive.nextAction !== expectedNextAction
      || (directive.operation === 'mark_exhausted'
        ? directive.targetClusterIds.length !== 0
        : directive.targetClusterIds.length === 0)) {
      fail(`study ${JSON.stringify(observation.studyId)} continuation directive transition is inconsistent`)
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
    if (![counter.hardLimit, counter.used, counter.reserved, counter.remaining].every(
      value => Number.isSafeInteger(value) && value >= 0,
    ) || counter.used + counter.reserved + counter.remaining !== counter.hardLimit) {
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
  const gateReadyCandidates = observation.frontier.candidates.filter(candidate => candidate.status === 'gate_ready')
  const promotedCandidates = observation.frontier.candidates.filter(candidate => candidate.status === 'promoted')
  const activeProtectedEvaluations = observation.evaluations.filter(
    evaluation => evaluation.evaluationScope === 'protected'
      && (evaluation.status === 'prepared' || evaluation.status === 'running'),
  )
  if (observation.state === 'gate_ready' && gateReadyCandidates.length !== 1) {
    fail(`study ${JSON.stringify(observation.studyId)} gate-ready state requires exactly one finalist`)
  }
  if (gateReadyCandidates.some(candidate => !eligibleFinalistIds.has(candidate.candidateId))) {
    fail(`study ${JSON.stringify(observation.studyId)} gate-ready Candidate lacks an eligible dev finalist decision`)
  }
  if (activeProtectedEvaluations.length > 0
    && (gateReadyCandidates.length !== 1
      || gateReadyCandidates[0]?.candidateId !== activeProtectedEvaluations[0]?.candidateId)) {
    fail(`study ${JSON.stringify(observation.studyId)} active protected Evaluation does not match its sole finalist`)
  }
  if (gateReadyCandidates.length > 0
    && observation.state !== 'gate_ready'
    && activeProtectedEvaluations.length === 0) {
    fail(`study ${JSON.stringify(observation.studyId)} gate-ready Candidate is inconsistent with Study state`)
  }
  if (observation.promotion !== null) {
    const promoted = candidatesById.get(observation.promotion.candidateId)
    const evaluation = evaluationsById.get(observation.promotion.evaluationRunId)
    if (observation.state !== 'completed'
      || promotedCandidates.length !== 1
      || promoted?.status !== 'promoted'
      || observation.promotion.prompt.artifactRef !== `artifact:sha256:${observation.promotion.prompt.sha256}`
      || promoted.prompt.artifactRef !== observation.promotion.prompt.artifactRef
      || promoted.prompt.sha256 !== observation.promotion.prompt.sha256
      || evaluation?.candidateId !== observation.promotion.candidateId
      || evaluation.evaluationScope !== 'protected'
      || evaluation.evaluationProfile !== 'protected-v1'
      || evaluation.status !== 'completed'
      || evaluation.gateDecision?.decision !== 'pass'
      || !evaluation.gateDecision.promoted
      || evaluation.gateDecision.decisionHash !== observation.promotion.protectedDecisionHash
      || !SHA256.test(observation.promotion.protectedDecisionHash)
      || !Number.isSafeInteger(observation.promotion.promotedRevision)
      || observation.promotion.promotedRevision !== observation.revision) {
      fail(`study ${JSON.stringify(observation.studyId)} promotion is inconsistent`)
    }
    const certificate = observation.completionCertificate
    if (certificate?.outcome !== 'promoted') {
      fail(`study ${JSON.stringify(observation.studyId)} completed promotion certificate is missing`)
    } else {
      validateCompletionCertificate(certificate, fail)
      if (certificate.studyId !== observation.studyId
        || certificate.studyRevision !== observation.revision
        || certificate.candidateId !== observation.promotion.candidateId
        || certificate.evaluationRunId !== observation.promotion.evaluationRunId
        || certificate.protectedDecisionSha256 !== observation.promotion.protectedDecisionHash) {
        fail(`study ${JSON.stringify(observation.studyId)} completion certificate is inconsistent`)
      }
    }
  } else if (observation.state === 'completed' || promotedCandidates.length > 0
    || observation.evaluations.some(evaluation => evaluation.gateDecision?.decision === 'pass')) {
    fail(`study ${JSON.stringify(observation.studyId)} completed promotion is missing`)
  } else if (observation.state === 'exhausted') {
    const certificate = observation.completionCertificate
    if (certificate?.outcome !== 'exhausted') {
      fail(`study ${JSON.stringify(observation.studyId)} exhaustion certificate is missing`)
    } else {
      validateCompletionCertificate(certificate, fail)
      const directive = observation.directives.find(
        item => item.directiveId === certificate.directiveId,
      )
      if (certificate.studyId !== observation.studyId
        || certificate.studyRevision !== observation.revision
        || directive?.operation !== 'mark_exhausted'
        || directive.episodeId !== certificate.episodeId
        || directive.hypothesisId !== certificate.hypothesisId) {
        fail(`study ${JSON.stringify(observation.studyId)} exhaustion certificate is inconsistent`)
      }
    }
  } else if (observation.completionCertificate !== null) {
    fail(`study ${JSON.stringify(observation.studyId)} non-terminal Study carries a completion certificate`)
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
    if (action.mode === 'execute' && action.kind === 'complete_goal'
      && !['completed', 'exhausted'].includes(observation.state)) {
      fail(`study ${JSON.stringify(observation.studyId)} grants Goal completion before a terminal certificate`)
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
    if (action.mode === 'execute' && action.kind === 'request_gate') {
      const remaining = new Map(observation.budget.counters.map(counter => [counter.name, counter.remaining]))
      if (observation.state !== 'gate_ready'
        || gateReadyCandidates.length !== 1
        || (remaining.get('gate_requests') ?? 0) < 1
        || (remaining.get('model_calls') ?? 0) < 2
        || (remaining.get('protected_runs') ?? 0) < 1) {
        fail(`study ${JSON.stringify(observation.studyId)} grants Gate execution without a sole finalist and remaining protected budget`)
      }
    }
  }
  const protection: Readonly<Record<keyof Observation['protection'], boolean>> = observation.protection
  if (protection.rawExamplesIncluded
    || protection.perExampleOutputsIncluded
    || protection.protectedMetricsIncluded
    || protection.selectionInputsIncluded
    || protection.selectionOutputsIncluded
    || protection.protectedInputsIncluded
    || protection.protectedOutputsIncluded) {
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

function validateCandidatePoolAction(action: CandidatePoolAction, fail: InvariantFailure): void {
  validateRevisionTransition(
    'CandidatePool action',
    action.studyId,
    action.previousRevision,
    action.newRevision,
    fail,
  )
  if (action.actionId.length === 0 || action.episodeId.length === 0
    || action.controllerLeaseId.length === 0 || action.selectedCandidateIds.length > 3
    || new Set(action.selectedCandidateIds).size !== action.selectedCandidateIds.length) {
    fail(`study ${JSON.stringify(action.studyId)} CandidatePool action identities are inconsistent`)
  }
  if (!Number.isSafeInteger(action.controllerLeaseGeneration)
    || action.controllerLeaseGeneration < 1
    || action.reportRef !== `artifact:sha256:${action.reportSha256}`) {
    fail(`study ${JSON.stringify(action.studyId)} CandidatePool action metadata is inconsistent`)
  }
  if (action.operation === 'select_candidates') {
    if (action.finalistCandidateId !== undefined
      || !((action.status === 'shortlisted' && action.selectedCandidateIds.length >= 2)
        || (action.status === 'closed' && action.selectedCandidateIds.length === 0))) {
      fail(`study ${JSON.stringify(action.studyId)} Screen shortlist action is inconsistent`)
    }
  } else if (action.status === 'finalist_selected') {
    if (action.finalistCandidateId === undefined
      || !action.selectedCandidateIds.includes(action.finalistCandidateId)) {
      fail(`study ${JSON.stringify(action.studyId)} Pareto finalist action is inconsistent`)
    }
  } else if (action.status !== 'closed' || action.finalistCandidateId !== undefined
    || action.selectedCandidateIds.length !== 0) {
    fail(`study ${JSON.stringify(action.studyId)} closed Pareto action is inconsistent`)
  }
}

function validateDirectiveAction(
  action: ContinuationDirectiveAction,
  fail: InvariantFailure,
): void {
  validateRevisionTransition(
    'Continuation directive action',
    action.studyId,
    action.previousRevision,
    action.newRevision,
    fail,
  )
  if (action.actionId.length === 0 || action.directiveId.length === 0
    || action.episodeId.length === 0 || action.hypothesisId.length === 0
    || action.controllerLeaseId.length === 0
    || !Number.isSafeInteger(action.controllerLeaseGeneration)
    || action.controllerLeaseGeneration < 1
    || action.evidenceRefs.length < 1
    || action.evidenceRefs.length > 8
    || new Set(action.evidenceRefs).size !== action.evidenceRefs.length
    || action.targetClusterIds.length > 8
    || new Set(action.targetClusterIds).size !== action.targetClusterIds.length) {
    fail(`study ${JSON.stringify(action.studyId)} continuation directive action metadata is inconsistent`)
  }
  const expectedNextAction = action.operation === 'continue'
    ? 'open_episode'
    : action.operation === 'reframe_hypothesis'
      ? 'revise_hypothesis'
      : action.operation === 'switch_domain'
        ? 'propose_hypothesis'
        : 'stop'
  const expectedState = action.operation === 'mark_exhausted' ? 'exhausted' : 'exploring'
  if (action.nextAction !== expectedNextAction
    || action.studyState !== expectedState
    || (action.operation === 'mark_exhausted'
      ? action.targetClusterIds.length !== 0 || action.completionCertificate === undefined
      : action.targetClusterIds.length === 0 || action.completionCertificate !== undefined)) {
    fail(`study ${JSON.stringify(action.studyId)} continuation directive action transition is inconsistent`)
  }
  if (action.completionCertificate !== undefined) {
    validateCompletionCertificate(action.completionCertificate, fail)
    if (action.completionCertificate.studyId !== action.studyId
      || action.completionCertificate.studyRevision !== action.newRevision
      || action.completionCertificate.directiveId !== action.directiveId
      || action.completionCertificate.episodeId !== action.episodeId
      || action.completionCertificate.hypothesisId !== action.hypothesisId) {
      fail(`study ${JSON.stringify(action.studyId)} exhaustion directive certificate is inconsistent`)
    }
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
  if (action.actionId.length === 0 || action.candidateId.length === 0 || action.episodeId.length === 0
    || action.hypothesisId.length === 0 || action.controllerLeaseId.length === 0) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate action must record non-empty identities`)
  }
  if (!Number.isSafeInteger(action.generation) || action.generation < 1) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate generation must be a positive safe integer`)
  }
  if (!Number.isSafeInteger(action.candidateOrdinal)
    || action.candidateOrdinal < 1 || action.candidateOrdinal > 8) {
    fail(`study ${JSON.stringify(action.studyId)} Candidate ordinal must be between 1 and 8`)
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

function validateEpisodeAction(action: EpisodeAction, fail: InvariantFailure): void {
  validateRevisionTransition(
    'Episode action',
    action.studyId,
    action.previousRevision,
    action.newRevision,
    fail,
  )
  if (action.actionId.length === 0 || action.episodeId.length === 0
    || action.hypothesisId.length === 0 || action.controllerLeaseId.length === 0) {
    fail(`study ${JSON.stringify(action.studyId)} Episode action must record non-empty identities`)
  }
  if (!Number.isSafeInteger(action.candidateLimit)
    || action.candidateLimit < 2 || action.candidateLimit > 8) {
    fail(`study ${JSON.stringify(action.studyId)} Episode action is inconsistent`)
  }
  if (!Number.isSafeInteger(action.controllerLeaseGeneration) || action.controllerLeaseGeneration < 1) {
    fail(`study ${JSON.stringify(action.studyId)} Episode action must record a positive safe Controller Lease generation`)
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
  if (action.status !== 'running' || action.jobId === undefined || action.jobId.length === 0) {
    fail(`study ${JSON.stringify(action.studyId)} started Evaluation action must be running with its Harness Job`)
  }
  const reservationAmounts = new Map(action.budgets.map(budget => [budget.name, budget.reserved]))
  const exactAmounts = action.evaluationScope === 'screen'
    ? action.evaluationProfile === 'static-v1'
      ? reservationAmounts.get('episodes') === 1
      : action.evaluationProfile === 'opt-train-screen-v1'
        && action.screen !== undefined
        && reservationAmounts.get('episodes') === 1
        && reservationAmounts.get('model_calls') === 2 * action.screen.repeatCount
        && reservationAmounts.get('screening_samples')
          === 2 * action.screen.sampleCount * action.screen.repeatCount
    : action.evaluationScope === 'selection'
      ? action.selection !== undefined
        && reservationAmounts.get('episodes') === 1
        && reservationAmounts.get('model_calls') === 2 * action.selection.repeatCount
        && reservationAmounts.get('selection_samples') === 2 * action.selection.sampleCount * action.selection.repeatCount
      : action.evaluationScope === 'development'
        ? action.development !== undefined
          && reservationAmounts.get('episodes') === 1
          && reservationAmounts.get('model_calls') === 2 * action.development.repeatCount
          && reservationAmounts.get('development_samples')
            === 2 * action.development.sampleCount * action.development.repeatCount
        : action.protected !== undefined
        && reservationAmounts.get('gate_requests') === 1
        && reservationAmounts.get('protected_runs') === 1
        && reservationAmounts.get('model_calls') === 2 * action.protected.repeatCount
  if (action.budgets.length === 0
    || new Set(action.budgets.map(budget => budget.name)).size !== action.budgets.length
    || !hasExactEvaluationBudgetNames(
      action.evaluationScope,
      action.evaluationProfile,
      action.budgets.map(budget => budget.name),
    )
    || !exactAmounts
    || action.budgets.some(budget => !Number.isSafeInteger(budget.reserved)
      || budget.reserved < 1 || !Number.isSafeInteger(budget.remaining) || budget.remaining < 0)) {
    fail(`study ${JSON.stringify(action.studyId)} Evaluation reservations are invalid`)
  }
  if ((action.evaluationScope === 'screen'
    && ((action.evaluationProfile === 'static-v1' && action.screen !== undefined)
      || (action.evaluationProfile === 'opt-train-screen-v1' && action.screen === undefined)
      || !['static-v1', 'opt-train-screen-v1'].includes(action.evaluationProfile)
      || action.selection !== undefined || action.development !== undefined
      || action.protected !== undefined))
    || (action.evaluationScope === 'selection'
      && (action.evaluationProfile !== 'selection-v1' || action.screen !== undefined
        || action.selection === undefined || action.development !== undefined
        || action.protected !== undefined))
    || (action.evaluationScope === 'development'
      && (action.evaluationProfile !== 'dev-v1' || action.screen !== undefined
        || action.selection !== undefined || action.development === undefined
        || action.protected !== undefined))
    || (action.evaluationScope === 'protected'
      && (action.evaluationProfile !== 'protected-v1' || action.screen !== undefined
        || action.selection !== undefined || action.development !== undefined
        || action.protected === undefined))) {
    fail(`study ${JSON.stringify(action.studyId)} Evaluation action scope is inconsistent`)
  }
  if (action.operation !== 'recover'
    && ((action.evaluationScope === 'screen' && action.operation !== 'screen_candidate')
      || (action.evaluationScope === 'selection' && action.operation !== 'evaluate_candidate')
      || (action.evaluationScope === 'development' && action.operation !== 'evaluate_finalist')
      || (action.evaluationScope === 'protected' && action.operation !== 'request_gate'))) {
    fail(`study ${JSON.stringify(action.studyId)} Evaluation action operation is inconsistent with its scope`)
  }
  if (action.screen !== undefined
    && (!Number.isSafeInteger(action.screen.sampleCount)
      || action.screen.sampleCount < 1
      || action.screen.repeatCount !== 1
      || !Number.isSafeInteger(action.screen.evaluatorMaxTokens)
      || action.screen.evaluatorMaxTokens < 1
      || !isEvaluatorTemperature(action.screen.evaluatorTemperature)
      || !isNonEmptyIdentity(action.screen.evaluatorProvider)
      || !isNonEmptyIdentity(action.screen.evaluatorModel)
      || (action.screen.evaluatorReasoningEffort !== undefined
        && !isNonEmptyIdentity(action.screen.evaluatorReasoningEffort))
      || action.screen.checkpointArtifactRef !== `artifact:sha256:${action.screen.checkpointSha256}`
      || action.screen.candidateArtifactRef !== `artifact:sha256:${action.screen.candidateSha256}`
      || action.screen.manifestArtifactRef !== `artifact:sha256:${action.screen.manifestSha256}`)) {
    fail(`study ${JSON.stringify(action.studyId)} Screen evaluator identity is inconsistent`)
  }
  if (action.selection !== undefined
    && (!Number.isSafeInteger(action.selection.sampleCount)
      || action.selection.sampleCount < 1
      || !Number.isSafeInteger(action.selection.repeatCount)
      || action.selection.repeatCount < 3
      || action.selection.repeatCount > 5
      || !Number.isSafeInteger(action.selection.evaluatorMaxTokens)
      || action.selection.evaluatorMaxTokens < 1
      || !isEvaluatorTemperature(action.selection.evaluatorTemperature)
      || !isNonEmptyIdentity(action.selection.evaluatorProvider)
      || !isNonEmptyIdentity(action.selection.evaluatorModel)
      || (action.selection.evaluatorReasoningEffort !== undefined
        && !isNonEmptyIdentity(action.selection.evaluatorReasoningEffort))
      || action.selection.checkpointArtifactRef !== `artifact:sha256:${action.selection.checkpointSha256}`
      || action.selection.candidateArtifactRef !== `artifact:sha256:${action.selection.candidateSha256}`
      || action.selection.manifestArtifactRef !== `artifact:sha256:${action.selection.manifestSha256}`)) {
    fail(`study ${JSON.stringify(action.studyId)} Selection evaluator identity is inconsistent`)
  }
  if (action.development !== undefined
    && (!Number.isSafeInteger(action.development.sampleCount)
      || action.development.sampleCount < 1
      || !Number.isSafeInteger(action.development.repeatCount)
      || action.development.repeatCount < 3
      || action.development.repeatCount > 5
      || !Number.isSafeInteger(action.development.evaluatorMaxTokens)
      || action.development.evaluatorMaxTokens < 1
      || !isEvaluatorTemperature(action.development.evaluatorTemperature)
      || !isNonEmptyIdentity(action.development.evaluatorProvider)
      || !isNonEmptyIdentity(action.development.evaluatorModel)
      || (action.development.evaluatorReasoningEffort !== undefined
        && !isNonEmptyIdentity(action.development.evaluatorReasoningEffort))
      || action.development.checkpointArtifactRef !== `artifact:sha256:${action.development.checkpointSha256}`
      || action.development.candidateArtifactRef !== `artifact:sha256:${action.development.candidateSha256}`
      || action.development.manifestArtifactRef !== `artifact:sha256:${action.development.manifestSha256}`)) {
    fail(`study ${JSON.stringify(action.studyId)} dev evaluator identity is inconsistent`)
  }
  if (action.protected !== undefined
    && (!Number.isSafeInteger(action.protected.sampleCount)
      || action.protected.sampleCount < 1
      || !Number.isSafeInteger(action.protected.repeatCount)
      || action.protected.repeatCount < 3
      || action.protected.repeatCount > 5
      || !Number.isSafeInteger(action.protected.evaluatorMaxTokens)
      || action.protected.evaluatorMaxTokens < 1
      || !isEvaluatorTemperature(action.protected.evaluatorTemperature)
      || !isNonEmptyIdentity(action.protected.evaluatorProvider)
      || !isNonEmptyIdentity(action.protected.evaluatorModel)
      || (action.protected.evaluatorReasoningEffort !== undefined
        && !isNonEmptyIdentity(action.protected.evaluatorReasoningEffort)))) {
    fail(`study ${JSON.stringify(action.studyId)} protected evaluator metadata is inconsistent`)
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
    const protectedComplete = settlement.evaluationScope === 'protected'
      && settlement.metrics === undefined
      && settlement.evidenceRef === undefined
      && settlement.gateDecision !== undefined
    const ordinaryComplete = settlement.evaluationScope !== 'protected'
      && settlement.metrics !== undefined
      && settlement.evidenceRef !== undefined
      && settlement.gateDecision === undefined
    if ((!protectedComplete && !ordinaryComplete)
      || settlement.reasonCode !== undefined
      || settlement.budgets.some(budget => budget.committed < 1 || budget.released !== 0)) {
      fail(`study ${JSON.stringify(settlement.studyId)} completed Evaluation settlement is inconsistent`)
    }
  } else if (settlement.metrics !== undefined || settlement.evidenceRef !== undefined
    || settlement.gateDecision !== undefined || settlement.reasonCode === undefined
    || settlement.budgets.some(budget => budget.committed + budget.released < 1)) {
    fail(`study ${JSON.stringify(settlement.studyId)} unsuccessful Evaluation settlement is inconsistent`)
  }
  if (settlement.budgets.length === 0
    || new Set(settlement.budgets.map(budget => budget.name)).size !== settlement.budgets.length
    || !hasExactEvaluationBudgetNames(
      settlement.evaluationScope,
      settlement.evaluationProfile,
      settlement.budgets.map(budget => budget.name),
    )
    || settlement.budgets.some(budget => ![budget.committed, budget.released, budget.remaining].every(
      value => Number.isSafeInteger(value) && value >= 0,
    ))) {
    fail(`study ${JSON.stringify(settlement.studyId)} Evaluation settlement budgets are invalid`)
  }
  if ((settlement.evaluationScope === 'screen'
    && settlement.evaluationProfile !== 'static-v1'
    && settlement.evaluationProfile !== 'opt-train-screen-v1')
    || (settlement.evaluationScope === 'selection' && settlement.evaluationProfile !== 'selection-v1')
    || (settlement.evaluationScope === 'development' && settlement.evaluationProfile !== 'dev-v1')
    || (settlement.evaluationScope === 'protected' && settlement.evaluationProfile !== 'protected-v1')) {
    fail(`study ${JSON.stringify(settlement.studyId)} Evaluation settlement scope is inconsistent`)
  }
  if (settlement.gateDecision !== undefined
    && (!REASON_CODE.test(settlement.gateDecision.reasonCode)
      || !SHA256.test(settlement.gateDecision.decisionHash)
      || !Number.isSafeInteger(settlement.gateDecision.repeatCount)
      || settlement.gateDecision.repeatCount < 3
      || settlement.gateDecision.repeatCount > 5
      || settlement.gateDecision.promoted !== (settlement.gateDecision.decision === 'pass'))) {
    fail(`study ${JSON.stringify(settlement.studyId)} protected Gate settlement is inconsistent`)
  }
  const certificate = settlement.completionCertificate
  if (settlement.gateDecision?.decision === 'pass') {
    if (certificate === undefined) {
      fail(`study ${JSON.stringify(settlement.studyId)} protected pass settlement lacks its completion certificate`)
    } else {
      validateCompletionCertificate(certificate, fail)
      if (certificate.studyId !== settlement.studyId
        || certificate.studyRevision !== settlement.newRevision
        || certificate.candidateId !== settlement.candidateId
        || certificate.evaluationRunId !== settlement.evaluationRunId
        || certificate.protectedDecisionSha256 !== settlement.gateDecision.decisionHash) {
        fail(`study ${JSON.stringify(settlement.studyId)} protected pass certificate is inconsistent`)
      }
    }
  } else if (certificate !== undefined) {
    fail(`study ${JSON.stringify(settlement.studyId)} non-passing settlement cannot carry a completion certificate`)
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
  ctx.on('prompt-optimization/episode-committed', (action) => { validateEpisodeAction(action, fail) })
  ctx.on('prompt-optimization/candidate-committed', (action) => { validateCandidateAction(action, fail) })
  ctx.on('prompt-optimization/candidate-pool-committed', (action) => { validateCandidatePoolAction(action, fail) })
  ctx.on('prompt-optimization/directive-committed', (action) => { validateDirectiveAction(action, fail) })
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
