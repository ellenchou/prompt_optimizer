import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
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
import { ArtifactRef, CandidateId, EpisodeId, HypothesisId, StudyId, type CandidateAction, type HypothesisAction } from '@deepseek-ai/dsh-prompt-optimization'
import LocalPromptOptimizationService from '@deepseek-ai/dsh-prompt-optimization-local'
import PromptOptimizationEvaluatorRegistry from '@deepseek-ai/dsh-prompt-optimization-evaluator'
import * as OnlineEvaluator from '@deepseek-ai/dsh-prompt-optimization-evaluator-online'
import SessionStore, { SessionId, type SessionEvent } from '@deepseek-ai/dsh-session'
import { WorkspaceId } from '@deepseek-ai/dsh-workspace'

const KERNEL_ROOT = fileURLToPath(new URL('../../../../python/prompt-optimization/src/', import.meta.url))
const SEED_FILE = fileURLToPath(new URL('../../../../examples/prompt-optimizer/study.seed.json', import.meta.url))
const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'
const SEEDED_EPISODE_ID = EpisodeId(`episode-${'1'.repeat(64)}`)
const DATASET_WORKSPACE_ID = WorkspaceId('workspace-import-test')

let directory = ''
let ctx: Context
let agent: Agent
let fibers: Array<{ dispose(): Promise<void> }> = []
let selectionAdapter: SelectionAdapter
let workspaceRoot = ''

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
    const message = options.messages.at(-1)
    const input = message?.content
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')
    const output = input === 'TOP_SECRET_PROTECTED_SAMPLE'
      ? baseline ? 'TOP_SECRET_PROTECTED_SAMPLE' : 'TOP_SECRET/_PROTECTED_SAMPLE'
      : input === 'HIDDEN_GUARD_SAMPLE'
        ? 'HIDDEN_GUARD/_SAMPLE'
        : input === '\u5c0f\u7c7314ultra\u4fdd\u62a4\u58f3'
          ? baseline ? '\u5c0f\u7c7314ultra/\u4fdd\u62a4\u58f3' : '\u5c0f\u7c73/14ultra/\u4fdd\u62a4\u58f3'
          : input === '\u4e09\u661f\u624b\u673a\u6570\u636e\u7ebf'
            ? '\u4e09\u661f\u624b\u673a/\u6570\u636e\u7ebf'
            : input === '\u8363\u8000magic6\u624b\u673a\u819c'
              ? baseline ? '\u8363\u8000magic6/\u624b\u673a\u819c' : '\u8363\u8000/magic6/\u624b\u673a\u819c'
              : input === '\u5c0f\u7c73\u624b\u673a\u5145\u7535\u5934'
                ? '\u5c0f\u7c73\u624b\u673a/\u5145\u7535\u5934'
                : input === '\u534e\u4e3amate60pro\u624b\u673a\u58f3'
                  ? baseline ? '\u534e\u4e3amate60pro/\u624b\u673a\u58f3' : '\u534e\u4e3a/mate60pro/\u624b\u673a\u58f3'
                  : input === '\u82f9\u679c\u624b\u673a\u5145\u7535\u5668'
                    ? '\u82f9\u679c\u624b\u673a/\u5145\u7535\u5668'
                    : undefined
    if (output === undefined) throw new Error('selection adapter received an unknown private sample')
    yield { type: 'text-delta', index: 0, text: output }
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


async function writeDataset(relativePath: string, prefix: string): Promise<void> {
  const rows = Array.from({ length: 6 }, (_, index) => ({
    text: `${prefix}样本${String(index + 1)}手机壳`,
    gold_seg: `${prefix}/样本${String(index + 1)}/手机壳`,
  }))
  await writeFile(
    join(workspaceRoot, relativePath),
    rows.map(row => JSON.stringify(row)).join('\n') + '\n',
    'utf8',
  )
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
    for (const plugin of [
      SessionStore,
      AgentRegistry,
      GoalService,
      LlmRuntime,
      LocalSubprocessRuntime,
      LocalJobRegistry,
      PromptOptimizationEvaluatorRegistry,
    ]) {
      const fiber = await ctx.plugin(plugin)
      fibers.unshift(fiber)
    }
    selectionAdapter = new SelectionAdapter()
    ctx.llm.registerAdapter(['selection-mock'], selectionAdapter)
    const evaluatorFiber = await ctx.plugin(OnlineEvaluator, {
      evidenceGrade: 'authoritative',
      temperature: 0.2,
    })
    fibers.unshift(evaluatorFiber)
    ctx.jobs.attachController('prompt-optimization-integration-test')
    agent = registerAgent('prompt-optimization-owner', {
      provider: 'selection-mock',
      model: 'selection-model',
    })
    workspaceRoot = join(directory, 'workspace')
    await mkdir(join(workspaceRoot, 'datasets'), { recursive: true })
    ctx.provide('workspaceRegistry', {
      get: (workspaceId: string) => workspaceId === DATASET_WORKSPACE_ID
        ? {
          id: DATASET_WORKSPACE_ID,
          path: workspaceRoot,
          title: 'Prompt Optimization datasets',
          createdAt: '2026-08-27T00:00:00.000Z',
          updatedAt: '2026-08-27T00:00:00.000Z',
          sessionIds: [agent.session.id],
        }
        : undefined,
    } as never)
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


  it('imports four Workspace JSONL files into one immutable Study and logs one redacted event', async () => {
    const relativePaths = {
      opt_train: 'datasets/opt_train.jsonl',
      opt_val: 'datasets/opt_val.jsonl',
      dev: 'datasets/dev.jsonl',
      protected: 'datasets/protected.jsonl',
    } as const
    await Promise.all(Object.entries(relativePaths).map(([split, relativePath]) =>
      writeDataset(relativePath, split)))

    const listed = await ctx.promptOptimization.listDatasetSources(agent, {
      workspaceId: DATASET_WORKSPACE_ID,
      query: 'datasets/',
    })
    const handleByPath = new Map(listed.sources.map(source => [source.relativePath, source.handleId]))
    const sources = {
      optTrain: handleByPath.get(relativePaths.opt_train),
      optVal: handleByPath.get(relativePaths.opt_val),
      dev: handleByPath.get(relativePaths.dev),
      protected: handleByPath.get(relativePaths.protected),
    }
    if (Object.values(sources).some(handle => handle === undefined)) {
      throw new Error('expected one opaque source handle for every dataset split')
    }
    const preview = await ctx.promptOptimization.previewDatasetImport(agent, {
      studyId: StudyId('workspace-imported-study'),
      workspaceId: DATASET_WORKSPACE_ID,
      sources: sources as {
        optTrain: NonNullable<typeof sources.optTrain>
        optVal: NonNullable<typeof sources.optVal>
        dev: NonNullable<typeof sources.dev>
        protected: NonNullable<typeof sources.protected>
      },
    })
    expect(preview.valid).toBe(true)
    expect(preview.splits.protected.sampleCount).toBe(6)

    const events: unknown[] = []
    ctx.on('prompt-optimization/datasets-imported', (payload) => { events.push(payload.action) })
    const request = {
      studyId: StudyId('workspace-imported-study'),
      workspaceId: DATASET_WORKSPACE_ID,
      previewId: preview.previewId,
      sourceFingerprint: preview.sourceFingerprint,
      idempotencyKey: 'workspace-import-1',
    }
    const committed = await ctx.promptOptimization.commitDatasetImport(agent, request)
    const replayed = await ctx.promptOptimization.commitDatasetImport(agent, request)

    expect(replayed).toEqual(committed)
    expect(committed).toMatchObject({
      revision: 1,
      sampleCounts: { opt_train: 6, opt_val: 6, dev: 6, protected: 6 },
    })
    expect(events).toEqual([committed])
    const durableEvents = agent.session.events.filter(
      event => event.type === 'prompt-optimization/datasets-imported',
    )
    expect(durableEvents).toHaveLength(1)
    expect(durableEvents[0]?.data).not.toHaveProperty('sourceFingerprint')
    expect(JSON.stringify(durableEvents)).not.toContain('protected.jsonl')

    const observed = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('workspace-imported-study'),
      expectedRevision: 1,
    })
    expect(observed.aggregateMetrics).toEqual(expect.arrayContaining([
      { name: 'imported_protected_samples', value: 6 },
    ]))
    expect(JSON.stringify(observed)).not.toContain('protected.jsonl')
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
      episodeId: SEEDED_EPISODE_ID,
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
      episodeId: SEEDED_EPISODE_ID,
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

  it('rejects a second non-terminal Episode for the same Study', async () => {
    await acquire(agent, 'human-attach-episode')
    await ctx.promptOptimization.commitHypothesis(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-propose-episode',
      operation: 'propose',
      hypothesisId: HypothesisId('hypothesis-2'),
      statement: 'A focused suffix rule may improve the target cluster without changing guard cases.',
      falsificationCondition: 'Reject when target evidence does not improve or guard evidence regresses.',
      targetClusterIds: ['cluster-model-suffix'],
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Open a separate bounded search branch for the new hypothesis.',
    })
    await expect(ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 5,
      idempotencyKey: 'agent-open-episode',
      operation: 'open_episode',
      hypothesisId: HypothesisId('hypothesis-2'),
      candidateLimit: 3,
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Create a bounded CandidatePool before materializing alternatives.',
    })).rejects.toMatchObject({ code: 'EPISODE_ALREADY_OPEN' })
    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'), expectedRevision: 5,
    })
    expect(observation.candidatePool.episodes).toHaveLength(1)
    expect(observation.candidatePool.episodes[0]?.episodeId).toBe(SEEDED_EPISODE_ID)
  })

  it('runs one Screen Evaluation as a Harness Job and settles before Job completion', async () => {
    await acquire(agent)
    const candidate = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-candidate-screen',
      operation: 'materialize_candidate',
      episodeId: SEEDED_EPISODE_ID,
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

  it('runs an opt_train Screen through the frozen Agent route and exposes only aggregate evidence', async () => {
    agent = registerAgent('prompt-optimization-model-screen-owner', {
      provider: 'selection-mock',
      model: 'selection-model',
    })
    await acquire(agent, 'human-attach-model-screen')
    const candidate = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-candidate-model-screen',
      operation: 'materialize_candidate',
      episodeId: SEEDED_EPISODE_ID,
      hypothesisId: HypothesisId('hypothesis-1'),
      parentCandidateIds: [],
      candidatePrompt: 'Keep product brand, model suffix, and accessory terms in stable contiguous segments.',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Materialize one Candidate for an opt_train Screen.',
    })
    if (candidate.operation !== 'materialize_candidate') throw new Error('expected Candidate action')

    const action = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 5,
      idempotencyKey: 'agent-model-screen-1',
      operation: 'screen_candidate',
      candidateId: candidate.candidateId,
      evaluationProfile: 'opt-train-screen-v1',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Run the inexpensive opt_train Candidate Screen before Selection.',
    })
    if (action.operation !== 'screen_candidate'
      || action.jobId === undefined
      || action.screen === undefined) {
      throw new Error('expected model-backed Screen Evaluation Job with frozen Screen identity')
    }
    const screenConfig = action.screen
    expect(action).toMatchObject({
      evaluationScope: 'screen',
      evaluationProfile: 'opt-train-screen-v1',
      screen: {
        sampleCount: 2,
        repeatCount: 1,
        evaluatorProvider: 'selection-mock',
        evaluatorModel: 'selection-model',
        evaluatorTemperature: 0.2,
      },
      budgets: [
        { name: 'episodes', reserved: 1, remaining: 5 },
        { name: 'model_calls', reserved: 2, remaining: 30 },
        { name: 'screening_samples', reserved: 4, remaining: 96 },
      ],
    })

    const job = await ctx.jobs.wait(action.jobId, 5_000, agent)
    expect(job).toMatchObject({ status: 'completed', detail: 'revision 7' })
    expect(selectionAdapter.requests).toHaveLength(4)
    expect(selectionAdapter.requests.map(request => [
      request.provider, request.model, request.maxTokens, request.temperature,
    ]))
      .toEqual(Array.from({ length: 4 }, () => [
        'selection-mock',
        'selection-model',
        screenConfig.evaluatorMaxTokens,
        0.2,
      ]))

    const requestEvents = agent.session.events.filter(
      event => event.type === 'prompt-optimization/screen-evaluation-llm-request',
    )
    expect(requestEvents).toHaveLength(2)
    expect(requestEvents.map(event => event.data)).toMatchObject([
      {
        evaluationRunId: action.evaluationRunId,
        arm: 'baseline',
        repeatIndex: 1,
        requestTemplate: 'segmentation-slash-v1',
        promptArtifactRef: screenConfig.checkpointArtifactRef,
        screenManifestRef: screenConfig.manifestArtifactRef,
        screenManifestSha256: screenConfig.manifestSha256,
        evaluatorProvider: 'selection-mock',
        evaluatorModel: 'selection-model',
        evaluatorMaxTokens: screenConfig.evaluatorMaxTokens,
        evaluatorTemperature: 0.2,
      },
      {
        evaluationRunId: action.evaluationRunId,
        arm: 'candidate',
        repeatIndex: 1,
        promptArtifactRef: screenConfig.candidateArtifactRef,
      },
    ])
    const requestEventText = JSON.stringify(requestEvents)
    expect(requestEventText).not.toContain('华为mate60pro手机壳')
    expect(requestEventText).not.toContain('苹果手机充电器')
    expect(requestEventText).not.toContain('segments')

    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'), expectedRevision: 7,
    })
    expect(observation.frontier.candidates).toContainEqual(expect.objectContaining({
      candidateId: candidate.candidateId,
      status: 'screen_passed',
    }))
    const screen = observation.evaluations.find(
      evaluation => evaluation.evaluationRunId === action.evaluationRunId,
    )
    expect(screen).toMatchObject({
      evaluationScope: 'screen',
      evaluationProfile: 'opt-train-screen-v1',
      screenManifestSha256: screenConfig.manifestSha256,
      status: 'completed',
      budgets: [
        { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
        { name: 'model_calls', amount: 2, committed: 2, released: 0, reserved: 0, status: 'committed' },
        { name: 'screening_samples', amount: 4, committed: 4, released: 0, reserved: 0, status: 'committed' },
      ],
    })
    expect(screen?.aggregateMetrics).toEqual(expect.arrayContaining([
      { name: 'screen_pass_bps', value: 10_000 },
      { name: 'new_regression_count', value: 0 },
    ]))
    expect(screen?.evidenceRef).toMatch(/^artifact:sha256:[0-9a-f]{64}$/)
  })

  it('requires CandidatePool shortlisting before paired Selection and exposes only aggregates', async () => {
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
      episodeId: SEEDED_EPISODE_ID,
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

    await expect(ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 7,
      idempotencyKey: 'agent-selection-before-shortlist',
      operation: 'evaluate_candidate',
      candidateId: candidate.candidateId,
      evaluationProfile: 'selection-v1',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Verify that Screen success alone does not grant Selection eligibility.',
    })).rejects.toMatchObject({ code: 'CANDIDATE_NOT_SHORTLISTED' })

    const secondCandidate = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 7,
      idempotencyKey: 'agent-candidate-selection-second',
      operation: 'materialize_candidate',
      episodeId: SEEDED_EPISODE_ID,
      hypothesisId: HypothesisId('hypothesis-1'),
      parentCandidateIds: [],
      candidatePrompt: 'Split recognized brand prefixes while retaining complete model and accessory terms.',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Materialize the second Candidate required for CandidatePool ranking.',
    })
    if (secondCandidate.operation !== 'materialize_candidate') throw new Error('expected Candidate action')
    const secondScreen = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 8,
      idempotencyKey: 'agent-screen-selection-second',
      operation: 'screen_candidate',
      candidateId: secondCandidate.candidateId,
      evaluationProfile: 'static-v1',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Complete Screen for the second Candidate before deterministic Top-K selection.',
    })
    if (secondScreen.operation !== 'screen_candidate' || secondScreen.jobId === undefined) {
      throw new Error('expected second Screen Evaluation Job')
    }
    await ctx.jobs.wait(secondScreen.jobId, 5_000, agent)
    const shortlist = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 10,
      idempotencyKey: 'agent-selection-shortlist',
      operation: 'select_candidates',
      episodeId: SEEDED_EPISODE_ID,
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Commit deterministic Top-K after every Candidate Screen has settled.',
    })
    if (shortlist.operation !== 'select_candidates') throw new Error('expected CandidatePool action')
    expect(shortlist).toMatchObject({
      status: 'shortlisted',
      previousRevision: 10,
      newRevision: 11,
    })
    expect(shortlist.selectedCandidateIds)
      .toEqual(expect.arrayContaining([candidate.candidateId, secondCandidate.candidateId]))

    const selectionAction = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 11,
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
    const selectionConfig = selectionAction.selection
    expect(selectionAction).toMatchObject({
      evaluationScope: 'selection',
      selection: {
        sampleCount: 2,
        repeatCount: 3,
        evaluatorProvider: 'selection-mock',
        evaluatorModel: 'selection-model',
        evaluatorTemperature: 0.2,
      },
      budgets: [
        { name: 'episodes', reserved: 1, remaining: 3 },
        { name: 'model_calls', reserved: 6, remaining: 26 },
        { name: 'selection_samples', reserved: 12, remaining: 88 },
      ],
    })
    const job = await ctx.jobs.wait(selectionAction.jobId, 5_000, agent)
    expect(job).toMatchObject({ status: 'completed', detail: 'revision 13' })
    expect(selectionAdapter.requests).toHaveLength(12)
    expect(selectionAdapter.requests.map(request => [
      request.provider, request.model, request.maxTokens, request.temperature,
    ]))
      .toEqual(Array.from({ length: 12 }, () => [
        'selection-mock',
        'selection-model',
        selectionConfig.evaluatorMaxTokens,
        0.2,
      ]))
    const requestEvents = agent.session.events.filter(
      event => event.type === 'prompt-optimization/evaluation-llm-request',
    )
    expect(requestEvents).toHaveLength(6)
    expect(requestEvents.slice(0, 2).map(event => event.data)).toMatchObject([
      {
        evaluationRunId: selectionAction.evaluationRunId,
        arm: 'baseline',
        repeatIndex: 1,
        requestTemplate: 'segmentation-slash-v1',
        promptArtifactRef: selectionConfig.checkpointArtifactRef,
        selectionManifestRef: selectionConfig.manifestArtifactRef,
        selectionManifestSha256: selectionConfig.manifestSha256,
        evaluatorProvider: 'selection-mock',
        evaluatorModel: 'selection-model',
        evaluatorMaxTokens: selectionConfig.evaluatorMaxTokens,
        evaluatorTemperature: 0.2,
      },
      {
        evaluationRunId: selectionAction.evaluationRunId,
        arm: 'candidate',
        repeatIndex: 1,
        promptArtifactRef: selectionConfig.candidateArtifactRef,
      },
    ])
    for (const event of requestEvents) {
      expect(event.data.callId).toMatch(/^evaluation-call-[0-9a-f]{64}$/)
      expect(event.data.systemPromptSha256).toMatch(/^[0-9a-f]{64}$/)
      expect(event.data.userPromptSha256).toMatch(/^[0-9a-f]{64}$/)
    }
    expect(requestEvents[0]?.data.callId).not.toBe(requestEvents[1]?.data.callId)
    expect(requestEvents[0]?.data.systemPromptSha256)
      .toBe(selectionAction.selection.checkpointSha256)
    expect(requestEvents[1]?.data.systemPromptSha256)
      .toBe(selectionAction.selection.candidateSha256)
    const requestEventText = JSON.stringify(requestEvents)
    expect(requestEventText).not.toContain('华为mate60pro手机壳')
    expect(requestEventText).not.toContain('苹果手机充电器')
    expect(requestEventText).not.toContain('segments')
    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 13,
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
        { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
        { name: 'selection_samples', amount: 12, committed: 12, released: 0, reserved: 0, status: 'committed' },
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

  it('runs the multi-Candidate funnel through Pareto selection and independent dev evidence', async () => {
    agent = registerAgent('prompt-optimization-funnel-owner', {
      provider: 'selection-mock',
      model: 'selection-model',
    })
    await acquire(agent, 'human-attach-funnel')
    const candidatePoolEvents: unknown[] = []
    ctx.on('prompt-optimization/candidate-pool-committed', (action) => { candidatePoolEvents.push(action) })

    const materializeCandidate = async (
      expectedRevision: number,
      idempotencyKey: string,
      candidatePrompt: string,
    ) => {
      const action = await ctx.promptOptimization.commitExperiment(agent, {
        studyId: StudyId('segmentation-v1'),
        expectedRevision,
        idempotencyKey,
        operation: 'materialize_candidate',
        episodeId: SEEDED_EPISODE_ID,
        hypothesisId: HypothesisId('hypothesis-1'),
        parentCandidateIds: [],
        candidatePrompt,
        evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
        rationale: 'Materialize one bounded Candidate for the evidence-grade CandidatePool.',
      })
      if (action.operation !== 'materialize_candidate') throw new Error('expected Candidate action')
      return action
    }
    const runStaticScreen = async (candidateId: ReturnType<typeof CandidateId>, expectedRevision: number, suffix: string) => {
      const action = await ctx.promptOptimization.commitExperiment(agent, {
        studyId: StudyId('segmentation-v1'),
        expectedRevision,
        idempotencyKey: `agent-funnel-screen-${suffix}`,
        operation: 'screen_candidate',
        candidateId,
        evaluationProfile: 'static-v1',
        evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
        rationale: 'Complete one bounded structural Screen before CandidatePool ranking.',
      })
      if (action.operation !== 'screen_candidate' || action.jobId === undefined) {
        throw new Error('expected Screen Evaluation Job')
      }
      await ctx.jobs.wait(action.jobId, 5_000, agent)
      return action
    }
    const runSelection = async (candidateId: ReturnType<typeof CandidateId>, expectedRevision: number, suffix: string) => {
      const action = await ctx.promptOptimization.commitExperiment(agent, {
        studyId: StudyId('segmentation-v1'),
        expectedRevision,
        idempotencyKey: `agent-funnel-selection-${suffix}`,
        operation: 'evaluate_candidate',
        candidateId,
        evaluationProfile: 'selection-v1',
        evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
        rationale: 'Collect K-repeat opt_val evidence for one shortlisted Candidate.',
      })
      if (action.operation !== 'evaluate_candidate' || action.jobId === undefined) {
        throw new Error('expected Selection Evaluation Job')
      }
      await ctx.jobs.wait(action.jobId, 5_000, agent)
      return action
    }

    const first = await materializeCandidate(
      4,
      'agent-funnel-candidate-first',
      'Keep known product brands separate from model suffixes while preserving accessory noun compounds.',
    )
    const firstScreen = await runStaticScreen(first.candidateId, 5, 'first')
    const second = await materializeCandidate(
      7,
      'agent-funnel-candidate-second',
      'Split recognized brand prefixes from model identifiers and retain complete accessory terms.',
    )
    const secondScreen = await runStaticScreen(second.candidateId, 8, 'second')

    const shortlist = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 10,
      idempotencyKey: 'agent-funnel-shortlist',
      operation: 'select_candidates',
      episodeId: SEEDED_EPISODE_ID,
      evidenceRefs: [
        firstScreen.screen?.manifestArtifactRef ?? ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`),
        secondScreen.screen?.manifestArtifactRef ?? ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`),
      ],
      rationale: 'Commit the deterministic Screen Top-K after every Candidate has settled.',
    })
    if (shortlist.operation !== 'select_candidates') throw new Error('expected CandidatePool shortlist action')
    expect(shortlist).toMatchObject({
      status: 'shortlisted',
      previousRevision: 10,
      newRevision: 11,
    })
    expect(shortlist.selectedCandidateIds)
      .toEqual(expect.arrayContaining([first.candidateId, second.candidateId]))

    const firstSelection = await runSelection(first.candidateId, 11, 'first')
    const secondSelection = await runSelection(second.candidateId, 13, 'second')
    const finalist = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 15,
      idempotencyKey: 'agent-funnel-finalist',
      operation: 'select_finalist',
      episodeId: SEEDED_EPISODE_ID,
      evidenceRefs: [
        firstSelection.selection?.manifestArtifactRef ?? ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`),
        secondSelection.selection?.manifestArtifactRef ?? ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`),
      ],
      rationale: 'Select the unique Pareto finalist from completed opt_val evidence.',
    })
    if (finalist.operation !== 'select_finalist' || finalist.finalistCandidateId === undefined) {
      throw new Error('expected unique Pareto finalist')
    }
    expect(finalist).toMatchObject({ status: 'finalist_selected', previousRevision: 15, newRevision: 16 })

    const development = await ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 16,
      idempotencyKey: 'agent-funnel-development',
      operation: 'evaluate_finalist',
      candidateId: finalist.finalistCandidateId,
      evaluationProfile: 'dev-v1',
      evidenceRefs: [finalist.reportRef],
      rationale: 'Validate the Pareto finalist on the independent K-repeat dev split.',
    })
    if (development.operation !== 'evaluate_finalist'
      || development.jobId === undefined
      || development.development === undefined) {
      throw new Error('expected independent dev Evaluation Job')
    }
    expect(development).toMatchObject({
      evaluationScope: 'development',
      evaluationProfile: 'dev-v1',
      status: 'running',
      previousRevision: 16,
      newRevision: 17,
      development: { sampleCount: 2, repeatCount: 3, evaluatorTemperature: 0.2 },
      budgets: [
        { name: 'episodes', reserved: 1, remaining: 1 },
        { name: 'model_calls', reserved: 6, remaining: 14 },
        { name: 'development_samples', reserved: 12, remaining: 188 },
      ],
    })
    const job = await ctx.jobs.wait(development.jobId, 5_000, agent)
    expect(job).toMatchObject({ status: 'completed', detail: 'revision 18' })

    const developmentEvents = agent.session.events.filter(
      event => event.type === 'prompt-optimization/development-evaluation-llm-request',
    )
    expect(developmentEvents).toHaveLength(6)
    expect(developmentEvents.slice(0, 2).map(event => event.data)).toMatchObject([
      {
        evaluationRunId: development.evaluationRunId,
        arm: 'baseline',
        repeatIndex: 1,
        promptArtifactRef: development.development.checkpointArtifactRef,
        devManifestRef: development.development.manifestArtifactRef,
        devManifestSha256: development.development.manifestSha256,
        evaluatorTemperature: 0.2,
      },
      {
        evaluationRunId: development.evaluationRunId,
        arm: 'candidate',
        repeatIndex: 1,
        promptArtifactRef: development.development.candidateArtifactRef,
      },
    ])

    const observation = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'), expectedRevision: 18,
    })
    expect(observation.state).toBe('gate_ready')
    expect(observation.candidatePool.rankings).toHaveLength(2)
    expect(observation.causalLedger).toHaveLength(2)
    expect(observation.causalLedger.every(entry => entry.evidenceRef.startsWith('artifact:sha256:'))).toBe(true)
    expect(observation.finalistDecisions).toContainEqual(expect.objectContaining({
      evaluationRunId: development.evaluationRunId,
      candidateId: finalist.finalistCandidateId,
      decision: 'eligible',
      gateBand: 'mid',
    }))
    expect(observation.frontier.candidates).toContainEqual(expect.objectContaining({
      candidateId: finalist.finalistCandidateId,
      status: 'gate_ready',
    }))
    expect(observation.allowedActions).toContainEqual(expect.objectContaining({
      kind: 'request_gate', mode: 'execute',
    }))
    expect(candidatePoolEvents).toEqual([shortlist, finalist])

    const promotedCandidate = [first, second].find(candidate => candidate.candidateId === finalist.finalistCandidateId)
    if (promotedCandidate === undefined) throw new Error('expected finalist Candidate materialization')
    const gateRequest = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 18,
      idempotencyKey: 'agent-funnel-gate',
      candidateId: finalist.finalistCandidateId,
      evidenceRefs: [finalist.reportRef],
      rationale: 'Request the approved protected Gate for the sole finalist.',
    }
    const gateSettlements: unknown[] = []
    ctx.on('prompt-optimization/evaluation-settled', (settlement) => {
      if (settlement.evaluationScope === 'protected') gateSettlements.push(settlement)
    })
    const gate = await ctx.promptOptimization.requestGate(agent, gateRequest)
    if (gate.operation !== 'request_gate' || gate.jobId === undefined || gate.protected === undefined) {
      throw new Error('expected protected Gate Evaluation Job')
    }
    expect(gate).toMatchObject({
      evaluationScope: 'protected',
      evaluationProfile: 'protected-v1',
      status: 'running',
      previousRevision: 18,
      newRevision: 19,
      protected: {
        sampleCount: 2,
        repeatCount: 3,
        evaluatorProvider: 'selection-mock',
        evaluatorModel: 'selection-model',
        evaluatorTemperature: 0.2,
      },
      budgets: [
        { name: 'gate_requests', reserved: 1, remaining: 3 },
        { name: 'model_calls', reserved: 6, remaining: 8 },
        { name: 'protected_runs', reserved: 1, remaining: 3 },
      ],
    })
    const gateJob = await ctx.jobs.wait(gate.jobId, 5_000, agent)
    expect(gateJob).toMatchObject({ status: 'completed', detail: 'revision 20' })
    const gateJobOutput = ctx.jobs.read(gate.jobId, agent).text
    expect(gateJobOutput).toContain('PROTECTED_THRESHOLDS_MET')
    expect(gateJobOutput).toContain('\"repeat_count\":3')
    expect(gateSettlements).toHaveLength(1)
    expect(gateSettlements[0]).not.toHaveProperty('metrics')
    expect(gateSettlements[0]).not.toHaveProperty('evidenceRef')

    const protectedEvents = agent.session.events.filter(
      event => event.type === 'prompt-optimization/protected-evaluation-llm-request',
    )
    expect(protectedEvents).toHaveLength(6)
    expect(protectedEvents.slice(0, 2).map(event => event.data)).toMatchObject([
      { evaluationRunId: gate.evaluationRunId, arm: 'baseline', repeatIndex: 1, evaluatorTemperature: 0.2 },
      { evaluationRunId: gate.evaluationRunId, arm: 'candidate', repeatIndex: 1 },
    ])
    const promoted = await ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 20,
    })
    expect(promoted).toMatchObject({
      state: 'completed',
      promotion: {
        candidateId: finalist.finalistCandidateId,
        evaluationRunId: gate.evaluationRunId,
        prompt: {
          artifactRef: promotedCandidate.promptArtifactRef,
          sha256: promotedCandidate.promptSha256,
        },
        promotedRevision: 20,
      },
    })
    expect(promoted.frontier.candidates).toContainEqual(expect.objectContaining({
      candidateId: finalist.finalistCandidateId,
      status: 'promoted',
    }))
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active Prompt Optimization Goal')
    const certificate = await ctx.promptOptimization.authorizeGoalCompletion(agent, {
      goalId: goal.id,
      goalRevision: goal.revision,
    })
    expect(certificate).toEqual(promoted.completionCertificate)
    expect(certificate).toMatchObject({
      studyId: StudyId('segmentation-v1'),
      studyRevision: 20,
      candidateId: finalist.finalistCandidateId,
      evaluationRunId: gate.evaluationRunId,
      goalId: goal.id,
      protectedDecisionSha256: promoted.promotion?.protectedDecisionHash,
    })

    const providerFiber = fibers.shift()
    if (providerFiber === undefined) throw new Error('expected local Provider fiber')
    await providerFiber.dispose()
    const restartedProvider = await ctx.plugin(LocalPromptOptimizationService, {
      kernelRoot: KERNEL_ROOT,
      databasePath: join(directory, 'studies.db'),
      artifactRoot: join(directory, 'artifacts'),
    })
    fibers.unshift(restartedProvider)
    await expect(ctx.promptOptimization.authorizeGoalCompletion(agent, {
      goalId: goal.id,
      goalRevision: goal.revision,
    })).resolves.toEqual(certificate)
    const protectedEvaluation = promoted.evaluations.find(
      evaluation => evaluation.evaluationRunId === gate.evaluationRunId,
    )
    expect(protectedEvaluation).toMatchObject({
      evaluationScope: 'protected',
      evaluationProfile: 'protected-v1',
      status: 'completed',
      gateDecision: {
        decision: 'pass',
        reasonCode: 'PROTECTED_THRESHOLDS_MET',
        promoted: true,
      },
      budgets: [
        { name: 'gate_requests', committed: 1, released: 0, reserved: 0, status: 'committed' },
        { name: 'model_calls', committed: 6, released: 0, reserved: 0, status: 'committed' },
        { name: 'protected_runs', committed: 1, released: 0, reserved: 0, status: 'committed' },
      ],
    })
    expect(protectedEvaluation?.aggregateMetrics).toBeUndefined()
    expect(protectedEvaluation?.evidenceRef).toBeUndefined()
    const publicText = JSON.stringify({ events: agent.session.events, job, observation, gateJob, promoted })
    expect(publicText).not.toContain('小米14ultra保护壳')
    expect(publicText).not.toContain('三星手机数据线')
    expect(publicText).not.toContain(SECRET)
    expect(publicText).not.toContain('HIDDEN_GUARD_SAMPLE')
    expect(publicText).not.toContain('expected_segments')

    const replayed = await ctx.promptOptimization.requestGate(agent, gateRequest)
    expect(replayed).toMatchObject({
      actionId: gate.actionId,
      evaluationRunId: gate.evaluationRunId,
      status: 'completed',
      jobId: gate.jobId,
    })
    expect(ctx.jobs.list(agent)).toHaveLength(6)
  }, 15_000)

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
    for (const plugin of [
      SessionStore,
      AgentRegistry,
      GoalService,
      LlmRuntime,
      LocalSubprocessRuntime,
      LocalJobRegistry,
      PromptOptimizationEvaluatorRegistry,
    ]) {
      const fiber = await ctx.plugin(plugin)
      fibers.unshift(fiber)
    }
    const evaluatorFiber = await ctx.plugin(OnlineEvaluator, { evidenceGrade: 'authoritative' })
    fibers.unshift(evaluatorFiber)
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
