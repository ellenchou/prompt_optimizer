import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import GoalService from '@deepseek-ai/dsh-goal'
import { JobId } from '@deepseek-ai/dsh-jobs'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import LlmRuntime, { CallId, LlmAdapter, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import {
  ArtifactRef,
  CandidateId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  EvaluationActionId,
  EvaluationRunId,
  HypothesisId,
  StudyId,
  type ControllerLeaseAction,
  type HypothesisAction,
} from '@deepseek-ai/dsh-prompt-optimization'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import LocalPromptOptimizationService, { type Config } from '@deepseek-ai/dsh-prompt-optimization-local'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type {
  SubprocessCollectedOutputs,
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessOutputRead,
  SubprocessOutputReader,
  SubprocessSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'
import { parseObservation } from '../src/protocol.ts'

type Script =
  | { readonly kind: 'response'; readonly text: string; readonly outcome?: SubprocessOutcome; readonly lossy?: boolean; readonly missingStdout?: boolean }
  | { readonly kind: 'reject'; readonly error: Error }
  | { readonly kind: 'throw'; readonly error: Error }
  | { readonly kind: 'wait-for-abort' }

const fibers: Array<{ dispose(): Promise<void> }> = []
const CANDIDATE_PROMPT = 'A bounded Candidate Prompt for provider serialization.'
const CHECKPOINT_PROMPT = 'A frozen checkpoint system prompt.'
const SELECTION_CANDIDATE_PROMPT = 'A frozen Candidate system prompt.'
const CHECKPOINT_SHA256 = createHash('sha256').update(CHECKPOINT_PROMPT, 'utf8').digest('hex')
const SELECTION_CANDIDATE_SHA256 = createHash('sha256').update(SELECTION_CANDIDATE_PROMPT, 'utf8').digest('hex')
const SELECTION_MANIFEST_SHA256 = 'c'.repeat(64)
const SELECTION_PROVIDER = 'selection-test'
const SELECTION_MODEL = 'selection-model'
const SELECTION_MAX_TOKENS = 321

class FakeReader implements SubprocessOutputReader {
  constructor(private readonly text: string, private readonly lossy: boolean) {}

  readFrom(_fromByte: number): SubprocessOutputRead {
    return { text: this.text, nextOffset: this.text.length, lossy: this.lossy }
  }
}

class FakeHandle implements SubprocessHandle {
  readonly pid = 42
  readonly stdin = undefined
  readonly stdout = undefined
  readonly stderr = undefined
  readonly collected: SubprocessCollectedOutputs
  readonly done: Promise<SubprocessOutcome>

  constructor(spec: SubprocessSpawnSpec, script: Exclude<Script, { kind: 'throw' }>) {
    if (script.kind === 'response') {
      this.collected = script.missingStdout === true
        ? {}
        : { stdout: new FakeReader(script.text, script.lossy ?? false) }
      this.done = Promise.resolve(script.outcome ?? { exitCode: 0, signal: null })
      return
    }
    this.collected = {}
    if (script.kind === 'reject') {
      this.done = Promise.reject(script.error)
      return
    }
    this.done = new Promise((resolve) => {
      const finish = () => { resolve({ exitCode: null, signal: 'SIGTERM' }) }
      if (spec.signal?.aborted === true) finish()
      else spec.signal?.addEventListener('abort', finish, { once: true })
    })
  }

  terminate(): void {}
  waitForExit(_signal?: AbortSignal): Promise<boolean> { return Promise.resolve(true) }
}

class ScriptedSelectionAdapter extends LlmAdapter {
  readonly requests: GenerateOptions[] = []
  readonly scripts: StreamChunk[][] = []

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    this.requests.push(options)
    const script = this.scripts.shift()
    if (script === undefined) throw new Error('missing Selection adapter script')
    yield * script
  }
}

class FakeSubprocessRuntime extends SubprocessRuntime {
  readonly scripts: Script[] = []
  readonly spawns: SubprocessSpawnSpec[] = []

  resolveExecutable(command: string): Promise<string> { return Promise.resolve(command) }
  spawnTerminal(): Promise<never> { throw new Error('Prompt Optimization uses collected pipes') }

  spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    this.spawns.push(spec)
    const script = this.scripts.shift()
    if (script === undefined) throw new Error('missing fake subprocess script')
    if (script.kind === 'throw') throw script.error
    return new FakeHandle(spec, script)
  }
}

function success(result: unknown): Script {
  return { kind: 'response', text: JSON.stringify({ version: 1, ok: true, result }) }
}

function failure(code: string, message = 'kernel failure', details: Record<string, unknown> = {}): Script {
  return { kind: 'response', text: JSON.stringify({ version: 1, ok: false, error: { code, message, details } }) }
}

function rpcMethod(spec: SubprocessSpawnSpec): string {
  const stdin = spec.stdio.stdin
  if (typeof stdin === 'string') throw new Error('expected batch stdin')
  const request: unknown = JSON.parse(stdin.data)
  if (typeof request !== 'object' || request === null || !('method' in request)
    || typeof request.method !== 'string') {
    throw new Error('expected RPC request method')
  }
  return request.method
}

/** Build one exact live Agent with an active Goal for provider authority checks. */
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

async function setup(
  config: Partial<Config> = {},
  options: { readonly attachJobController?: boolean } = {},
) {
  const ctx = new Context()
  for (const plugin of [SessionStore, AgentRegistry, GoalService, LlmRuntime, FakeSubprocessRuntime, LocalJobRegistry]) {
    const fiber = await ctx.plugin(plugin)
    fibers.unshift(fiber)
  }
  if (options.attachJobController ?? true) {
    ctx.jobs.attachController('prompt-optimization-provider-test')
  }
  const subprocess = ctx.subprocess as FakeSubprocessRuntime
  const selectionAdapter = new ScriptedSelectionAdapter()
  ctx.llm.registerAdapter([SELECTION_PROVIDER], selectionAdapter)
  const agent = liveAgent(ctx, `prompt-optimization-provider-${Math.random()}`)
  Object.assign(agent.options, {
    provider: SELECTION_PROVIDER,
    model: SELECTION_MODEL,
    maxTokens: SELECTION_MAX_TOKENS,
  })
  ctx.agents.register(agent)
  ctx.goals.create(agent, { objective: 'Optimize the seeded Prompt Study.' })
  subprocess.scripts.push(success({ status: 'ok' }))
  if (config.seedFile !== undefined) subprocess.scripts.push(success({ imported: true }))
  const providerFiber = await ctx.plugin(LocalPromptOptimizationService, {
    kernelRoot: '/kernel',
    databasePath: '/data/studies.db',
    artifactRoot: '/data/artifacts',
    ...config,
  })
  fibers.unshift(providerFiber)
  return { ctx, subprocess, agent, providerFiber, selectionAdapter }
}

function observeResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 5,
    study_id: 'segmentation-v1',
    revision: 3,
    state: 'exploring',
    objective: 'Improve segmentation precision.',
    prompt: {
      sha256: 'a'.repeat(64),
      artifact_ref: `artifact:sha256:${'a'.repeat(64)}`,
    },
    aggregate_metrics: { score_bps: 8340 },
    failure_clusters: [],
    hypotheses: [],
    frontier: { candidates: [] },
    evaluations: [],
    budget: { counters: [] },
    controller: { status: 'owned', lease_generation: 1 },
    allowed_actions: [],
    artifact_refs: [],
    protection: {
      raw_examples_included: false,
      per_example_outputs_included: false,
      protected_metrics_included: false,
      selection_inputs_included: false,
      selection_outputs_included: false,
    },
    ...overrides,
  }
}

function actionResult(operation: 'propose' | 'revise' | 'retire' = 'propose'): Record<string, unknown> {
  return {
    schema_version: 1,
    action_id: `hypothesis-action-${'a'.repeat(64)}`,
    study_id: 'segmentation-v1',
    hypothesis_id: 'hypothesis-1',
    operation,
    status: operation === 'retire' ? 'retired' : 'proposed',
    controller_lease_id: `controller-lease-${'c'.repeat(64)}`,
    controller_lease_generation: 1,
    previous_revision: 3,
    new_revision: 4,
  }
}

function candidateActionResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const promptSha256 = createHash('sha256').update(CANDIDATE_PROMPT, 'utf8').digest('hex')
  return {
    schema_version: 1,
    action_id: `candidate-action-${'d'.repeat(64)}`,
    study_id: 'segmentation-v1',
    operation: 'materialize_candidate',
    candidate_id: `candidate-${'f'.repeat(64)}`,
    hypothesis_id: 'hypothesis-1',
    status: 'materialized',
    generation: 1,
    parent_candidate_ids: [],
    prompt_artifact_ref: `artifact:sha256:${promptSha256}`,
    prompt_sha256: promptSha256,
    budget: { name: 'candidates', committed: 1, remaining: 24 },
    controller_lease_id: `controller-lease-${'c'.repeat(64)}`,
    controller_lease_generation: 1,
    previous_revision: 4,
    new_revision: 5,
    ...overrides,
  }
}

const EVALUATION_RUN_ID = `evaluation-run-${'1'.repeat(64)}`
const EVALUATION_ACTION_ID = `evaluation-action-${'2'.repeat(64)}`
const EVALUATION_JOB_ID = 'prompt-optimization-evaluation-1'
const EVALUATION_CANDIDATE_ID = `candidate-${'f'.repeat(64)}`

function evaluationActionResult(
  status: 'prepared' | 'running' | 'completed' | 'killed' | 'failed' | 'lost' = 'prepared',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schema_version: 1,
    action_id: EVALUATION_ACTION_ID,
    study_id: 'segmentation-v1',
    operation: 'screen_candidate',
    evaluation_run_id: EVALUATION_RUN_ID,
    candidate_id: EVALUATION_CANDIDATE_ID,
    evaluation_scope: 'screen',
    evaluation_profile: 'static-v1',
    status,
    attempt: 1,
    ...status === 'running' ? { job_id: EVALUATION_JOB_ID } : {},
    budgets: [{ name: 'episodes', reserved: 1, remaining: 5 }],
    controller_lease_id: `controller-lease-${'c'.repeat(64)}`,
    controller_lease_generation: 1,
    previous_revision: 5,
    new_revision: 6,
    ...overrides,
  }
}

function evaluationSettlementResult(
  status: 'completed' | 'killed' | 'failed',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const evaluationRunId = typeof overrides.evaluation_run_id === 'string'
    ? overrides.evaluation_run_id
    : EVALUATION_RUN_ID
  const attempt = typeof overrides.attempt === 'number' ? overrides.attempt : 1
  return {
    schema_version: 1,
    settlement_id: `evaluation-settlement-${createHash('sha256')
      .update(`${evaluationRunId}\0${attempt}`, 'utf8')
      .digest('hex')}`,
    study_id: 'segmentation-v1',
    evaluation_run_id: evaluationRunId,
    candidate_id: EVALUATION_CANDIDATE_ID,
    evaluation_scope: 'screen',
    evaluation_profile: 'static-v1',
    status,
    attempt,
    ...status === 'completed' ? {
      metrics: { static_screen_pass_bps: 10_000 },
      evidence_ref: `artifact:sha256:${'4'.repeat(64)}`,
    } : { reason_code: status === 'killed' ? 'CANCELLED_BY_OWNER' : 'JOB_START_FAILED' },
    budgets: [{
      name: 'episodes',
      committed: status === 'completed' ? 1 : 0,
      released: status === 'completed' ? 0 : 1,
      remaining: status === 'completed' ? 5 : 6,
    }],
    previous_revision: 6,
    new_revision: 7,
    ...overrides,
  }
}

function evaluationWorkerResult(): Record<string, unknown> {
  return {
    schema_version: 1,
    study_id: 'segmentation-v1',
    evaluation_run_id: EVALUATION_RUN_ID,
    candidate_id: EVALUATION_CANDIDATE_ID,
    evaluation_profile: 'static-v1',
    metrics: { static_screen_pass_bps: 10_000 },
    evidence_artifact_ref: `artifact:sha256:${'4'.repeat(64)}`,
    evidence_sha256: '4'.repeat(64),
    evidence_byte_size: 128,
  }
}

function selectionCallId(arm: 'baseline' | 'candidate', repeatIndex: number): string {
  return `evaluation-call-${createHash('sha256')
    .update(`${EVALUATION_RUN_ID}\0${arm}\0${repeatIndex}`, 'utf8')
    .digest('hex')}`
}

function selectionActionResult(
  status: 'prepared' | 'running' | 'completed' | 'killed' | 'failed' | 'lost' = 'prepared',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return evaluationActionResult(status, {
    operation: 'evaluate_candidate',
    evaluation_scope: 'selection',
    evaluation_profile: 'selection-v1',
    budgets: [
      { name: 'episodes', reserved: 1, remaining: 4 },
      { name: 'model_calls', reserved: 2, remaining: 18 },
      { name: 'selection_samples', reserved: 4, remaining: 96 },
    ],
    selection: {
      checkpoint_artifact_ref: `artifact:sha256:${CHECKPOINT_SHA256}`,
      checkpoint_sha256: CHECKPOINT_SHA256,
      candidate_artifact_ref: `artifact:sha256:${SELECTION_CANDIDATE_SHA256}`,
      candidate_sha256: SELECTION_CANDIDATE_SHA256,
      manifest_artifact_ref: `artifact:sha256:${SELECTION_MANIFEST_SHA256}`,
      manifest_sha256: SELECTION_MANIFEST_SHA256,
      sample_count: 2,
      repeat_count: 1,
      evaluator_provider: SELECTION_PROVIDER,
      evaluator_model: SELECTION_MODEL,
      evaluator_max_tokens: SELECTION_MAX_TOKENS,
    },
    previous_revision: 7,
    new_revision: 8,
    ...overrides,
  })
}

function selectionWork(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    study_id: 'segmentation-v1',
    evaluation_run_id: EVALUATION_RUN_ID,
    candidate_id: EVALUATION_CANDIDATE_ID,
    evaluation_profile: 'selection-v1',
    request_template: 'segmentation-boundaries-v1',
    evaluator_provider: SELECTION_PROVIDER,
    evaluator_model: SELECTION_MODEL,
    evaluator_max_tokens: SELECTION_MAX_TOKENS,
    checkpoint_prompt: {
      artifact_ref: `artifact:sha256:${CHECKPOINT_SHA256}`,
      sha256: CHECKPOINT_SHA256,
      system_prompt: CHECKPOINT_PROMPT,
    },
    candidate_prompt: {
      artifact_ref: `artifact:sha256:${SELECTION_CANDIDATE_SHA256}`,
      sha256: SELECTION_CANDIDATE_SHA256,
      system_prompt: SELECTION_CANDIDATE_PROMPT,
    },
    selection_manifest: {
      artifact_ref: `artifact:sha256:${SELECTION_MANIFEST_SHA256}`,
      sha256: SELECTION_MANIFEST_SHA256,
      sample_count: 2,
      repeat_count: 1,
    },
    user_prompt: 'Return the requested segmentation JSON.',
    calls: [
      { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 },
      { call_id: selectionCallId('candidate', 1), arm: 'candidate', repeat_index: 1 },
    ],
    ...overrides,
  }
}

function selectionSettlementResult(
  status: 'completed' | 'killed' | 'failed',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const completed = status === 'completed'
  return evaluationSettlementResult(status, {
    evaluation_scope: 'selection',
    evaluation_profile: 'selection-v1',
    ...completed ? {
      metrics: { target_delta_f1_bps: 100, guard_delta_f1_bps: 0 },
      evidence_ref: `artifact:sha256:${'4'.repeat(64)}`,
    } : {
      reason_code: status === 'killed' ? 'CANCELLED_BY_OWNER' : 'WORKER_FAILED',
    },
    budgets: [
      { name: 'episodes', committed: completed ? 1 : 0, released: completed ? 0 : 1, remaining: completed ? 4 : 5 },
      { name: 'model_calls', committed: completed ? 2 : 0, released: completed ? 0 : 2, remaining: completed ? 18 : 20 },
      { name: 'selection_samples', committed: completed ? 4 : 0, released: completed ? 0 : 4, remaining: completed ? 96 : 100 },
    ],
    previous_revision: 8,
    new_revision: 9,
    ...overrides,
  })
}

function selectionWorkerResult(): Record<string, unknown> {
  return {
    ...evaluationWorkerResult(),
    evaluation_profile: 'selection-v1',
    metrics: { target_delta_f1_bps: 100, guard_delta_f1_bps: 0 },
  }
}

function textSelectionScript(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function selectionRequest() {
  return {
    studyId: StudyId('segmentation-v1'),
    expectedRevision: 7,
    idempotencyKey: 'agent-selection-1',
    operation: 'evaluate_candidate' as const,
    candidateId: CandidateId(EVALUATION_CANDIDATE_ID),
    evaluationProfile: 'selection-v1' as const,
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
    rationale: 'Run one bounded paired Selection Evaluation.',
  }
}

function screenRequest() {
  return {
    studyId: StudyId('segmentation-v1'),
    expectedRevision: 5,
    idempotencyKey: 'agent-screen-1',
    operation: 'screen_candidate' as const,
    candidateId: CandidateId(EVALUATION_CANDIDATE_ID),
    evaluationProfile: 'static-v1' as const,
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
    rationale: 'Run one bounded deterministic screen.',
  }
}

function controllerActionResult(
  harnessSessionId: string,
  goalId: string,
  operation: 'acquire' | 'transfer' | 'release' = 'acquire',
): Record<string, unknown> {
  return {
    schema_version: 1,
    action_id: `controller-action-${'d'.repeat(64)}`,
    study_id: 'segmentation-v1',
    operation,
    lease_id: `controller-lease-${'c'.repeat(64)}`,
    lease_generation: 1,
    status: operation === 'release' ? 'released' : 'active',
    harness_session_id: harnessSessionId,
    goal_id: goalId,
    previous_revision: 3,
    new_revision: 4,
  }
}

function proposeRequest() {
  return {
    studyId: StudyId('segmentation-v1'),
    expectedRevision: 3,
    idempotencyKey: 'agent-propose-1',
    operation: 'propose' as const,
    hypothesisId: HypothesisId('hypothesis-1'),
    statement: 'A bounded hypothesis statement.',
    falsificationCondition: 'Reject when the target metric does not improve.',
    targetClusterIds: ['cluster-1'],
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
    rationale: 'The referenced cluster motivates this update.',
  }
}

function experimentRequest() {
  return {
    studyId: StudyId('segmentation-v1'),
    expectedRevision: 4,
    idempotencyKey: 'agent-candidate-1',
    operation: 'materialize_candidate' as const,
    hypothesisId: HypothesisId('hypothesis-1'),
    parentCandidateIds: [],
    candidatePrompt: CANDIDATE_PROMPT,
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
    rationale: 'The referenced aggregate failure cluster motivates this Candidate.',
  }
}

afterEach(async () => {
  while (fibers.length > 0) await fibers.shift()!.dispose()
})

describe('local Prompt Optimization provider protocol failures', () => {
  it('initializes without a seed and applies explicit process configuration', async () => {
    const { subprocess } = await setup({
      pythonExecutable: '/usr/bin/python-test',
      timeoutMs: 1234,
      maxOutputBytes: 5678,
      graceMs: 90,
    })
    expect(subprocess.spawns).toHaveLength(1)
    expect(subprocess.spawns[0]).toMatchObject({
      argv: ['/usr/bin/python-test', '-m', 'prompt_optimizer_kernel', 'rpc', '--database', '/data/studies.db', '--artifact-root', '/data/artifacts'],
      cwd: '/kernel',
      graceMs: 90,
      stdio: { stdout: { maxBytes: 5678 }, stderr: { maxBytes: 5678 } },
    })
  })

  it('bootstraps a configured seed after health succeeds', async () => {
    const { subprocess } = await setup({ seedFile: '/seed/study.json' })
    expect(subprocess.spawns).toHaveLength(2)
    const bootstrap = subprocess.spawns[1]!.stdio.stdin
    expect(bootstrap).toEqual({
      data: JSON.stringify({ version: 1, method: 'bootstrap', params: { seed_file: '/seed/study.json' } }),
    })
  })

  it('rejects invalid observations, hypothesis actions, and Candidate actions from a successful envelope', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(
      success({}),
      success({}),
      success({ ...actionResult(), new_revision: 5 }),
      success({ ...actionResult('retire'), status: 'active' }),
      success({ ...candidateActionResult(), prompt_sha256: 'a'.repeat(64) }),
    )
    await expect(ctx.promptOptimization.observe(agent, { studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(ctx.promptOptimization.commitHypothesis(agent, proposeRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(ctx.promptOptimization.commitHypothesis(agent, proposeRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(ctx.promptOptimization.commitHypothesis(agent, {
      ...proposeRequest(),
      operation: 'retire',
    }))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(ctx.promptOptimization.commitExperiment(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'agent-candidate-invalid',
      operation: 'materialize_candidate',
      hypothesisId: HypothesisId('hypothesis-1'),
      parentCandidateIds: [],
      candidatePrompt: 'A bounded Candidate Prompt for protocol validation.',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Validate strict Candidate action parsing.',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('validates observation budget status against committed, released, and reserved amounts', () => {
    const evaluation = {
      evaluation_run_id: EVALUATION_RUN_ID,
      candidate_id: EVALUATION_CANDIDATE_ID,
      evaluation_scope: 'screen',
      evaluation_profile: 'static-v1',
      status: 'running',
      attempt: 1,
      budgets: [{
        name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'reserved',
      }],
    }
    expect(() => parseObservation(observeResult({ evaluations: [evaluation] }))).not.toThrow()

    for (const budget of [
      { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'released' },
      { name: 'episodes', amount: 1, committed: 0, released: 1, reserved: 0, status: 'partially_committed' },
      { name: 'episodes', amount: 1, committed: 0, released: 1, reserved: 0, status: 'committed' },
    ]) {
      expect(() => parseObservation(observeResult({
        evaluations: [{ ...evaluation, budgets: [budget] }],
      }))).toThrow()
    }
  })

  it('rejects structurally valid observations that do not match the request', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(
      success(observeResult({ study_id: 'different-study' })),
      success(observeResult({ revision: 4 })),
    )
    await expect(ctx.promptOptimization.observe(agent, { studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(ctx.promptOptimization.observe(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('rejects structurally valid actions that do not match their requests', async () => {
    const controllerCase = await setup()
    const controllerGoal = controllerCase.ctx.goals.get(controllerCase.agent)
    if (controllerGoal === undefined) throw new Error('expected active test Goal')
    controllerCase.subprocess.scripts.push(success({
      ...controllerActionResult(controllerCase.agent.session.id, controllerGoal.id),
      study_id: 'different-study',
    }))
    await expect(controllerCase.ctx.promptOptimization.commitControllerLease(controllerCase.agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'human-mismatched-study',
      operation: 'acquire',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })

    const hypothesisCase = await setup()
    hypothesisCase.subprocess.scripts.push(success({
      ...actionResult(),
      hypothesis_id: 'hypothesis-other',
    }))
    await expect(hypothesisCase.ctx.promptOptimization.commitHypothesis(
      hypothesisCase.agent,
      proposeRequest(),
    )).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })

    const candidateCase = await setup()
    const otherPromptSha256 = createHash('sha256').update('different Candidate Prompt', 'utf8').digest('hex')
    candidateCase.subprocess.scripts.push(success(candidateActionResult({
      prompt_sha256: otherPromptSha256,
      prompt_artifact_ref: `artifact:sha256:${otherPromptSha256}`,
    })))
    await expect(candidateCase.ctx.promptOptimization.commitExperiment(
      candidateCase.agent,
      experimentRequest(),
    )).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('publishes each replayed action once per provider runtime and stores one Controller event', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const controllerResult = controllerActionResult(agent.session.id, goal.id)
    subprocess.scripts.push(success(controllerResult), success(controllerResult))
    const controllerNotifications: ControllerLeaseAction[] = []
    ctx.on('prompt-optimization/controller-lease-committed', ({ action }) => {
      controllerNotifications.push(action)
    })
    const controllerRequest = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'human-replay',
      operation: 'acquire' as const,
    }
    const firstController = await ctx.promptOptimization.commitControllerLease(agent, controllerRequest)
    const replayedController = await ctx.promptOptimization.commitControllerLease(agent, controllerRequest)
    expect(replayedController).toEqual(firstController)
    expect(controllerNotifications).toEqual([firstController])
    expect(agent.session.events.filter(event => event.type === 'prompt-optimization/controller-change'))
      .toHaveLength(1)

    const hypothesisResult = actionResult()
    subprocess.scripts.push(success(hypothesisResult), success(hypothesisResult))
    const hypothesisNotifications: unknown[] = []
    ctx.on('prompt-optimization/hypothesis-committed', (action) => { hypothesisNotifications.push(action) })
    const firstHypothesis = await ctx.promptOptimization.commitHypothesis(agent, proposeRequest())
    const replayedHypothesis = await ctx.promptOptimization.commitHypothesis(agent, proposeRequest())
    expect(replayedHypothesis).toEqual(firstHypothesis)
    expect(hypothesisNotifications).toEqual([firstHypothesis])

    const candidateResult = candidateActionResult()
    subprocess.scripts.push(success(candidateResult), success(candidateResult))
    const candidateNotifications: unknown[] = []
    ctx.on('prompt-optimization/candidate-committed', (action) => { candidateNotifications.push(action) })
    const firstCandidate = await ctx.promptOptimization.commitExperiment(agent, experimentRequest())
    const replayedCandidate = await ctx.promptOptimization.commitExperiment(agent, experimentRequest())
    expect(replayedCandidate).toEqual(firstCandidate)
    expect(candidateNotifications).toEqual([firstCandidate])
  })

  it('retries one committed announcement after a listener throws', async () => {
    const { ctx, subprocess, agent } = await setup()
    const result = actionResult()
    subprocess.scripts.push(success(result), success(result))
    const failure = new Error('observer failed')
    const dispose = ctx.on('prompt-optimization/hypothesis-committed', () => { throw failure })

    await expect(ctx.promptOptimization.commitHypothesis(agent, proposeRequest())).rejects.toBe(failure)
    dispose()
    const observed: HypothesisAction[] = []
    ctx.on('prompt-optimization/hypothesis-committed', (action) => { observed.push(action) })

    const replayed = await ctx.promptOptimization.commitHypothesis(agent, proposeRequest())
    expect(observed).toEqual([replayed])
  })

  it('rejects duplicate Controller Session Events even when their payloads match', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const result = controllerActionResult(agent.session.id, goal.id)
    const event = {
      version: 1 as const,
      actionId: ControllerLeaseActionId(String(result.action_id)),
      studyId: StudyId(String(result.study_id)),
      operation: 'acquire' as const,
      leaseId: ControllerLeaseId(String(result.lease_id)),
      leaseGeneration: Number(result.lease_generation),
      status: 'active' as const,
      harnessSessionId: agent.session.id,
      goalId: goal.id,
      previousRevision: Number(result.previous_revision),
      newRevision: Number(result.new_revision),
    }
    agent.session.append('prompt-optimization/controller-change', event)
    agent.session.append('prompt-optimization/controller-change', event)
    subprocess.scripts.push(success(result))

    await expect(ctx.promptOptimization.commitControllerLease(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'human-duplicate-event',
      operation: 'acquire',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('rejects malformed Controller actions returned by a successful envelope', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(success({}))
    await expect(ctx.promptOptimization.commitControllerLease(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'human-invalid-action',
      operation: 'acquire',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('accepts a valid released Controller action', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    subprocess.scripts.push(success({
      ...controllerActionResult(agent.session.id, goal.id, 'release'),
      previous_revision: 4,
      new_revision: 5,
    }))
    await expect(ctx.promptOptimization.commitControllerLease(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 4,
      idempotencyKey: 'human-release-valid',
      operation: 'release',
    })).resolves.toMatchObject({ operation: 'release', status: 'released' })
  })

  it('rejects stale Agent identity and a missing current Goal before spawning Python', async () => {
    const stale = await setup()
    const replacement = { ...stale.agent } as Agent
    await expect(stale.ctx.promptOptimization.observe(replacement, {
      studyId: StudyId('segmentation-v1'),
    })).rejects.toMatchObject({ code: 'CONTROLLER_AGENT_NOT_LIVE' })
    expect(stale.subprocess.spawns).toHaveLength(1)

    const missing = await setup()
    const goal = missing.ctx.goals.get(missing.agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    missing.ctx.goals.clear(missing.agent, { id: goal.id, revision: goal.revision })
    await expect(missing.ctx.promptOptimization.observe(missing.agent, {
      studyId: StudyId('segmentation-v1'),
    })).rejects.toMatchObject({ code: 'CONTROLLER_GOAL_REQUIRED' })
    expect(missing.subprocess.spawns).toHaveLength(1)
  })

  it('commits Controller Lease changes after appending the matching Session Event', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    subprocess.scripts.push(success(controllerActionResult(agent.session.id, goal.id)))
    const notifications: ControllerLeaseAction[] = []
    ctx.on('prompt-optimization/controller-lease-committed', ({ agent: committedAgent, action }) => {
      expect(committedAgent).toBe(agent)
      expect(agent.session.events.at(-1)).toMatchObject({
        type: 'prompt-optimization/controller-change',
        data: { actionId: action.actionId, leaseId: action.leaseId },
      })
      notifications.push(action)
    })

    const action = await ctx.promptOptimization.commitControllerLease(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'human-attach-1',
      operation: 'acquire',
    })
    expect(action).toMatchObject({
      operation: 'acquire',
      harnessSessionId: agent.session.id,
      goalId: goal.id,
      previousRevision: 3,
      newRevision: 4,
    })
    expect(notifications).toEqual([action])
    const stdin = subprocess.spawns.at(-1)!.stdio.stdin
    if (typeof stdin === 'string') throw new Error('expected batch stdin')
    expect(JSON.parse(stdin.data)).toMatchObject({
      method: 'controller_lease',
      params: {
        harness_session_id: agent.session.id,
        goal_id: goal.id,
        goal_phase: 'active',
      },
    })
  })

  it('rejects a Controller Lease response for a different Session before appending it', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    subprocess.scripts.push(success(controllerActionResult('different-session', goal.id)))
    const before = agent.session.events.length
    await expect(ctx.promptOptimization.commitControllerLease(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'human-attach-mismatch',
      operation: 'acquire',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    expect(agent.session.events).toHaveLength(before)
  })

  it('rejects a replay that conflicts with an existing Controller Session Event', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const result = controllerActionResult(agent.session.id, goal.id)
    agent.session.append('prompt-optimization/controller-change', {
      version: 1,
      actionId: ControllerLeaseActionId(String(result.action_id)),
      studyId: StudyId('segmentation-v1'),
      operation: 'acquire',
      leaseId: ControllerLeaseId(`controller-lease-${'e'.repeat(64)}`),
      leaseGeneration: 1,
      status: 'active',
      harnessSessionId: agent.session.id,
      goalId: goal.id,
      previousRevision: 3,
      newRevision: 4,
    })
    subprocess.scripts.push(success(result))
    await expect(ctx.promptOptimization.commitControllerLease(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'human-conflicting-event',
      operation: 'acquire',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    expect(agent.session.events.filter(event => event.type === 'prompt-optimization/controller-change'))
      .toHaveLength(1)
  })

  it('serializes Candidate materialization and emits only after strict parsing', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(success(candidateActionResult()))
    const notifications: unknown[] = []
    ctx.on('prompt-optimization/candidate-committed', (action) => { notifications.push(action) })
    const action = await ctx.promptOptimization.commitExperiment(agent, experimentRequest())
    expect(notifications).toEqual([action])
    expect(action).toMatchObject({ candidateId: `candidate-${'f'.repeat(64)}`, newRevision: 5 })
    const stdin = subprocess.spawns.at(-1)!.stdio.stdin
    if (typeof stdin === 'string') throw new Error('expected batch stdin')
    expect(JSON.parse(stdin.data)).toMatchObject({
      method: 'experiment',
      params: {
        study_id: 'segmentation-v1',
        expected_revision: 4,
        idempotency_key: 'agent-candidate-1',
        operation: 'materialize_candidate',
        hypothesis_id: 'hypothesis-1',
        parent_candidate_ids: [],
        candidate_prompt: CANDIDATE_PROMPT,
        evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
      },
    })
  })

  it('rejects a backend Evaluation action with scope-inconsistent reservations before Job dispatch', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(success(evaluationActionResult('prepared', {
      budgets: [
        { name: 'episodes', reserved: 1, remaining: 5 },
        { name: 'model_calls', reserved: 1, remaining: 19 },
      ],
    })))
    await expect(ctx.promptOptimization.commitExperiment(agent, screenRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    expect(subprocess.spawns.slice(1).map(rpcMethod)).toEqual(['experiment'])
    expect(ctx.jobs.list(agent)).toEqual([])
  })

  it('releases a prepared Evaluation reservation when Job preflight rejects dispatch', async () => {
    const { ctx, subprocess, agent } = await setup({}, { attachJobController: false })
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationSettlementResult('failed')),
    )
    await expect(ctx.promptOptimization.commitExperiment(agent, screenRequest()))
      .rejects.toThrow(/no job controller/)
    const methods = subprocess.spawns.slice(1).map(rpcMethod)
    expect(methods).toEqual(['experiment', 'evaluation_abandon'])
    expect(ctx.jobs.list(agent)).toEqual([])
  })

  it('settles owner cancellation before the Harness Job becomes killed', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      { kind: 'wait-for-abort' },
      success(evaluationSettlementResult('killed')),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, screenRequest())
    if (started.operation !== 'screen_candidate' || started.jobId === undefined) {
      throw new Error('expected running Evaluation Job')
    }
    expect(ctx.jobs.kill(started.jobId, agent, 'test cancellation')).toBe('requested')
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'killed', detail: 'CANCELLED_BY_OWNER',
    })
    const methods = subprocess.spawns.slice(1).map(rpcMethod)
    expect(methods).toEqual(['experiment', 'evaluation_bind', 'evaluation_execute', 'evaluation_settle'])
  })

  it.each([
    {
      name: 'worker failure',
      config: {},
      worker: { kind: 'response', text: '', outcome: { exitCode: 9, signal: null } } as const,
      reasonCode: 'WORKER_FAILED',
    },
    {
      name: 'worker timeout',
      config: { evaluationTimeoutMs: 1 },
      worker: { kind: 'wait-for-abort' } as const,
      reasonCode: 'WORKER_TIMEOUT',
    },
  ])('settles $name through the Kernel before the Job fails', async ({ config, worker, reasonCode }) => {
    const { ctx, subprocess, agent } = await setup(config)
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      worker,
      success(evaluationSettlementResult('failed', { reason_code: reasonCode })),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, screenRequest())
    if (started.operation !== 'screen_candidate' || started.jobId === undefined) {
      throw new Error('expected running Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: reasonCode,
    })
    const settlement = subprocess.spawns.at(-1)!.stdio.stdin
    if (typeof settlement === 'string') throw new Error('expected batch stdin')
    expect(JSON.parse(settlement.data)).toMatchObject({
      method: 'evaluation_settle',
      params: { outcome: 'failed', reason_code: reasonCode },
    })
  })

  it.each([
    {
      name: 'a non-deterministic settlement id',
      settlement: evaluationSettlementResult('completed', {
        settlement_id: `evaluation-settlement-${'9'.repeat(64)}`,
      }),
    },
    {
      name: 'a revision outside the prepared transition',
      settlement: evaluationSettlementResult('completed', {
        previous_revision: 7,
        new_revision: 8,
      }),
    },
    {
      name: 'a settled amount above the reservation',
      settlement: evaluationSettlementResult('completed', {
        budgets: [{ name: 'episodes', committed: 2, released: 0, remaining: 4 }],
      }),
    },
    {
      name: 'a remaining amount inconsistent with the release',
      settlement: evaluationSettlementResult('completed', {
        budgets: [{ name: 'episodes', committed: 1, released: 0, remaining: 4 }],
      }),
    },
    {
      name: 'metrics inconsistent with the canonical worker result',
      settlement: evaluationSettlementResult('completed', {
        metrics: { static_screen_pass_bps: 9_999 },
      }),
    },
    {
      name: 'evidence inconsistent with the canonical worker result',
      settlement: evaluationSettlementResult('completed', {
        evidence_ref: `artifact:sha256:${'5'.repeat(64)}`,
      }),
    },
  ])('rejects a terminal Evaluation settlement containing $name', async ({ settlement }) => {
    const { ctx, subprocess, agent } = await setup()
    const announced: unknown[] = []
    ctx.on('prompt-optimization/evaluation-settled', (value) => { announced.push(value) })
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      success(evaluationWorkerResult()),
      success(settlement),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, screenRequest())
    if (started.operation !== 'screen_candidate' || started.jobId === undefined) {
      throw new Error('expected running Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: 'EVALUATION_RECOVERY_REQUIRED',
    })
    expect(announced).toEqual([])
  })

  it('rejects failed Evaluation settlement accounting outside the reservation', async () => {
    const { ctx, subprocess, agent } = await setup()
    const announced: unknown[] = []
    ctx.on('prompt-optimization/evaluation-settled', (value) => { announced.push(value) })
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      { kind: 'response', text: '', outcome: { exitCode: 9, signal: null } },
      success(evaluationSettlementResult('failed', {
        budgets: [{ name: 'episodes', committed: 0, released: 2, remaining: 7 }],
      })),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, screenRequest())
    if (started.operation !== 'screen_candidate' || started.jobId === undefined) {
      throw new Error('expected running Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: 'EVALUATION_RECOVERY_REQUIRED',
    })
    expect(announced).toEqual([])
  })

  it.each([
    {
      name: 'a duplicate call id',
      work: selectionWork({
        calls: [
          { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 },
          { call_id: selectionCallId('baseline', 1), arm: 'candidate', repeat_index: 1 },
        ],
      }),
    },
    {
      name: 'a non-deterministic call id',
      work: selectionWork({
        calls: [{ call_id: `evaluation-call-${'9'.repeat(64)}`, arm: 'baseline', repeat_index: 1 }],
      }),
    },
    {
      name: 'an out-of-range repeat index',
      work: selectionWork({
        calls: [{ call_id: selectionCallId('baseline', 2), arm: 'baseline', repeat_index: 2 }],
      }),
    },
  ])('rejects Selection work with $name before model dispatch', async ({ work }) => {
    const { ctx, subprocess, agent, selectionAdapter } = await setup()
    subprocess.scripts.push(
      success(selectionActionResult()),
      success(selectionActionResult('running')),
      success(work),
      success(selectionSettlementResult('failed')),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) {
      throw new Error('expected running Selection Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: 'WORKER_FAILED',
    })
    expect(selectionAdapter.requests).toHaveLength(0)
    expect(subprocess.spawns.slice(1).map(rpcMethod)).toEqual([
      'experiment', 'evaluation_bind', 'evaluation_work', 'evaluation_settle',
    ])
  })

  it('rejects a Selection call acknowledgement whose output hash differs from the dispatched bytes', async () => {
    const { ctx, subprocess, agent, selectionAdapter } = await setup()
    const output = '{"outputs":[]}'
    const call = { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 }
    selectionAdapter.scripts.push(textSelectionScript(output))
    subprocess.scripts.push(
      success(selectionActionResult()),
      success(selectionActionResult('running')),
      success(selectionWork({ calls: [call] })),
      success({
        schema_version: 1,
        study_id: 'segmentation-v1',
        evaluation_run_id: EVALUATION_RUN_ID,
        call_id: call.call_id,
        output_sha256: '0'.repeat(64),
        recorded: true,
      }),
      success(selectionSettlementResult('failed', {
        budgets: [
          { name: 'episodes', committed: 0, released: 1, remaining: 5 },
          { name: 'model_calls', committed: 1, released: 1, remaining: 19 },
          { name: 'selection_samples', committed: 2, released: 2, remaining: 98 },
        ],
      })),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) {
      throw new Error('expected running Selection Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: 'WORKER_FAILED',
    })
    expect(selectionAdapter.requests).toHaveLength(1)
    expect(subprocess.spawns.slice(1).map(rpcMethod)).toEqual([
      'experiment', 'evaluation_bind', 'evaluation_work', 'evaluation_record_call', 'evaluation_settle',
    ])
  })

  it.each([
    ['ASCII at the byte limit', 'a'.repeat(131_072)],
    ['multibyte text at the byte limit', `${'界'.repeat(43_690)}aa`],
  ])('accepts Selection output %s', async (_name, output) => {
    const { ctx, subprocess, agent, selectionAdapter } = await setup()
    const call = { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 }
    selectionAdapter.scripts.push(textSelectionScript(output))
    subprocess.scripts.push(
      success(selectionActionResult()),
      success(selectionActionResult('running')),
      success(selectionWork({ calls: [call] })),
      success({
        schema_version: 1,
        study_id: 'segmentation-v1',
        evaluation_run_id: EVALUATION_RUN_ID,
        call_id: call.call_id,
        output_sha256: createHash('sha256').update(output, 'utf8').digest('hex'),
        recorded: true,
      }),
      success(selectionWorkerResult()),
      success(selectionSettlementResult('completed')),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) {
      throw new Error('expected running Selection Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'completed', detail: 'revision 9',
    })
    expect(selectionAdapter.requests[0]).toMatchObject({
      provider: SELECTION_PROVIDER,
      model: SELECTION_MODEL,
      maxTokens: SELECTION_MAX_TOKENS,
    })
    const workSpawn = subprocess.spawns.find(spawn => rpcMethod(spawn) === 'evaluation_work')
    expect(workSpawn?.stdio.stdout).toEqual({ maxBytes: 2_097_152 })
  })

  it.each([
    {
      name: 'one byte beyond the UTF-8 limit',
      script: textSelectionScript(`${'界'.repeat(43_690)}aaa`),
    },
    {
      name: 'reasoning content',
      script: [
        { type: 'reasoning-delta', index: 0, text: 'private reasoning' },
        { type: 'finish', reason: { kind: 'stop' } },
      ] satisfies StreamChunk[],
    },
    {
      name: 'a tool call',
      script: [
        { type: 'tool-call-delta', index: 0, id: CallId('call-1'), name: 'read', argumentsDelta: '{}' },
        { type: 'finish', reason: { kind: 'tool-calls' } },
      ] satisfies StreamChunk[],
    },
  ])('rejects Selection evaluator output containing $name before call persistence', async ({ script }) => {
    const { ctx, subprocess, agent, selectionAdapter } = await setup()
    const call = { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 }
    selectionAdapter.scripts.push(script)
    subprocess.scripts.push(
      success(selectionActionResult()),
      success(selectionActionResult('running')),
      success(selectionWork({ calls: [call] })),
      success(selectionSettlementResult('failed')),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) {
      throw new Error('expected running Selection Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: 'WORKER_FAILED',
    })
    expect(selectionAdapter.requests).toHaveLength(1)
    expect(subprocess.spawns.slice(1).map(rpcMethod)).toEqual([
      'experiment', 'evaluation_bind', 'evaluation_work', 'evaluation_settle',
    ])
  })

  it('marks the Job recovery-required when terminal Kernel settlement fails', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      success(evaluationWorkerResult()),
      failure('BUDGET_RESERVATION_INVALID'),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, screenRequest())
    if (started.operation !== 'screen_candidate' || started.jobId === undefined) {
      throw new Error('expected running Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: 'EVALUATION_RECOVERY_REQUIRED',
    })
    expect(ctx.jobs.read(started.jobId, agent).text).toContain('"reason_code":"EVALUATION_RECOVERY_REQUIRED"')
  })

  it('recovers a lost durable Evaluation Run through a replacement Harness Job', async () => {
    const { ctx, subprocess, agent } = await setup()
    const recoveryActionId = `evaluation-recovery-${'6'.repeat(64)}`
    subprocess.scripts.push(
      success(evaluationActionResult('prepared', {
        action_id: recoveryActionId,
        operation: 'recover',
        attempt: 2,
        previous_revision: 6,
        new_revision: 7,
      })),
      success(evaluationActionResult('running', {
        action_id: recoveryActionId,
        operation: 'recover',
        attempt: 2,
        previous_revision: 6,
        new_revision: 7,
      })),
      success(evaluationWorkerResult()),
      success(evaluationSettlementResult('completed', {
        attempt: 2,
        previous_revision: 7,
        new_revision: 8,
      })),
    )
    const recovered = await ctx.promptOptimization.recoverEvaluation(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 6,
      idempotencyKey: 'recover-lost-run-1',
      evaluationRunId: EvaluationRunId(EVALUATION_RUN_ID),
      rationale: 'Resume the durable Run after its process-local Job disappeared.',
    })
    expect(recovered).toMatchObject({
      operation: 'recover', attempt: 2, status: 'running', jobId: EVALUATION_JOB_ID,
    })
    await expect(ctx.jobs.wait(recovered.jobId!, 1_000, agent)).resolves.toMatchObject({
      status: 'completed', detail: 'revision 8',
    })
    expect(agent.session.events.filter(event => event.type === 'prompt-optimization/evaluation-job'))
      .toHaveLength(1)
    expect(subprocess.spawns.slice(1).map(rpcMethod)).toEqual([
      'evaluation_recover', 'evaluation_bind', 'evaluation_execute', 'evaluation_settle',
    ])
  })

  it('starts recovery in the same process after a recorded recovery-required Job is terminal', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const terminalJobId = ctx.jobs.start({
      kind: 'prompt-optimization-evaluation',
      label: `segmentation-v1: ${EVALUATION_CANDIDATE_ID} (${EVALUATION_RUN_ID}, attempt 1)`,
      owner: agent,
      run: () => ({
        cancel: () => {},
        done: Promise.resolve({ status: 'failed', detail: 'EVALUATION_RECOVERY_REQUIRED' }),
      }),
    })
    await ctx.jobs.wait(terminalJobId, 1_000, agent)
    agent.session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: EvaluationActionId(EVALUATION_ACTION_ID),
      studyId: StudyId('segmentation-v1'),
      evaluationRunId: EvaluationRunId(EVALUATION_RUN_ID),
      candidateId: CandidateId(EVALUATION_CANDIDATE_ID),
      attempt: 1,
      jobId: terminalJobId,
      harnessSessionId: agent.session.id,
      goalId: goal.id,
      previousRevision: 5,
      newRevision: 6,
    })

    const recoveryActionId = `evaluation-recovery-${'7'.repeat(64)}`
    const replacementJobId = JobId('prompt-optimization-evaluation-2')
    subprocess.scripts.push(
      success(evaluationActionResult('prepared', {
        action_id: recoveryActionId,
        operation: 'recover',
        attempt: 2,
        previous_revision: 6,
        new_revision: 7,
      })),
      success(evaluationActionResult('running', {
        action_id: recoveryActionId,
        operation: 'recover',
        attempt: 2,
        job_id: replacementJobId,
        previous_revision: 6,
        new_revision: 7,
      })),
      success(evaluationWorkerResult()),
      success(evaluationSettlementResult('completed', {
        attempt: 2,
        previous_revision: 7,
        new_revision: 8,
      })),
    )
    const recovered = await ctx.promptOptimization.recoverEvaluation(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 6,
      idempotencyKey: 'recover-terminal-job-1',
      evaluationRunId: EvaluationRunId(EVALUATION_RUN_ID),
      rationale: 'Replace the terminal recovery-required Job in this Agent process.',
    })
    expect(recovered).toMatchObject({
      operation: 'recover', attempt: 2, status: 'running', jobId: replacementJobId,
    })
    await expect(ctx.jobs.wait(replacementJobId, 1_000, agent)).resolves.toMatchObject({
      status: 'completed', detail: 'revision 8',
    })
    expect(agent.session.events.filter(event => event.type === 'prompt-optimization/evaluation-job'))
      .toHaveLength(2)
  })

  it('keeps an accepted Evaluation Job alive when the Provider is disposed', async () => {
    const { ctx, subprocess, agent, providerFiber } = await setup()
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      { kind: 'wait-for-abort' },
      success(evaluationSettlementResult('killed')),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, screenRequest())
    if (started.operation !== 'screen_candidate' || started.jobId === undefined) {
      throw new Error('expected running Evaluation Job')
    }
    await vi.waitFor(() => {
      expect(subprocess.spawns.slice(1).map(rpcMethod)).toContain('evaluation_execute')
    })
    fibers.splice(fibers.indexOf(providerFiber), 1)
    await providerFiber.dispose()
    expect(ctx.jobs.get(started.jobId, agent).status).toBe('running')
    expect(ctx.jobs.kill(started.jobId, agent, 'owner cancellation after provider disposal')).toBe('requested')
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'killed', detail: 'CANCELLED_BY_OWNER',
    })
  })

  it('rejects recovery while the recorded process-local Evaluation Job still exists', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const jobId = ctx.jobs.start({
      kind: 'prompt-optimization-evaluation',
      label: `segmentation-v1: ${EVALUATION_CANDIDATE_ID} (${EVALUATION_RUN_ID}, attempt 1)`,
      owner: agent,
      run: () => ({ cancel: () => {}, done: Promise.resolve({ status: 'completed' }) }),
    })
    agent.session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: EvaluationActionId(EVALUATION_ACTION_ID),
      studyId: StudyId('segmentation-v1'),
      evaluationRunId: EvaluationRunId(EVALUATION_RUN_ID),
      candidateId: CandidateId(EVALUATION_CANDIDATE_ID),
      attempt: 1,
      jobId,
      harnessSessionId: agent.session.id,
      goalId: goal.id,
      previousRevision: 5,
      newRevision: 6,
    })
    await expect(ctx.promptOptimization.recoverEvaluation(agent, {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 6,
      idempotencyKey: 'recover-1',
      evaluationRunId: EvaluationRunId(EVALUATION_RUN_ID),
      rationale: 'Recover only after the process-local Job is gone.',
    })).rejects.toMatchObject({ code: 'EVALUATION_ALREADY_RUNNING' })
    expect(subprocess.spawns).toHaveLength(1)
  })

  it('maps timeout and caller cancellation after the process settles', async () => {
    const timed = await setup({ timeoutMs: 1 })
    timed.subprocess.scripts.push({ kind: 'wait-for-abort' })
    await expect(timed.ctx.promptOptimization.observe(timed.agent, { studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_TIMEOUT' })

    const cancelled = await setup()
    cancelled.subprocess.scripts.push({ kind: 'wait-for-abort' })
    const controller = new AbortController()
    const pending = cancelled.ctx.promptOptimization.observe(cancelled.agent, {
      studyId: StudyId('segmentation-v1'),
      signal: controller.signal,
    })
    controller.abort('cancel test')
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it('maps spawn rejection, synchronous spawn failure, and abnormal exits to backend unavailable', async () => {
    const rejected = await setup()
    rejected.subprocess.scripts.push({ kind: 'reject', error: new Error('spawn rejected') })
    await expect(rejected.ctx.promptOptimization.observe(rejected.agent, { studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' })

    const thrown = await setup()
    thrown.subprocess.scripts.push({ kind: 'throw', error: new Error('spawn threw') })
    await expect(thrown.ctx.promptOptimization.observe(thrown.agent, { studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' })

    for (const outcome of [
      { exitCode: 9, signal: null },
      { exitCode: null, signal: 'SIGTERM' as const },
    ]) {
      const failed = await setup()
      failed.subprocess.scripts.push({ kind: 'response', text: '', outcome })
      await expect(failed.ctx.promptOptimization.observe(failed.agent, { studyId: StudyId('segmentation-v1') }))
        .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' })
    }
  })

  it('rejects missing, lossy, malformed, and structurally invalid stdout', async () => {
    for (const script of [
      { kind: 'response' as const, text: '', missingStdout: true },
      { kind: 'response' as const, text: '{}', lossy: true },
      { kind: 'response' as const, text: '{not-json' },
      { kind: 'response' as const, text: JSON.stringify({ version: 1, ok: true, result: {}, extra: true }) },
    ]) {
      const { ctx, subprocess, agent } = await setup()
      subprocess.scripts.push(script)
      await expect(ctx.promptOptimization.observe(agent, { studyId: StudyId('segmentation-v1') }))
        .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    }
  })

  it('preserves known kernel codes and string-list details while hiding unknown codes', async () => {
    const known = await setup()
    known.subprocess.scripts.push(failure('UNKNOWN_REFERENCE', 'unknown reference', { references: ['cluster-missing'] }))
    await expect(known.ctx.promptOptimization.observe(known.agent, { studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'UNKNOWN_REFERENCE', details: { references: ['cluster-missing'] } })

    const unknown = await setup()
    unknown.subprocess.scripts.push(failure('PRIVATE_KERNEL_ERROR', 'must not escape'))
    await expect(unknown.ctx.promptOptimization.observe(unknown.agent, { studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE', message: 'prompt optimization backend failed' })
  })

  it('forwards caller signals and serializes revise replacement fields', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(success(observeResult()), success({ ...actionResult('revise'), status: 'active' }))
    const signal = new AbortController().signal
    await ctx.promptOptimization.observe(agent, { studyId: StudyId('segmentation-v1'), signal })
    const revised = await ctx.promptOptimization.commitHypothesis(agent, {
      ...proposeRequest(),
      operation: 'revise',
      signal,
    })
    expect(revised.operation).toBe('revise')
    expect(subprocess.spawns.slice(-2).every(spec => spec.signal !== signal && spec.signal?.aborted === false)).toBe(true)
    const stdin = subprocess.spawns.at(-1)!.stdio.stdin
    if (typeof stdin === 'string') throw new Error('expected batch stdin')
    expect(stdin.data).toContain('"falsification_condition":"Reject when the target metric does not improve."')
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    expect(JSON.parse(stdin.data)).toMatchObject({
      params: {
        harness_session_id: agent.session.id,
        goal_id: goal.id,
        goal_phase: 'active',
      },
    })
  })
})

describe('local Prompt Optimization provider configuration', () => {
  function construct(overrides: Partial<Config>): () => LocalPromptOptimizationService {
    return () => new LocalPromptOptimizationService(new Context(), {
      kernelRoot: '/kernel',
      databasePath: '/data/studies.db',
      artifactRoot: '/data/artifacts',
      ...overrides,
    })
  }

  it('rejects empty executable and path values', () => {
    expect(construct({ pythonExecutable: ' ' })).toThrow(/pythonExecutable must be non-empty/)
    expect(construct({ kernelRoot: ' ' })).toThrow(/kernelRoot must be non-empty/)
    expect(construct({ databasePath: ' ' })).toThrow(/databasePath must be non-empty/)
    expect(construct({ artifactRoot: ' ' })).toThrow(/artifactRoot must be non-empty/)
  })

  it('rejects invalid timeout, output, and grace bounds', () => {
    expect(construct({ timeoutMs: 0 })).toThrow(/timeoutMs is outside/)
    expect(construct({ timeoutMs: Number.POSITIVE_INFINITY })).toThrow(/timeoutMs is outside/)
    expect(construct({ timeoutMs: MAX_TIMER_DELAY_MS + 1 })).toThrow(/timeoutMs is outside/)
    expect(construct({ maxOutputBytes: 0 })).toThrow(/maxOutputBytes must be a positive safe integer/)
    expect(construct({ maxOutputBytes: 1.5 })).toThrow(/maxOutputBytes must be a positive safe integer/)
    expect(construct({ selectionWorkMaxOutputBytes: 0 })).toThrow(/selectionWorkMaxOutputBytes must be a positive safe integer/)
    expect(construct({ selectionWorkMaxOutputBytes: 1.5 })).toThrow(/selectionWorkMaxOutputBytes must be a positive safe integer/)
    expect(construct({ selectionMaxTokens: 0 })).toThrow(/selectionMaxTokens must be a positive safe integer/)
    expect(construct({ selectionMaxTokens: 1.5 })).toThrow(/selectionMaxTokens must be a positive safe integer/)
    expect(construct({ graceMs: 0 })).toThrow(/graceMs is outside/)
    expect(construct({ graceMs: Number.POSITIVE_INFINITY })).toThrow(/graceMs is outside/)
    expect(construct({ graceMs: MAX_TIMER_DELAY_MS + 1 })).toThrow(/graceMs is outside/)
    expect(construct({ evaluationTimeoutMs: 0 })).toThrow(/evaluationTimeoutMs is outside/)
    expect(construct({ evaluationTimeoutMs: MAX_TIMER_DELAY_MS + 1 })).toThrow(/evaluationTimeoutMs is outside/)
  })
})
