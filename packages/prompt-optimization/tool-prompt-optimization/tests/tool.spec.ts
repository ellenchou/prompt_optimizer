import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { GoalId } from '@deepseek-ai/dsh-goal'
import { CallId } from '@deepseek-ai/dsh-llm'
import {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  CandidatePoolActionId,
  CompletionCertificateId,
  EpisodeActionId,
  EpisodeId,
  ControllerLeaseId,
  DirectiveActionId,
  DirectiveId,
  EvaluationActionId,
  EvaluationRunId,
  EvaluatorBackendId,
  HypothesisActionId,
  HypothesisId,
  PromptOptimizationService,
  StudyId,
  type ControllerLeaseAction,
  type ContinuationDirectiveAction,
  type ContinuationDirectiveRequest,
  type EvaluationAction,
  type EvaluationRecoveryRequest,
  type ExperimentAction,
  type ExperimentRequest,
  type GateRequest,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
} from '@deepseek-ai/dsh-prompt-optimization'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolPromptOptimization from '@deepseek-ai/dsh-tool-prompt-optimization'

const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'
const SIGNAL = new AbortController().signal
const EVIDENCE_REF = ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)
const LEASE_ID = ControllerLeaseId(`controller-lease-${'c'.repeat(64)}`)
const OBSERVED_EPISODE_ID = EpisodeId(`episode-${'1'.repeat(64)}`)
const OBSERVED_CANDIDATE_ID = CandidateId(`candidate-${'d'.repeat(64)}`)
const OBSERVED_PROMPT_SHA256 = 'e'.repeat(64)
const OBSERVED_PROMPT_REF = ArtifactRef(`artifact:sha256:${OBSERVED_PROMPT_SHA256}`)
const CHECKPOINT_SHA256 = 'a'.repeat(64)
const CHECKPOINT_REF = ArtifactRef(`artifact:sha256:${CHECKPOINT_SHA256}`)
const EVALUATOR_BACKEND_ID = EvaluatorBackendId('online_evaluator')
const CAUSAL_REFLECTION = {
  schemaVersion: 1 as const,
  prioritizedFailingClusters: [],
  unclusteredFailureCount: 0,
  parseFailureCount: 0,
  candidateHardValidityBps: 10_000,
  deltaCombinedScoreBps: { overall: 500, target: 1_000, guard: 0 },
  transitionCounts: { fixedBadcase: 1, newRegression: 0, persistentFailure: 0 },
}
const EVALUATOR_METADATA = {
  evaluatorBackendId: EVALUATOR_BACKEND_ID,
  evaluatorEvidenceGrade: 'authoritative' as const,
  evaluatorExecutionMode: 'online' as const,
  evaluatorExecutionIdentity: {
    provider: 'mock-provider',
    model: 'mock-model',
    max_tokens: 4096,
  },
  evaluatorProvider: 'mock-provider',
  evaluatorModel: 'mock-model',
  evaluatorMaxTokens: 4096,
}
const SESSION = Session.create(SessionId('tool-prompt-optimization-agent'))
const AGENT = { id: SESSION.id, session: SESSION } as Agent
const OBSERVATION: Observation = {
  schemaVersion: 12,
  studyId: StudyId('segmentation-v1'),
  revision: 3,
  state: 'exploring',
  objective: 'Improve Chinese product-query segmentation precision.',
  prompt: { sha256: CHECKPOINT_SHA256, artifactRef: CHECKPOINT_REF },
  aggregateMetrics: [{ name: 'current_score_bps', value: 8340 }],
  failureClusters: [{
    clusterId: 'cluster-model-suffix',
    label: 'model suffix boundaries',
    count: 18,
    rateBps: 1500,
    evidenceRef: EVIDENCE_REF,
  }],
  hypotheses: [{
    hypothesisId: HypothesisId('hypothesis-1'),
    status: 'active',
    statement: 'Explicit suffix counterexamples may reduce over-segmentation.',
    falsificationCondition: 'Reject if the cluster score does not improve by 50 bps.',
    targetClusterIds: ['cluster-model-suffix'],
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'c'.repeat(64)}`)],
  }],
  candidatePool: { episodes: [{
    episodeId: OBSERVED_EPISODE_ID,
    hypothesisId: HypothesisId('hypothesis-1'),
    status: 'open',
    candidateLimit: 3,
    candidateIds: [OBSERVED_CANDIDATE_ID],
    createdRevision: 3,
  }], rankings: [] },
  frontier: { candidates: [{
    candidateId: OBSERVED_CANDIDATE_ID,
    episodeId: OBSERVED_EPISODE_ID,
    candidateOrdinal: 1,
    hypothesisId: HypothesisId('hypothesis-1'),
    status: 'materialized',
    generation: 1,
    parentCandidateIds: [],
    prompt: { sha256: OBSERVED_PROMPT_SHA256, artifactRef: OBSERVED_PROMPT_REF },
  }] },
  evaluations: [],
  causalLedger: [],
  finalistDecisions: [],
  directives: [],
  promotion: null,
  completionCertificate: null,
  budget: { counters: [
    { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
    { name: 'candidates', hardLimit: 32, used: 7, reserved: 0, remaining: 25 },
  ] },
  controller: { status: 'owned', leaseGeneration: 1 },
  allowedActions: [
    { kind: 'propose_hypothesis', mode: 'execute', reason: 'The study accepts a hypothesis mutation.' },
    { kind: 'request_experiment', mode: 'execute', reason: 'The study accepts one Candidate materialization.' },
  ],
  artifactRefs: [
    EVIDENCE_REF,
    ArtifactRef(`artifact:sha256:${'c'.repeat(64)}`),
    CHECKPOINT_REF,
    OBSERVED_PROMPT_REF,
  ],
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

class StubPromptOptimizationService extends PromptOptimizationService {
  override listDatasetSources(): Promise<never> { return Promise.reject(new Error('unused')) }
  override previewDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }

  readonly agents: Agent[] = []
  readonly observations: ObserveRequest[] = []
  readonly hypothesisCalls: HypothesisRequest[] = []
  readonly directiveCalls: ContinuationDirectiveRequest[] = []
  readonly experimentCalls: ExperimentRequest[] = []
  readonly recoveryCalls: EvaluationRecoveryRequest[] = []
  readonly gateCalls: GateRequest[] = []

  async observe(agent: Agent, request: ObserveRequest): Promise<Observation> {
    this.agents.push(agent)
    this.observations.push(request)
    return OBSERVATION
  }

  async commitControllerLease(): Promise<ControllerLeaseAction> {
    throw new Error('Controller Lease mutation is not used by the model tool Consumer')
  }

  async commitHypothesis(agent: Agent, request: HypothesisRequest): Promise<HypothesisAction> {
    this.agents.push(agent)
    this.hypothesisCalls.push(request)
    return {
      schemaVersion: 1,
      actionId: HypothesisActionId(`hypothesis-action-${'a'.repeat(64)}`),
      studyId: request.studyId,
      hypothesisId: request.hypothesisId,
      operation: request.operation,
      status: request.operation === 'retire' ? 'retired' : 'proposed',
      controllerLeaseId: LEASE_ID,
      controllerLeaseGeneration: 1,
      previousRevision: request.expectedRevision,
      newRevision: request.expectedRevision + 1,
    }
  }

  async commitDirective(
    agent: Agent,
    request: ContinuationDirectiveRequest,
  ): Promise<ContinuationDirectiveAction> {
    this.agents.push(agent)
    this.directiveCalls.push(request)
    const nextAction = request.operation === 'continue'
      ? 'open_episode'
      : request.operation === 'reframe_hypothesis'
        ? 'revise_hypothesis'
        : request.operation === 'switch_domain'
          ? 'propose_hypothesis'
          : 'stop'
    const directiveId = DirectiveId(`directive-${'6'.repeat(64)}`)
    return {
      schemaVersion: 1,
      actionId: DirectiveActionId(`directive-action-${'5'.repeat(64)}`),
      directiveId,
      studyId: request.studyId,
      operation: request.operation,
      episodeId: request.episodeId,
      hypothesisId: HypothesisId('hypothesis-1'),
      targetClusterIds: request.targetClusterIds,
      evidenceRefs: request.evidenceRefs,
      nextAction,
      studyState: request.operation === 'mark_exhausted' ? 'exhausted' : 'exploring',
      ...request.operation === 'mark_exhausted' ? {
        completionCertificate: {
          schemaVersion: 1 as const,
          certificateId: CompletionCertificateId(`completion-certificate-${'3'.repeat(64)}`),
          certificateSha256: '3'.repeat(64),
          studyId: request.studyId,
          studyRevision: request.expectedRevision + 1,
          terminalState: 'exhausted' as const,
          outcome: 'exhausted' as const,
          directiveId,
          episodeId: request.episodeId,
          hypothesisId: HypothesisId('hypothesis-1'),
          reasonCodes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT' as const],
          insufficientBudgetNames: ['model_calls'],
          goalId: GoalId('goal-prompt-optimization'),
          goalObjectiveSha256: '4'.repeat(64),
          exhaustionSummarySha256: '5'.repeat(64),
          budgetAuditSha256: '6'.repeat(64),
          artifactManifestSha256: '7'.repeat(64),
        },
      } : {},
      controllerLeaseId: LEASE_ID,
      controllerLeaseGeneration: 1,
      previousRevision: request.expectedRevision,
      newRevision: request.expectedRevision + 1,
    }
  }

  async commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction> {
    this.agents.push(agent)
    this.experimentCalls.push(request)
    if (request.operation === 'open_episode') {
      return {
        schemaVersion: 1,
        actionId: EpisodeActionId(`episode-action-${'3'.repeat(64)}`),
        studyId: request.studyId,
        operation: 'open_episode',
        episodeId: EpisodeId(`episode-${'4'.repeat(64)}`),
        hypothesisId: request.hypothesisId,
        status: 'open',
        candidateLimit: request.candidateLimit,
        candidateCount: 0,
        controllerLeaseId: LEASE_ID,
        controllerLeaseGeneration: 1,
        previousRevision: request.expectedRevision,
        newRevision: request.expectedRevision + 1,
      }
    }
    if (request.operation === 'select_candidates' || request.operation === 'select_finalist') {
      const reportSha256 = '9'.repeat(64)
      return {
        schemaVersion: 1,
        actionId: CandidatePoolActionId(`candidate-pool-action-${'8'.repeat(64)}`),
        studyId: request.studyId,
        operation: request.operation,
        episodeId: request.episodeId,
        status: request.operation === 'select_candidates' ? 'shortlisted' : 'finalist_selected',
        selectedCandidateIds: [OBSERVED_CANDIDATE_ID, CandidateId(`candidate-${'7'.repeat(64)}`)],
        ...request.operation === 'select_finalist' ? { finalistCandidateId: OBSERVED_CANDIDATE_ID } : {},
        reportRef: ArtifactRef(`artifact:sha256:${reportSha256}`),
        reportSha256,
        controllerLeaseId: LEASE_ID,
        controllerLeaseGeneration: 1,
        previousRevision: request.expectedRevision,
        newRevision: request.expectedRevision + 1,
      }
    }
    if (request.operation === 'screen_candidate'
      || request.operation === 'evaluate_candidate'
      || request.operation === 'evaluate_finalist') {
      return this.evaluationAction(
        request.studyId,
        request.expectedRevision,
        request.candidateId,
        request.operation,
        undefined,
        undefined,
        request.evaluationProfile,
      )
    }
    if (request.operation !== 'materialize_candidate') throw new Error('unexpected experiment operation')
    const promptSha256 = 'e'.repeat(64)
    return {
      schemaVersion: 1,
      actionId: CandidateActionId(`candidate-action-${'d'.repeat(64)}`),
      studyId: request.studyId,
      operation: 'materialize_candidate',
      candidateId: CandidateId(`candidate-${'f'.repeat(64)}`),
      episodeId: request.episodeId,
      candidateOrdinal: 1,
      hypothesisId: request.hypothesisId,
      status: 'materialized',
      generation: 1,
      parentCandidateIds: request.parentCandidateIds,
      promptArtifactRef: ArtifactRef(`artifact:sha256:${promptSha256}`),
      promptSha256,
      budget: { name: 'candidates', committed: 1, remaining: 24 },
      controllerLeaseId: LEASE_ID,
      controllerLeaseGeneration: 1,
      previousRevision: request.expectedRevision,
      newRevision: request.expectedRevision + 1,
    }
  }

  async requestGate(agent: Agent, request: GateRequest): Promise<EvaluationAction> {
    this.agents.push(agent)
    this.gateCalls.push(request)
    return {
      schemaVersion: 1,
      actionId: EvaluationActionId(`evaluation-action-${'7'.repeat(64)}`),
      studyId: request.studyId,
      operation: 'request_gate',
      evaluationRunId: EvaluationRunId(`evaluation-run-${'8'.repeat(64)}`),
      candidateId: request.candidateId,
      evaluationScope: 'protected',
      evaluationProfile: 'protected-v1',
      status: 'running',
      attempt: 1,
      jobId: 'prompt-optimization-evaluation-3' as NonNullable<EvaluationAction['jobId']>,
      budgets: [
        { name: 'gate_requests', reserved: 1, remaining: 3 },
        { name: 'model_calls', reserved: 6, remaining: 12 },
        { name: 'protected_runs', reserved: 1, remaining: 3 },
      ],
      protected: {
        sampleCount: 2,
        repeatCount: 3,
        ...EVALUATOR_METADATA,
      },
      controllerLeaseId: LEASE_ID,
      controllerLeaseGeneration: 1,
      previousRevision: request.expectedRevision,
      newRevision: request.expectedRevision + 1,
    }
  }

  async authorizeGoalCompletion(): Promise<never> {
    throw new Error('Goal completion authorization is outside this test')
  }

  async recoverEvaluation(agent: Agent, request: EvaluationRecoveryRequest): Promise<EvaluationAction> {
    this.agents.push(agent)
    this.recoveryCalls.push(request)
    return this.evaluationAction(
      request.studyId,
      request.expectedRevision,
      OBSERVED_CANDIDATE_ID,
      'recover',
      request.evaluationRunId,
      2,
    )
  }

  private evaluationAction(
    studyId: StudyId,
    previousRevision: number,
    candidateId: CandidateId,
    operation: 'screen_candidate' | 'evaluate_candidate' | 'evaluate_finalist' | 'recover',
    evaluationRunId = EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`),
    attempt = 1,
    evaluationProfile: EvaluationAction['evaluationProfile'] = operation === 'evaluate_candidate'
      ? 'selection-v1'
      : operation === 'evaluate_finalist'
        ? 'dev-v1'
        : 'static-v1',
  ): EvaluationAction {
    return {
      schemaVersion: 1,
      actionId: EvaluationActionId(`evaluation-${operation === 'recover' ? 'recovery' : 'action'}-${'2'.repeat(64)}`),
      studyId,
      operation,
      evaluationRunId,
      candidateId,
      evaluationScope: operation === 'evaluate_candidate'
        ? 'selection'
        : operation === 'evaluate_finalist'
          ? 'development'
          : 'screen',
      evaluationProfile,
      status: 'running',
      attempt,
      jobId: `prompt-optimization-evaluation-${attempt}` as NonNullable<EvaluationAction['jobId']>,
      budgets: operation === 'evaluate_candidate'
        ? [
          { name: 'episodes', reserved: 1, remaining: 4 },
          { name: 'model_calls', reserved: 6, remaining: 14 },
          { name: 'selection_samples', reserved: 12, remaining: 88 },
        ]
        : operation === 'evaluate_finalist'
          ? [
            { name: 'episodes', reserved: 1, remaining: 1 },
            { name: 'model_calls', reserved: 6, remaining: 14 },
            { name: 'development_samples', reserved: 12, remaining: 188 },
          ]
          : evaluationProfile === 'opt-train-screen-v1'
            ? [
              { name: 'episodes', reserved: 1, remaining: 5 },
              { name: 'model_calls', reserved: 2, remaining: 18 },
              { name: 'screening_samples', reserved: 4, remaining: 96 },
            ]
            : [{ name: 'episodes', reserved: 1, remaining: 5 }],
      ...evaluationProfile === 'opt-train-screen-v1' ? {
        screen: {
          checkpointArtifactRef: CHECKPOINT_REF,
          checkpointSha256: CHECKPOINT_SHA256,
          candidateArtifactRef: OBSERVED_PROMPT_REF,
          candidateSha256: OBSERVED_PROMPT_SHA256,
          manifestArtifactRef: ArtifactRef(`artifact:sha256:${'8'.repeat(64)}`),
          manifestSha256: '8'.repeat(64),
          sampleCount: 2,
          repeatCount: 1,
          ...EVALUATOR_METADATA,
        },
      } : {},
      ...operation === 'evaluate_finalist' ? {
        development: {
          checkpointArtifactRef: CHECKPOINT_REF,
          checkpointSha256: CHECKPOINT_SHA256,
          candidateArtifactRef: OBSERVED_PROMPT_REF,
          candidateSha256: OBSERVED_PROMPT_SHA256,
          manifestArtifactRef: ArtifactRef(`artifact:sha256:${'6'.repeat(64)}`),
          manifestSha256: '6'.repeat(64),
          sampleCount: 2,
          repeatCount: 3,
          ...EVALUATOR_METADATA,
        },
      } : {},
      ...operation === 'evaluate_candidate' ? {
        selection: {
          checkpointArtifactRef: CHECKPOINT_REF,
          checkpointSha256: CHECKPOINT_SHA256,
          candidateArtifactRef: OBSERVED_PROMPT_REF,
          candidateSha256: OBSERVED_PROMPT_SHA256,
          manifestArtifactRef: ArtifactRef(`artifact:sha256:${'9'.repeat(64)}`),
          manifestSha256: '9'.repeat(64),
          sampleCount: 2,
          repeatCount: 3,
          ...EVALUATOR_METADATA,
        },
      } : {},
      controllerLeaseId: LEASE_ID,
      controllerLeaseGeneration: 1,
      previousRevision,
      newRevision: previousRevision + 1,
    }
  }
}

async function setup() {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(StubPromptOptimizationService)
  const fiber = await ctx.plugin(ToolPromptOptimization)
  return { ctx, fiber }
}

function text(result: { content: Array<{ type: string; text?: string }> }): string {
  return result.content.filter(block => block.type === 'text').map(block => block.text).join('')
}

function proposeArguments() {
  return {
    study_id: 'segmentation-v1',
    expected_revision: 3,
    idempotency_key: 'agent-propose-1',
    operation: 'propose',
    hypothesis_id: 'hypothesis-2',
    statement: 'Long enough statement for structural validation.',
    falsification_condition: 'Reject when the cluster score fails to improve.',
    target_cluster_ids: ['cluster-model-suffix'],
    evidence_refs: [EVIDENCE_REF],
    rationale: 'Cluster evidence motivates this bounded hypothesis update.',
  }
}

function experimentArguments() {
  return {
    study_id: 'segmentation-v1',
    expected_revision: 5,
    idempotency_key: 'agent-candidate-1',
    operation: 'materialize_candidate',
    episode_id: OBSERVED_EPISODE_ID,
    hypothesis_id: 'hypothesis-1',
    parent_candidate_ids: [],
    candidate_prompt: 'Segment product model suffixes only when the suffix is a standalone token.',
    evidence_refs: [EVIDENCE_REF],
    rationale: 'This bounded Prompt directly tests the active suffix-boundary hypothesis.',
  }
}

function gateArguments() {
  return {
    study_id: 'segmentation-v1',
    expected_revision: 9,
    idempotency_key: 'agent-gate-1',
    candidate_id: OBSERVED_CANDIDATE_ID,
    evidence_refs: [EVIDENCE_REF],
    rationale: 'Selection evidence qualifies the sole finalist for protected evaluation.',
  }
}

function screenArguments() {
  return {
    study_id: 'segmentation-v1',
    expected_revision: 5,
    idempotency_key: 'agent-screen-projection',
    operation: 'screen_candidate' as const,
    candidate_id: OBSERVED_CANDIDATE_ID,
    evaluation_profile: 'opt-train-screen-v1' as const,
    evidence_refs: [EVIDENCE_REF],
    rationale: 'Run one bounded model-backed Screen.',
  }
}

function evaluationAction(overrides: Partial<EvaluationAction> = {}): EvaluationAction {
  return {
    schemaVersion: 1,
    actionId: EvaluationActionId(`evaluation-action-${'4'.repeat(64)}`),
    studyId: StudyId('segmentation-v1'),
    operation: 'screen_candidate',
    evaluationRunId: EvaluationRunId(`evaluation-run-${'5'.repeat(64)}`),
    candidateId: OBSERVED_CANDIDATE_ID,
    evaluationScope: 'screen',
    evaluationProfile: 'static-v1',
    status: 'running',
    attempt: 1,
    budgets: [{ name: 'episodes', reserved: 1, remaining: 4 }],
    controllerLeaseId: LEASE_ID,
    controllerLeaseGeneration: 1,
    previousRevision: 5,
    newRevision: 6,
    ...overrides,
  }
}

describe('prompt_optimization_observe tool', () => {
  it('projects only blind study facts and carries the revision fence', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('observe-1'),
      name: 'prompt_optimization_observe',
      arguments: { study_id: 'segmentation-v1', expected_revision: 3 },
    })
    const rendered = text(result)
    expect(result.isError).toBe(false)
    expect(rendered).toContain('"kind": "propose_hypothesis"')
    expect(rendered).toContain('"mode": "execute"')
    expect(rendered).toContain(`"candidate_id": "${OBSERVED_CANDIDATE_ID}"`)
    expect(rendered).toContain(`"artifact_ref": "${OBSERVED_PROMPT_REF}"`)
    expect(rendered).not.toContain(SECRET)
    expect((ctx.promptOptimization as StubPromptOptimizationService).agents[0]).toBe(AGENT)
    expect((ctx.promptOptimization as StubPromptOptimizationService).observations[0]).toMatchObject({
      studyId: 'segmentation-v1',
      expectedRevision: 3,
    })
  })

  it('publishes explicit hypothesis-capable guidance and both tools', async () => {
    const { ctx } = await setup()
    const assembly = await ctx.systemPrompt.assemble()
    expect(assembly.sections.find(section => section.name === 'tool:prompt-optimization')?.text)
      .toContain('human-approved protected Gate')
    expect(assembly.tools.map(tool => tool.name).sort()).toEqual([
      'prompt_optimization_directive',
      'prompt_optimization_experiment',
      'prompt_optimization_hypothesis',
      'prompt_optimization_observe',
      'prompt_optimization_recover',
      'prompt_optimization_request_gate',
    ])
  })

  it('removes the guidance and all tools on plugin disposal', async () => {
    const { ctx, fiber } = await setup()
    await fiber.dispose()
    const assembly = await ctx.systemPrompt.assemble()
    expect(assembly.sections.some(section => section.name === 'tool:prompt-optimization')).toBe(false)
    expect(assembly.tools.map(tool => tool.name)).toEqual([])
  })
})

describe('prompt_optimization_hypothesis tool', () => {
  it('commits a validated hypothesis and returns the action revision transition', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-1'),
      name: 'prompt_optimization_hypothesis',
      arguments: proposeArguments(),
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).agents[0]).toBe(AGENT)
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls[0]).toMatchObject({
      studyId: 'segmentation-v1',
      expectedRevision: 3,
      idempotencyKey: 'agent-propose-1',
      operation: 'propose',
      hypothesisId: 'hypothesis-2',
    })
    const rendered = text(result)
    expect(rendered).toContain('"action_id": "hypothesis-action-')
    expect(rendered).toContain('"previous_revision": 3')
    expect(rendered).toContain('"new_revision": 4')
    expect(rendered).not.toContain(SECRET)
  })

  it('retires an existing hypothesis without replacement fields', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-retire'),
      name: 'prompt_optimization_hypothesis',
      arguments: {
        study_id: 'segmentation-v1',
        expected_revision: 3,
        idempotency_key: 'agent-retire-1',
        operation: 'retire',
        hypothesis_id: 'hypothesis-1',
        evidence_refs: [`artifact:sha256:${'c'.repeat(64)}`],
        rationale: 'The current evidence supports closing this hypothesis.',
      },
    })
    expect(result.isError).toBe(false)
    expect(text(result)).toContain('"status": "retired"')
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls[0])
      .toMatchObject({ operation: 'retire', hypothesisId: 'hypothesis-1' })
  })

  it('rejects a stale revision fence before crossing the service boundary', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-stale'),
      name: 'prompt_optimization_hypothesis',
      arguments: { ...proposeArguments(), expected_revision: 0, idempotency_key: 'agent-stale' },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('expected_revision must be a positive safe integer')
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
  })

  it('rejects an invalid evidence ref before crossing the service boundary', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-ref'),
      name: 'prompt_optimization_hypothesis',
      arguments: { ...proposeArguments(), idempotency_key: 'agent-forbidden-ref', evidence_refs: ['file:///tmp/protected.json'] },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('evidence_refs must use opaque artifact references')
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
  })

  it('rejects a missing or malformed hypothesis id before calling the service', async () => {
    const { ctx } = await setup()
    const missing = proposeArguments() as Record<string, unknown>
    delete missing.hypothesis_id
    const missingResult = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-missing-id'),
      name: 'prompt_optimization_hypothesis',
      arguments: missing,
    })
    expect(missingResult.isError).toBe(true)

    const malformedResult = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-id'),
      name: 'prompt_optimization_hypothesis',
      arguments: { ...proposeArguments(), idempotency_key: 'agent-bad-id', hypothesis_id: '../escape' },
    })
    expect(malformedResult.isError).toBe(true)
    expect(text(malformedResult)).toContain('hypothesis_id must be a valid hypothesis identity')
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
  })

  it('rejects invalid Unicode in hypothesis text before calling the service', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-invalid-unicode'),
      name: 'prompt_optimization_hypothesis',
      arguments: { ...proposeArguments(), statement: 'Invalid hypothesis statement \ud800' },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('statement must contain valid Unicode text')
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
  })

  it('rejects operation-specific replacement fields on retire', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-retire-fields'),
      name: 'prompt_optimization_hypothesis',
      arguments: {
        study_id: 'segmentation-v1',
        expected_revision: 3,
        idempotency_key: 'agent-retire-fields',
        operation: 'retire',
        hypothesis_id: 'hypothesis-1',
        statement: 'This field must not be accepted for retirement.',
        evidence_refs: [`artifact:sha256:${'c'.repeat(64)}`],
        rationale: 'The current evidence supports closing this hypothesis.',
      },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('retire does not accept')
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
  })
})

describe('prompt_optimization_directive tool', () => {
  it('commits one continuation decision without executing the next action', async () => {
    const { ctx } = await setup()
    const args = {
      study_id: 'segmentation-v1',
      expected_revision: 18,
      idempotency_key: 'agent-continue-1',
      operation: 'continue' as const,
      episode_id: OBSERVED_EPISODE_ID,
      target_cluster_ids: ['cluster-model-suffix'],
      evidence_refs: [EVIDENCE_REF],
      rationale: 'Continue the search from aggregate causal and finalist evidence.',
    }
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('directive-1'),
      name: 'prompt_optimization_directive',
      arguments: args,
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).directiveCalls[0]).toMatchObject({
      operation: 'continue',
      episodeId: OBSERVED_EPISODE_ID,
      targetClusterIds: ['cluster-model-suffix'],
    })
    expect(text(result)).toContain('"next_action": "open_episode"')
    const definition = ctx.tools.get('prompt_optimization_directive')!
    expect(definition.isConcurrencySafe?.(args)).toBe(false)
    expect(definition.presentCall?.(args)).toEqual({
      card: 'generic',
      title: 'Commit Prompt Optimization direction: continue',
      kind: 'execute',
      rawInput: 'segmentation-v1',
    })
  })

  it('commits a terminal exhausted direction with no target cluster', async () => {
    const { ctx } = await setup()
    const args = {
      study_id: 'segmentation-v1',
      expected_revision: 18,
      idempotency_key: 'agent-exhausted-1',
      operation: 'mark_exhausted' as const,
      episode_id: OBSERVED_EPISODE_ID,
      target_cluster_ids: [],
      evidence_refs: [EVIDENCE_REF],
      rationale: 'Aggregate evidence leaves no bounded continuation direction.',
    }
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('directive-exhausted'),
      name: 'prompt_optimization_directive',
      arguments: args,
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).directiveCalls[0])
      .toMatchObject({ operation: 'mark_exhausted', targetClusterIds: [] })
    const output = text(result)
    expect(output).toContain('"study_state": "exhausted"')
    expect(output).toContain('"outcome": "exhausted"')
    expect(output).toContain('"insufficient_budget_names": [')
    expect(output).toContain('"model_calls"')
  })

  it('rejects invalid operation-specific clusters and evidence before the service call', async () => {
    const common = {
      study_id: 'segmentation-v1',
      expected_revision: 18,
      idempotency_key: 'agent-directive-invalid',
      episode_id: OBSERVED_EPISODE_ID,
      target_cluster_ids: ['cluster-model-suffix'],
      evidence_refs: [EVIDENCE_REF],
      rationale: 'Choose one next direction from aggregate evidence.',
    }
    const cases = [
      [{ ...common, operation: 'continue', target_cluster_ids: [] }, 'require at least one target cluster'],
      [{ ...common, operation: 'mark_exhausted' as const }, 'requires an empty target_cluster_ids array'],
      [{ ...common, operation: 'continue' as const, episode_id: 'episode-invalid' }, 'episode_id must be a valid Episode identity'],
      [{ ...common, operation: 'continue' as const, target_cluster_ids: Array.from({ length: 9 }, (_, index) => `cluster-${index}`) }, 'target_cluster_ids must contain at most 8 unique cluster identities'],
      [{ ...common, operation: 'continue' as const, target_cluster_ids: ['cluster-model-suffix', 'cluster-model-suffix'] }, 'target_cluster_ids must contain at most 8 unique cluster identities'],
      [{ ...common, operation: 'continue' as const, target_cluster_ids: ['../cluster'] }, 'target_cluster_ids must contain at most 8 unique cluster identities'],
      [{ ...common, operation: 'continue' as const, evidence_refs: [] }, 'evidence_refs must contain at most 8 unique opaque artifact references'],
      [{ ...common, operation: 'continue' as const, evidence_refs: Array.from({ length: 9 }, (_, index) => `artifact:sha256:${index.toString(16).repeat(64)}`) }, 'evidence_refs must contain at most 8 unique opaque artifact references'],
      [{ ...common, operation: 'continue' as const, evidence_refs: [EVIDENCE_REF, EVIDENCE_REF] }, 'evidence_refs must contain at most 8 unique opaque artifact references'],
      [{ ...common, operation: 'continue' as const, evidence_refs: ['private-path'] }, 'evidence_refs must contain at most 8 unique opaque artifact references'],
      [{ ...common, operation: 'continue' as const, rationale: 'Invalid rationale \ud800' }, 'rationale must contain valid Unicode text'],
      [{ ...common, operation: 'continue' as const, rationale: '   ' }, 'rationale must be non-empty'],
    ] as const
    for (const [arguments_, message] of cases) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        agent: AGENT,
        callId: CallId(`directive-invalid-${message}`),
        name: 'prompt_optimization_directive',
        arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).directiveCalls).toHaveLength(0)
    }
  })
})

describe('prompt_optimization_experiment tool', () => {
  it('describes operation-specific fields without implying ranking fields may be mixed', async () => {
    const { ctx } = await setup()
    const schema = ctx.tools.schemas().find(candidate => candidate.name === 'prompt_optimization_experiment')
    expect(schema?.description).toContain('omit every other operation-specific field')
    const parameters = JSON.stringify(schema?.parameters)
    expect(parameters).toContain('Omit for open_episode, screen_candidate, evaluate_candidate, and evaluate_finalist')
    expect(parameters).toContain('Use only with open_episode: maximum CandidatePool size')
    expect(parameters).toContain('Use only with open_episode or materialize_candidate')
    expect(parameters).toContain('Use only with materialize_candidate: ordered in-Study parents')
    expect(parameters).toContain('Use only with materialize_candidate: bounded Prompt')
    expect(parameters).toContain('screen_candidate, evaluate_candidate, or evaluate_finalist: materialized Candidate')
    expect(parameters).toContain('Omit for open_episode, materialize_candidate, select_candidates, and select_finalist')
  })

  it('opens one bounded CandidatePool Episode', async () => {
    const { ctx } = await setup()
    const args = {
      study_id: 'segmentation-v1',
      expected_revision: 4,
      idempotency_key: 'agent-episode-1',
      operation: 'open_episode',
      hypothesis_id: 'hypothesis-1',
      candidate_limit: 3,
      evidence_refs: [EVIDENCE_REF],
      rationale: 'Open a bounded CandidatePool for this hypothesis.',
    }
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('episode-1'),
      name: 'prompt_optimization_experiment',
      arguments: args,
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls[0])
      .toMatchObject({ operation: 'open_episode', hypothesisId: 'hypothesis-1', candidateLimit: 3 })
    expect(text(result)).toContain('"operation": "open_episode"')
    expect(text(result)).toContain('"candidate_limit": 3')
    expect(ctx.tools.get('prompt_optimization_experiment')?.presentCall?.(args)).toEqual({
      card: 'generic',
      title: 'Open Prompt Optimization Episode',
      kind: 'execute',
      rawInput: 'segmentation-v1',
    })
  })

  it('rejects incomplete, mixed, or out-of-range Episode requests before the service call', async () => {
    const base = {
      study_id: 'segmentation-v1', expected_revision: 4, idempotency_key: 'episode-invalid',
      operation: 'open_episode' as const, hypothesis_id: 'hypothesis-1', candidate_limit: 3,
      evidence_refs: [EVIDENCE_REF], rationale: 'Open a bounded CandidatePool.',
    }
    const missingHypothesis = { ...base } as Record<string, unknown>
    delete missingHypothesis.hypothesis_id
    const missingLimit = { ...base } as Record<string, unknown>
    delete missingLimit.candidate_limit
    const cases: Array<[Record<string, unknown>, string]> = [
      [missingHypothesis, 'open_episode requires hypothesis_id and candidate_limit'],
      [missingLimit, 'open_episode requires hypothesis_id and candidate_limit'],
      [{ ...base, episode_id: OBSERVED_EPISODE_ID }, 'open_episode does not accept Candidate or Evaluation fields'],
      [{ ...base, parent_candidate_ids: [] }, 'open_episode does not accept Candidate or Evaluation fields'],
      [{ ...base, candidate_prompt: 'Not accepted for an Episode.' }, 'open_episode does not accept Candidate or Evaluation fields'],
      [{ ...base, candidate_id: OBSERVED_CANDIDATE_ID }, 'open_episode does not accept Candidate or Evaluation fields'],
      [{ ...base, evaluation_profile: 'selection-v1' }, 'open_episode does not accept Candidate or Evaluation fields'],
      [{ ...base, hypothesis_id: '../hypothesis' }, 'hypothesis_id must be a valid hypothesis identity'],
      [{ ...base, candidate_limit: 1 }, 'candidate_limit must be an integer from 2 through 8'],
      [{ ...base, candidate_limit: 9 }, 'candidate_limit must be an integer from 2 through 8'],
      [{ ...base, candidate_limit: 2.5 }, '"candidate_limit" must be an integer'],
    ]
    for (const [arguments_, message] of cases) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL, agent: AGENT, callId: CallId(`episode-invalid-${message}-${String(arguments_.candidate_limit)}`),
        name: 'prompt_optimization_experiment', arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('rejects incomplete or mixed Candidate materialization requests before the service call', async () => {
    const {
      episode_id: _episodeId,
      hypothesis_id: _hypothesisId,
      parent_candidate_ids: _parentCandidateIds,
      candidate_prompt: _candidatePrompt,
      ...common
    } = experimentArguments()
    const cases: Array<[Record<string, unknown>, string]> = [
      [{ ...common, hypothesis_id: _hypothesisId, parent_candidate_ids: _parentCandidateIds, candidate_prompt: _candidatePrompt }, 'materialize_candidate requires episode_id, hypothesis_id, parent_candidate_ids, and candidate_prompt'],
      [{ ...common, episode_id: _episodeId, parent_candidate_ids: _parentCandidateIds, candidate_prompt: _candidatePrompt }, 'materialize_candidate requires episode_id, hypothesis_id, parent_candidate_ids, and candidate_prompt'],
      [{ ...common, episode_id: _episodeId, hypothesis_id: _hypothesisId, candidate_prompt: _candidatePrompt }, 'materialize_candidate requires episode_id, hypothesis_id, parent_candidate_ids, and candidate_prompt'],
      [{ ...common, episode_id: _episodeId, hypothesis_id: _hypothesisId, parent_candidate_ids: _parentCandidateIds }, 'materialize_candidate requires episode_id, hypothesis_id, parent_candidate_ids, and candidate_prompt'],
    ]
    cases.push(
      [{ ...experimentArguments(), candidate_id: OBSERVED_CANDIDATE_ID }, 'materialize_candidate does not accept candidate_id or evaluation_profile'],
      [{ ...experimentArguments(), evaluation_profile: 'selection-v1' }, 'materialize_candidate does not accept candidate_id or evaluation_profile'],
      [{ ...experimentArguments(), episode_id: 'episode-invalid' }, 'episode_id must be a valid Episode identity'],
    )
    for (const [index, [arguments_, message]] of cases.entries()) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL, agent: AGENT, callId: CallId(`materialize-invalid-${index}`),
        name: 'prompt_optimization_experiment', arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('rejects incomplete, mixed, or malformed CandidatePool ranking requests before the service call', async () => {
    const base = {
      study_id: 'segmentation-v1', expected_revision: 10, idempotency_key: 'ranking-invalid',
      operation: 'select_candidates' as const, episode_id: OBSERVED_EPISODE_ID,
      evidence_refs: [EVIDENCE_REF], rationale: 'Rank completed Candidate evidence.',
    }
    const missingEpisode = { ...base } as Record<string, unknown>
    delete missingEpisode.episode_id
    const missingFinalistEpisode = { ...base, operation: 'select_finalist' } as Record<string, unknown>
    delete missingFinalistEpisode.episode_id
    const cases: Array<[Record<string, unknown>, string]> = [
      [missingEpisode, 'select_candidates requires episode_id'],
      [missingFinalistEpisode, 'select_finalist requires episode_id'],
      [{ ...base, hypothesis_id: 'hypothesis-1' }, 'select_candidates accepts only episode_id and common experiment fields'],
      [{ ...base, candidate_limit: 2 }, 'select_candidates accepts only episode_id and common experiment fields'],
      [{ ...base, parent_candidate_ids: [] }, 'select_candidates accepts only episode_id and common experiment fields'],
      [{ ...base, candidate_prompt: 'Not accepted for ranking.' }, 'select_candidates accepts only episode_id and common experiment fields'],
      [{ ...base, candidate_id: OBSERVED_CANDIDATE_ID }, 'select_candidates accepts only episode_id and common experiment fields'],
      [{ ...base, evaluation_profile: 'selection-v1' }, 'select_candidates accepts only episode_id and common experiment fields'],
      [{ ...base, episode_id: 'episode-invalid' }, 'episode_id must be a valid Episode identity'],
    ]
    for (const [index, [arguments_, message]] of cases.entries()) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL, agent: AGENT, callId: CallId(`ranking-invalid-${index}`),
        name: 'prompt_optimization_experiment', arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('commits deterministic Screen Top-K and Pareto CandidatePool actions', async () => {
    const { ctx } = await setup()
    for (const [operation, title] of [
      ['select_candidates', 'Select Prompt Optimization Candidates'],
      ['select_finalist', 'Select Prompt Optimization Finalist'],
    ] as const) {
      const args = {
        study_id: 'segmentation-v1',
        expected_revision: 10,
        idempotency_key: `agent-${operation}`,
        operation,
        episode_id: `episode-${'1'.repeat(64)}`,
        evidence_refs: [EVIDENCE_REF],
        rationale: 'Commit deterministic CandidatePool ranking from completed aggregate evidence.',
      }
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        agent: AGENT,
        callId: CallId(operation),
        name: 'prompt_optimization_experiment',
        arguments: args,
      })
      expect(result.isError).toBe(false)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls.at(-1))
        .toMatchObject({ operation, episodeId: `episode-${'1'.repeat(64)}` })
      expect(text(result)).toContain(`"operation": "${operation}"`)
      expect(text(result)).toContain('"report_ref": "artifact:sha256:')
      expect(ctx.tools.get('prompt_optimization_experiment')?.presentCall?.(args)).toEqual({
        card: 'generic', title, kind: 'execute', rawInput: 'segmentation-v1',
      })
    }
  })

  it('materializes a Candidate without returning Prompt content', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('experiment-1'),
      name: 'prompt_optimization_experiment',
      arguments: experimentArguments(),
    })
    expect(result.isError).toBe(false)
    const service = ctx.promptOptimization as StubPromptOptimizationService
    expect(service.agents[0]).toBe(AGENT)
    expect(service.experimentCalls[0]).toMatchObject({
      studyId: 'segmentation-v1',
      expectedRevision: 5,
      idempotencyKey: 'agent-candidate-1',
      operation: 'materialize_candidate',
      hypothesisId: 'hypothesis-1',
      parentCandidateIds: [],
    })
    const rendered = text(result)
    expect(rendered).toContain('"candidate_id": "candidate-')
    expect(rendered).toContain('"prompt_artifact_ref": "artifact:sha256:')
    expect(rendered).toContain('"remaining": 24')
    expect(rendered).not.toContain(experimentArguments().candidate_prompt)
  })

  it('rejects invalid lineage, Prompt, evidence, and rationale before the service call', async () => {
    const cases = [
      [{ ...experimentArguments(), study_id: '../escape' }, 'study_id must be a valid Prompt Optimization study id'],
      [{ ...experimentArguments(), expected_revision: 0 }, 'expected_revision must be a positive safe integer'],
      [{ ...experimentArguments(), idempotency_key: '../escape' }, 'idempotency_key must be a retry-safe identifier'],
      [{ ...experimentArguments(), hypothesis_id: '../escape' }, 'hypothesis_id must be a valid hypothesis identity'],
      [{
        ...experimentArguments(),
        parent_candidate_ids: Array.from({ length: 9 }, (_, index) => `candidate-${String(index).repeat(64)}`),
      }, 'parent_candidate_ids cannot exceed 8 entries'],
      [{ ...experimentArguments(), parent_candidate_ids: ['candidate-invalid'] }, 'parent_candidate_ids must contain unique Candidate identities'],
      [{ ...experimentArguments(), parent_candidate_ids: [`candidate-${'1'.repeat(64)}`, `candidate-${'1'.repeat(64)}`] }, 'parent_candidate_ids must contain unique Candidate identities'],
      [{ ...experimentArguments(), candidate_prompt: 'short' }, 'candidate_prompt must contain at least 10 characters of substance'],
      [{ ...experimentArguments(), candidate_prompt: 'Candidate Prompt with invalid surrogate \ud800' }, 'candidate_prompt must contain valid Unicode text'],
      [{ ...experimentArguments(), evidence_refs: [] }, 'evidence_refs must contain in-study opaque artifact references'],
      [{ ...experimentArguments(), rationale: '   ' }, 'rationale must be non-empty'],
    ] as const
    for (const [arguments_, message] of cases) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        agent: AGENT,
        callId: CallId(`experiment-invalid-${message}`),
        name: 'prompt_optimization_experiment',
        arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('rejects oversized multibyte Prompt content before persistence', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('experiment-oversized'),
      name: 'prompt_optimization_experiment',
      arguments: { ...experimentArguments(), candidate_prompt: '界'.repeat(43_691) },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('candidate_prompt cannot exceed 131072 UTF-8 bytes')
    expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
  })

  it('exposes exclusive write presentation metadata', async () => {
    const { ctx } = await setup()
    const definition = ctx.tools.get('prompt_optimization_experiment')!
    expect(definition.isConcurrencySafe?.(experimentArguments())).toBe(false)
    expect(definition.presentCall?.(experimentArguments())).toEqual({
      card: 'generic',
      title: 'Materialize Prompt Optimization Candidate',
      kind: 'execute',
      rawInput: 'segmentation-v1',
    })
  })
})

describe('Prompt Optimization Screen and recovery tools', () => {
  it('starts one Screen Evaluation and returns its durable run plus Harness Job identity', async () => {
    const { ctx } = await setup()
    const args = {
      study_id: 'segmentation-v1',
      expected_revision: 5,
      idempotency_key: 'agent-screen-1',
      operation: 'screen_candidate',
      candidate_id: OBSERVED_CANDIDATE_ID,
      evaluation_profile: 'opt-train-screen-v1',
      evidence_refs: [EVIDENCE_REF],
      rationale: 'Run one structural Screen before choosing the next action.',
    }
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('screen-1'),
      name: 'prompt_optimization_experiment',
      arguments: args,
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls[0])
      .toMatchObject({
        operation: 'screen_candidate',
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationProfile: 'opt-train-screen-v1',
      })
    expect(text(result)).toContain('"operation": "screen_candidate"')
    expect(text(result)).toContain('"evaluation_run_id": "evaluation-run-')
    expect(text(result)).toContain('"job_id": "prompt-optimization-evaluation-1"')
    expect(text(result)).toContain('"screen"')
    expect(text(result)).toContain('"name": "screening_samples"')
    expect(ctx.tools.get('prompt_optimization_experiment')?.presentCall?.(args)).toEqual({
      card: 'generic',
      title: 'Start Prompt Optimization Screen Evaluation',
      kind: 'execute',
      rawInput: 'segmentation-v1',
    })
  })

  it('maps an advisory Screen request to the service evidence grade', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('screen-advisory-1'),
      name: 'prompt_optimization_experiment',
      arguments: {
        study_id: 'segmentation-v1',
        expected_revision: 5,
        idempotency_key: 'agent-screen-advisory-1',
        operation: 'screen_candidate',
        candidate_id: OBSERVED_CANDIDATE_ID,
        evaluation_profile: 'opt-train-screen-v1',
        evidence_grade: 'advisory',
        evidence_refs: [EVIDENCE_REF],
        rationale: 'Run one low-cost advisory Screen probe.',
      },
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls[0])
      .toMatchObject({
        operation: 'screen_candidate',
        evidenceGrade: 'advisory',
      })
  })

  it('rejects mixed or malformed Screen fields before calling the service', async () => {
    const cases = [
      [{
        study_id: 'segmentation-v1', expected_revision: 5, idempotency_key: 'screen-missing',
        operation: 'screen_candidate', evidence_refs: [EVIDENCE_REF], rationale: 'Run Screen.',
      }, 'screen_candidate requires candidate_id and evaluation_profile'],
      [{
        study_id: 'segmentation-v1', expected_revision: 5, idempotency_key: 'screen-invalid',
        operation: 'screen_candidate', candidate_id: '../candidate', evaluation_profile: 'opt-train-screen-v1',
        evidence_refs: [EVIDENCE_REF], rationale: 'Run Screen.',
      }, 'candidate_id must be a valid Candidate identity'],
      [{
        study_id: 'segmentation-v1', expected_revision: 5, idempotency_key: 'screen-mixed',
        operation: 'screen_candidate', candidate_id: OBSERVED_CANDIDATE_ID, evaluation_profile: 'opt-train-screen-v1',
        hypothesis_id: 'hypothesis-1', evidence_refs: [EVIDENCE_REF], rationale: 'Run Screen.',
      }, 'screen_candidate does not accept Candidate materialization fields'],
    ] as const
    for (const [arguments_, message] of cases) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        agent: AGENT,
        callId: CallId(`screen-invalid-${message}`),
        name: 'prompt_optimization_experiment',
        arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('rejects every invalid Screen profile and mixed field path', async () => {
    const base = {
      study_id: 'segmentation-v1', expected_revision: 5, idempotency_key: 'screen-invalid-path',
      operation: 'screen_candidate' as const, candidate_id: OBSERVED_CANDIDATE_ID,
      evaluation_profile: 'opt-train-screen-v1' as const,
      evidence_refs: [EVIDENCE_REF], rationale: 'Run one bounded Screen.',
    }
    const missingCandidate = { ...base } as Record<string, unknown>
    delete missingCandidate.candidate_id
    const missingProfile = { ...base } as Record<string, unknown>
    delete missingProfile.evaluation_profile
    const cases: Array<[Record<string, unknown>, string]> = [
      [missingCandidate, 'screen_candidate requires candidate_id and evaluation_profile'],
      [missingProfile, 'screen_candidate requires candidate_id and evaluation_profile'],
      [{ ...base, evaluation_profile: 'selection-v1' }, 'screen_candidate requires evaluation_profile opt-train-screen-v1'],
      [{ ...base, episode_id: OBSERVED_EPISODE_ID }, 'screen_candidate does not accept Candidate materialization fields'],
      [{ ...base, candidate_limit: 2 }, 'screen_candidate does not accept Candidate materialization fields'],
      [{ ...base, hypothesis_id: 'hypothesis-1' }, 'screen_candidate does not accept Candidate materialization fields'],
      [{ ...base, parent_candidate_ids: [] }, 'screen_candidate does not accept Candidate materialization fields'],
      [{ ...base, candidate_prompt: 'Not accepted by Screen.' }, 'screen_candidate does not accept Candidate materialization fields'],
    ]
    for (const [index, [arguments_, message]] of cases.entries()) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL, agent: AGENT, callId: CallId(`screen-path-${index}`),
        name: 'prompt_optimization_experiment', arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('starts one paired Selection Evaluation with the closed selection-v1 profile', async () => {
    const { ctx } = await setup()
    const args = {
      study_id: 'segmentation-v1',
      expected_revision: 7,
      idempotency_key: 'agent-selection-1',
      operation: 'evaluate_candidate',
      candidate_id: OBSERVED_CANDIDATE_ID,
      evaluation_profile: 'selection-v1',
      evidence_refs: [EVIDENCE_REF],
      rationale: 'Compare the screened Candidate with the frozen checkpoint.',
    }
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('selection-1'),
      name: 'prompt_optimization_experiment',
      arguments: args,
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls[0])
      .toMatchObject({
        operation: 'evaluate_candidate',
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationProfile: 'selection-v1',
      })
    expect(text(result)).toContain('"operation": "evaluate_candidate"')
    expect(text(result)).toContain('"evaluation_scope": "selection"')
    expect(text(result)).toContain('"name": "model_calls"')
    expect(ctx.tools.get('prompt_optimization_experiment')?.presentCall?.(args)).toEqual({
      card: 'generic',
      title: 'Start Prompt Optimization Selection Evaluation',
      kind: 'execute',
      rawInput: 'segmentation-v1',
    })
  })

  it('rejects Screen-only evidence_grade on authoritative funnel operations', async () => {
    const cases = [
      {
        study_id: 'segmentation-v1', expected_revision: 5, idempotency_key: 'materialize-advisory',
        operation: 'materialize_candidate', episode_id: OBSERVED_EPISODE_ID,
        hypothesis_id: 'hypothesis-1', parent_candidate_ids: [], candidate_prompt: 'Candidate prompt.',
        evidence_grade: 'advisory', evidence_refs: [EVIDENCE_REF], rationale: 'Materialize one Candidate.',
      },
      {
        study_id: 'segmentation-v1', expected_revision: 7, idempotency_key: 'selection-advisory',
        operation: 'evaluate_candidate', candidate_id: OBSERVED_CANDIDATE_ID,
        evaluation_profile: 'selection-v1', evidence_grade: 'advisory',
        evidence_refs: [EVIDENCE_REF], rationale: 'Evaluate one shortlisted Candidate.',
      },
      {
        study_id: 'segmentation-v1', expected_revision: 10, idempotency_key: 'development-advisory',
        operation: 'evaluate_finalist', candidate_id: OBSERVED_CANDIDATE_ID,
        evaluation_profile: 'dev-v1', evidence_grade: 'advisory',
        evidence_refs: [EVIDENCE_REF], rationale: 'Evaluate one Pareto finalist.',
      },
    ] as const
    for (const [index, arguments_] of cases.entries()) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        agent: AGENT,
        callId: CallId(`non-screen-advisory-${index}`),
        name: 'prompt_optimization_experiment',
        arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain('evidence_grade is Screen-only')
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('rejects a mismatched Selection profile before calling the service', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('selection-invalid-profile'),
      name: 'prompt_optimization_experiment',
      arguments: {
        study_id: 'segmentation-v1',
        expected_revision: 7,
        idempotency_key: 'selection-invalid-profile',
        operation: 'evaluate_candidate',
        candidate_id: OBSERVED_CANDIDATE_ID,
        evaluation_profile: 'opt-train-screen-v1',
        evidence_refs: [EVIDENCE_REF],
        rationale: 'Attempt a mismatched profile.',
      },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('evaluate_candidate requires evaluation_profile selection-v1')
    expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
  })

  it('rejects every incomplete or mixed Selection Evaluation field path', async () => {
    const base = {
      study_id: 'segmentation-v1', expected_revision: 7, idempotency_key: 'selection-invalid-path',
      operation: 'evaluate_candidate' as const, candidate_id: OBSERVED_CANDIDATE_ID,
      evaluation_profile: 'selection-v1' as const,
      evidence_refs: [EVIDENCE_REF], rationale: 'Evaluate one shortlisted Candidate.',
    }
    const missingCandidate = { ...base } as Record<string, unknown>
    delete missingCandidate.candidate_id
    const missingProfile = { ...base } as Record<string, unknown>
    delete missingProfile.evaluation_profile
    const cases: Array<[Record<string, unknown>, string]> = [
      [missingCandidate, 'evaluate_candidate requires candidate_id and evaluation_profile'],
      [missingProfile, 'evaluate_candidate requires candidate_id and evaluation_profile'],
      [{ ...base, episode_id: OBSERVED_EPISODE_ID }, 'evaluate_candidate does not accept Candidate materialization fields'],
      [{ ...base, candidate_limit: 2 }, 'evaluate_candidate does not accept Candidate materialization fields'],
      [{ ...base, hypothesis_id: 'hypothesis-1' }, 'evaluate_candidate does not accept Candidate materialization fields'],
      [{ ...base, parent_candidate_ids: [] }, 'evaluate_candidate does not accept Candidate materialization fields'],
      [{ ...base, candidate_prompt: 'Not accepted by Selection.' }, 'evaluate_candidate does not accept Candidate materialization fields'],
      [{ ...base, candidate_id: 'candidate-invalid' }, 'candidate_id must be a valid Candidate identity'],
    ]
    for (const [index, [arguments_, message]] of cases.entries()) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL, agent: AGENT, callId: CallId(`selection-path-${index}`),
        name: 'prompt_optimization_experiment', arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('starts one independent K-repeat dev Evaluation for the Pareto finalist', async () => {
    const { ctx } = await setup()
    const args = {
      study_id: 'segmentation-v1',
      expected_revision: 16,
      idempotency_key: 'agent-development-1',
      operation: 'evaluate_finalist',
      candidate_id: OBSERVED_CANDIDATE_ID,
      evaluation_profile: 'dev-v1',
      evidence_refs: [EVIDENCE_REF],
      rationale: 'Validate the Pareto finalist on the independent dev split.',
    }
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('development-1'),
      name: 'prompt_optimization_experiment',
      arguments: args,
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls[0])
      .toMatchObject({
        operation: 'evaluate_finalist',
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationProfile: 'dev-v1',
      })
    expect(text(result)).toContain('"operation": "evaluate_finalist"')
    expect(text(result)).toContain('"evaluation_scope": "development"')
    expect(text(result)).toContain('"repeat_count": 3')
    expect(ctx.tools.get('prompt_optimization_experiment')?.presentCall?.(args)).toEqual({
      card: 'generic',
      title: 'Start Prompt Optimization Finalist Dev Evaluation',
      kind: 'execute',
      rawInput: 'segmentation-v1',
    })
  })

  it('rejects malformed or mixed dev Evaluation fields before calling the service', async () => {
    const cases = [
      [{
        study_id: 'segmentation-v1', expected_revision: 16, idempotency_key: 'dev-profile',
        operation: 'evaluate_finalist', candidate_id: OBSERVED_CANDIDATE_ID,
        evaluation_profile: 'selection-v1', evidence_refs: [EVIDENCE_REF], rationale: 'Run dev.',
      }, 'evaluate_finalist requires candidate_id and evaluation_profile dev-v1'],
      [{
        study_id: 'segmentation-v1', expected_revision: 16, idempotency_key: 'dev-id',
        operation: 'evaluate_finalist', candidate_id: 'candidate-invalid',
        evaluation_profile: 'dev-v1', evidence_refs: [EVIDENCE_REF], rationale: 'Run dev.',
      }, 'candidate_id must be a valid Candidate identity'],
      [{
        study_id: 'segmentation-v1', expected_revision: 16, idempotency_key: 'dev-mixed',
        operation: 'evaluate_finalist', candidate_id: OBSERVED_CANDIDATE_ID,
        evaluation_profile: 'dev-v1', episode_id: OBSERVED_EPISODE_ID,
        evidence_refs: [EVIDENCE_REF], rationale: 'Run dev.',
      }, 'evaluate_finalist does not accept Episode or Candidate materialization fields'],
    ] as const
    for (const [arguments_, message] of cases) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        agent: AGENT,
        callId: CallId(`development-invalid-${message}`),
        name: 'prompt_optimization_experiment',
        arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('rejects every incomplete or mixed finalist dev Evaluation field path', async () => {
    const base = {
      study_id: 'segmentation-v1', expected_revision: 16, idempotency_key: 'dev-invalid-path',
      operation: 'evaluate_finalist' as const, candidate_id: OBSERVED_CANDIDATE_ID,
      evaluation_profile: 'dev-v1' as const,
      evidence_refs: [EVIDENCE_REF], rationale: 'Evaluate the Pareto finalist on dev.',
    }
    const missingCandidate = { ...base } as Record<string, unknown>
    delete missingCandidate.candidate_id
    const missingProfile = { ...base } as Record<string, unknown>
    delete missingProfile.evaluation_profile
    const cases: Array<[Record<string, unknown>, string]> = [
      [missingCandidate, 'evaluate_finalist requires candidate_id and evaluation_profile dev-v1'],
      [missingProfile, 'evaluate_finalist requires candidate_id and evaluation_profile dev-v1'],
      [{ ...base, episode_id: OBSERVED_EPISODE_ID }, 'evaluate_finalist does not accept Episode or Candidate materialization fields'],
      [{ ...base, candidate_limit: 2 }, 'evaluate_finalist does not accept Episode or Candidate materialization fields'],
      [{ ...base, hypothesis_id: 'hypothesis-1' }, 'evaluate_finalist does not accept Episode or Candidate materialization fields'],
      [{ ...base, parent_candidate_ids: [] }, 'evaluate_finalist does not accept Episode or Candidate materialization fields'],
      [{ ...base, candidate_prompt: 'Not accepted by dev Evaluation.' }, 'evaluate_finalist does not accept Episode or Candidate materialization fields'],
    ]
    for (const [index, [arguments_, message]] of cases.entries()) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL, agent: AGENT, callId: CallId(`dev-path-${index}`),
        name: 'prompt_optimization_experiment', arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
    }
  })

  it('projects every public Evaluation metadata family and omits an unbound Job identity', async () => {
    const { ctx } = await setup()
    const service = ctx.promptOptimization as StubPromptOptimizationService
    vi.spyOn(service, 'requestGate').mockResolvedValue(evaluationAction({
      operation: 'request_gate',
      evaluationScope: 'protected',
      evaluationProfile: 'protected-v1',
      budgets: [
        { name: 'gate_requests', reserved: 1, remaining: 3 },
        { name: 'protected_runs', reserved: 1, remaining: 3 },
      ],
      screen: {
        checkpointArtifactRef: CHECKPOINT_REF,
        checkpointSha256: CHECKPOINT_SHA256,
        candidateArtifactRef: OBSERVED_PROMPT_REF,
        candidateSha256: OBSERVED_PROMPT_SHA256,
        manifestArtifactRef: ArtifactRef(`artifact:sha256:${'1'.repeat(64)}`),
        manifestSha256: '1'.repeat(64),
        sampleCount: 2,
        repeatCount: 1,
        evaluatorBackendId: EVALUATOR_BACKEND_ID,
        evaluatorEvidenceGrade: 'authoritative',
        evaluatorExecutionMode: 'online',
        evaluatorExecutionIdentity: { provider: 'provider', model: 'screen-model', max_tokens: 1024 },
        evaluatorProvider: 'provider',
        evaluatorModel: 'screen-model',
        evaluatorMaxTokens: 1024,
      },
      selection: {
        checkpointArtifactRef: CHECKPOINT_REF,
        checkpointSha256: CHECKPOINT_SHA256,
        candidateArtifactRef: OBSERVED_PROMPT_REF,
        candidateSha256: OBSERVED_PROMPT_SHA256,
        manifestArtifactRef: ArtifactRef(`artifact:sha256:${'2'.repeat(64)}`),
        manifestSha256: '2'.repeat(64),
        sampleCount: 2,
        repeatCount: 3,
        evaluatorBackendId: EVALUATOR_BACKEND_ID,
        evaluatorEvidenceGrade: 'authoritative',
        evaluatorExecutionMode: 'online',
        evaluatorExecutionIdentity: { provider: 'provider', model: 'selection-model', max_tokens: 1024 },
        evaluatorProvider: 'provider',
        evaluatorModel: 'selection-model',
        evaluatorMaxTokens: 1024,
      },
      development: {
        checkpointArtifactRef: CHECKPOINT_REF,
        checkpointSha256: CHECKPOINT_SHA256,
        candidateArtifactRef: OBSERVED_PROMPT_REF,
        candidateSha256: OBSERVED_PROMPT_SHA256,
        manifestArtifactRef: ArtifactRef(`artifact:sha256:${'3'.repeat(64)}`),
        manifestSha256: '3'.repeat(64),
        sampleCount: 2,
        repeatCount: 3,
        evaluatorBackendId: EVALUATOR_BACKEND_ID,
        evaluatorEvidenceGrade: 'authoritative',
        evaluatorExecutionMode: 'online',
        evaluatorExecutionIdentity: { provider: 'provider', model: 'dev-model', max_tokens: 1024 },
        evaluatorProvider: 'provider',
        evaluatorModel: 'dev-model',
        evaluatorMaxTokens: 1024,
      },
      protected: {
        sampleCount: 2,
        repeatCount: 3,
        evaluatorBackendId: EVALUATOR_BACKEND_ID,
        evaluatorEvidenceGrade: 'authoritative',
        evaluatorExecutionMode: 'online',
        evaluatorExecutionIdentity: { provider: 'provider', model: 'protected-model', max_tokens: 1024 },
        evaluatorProvider: 'provider',
        evaluatorModel: 'protected-model',
        evaluatorMaxTokens: 1024,
      },
    }))
    const result = await ctx.tools.execute({
      signal: SIGNAL, agent: AGENT, callId: CallId('gate-all-metadata'),
      name: 'prompt_optimization_request_gate', arguments: gateArguments(),
    })
    expect(result.isError).toBe(false)
    const rendered = text(result)
    expect(rendered).not.toContain('"job_id"')
    expect(rendered).toContain('"screen"')
    expect(rendered).toContain('"selection"')
    expect(rendered).toContain('"development"')
    expect(rendered).toContain('"protected"')
  })

  it('omits an unbound experiment Job identity from a prepared Evaluation action', async () => {
    const { ctx } = await setup()
    const service = ctx.promptOptimization as StubPromptOptimizationService
    vi.spyOn(service, 'commitExperiment').mockResolvedValue(evaluationAction({
      evaluationProfile: 'opt-train-screen-v1',
      screen: {
        checkpointArtifactRef: CHECKPOINT_REF,
        checkpointSha256: CHECKPOINT_SHA256,
        candidateArtifactRef: OBSERVED_PROMPT_REF,
        candidateSha256: OBSERVED_PROMPT_SHA256,
        manifestArtifactRef: ArtifactRef(`artifact:sha256:${'1'.repeat(64)}`),
        manifestSha256: '1'.repeat(64),
        sampleCount: 2,
        repeatCount: 1,
        evaluatorBackendId: EVALUATOR_BACKEND_ID,
        evaluatorEvidenceGrade: 'authoritative',
        evaluatorExecutionMode: 'online',
        evaluatorExecutionIdentity: { provider: 'provider', model: 'model', max_tokens: 1024 },
        evaluatorProvider: 'provider',
        evaluatorModel: 'model',
        evaluatorMaxTokens: 1024,
      },
    }))
    const result = await ctx.tools.execute({
      signal: SIGNAL, agent: AGENT, callId: CallId('screen-no-job'),
      name: 'prompt_optimization_experiment', arguments: screenArguments(),
    })
    expect(result.isError).toBe(false)
    expect(text(result)).not.toContain('"job_id"')
  })

  it('rejects protected Evaluation metadata returned through the experiment service method', async () => {
    const cases: EvaluationAction[] = [
      evaluationAction({ evaluationScope: 'protected' }),
      evaluationAction({ evaluationProfile: 'protected-v1' }),
      evaluationAction({
        protected: {
          sampleCount: 2,
          repeatCount: 3,
          evaluatorBackendId: EVALUATOR_BACKEND_ID,
          evaluatorEvidenceGrade: 'authoritative',
          evaluatorExecutionMode: 'online',
          evaluatorExecutionIdentity: { provider: 'provider', model: 'model', max_tokens: 1024 },
          evaluatorProvider: 'provider', evaluatorModel: 'model', evaluatorMaxTokens: 1024,
        },
      }),
    ]
    for (const [index, action] of cases.entries()) {
      const { ctx } = await setup()
      vi.spyOn(ctx.promptOptimization as StubPromptOptimizationService, 'commitExperiment')
        .mockResolvedValue(action)
      const result = await ctx.tools.execute({
        signal: SIGNAL, agent: AGENT, callId: CallId(`experiment-protected-${index}`),
        name: 'prompt_optimization_experiment', arguments: screenArguments(),
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain('returned a protected action through the experiment method')
    }
  })

  it('rejects protected budget reservations returned through the experiment service method', async () => {
    for (const name of ['gate_requests', 'protected_runs'] as const) {
      const { ctx } = await setup()
      vi.spyOn(ctx.promptOptimization as StubPromptOptimizationService, 'commitExperiment')
        .mockResolvedValue(evaluationAction({ budgets: [{ name, reserved: 1, remaining: 3 }] }))
      const result = await ctx.tools.execute({
        signal: SIGNAL, agent: AGENT, callId: CallId(`experiment-budget-${name}`),
        name: 'prompt_optimization_experiment', arguments: screenArguments(),
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain('returned protected budget accounting through the experiment method')
    }
  })

  it('rejects an unexpected Evaluation operation returned for an experiment request', async () => {
    const { ctx } = await setup()
    vi.spyOn(ctx.promptOptimization as StubPromptOptimizationService, 'commitExperiment')
      .mockResolvedValue(evaluationAction({ operation: 'request_gate' }))
    const result = await ctx.tools.execute({
      signal: SIGNAL, agent: AGENT, callId: CallId('experiment-unexpected-action'),
      name: 'prompt_optimization_experiment', arguments: screenArguments(),
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('returned an unexpected Evaluation action')
  })

  it('recovers one lost Evaluation attempt through the dedicated exclusive tool', async () => {
    const { ctx } = await setup()
    const args = {
      study_id: 'segmentation-v1',
      expected_revision: 6,
      idempotency_key: 'recover-screen-1',
      evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`,
      rationale: 'The recorded process-local Harness Job is absent after restart.',
    }
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('recover-1'),
      name: 'prompt_optimization_recover',
      arguments: args,
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).recoveryCalls[0]).toMatchObject({
      studyId: 'segmentation-v1',
      expectedRevision: 6,
      evaluationRunId: args.evaluation_run_id,
    })
    expect(text(result)).toContain('"operation": "recover"')
    expect(text(result)).toContain('"attempt": 2')
    const definition = ctx.tools.get('prompt_optimization_recover')!
    expect(definition.isConcurrencySafe?.(args)).toBe(false)
    expect(definition.presentCall?.(args)).toEqual({
      card: 'generic', title: 'Recover Prompt Optimization Evaluation',
      kind: 'execute', rawInput: args.evaluation_run_id,
    })
  })

  it('rejects a non-recovery Evaluation action returned by the service', async () => {
    const { ctx } = await setup()
    vi.spyOn(ctx.promptOptimization as StubPromptOptimizationService, 'recoverEvaluation')
      .mockResolvedValue(evaluationAction({ operation: 'screen_candidate' }))
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('recover-wrong-action'),
      name: 'prompt_optimization_recover',
      arguments: {
        study_id: 'segmentation-v1', expected_revision: 6, idempotency_key: 'recover-wrong-action',
        evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`,
        rationale: 'Recover a durable Evaluation attempt.',
      },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('returned a non-recovery Evaluation action')
  })

  it('rejects malformed recovery identifiers and rationales before the service call', async () => {
    const cases = [
      [{ study_id: '../escape', expected_revision: 6, idempotency_key: 'recover-1', evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`, rationale: 'Lost.' }, 'study_id must be a valid'],
      [{ study_id: 'segmentation-v1', expected_revision: 0, idempotency_key: 'recover-1', evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`, rationale: 'Lost.' }, 'expected_revision must be a positive'],
      [{ study_id: 'segmentation-v1', expected_revision: 6, idempotency_key: '../bad', evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`, rationale: 'Lost.' }, 'idempotency_key must be a retry-safe'],
      [{ study_id: 'segmentation-v1', expected_revision: 6, idempotency_key: 'recover-1', evaluation_run_id: 'bad-run', rationale: 'Lost.' }, 'evaluation_run_id must be a valid'],
      [{ study_id: 'segmentation-v1', expected_revision: 6, idempotency_key: 'recover-1', evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`, rationale: 'Invalid \ud800' }, 'rationale must contain valid Unicode text'],
      [{ study_id: 'segmentation-v1', expected_revision: 6, idempotency_key: 'recover-1', evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`, rationale: '   ' }, 'rationale must be non-empty'],
    ] as const
    for (const [arguments_, message] of cases) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        agent: AGENT,
        callId: CallId(`recover-invalid-${message}`),
        name: 'prompt_optimization_recover',
        arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).recoveryCalls).toHaveLength(0)
    }
  })
})


describe('prompt_optimization_request_gate tool', () => {
  it('starts the protected Gate without accepting protected or evaluator controls', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('gate-1'),
      name: 'prompt_optimization_request_gate',
      arguments: gateArguments(),
    })
    expect(result.isError).toBe(false)
    const service = ctx.promptOptimization as StubPromptOptimizationService
    expect(service.agents[0]).toBe(AGENT)
    expect(service.gateCalls).toEqual([expect.objectContaining({
      studyId: 'segmentation-v1',
      expectedRevision: 9,
      idempotencyKey: 'agent-gate-1',
      candidateId: OBSERVED_CANDIDATE_ID,
      evidenceRefs: [EVIDENCE_REF],
    })])
    const rendered = text(result)
    expect(rendered).toContain('"operation": "request_gate"')
    expect(rendered).toContain('"evaluation_scope": "protected"')
    expect(rendered).toContain('"name": "gate_requests"')
    expect(rendered).not.toContain('manifest')
    expect(rendered).not.toContain(SECRET)
    const definition = ctx.tools.get('prompt_optimization_request_gate')!
    expect(definition.isConcurrencySafe?.(gateArguments())).toBe(false)
    expect(definition.presentCall?.(gateArguments())).toEqual({
      card: 'generic', title: 'Request Prompt Optimization Protected Gate',
      kind: 'execute', rawInput: OBSERVED_CANDIDATE_ID,
    })
  })

  it('rejects a non-Gate Evaluation action returned by the service', async () => {
    const { ctx } = await setup()
    vi.spyOn(ctx.promptOptimization as StubPromptOptimizationService, 'requestGate')
      .mockResolvedValue(evaluationAction({ operation: 'screen_candidate' }))
    const result = await ctx.tools.execute({
      signal: SIGNAL, agent: AGENT, callId: CallId('gate-wrong-action'),
      name: 'prompt_optimization_request_gate', arguments: gateArguments(),
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('returned a non-Gate Evaluation action')
  })

  it.each([
    [{ ...gateArguments(), expected_revision: 0 }, 'expected_revision must be a positive safe integer'],
    [{ ...gateArguments(), candidate_id: '../protected' }, 'candidate_id must be a valid Candidate identity'],
    [{ ...gateArguments(), evidence_refs: ['file:///tmp/protected.json'] }, 'evidence_refs must contain in-study opaque artifact references'],
    [{ ...gateArguments(), rationale: '   ' }, 'rationale must be non-empty'],
  ])('rejects invalid Gate arguments before crossing the service boundary', async (arguments_, message) => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('gate-invalid'),
      name: 'prompt_optimization_request_gate',
      arguments: arguments_,
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain(message)
    expect((ctx.promptOptimization as StubPromptOptimizationService).gateCalls).toHaveLength(0)
  })
})

describe('prompt optimization tool validation and presentation', () => {
  it('keeps decision-grade statistics in observations and omits redundant metric expansion', () => {
    const projected = ToolPromptOptimization.publicObservation({
      ...OBSERVATION,
      evaluations: [{
        evaluationRunId: EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`),
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationScope: 'selection',
        evaluationProfile: 'selection-v1',
        selectionManifestSha256: '2'.repeat(64),
        status: 'completed',
        attempt: 1,
        aggregateMetrics: [
          { name: 'overall_delta_combined_score_bps', value: 250 },
          { name: 'overall_delta_combined_score_std_bps', value: 20 },
          { name: 'overall_delta_combined_score_sem_bps', value: 12 },
          { name: 'overall_delta_combined_score_lcb_bps', value: 226 },
          { name: 'overall_delta_combined_score_ucb_bps', value: 274 },
          { name: 'target_delta_boundary_f1_lcb_bps', value: 300 },
          { name: 'overall_baseline_boundary_precision_bps', value: 8_000 },
        ],
        evidenceRef: ArtifactRef(`artifact:sha256:${'3'.repeat(64)}`),
        budgets: [
          { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
          { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
          { name: 'selection_samples', amount: 12, committed: 12, released: 0, reserved: 0, status: 'committed' },
        ],
      }],
    })
    expect(projected.evaluations[0]?.aggregate_metrics).toEqual([
      { name: 'overall_delta_combined_score_bps', value: 250 },
      { name: 'overall_delta_combined_score_std_bps', value: 20 },
      { name: 'overall_delta_combined_score_sem_bps', value: 12 },
      { name: 'overall_delta_combined_score_lcb_bps', value: 226 },
      { name: 'overall_delta_combined_score_ucb_bps', value: 274 },
      { name: 'target_delta_boundary_f1_lcb_bps', value: 300 },
    ])
    expect(JSON.stringify(projected)).not.toContain('overall_baseline_boundary_precision_bps')
  })

  it('projects complete aggregate research state while filtering private evaluation metrics', () => {
    const reportRef = ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`)
    const evidenceRef = ArtifactRef(`artifact:sha256:${'5'.repeat(64)}`)
    const protectedRunId = EvaluationRunId(`evaluation-run-${'6'.repeat(64)}`)
    const projected = ToolPromptOptimization.publicObservation({
      ...OBSERVATION,
      revision: 20,
      state: 'completed',
      candidatePool: {
        episodes: [{
          ...OBSERVATION.candidatePool.episodes[0]!,
          status: 'closed',
          selectedCandidateId: OBSERVED_CANDIDATE_ID,
          closedRevision: 20,
        }],
        rankings: [{
          actionId: CandidatePoolActionId(`candidate-pool-action-${'4'.repeat(64)}`),
          operation: 'select_finalist',
          episodeId: OBSERVED_EPISODE_ID,
          status: 'finalist_selected',
          selectedCandidateIds: [OBSERVED_CANDIDATE_ID],
          finalistCandidateId: OBSERVED_CANDIDATE_ID,
          reportRef,
          reportSha256: '4'.repeat(64),
          committedRevision: 16,
        }, {
          actionId: CandidatePoolActionId(`candidate-pool-action-${'5'.repeat(64)}`),
          operation: 'select_candidates',
          episodeId: OBSERVED_EPISODE_ID,
          status: 'shortlisted',
          selectedCandidateIds: [OBSERVED_CANDIDATE_ID],
          reportRef: evidenceRef,
          reportSha256: '5'.repeat(64),
          committedRevision: 12,
        }],
      },
      evaluations: [{
        evaluationRunId: EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`),
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationScope: 'screen',
        evaluationProfile: 'static-v1',
        evaluatorBackendId: EVALUATOR_BACKEND_ID,
        evaluatorEvidenceGrade: 'authoritative',
        evaluatorExecutionMode: 'online',
        status: 'completed',
        attempt: 1,
        aggregateMetrics: [{ name: 'static_private_detail', value: 1 }],
        budgets: [{ name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' }],
      }, {
        evaluationRunId: EvaluationRunId(`evaluation-run-${'2'.repeat(64)}`),
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationScope: 'screen',
        evaluationProfile: 'opt-train-screen-v1',
        screenManifestSha256: '2'.repeat(64),
        status: 'completed',
        attempt: 1,
        aggregateMetrics: [
          { name: 'screen_pass_bps', value: 10_000 },
          { name: 'screen_private_detail', value: 7 },
        ],
        evidenceRef,
        reasonCode: 'SCREEN_PASSED',
        budgets: [{ name: 'screening_samples', amount: 2, committed: 2, released: 0, reserved: 0, status: 'committed' }],
      }, {
        evaluationRunId: EvaluationRunId(`evaluation-run-${'3'.repeat(64)}`),
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationScope: 'selection',
        evaluationProfile: 'selection-v1',
        selectionManifestSha256: '3'.repeat(64),
        status: 'completed',
        attempt: 1,
        aggregateMetrics: [
          { name: 'selection_sample_count', value: 2 },
          { name: 'selection_private_detail', value: 9 },
        ],
        budgets: [{ name: 'selection_samples', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' }],
      }, {
        evaluationRunId: EvaluationRunId(`evaluation-run-${'7'.repeat(64)}`),
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationScope: 'development',
        evaluationProfile: 'dev-v1',
        devManifestSha256: '7'.repeat(64),
        status: 'failed',
        attempt: 1,
        reasonCode: 'EVALUATOR_FAILED',
        budgets: [{ name: 'development_samples', amount: 6, committed: 0, released: 6, reserved: 0, status: 'released' }],
      }, {
        evaluationRunId: protectedRunId,
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationScope: 'protected',
        evaluationProfile: 'protected-v1',
        status: 'completed',
        attempt: 1,
        gateDecision: {
          decision: 'pass',
          reasonCode: 'PROTECTED_THRESHOLDS_MET',
          decisionHash: '8'.repeat(64),
          repeatCount: 3,
          promoted: true,
        },
        budgets: [{ name: 'protected_runs', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' }],
      }],
      causalLedger: [{
        evaluationRunId: EvaluationRunId(`evaluation-run-${'3'.repeat(64)}`),
        candidateId: OBSERVED_CANDIDATE_ID,
        hypothesisId: HypothesisId('hypothesis-1'),
        hypothesisOutcome: 'supported',
        alignedSampleCount: 2,
        outcomeCounts: {
          fixed_badcase: 1,
          new_regression: 0,
          persistent_failure: 0,
          retained_correct: 1,
          unstable: 0,
        },
        clusterOutcomes: [{
          clusterId: 'cluster-model-suffix',
          outcomeCounts: { fixed_badcase: 1 },
        }],
        reflection: {
          ...CAUSAL_REFLECTION,
          prioritizedFailingClusters: [{
            clusterId: 'cluster-model-suffix',
            unresolvedCount: 1,
            newRegressionCount: 0,
            persistentFailureCount: 1,
            unstableCount: 0,
          }],
        },
        evidenceRef,
        committedRevision: 14,
      }],
      finalistDecisions: [{
        evaluationRunId: EvaluationRunId(`evaluation-run-${'7'.repeat(64)}`),
        candidateId: OBSERVED_CANDIDATE_ID,
        episodeId: OBSERVED_EPISODE_ID,
        decision: 'eligible',
        reasonCode: 'FINALIST_THRESHOLDS_MET',
        gateBand: 'mid',
        reasonCodes: [],
        decisionHash: '7'.repeat(64),
        reportRef,
        committedRevision: 18,
      }],
      directives: [{
        directiveId: DirectiveId(`directive-${'9'.repeat(64)}`),
        operation: 'continue',
        episodeId: OBSERVED_EPISODE_ID,
        hypothesisId: HypothesisId('hypothesis-1'),
        targetClusterIds: ['cluster-model-suffix'],
        evidenceRefs: [evidenceRef],
        nextAction: 'open_episode',
        committedRevision: 19,
      }],
      promotion: {
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationRunId: protectedRunId,
        prompt: { sha256: OBSERVED_PROMPT_SHA256, artifactRef: OBSERVED_PROMPT_REF },
        protectedDecisionHash: '8'.repeat(64),
        promotedRevision: 20,
      },
      completionCertificate: {
        schemaVersion: 1,
        certificateId: CompletionCertificateId(`completion-certificate-${'a'.repeat(64)}`),
        certificateSha256: 'a'.repeat(64),
        studyId: StudyId('segmentation-v1'),
        studyRevision: 20,
        terminalState: 'completed',
        outcome: 'promoted',
        candidateId: OBSERVED_CANDIDATE_ID,
        evaluationRunId: protectedRunId,
        goalId: GoalId('goal-prompt-optimization'),
        goalObjectiveSha256: 'b'.repeat(64),
        metricsSummarySha256: 'c'.repeat(64),
        protectedDecisionSha256: '8'.repeat(64),
        budgetAuditSha256: 'd'.repeat(64),
        artifactManifestSha256: 'e'.repeat(64),
      },
    })

    expect(projected.candidate_pool.episodes[0]).toMatchObject({
      selected_candidate_id: OBSERVED_CANDIDATE_ID,
      closed_revision: 20,
    })
    expect(projected.candidate_pool.rankings[0]).toMatchObject({
      finalist_candidate_id: OBSERVED_CANDIDATE_ID,
      report_ref: reportRef,
    })
    expect(projected.evaluations.map(evaluation => evaluation.aggregate_metrics)).toEqual([
      [{ name: 'static_private_detail', value: 1 }],
      [{ name: 'screen_pass_bps', value: 10_000 }],
      [{ name: 'selection_sample_count', value: 2 }],
      undefined,
      undefined,
    ])
    expect(projected.evaluations[0]).toMatchObject({
      evaluator_backend_id: EVALUATOR_BACKEND_ID,
      evaluator_evidence_grade: 'authoritative',
      evaluator_execution_mode: 'online',
    })
    expect(projected.evaluations[1]).toMatchObject({
      screen_manifest_sha256: '2'.repeat(64), evidence_ref: evidenceRef, reason_code: 'SCREEN_PASSED',
    })
    expect(projected.evaluations[2]).toMatchObject({ selection_manifest_sha256: '3'.repeat(64) })
    expect(projected.evaluations[3]).toMatchObject({ dev_manifest_sha256: '7'.repeat(64) })
    expect(projected.evaluations[4]?.gate_decision).toMatchObject({ decision: 'pass', promoted: true })
    expect(projected.causal_ledger[0]?.cluster_outcomes[0]).toEqual({
      cluster_id: 'cluster-model-suffix', outcome_counts: { fixed_badcase: 1 },
    })
    expect(projected.causal_ledger[0]?.reflection).toEqual({
      schema_version: 1,
      prioritized_failing_clusters: [{
        cluster_id: 'cluster-model-suffix',
        unresolved_count: 1,
        new_regression_count: 0,
        persistent_failure_count: 1,
        unstable_count: 0,
      }],
      unclustered_failure_count: 0,
      parse_failure_count: 0,
      candidate_hard_validity_bps: 10_000,
      delta_combined_score_bps: { overall: 500, target: 1_000, guard: 0 },
      transition_counts: { fixed_badcase: 1, new_regression: 0, persistent_failure: 0 },
    })
    expect(projected.finalist_decisions[0]?.decision).toBe('eligible')
    expect(projected.directives[0]?.next_action).toBe('open_episode')
    expect(projected.promotion?.prompt.artifact_ref).toBe(OBSERVED_PROMPT_REF)
    expect(projected.completion_certificate).toMatchObject({
      certificate_id: `completion-certificate-${'a'.repeat(64)}`,
      goal_id: 'goal-prompt-optimization',
      terminal_state: 'completed',
    })
  })

  it('projects a complete exhaustion certificate without private budget rows', () => {
    const directiveId = DirectiveId(`directive-${'9'.repeat(64)}`)
    const projected = ToolPromptOptimization.publicObservation({
      ...OBSERVATION,
      revision: 21,
      state: 'exhausted',
      candidatePool: {
        episodes: [{ ...OBSERVATION.candidatePool.episodes[0]!, status: 'closed', closedRevision: 20 }],
        rankings: [],
      },
      directives: [{
        directiveId,
        operation: 'mark_exhausted',
        episodeId: OBSERVED_EPISODE_ID,
        hypothesisId: HypothesisId('hypothesis-1'),
        targetClusterIds: [],
        evidenceRefs: [EVIDENCE_REF],
        nextAction: 'stop',
        committedRevision: 21,
      }],
      allowedActions: [{ kind: 'complete_goal', mode: 'execute', reason: 'Terminal certificate is available.' }],
      completionCertificate: {
        schemaVersion: 1,
        certificateId: CompletionCertificateId(`completion-certificate-${'3'.repeat(64)}`),
        certificateSha256: '3'.repeat(64),
        studyId: StudyId('segmentation-v1'),
        studyRevision: 21,
        terminalState: 'exhausted',
        outcome: 'exhausted',
        directiveId,
        episodeId: OBSERVED_EPISODE_ID,
        hypothesisId: HypothesisId('hypothesis-1'),
        reasonCodes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
        insufficientBudgetNames: ['model_calls'],
        goalId: GoalId('goal-prompt-optimization'),
        goalObjectiveSha256: '4'.repeat(64),
        exhaustionSummarySha256: '5'.repeat(64),
        budgetAuditSha256: '6'.repeat(64),
        artifactManifestSha256: '7'.repeat(64),
      },
    })

    expect(projected.completion_certificate).toEqual({
      schema_version: 1,
      certificate_id: `completion-certificate-${'3'.repeat(64)}`,
      certificate_sha256: '3'.repeat(64),
      study_id: 'segmentation-v1',
      study_revision: 21,
      terminal_state: 'exhausted',
      outcome: 'exhausted',
      directive_id: directiveId,
      episode_id: OBSERVED_EPISODE_ID,
      hypothesis_id: 'hypothesis-1',
      reason_codes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
      insufficient_budget_names: ['model_calls'],
      goal_id: 'goal-prompt-optimization',
      goal_objective_sha256: '4'.repeat(64),
      exhaustion_summary_sha256: '5'.repeat(64),
      budget_audit_sha256: '6'.repeat(64),
      artifact_manifest_sha256: '7'.repeat(64),
    })
  })

  it('omits Lease generation from an unbound public observation', () => {
    const projected = ToolPromptOptimization.publicObservation({
      ...OBSERVATION,
      controller: { status: 'unbound' },
      allowedActions: OBSERVATION.allowedActions.map(action => ({ ...action, mode: 'suggest_only' })),
    })
    expect(projected.controller).toEqual({ status: 'unbound' })
  })

  it('rejects invalid observe identities and revision fences before the service call', async () => {
    const { ctx } = await setup()
    const invalidStudy = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('observe-invalid-study'),
      name: 'prompt_optimization_observe',
      arguments: { study_id: '../escape' },
    })
    expect(invalidStudy.isError).toBe(true)
    expect(text(invalidStudy)).toContain('study_id must be a valid Prompt Optimization study id')

    const invalidRevision = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('observe-invalid-revision'),
      name: 'prompt_optimization_observe',
      arguments: { study_id: 'segmentation-v1', expected_revision: 0 },
    })
    expect(invalidRevision.isError).toBe(true)
    expect(text(invalidRevision)).toContain('expected_revision must be a positive safe integer')
    expect((ctx.promptOptimization as StubPromptOptimizationService).observations).toHaveLength(0)
  })

  it('rejects every model tool when the tool pipeline has no calling Agent', async () => {
    const { ctx } = await setup()
    const observed = await ctx.tools.execute({
      signal: SIGNAL,
      callId: CallId('observe-agentless'),
      name: 'prompt_optimization_observe',
      arguments: { study_id: 'segmentation-v1' },
    })
    const hypothesis = await ctx.tools.execute({
      signal: SIGNAL,
      callId: CallId('hypothesis-agentless'),
      name: 'prompt_optimization_hypothesis',
      arguments: proposeArguments(),
    })
    const experiment = await ctx.tools.execute({
      signal: SIGNAL,
      callId: CallId('experiment-agentless'),
      name: 'prompt_optimization_experiment',
      arguments: experimentArguments(),
    })
    const recovery = await ctx.tools.execute({
      signal: SIGNAL,
      callId: CallId('recovery-agentless'),
      name: 'prompt_optimization_recover',
      arguments: {
        study_id: 'segmentation-v1', expected_revision: 6,
        idempotency_key: 'recover-agentless',
        evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`,
        rationale: 'The previous process-local Job is absent.',
      },
    })
    expect(observed.isError).toBe(true)
    expect(hypothesis.isError).toBe(true)
    expect(experiment.isError).toBe(true)
    expect(recovery.isError).toBe(true)
    expect(text(observed)).toContain('require a calling Agent')
    expect(text(hypothesis)).toContain('require a calling Agent')
    expect(text(experiment)).toContain('require a calling Agent')
    expect((ctx.promptOptimization as StubPromptOptimizationService).agents).toEqual([])
  })

  it('omits an absent observe fence and exposes read-only presentation metadata', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('observe-no-fence'),
      name: 'prompt_optimization_observe',
      arguments: { study_id: 'segmentation-v1' },
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).observations[0]).toEqual({
      studyId: 'segmentation-v1',
      signal: SIGNAL,
    })
    const definition = ctx.tools.get('prompt_optimization_observe')!
    expect(definition.isConcurrencySafe?.({ study_id: 'segmentation-v1' })).toBe(true)
    expect(definition.presentCall?.({ study_id: 'segmentation-v1' })).toEqual({
      card: 'generic',
      title: 'Observe Prompt Optimization study segmentation-v1',
      kind: 'read',
      rawInput: 'segmentation-v1',
    })
  })

  it('rejects invalid common hypothesis fields before the service call', async () => {
    const cases = [
      [{ ...proposeArguments(), study_id: '../escape' }, 'study_id must be a valid Prompt Optimization study id'],
      [{ ...proposeArguments(), idempotency_key: '../escape' }, 'idempotency_key must be a retry-safe identifier'],
      [{ ...proposeArguments(), evidence_refs: [] }, 'evidence_refs must contain at least one in-study artifact reference'],
      [{ ...proposeArguments(), rationale: '   ' }, 'rationale must be non-empty'],
    ] as const
    for (const [arguments_, message] of cases) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        callId: CallId(`hypothesis-common-${message}`),
        name: 'prompt_optimization_hypothesis',
        arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain(message)
      expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
    }
  })

  it('requires every replacement field for propose and revise', async () => {
    const missingStatement = proposeArguments() as Record<string, unknown>
    delete missingStatement.statement
    const missingFalsification = proposeArguments() as Record<string, unknown>
    delete missingFalsification.falsification_condition
    const missingTargets = proposeArguments() as Record<string, unknown>
    delete missingTargets.target_cluster_ids
    const cases: Record<string, unknown>[] = [
      missingStatement,
      missingFalsification,
      missingTargets,
      { ...proposeArguments(), target_cluster_ids: [] },
    ]
    for (const [index, arguments_] of cases.entries()) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        callId: CallId(`hypothesis-missing-replacement-${index}`),
        name: 'prompt_optimization_hypothesis',
        arguments: arguments_,
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain('propose and revise require statement, falsification_condition, and target_cluster_ids')
      expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
    }
  })

  it('rejects malformed target cluster identities', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-invalid-cluster'),
      name: 'prompt_optimization_hypothesis',
      arguments: { ...proposeArguments(), target_cluster_ids: ['../escape'] },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('target_cluster_ids must use opaque cluster identities')
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
  })

  it('commits revise and exposes exclusive write presentation metadata', async () => {
    const { ctx } = await setup()
    const arguments_ = {
      ...proposeArguments(),
      operation: 'revise',
      idempotency_key: 'agent-revise-1',
      hypothesis_id: 'hypothesis-1',
    }
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      agent: AGENT,
      callId: CallId('hypothesis-revise'),
      name: 'prompt_optimization_hypothesis',
      arguments: arguments_,
    })
    expect(result.isError).toBe(false)
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls[0])
      .toMatchObject({ operation: 'revise', hypothesisId: 'hypothesis-1' })
    const definition = ctx.tools.get('prompt_optimization_hypothesis')!
    expect(definition.isConcurrencySafe?.(arguments_)).toBe(false)
    expect(definition.presentCall?.(arguments_)).toEqual({
      card: 'generic',
      title: 'Commit Prompt Optimization hypothesis revise',
      kind: 'execute',
      rawInput: 'segmentation-v1',
    })
  })

  it('rejects each replacement field independently on retire', async () => {
    const retire = {
      study_id: 'segmentation-v1',
      expected_revision: 3,
      idempotency_key: 'agent-retire-fields',
      operation: 'retire',
      hypothesis_id: 'hypothesis-1',
      evidence_refs: [`artifact:sha256:${'c'.repeat(64)}`],
      rationale: 'The current evidence supports closing this hypothesis.',
    }
    const cases = [
      { statement: 'Not accepted.' },
      { falsification_condition: 'Not accepted.' },
      { target_cluster_ids: ['cluster-model-suffix'] },
    ]
    for (const [index, extra] of cases.entries()) {
      const { ctx } = await setup()
      const result = await ctx.tools.execute({
        signal: SIGNAL,
        callId: CallId(`hypothesis-retire-extra-${index}`),
        name: 'prompt_optimization_hypothesis',
        arguments: { ...retire, ...extra },
      })
      expect(result.isError).toBe(true)
      expect(text(result)).toContain('retire does not accept')
      expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
    }
  })
})
