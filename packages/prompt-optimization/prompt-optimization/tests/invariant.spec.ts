import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { GoalId } from '@deepseek-ai/dsh-goal'
import { JobId } from '@deepseek-ai/dsh-jobs'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  CandidatePoolActionId,
  CompletionCertificateId,
  EpisodeId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  DirectiveActionId,
  DirectiveId,
  EvaluationActionId,
  EvaluatorBackendId,
  EvaluationRunId,
  EvaluationSettlementId,
  HypothesisActionId,
  HypothesisId,
  PromptOptimizationService,
  StudyId,
  type CandidateAction,
  type CandidatePoolAction,
  type ControllerLeaseAction,
  type ContinuationDirectiveAction,
  type EpisodeAction,
  type EvaluationAction,
  type EvaluationSettlement,
  type ExhaustionCompletionCertificate,
  type HypothesisAction,
  type Observation,
} from '@deepseek-ai/dsh-prompt-optimization'
import * as PromptOptimizationInvariant from '@deepseek-ai/dsh-prompt-optimization/invariant'
import { Session, SessionId } from '@deepseek-ai/dsh-session'

const SESSION_ID = SessionId('session-owner')
const GOAL_ID = GoalId('goal-owner')
const LEASE_ID = ControllerLeaseId(`controller-lease-${'c'.repeat(64)}`)
const EPISODE_ID = EpisodeId(`episode-${'1'.repeat(64)}`)
const CANDIDATE_ID = CandidateId(`candidate-${'e'.repeat(64)}`)
const PROMPT_SHA256 = 'f'.repeat(64)
const PROMPT_ARTIFACT = ArtifactRef(`artifact:sha256:${PROMPT_SHA256}`)
const CHECKPOINT_SHA256 = 'a'.repeat(64)
const CHECKPOINT_ARTIFACT = ArtifactRef(`artifact:sha256:${CHECKPOINT_SHA256}`)
const CAUSAL_REFLECTION = {
  schemaVersion: 1 as const,
  prioritizedFailingClusters: [],
  unclusteredFailureCount: 0,
  parseFailureCount: 0,
  candidateHardValidityBps: 10_000,
  deltaCombinedScoreBps: { overall: 500, target: 1_000, guard: 0 },
  transitionCounts: { fixedBadcase: 1, newRegression: 0, persistentFailure: 0 },
}

const VALID: Observation = {
  schemaVersion: 12,
  studyId: StudyId('segmentation-v1'),
  revision: 3,
  state: 'exploring',
  objective: 'Improve segmentation precision.',
  prompt: { sha256: CHECKPOINT_SHA256, artifactRef: CHECKPOINT_ARTIFACT },
  aggregateMetrics: [{ name: 'score_bps', value: 8340 }],
  failureClusters: [],
  hypotheses: [{
    hypothesisId: HypothesisId('hypothesis-1'),
    status: 'active',
    statement: 'Explicit suffix counterexamples may reduce over-segmentation.',
    falsificationCondition: 'Reject if the cluster score does not improve by 50 bps.',
    targetClusterIds: ['cluster-model-suffix'],
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
  }],
  candidatePool: { episodes: [{
    episodeId: EPISODE_ID,
    hypothesisId: HypothesisId('hypothesis-1'),
    status: 'open',
    candidateLimit: 3,
    candidateIds: [CANDIDATE_ID],
    createdRevision: 3,
  }], rankings: [] },
  frontier: {
    candidates: [{
      candidateId: CANDIDATE_ID,
      episodeId: EPISODE_ID,
      candidateOrdinal: 1,
      hypothesisId: HypothesisId('hypothesis-1'),
      status: 'materialized',
      generation: 1,
      parentCandidateIds: [],
      prompt: { sha256: PROMPT_SHA256, artifactRef: PROMPT_ARTIFACT },
    }],
  },
  evaluations: [],
  causalLedger: [],
  finalistDecisions: [],
  directives: [],
  promotion: null,
  completionCertificate: null,
  budget: { counters: [
    { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
    { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
  ] },
  controller: { status: 'owned', leaseGeneration: 1 },
  allowedActions: [
    { kind: 'propose_hypothesis', mode: 'execute', reason: 'The active Goal owns the Controller Lease.' },
    { kind: 'request_experiment', mode: 'execute', reason: 'Materialize one Candidate.' },
  ],
  artifactRefs: [CHECKPOINT_ARTIFACT, PROMPT_ARTIFACT],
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

const ACTION: HypothesisAction = {
  schemaVersion: 1,
  actionId: HypothesisActionId(`hypothesis-action-${'a'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  hypothesisId: HypothesisId('hypothesis-2'),
  operation: 'propose',
  status: 'proposed',
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 3,
  newRevision: 4,
}

const CANDIDATE_ACTION: CandidateAction = {
  schemaVersion: 1,
  actionId: CandidateActionId(`candidate-action-${'d'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  operation: 'materialize_candidate',
  candidateId: CANDIDATE_ID,
  episodeId: EPISODE_ID,
  candidateOrdinal: 1,
  hypothesisId: HypothesisId('hypothesis-1'),
  status: 'materialized',
  generation: 1,
  parentCandidateIds: [],
  promptArtifactRef: PROMPT_ARTIFACT,
  promptSha256: PROMPT_SHA256,
  budget: { name: 'candidates', committed: 1, remaining: 24 },
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 4,
  newRevision: 5,
}

const EPISODE_ACTION: EpisodeAction = {
  schemaVersion: 1,
  actionId: `episode-action-${'1'.repeat(64)}` as EpisodeAction['actionId'],
  studyId: StudyId('segmentation-v1'),
  operation: 'open_episode',
  episodeId: EPISODE_ID,
  hypothesisId: HypothesisId('hypothesis-1'),
  status: 'open',
  candidateLimit: 3,
  candidateCount: 0,
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 4,
  newRevision: 5,
}

const CLOSED_SHORTLIST_ACTION: CandidatePoolAction = {
  schemaVersion: 1,
  actionId: CandidatePoolActionId(`candidate-pool-action-${'6'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  operation: 'select_candidates',
  episodeId: EPISODE_ID,
  status: 'closed',
  selectedCandidateIds: [],
  reportRef: ArtifactRef(`artifact:sha256:${'6'.repeat(64)}`),
  reportSha256: '6'.repeat(64),
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 8,
  newRevision: 9,
}

const EVALUATION_RUN_ID = EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`)
const EVALUATION_ACTION: EvaluationAction = {
  schemaVersion: 1,
  actionId: EvaluationActionId(`evaluation-action-${'2'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  operation: 'screen_candidate',
  evaluationRunId: EVALUATION_RUN_ID,
  candidateId: CANDIDATE_ID,
  evaluationScope: 'screen',
  evaluationProfile: 'static-v1',
  status: 'running',
  attempt: 1,
  jobId: JobId('prompt-optimization-evaluation-1'),
  budgets: [{ name: 'episodes', reserved: 1, remaining: 5 }],
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 5,
  newRevision: 6,
}
const EVALUATION_SETTLEMENT: EvaluationSettlement = {
  schemaVersion: 1,
  settlementId: EvaluationSettlementId(`evaluation-settlement-${'3'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  evaluationRunId: EVALUATION_RUN_ID,
  candidateId: CANDIDATE_ID,
  evaluationScope: 'screen',
  evaluationProfile: 'static-v1',
  status: 'completed',
  attempt: 1,
  metrics: [{ name: 'static_screen_pass_bps', value: 10_000 }],
  evidenceRef: ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`),
  budgets: [{ name: 'episodes', committed: 1, released: 0, remaining: 5 }],
  previousRevision: 6,
  newRevision: 7,
}

const PROTECTED_EVALUATION_RUN_ID = EvaluationRunId(`evaluation-run-${'6'.repeat(64)}`)
const PROTECTED_DECISION_HASH = '7'.repeat(64)
const PROTECTED_ACTION: EvaluationAction = {
  ...EVALUATION_ACTION,
  actionId: EvaluationActionId(`evaluation-action-${'8'.repeat(64)}`),
  operation: 'request_gate',
  evaluationRunId: PROTECTED_EVALUATION_RUN_ID,
  evaluationScope: 'protected',
  evaluationProfile: 'protected-v1',
  budgets: [
    { name: 'gate_requests', reserved: 1, remaining: 3 },
    { name: 'model_calls', reserved: 6, remaining: 14 },
    { name: 'protected_runs', reserved: 1, remaining: 3 },
  ],
  protected: {
    sampleCount: 2,
    repeatCount: 3,
    evaluatorBackendId: EvaluatorBackendId('online_evaluator'),
    evaluatorEvidenceGrade: 'authoritative',
    evaluatorExecutionMode: 'online',
    evaluatorExecutionIdentity: {
      provider: 'protected-provider',
      model: 'protected-model',
      max_tokens: 4096,
      temperature: 0.2,
    },
    evaluatorProvider: 'protected-provider',
    evaluatorModel: 'protected-model',
    evaluatorMaxTokens: 4096,
    evaluatorTemperature: 0.2,
  },
  previousRevision: 9,
  newRevision: 10,
}
const COMPLETION_CERTIFICATE = {
  schemaVersion: 1 as const,
  certificateId: CompletionCertificateId(`completion-certificate-${'a'.repeat(64)}`),
  certificateSha256: 'a'.repeat(64),
  studyId: StudyId('segmentation-v1'),
  studyRevision: 11,
  terminalState: 'completed' as const,
  outcome: 'promoted' as const,
  candidateId: CANDIDATE_ID,
  evaluationRunId: PROTECTED_EVALUATION_RUN_ID,
  goalId: GOAL_ID,
  goalObjectiveSha256: 'b'.repeat(64),
  metricsSummarySha256: 'c'.repeat(64),
  protectedDecisionSha256: PROTECTED_DECISION_HASH,
  budgetAuditSha256: 'd'.repeat(64),
  artifactManifestSha256: 'e'.repeat(64),
}

function exhaustionCertificate(
  directiveId: DirectiveId,
  revision: number,
): ExhaustionCompletionCertificate {
  return {
    schemaVersion: 1,
    certificateId: CompletionCertificateId(`completion-certificate-${'3'.repeat(64)}`),
    certificateSha256: '3'.repeat(64),
    studyId: StudyId('segmentation-v1'),
    studyRevision: revision,
    terminalState: 'exhausted',
    outcome: 'exhausted',
    directiveId,
    episodeId: EPISODE_ID,
    hypothesisId: HypothesisId('hypothesis-1'),
    reasonCodes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
    insufficientBudgetNames: ['model_calls'],
    goalId: GOAL_ID,
    goalObjectiveSha256: '4'.repeat(64),
    exhaustionSummarySha256: '5'.repeat(64),
    budgetAuditSha256: '6'.repeat(64),
    artifactManifestSha256: '7'.repeat(64),
  }
}

const PROTECTED_SETTLEMENT: EvaluationSettlement = {
  schemaVersion: 1,
  settlementId: EvaluationSettlementId(`evaluation-settlement-${'9'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  evaluationRunId: PROTECTED_EVALUATION_RUN_ID,
  candidateId: CANDIDATE_ID,
  evaluationScope: 'protected',
  evaluationProfile: 'protected-v1',
  status: 'completed',
  attempt: 1,
  gateDecision: {
    decision: 'pass',
    reasonCode: 'PROTECTED_THRESHOLDS_MET',
    decisionHash: PROTECTED_DECISION_HASH,
    repeatCount: 3,
    promoted: true,
  },
  completionCertificate: COMPLETION_CERTIFICATE,
  budgets: [
    { name: 'gate_requests', committed: 1, released: 0, remaining: 3 },
    { name: 'model_calls', committed: 6, released: 0, remaining: 14 },
    { name: 'protected_runs', committed: 1, released: 0, remaining: 3 },
  ],
  previousRevision: 10,
  newRevision: 11,
}

function completedObservation(): Observation {
  return {
    ...VALID,
    revision: 11,
    state: 'completed',
    frontier: {
      candidates: [{ ...VALID.frontier.candidates[0]!, status: 'promoted' }],
    },
    evaluations: [{
      evaluationRunId: PROTECTED_EVALUATION_RUN_ID,
      candidateId: CANDIDATE_ID,
      evaluationScope: 'protected',
      evaluationProfile: 'protected-v1',
      status: 'completed',
      attempt: 1,
      gateDecision: { ...PROTECTED_SETTLEMENT.gateDecision! },
      budgets: [
        { name: 'gate_requests', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
        { name: 'model_calls', amount: 2, committed: 2, released: 0, reserved: 0, status: 'committed' },
        { name: 'protected_runs', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
      ],
    }],
    promotion: {
      candidateId: CANDIDATE_ID,
      evaluationRunId: PROTECTED_EVALUATION_RUN_ID,
      prompt: { sha256: PROMPT_SHA256, artifactRef: PROMPT_ARTIFACT },
      protectedDecisionHash: PROTECTED_DECISION_HASH,
      promotedRevision: 11,
    },
    completionCertificate: COMPLETION_CERTIFICATE,
    budget: { counters: [
      ...VALID.budget.counters,
      { name: 'gate_requests', hardLimit: 4, used: 1, reserved: 0, remaining: 3 },
      { name: 'model_calls', hardLimit: 20, used: 2, reserved: 0, remaining: 18 },
      { name: 'protected_runs', hardLimit: 4, used: 1, reserved: 0, remaining: 3 },
    ] },
    allowedActions: [],
  }
}

function closedRankingObservation(): Observation {
  const reportSha256 = '6'.repeat(64)
  const reportRef = ArtifactRef(`artifact:sha256:${reportSha256}`)
  return {
    ...VALID,
    revision: 9,
    candidatePool: {
      episodes: [{ ...VALID.candidatePool.episodes[0]!, status: 'closed', closedRevision: 9 }],
      rankings: [{
        actionId: CandidatePoolActionId(`candidate-pool-action-${reportSha256}`),
        operation: 'select_candidates', episodeId: EPISODE_ID, status: 'closed',
        selectedCandidateIds: [], reportRef, reportSha256, committedRevision: 9,
      }],
    },
    frontier: { candidates: [{ ...VALID.frontier.candidates[0]!, status: 'screened_out' }] },
    allowedActions: [{ kind: 'choose_direction', mode: 'execute', reason: 'Choose another direction.' }],
    artifactRefs: [...VALID.artifactRefs, reportRef],
  }
}

function exhaustedObservation(): Observation {
  const closed = closedRankingObservation()
  const directiveId = DirectiveId(`directive-${'7'.repeat(64)}`)
  return {
    ...closed,
    revision: 10,
    state: 'exhausted',
    directives: [{
      directiveId,
      operation: 'mark_exhausted',
      episodeId: EPISODE_ID,
      hypothesisId: HypothesisId('hypothesis-1'),
      targetClusterIds: [],
      evidenceRefs: [closed.candidatePool.rankings[0]!.reportRef],
      nextAction: 'stop',
      committedRevision: 10,
    }],
    completionCertificate: exhaustionCertificate(directiveId, 10),
    allowedActions: [{
      kind: 'complete_goal', mode: 'execute',
      reason: 'The owning Goal may complete from the revalidated terminal certificate.',
    }],
  }
}

function activeEvaluationObservation(): Observation {
  return {
    ...VALID,
    state: 'job_running',
    evaluations: [{
      evaluationRunId: EVALUATION_RUN_ID, candidateId: CANDIDATE_ID,
      evaluationScope: 'screen', evaluationProfile: 'static-v1', status: 'running', attempt: 1,
      budgets: [{ name: 'episodes', amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' }],
    }],
    budget: { counters: [
      { name: 'episodes', hardLimit: 8, used: 2, reserved: 1, remaining: 5 },
      { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
    ] },
    allowedActions: [{ kind: 'recover', mode: 'execute', reason: 'Recover the active run.' }],
  }
}

function causalObservation(): Observation {
  const evidenceRef = ArtifactRef(`artifact:sha256:${'3'.repeat(64)}`)
  const causalRef = ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`)
  return {
    ...VALID,
    revision: 10,
    frontier: { candidates: [{ ...VALID.frontier.candidates[0]!, status: 'evaluated' }] },
    evaluations: [{
      evaluationRunId: EVALUATION_RUN_ID, candidateId: CANDIDATE_ID,
      evaluationScope: 'selection', evaluationProfile: 'selection-v1', selectionManifestSha256: '5'.repeat(64),
      status: 'completed', attempt: 1, aggregateMetrics: [{ name: 'score_bps', value: 1 }], evidenceRef,
      budgets: [
        { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
        { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
        { name: 'selection_samples', amount: 12, committed: 12, released: 0, reserved: 0, status: 'committed' },
      ],
    }],
    causalLedger: [{
      evaluationRunId: EVALUATION_RUN_ID, candidateId: CANDIDATE_ID,
      hypothesisId: HypothesisId('hypothesis-1'), hypothesisOutcome: 'supported', alignedSampleCount: 2,
      outcomeCounts: { fixed_badcase: 1, new_regression: 0, persistent_failure: 0, retained_correct: 1, unstable: 0 },
      clusterOutcomes: [], reflection: CAUSAL_REFLECTION, evidenceRef: causalRef, committedRevision: 10,
    }],
    budget: { counters: [
      ...VALID.budget.counters,
      { name: 'model_calls', hardLimit: 20, used: 6, reserved: 0, remaining: 14 },
      { name: 'selection_samples', hardLimit: 100, used: 12, reserved: 0, remaining: 88 },
    ] },
    artifactRefs: [...VALID.artifactRefs, evidenceRef, causalRef],
  }
}

function finalistObservation(): Observation {
  const evidenceRef = ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`)
  const reportRef = ArtifactRef(`artifact:sha256:${'8'.repeat(64)}`)
  return {
    ...VALID,
    revision: 18,
    state: 'gate_ready',
    candidatePool: { episodes: [{
      ...VALID.candidatePool.episodes[0]!, status: 'finalist_selected', selectedCandidateId: CANDIDATE_ID,
    }], rankings: [] },
    frontier: { candidates: [{ ...VALID.frontier.candidates[0]!, status: 'gate_ready' }] },
    evaluations: [{
      evaluationRunId: EVALUATION_RUN_ID, candidateId: CANDIDATE_ID,
      evaluationScope: 'development', evaluationProfile: 'dev-v1', devManifestSha256: '5'.repeat(64),
      status: 'completed', attempt: 1, aggregateMetrics: [{ name: 'score_bps', value: 1 }], evidenceRef,
      budgets: [
        { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
        { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
        { name: 'development_samples', amount: 12, committed: 12, released: 0, reserved: 0, status: 'committed' },
      ],
    }],
    finalistDecisions: [{
      evaluationRunId: EVALUATION_RUN_ID, candidateId: CANDIDATE_ID, episodeId: EPISODE_ID,
      decision: 'eligible', reasonCode: 'FINALIST_THRESHOLDS_MET', gateBand: 'mid', reasonCodes: [],
      decisionHash: '8'.repeat(64), reportRef, committedRevision: 18,
    }],
    budget: { counters: [
      ...VALID.budget.counters,
      { name: 'model_calls', hardLimit: 20, used: 6, reserved: 0, remaining: 14 },
      { name: 'development_samples', hardLimit: 20, used: 12, reserved: 0, remaining: 8 },
      { name: 'gate_requests', hardLimit: 4, used: 0, reserved: 0, remaining: 4 },
      { name: 'protected_runs', hardLimit: 4, used: 0, reserved: 0, remaining: 4 },
    ] },
    allowedActions: [{ kind: 'request_gate', mode: 'execute', reason: 'Request protected evaluation.' }],
    artifactRefs: [...VALID.artifactRefs, evidenceRef, reportRef],
  }
}

function directiveObservation(): Observation {
  const evidenceRef = ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)
  return {
    ...VALID,
    failureClusters: [{ clusterId: 'cluster-model-suffix', label: 'Suffix', count: 1, rateBps: 100, evidenceRef }],
    directives: [{
      directiveId: DirectiveId(`directive-${'7'.repeat(64)}`), operation: 'continue', episodeId: EPISODE_ID,
      hypothesisId: HypothesisId('hypothesis-1'), targetClusterIds: ['cluster-model-suffix'],
      evidenceRefs: [evidenceRef], nextAction: 'open_episode', committedRevision: 3,
    }],
    artifactRefs: [...VALID.artifactRefs, evidenceRef],
  }
}

const DIRECTIVE_ACTION: ContinuationDirectiveAction = {
  schemaVersion: 1,
  actionId: DirectiveActionId(`directive-action-${'5'.repeat(64)}`),
  directiveId: DirectiveId(`directive-${'6'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  operation: 'continue',
  episodeId: EPISODE_ID,
  hypothesisId: HypothesisId('hypothesis-1'),
  targetClusterIds: ['cluster-model-suffix'],
  evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
  nextAction: 'open_episode',
  studyState: 'exploring',
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 18,
  newRevision: 19,
}

const CONTROLLER_ACTION: ControllerLeaseAction = {
  schemaVersion: 1,
  actionId: ControllerLeaseActionId(`controller-action-${'d'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  operation: 'acquire',
  leaseId: LEASE_ID,
  leaseGeneration: 1,
  status: 'active',
  harnessSessionId: SESSION_ID,
  goalId: GOAL_ID,
  previousRevision: 3,
  newRevision: 4,
}

async function setup(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(InvariantRegistry)
  await ctx.plugin(PromptOptimizationInvariant)
  return ctx
}

function agentWithControllerEvent(action: ControllerLeaseAction = CONTROLLER_ACTION): Agent {
  const session = Session.create(action.harnessSessionId)
  session.append('prompt-optimization/controller-change', {
    version: 1,
    actionId: action.actionId,
    studyId: action.studyId,
    operation: action.operation,
    leaseId: action.leaseId,
    leaseGeneration: action.leaseGeneration,
    status: action.status,
    harnessSessionId: action.harnessSessionId,
    goalId: action.goalId,
    previousRevision: action.previousRevision,
    newRevision: action.newRevision,
  })
  return { id: session.id, session } as Agent
}

function agentWithEvaluationEvent(action: EvaluationAction): Agent {
  const session = Session.create(SESSION_ID)
  session.append('prompt-optimization/evaluation-job', {
    version: 1,
    actionId: action.actionId,
    studyId: action.studyId,
    evaluationRunId: action.evaluationRunId,
    candidateId: action.candidateId,
    attempt: action.attempt,
    jobId: action.jobId!,
    harnessSessionId: SESSION_ID,
    goalId: GOAL_ID,
    previousRevision: action.previousRevision,
    newRevision: action.newRevision,
  })
  return { id: session.id, session } as Agent
}

function emitEvaluationStarted(ctx: Context, action: EvaluationAction): void {
  ctx.emit('prompt-optimization/evaluation-started', { agent: agentWithEvaluationEvent(action), action })
}

function evaluatorMetadata(repeatCount: number) {
  return {
    checkpointArtifactRef: CHECKPOINT_ARTIFACT,
    checkpointSha256: CHECKPOINT_SHA256,
    candidateArtifactRef: PROMPT_ARTIFACT,
    candidateSha256: PROMPT_SHA256,
    manifestArtifactRef: ArtifactRef(`artifact:sha256:${'5'.repeat(64)}`),
    manifestSha256: '5'.repeat(64),
    sampleCount: 2,
    repeatCount,
    evaluatorBackendId: EvaluatorBackendId('online_evaluator'),
    evaluatorEvidenceGrade: 'authoritative' as const,
    evaluatorExecutionMode: 'online' as const,
    evaluatorExecutionIdentity: {
      provider: 'selection-mock',
      model: 'selection-model',
      max_tokens: 4096,
    },
    evaluatorProvider: 'selection-mock',
    evaluatorModel: 'selection-model',
    evaluatorMaxTokens: 4096,
  }
}

function evaluationActionFor(scope: 'screen-model' | 'selection' | 'development' | 'protected'): EvaluationAction {
  if (scope === 'screen-model') return {
    ...EVALUATION_ACTION,
    evaluationProfile: 'opt-train-screen-v1',
    budgets: [
      { name: 'episodes', reserved: 1, remaining: 5 },
      { name: 'model_calls', reserved: 2, remaining: 18 },
      { name: 'screening_samples', reserved: 4, remaining: 96 },
    ],
    screen: evaluatorMetadata(1),
  }
  if (scope === 'selection') return {
    ...EVALUATION_ACTION,
    operation: 'evaluate_candidate', evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    budgets: [
      { name: 'episodes', reserved: 1, remaining: 5 },
      { name: 'model_calls', reserved: 6, remaining: 14 },
      { name: 'selection_samples', reserved: 12, remaining: 88 },
    ],
    selection: evaluatorMetadata(3),
  }
  if (scope === 'development') return {
    ...EVALUATION_ACTION,
    operation: 'evaluate_finalist', evaluationScope: 'development', evaluationProfile: 'dev-v1',
    budgets: [
      { name: 'episodes', reserved: 1, remaining: 5 },
      { name: 'model_calls', reserved: 6, remaining: 14 },
      { name: 'development_samples', reserved: 12, remaining: 188 },
    ],
    development: evaluatorMetadata(3),
  }
  return PROTECTED_ACTION
}

describe('Prompt Optimization service definition', () => {
  it('rejects direct construction of the abstract capability', () => {
    const ctx = new Context()
    const ServiceConstructor = PromptOptimizationService as unknown as new (context: Context) => PromptOptimizationService
    expect(() => new ServiceConstructor(ctx)).toThrow(/abstract capability/)
  })
})

describe('Prompt Optimization observation invariant', () => {
  it('accepts a blind observation with owned executable hypothesis authority', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/observed', VALID) }).not.toThrow()
  })

  it('accepts an unbound observation without a Lease generation', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        controller: { status: 'unbound' },
        allowedActions: VALID.allowedActions.map(action => ({ ...action, mode: 'suggest_only' as const })),
      })
    }).not.toThrow()
  })

  it('validates checkpoint, Episode, and CandidatePool relationships field by field', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, prompt: { ...VALID.prompt, sha256: '0'.repeat(64) },
    }) }).toThrow(/checkpoint Prompt identity/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, artifactRefs: [PROMPT_ARTIFACT],
    }) }).toThrow(/checkpoint Prompt identity/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, candidatePool: { ...VALID.candidatePool, episodes: [
        VALID.candidatePool.episodes[0]!, VALID.candidatePool.episodes[0]!,
      ] },
    }) }).toThrow(/repeats Episode/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, candidatePool: { episodes: [{
        ...VALID.candidatePool.episodes[0]!, hypothesisId: HypothesisId('missing'),
      }], rankings: [] },
    }) }).toThrow(/unknown hypothesis/)
    for (const episode of [
      { ...VALID.candidatePool.episodes[0]!, candidateLimit: 1 },
      { ...VALID.candidatePool.episodes[0]!, candidateLimit: 9 },
      { ...VALID.candidatePool.episodes[0]!, candidateLimit: 2.5 },
      { ...VALID.candidatePool.episodes[0]!, candidateIds: [CANDIDATE_ID, CANDIDATE_ID] },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, candidatePool: { episodes: [episode], rankings: [] },
    }) }).toThrow(/CandidatePool is invalid/)
    for (const episode of [
      { ...VALID.candidatePool.episodes[0]!, createdRevision: 0 },
      { ...VALID.candidatePool.episodes[0]!, status: 'closed' as const, closedRevision: 2 },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, candidatePool: { episodes: [episode], rankings: [] },
    }) }).toThrow(/revisions are invalid/)
    for (const episode of [
      { ...VALID.candidatePool.episodes[0]!, selectedCandidateId: CANDIDATE_ID },
      { ...VALID.candidatePool.episodes[0]!, status: 'selection' as const, closedRevision: 3 },
      { ...VALID.candidatePool.episodes[0]!, status: 'finalist_selected' as const },
      { ...VALID.candidatePool.episodes[0]!, status: 'closed' as const },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, candidatePool: { episodes: [episode], rankings: [] },
    }) }).toThrow(/lifecycle is inconsistent/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID,
      candidatePool: {
        episodes: [
          VALID.candidatePool.episodes[0]!,
          { ...VALID.candidatePool.episodes[0]!, episodeId: EpisodeId(`episode-${'2'.repeat(64)}`) },
        ],
        rankings: [],
      },
    }) }).toThrow(/multiple non-terminal Episodes/)
  })

  it('validates Candidate membership, ordinal, and Episode finalist identity', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, frontier: { candidates: [{ ...VALID.frontier.candidates[0]!, episodeId: EpisodeId('missing') }] },
    }) }).toThrow(/outside its Episode CandidatePool/)
    for (const candidateOrdinal of [0, 4, 1.5]) {
      expect(() => { ctx.emit('prompt-optimization/observed', {
        ...VALID, frontier: { candidates: [{ ...VALID.frontier.candidates[0]!, candidateOrdinal }] },
      }) }).toThrow(/ordinal is invalid/)
    }
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, frontier: { candidates: [] },
    }) }).toThrow(/references an inconsistent Candidate/)
    for (const selectedCandidateId of [CandidateId('missing'), CANDIDATE_ID]) {
      const candidateIds = selectedCandidateId === CANDIDATE_ID ? [CANDIDATE_ID] : [selectedCandidateId]
      expect(() => { ctx.emit('prompt-optimization/observed', {
        ...VALID,
        candidatePool: { episodes: [{
          ...VALID.candidatePool.episodes[0]!, status: 'finalist_selected', candidateIds, selectedCandidateId,
        }], rankings: [] },
      }) }).toThrow(/(outside its Episode CandidatePool|finalist is inconsistent)/)
    }
  })

  it('validates CandidatePool ranking identity, membership, report, revision, and transitions', async () => {
    const ctx = await setup()
    const valid = closedRankingObservation()
    const ranking = valid.candidatePool.rankings[0]!
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, candidatePool: { ...valid.candidatePool, rankings: [ranking, ranking] },
    }) }).toThrow(/repeats CandidatePool ranking/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, candidatePool: { ...valid.candidatePool, rankings: [{
        ...ranking, selectedCandidateIds: [CandidateId('missing')], status: 'shortlisted',
      }] },
    }) }).toThrow(/Candidate outside its Episode/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, candidatePool: { ...valid.candidatePool, rankings: [{ ...ranking, reportSha256: '0'.repeat(64) }] },
    }) }).toThrow(/ranking report is outside Study scope/)
    for (const committedRevision of [2, 10, 1.5]) {
      expect(() => { ctx.emit('prompt-optimization/observed', {
        ...valid, candidatePool: { ...valid.candidatePool, rankings: [{ ...ranking, committedRevision }] },
      }) }).toThrow(/ranking revision is invalid/)
    }
    const finalist = {
      ...ranking, operation: 'select_finalist' as const, status: 'finalist_selected' as const,
      selectedCandidateIds: [CANDIDATE_ID], finalistCandidateId: CANDIDATE_ID,
    }
    const { finalistCandidateId: _missingFinalist, ...finalistWithoutIdentity } = finalist
    const { closedRevision: _closedRankingRevision, ...episodeWithoutClosedRevision } = valid.candidatePool.episodes[0]!
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid,
      candidatePool: {
        episodes: [{
          ...episodeWithoutClosedRevision, status: 'finalist_selected' as const,
          selectedCandidateId: CANDIDATE_ID,
        }],
        rankings: [finalistWithoutIdentity],
      },
      frontier: { candidates: [{ ...valid.frontier.candidates[0]!, status: 'finalist' }] },
    }) }).toThrow(/Pareto finalist ranking is inconsistent/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, candidatePool: { ...valid.candidatePool, rankings: [{
        ...ranking, operation: 'select_finalist', status: 'closed', selectedCandidateIds: [CANDIDATE_ID],
      }] },
    }) }).toThrow(/closed Pareto ranking is inconsistent/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, candidatePool: { ...valid.candidatePool, rankings: [{
        ...ranking, operation: 'select_finalist', status: 'closed', selectedCandidateIds: [],
      }] },
    }) }).not.toThrow()
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, candidatePool: { ...valid.candidatePool, rankings: [{
        ...ranking, finalistCandidateId: CANDIDATE_ID,
      }] },
    }) }).toThrow(/Screen Top-K ranking is inconsistent/)
  })

  it('validates Evaluation identity, scope, budgets, and lifecycle projections', async () => {
    const ctx = await setup()
    const active = activeEvaluationObservation()
    const evaluation = active.evaluations[0]!
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...active, evaluations: [evaluation, evaluation],
    }) }).toThrow(/repeats Evaluation Run/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...active, evaluations: [{ ...evaluation, candidateId: CandidateId('missing') }],
    }) }).toThrow(/unknown Candidate/)
    for (const attempt of [0, 1.5]) {
      expect(() => { ctx.emit('prompt-optimization/observed', {
        ...active, evaluations: [{ ...evaluation, attempt }],
      }) }).toThrow(/attempt must be/)
    }
    for (const invalidEvaluation of [
      { ...evaluation, evaluationProfile: 'selection-v1' as const },
      { ...evaluation, evaluationProfile: 'opt-train-screen-v1' as const },
      { ...evaluation, screenManifestSha256: '1'.repeat(64) },
      {
        ...evaluation, evaluationScope: 'selection' as const, evaluationProfile: 'static-v1' as const,
        budgets: [
          { name: 'episodes' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
          { name: 'model_calls' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
          { name: 'selection_samples' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
        ],
      },
      {
        ...evaluation, evaluationScope: 'development' as const, evaluationProfile: 'selection-v1' as const,
        devManifestSha256: '1'.repeat(64),
        budgets: [
          { name: 'episodes' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
          { name: 'model_calls' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
          { name: 'development_samples' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
        ],
      },
      {
        ...evaluation, evaluationScope: 'protected' as const, evaluationProfile: 'selection-v1' as const,
        budgets: [
          { name: 'gate_requests' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
          { name: 'model_calls' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
          { name: 'protected_runs' as const, amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' as const },
        ],
      },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...active, evaluations: [invalidEvaluation],
    }) }).toThrow(/scope is inconsistent/)
    for (const budgets of [
      [],
      [evaluation.budgets[0]!, evaluation.budgets[0]!],
      [{ ...evaluation.budgets[0]!, name: 'model_calls' as const }],
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...active, evaluations: [{ ...evaluation, budgets }],
    }) }).toThrow(/budgets are invalid/)

    const evidenceRef = ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`)
    const completed: Observation = {
      ...VALID,
      evaluations: [{
        ...evaluation, status: 'completed', aggregateMetrics: [{ name: 'score_bps', value: 1 }],
        evidenceRef,
        budgets: [{ name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' }],
      }],
      artifactRefs: [...VALID.artifactRefs, evidenceRef],
    }
    expect(() => { ctx.emit('prompt-optimization/observed', completed) }).not.toThrow()
    const { aggregateMetrics: _missingMetrics, ...completedWithoutMetrics } = completed.evaluations[0]!
    for (const invalidEvaluation of [
      completedWithoutMetrics,
      { ...completed.evaluations[0]!, reasonCode: 'FAILED' },
      { ...completed.evaluations[0]!, budgets: [{ ...completed.evaluations[0]!.budgets[0]!, status: 'reserved' as const, committed: 0, reserved: 1 }] },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...completed, evaluations: [invalidEvaluation],
    }) }).toThrow(/completed Evaluation Run .* is inconsistent/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...completed, artifactRefs: VALID.artifactRefs,
    }) }).toThrow(/Evaluation evidence is outside Study scope/)

    const failed: Observation = {
      ...VALID,
      evaluations: [{
        ...evaluation, status: 'failed', reasonCode: 'WORKER_FAILED',
        budgets: [{ name: 'episodes', amount: 1, committed: 0, released: 1, reserved: 0, status: 'released' }],
      }],
    }
    expect(() => { ctx.emit('prompt-optimization/observed', failed) }).not.toThrow()
    const { reasonCode: _missingFailureReason, ...failedWithoutReason } = failed.evaluations[0]!
    for (const invalidEvaluation of [
      { ...failed.evaluations[0]!, aggregateMetrics: [{ name: 'score_bps', value: 1 }] },
      { ...failed.evaluations[0]!, evidenceRef },
      { ...failed.evaluations[0]!, gateDecision: PROTECTED_SETTLEMENT.gateDecision! },
      failedWithoutReason,
      { ...failed.evaluations[0]!, budgets: [{ ...failed.evaluations[0]!.budgets[0]!, reserved: 1, released: 0 }] },
      { ...failed.evaluations[0]!, budgets: [{ ...failed.evaluations[0]!.budgets[0]!, status: 'committed' as const, committed: 1, released: 0 }] },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...failed, evaluations: [invalidEvaluation],
    }) }).toThrow(/terminal Evaluation Run .* is inconsistent/)
    for (const invalidEvaluation of [
      { ...evaluation, aggregateMetrics: [{ name: 'score_bps', value: 1 }] },
      { ...evaluation, evidenceRef },
      { ...evaluation, reasonCode: 'FAILED' },
      { ...evaluation, budgets: [{ ...evaluation.budgets[0]!, status: 'committed' as const, committed: 1, reserved: 0 }] },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...active, evaluations: [invalidEvaluation],
    }) }).toThrow(/active Evaluation Run .* is inconsistent/)
    for (const amount of [0, 1.5]) {
      expect(() => { ctx.emit('prompt-optimization/observed', {
        ...active, evaluations: [{ ...evaluation, budgets: [{ ...evaluation.budgets[0]!, amount, reserved: amount }] }],
      }) }).toThrow(/budget amount is invalid/)
    }
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...active, evaluations: [{ ...evaluation, budgets: [{ ...evaluation.budgets[0]!, committed: -1, reserved: 2 }] }],
    }) }).toThrow(/budget settlement is invalid/)
  })

  it('requires every Evaluation reservation to have a matching Study budget counter', async () => {
    const ctx = await setup()
    const active = activeEvaluationObservation()
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...active, budget: { counters: active.budget.counters.filter(counter => counter.name !== 'episodes') },
    }) }).toThrow(/reservation references unknown budget/)
  })

  it('validates protected Gate summaries and Candidate state', async () => {
    const ctx = await setup()
    const completed = completedObservation()
    const evaluation = completed.evaluations[0]!
    for (const gateDecision of [
      { ...evaluation.gateDecision!, reasonCode: 'invalid' },
      { ...evaluation.gateDecision!, decisionHash: 'invalid' },
      { ...evaluation.gateDecision!, repeatCount: 2 },
      { ...evaluation.gateDecision!, repeatCount: 6 },
      { ...evaluation.gateDecision!, promoted: false },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...completed, evaluations: [{ ...evaluation, gateDecision }],
    }) }).toThrow(/protected Gate decision is inconsistent/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...completed,
      frontier: { candidates: [{ ...completed.frontier.candidates[0]!, status: 'vetoed' }] },
    }) }).toThrow(/does not match its Candidate state/)
  })

  it('validates causal ledger identity and aggregate evidence', async () => {
    const ctx = await setup()
    const valid = causalObservation()
    expect(() => { ctx.emit('prompt-optimization/observed', valid) }).not.toThrow()
    const entry = valid.causalLedger[0]!
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, causalLedger: [entry, entry],
    }) }).toThrow(/repeats causal ledger Evaluation/)
    for (const mutation of [
      { evaluationRunId: EvaluationRunId('missing') },
      { candidateId: CandidateId('missing') },
      { hypothesisId: HypothesisId('missing') },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, causalLedger: [{ ...entry, ...mutation }],
    }) }).toThrow(/references inconsistent opt_val evidence/)
    for (const mutation of [
      { alignedSampleCount: 0 },
      { alignedSampleCount: 1.5 },
      { alignedSampleCount: 3 },
      { evidenceRef: ArtifactRef('artifact:sha256:' + '9'.repeat(64)) },
      { committedRevision: 0 },
      { committedRevision: 11 },
      { committedRevision: 1.5 },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, causalLedger: [{ ...entry, ...mutation }],
    }) }).toThrow(/causal ledger aggregate is inconsistent/)
    for (const reflection of [
      { ...entry.reflection, parseFailureCount: -1 },
      { ...entry.reflection, candidateHardValidityBps: 10_001 },
      {
        ...entry.reflection,
        transitionCounts: { ...entry.reflection.transitionCounts, fixedBadcase: 0 },
      },
      {
        ...entry.reflection,
        prioritizedFailingClusters: [{
          clusterId: 'cluster-missing', unresolvedCount: 1, newRegressionCount: 0,
          persistentFailureCount: 1, unstableCount: 0,
        }],
      },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, causalLedger: [{ ...entry, reflection }],
    }) }).toThrow(/causal ledger aggregate is inconsistent/)
  })

  it('requires causal reflection clusters to use deterministic priority order', async () => {
    const ctx = await setup()
    const valid = causalObservation()
    const entry = valid.causalLedger[0]!
    const clusters = [
      { clusterId: 'cluster-a', unresolvedCount: 6, newRegressionCount: 3, persistentFailureCount: 2, unstableCount: 1 },
      { clusterId: 'cluster-b', unresolvedCount: 5, newRegressionCount: 3, persistentFailureCount: 1, unstableCount: 1 },
      { clusterId: 'cluster-c', unresolvedCount: 5, newRegressionCount: 2, persistentFailureCount: 2, unstableCount: 1 },
      { clusterId: 'cluster-d', unresolvedCount: 5, newRegressionCount: 2, persistentFailureCount: 1, unstableCount: 2 },
      { clusterId: 'cluster-e', unresolvedCount: 5, newRegressionCount: 2, persistentFailureCount: 1, unstableCount: 2 },
    ]
    const clusterOutcomes = clusters.map(cluster => ({
      clusterId: cluster.clusterId,
      outcomeCounts: {
        new_regression: cluster.newRegressionCount,
        persistent_failure: cluster.persistentFailureCount,
        unstable: cluster.unstableCount,
      },
    }))
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid,
      causalLedger: [{
        ...entry,
        clusterOutcomes,
        reflection: { ...entry.reflection, prioritizedFailingClusters: clusters },
      }],
    }) }).not.toThrow()

    const invalidUnstableOrder = [
      clusters[3]!,
      { ...clusters[3]!, clusterId: 'cluster-f', unstableCount: 1 },
    ]
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid,
      causalLedger: [{
        ...entry,
        clusterOutcomes: invalidUnstableOrder.map(cluster => ({
          clusterId: cluster.clusterId,
          outcomeCounts: {
            new_regression: cluster.newRegressionCount,
            persistent_failure: cluster.persistentFailureCount,
            unstable: cluster.unstableCount,
          },
        })),
        reflection: { ...entry.reflection, prioritizedFailingClusters: invalidUnstableOrder },
      }],
    }) }).toThrow(/causal ledger aggregate is inconsistent/)
  })

  it('validates finalist decision identity, evidence, and Candidate status', async () => {
    const ctx = await setup()
    const valid = finalistObservation()
    expect(() => { ctx.emit('prompt-optimization/observed', valid) }).not.toThrow()
    const decision = valid.finalistDecisions[0]!
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, finalistDecisions: [decision, decision],
    }) }).toThrow(/repeats finalist decision Evaluation/)
    for (const mutation of [
      { evaluationRunId: EvaluationRunId('missing') },
      { candidateId: CandidateId('missing') },
      { episodeId: EpisodeId('missing') },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, finalistDecisions: [{ ...decision, ...mutation }],
    }) }).toThrow(/references inconsistent dev evidence/)
    for (const mutation of [
      { reasonCode: 'invalid' },
      { reasonCodes: ['invalid'] },
      { decisionHash: 'invalid' },
      { reportRef: ArtifactRef(`artifact:sha256:${'9'.repeat(64)}`) },
      { committedRevision: 0 },
      { committedRevision: 19 },
      { committedRevision: 1.5 },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, finalistDecisions: [{ ...decision, ...mutation }],
    }) }).toThrow(/finalist decision aggregate is inconsistent/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid,
      frontier: { candidates: [{ ...valid.frontier.candidates[0]!, status: 'ineligible' }] },
    }) }).toThrow(/finalist decision does not match its Candidate state/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid,
      state: 'exploring',
      frontier: { candidates: [{ ...valid.frontier.candidates[0]!, status: 'ineligible' }] },
      finalistDecisions: [{ ...decision, decision: 'reject' }],
      allowedActions: [],
    }) }).not.toThrow()
  })

  it('validates continuation directive identity, evidence, and transition', async () => {
    const ctx = await setup()
    const valid = directiveObservation()
    expect(() => { ctx.emit('prompt-optimization/observed', valid) }).not.toThrow()
    const directive = valid.directives[0]!
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, directives: [directive, directive],
    }) }).toThrow(/repeats continuation directive/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, directives: [{ ...directive, episodeId: EpisodeId('missing') }],
    }) }).toThrow(/references an inconsistent Episode/)
    for (const mutation of [
      { targetClusterIds: ['missing'] },
      { evidenceRefs: [ArtifactRef(`artifact:sha256:${'9'.repeat(64)}`)] },
      { committedRevision: 0 },
      { committedRevision: 4 },
      { committedRevision: 1.5 },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, directives: [{ ...directive, ...mutation }],
    }) }).toThrow(/directive evidence is inconsistent/)
    for (const operation of ['reframe_hypothesis', 'switch_domain', 'mark_exhausted'] as const) {
      const nextAction = operation === 'reframe_hypothesis' ? 'revise_hypothesis'
        : operation === 'switch_domain' ? 'propose_hypothesis' : 'stop'
      const targetClusterIds = operation === 'mark_exhausted' ? [] : ['cluster-model-suffix']
      expect(() => { ctx.emit('prompt-optimization/observed', {
        ...valid, directives: [{ ...directive, operation, nextAction, targetClusterIds }],
      }) }).not.toThrow()
    }
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...valid, directives: [{ ...directive, nextAction: 'stop' }],
    }) }).toThrow(/directive transition is inconsistent/)
  })

  it('binds active protected work and gate-ready state to the sole finalist', async () => {
    const ctx = await setup()
    const gateReady = finalistObservation()
    const activeProtected: Observation = {
      ...gateReady,
      state: 'job_running',
      evaluations: [...gateReady.evaluations, {
        evaluationRunId: PROTECTED_EVALUATION_RUN_ID, candidateId: CANDIDATE_ID,
        evaluationScope: 'protected', evaluationProfile: 'protected-v1', status: 'running', attempt: 1,
        budgets: [
          { name: 'gate_requests', amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' },
          { name: 'model_calls', amount: 6, committed: 0, released: 0, reserved: 6, status: 'reserved' },
          { name: 'protected_runs', amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved' },
        ],
      }],
      budget: { counters: gateReady.budget.counters.map(counter =>
        counter.name === 'gate_requests' ? { ...counter, reserved: 1, remaining: 3 }
          : counter.name === 'model_calls' ? { ...counter, reserved: 6, remaining: 8 }
            : counter.name === 'protected_runs' ? { ...counter, reserved: 1, remaining: 3 }
              : counter) },
      allowedActions: [],
    }
    expect(() => { ctx.emit('prompt-optimization/observed', activeProtected) }).not.toThrow()
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...activeProtected,
      candidatePool: { ...activeProtected.candidatePool, episodes: [{
        ...activeProtected.candidatePool.episodes[0]!,
        candidateIds: [CANDIDATE_ID, CandidateId(`candidate-${'2'.repeat(64)}`)],
      }] },
      frontier: { candidates: [
        activeProtected.frontier.candidates[0]!,
        {
          ...activeProtected.frontier.candidates[0]!, candidateId: CandidateId(`candidate-${'2'.repeat(64)}`),
          candidateOrdinal: 2, status: 'materialized', prompt: {
            sha256: '2'.repeat(64), artifactRef: ArtifactRef(`artifact:sha256:${'2'.repeat(64)}`),
          },
        },
      ] },
      evaluations: [activeProtected.evaluations[0]!, {
        ...activeProtected.evaluations[1]!, candidateId: CandidateId(`candidate-${'2'.repeat(64)}`),
      }],
      artifactRefs: [...activeProtected.artifactRefs, ArtifactRef(`artifact:sha256:${'2'.repeat(64)}`)],
    }) }).toThrow(/active protected Evaluation does not match its sole finalist/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...gateReady, state: 'exploring', allowedActions: [],
    }) }).toThrow(/gate-ready Candidate is inconsistent with Study state/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...gateReady,
      budget: { counters: gateReady.budget.counters.map(counter => counter.name === 'protected_runs'
        ? { ...counter, used: 4, remaining: 0 }
        : counter) },
    }) }).toThrow(/grants Gate execution/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...gateReady,
      budget: { counters: gateReady.budget.counters.filter(counter => counter.name !== 'protected_runs') },
    }) }).toThrow(/grants Gate execution/)
  })

  it('rejects an inconsistent hard-budget counter', async () => {
    const ctx = await setup()
    const invalid: Observation = {
      ...VALID,
      budget: { counters: [{ name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 7 }] },
    }
    expect(() => { ctx.emit('prompt-optimization/observed', invalid) }).toThrow(/is inconsistent/)
  })

  it('rejects invalid observation revisions, duplicate counters, and exposed protection flags', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/observed', { ...VALID, revision: 0 }) })
      .toThrow(/revision must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        budget: {
          counters: [
            ...VALID.budget.counters,
            { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
          ],
        },
      })
    }).toThrow(/repeats budget counter/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        protection: { ...VALID.protection, protectedMetricsIncluded: true as false },
      })
    }).toThrow(/protection is not blind/)
  })

  it('requires ownership and remaining budget for executable Candidate authority', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        controller: { status: 'held_by_other', leaseGeneration: 2 },
      })
    }).toThrow(/without Controller Lease ownership/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        budget: { counters: [
          { name: 'episodes', hardLimit: 8, used: 8, reserved: 0, remaining: 0 },
          { name: 'candidates', hardLimit: 8, used: 8, reserved: 0, remaining: 0 },
        ] },
      })
    }).toThrow(/without a remaining Candidate or episode budget/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        allowedActions: [{ kind: 'stop', mode: 'execute', reason: 'Invalid authority.' }],
      })
    }).toThrow(/unsupported execution authority/)
  })

  it('requires Lease generation exactly when a controller is bound', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        controller: { status: 'unbound', leaseGeneration: 1 },
        allowedActions: [],
      })
    }).toThrow(/unbound controller must omit/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        controller: { status: 'owned' },
      })
    }).toThrow(/must expose a positive safe Lease generation/)
  })

  it('accepts a closed Screen ranking when fewer than two Candidates survive', async () => {
    const ctx = await setup()
    const reportRef = ArtifactRef(`artifact:sha256:${'6'.repeat(64)}`)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        revision: 9,
        candidatePool: {
          episodes: [{
            ...VALID.candidatePool.episodes[0]!,
            status: 'closed',
            closedRevision: 9,
          }],
          rankings: [{
            actionId: CandidatePoolActionId(`candidate-pool-action-${'6'.repeat(64)}`),
            operation: 'select_candidates',
            episodeId: EPISODE_ID,
            status: 'closed',
            selectedCandidateIds: [],
            reportRef,
            reportSha256: '6'.repeat(64),
            committedRevision: 9,
          }],
        },
        frontier: {
          candidates: [{ ...VALID.frontier.candidates[0]!, status: 'screened_out' }],
        },
        allowedActions: [{
          kind: 'choose_direction',
          mode: 'execute',
          reason: 'Record the next direction for the unsuccessful Episode.',
        }],
        artifactRefs: [...VALID.artifactRefs, reportRef],
      })
    }).not.toThrow()
  })

  it('validates CandidatePool, causal, and dev finalist relationships', async () => {
    const ctx = await setup()
    const secondCandidateId = CandidateId(`candidate-${'2'.repeat(64)}`)
    const secondPromptSha256 = '2'.repeat(64)
    const secondPromptRef = ArtifactRef(`artifact:sha256:${secondPromptSha256}`)
    const selectionRunId = EvaluationRunId(`evaluation-run-${'3'.repeat(64)}`)
    const developmentRunId = EvaluationRunId(`evaluation-run-${'4'.repeat(64)}`)
    const selectionEvidenceRef = ArtifactRef(`artifact:sha256:${'3'.repeat(64)}`)
    const developmentEvidenceRef = ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`)
    const causalEvidenceRef = ArtifactRef(`artifact:sha256:${'5'.repeat(64)}`)
    const shortlistReportRef = ArtifactRef(`artifact:sha256:${'6'.repeat(64)}`)
    const finalistReportRef = ArtifactRef(`artifact:sha256:${'7'.repeat(64)}`)
    const decisionReportRef = ArtifactRef(`artifact:sha256:${'8'.repeat(64)}`)
    const advanced: Observation = {
      ...VALID,
      revision: 18,
      state: 'gate_ready',
      candidatePool: {
        episodes: [{
          ...VALID.candidatePool.episodes[0]!,
          status: 'finalist_selected',
          candidateIds: [CANDIDATE_ID, secondCandidateId],
          selectedCandidateId: CANDIDATE_ID,
        }],
        rankings: [
          {
            actionId: CandidatePoolActionId(`candidate-pool-action-${'6'.repeat(64)}`),
            operation: 'select_candidates',
            episodeId: EPISODE_ID,
            status: 'shortlisted',
            selectedCandidateIds: [CANDIDATE_ID, secondCandidateId],
            reportRef: shortlistReportRef,
            reportSha256: '6'.repeat(64),
            committedRevision: 11,
          },
          {
            actionId: CandidatePoolActionId(`candidate-pool-action-${'7'.repeat(64)}`),
            operation: 'select_finalist',
            episodeId: EPISODE_ID,
            status: 'finalist_selected',
            selectedCandidateIds: [CANDIDATE_ID],
            finalistCandidateId: CANDIDATE_ID,
            reportRef: finalistReportRef,
            reportSha256: '7'.repeat(64),
            committedRevision: 16,
          },
        ],
      },
      frontier: { candidates: [
        { ...VALID.frontier.candidates[0]!, status: 'gate_ready' },
        {
          ...VALID.frontier.candidates[0]!,
          candidateId: secondCandidateId,
          candidateOrdinal: 2,
          status: 'pareto_rejected',
          prompt: { sha256: secondPromptSha256, artifactRef: secondPromptRef },
        },
      ] },
      evaluations: [
        {
          evaluationRunId: selectionRunId,
          candidateId: CANDIDATE_ID,
          evaluationScope: 'selection',
          evaluationProfile: 'selection-v1',
          selectionManifestSha256: '9'.repeat(64),
          status: 'completed',
          attempt: 1,
          aggregateMetrics: [{ name: 'target_delta_boundary_f1_lcb_bps', value: 100 }],
          evidenceRef: selectionEvidenceRef,
          budgets: [
            { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
            { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
            { name: 'selection_samples', amount: 12, committed: 12, released: 0, reserved: 0, status: 'committed' },
          ],
        },
        {
          evaluationRunId: developmentRunId,
          candidateId: CANDIDATE_ID,
          evaluationScope: 'development',
          evaluationProfile: 'dev-v1',
          devManifestSha256: 'a'.repeat(64),
          status: 'completed',
          attempt: 1,
          aggregateMetrics: [{ name: 'target_delta_boundary_f1_lcb_bps', value: 100 }],
          evidenceRef: developmentEvidenceRef,
          budgets: [
            { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
            { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
            { name: 'development_samples', amount: 12, committed: 12, released: 0, reserved: 0, status: 'committed' },
          ],
        },
      ],
      causalLedger: [{
        evaluationRunId: selectionRunId,
        candidateId: CANDIDATE_ID,
        hypothesisId: HypothesisId('hypothesis-1'),
        hypothesisOutcome: 'supported',
        alignedSampleCount: 2,
        outcomeCounts: {
          fixed_badcase: 1, new_regression: 0, persistent_failure: 0, retained_correct: 1, unstable: 0,
        },
        clusterOutcomes: [{ clusterId: 'cluster-model-suffix', outcomeCounts: { fixed_badcase: 1 } }],
        reflection: CAUSAL_REFLECTION,
        evidenceRef: causalEvidenceRef,
        committedRevision: 13,
      }],
      finalistDecisions: [{
        evaluationRunId: developmentRunId,
        candidateId: CANDIDATE_ID,
        episodeId: EPISODE_ID,
        decision: 'eligible',
        reasonCode: 'FINALIST_THRESHOLDS_MET',
        gateBand: 'mid',
        reasonCodes: [],
        decisionHash: '8'.repeat(64),
        reportRef: decisionReportRef,
        committedRevision: 18,
      }],
      budget: { counters: [
        { name: 'episodes', hardLimit: 8, used: 4, reserved: 0, remaining: 4 },
        { name: 'candidates', hardLimit: 32, used: 9, reserved: 0, remaining: 23 },
        { name: 'model_calls', hardLimit: 32, used: 12, reserved: 0, remaining: 20 },
        { name: 'selection_samples', hardLimit: 100, used: 12, reserved: 0, remaining: 88 },
        { name: 'development_samples', hardLimit: 200, used: 12, reserved: 0, remaining: 188 },
        { name: 'gate_requests', hardLimit: 4, used: 0, reserved: 0, remaining: 4 },
        { name: 'protected_runs', hardLimit: 4, used: 0, reserved: 0, remaining: 4 },
      ] },
      allowedActions: [{ kind: 'request_gate', mode: 'execute', reason: 'Request the protected Gate.' }],
      artifactRefs: [
        ...VALID.artifactRefs,
        secondPromptRef,
        selectionEvidenceRef,
        developmentEvidenceRef,
        causalEvidenceRef,
        shortlistReportRef,
        finalistReportRef,
        decisionReportRef,
      ],
    }
    expect(() => { ctx.emit('prompt-optimization/observed', advanced) }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...advanced,
        candidatePool: {
          ...advanced.candidatePool,
          rankings: [{ ...advanced.candidatePool.rankings[0]!, episodeId: EpisodeId(`episode-${'9'.repeat(64)}`) }],
        },
      })
    }).toThrow(/ranking references an unknown Episode/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...advanced,
        causalLedger: [{ ...advanced.causalLedger[0]!, evaluationRunId: EvaluationRunId(`evaluation-run-${'9'.repeat(64)}`) }],
      })
    }).toThrow(/causal ledger references inconsistent opt_val evidence/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...advanced,
        finalistDecisions: [{ ...advanced.finalistDecisions[0]!, reportRef: ArtifactRef(`artifact:sha256:${'9'.repeat(64)}`) }],
      })
    }).toThrow(/finalist decision aggregate is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...advanced,
        finalistDecisions: [],
      })
    }).toThrow(/gate-ready Candidate lacks an eligible dev finalist decision/)
  })

  it('requires one budget-backed finalist before granting Gate execution', async () => {
    const ctx = await setup()
    const developmentRunId = EvaluationRunId(`evaluation-run-${'4'.repeat(64)}`)
    const developmentEvidenceRef = ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`)
    const decisionReportRef = ArtifactRef(`artifact:sha256:${'8'.repeat(64)}`)
    const gateReady: Observation = {
      ...VALID,
      revision: 18,
      state: 'gate_ready',
      candidatePool: { episodes: [{
        ...VALID.candidatePool.episodes[0]!,
        status: 'finalist_selected',
        selectedCandidateId: CANDIDATE_ID,
      }], rankings: [] },
      frontier: { candidates: [{ ...VALID.frontier.candidates[0]!, status: 'gate_ready' }] },
      evaluations: [{
        evaluationRunId: developmentRunId,
        candidateId: CANDIDATE_ID,
        evaluationScope: 'development',
        evaluationProfile: 'dev-v1',
        devManifestSha256: 'a'.repeat(64),
        status: 'completed',
        attempt: 1,
        aggregateMetrics: [{ name: 'target_delta_boundary_f1_lcb_bps', value: 100 }],
        evidenceRef: developmentEvidenceRef,
        budgets: [
          { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
          { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
          { name: 'development_samples', amount: 12, committed: 12, released: 0, reserved: 0, status: 'committed' },
        ],
      }],
      finalistDecisions: [{
        evaluationRunId: developmentRunId,
        candidateId: CANDIDATE_ID,
        episodeId: EPISODE_ID,
        decision: 'eligible',
        reasonCode: 'FINALIST_THRESHOLDS_MET',
        gateBand: 'mid',
        reasonCodes: [],
        decisionHash: '8'.repeat(64),
        reportRef: decisionReportRef,
        committedRevision: 18,
      }],
      budget: { counters: [
        ...VALID.budget.counters,
        { name: 'gate_requests', hardLimit: 4, used: 0, reserved: 0, remaining: 4 },
        { name: 'model_calls', hardLimit: 20, used: 6, reserved: 0, remaining: 14 },
        { name: 'development_samples', hardLimit: 20, used: 12, reserved: 0, remaining: 8 },
        { name: 'protected_runs', hardLimit: 4, used: 0, reserved: 0, remaining: 4 },
      ] },
      allowedActions: [{ kind: 'request_gate', mode: 'execute', reason: 'Request the protected Gate.' }],
      artifactRefs: [...VALID.artifactRefs, developmentEvidenceRef, decisionReportRef],
    }
    expect(() => { ctx.emit('prompt-optimization/observed', gateReady) }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...gateReady,
        candidatePool: { episodes: [], rankings: [] },
        frontier: { candidates: [] },
        evaluations: [],
        finalistDecisions: [],
      })
    }).toThrow(/gate-ready state requires exactly one finalist/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...gateReady,
        budget: { counters: gateReady.budget.counters.map(counter => counter.name === 'model_calls'
          ? { ...counter, used: counter.hardLimit - 1, remaining: 1 }
          : counter) },
      })
    }).toThrow(/grants Gate execution without a sole finalist and remaining protected budget/)
  })

  it('binds exhausted state to one terminal directive and certificate', async () => {
    const ctx = await setup()
    const exhausted = exhaustedObservation()
    expect(() => { ctx.emit('prompt-optimization/observed', exhausted) }).not.toThrow()
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...exhausted, completionCertificate: null,
    }) }).toThrow(/exhaustion certificate is missing/)
    const certificate = exhausted.completionCertificate
    if (certificate?.outcome !== 'exhausted') throw new Error('expected exhaustion certificate fixture')
    for (const completionCertificate of [
      { ...certificate, studyId: StudyId('other-study') },
      { ...certificate, studyRevision: 9 },
      { ...certificate, directiveId: DirectiveId(`directive-${'8'.repeat(64)}`) },
      { ...certificate, episodeId: EpisodeId(`episode-${'8'.repeat(64)}`) },
      { ...certificate, hypothesisId: HypothesisId('hypothesis-other') },
    ]) expect(() => { ctx.emit('prompt-optimization/observed', {
      ...exhausted, completionCertificate,
    }) }).toThrow(/exhaustion certificate is inconsistent/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID, completionCertificate: certificate,
    }) }).toThrow(/non-terminal Study carries a completion certificate/)
    expect(() => { ctx.emit('prompt-optimization/observed', {
      ...VALID,
      allowedActions: [{ kind: 'complete_goal', mode: 'execute', reason: 'Too early.' }],
    }) }).toThrow(/grants Goal completion before a terminal certificate/)
  })

  it('binds completed state and promotion to one passing protected Evaluation', async () => {
    const ctx = await setup()
    const completed = completedObservation()
    expect(() => { ctx.emit('prompt-optimization/observed', completed) }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/observed', { ...completed, promotion: null })
    }).toThrow(/completed promotion is missing/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', { ...completed, completionCertificate: null })
    }).toThrow(/certificate is missing/)
    const certificate = completed.completionCertificate
    if (certificate?.outcome !== 'promoted') throw new Error('expected promotion certificate fixture')
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...completed,
        completionCertificate: { ...certificate, candidateId: CandidateId(`candidate-${'0'.repeat(64)}`) },
      })
    }).toThrow(/certificate is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...completed,
        promotion: { ...completed.promotion!, protectedDecisionHash: '0'.repeat(64) },
      })
    }).toThrow(/promotion is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...completed,
        evaluations: [{
          ...completed.evaluations[0]!,
          gateDecision: {
            ...completed.evaluations[0]!.gateDecision!,
            decision: 'veto',
            promoted: false,
          },
        }],
      })
    }).toThrow(/does not match its Candidate state/)
  })

  it('rejects inconsistent Candidate frontier identities and lineage', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [
          VALID.frontier.candidates[0]!,
          VALID.frontier.candidates[0]!,
        ] },
      })
    }).toThrow(/repeats Candidate/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          hypothesisId: HypothesisId('hypothesis-missing'),
        }] },
      })
    }).toThrow(/unknown hypothesis/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          generation: 0,
        }] },
      })
    }).toThrow(/generation must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          parentCandidateIds: [CANDIDATE_ID],
        }] },
      })
    }).toThrow(/cannot parent itself/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          prompt: { sha256: 'a'.repeat(64), artifactRef: PROMPT_ARTIFACT },
        }] },
      })
    }).toThrow(/Prompt identity is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        artifactRefs: [CHECKPOINT_ARTIFACT],
      })
    }).toThrow(/Prompt Artifact is outside Study scope/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          parentCandidateIds: [CandidateId(`candidate-${'1'.repeat(64)}`)],
        }] },
      })
    }).toThrow(/unknown parent/)

    const childPromptSha256 = '1'.repeat(64)
    const childPromptArtifact = ArtifactRef(`artifact:sha256:${childPromptSha256}`)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        candidatePool: { episodes: [{
          ...VALID.candidatePool.episodes[0]!,
          candidateIds: [CANDIDATE_ID, CandidateId(`candidate-${'2'.repeat(64)}`)],
        }], rankings: [] },
        frontier: { candidates: [
          VALID.frontier.candidates[0]!,
          {
            ...VALID.frontier.candidates[0]!,
            candidateId: CandidateId(`candidate-${'2'.repeat(64)}`),
            candidateOrdinal: 2,
            generation: 2,
            parentCandidateIds: [CANDIDATE_ID],
            prompt: { sha256: childPromptSha256, artifactRef: childPromptArtifact },
          },
        ] },
        artifactRefs: [...VALID.artifactRefs, childPromptArtifact],
      })
    }).not.toThrow()
  })
})

describe('Prompt Optimization CandidatePool action invariant', () => {
  it('accepts a closed Screen shortlist when fewer than two Candidates survive', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/candidate-pool-committed', CLOSED_SHORTLIST_ACTION)
    }).not.toThrow()
  })

  it('rejects inconsistent closed and shortlisted Screen results', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/candidate-pool-committed', {
        ...CLOSED_SHORTLIST_ACTION,
        selectedCandidateIds: [CANDIDATE_ID],
      })
    }).toThrow(/Screen shortlist action is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-pool-committed', {
        ...CLOSED_SHORTLIST_ACTION,
        status: 'shortlisted',
      })
    }).toThrow(/Screen shortlist action is inconsistent/)
  })

  it('validates CandidatePool identity, metadata, and Pareto finalist forms', async () => {
    const ctx = await setup()
    for (const invalid of [
      { ...CLOSED_SHORTLIST_ACTION, actionId: CandidatePoolActionId('') },
      { ...CLOSED_SHORTLIST_ACTION, selectedCandidateIds: [CANDIDATE_ID, CANDIDATE_ID] },
    ]) expect(() => { ctx.emit('prompt-optimization/candidate-pool-committed', invalid) })
      .toThrow(/identities are inconsistent/)
    for (const invalid of [
      { ...CLOSED_SHORTLIST_ACTION, controllerLeaseGeneration: 0 },
      { ...CLOSED_SHORTLIST_ACTION, reportSha256: '0'.repeat(64) },
    ]) expect(() => { ctx.emit('prompt-optimization/candidate-pool-committed', invalid) })
      .toThrow(/metadata is inconsistent/)
    expect(() => { ctx.emit('prompt-optimization/candidate-pool-committed', { ...CLOSED_SHORTLIST_ACTION, previousRevision: 0 }) })
      .toThrow(/previous revision/)

    const finalist: CandidatePoolAction = {
      ...CLOSED_SHORTLIST_ACTION,
      operation: 'select_finalist', status: 'finalist_selected',
      selectedCandidateIds: [CANDIDATE_ID], finalistCandidateId: CANDIDATE_ID,
    }
    expect(() => { ctx.emit('prompt-optimization/candidate-pool-committed', finalist) }).not.toThrow()
    const { finalistCandidateId: _missingActionFinalist, ...finalistWithoutIdentity } = finalist
    expect(() => { ctx.emit('prompt-optimization/candidate-pool-committed', finalistWithoutIdentity) })
      .toThrow(/Pareto finalist action/)
    expect(() => { ctx.emit('prompt-optimization/candidate-pool-committed', { ...finalist, status: 'closed' }) })
      .toThrow(/closed Pareto action/)
    expect(() => { ctx.emit('prompt-optimization/candidate-pool-committed', {
      ...CLOSED_SHORTLIST_ACTION, operation: 'select_finalist', status: 'closed', selectedCandidateIds: [],
    }) }).not.toThrow()
  })
})

describe('Prompt Optimization Episode action invariant', () => {
  it('validates revision, identity, limit, and Lease generation', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/episode-committed', EPISODE_ACTION) }).not.toThrow()
    expect(() => { ctx.emit('prompt-optimization/episode-committed', { ...EPISODE_ACTION, actionId: '' as EpisodeAction['actionId'] }) })
      .toThrow(/non-empty identities/)
    for (const candidateLimit of [1, 9, 2.5]) {
      expect(() => { ctx.emit('prompt-optimization/episode-committed', { ...EPISODE_ACTION, candidateLimit }) })
        .toThrow(/Episode action is inconsistent/)
    }
    expect(() => { ctx.emit('prompt-optimization/episode-committed', { ...EPISODE_ACTION, controllerLeaseGeneration: 0 }) })
      .toThrow(/positive safe Controller Lease generation/)
    expect(() => { ctx.emit('prompt-optimization/episode-committed', { ...EPISODE_ACTION, newRevision: 7 }) })
      .toThrow(/advance exactly one safe revision/)
  })
})

describe('Prompt Optimization continuation directive invariant', () => {
  it('accepts one atomic evidence-grounded direction', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/directive-committed', DIRECTIVE_ACTION) }).not.toThrow()
  })

  it('rejects two continuation decisions for the same Episode', async () => {
    const ctx = await setup()
    const firstDirective = {
      directiveId: DirectiveId(`directive-${'7'.repeat(64)}`),
      operation: 'mark_exhausted' as const,
      episodeId: EPISODE_ID,
      hypothesisId: HypothesisId('hypothesis-1'),
      targetClusterIds: [],
      evidenceRefs: [PROMPT_ARTIFACT],
      nextAction: 'stop' as const,
      committedRevision: 3,
    }
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        candidatePool: {
          episodes: [{ ...VALID.candidatePool.episodes[0]!, status: 'closed', closedRevision: 3 }],
          rankings: [],
        },
        directives: [
          firstDirective,
          { ...firstDirective, directiveId: DirectiveId(`directive-${'8'.repeat(64)}`) },
        ],
      })
    }).toThrow(/repeats a continuation decision for Episode/)
  })

  it('rejects inconsistent next actions, exhaustion targets, and revision transitions', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/directive-committed', { ...DIRECTIVE_ACTION, nextAction: 'stop' })
    }).toThrow(/transition is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/directive-committed', {
        ...DIRECTIVE_ACTION,
        operation: 'mark_exhausted',
        nextAction: 'stop',
        studyState: 'exhausted',
      })
    }).toThrow(/transition is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/directive-committed', { ...DIRECTIVE_ACTION, newRevision: 20 })
    }).toThrow(/advance exactly one safe revision/)
  })

  it('rejects malformed directive identities, evidence sets, and Lease metadata', async () => {
    const ctx = await setup()
    for (const invalid of [
      { ...DIRECTIVE_ACTION, actionId: DirectiveActionId('') },
      { ...DIRECTIVE_ACTION, directiveId: DirectiveId('') },
      { ...DIRECTIVE_ACTION, evidenceRefs: [] },
      { ...DIRECTIVE_ACTION, evidenceRefs: Array.from({ length: 9 }, () => PROMPT_ARTIFACT) },
      { ...DIRECTIVE_ACTION, evidenceRefs: [PROMPT_ARTIFACT, PROMPT_ARTIFACT] },
      { ...DIRECTIVE_ACTION, targetClusterIds: Array.from({ length: 9 }, (_, index) => `cluster-${index}`) },
      { ...DIRECTIVE_ACTION, targetClusterIds: ['cluster-1', 'cluster-1'] },
      { ...DIRECTIVE_ACTION, controllerLeaseGeneration: 0 },
    ]) expect(() => { ctx.emit('prompt-optimization/directive-committed', invalid) })
      .toThrow(/metadata is inconsistent/)
    for (const operation of ['reframe_hypothesis', 'switch_domain', 'mark_exhausted'] as const) {
      const action: ContinuationDirectiveAction = {
        ...DIRECTIVE_ACTION,
        operation,
        nextAction: operation === 'reframe_hypothesis' ? 'revise_hypothesis'
          : operation === 'switch_domain' ? 'propose_hypothesis' : 'stop',
        studyState: operation === 'mark_exhausted' ? 'exhausted' : 'exploring',
        targetClusterIds: operation === 'mark_exhausted' ? [] : ['cluster-model-suffix'],
        ...operation === 'mark_exhausted' ? {
          completionCertificate: exhaustionCertificate(DIRECTIVE_ACTION.directiveId, 19),
        } : {},
      }
      expect(() => { ctx.emit('prompt-optimization/directive-committed', action) }).not.toThrow()
    }
    expect(() => { ctx.emit('prompt-optimization/directive-committed', {
      ...DIRECTIVE_ACTION,
      operation: 'mark_exhausted',
      nextAction: 'stop',
      studyState: 'exhausted',
      targetClusterIds: [],
      completionCertificate: {
        ...exhaustionCertificate(DIRECTIVE_ACTION.directiveId, 19),
        studyRevision: 18,
      },
    }) }).toThrow(/exhaustion directive certificate is inconsistent/)
  })
})

describe('Prompt Optimization hypothesis invariant', () => {
  it('accepts a committed hypothesis action with its Controller Lease and one-revision transition', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', ACTION) }).not.toThrow()
  })

  it('rejects missing action, hypothesis, or Controller Lease identity', async () => {
    const ctx = await setup()
    for (const invalid of [
      { ...ACTION, actionId: HypothesisActionId('') },
      { ...ACTION, hypothesisId: HypothesisId('') },
      { ...ACTION, controllerLeaseId: ControllerLeaseId('') },
    ]) {
      expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', invalid) })
        .toThrow(/non-empty action, hypothesis, and Controller Lease identities/)
    }
  })

  it('rejects invalid hypothesis revisions and Lease generations', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', { ...ACTION, previousRevision: 0 })
    }).toThrow(/previous revision must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', { ...ACTION, newRevision: 5 })
    }).toThrow(/advance exactly one safe revision/)
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', { ...ACTION, controllerLeaseGeneration: 0 })
    }).toThrow(/positive safe Controller Lease generation/)
  })

  it('rejects operation and resulting-status mismatches', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', { ...ACTION, status: 'active' })
    }).toThrow(/status does not match its operation/)
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', {
        ...ACTION,
        operation: 'retire',
        status: 'proposed',
      })
    }).toThrow(/status does not match its operation/)
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', {
        ...ACTION,
        operation: 'revise',
        status: 'supported',
      })
    }).toThrow(/status does not match its operation/)
  })
})

describe('Prompt Optimization Candidate invariant', () => {
  it('accepts a consistent Candidate commit', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/candidate-committed', CANDIDATE_ACTION) }).not.toThrow()
  })

  it('rejects invalid revision, Prompt identity, lineage, and budget effects', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', { ...CANDIDATE_ACTION, newRevision: 6 })
    }).toThrow(/advance exactly one safe revision/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION, promptSha256: 'a'.repeat(64),
      })
    }).toThrow(/Prompt identity is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION, parentCandidateIds: [CANDIDATE_ID],
      })
    }).toThrow(/cannot parent itself/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION, budget: { name: 'candidates', committed: 1, remaining: -1 },
      })
    }).toThrow(/budget commit is invalid/)
  })

  it('rejects missing Candidate identities and invalid generations', async () => {
    const ctx = await setup()
    for (const invalid of [
      { ...CANDIDATE_ACTION, actionId: CandidateActionId('') },
      { ...CANDIDATE_ACTION, candidateId: CandidateId('') },
      { ...CANDIDATE_ACTION, hypothesisId: HypothesisId('') },
      { ...CANDIDATE_ACTION, controllerLeaseId: ControllerLeaseId('') },
    ]) {
      expect(() => { ctx.emit('prompt-optimization/candidate-committed', invalid) })
        .toThrow(/must record non-empty identities/)
    }
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', { ...CANDIDATE_ACTION, generation: 0 })
    }).toThrow(/Candidate generation must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION,
        controllerLeaseGeneration: 0,
      })
    }).toThrow(/positive safe Controller Lease generation/)
    for (const candidateOrdinal of [0, 9, 1.5]) {
      expect(() => { ctx.emit('prompt-optimization/candidate-committed', { ...CANDIDATE_ACTION, candidateOrdinal }) })
        .toThrow(/ordinal must be between 1 and 8/)
    }
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION, budget: { ...CANDIDATE_ACTION.budget, remaining: 1.5 },
      })
    }).toThrow(/budget commit is invalid/)
  })
})

describe('Prompt Optimization Evaluation invariant', () => {
  it('accepts all Evaluation scopes and validates common action fields', async () => {
    const ctx = await setup()
    for (const scope of ['screen-model', 'selection', 'development', 'protected'] as const) {
      expect(() => { emitEvaluationStarted(ctx, evaluationActionFor(scope)) }).not.toThrow()
    }
    for (const invalid of [
      { ...EVALUATION_ACTION, actionId: EvaluationActionId('') },
      { ...EVALUATION_ACTION, evaluationRunId: EvaluationRunId('') },
      { ...EVALUATION_ACTION, candidateId: CandidateId('') },
      { ...EVALUATION_ACTION, controllerLeaseId: ControllerLeaseId('') },
    ]) expect(() => { emitEvaluationStarted(ctx, invalid) }).toThrow(/non-empty identities/)
    for (const attempt of [0, 1.5]) {
      expect(() => { emitEvaluationStarted(ctx, { ...EVALUATION_ACTION, attempt }) }).toThrow(/attempt must be/)
    }
    expect(() => { emitEvaluationStarted(ctx, { ...EVALUATION_ACTION, controllerLeaseGeneration: 0 }) })
      .toThrow(/Lease generation/)
    expect(() => {
      const session = Session.create(SESSION_ID)
      const { jobId: _missingJobId, ...actionWithoutJob } = EVALUATION_ACTION
      ctx.emit('prompt-optimization/evaluation-started', {
        agent: { id: session.id, session } as Agent,
        action: actionWithoutJob,
      })
    })
      .toThrow(/must be running/)
    expect(() => { emitEvaluationStarted(ctx, { ...EVALUATION_ACTION, previousRevision: 0 }) })
      .toThrow(/previous revision/)
  })

  it('validates Evaluation reservation accounting and scope-operation pairing', async () => {
    const ctx = await setup()
    for (const invalid of [
      { ...EVALUATION_ACTION, budgets: [] },
      { ...EVALUATION_ACTION, budgets: [EVALUATION_ACTION.budgets[0]!, EVALUATION_ACTION.budgets[0]!] },
      { ...EVALUATION_ACTION, budgets: [{ name: 'model_calls' as const, reserved: 1, remaining: 1 }] },
      { ...EVALUATION_ACTION, budgets: [{ name: 'episodes' as const, reserved: 2, remaining: 5 }] },
      { ...EVALUATION_ACTION, budgets: [{ name: 'episodes' as const, reserved: 0, remaining: 5 }] },
      { ...EVALUATION_ACTION, budgets: [{ name: 'episodes' as const, reserved: 1, remaining: -1 }] },
    ]) expect(() => { emitEvaluationStarted(ctx, invalid) }).toThrow(/reservations are invalid/)
    for (const scope of ['screen-model', 'selection', 'development', 'protected'] as const) {
      const action = evaluationActionFor(scope)
      expect(() => { emitEvaluationStarted(ctx, { ...action, operation: 'recover' }) }).not.toThrow()
    }
    expect(() => { emitEvaluationStarted(ctx, { ...EVALUATION_ACTION, operation: 'evaluate_candidate' }) })
      .toThrow(/operation is inconsistent/)
  })

  it('validates every scope-specific evaluator metadata field', async () => {
    const ctx = await setup()
    for (const scope of ['screen-model', 'selection', 'development', 'protected'] as const) {
      const action = evaluationActionFor(scope)
      const key = scope === 'screen-model' ? 'screen' : scope
      const metadata = action[key]!
      const mutations: Array<Record<string, unknown>> = [
        { sampleCount: 0 }, { sampleCount: 1.5 }, { repeatCount: 2 },
        { repeatCount: scope === 'screen-model' ? 0 : 6 }, { evaluatorMaxTokens: 0 },
        { evaluatorMaxTokens: 1.5 }, { evaluatorTemperature: 3 }, { evaluatorProvider: '' },
        { evaluatorModel: ' ' }, { evaluatorReasoningEffort: ' ' },
      ]
      if (scope !== 'protected') mutations.push(
        { checkpointSha256: '0'.repeat(64) },
        { candidateSha256: '0'.repeat(64) },
        { manifestSha256: '0'.repeat(64) },
      )
      for (const mutation of mutations) {
        const changed = { ...action, [key]: { ...metadata, ...mutation } } as EvaluationAction
        if ('sampleCount' in mutation || 'repeatCount' in mutation) {
          // Keep reservation arithmetic valid so the metadata validator owns the failure.
          const item = changed[key]!
          const repeats = item.repeatCount
          const samples = item.sampleCount
          changed.budgets = changed.budgets.map(budget => budget.name === 'model_calls'
            ? { ...budget, reserved: Math.max(1, 2 * repeats) }
            : budget.name.endsWith('_samples')
              ? { ...budget, reserved: Math.max(1, 2 * samples * repeats) }
              : budget)
        }
        expect(() => { emitEvaluationStarted(ctx, changed) })
          .toThrow(/(reservations are invalid|evaluator (identity|metadata) is inconsistent)/)
      }
    }
  })
  it('accepts a running attempt only after its matching Session Event is appended', async () => {
    const ctx = await setup()
    const session = Session.create(SESSION_ID)
    const agent = { id: session.id, session } as Agent
    session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: EVALUATION_ACTION.actionId,
      studyId: EVALUATION_ACTION.studyId,
      evaluationRunId: EVALUATION_ACTION.evaluationRunId,
      candidateId: EVALUATION_ACTION.candidateId,
      attempt: EVALUATION_ACTION.attempt,
      jobId: EVALUATION_ACTION.jobId!,
      harnessSessionId: SESSION_ID,
      goalId: GOAL_ID,
      previousRevision: EVALUATION_ACTION.previousRevision,
      newRevision: EVALUATION_ACTION.newRevision,
    })
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', { agent, action: EVALUATION_ACTION })
    }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', {
        agent,
        action: {
          ...EVALUATION_ACTION,
          development: evaluatorMetadata(3),
        },
      })
    }).toThrow(/scope is inconsistent/)
  })

  it('rejects scope-inconsistent Evaluation budget names and Selection amounts', async () => {
    const ctx = await setup()
    const selectionAction: EvaluationAction = {
      ...EVALUATION_ACTION,
      operation: 'evaluate_candidate',
      evaluationScope: 'selection',
      evaluationProfile: 'selection-v1',
      budgets: [
        { name: 'episodes', reserved: 1, remaining: 5 },
        { name: 'model_calls', reserved: 1, remaining: 19 },
        { name: 'selection_samples', reserved: 4, remaining: 96 },
      ],
      selection: evaluatorMetadata(1),
    }
    const session = Session.create(SESSION_ID)
    const agent = { id: session.id, session } as Agent
    session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: selectionAction.actionId,
      studyId: selectionAction.studyId,
      evaluationRunId: selectionAction.evaluationRunId,
      candidateId: selectionAction.candidateId,
      attempt: selectionAction.attempt,
      jobId: selectionAction.jobId!,
      harnessSessionId: SESSION_ID,
      goalId: GOAL_ID,
      previousRevision: selectionAction.previousRevision,
      newRevision: selectionAction.newRevision,
    })
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', { agent, action: selectionAction })
    }).toThrow(/reservations are invalid/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', {
        agent,
        action: {
          ...selectionAction,
          budgets: [
            { name: 'episodes', reserved: 1, remaining: 5 },
            { name: 'model_calls', reserved: 4, remaining: 16 },
            { name: 'selection_samples', reserved: 8, remaining: 92 },
          ],
          selection: { ...selectionAction.selection!, repeatCount: 2 },
        },
      })
    }).toThrow(/Selection evaluator identity is inconsistent/)

    const settlementCtx = await setup()
    expect(() => {
      settlementCtx.emit('prompt-optimization/evaluation-settled', {
        ...EVALUATION_SETTLEMENT,
        evaluationScope: 'selection',
        evaluationProfile: 'selection-v1',
      })
    }).toThrow(/budgets are invalid/)
  })

  it('validates protected Gate operation, metadata, and running Job identity', async () => {
    const ctx = await setup()
    const session = Session.create(SESSION_ID)
    const agent = { id: session.id, session } as Agent
    session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: PROTECTED_ACTION.actionId,
      studyId: PROTECTED_ACTION.studyId,
      evaluationRunId: PROTECTED_ACTION.evaluationRunId,
      candidateId: PROTECTED_ACTION.candidateId,
      attempt: PROTECTED_ACTION.attempt,
      jobId: PROTECTED_ACTION.jobId!,
      harnessSessionId: SESSION_ID,
      goalId: GOAL_ID,
      previousRevision: PROTECTED_ACTION.previousRevision,
      newRevision: PROTECTED_ACTION.newRevision,
    })
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', { agent, action: PROTECTED_ACTION })
    }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', {
        agent,
        action: { ...PROTECTED_ACTION, operation: 'evaluate_candidate' },
      })
    }).toThrow(/operation is inconsistent with its scope/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', {
        agent,
        action: { ...PROTECTED_ACTION, protected: { ...PROTECTED_ACTION.protected!, sampleCount: 0 } },
      })
    }).toThrow(/protected evaluator metadata is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', {
        agent,
        action: {
          ...PROTECTED_ACTION,
          protected: { ...PROTECTED_ACTION.protected!, evaluatorTemperature: 2.1 },
        },
      })
    }).toThrow(/protected evaluator metadata is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', {
        agent,
        action: {
          ...PROTECTED_ACTION,
          budgets: [
            { name: 'gate_requests', reserved: 1, remaining: 3 },
            { name: 'model_calls', reserved: 4, remaining: 16 },
            { name: 'protected_runs', reserved: 1, remaining: 3 },
          ],
          protected: { ...PROTECTED_ACTION.protected!, repeatCount: 2 },
        },
      })
    }).toThrow(/protected evaluator metadata is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', {
        agent,
        action: { ...PROTECTED_ACTION, status: 'prepared' },
      })
    }).toThrow(/must be running with its Harness Job/)
  })

  it('accepts a redacted protected settlement and rejects malformed Gate decisions', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-settled', PROTECTED_SETTLEMENT)
    }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-settled', {
        ...PROTECTED_SETTLEMENT,
        metrics: [{ name: 'private_metric', value: 1 }],
      })
    }).toThrow(/completed Evaluation settlement is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-settled', {
        ...PROTECTED_SETTLEMENT,
        gateDecision: { ...PROTECTED_SETTLEMENT.gateDecision!, promoted: false },
      })
    }).toThrow(/protected Gate settlement is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-settled', {
        ...PROTECTED_SETTLEMENT,
        gateDecision: { ...PROTECTED_SETTLEMENT.gateDecision!, decisionHash: 'invalid' },
      })
    }).toThrow(/protected Gate settlement is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-settled', {
        ...PROTECTED_SETTLEMENT,
        gateDecision: { ...PROTECTED_SETTLEMENT.gateDecision!, repeatCount: 2 },
        budgets: [
          { name: 'gate_requests', committed: 1, released: 0, remaining: 3 },
          { name: 'model_calls', committed: 4, released: 0, remaining: 16 },
          { name: 'protected_runs', committed: 1, released: 0, remaining: 3 },
        ],
      })
    }).toThrow(/protected Gate settlement is inconsistent/)
  })

  it('validates Evaluation settlement identities, attempts, budgets, scope, and certificates', async () => {
    const ctx = await setup()
    for (const invalid of [
      { ...EVALUATION_SETTLEMENT, settlementId: EvaluationSettlementId('') },
      { ...EVALUATION_SETTLEMENT, evaluationRunId: EvaluationRunId('') },
      { ...EVALUATION_SETTLEMENT, candidateId: CandidateId('') },
    ]) expect(() => { ctx.emit('prompt-optimization/evaluation-settled', invalid) })
      .toThrow(/non-empty identities/)
    for (const attempt of [0, 1.5]) {
      expect(() => { ctx.emit('prompt-optimization/evaluation-settled', { ...EVALUATION_SETTLEMENT, attempt }) })
        .toThrow(/attempt must be/)
    }
    const {
      metrics: _failedMetrics,
      evidenceRef: _failedEvidenceRef,
      ...completedSettlementWithoutEvidence
    } = EVALUATION_SETTLEMENT
    const failed: EvaluationSettlement = {
      ...completedSettlementWithoutEvidence,
      status: 'failed', reasonCode: 'WORKER_FAILED',
      budgets: [{ name: 'episodes', committed: 0, released: 1, remaining: 6 }],
    }
    expect(() => { ctx.emit('prompt-optimization/evaluation-settled', failed) }).not.toThrow()
    const { reasonCode: _missingSettlementReason, ...failedWithoutReason } = failed
    for (const invalid of [
      failedWithoutReason,
      { ...failed, metrics: EVALUATION_SETTLEMENT.metrics! },
      { ...failed, evidenceRef: EVALUATION_SETTLEMENT.evidenceRef! },
      { ...failed, gateDecision: PROTECTED_SETTLEMENT.gateDecision! },
      { ...failed, budgets: [{ name: 'episodes' as const, committed: 0, released: 0, remaining: 6 }] },
    ]) expect(() => { ctx.emit('prompt-optimization/evaluation-settled', invalid) })
      .toThrow(/unsuccessful Evaluation settlement is inconsistent/)
    for (const invalid of [
      { ...EVALUATION_SETTLEMENT, budgets: [] },
      { ...EVALUATION_SETTLEMENT, budgets: [EVALUATION_SETTLEMENT.budgets[0]!, EVALUATION_SETTLEMENT.budgets[0]!] },
      { ...EVALUATION_SETTLEMENT, budgets: [{ name: 'model_calls' as const, committed: 1, released: 0, remaining: 1 }] },
      { ...EVALUATION_SETTLEMENT, budgets: [{ name: 'episodes' as const, committed: 1.5, released: 0, remaining: 5 }] },
    ]) expect(() => { ctx.emit('prompt-optimization/evaluation-settled', invalid) })
      .toThrow(/settlement budgets are invalid/)
    for (const [evaluationScope, evaluationProfile, budgets] of [
      ['screen', 'selection-v1', [
        { name: 'episodes', committed: 1, released: 0, remaining: 5 },
        { name: 'model_calls', committed: 1, released: 0, remaining: 5 },
        { name: 'screening_samples', committed: 1, released: 0, remaining: 5 },
      ]],
      ['selection', 'static-v1', [
        { name: 'episodes', committed: 1, released: 0, remaining: 5 },
        { name: 'model_calls', committed: 1, released: 0, remaining: 5 },
        { name: 'selection_samples', committed: 1, released: 0, remaining: 5 },
      ]],
      ['development', 'static-v1', [
        { name: 'episodes', committed: 1, released: 0, remaining: 5 },
        { name: 'model_calls', committed: 1, released: 0, remaining: 5 },
        { name: 'development_samples', committed: 1, released: 0, remaining: 5 },
      ]],
      ['protected', 'static-v1', [
        { name: 'gate_requests', committed: 1, released: 0, remaining: 5 },
        { name: 'model_calls', committed: 1, released: 0, remaining: 5 },
        { name: 'protected_runs', committed: 1, released: 0, remaining: 5 },
      ]],
    ] as const) {
      expect(() => { ctx.emit('prompt-optimization/evaluation-settled', {
        ...failed, evaluationScope, evaluationProfile, budgets: [...budgets],
      }) }).toThrow(/settlement scope is inconsistent/)
    }
    const {
      completionCertificate: _missingCompletionCertificate,
      ...protectedSettlementWithoutCertificate
    } = PROTECTED_SETTLEMENT
    expect(() => { ctx.emit('prompt-optimization/evaluation-settled', protectedSettlementWithoutCertificate) })
      .toThrow(/lacks its completion certificate/)
    expect(() => { ctx.emit('prompt-optimization/evaluation-settled', {
      ...failed, completionCertificate: COMPLETION_CERTIFICATE,
    }) }).toThrow(/non-passing settlement cannot carry/)
    for (const completionCertificate of [
      { ...COMPLETION_CERTIFICATE, certificateSha256: '0'.repeat(64) },
      { ...COMPLETION_CERTIFICATE, studyRevision: 0 },
      { ...COMPLETION_CERTIFICATE, goalId: GoalId('') },
      { ...COMPLETION_CERTIFICATE, metricsSummarySha256: 'invalid' },
    ]) expect(() => { ctx.emit('prompt-optimization/evaluation-settled', {
      ...PROTECTED_SETTLEMENT, completionCertificate,
    }) }).toThrow(/completion certificate is invalid/)
    expect(() => { ctx.emit('prompt-optimization/evaluation-settled', {
      ...PROTECTED_SETTLEMENT,
      completionCertificate: { ...COMPLETION_CERTIFICATE, studyRevision: 12 },
    }) }).toThrow(/pass certificate is inconsistent/)
  })

  it('rejects missing Job correlation and inconsistent terminal settlement fields', async () => {
    const ctx = await setup()
    const agent = { id: SESSION_ID, session: Session.create(SESSION_ID) } as Agent
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', { agent, action: EVALUATION_ACTION })
    }).toThrow(/lacks its Session Event/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-settled', {
        ...EVALUATION_SETTLEMENT,
        status: 'failed',
      })
    }).toThrow(/unsuccessful Evaluation settlement is inconsistent/)
  })

  it('rejects duplicate and mismatched Evaluation Session Events', async () => {
    const duplicateCtx = await setup()
    const duplicateAgent = agentWithEvaluationEvent(EVALUATION_ACTION)
    const event = duplicateAgent.session.events[0]
    if (event?.type !== 'prompt-optimization/evaluation-job') throw new Error('expected Evaluation Session Event')
    duplicateAgent.session.append('prompt-optimization/evaluation-job', event.data)
    expect(() => {
      duplicateCtx.emit('prompt-optimization/evaluation-started', { agent: duplicateAgent, action: EVALUATION_ACTION })
    }).toThrow(/repeats Evaluation Session Event/)

    const mismatchCtx = await setup()
    const mismatchAgent = agentWithEvaluationEvent(EVALUATION_ACTION)
    expect(() => {
      mismatchCtx.emit('prompt-optimization/evaluation-started', {
        agent: mismatchAgent, action: { ...EVALUATION_ACTION, newRevision: 7, previousRevision: 6 },
      })
    }).toThrow(/Session Event does not match/)
  })

  it('accepts partial Selection settlement only when committed and released units balance', async () => {
    const ctx = await setup()
    const failed: Observation = {
      ...VALID,
      revision: 9,
      evaluations: [{
        evaluationRunId: EVALUATION_RUN_ID,
        candidateId: CANDIDATE_ID,
        evaluationScope: 'selection',
        evaluationProfile: 'selection-v1',
        selectionManifestSha256: '5'.repeat(64),
        status: 'failed',
        attempt: 1,
        reasonCode: 'WORKER_FAILED',
        budgets: [
          { name: 'episodes', amount: 1, committed: 0, released: 1, reserved: 0, status: 'released' },
          { name: 'model_calls', amount: 2, committed: 1, released: 1, reserved: 0, status: 'partially_committed' },
          { name: 'selection_samples', amount: 4, committed: 2, released: 2, reserved: 0, status: 'partially_committed' },
        ],
      }],
      budget: { counters: [
        { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
        { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
        { name: 'model_calls', hardLimit: 20, used: 1, reserved: 0, remaining: 19 },
        { name: 'selection_samples', hardLimit: 100, used: 2, reserved: 0, remaining: 98 },
      ] },
    }
    expect(() => { ctx.emit('prompt-optimization/observed', failed) }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...failed,
        evaluations: [{
          ...failed.evaluations[0]!,
          budgets: failed.evaluations[0]!.budgets.map(budget => budget.name === 'model_calls'
            ? { ...budget, status: 'released' as const }
            : budget),
        }],
      })
    }).toThrow(/terminal Evaluation Run .* is inconsistent/)
  })

  it('requires active Evaluation state and reservation totals to match the observation', async () => {
    const ctx = await setup()
    const active: Observation = {
      ...VALID,
      state: 'job_running',
      evaluations: [{
        evaluationRunId: EVALUATION_RUN_ID,
        candidateId: CANDIDATE_ID,
        evaluationScope: 'screen',
        evaluationProfile: 'static-v1',
        status: 'running',
        attempt: 1,
        budgets: [{
          name: 'episodes', amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved',
        }],
      }],
      budget: { counters: [
        { name: 'episodes', hardLimit: 8, used: 2, reserved: 1, remaining: 5 },
        { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
      ] },
      allowedActions: [{ kind: 'recover', mode: 'execute', reason: 'Recover a lost Job.' }],
    }
    expect(() => { ctx.emit('prompt-optimization/observed', active) }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...active,
        budget: { counters: [
          { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
          { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
        ] },
      })
    }).toThrow(/reservation total is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', { ...active, state: 'exploring' })
    }).toThrow(/state does not match its active Evaluation Run count/)
  })
})

describe('Prompt Optimization Controller Lease invariant', () => {
  it('accepts a commit when the matching unique Session Event exists', async () => {
    const ctx = await setup()
    const agent = agentWithControllerEvent()
    agent.session.append('session/end-seed', {})
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', { agent, action: CONTROLLER_ACTION })
    }).not.toThrow()
  })

  it('rejects missing or mismatched Session Events', async () => {
    const ctx = await setup()
    const missingSession = Session.create(SESSION_ID)
    const missingAgent = { id: missingSession.id, session: missingSession } as Agent
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent: missingAgent,
        action: CONTROLLER_ACTION,
      })
    }).toThrow(/lacks its Session Event/)

    const mismatchedAgent = agentWithControllerEvent()
    const mismatched = { ...CONTROLLER_ACTION, leaseGeneration: 2 }
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent: mismatchedAgent,
        action: mismatched,
      })
    }).toThrow(/Session Event does not match/)
  })

  it('rejects invalid Controller Lease revisions, generations, status, and Session ownership', async () => {
    const ctx = await setup()
    const agent = agentWithControllerEvent()
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, newRevision: 5 },
      })
    }).toThrow(/advance exactly one safe revision/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, leaseGeneration: 0 },
      })
    }).toThrow(/generation must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, actionId: ControllerLeaseActionId('') },
      })
    }).toThrow(/must record non-empty identities/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, status: 'released' },
      })
    }).toThrow(/status does not match its operation/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, operation: 'release', status: 'active' },
      })
    }).toThrow(/status does not match its operation/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, harnessSessionId: SessionId('session-other') },
      })
    }).toThrow(/targets a different Harness Session/)
  })
  it('rejects duplicate Controller Lease Session Events for one action', async () => {
    const ctx = await setup()
    const agent = agentWithControllerEvent()
    const duplicate = agent.session.events[0]
    if (duplicate?.type !== 'prompt-optimization/controller-change') {
      throw new Error('expected Controller Lease Session Event')
    }
    agent.session.append('prompt-optimization/controller-change', duplicate.data)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', { agent, action: CONTROLLER_ACTION })
    }).toThrow(/repeats Controller Lease Session Event/)
  })

})
