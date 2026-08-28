import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import * as CommandPromptOptimization from '@deepseek-ai/dsh-command-prompt-optimization'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { GoalId } from '@deepseek-ai/dsh-goal'
import {
  ArtifactRef,
  ControllerLeaseActionId,
  ControllerLeaseId,
  HypothesisId,
  PromptOptimizationError,
  PromptOptimizationService,
  type ExperimentAction,
  type EvaluationAction,
  type EvaluationRecoveryRequest,
  type ControllerLeaseAction,
  type ContinuationDirectiveAction,
  type ContinuationDirectiveRequest,
  type ControllerLeaseRequest,
  type ExperimentRequest,
  type GateRequest,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
} from '@deepseek-ai/dsh-prompt-optimization'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'

interface ServiceCall<T> {
  readonly agent: Agent
  readonly request: T
}

class StubPromptOptimizationService extends PromptOptimizationService {
  override listDatasetSources(): Promise<never> { return Promise.reject(new Error('unused')) }
  override previewDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }

  readonly observations: ServiceCall<ObserveRequest>[] = []
  readonly controllerCalls: ServiceCall<ControllerLeaseRequest>[] = []
  controllerStatus: Observation['controller'] = { status: 'unbound' }
  failure: unknown

  async observe(agent: Agent, request: ObserveRequest): Promise<Observation> {
    if (this.failure !== undefined) throw this.failure
    this.observations.push({ agent, request })
    return {
      schemaVersion: 12,
      studyId: request.studyId,
      revision: 3,
      state: 'exploring',
      objective: 'Improve segmentation precision.',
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
      controller: this.controllerStatus,
      allowedActions: this.controllerStatus.status === 'owned'
        ? [{ kind: 'propose_hypothesis', mode: 'execute', reason: 'Owned.' }]
        : [{ kind: 'propose_hypothesis', mode: 'suggest_only', reason: 'Human control required.' }],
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
    }
  }

  async commitControllerLease(
    agent: Agent,
    request: ControllerLeaseRequest,
  ): Promise<ControllerLeaseAction> {
    if (this.failure !== undefined) throw this.failure
    this.controllerCalls.push({ agent, request })
    const generation = request.operation === 'transfer' ? 2 : 1
    return {
      schemaVersion: 1,
      actionId: ControllerLeaseActionId(`controller-action-${'d'.repeat(64)}`),
      studyId: request.studyId,
      operation: request.operation,
      leaseId: ControllerLeaseId(`controller-lease-${'c'.repeat(64)}`),
      leaseGeneration: generation,
      status: request.operation === 'release' ? 'released' : 'active',
      harnessSessionId: agent.session.id,
      goalId: GoalId('goal-owner'),
      previousRevision: request.expectedRevision,
      newRevision: request.expectedRevision + 1,
    }
  }

  async commitHypothesis(_agent: Agent, request: HypothesisRequest): Promise<HypothesisAction> {
    return {
      schemaVersion: 1,
      actionId: ControllerLeaseActionId('unused') as unknown as HypothesisAction['actionId'],
      studyId: request.studyId,
      hypothesisId: HypothesisId('unused'),
      operation: request.operation,
      status: request.operation === 'retire' ? 'retired' : 'proposed',
      controllerLeaseId: ControllerLeaseId('unused'),
      controllerLeaseGeneration: 1,
      previousRevision: request.expectedRevision,
      newRevision: request.expectedRevision + 1,
    }
  }

  async commitDirective(
    _agent: Agent,
    _request: ContinuationDirectiveRequest,
  ): Promise<ContinuationDirectiveAction> {
    throw new Error('continuation directives are outside this Controller command test')
  }

  async commitExperiment(_agent: Agent, _request: ExperimentRequest): Promise<ExperimentAction> {
    throw new Error('Candidate materialization is outside this Controller command test')
  }

  async requestGate(_agent: Agent, _request: GateRequest): Promise<EvaluationAction> {
    throw new Error('protected Gate is outside this Controller command test')
  }

  async authorizeGoalCompletion(): Promise<never> {
    throw new Error('Goal completion authorization is outside this test')
  }

  async recoverEvaluation(_agent: Agent, _request: EvaluationRecoveryRequest): Promise<EvaluationAction> {
    throw new Error('Evaluation recovery is outside this Controller command test')
  }
}

interface Harness {
  readonly ctx: Context
  readonly agent: Agent
  readonly service: StubPromptOptimizationService
  readonly plugin: Awaited<ReturnType<Context['plugin']>>
}

/** Build a live Agent accepted by the exact-identity registry. */
function makeAgent(ctx: Context, id: string): Agent {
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

async function harness(): Promise<Harness> {
  const ctx = new Context()
  await ctx.plugin(SessionStore)
  await ctx.plugin(AgentRegistry)
  await ctx.plugin(CommandRuntime)
  await ctx.plugin(StubPromptOptimizationService)
  const plugin = await ctx.plugin(CommandPromptOptimization)
  const agent = makeAgent(ctx, `command-prompt-optimization-${Math.random()}`)
  ctx.agents.register(agent)
  return { ctx, agent, service: ctx.promptOptimization as StubPromptOptimizationService, plugin }
}

async function run(test: Harness, suffix: string) {
  const execution = await test.ctx.commands.execute(
    test.agent,
    `/prompt-optimizer${suffix}`,
    new AbortController().signal,
  )
  if (execution === undefined) throw new Error('prompt-optimizer command was not registered')
  return execution.result
}

describe('@deepseek-ai/dsh-command-prompt-optimization registration', () => {
  it('registers one Loader-safe command and disposes it', async () => {
    const test = await harness()
    expect(CommandPromptOptimization.name).toBe('command-prompt-optimization')
    expect(CommandPromptOptimization.inject).toEqual(['agents', 'commands', 'promptOptimization'])
    expect('default' in CommandPromptOptimization).toBe(false)
    const loader = Object.create(Loader.prototype) as Loader
    expect(loader.unwrapExports(CommandPromptOptimization)).toBe(CommandPromptOptimization)
    expect(test.ctx.commands.list(test.agent)).toContainEqual({
      name: 'prompt-optimizer',
      description: 'inspect or change Prompt Optimization Controller Lease ownership',
      input: { hint: '<attach|transfer|release|status> <study-id>' },
    })

    await test.plugin.dispose()
    expect(test.ctx.commands.find(test.agent, 'prompt-optimizer')).toBeUndefined()
  })
})

describe('/prompt-optimizer human command', () => {
  it('shows caller-relative status without mutating Controller ownership', async () => {
    const test = await harness()
    await expect(run(test, ' status segmentation-v1')).resolves.toEqual({
      kind: 'success',
      text: [
        'Prompt Optimization Study: segmentation-v1',
        'Revision: 3',
        'Controller: unbound',
        'Hypothesis writes: suggest_only',
      ].join('\n'),
    })
    expect(test.service.observations).toHaveLength(1)
    expect(test.service.observations[0]?.agent).toBe(test.agent)
    expect(test.service.controllerCalls).toEqual([])
  })

  it.each([
    ['attach', 'acquire', 'attached', 1],
    ['transfer', 'transfer', 'transferred', 2],
    ['release', 'release', 'released', 1],
  ] as const)('maps %s to one revision-fenced %s mutation', async (input, operation, verb, generation) => {
    const test = await harness()
    const result = await run(test, ` ${input} segmentation-v1`)
    expect(result.kind).toBe('success')
    expect(result.text).toContain(`Controller Lease ${verb}.`)
    expect(result.text).toContain('Revision: 4')
    expect(result.text).toContain(`Lease generation: ${generation}`)
    expect(test.service.observations[0]?.agent).toBe(test.agent)
    expect(test.service.observations[0]?.request).toMatchObject({ studyId: 'segmentation-v1' })
    expect(test.service.controllerCalls[0]?.agent).toBe(test.agent)
    expect(test.service.controllerCalls[0]?.request).toMatchObject({
      studyId: 'segmentation-v1',
      expectedRevision: 3,
      operation,
    })
    expect(test.service.controllerCalls[0]?.request.idempotencyKey)
      .toMatch(new RegExp(`^${operation}-cmd-[a-z0-9]+-1$`, 'u'))
  })

  it('reports owned status with its generation and executable hypothesis authority', async () => {
    const test = await harness()
    test.service.controllerStatus = { status: 'owned', leaseGeneration: 4 }
    const result = await run(test, ' status segmentation-v1')
    expect(result.text).toContain('Controller: owned\nLease generation: 4\nHypothesis writes: execute')
  })

  it('rejects invalid grammar and Study identities before service calls', async () => {
    for (const suffix of ['', ' attach', ' delete segmentation-v1', ' attach ../escape', ' status a b']) {
      const test = await harness()
      await expect(run(test, suffix)).resolves.toEqual({
        kind: 'error',
        text: 'Usage: /prompt-optimizer <attach|transfer|release|status> <study-id>',
      })
      expect(test.service.observations).toEqual([])
      expect(test.service.controllerCalls).toEqual([])
    }
  })

  it('rejects a child Agent before reading or mutating a Study', async () => {
    const test = await harness()
    const child = makeAgent(test.ctx, `command-prompt-child-${Math.random()}`)
    test.ctx.agents.enter(child, test.agent)
    test.ctx.agents.announce(child)
    const execution = await test.ctx.commands.execute(
      child,
      '/prompt-optimizer transfer segmentation-v1',
      new AbortController().signal,
    )
    expect(execution?.result).toEqual({
      kind: 'error',
      text: 'Prompt Optimization Controller Lease commands require a live top-level Agent.',
    })
    expect(test.service.observations).toEqual([])
    expect(test.service.controllerCalls).toEqual([])
  })

  it('returns stable Prompt Optimization failures directly and preserves unexpected failures', async () => {
    const expected = await harness()
    expected.service.failure = new PromptOptimizationError(
      'study already has an active Controller Lease',
      'CONTROLLER_LEASE_HELD',
    )
    await expect(run(expected, ' attach segmentation-v1')).resolves.toEqual({
      kind: 'error',
      text: 'study already has an active Controller Lease',
    })

    const unexpected = await harness()
    unexpected.service.failure = new Error('unexpected provider failure')
    await expect(run(unexpected, ' status segmentation-v1')).rejects.toThrow('unexpected provider failure')
  })
})
