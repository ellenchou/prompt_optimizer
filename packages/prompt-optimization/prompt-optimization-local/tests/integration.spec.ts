import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import GoalService from '@deepseek-ai/dsh-goal'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import LlmRuntime, { LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { ArtifactRef, HypothesisId, StudyId, type CandidateAction, type HypothesisAction } from '@deepseek-ai/dsh-prompt-optimization'
import LocalPromptOptimizationService from '@deepseek-ai/dsh-prompt-optimization-local'
import SessionStore, { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'

const KERNEL_ROOT = fileURLToPath(new URL('../../../../python/prompt-optimization/src/', import.meta.url))
const SEED_FILE = fileURLToPath(new URL('../../../../examples/prompt-optimizer/study.seed.json', import.meta.url))
const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'

let directory = ''
let ctx: Context
let agent: Agent
let fibers: Array<{ dispose(): Promise<void> }> = []
let selectionAdapter: SelectionAdapter

interface RegisterAgentOptions {
  readonly parentSession?: SessionId
  readonly seed?: readonly SessionEvent[]
  readonly createGoal?: boolean
  readonly provider?: string
  readonly model?: string
}

class SelectionAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const baseline = options.system?.startsWith('Segment Chinese product queries conservatively.') === true
    yield {
      type: 'text-delta',
      index: 0,
      text: JSON.stringify({
        outputs: [
          {
            sample_id: 'selection-target-1',
            segments: baseline ? ['华为mate60pro', '手机壳'] : ['华为', 'mate60pro', '手机壳'],
          },
          { sample_id: 'selection-guard-1', segments: ['苹果手机', '充电器'] },
        ],
      }),
    }
    yield { type: 'finish', reason: { kind: 'stop' } }
  }
}

/** Register one live Agent and optionally create its initial active Goal. */
function registerAgent(id: string, options: RegisterAgentOptions = {}): Agent {
  const session = ctx.sessions.create(SessionId(id), {
    ...options.seed === undefined ? {} : { seed: options.seed },
    ...options.parentSession === undefined ? {} : { meta: { parentSession: options.parentSession } },
  })
  const inbox = new Inbox(session, { inserted: () => {}, discarded: () => {}, claimed: () => {} })
  let status: AgentStatus = 'idle'
  const value: Agent = {
    id: session.id,
    options: {
      ...options.provider === undefined ? {} : { provider: options.provider },
      ...options.model === undefined ? {} : { model: options.model },
    },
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
  ctx.agents.register(value)
  if (options.createGoal ?? true) {
    ctx.goals.create(value, { objective: 'Optimize the seeded Prompt Study.' })
  }
  return value
}

async function acquire(owner: Agent, idempotencyKey = 'human-attach-1'): Promise<void> {
  await ctx.promptOptimization.commitControllerLease(owner, {
    studyId: StudyId('segmentation-v1'),
    expectedRevision: 3,
    idempotencyKey,
    operation: 'acquire',
  })
}

describe('local Prompt Optimization provider', () => {
  beforeEach(async () => {
    fibers = []
    directory = await mkdtemp(join(tmpdir(), 'dsh-prompt-optimization-'))
    ctx = new Context()
    for (const plugin of [SessionStore, AgentRegistry, GoalService, LlmRuntime, LocalSubprocessRuntime, LocalJobRegistry]) {
      const fiber = await ctx.plugin(plugin)
      fibers.unshift(fiber)
    }
    selectionAdapter = new SelectionAdapter()
    ctx.llm.registerAdapter(['selection-mock'], selectionAdapter)
    ctx.jobs.attachController('prompt-optimization-integration-test')
    agent = registerAgent('prompt-optimization-owner')
    const providerFiber = await ctx.plugin(LocalPromptOptimizationService, {
      kernelRoot: KERNEL_ROOT,
      databasePath: join(directory, 'studies.db'),
      artifactRoot: join(directory, 'artifacts'),
      seedFile: SEED_FILE,
    })
    fibers.unshift(providerFiber)
  })

  afterEach(async () => {
    for (const fiber of fibers) await fiber.dispose()
    if (directory.length > 0) await rm(directory, { recursive: true, force: true })
  })

  it('bootstraps a trusted seed and returns an unbound blind observation', async () => {
    const observed = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
    })
    const encoded = JSON.stringify(observed)
    expect(observed.revision).toBe(3)
    expect(observed.controller).toEqual({ status: 'unbound' })
    expect(observed.allowedActions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'propose_hypothesis', mode: 'suggest_only' }),
      expect.objectContaining({ kind: 'request_experiment', mode: 'suggest_only' }),
    ]))
    expect(encoded).not.toContain(SECRET)
    expect(encoded).not.toContain(directory)
    expect(encoded).not.toContain(SEED_FILE)
  })

  it('fails closed when the caller holds a stale revision', async () => {
    await expect(ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 2,
    })).rejects.toMatchObject({
      code: 'STUDY_REVISION_MISMATCH',
    })
  })

  it('acquires control, commits one hypothesis, and replays both idempotency keys', async () => {
    const leaseEvents: unknown[] = []
    const hypothesisEvents: HypothesisAction[] = []
    ctx.on('prompt-optimization/controller-lease-committed', (payload) => { leaseEvents.push(payload.action) })
    ctx.on('prompt-optimization/hypothesis-committed', (action) => { hypothesisEvents.push(action) })
    const leaseRequest = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'human-attach-replay',
      operation: 'acquire' as const,
    }
    const lease = await ctx.promptOptimization.commitControllerLease(agent, leaseRequest)
    const replayedLease = await ctx.promptOptimization.commitControllerLease(agent, leaseRequest)
    expect(replayedLease).toEqual(lease)
    expect(lease).toMatchObject({ previousRevision: 3, newRevision: 4, leaseGeneration: 1 })

    const request = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-propose-1',
      operation: 'propose' as const,
      hypothesisId: HypothesisId('hypothesis-2'),
      statement: 'Adding explicit compound-noun counterexamples should reduce over-segmentation.',
      falsificationCondition: 'Reject when the model-suffix cluster score does not improve by 50 bps.',
      targetClusterIds: ['cluster-model-suffix'],
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Cluster evidence shows suffix boundaries dominate remaining failures.',
    }
    const committed = await ctx.promptOptimization.commitHypothesis(agent, request)
    expect(committed.actionId).toMatch(/^hypothesis-action-[0-9a-f]{64}$/)
    expect(committed).toMatchObject({
      hypothesisId: 'hypothesis-2',
      operation: 'propose',
      status: 'proposed',
      controllerLeaseId: lease.leaseId,
      controllerLeaseGeneration: 1,
      previousRevision: 4,
      newRevision: 5,
    })
    const replayed = await ctx.promptOptimization.commitHypothesis(agent, request)
    expect(replayed).toEqual(committed)
    expect(leaseEvents).toEqual([lease])
    expect(hypothesisEvents).toEqual([committed])
    expect(agent.session.events.filter(event => event.type === 'prompt-optimization/controller-change'))
      .toHaveLength(1)
    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
    })
    expect(observation.revision).toBe(5)
    expect(observation.controller).toEqual({ status: 'owned', leaseGeneration: 1 })
    expect(observation.hypotheses.map(hypothesis => hypothesis.hypothesisId))
      .toEqual(['hypothesis-1', 'hypothesis-2'])
    expect(JSON.stringify(observation)).not.toContain(SECRET)
  })

  it('materializes one durable Candidate, replays exactly, and projects only its identity', async () => {
    await acquire(agent)
    const events: CandidateAction[] = []
    ctx.on('prompt-optimization/candidate-committed', (action) => { events.push(action) })
    const candidatePrompt = 'Segment product-model suffixes only when the suffix is a standalone lexical token.'
    const request = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-candidate-1',
      operation: 'materialize_candidate' as const,
      hypothesisId: HypothesisId('hypothesis-1'),
      parentCandidateIds: [],
      candidatePrompt,
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'The largest observed failure cluster concerns model-suffix boundaries.',
    }
    const committed = await ctx.promptOptimization.commitExperiment(agent, request)
    const replayed = await ctx.promptOptimization.commitExperiment(agent, request)
    if (committed.operation !== 'materialize_candidate' || replayed.operation !== 'materialize_candidate') {
      throw new Error('expected Candidate materialization actions')
    }

    expect(replayed).toEqual(committed)
    expect(committed).toMatchObject({
      operation: 'materialize_candidate',
      hypothesisId: 'hypothesis-1',
      status: 'materialized',
      generation: 1,
      parentCandidateIds: [],
      budget: { name: 'candidates', committed: 1, remaining: 24 },
      previousRevision: 4,
      newRevision: 5,
    })
    expect(committed.candidateId).toMatch(/^candidate-[0-9a-f]{64}$/)
    expect(committed.promptArtifactRef).toBe(`artifact:sha256:${committed.promptSha256}`)
    expect(events).toEqual([committed])

    const artifactPath = join(directory, 'artifacts', committed.promptSha256.slice(0, 2), committed.promptSha256)
    await expect(readFile(artifactPath, 'utf8')).resolves.toBe(candidatePrompt)
    const observation = await ctx.promptOptimization.observe(agent, { studyId: StudyId('segmentation-v1') })
    expect(observation).toMatchObject({
      revision: 5,
      frontier: { candidates: [{
        candidateId: committed.candidateId,
        hypothesisId: 'hypothesis-1',
        status: 'materialized',
        generation: 1,
        parentCandidateIds: [],
        prompt: { sha256: committed.promptSha256, artifactRef: committed.promptArtifactRef },
      }] },
    })
    expect(observation.budget.counters).toContainEqual({
      name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24,
    })
    expect(JSON.stringify(observation)).not.toContain(candidatePrompt)
  })

  it('runs one Screen Evaluation as a Harness Job and settles before Job completion', async () => {
    await acquire(agent)
    const candidate = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-candidate-screen',
      operation: 'materialize_candidate',
      hypothesisId: HypothesisId('hypothesis-1'),
      parentCandidateIds: [],
      candidatePrompt: 'Keep compound product-model suffixes intact unless a lexical boundary is explicit.',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Materialize a bounded Candidate before deterministic screening.',
    })
    if (candidate.operation !== 'materialize_candidate') throw new Error('expected Candidate action')
    const started: unknown[] = []
    const settled: unknown[] = []
    ctx.on('prompt-optimization/evaluation-started', (payload) => { started.push(payload.action) })
    ctx.on('prompt-optimization/evaluation-settled', (result) => { settled.push(result) })
    const request = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 5,
      idempotencyKey: 'agent-screen-1',
      operation: 'screen_candidate' as const,
      candidateId: candidate.candidateId,
      evaluationProfile: 'static-v1' as const,
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Run the deterministic structural screen before choosing another research action.',
    }
    const action = await ctx.promptOptimization.commitExperiment(agent, request)
    if (action.operation !== 'screen_candidate' || action.jobId === undefined) {
      throw new Error('expected a bound Screen Evaluation action')
    }
    expect(action).toMatchObject({
      status: 'running', attempt: 1, previousRevision: 5, newRevision: 6,
      evaluationScope: 'screen',
      budgets: [{ name: 'episodes', reserved: 1, remaining: 5 }],
    })
    expect(agent.session.events.filter(event => event.type === 'prompt-optimization/evaluation-job'))
      .toHaveLength(1)

    const job = await ctx.jobs.wait(action.jobId, 5_000, agent)
    expect(job).toMatchObject({
      kind: 'prompt-optimization-evaluation', status: 'completed', detail: 'revision 7',
    })
    const output = ctx.jobs.read(action.jobId, agent).text
    expect(output).toContain(`"evaluation_run_id":"${action.evaluationRunId}"`)
    expect(output).toContain('"status":"completed"')
    expect(started).toHaveLength(1)
    expect(settled).toHaveLength(1)

    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'), expectedRevision: 7,
    })
    expect(observation.state).toBe('exploring')
    expect(observation.evaluations).toEqual([
      expect.objectContaining({
        evaluationRunId: action.evaluationRunId,
        candidateId: candidate.candidateId,
        evaluationScope: 'screen',
        status: 'completed',
        attempt: 1,
        budgets: [{
          name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed',
        }],
      }),
    ])
    expect(observation.evaluations[0]?.evidenceRef).toMatch(/^artifact:sha256:[0-9a-f]{64}$/)
    expect(observation.evaluations[0]?.aggregateMetrics).toEqual(expect.arrayContaining([
      { name: 'static_screen_pass_bps', value: 10_000 },
    ]))
    expect(observation.budget.counters).toContainEqual({
      name: 'episodes', hardLimit: 8, used: 3, reserved: 0, remaining: 5,
    })
    const replayed = await ctx.promptOptimization.commitExperiment(agent, request)
    expect(replayed).toMatchObject({
      actionId: action.actionId,
      evaluationRunId: action.evaluationRunId,
      status: 'completed',
      jobId: action.jobId,
    })
    expect(ctx.jobs.list(agent)).toHaveLength(1)
    expect(started).toHaveLength(1)
  })

  it('runs paired Selection calls through the frozen Agent route and exposes only aggregates', async () => {
    agent = registerAgent('prompt-optimization-selection-owner', {
      provider: 'selection-mock',
      model: 'selection-model',
    })
    await acquire(agent, 'human-attach-selection')
    const candidate = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-candidate-selection',
      operation: 'materialize_candidate',
      hypothesisId: HypothesisId('hypothesis-1'),
      parentCandidateIds: [],
      candidatePrompt: 'Keep product brand, model suffix, and accessory terms in stable contiguous segments.',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Materialize one Candidate for paired Selection Evaluation.',
    })
    if (candidate.operation !== 'materialize_candidate') throw new Error('expected Candidate action')
    const screenAction = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 5,
      idempotencyKey: 'agent-screen-selection',
      operation: 'screen_candidate',
      candidateId: candidate.candidateId,
      evaluationProfile: 'static-v1',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Establish the structural prerequisite for Selection Evaluation.',
    })
    if (screenAction.operation !== 'screen_candidate' || screenAction.jobId === undefined) {
      throw new Error('expected Screen Evaluation Job')
    }
    await ctx.jobs.wait(screenAction.jobId, 5_000, agent)

    const selectionAction = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 7,
      idempotencyKey: 'agent-selection-1',
      operation: 'evaluate_candidate',
      candidateId: candidate.candidateId,
      evaluationProfile: 'selection-v1',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Compare the screened Candidate with the current checkpoint.',
    })
    if (selectionAction.operation !== 'evaluate_candidate'
      || selectionAction.jobId === undefined
      || selectionAction.selection === undefined) {
      throw new Error('expected Selection Evaluation Job with frozen Selection identity')
    }
    expect(selectionAction).toMatchObject({
      evaluationScope: 'selection',
      selection: {
        sampleCount: 2,
        repeatCount: 1,
        evaluatorProvider: 'selection-mock',
        evaluatorModel: 'selection-model',
      },
      budgets: [
        { name: 'episodes', reserved: 1, remaining: 4 },
        { name: 'model_calls', reserved: 2, remaining: 18 },
        { name: 'selection_samples', reserved: 4, remaining: 96 },
      ],
    })
    const job = await ctx.jobs.wait(selectionAction.jobId, 5_000, agent)
    expect(job).toMatchObject({ status: 'completed', detail: 'revision 9' })
    expect(selectionAdapter.requests).toHaveLength(2)
    expect(selectionAdapter.requests.map(request => [request.provider, request.model, request.maxTokens]))
      .toEqual([
        ['selection-mock', 'selection-model', selectionAction.selection.evaluatorMaxTokens],
        ['selection-mock', 'selection-model', selectionAction.selection.evaluatorMaxTokens],
      ])
    const requestEvents = agent.session.events.filter(
      event => event.type === 'prompt-optimization/evaluation-llm-request',
    )
    expect(requestEvents).toHaveLength(2)
    expect(requestEvents.map(event => event.data)).toMatchObject([
      {
        evaluationRunId: selectionAction.evaluationRunId,
        arm: 'baseline',
        repeatIndex: 1,
        requestTemplate: 'segmentation-boundaries-v1',
        promptArtifactRef: selectionAction.selection.checkpointArtifactRef,
        selectionManifestRef: selectionAction.selection.manifestArtifactRef,
        selectionManifestSha256: selectionAction.selection.manifestSha256,
        evaluatorProvider: 'selection-mock',
        evaluatorModel: 'selection-model',
        evaluatorMaxTokens: selectionAction.selection.evaluatorMaxTokens,
      },
      {
        evaluationRunId: selectionAction.evaluationRunId,
        arm: 'candidate',
        repeatIndex: 1,
        promptArtifactRef: selectionAction.selection.candidateArtifactRef,
      },
    ])
    for (const event of requestEvents) {
      expect(event.data.callId).toMatch(/^evaluation-call-[0-9a-f]{64}$/)
      expect(event.data.systemPromptSha256).toMatch(/^[0-9a-f]{64}$/)
      expect(event.data.userPromptSha256).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(requestEvents[0]?.data.callId).not.toBe(requestEvents[1]?.data.callId)
    expect(requestEvents[0]?.data.systemPromptSha256)
      .not.toBe(selectionAction.selection.checkpointSha256)
    expect(requestEvents[1]?.data.systemPromptSha256)
      .not.toBe(selectionAction.selection.candidateSha256)
    const requestEventText = JSON.stringify(requestEvents)
    expect(requestEventText).not.toContain('华为mate60pro手机壳')
    expect(requestEventText).not.toContain('苹果手机充电器')
    expect(requestEventText).not.toContain('segments')
    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 9,
    })
    const selected = observation.evaluations.find(
      evaluation => evaluation.evaluationRunId === selectionAction.evaluationRunId,
    )
    expect(selected).toMatchObject({
      evaluationScope: 'selection',
      evaluationProfile: 'selection-v1',
      status: 'completed',
      budgets: [
        { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
        { name: 'model_calls', amount: 2, committed: 2, released: 0, reserved: 0, status: 'committed' },
        { name: 'selection_samples', amount: 4, committed: 4, released: 0, reserved: 0, status: 'committed' },
      ],
    })
    expect(selected?.aggregateMetrics).toEqual(expect.arrayContaining([
      { name: 'target_delta_f1_bps', value: 3333 },
      { name: 'guard_delta_f1_bps', value: 0 },
    ]))
    const publicText = JSON.stringify({ events: agent.session.events, job, observation })
    expect(publicText).not.toContain('华为mate60pro手机壳')
    expect(publicText).not.toContain('苹果手机充电器')
  })

  it('retires a mutable hypothesis only after acquiring the Controller Lease', async () => {
    await acquire(agent)
    const retired = await ctx.promptOptimization.commitHypothesis(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-retire-1',
      operation: 'retire',
      hypothesisId: HypothesisId('hypothesis-1'),
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'c'.repeat(64)}`)],
      rationale: 'The current evidence supports closing this hypothesis without an experiment.',
    })
    expect(retired).toMatchObject({
      hypothesisId: 'hypothesis-1',
      operation: 'retire',
      status: 'retired',
      previousRevision: 4,
      newRevision: 5,
    })
    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
    })
    expect(observation.hypotheses[0]?.status).toBe('retired')
  })

  it('keeps a fork read-only until an explicit transfer replaces the owner', async () => {
    await acquire(agent)
    const fork = registerAgent('prompt-optimization-fork', { parentSession: agent.session.id })
    const forkObservation = await ctx.promptOptimization.observe(fork, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
    })
    expect(forkObservation.controller).toEqual({ status: 'held_by_other', leaseGeneration: 1 })
    expect(forkObservation.allowedActions).toContainEqual(expect.objectContaining({
      kind: 'propose_hypothesis',
      mode: 'suggest_only',
    }))
    await expect(ctx.promptOptimization.commitHypothesis(fork, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'fork-propose-before-transfer',
      operation: 'propose',
      hypothesisId: HypothesisId('hypothesis-fork'),
      statement: 'A fork must not write before explicit ownership transfer.',
      falsificationCondition: 'Reject if the controller mismatch is not enforced.',
      targetClusterIds: ['cluster-model-suffix'],
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'This request verifies that fork lineage does not imply authority.',
    })).rejects.toMatchObject({ code: 'CONTROLLER_LEASE_MISMATCH' })

    const transferred = await ctx.promptOptimization.commitControllerLease(fork, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'human-transfer-fork',
      operation: 'transfer',
    })
    expect(transferred).toMatchObject({ leaseGeneration: 2, previousRevision: 4, newRevision: 5 })
    await expect(ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 5,
    })).resolves.toMatchObject({ controller: { status: 'held_by_other', leaseGeneration: 2 } })
    await expect(ctx.promptOptimization.observe(fork, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 5,
    })).resolves.toMatchObject({ controller: { status: 'owned', leaseGeneration: 2 } })
  })

  it('retains ownership after rebuilding the same Session and Goal from durable events', async () => {
    await acquire(agent)
    const sessionId = agent.session.id
    const seed = agent.session.events

    for (const fiber of fibers) await fiber.dispose()
    fibers = []
    ctx = new Context()
    for (const plugin of [SessionStore, AgentRegistry, GoalService, LlmRuntime, LocalSubprocessRuntime, LocalJobRegistry]) {
      const fiber = await ctx.plugin(plugin)
      fibers.unshift(fiber)
    }
    ctx.jobs.attachController('prompt-optimization-integration-test')
    agent = registerAgent(sessionId, { seed, createGoal: false })
    const providerFiber = await ctx.plugin(LocalPromptOptimizationService, {
      kernelRoot: KERNEL_ROOT,
      databasePath: join(directory, 'studies.db'),
      artifactRoot: join(directory, 'artifacts'),
    })
    fibers.unshift(providerFiber)

    const goal = ctx.goals.get(agent)
    expect(goal).toMatchObject({ phase: 'active' })
    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
    })
    expect(observation.controller).toEqual({ status: 'owned', leaseGeneration: 1 })
    expect(observation.allowedActions).toContainEqual(expect.objectContaining({
      kind: 'propose_hypothesis',
      mode: 'execute',
    }))
  })

  it('maps invalid identities, conflicting retries, and foreign artifacts to stable errors', async () => {
    await acquire(agent)
    const base = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-propose-1',
      operation: 'propose' as const,
      hypothesisId: HypothesisId('hypothesis-2'),
      statement: 'Adding explicit compound-noun counterexamples should reduce over-segmentation.',
      falsificationCondition: 'Reject when the model-suffix cluster score does not improve by 50 bps.',
      targetClusterIds: ['cluster-model-suffix'],
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Cluster evidence shows suffix boundaries dominate remaining failures.',
    }
    await expect(ctx.promptOptimization.commitHypothesis(agent, {
      ...base,
      idempotencyKey: 'agent-invalid-id',
      hypothesisId: HypothesisId('../escape'),
    })).rejects.toMatchObject({ code: 'INVALID_HYPOTHESIS_ID' })
    await ctx.promptOptimization.commitHypothesis(agent, base)
    await expect(ctx.promptOptimization.commitHypothesis(agent, {
      ...base,
      statement: 'A different statement for the same key.',
    })).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' })
    await expect(ctx.promptOptimization.commitHypothesis(agent, {
      ...base,
      idempotencyKey: 'agent-propose-2',
      hypothesisId: HypothesisId('hypothesis-3'),
      expectedRevision: 5,
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'e'.repeat(64)}`)],
    })).rejects.toMatchObject({ code: 'FORBIDDEN_ARTIFACT_REF' })
  })
})
