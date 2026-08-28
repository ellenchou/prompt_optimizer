import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { Inbox, agentEvents } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import GoalService from '@deepseek-ai/dsh-goal'
import type { GoalRef } from '@deepseek-ai/dsh-goal'
import type { GoalRoundAdmission } from '@deepseek-ai/dsh-goal-round-driver'
import { JobId } from '@deepseek-ai/dsh-jobs'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import { CallId } from '@deepseek-ai/dsh-llm'
import {
  ArtifactRef,
  CandidateId,
  CompletionCertificateId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  EpisodeId,
  EvaluationActionId,
  EvaluationRunId,
  HypothesisId,
  PromptOptimizationService,
  StudyId,
  type CandidateAction,
  type CandidatePoolAction,
  type CompletionCertificate,
  type ContinuationDirectiveAction as CommittedDirectiveAction,
  type ControllerLeaseAction,
  type ControllerLeaseRequest,
  type EpisodeAction,
  type ContinuationDirectiveAction,
  type ContinuationDirectiveRequest,
  type EvaluationAction,
  type EvaluationRecoveryRequest,
  type EvaluationSettlement,
  type ExperimentAction,
  type ExperimentRequest,
  type GateRequest,
  type GoalCompletionAuthorizationRequest,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
} from '@deepseek-ai/dsh-prompt-optimization'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import { ApprovalRequestId } from '@deepseek-ai/dsh-user-approval'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import * as AutonomyPolicy from '@deepseek-ai/dsh-prompt-optimization-autonomy-policy'

const STUDY_ID = StudyId('segmentation-v1')
const EVALUATION_RUN_ID = EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`)
const CANDIDATE_ID = CandidateId(`candidate-${'2'.repeat(64)}`)
const EPISODE_ID = EpisodeId(`episode-${'3'.repeat(64)}`)
const contexts: Context[] = []

function liveAgent(ctx: Context, id: string): Agent {
  const session = ctx.sessions.create(SessionId(id))
  const inbox = new Inbox(session, { inserted: () => {}, discarded: () => {}, claimed: () => {} })
  let status: AgentStatus = 'idle'
  return {
    id: session.id,
    options: {},
    session,
    inbox,
    ctx: new Context(),
    get status() { return status },
    send: () => {},
    followup: () => {},
    steer: () => {},
    inject: () => {},
    cancel() { status = 'idle' },
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
}

function observation(overrides: Partial<Observation> = {}): Observation {
  return {
    schemaVersion: 12,
    studyId: STUDY_ID,
    revision: 4,
    state: 'exploring',
    objective: 'Improve segmentation.',
    prompt: { sha256: 'a'.repeat(64), artifactRef: ArtifactRef(`artifact:sha256:${'a'.repeat(64)}`) },
    aggregateMetrics: [],
    failureClusters: [],
    hypotheses: [],
    candidatePool: { episodes: [], rankings: [] },
    frontier: { candidates: [] },
    evaluations: [],
    causalLedger: [],
    finalistDecisions: [],
    directives: [],
    promotion: null,
    completionCertificate: null,
    budget: { counters: [] },
    controller: { status: 'owned', leaseGeneration: 1 },
    allowedActions: [{ kind: 'propose_hypothesis', mode: 'execute', reason: 'Research may continue.' }],
    artifactRefs: [],
    protection: {
      rawExamplesIncluded: false,
      perExampleOutputsIncluded: false,
      protectedMetricsIncluded: false,
      selectionInputsIncluded: false,
      selectionOutputsIncluded: false,
      protectedInputsIncluded: false,
      protectedOutputsIncluded: false,
    },
    ...overrides,
  }
}

function exhaustionCertificate(goalId: GoalRef['id'], revision: number): CompletionCertificate {
  return {
    schemaVersion: 1,
    certificateId: CompletionCertificateId(`completion-certificate-${'5'.repeat(64)}`),
    certificateSha256: '5'.repeat(64),
    studyId: STUDY_ID,
    studyRevision: revision,
    terminalState: 'exhausted',
    outcome: 'exhausted',
    directiveId: `directive-${'6'.repeat(64)}` as ContinuationDirectiveAction['directiveId'],
    episodeId: EPISODE_ID,
    hypothesisId: HypothesisId('hypothesis-1'),
    reasonCodes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
    insufficientBudgetNames: ['model_calls'],
    goalId,
    goalObjectiveSha256: '7'.repeat(64),
    exhaustionSummarySha256: '8'.repeat(64),
    budgetAuditSha256: '9'.repeat(64),
    artifactManifestSha256: 'b'.repeat(64),
  }
}

class StubPromptOptimizationService extends PromptOptimizationService {
  override listDatasetSources(): Promise<never> { return Promise.reject(new Error('unused')) }
  override previewDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }

  current = observation()
  failure: Error | undefined
  readonly observations: Array<{ agent: Agent; request: ObserveRequest }> = []

  override observe(agent: Agent, request: ObserveRequest): Promise<Observation> {
    this.observations.push({ agent, request })
    return this.failure === undefined ? Promise.resolve(this.current) : Promise.reject(this.failure)
  }

  override commitControllerLease(_agent: Agent, _request: ControllerLeaseRequest): Promise<ControllerLeaseAction> {
    return Promise.reject(new Error('unused'))
  }

  override commitHypothesis(_agent: Agent, _request: HypothesisRequest): Promise<HypothesisAction> {
    return Promise.reject(new Error('unused'))
  }

  override commitDirective(_agent: Agent, _request: ContinuationDirectiveRequest): Promise<ContinuationDirectiveAction> {
    return Promise.reject(new Error('unused'))
  }

  override commitExperiment(_agent: Agent, _request: ExperimentRequest): Promise<ExperimentAction> {
    return Promise.reject(new Error('unused'))
  }

  override requestGate(_agent: Agent, _request: GateRequest): Promise<EvaluationAction> {
    return Promise.reject(new Error('unused'))
  }

  override recoverEvaluation(_agent: Agent, _request: EvaluationRecoveryRequest): Promise<EvaluationAction> {
    return Promise.reject(new Error('unused'))
  }

  override authorizeGoalCompletion(
    _agent: Agent,
    _request: GoalCompletionAuthorizationRequest,
  ): Promise<CompletionCertificate> {
    return Promise.reject(new Error('unused'))
  }
}

async function setup() {
  const ctx = new Context()
  contexts.push(ctx)
  for (const plugin of [SessionStore, AgentRegistry, GoalService, LocalJobRegistry, SystemPrompt, ToolRuntime]) {
    await ctx.plugin(plugin)
  }
  ctx.jobs.attachController('prompt-optimization-autonomy-policy-test')
  await ctx.plugin(StubPromptOptimizationService)
  const agent = liveAgent(ctx, `autonomy-policy-${Math.random()}`)
  const unregister = ctx.agents.register(agent)
  const goal = ctx.goals.create(agent, { objective: 'Optimize the configured Prompt Study.', maxGoalRounds: 8 })
  const fiber = await ctx.plugin(AutonomyPolicy, { studyId: STUDY_ID })
  return { ctx, agent, goal, fiber, service: ctx.promptOptimization as StubPromptOptimizationService, unregister }
}

async function admit(ctx: Context, agent: Agent): Promise<GoalRoundAdmission> {
  const goal = ctx.goals.get(agent)
  if (goal === undefined) throw new Error('expected current Goal')
  return agentEvents(ctx, agent).waterfall(
    'goal-round/admit',
    { goal, round: goal.roundsStarted + 1 },
    () => Promise.resolve({ kind: 'allow' }),
  )
}

afterEach(async () => {
  await Promise.allSettled(contexts.splice(0).map(ctx => ctx.fiber.dispose()))
})

describe('Prompt Optimization autonomy policy', () => {
  it('fails load for an invalid Study identity', () => {
    const ctx = new Context()
    contexts.push(ctx)
    expect(() => { AutonomyPolicy.apply(ctx, { studyId: 'Invalid Study' }) }).toThrow('valid `studyId`')
  })

  it('defers an unbound Study and blocks a Controller held by another owner', async () => {
    const test = await setup()
    test.service.current = observation({ controller: { status: 'unbound' } })
    await expect(admit(test.ctx, test.agent)).resolves.toEqual({ kind: 'defer' })

    test.service.current = observation({ controller: { status: 'held_by_other', leaseGeneration: 2 } })
    await expect(admit(test.ctx, test.agent)).resolves.toEqual({
      kind: 'block',
      code: 'prompt-optimization-controller-held',
      message: 'Prompt Optimization Study "segmentation-v1" is controlled by another Session or Goal.',
    })
  })

  it('delegates actionable and terminal certified studies to later admission policies', async () => {
    const test = await setup()
    let downstream = 0
    const next = () => {
      downstream += 1
      return Promise.resolve<GoalRoundAdmission>({ kind: 'allow' })
    }
    const current = test.ctx.goals.get(test.agent)
    if (current === undefined) throw new Error('expected current Goal')

    const actionable = await agentEvents(test.ctx, test.agent).waterfall(
      'goal-round/admit', { goal: current, round: 1 }, next,
    )
    test.service.current = observation({
      revision: 21,
      state: 'exhausted',
      allowedActions: [{ kind: 'complete_goal', mode: 'execute', reason: 'Certificate available.' }],
      completionCertificate: exhaustionCertificate(current.id, current.revision),
    })
    const terminal = await agentEvents(test.ctx, test.agent).waterfall(
      'goal-round/admit', { goal: current, round: 1 }, next,
    )

    expect(actionable).toEqual({ kind: 'allow' })
    expect(terminal).toEqual({ kind: 'allow' })
    expect(downstream).toBe(2)
  })

  it('defers while a correlated Evaluation Job remains registered and allows recovery when absent', async () => {
    const live = await setup()
    let settle!: (value: { status: 'killed' }) => void
    const done = new Promise<{ status: 'killed' }>((resolve) => { settle = resolve })
    const jobId = live.ctx.jobs.start({
      kind: 'bash',
      label: 'prompt optimization evaluation',
      owner: live.agent,
      run: () => ({ cancel: () => { settle({ status: 'killed' }) }, done }),
    })
    live.agent.session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: EvaluationActionId(`evaluation-action-${'a'.repeat(64)}`),
      studyId: STUDY_ID,
      evaluationRunId: EVALUATION_RUN_ID,
      candidateId: CANDIDATE_ID,
      attempt: 1,
      jobId,
      harnessSessionId: live.agent.session.id,
      goalId: live.goal.id,
      previousRevision: 4,
      newRevision: 5,
    })
    live.service.current = observation({
      state: 'job_running',
      evaluations: [{
        evaluationRunId: EVALUATION_RUN_ID,
        candidateId: CANDIDATE_ID,
        evaluationScope: 'screen',
        evaluationProfile: 'opt-train-screen-v1',
        screenManifestSha256: 'c'.repeat(64),
        status: 'running',
        attempt: 1,
        budgets: [],
      }],
      allowedActions: [{ kind: 'recover', mode: 'execute', reason: 'Recover only if the Job is absent.' }],
    })
    await expect(admit(live.ctx, live.agent)).resolves.toEqual({ kind: 'defer' })

    const lost = await setup()
    lost.service.current = live.service.current
    lost.agent.session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: EvaluationActionId(`evaluation-action-${'b'.repeat(64)}`),
      studyId: STUDY_ID,
      evaluationRunId: EVALUATION_RUN_ID,
      candidateId: CANDIDATE_ID,
      attempt: 1,
      jobId: JobId('prompt-optimization-evaluation-missing'),
      harnessSessionId: lost.agent.session.id,
      goalId: lost.goal.id,
      previousRevision: 4,
      newRevision: 5,
    })
    await expect(admit(lost.ctx, lost.agent)).resolves.toEqual({ kind: 'allow' })
  })

  it('wakes a deferred Agent when its Controller Lease changes', async () => {
    const test = await setup()
    test.service.current = observation({ controller: { status: 'unbound' } })
    await expect(admit(test.ctx, test.agent)).resolves.toEqual({ kind: 'defer' })
    let wakes = 0
    test.ctx.on('goal-round/wake', ({ agent }) => {
      if (agent === test.agent) wakes += 1
    })
    const action: ControllerLeaseAction = {
      schemaVersion: 1,
      actionId: ControllerLeaseActionId(`controller-lease-action-${'d'.repeat(64)}`),
      studyId: STUDY_ID,
      operation: 'acquire',
      leaseId: ControllerLeaseId(`controller-lease-${'e'.repeat(64)}`),
      leaseGeneration: 1,
      status: 'active',
      harnessSessionId: test.agent.session.id,
      goalId: test.goal.id,
      previousRevision: 3,
      newRevision: 4,
    }

    test.ctx.emit('prompt-optimization/controller-lease-committed', { agent: test.agent, action })

    expect(wakes).toBe(1)
  })

  it('blocks observation failures, uncertified terminal state, and non-actionable state safely', async () => {
    const test = await setup()
    test.service.failure = new Error('/private/backend/path')
    await expect(admit(test.ctx, test.agent)).resolves.toEqual({
      kind: 'block',
      code: 'prompt-optimization-observation-failed',
      message: 'Prompt Optimization admission could not verify Study "segmentation-v1".',
    })

    test.service.failure = undefined
    test.service.current = observation({ state: 'completed', allowedActions: [] })
    await expect(admit(test.ctx, test.agent)).resolves.toEqual({
      kind: 'block',
      code: 'prompt-optimization-certificate-missing',
      message: 'Terminal Prompt Optimization Study "segmentation-v1" has no completion certificate.',
    })

    test.service.current = observation({
      state: 'job_running',
      evaluations: [],
      allowedActions: [
        { kind: 'stop', mode: 'execute', reason: 'No complete funnel remains.' },
        { kind: 'propose_hypothesis', mode: 'suggest_only', reason: 'No authority.' },
      ],
    })
    await expect(admit(test.ctx, test.agent)).resolves.toMatchObject({
      kind: 'block', code: 'prompt-optimization-not-actionable',
    })
  })

  it('ignores unrelated approval and tool events', async () => {
    const test = await setup()
    let gateExecutions = 0
    let otherExecutions = 0
    test.ctx.tools.register(defineContentToolFixture({
      name: 'prompt_optimization_request_gate',
      description: 'protected gate',
      parameters: {},
      async execute() {
        gateExecutions += 1
        return [{ type: 'text', text: 'gate started' }]
      },
    }))
    test.ctx.tools.register(defineContentToolFixture({
      name: 'other_tool',
      description: 'unrelated tool',
      parameters: {},
      async execute() {
        otherExecutions += 1
        return [{ type: 'text', text: 'other completed' }]
      },
    }))
    test.agent.session.append('approval/asked', {
      id: ApprovalRequestId('approval-other-tool'),
      toolName: 'other_tool',
      callId: CallId('other-approval'),
    })
    test.agent.session.append('approval/decided', {
      id: ApprovalRequestId('approval-unknown'), outcome: 'rejected',
    })
    const allowedApproval = ApprovalRequestId('approval-gate-allowed')
    test.agent.session.append('approval/asked', {
      id: allowedApproval,
      toolName: 'prompt_optimization_request_gate',
      callId: CallId('gate-allowed'),
    })
    test.agent.session.append('approval/decided', { id: allowedApproval, outcome: 'allowed-once' })

    const other = await test.ctx.tools.execute({
      signal: new AbortController().signal,
      agent: test.agent,
      callId: CallId('other-tool-call'),
      name: 'other_tool',
      arguments: {},
    })
    const anonymousGate = await test.ctx.tools.execute({
      signal: new AbortController().signal,
      callId: CallId('anonymous-gate-call'),
      name: 'prompt_optimization_request_gate',
      arguments: {},
    })

    expect(other.isError).toBe(false)
    expect(anonymousGate.isError).toBe(false)
    expect(otherExecutions).toBe(1)
    expect(gateExecutions).toBe(1)
    await expect(admit(test.ctx, test.agent)).resolves.toEqual({ kind: 'allow' })
  })

  it('routes every Study mutation wake and clears deferred state on Agent lifecycle edges', async () => {
    const test = await setup()
    test.service.current = observation({ controller: { status: 'unbound' } })
    await expect(admit(test.ctx, test.agent)).resolves.toEqual({ kind: 'defer' })
    let wakes = 0
    test.ctx.on('goal-round/wake', ({ agent }) => {
      if (agent === test.agent) wakes += 1
    })
    const otherStudy = StudyId('other-study')
    const studyAction = (value: typeof STUDY_ID): unknown => ({ studyId: value })

    test.ctx.emit('prompt-optimization/hypothesis-committed', studyAction(otherStudy) as HypothesisAction)
    test.ctx.emit('prompt-optimization/controller-lease-committed', {
      agent: test.agent,
      action: { studyId: otherStudy } as ControllerLeaseAction,
    })
    test.ctx.emit('prompt-optimization/evaluation-started', {
      agent: test.agent,
      action: { studyId: otherStudy } as EvaluationAction,
    })
    expect(wakes).toBe(0)

    test.ctx.emit('prompt-optimization/hypothesis-committed', studyAction(STUDY_ID) as HypothesisAction)
    test.ctx.emit('prompt-optimization/directive-committed', studyAction(STUDY_ID) as CommittedDirectiveAction)
    test.ctx.emit('prompt-optimization/episode-committed', studyAction(STUDY_ID) as EpisodeAction)
    test.ctx.emit('prompt-optimization/candidate-committed', studyAction(STUDY_ID) as CandidateAction)
    test.ctx.emit('prompt-optimization/candidate-pool-committed', studyAction(STUDY_ID) as CandidatePoolAction)
    test.ctx.emit('prompt-optimization/evaluation-settled', studyAction(STUDY_ID) as EvaluationSettlement)
    test.ctx.emit('prompt-optimization/evaluation-started', {
      agent: test.agent,
      action: studyAction(STUDY_ID) as EvaluationAction,
    })
    expect(wakes).toBe(7)

    agentEvents(test.ctx, test.agent).emit('agent/session-start', { source: 'resume' })
    test.ctx.emit('prompt-optimization/hypothesis-committed', studyAction(STUDY_ID) as HypothesisAction)
    expect(wakes).toBe(7)
    await expect(admit(test.ctx, test.agent)).resolves.toEqual({ kind: 'defer' })
    agentEvents(test.ctx, test.agent).emit('agent/disposed', {})
    test.ctx.emit('prompt-optimization/directive-committed', studyAction(STUDY_ID) as CommittedDirectiveAction)
    expect(wakes).toBe(7)

    const stale = liveAgent(test.ctx, 'autonomy-policy-stale-agent')
    test.ctx.emit('prompt-optimization/controller-lease-committed', {
      agent: stale,
      action: studyAction(STUDY_ID) as ControllerLeaseAction,
    })
    expect(wakes).toBe(7)
  })

  it('contains stale approval ownership and missing-Goal races', async () => {
    const test = await setup()
    const appendGateRejection = (suffix: string): void => {
      const id = ApprovalRequestId(`approval-${suffix}`)
      test.agent.session.append('approval/asked', {
        id,
        toolName: 'prompt_optimization_request_gate',
        callId: CallId(`call-${suffix}`),
      })
      test.agent.session.append('approval/decided', { id, outcome: 'rejected' })
    }

    const unknownSession = test.ctx.sessions.create(SessionId('autonomy-policy-unknown-session'))
    const unknownApproval = ApprovalRequestId('approval-unknown-session')
    unknownSession.append('approval/asked', {
      id: unknownApproval,
      toolName: 'prompt_optimization_request_gate',
      callId: CallId('call-unknown-session'),
    })
    unknownSession.append('approval/decided', { id: unknownApproval, outcome: 'rejected' })

    const originalAgentGet = test.ctx.agents.get.bind(test.ctx.agents)
    const mismatchedSession = test.ctx.sessions.create(SessionId('autonomy-policy-mismatched-session'))
    const mismatchedAgent = { ...test.agent, session: mismatchedSession }
    const mismatchApproval = ApprovalRequestId('approval-mismatched-session')
    test.agent.session.append('approval/asked', {
      id: mismatchApproval,
      toolName: 'prompt_optimization_request_gate',
      callId: CallId('call-mismatched-session'),
    })
    test.ctx.agents.get = () => mismatchedAgent
    test.agent.session.append('approval/decided', { id: mismatchApproval, outcome: 'rejected' })
    test.ctx.agents.get = originalAgentGet

    const originalGoalGet = test.ctx.goals.get.bind(test.ctx.goals)
    const failingApproval = ApprovalRequestId('approval-goal-read-failure')
    test.agent.session.append('approval/asked', {
      id: failingApproval,
      toolName: 'prompt_optimization_request_gate',
      callId: CallId('call-goal-read-failure'),
    })
    test.ctx.goals.get = () => { throw new Error('goal read failed') }
    test.agent.session.append('approval/decided', { id: failingApproval, outcome: 'rejected' })
    test.ctx.goals.get = originalGoalGet

    const current = test.ctx.goals.get(test.agent)
    if (current === undefined) throw new Error('expected current Goal')
    test.ctx.goals.clear(test.agent, current)
    appendGateRejection('missing-goal')

    const replacement = test.ctx.goals.create(test.agent, { objective: 'Replacement Goal.' })
    appendGateRejection('stale-goal')
    test.ctx.agents.get = () => undefined
    const staleAdmission = agentEvents(test.ctx, test.agent).waterfall(
      'goal-round/admit',
      { goal: replacement, round: 1 },
      () => Promise.resolve<GoalRoundAdmission>({ kind: 'allow' }),
    )
    await expect(staleAdmission).resolves.toEqual({ kind: 'allow' })
    test.ctx.agents.get = originalAgentGet
  })

  it('blocks automatic and same-revision Gate retries after an explicit approval rejection', async () => {
    const test = await setup()
    let executions = 0
    test.ctx.tools.register(defineContentToolFixture({
      name: 'prompt_optimization_request_gate',
      description: 'protected gate',
      parameters: {},
      async execute() {
        executions += 1
        return [{ type: 'text', text: 'gate started' }]
      },
    }))
    test.service.current = observation({
      state: 'gate_ready',
      allowedActions: [{ kind: 'request_gate', mode: 'execute', reason: 'Gate is ready.' }],
    })
    const approvalId = ApprovalRequestId('approval-gate-rejected')
    test.agent.session.append('turn/start', { turn: 1 })
    test.agent.session.append('approval/asked', {
      id: approvalId,
      toolName: 'prompt_optimization_request_gate',
      callId: CallId('gate-rejected'),
    })
    test.agent.session.append('approval/decided', { id: approvalId, outcome: 'rejected' })

    await expect(admit(test.ctx, test.agent)).resolves.toMatchObject({
      kind: 'block', code: 'prompt-optimization-gate-rejected',
    })
    const denied = await test.ctx.tools.execute({
      signal: new AbortController().signal,
      agent: test.agent,
      callId: CallId('gate-retry-denied'),
      name: 'prompt_optimization_request_gate',
      arguments: {},
    })
    expect(denied.isError).toBe(true)
    expect(JSON.stringify(denied.content)).toContain('was rejected for this Goal revision')
    expect(executions).toBe(0)

    const current = test.ctx.goals.get(test.agent)
    if (current === undefined) throw new Error('expected current Goal')
    test.ctx.goals.edit(test.agent, current, { objective: 'Retry only after explicit human revision.' })
    const allowed = await test.ctx.tools.execute({
      signal: new AbortController().signal,
      agent: test.agent,
      callId: CallId('gate-retry-after-edit'),
      name: 'prompt_optimization_request_gate',
      arguments: {},
    })
    expect(allowed.isError).toBe(false)
    expect(executions).toBe(1)
  })
})
