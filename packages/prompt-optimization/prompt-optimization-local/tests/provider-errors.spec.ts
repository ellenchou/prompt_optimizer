import { createHash } from 'node:crypto'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import GoalService from '@deepseek-ai/dsh-goal'
import { JobId } from '@deepseek-ai/dsh-jobs'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import LlmRuntime, { CallId, LlmAdapter, ReasoningEffortId, type GenerateOptions, type StreamChunk } from '@deepseek-ai/dsh-llm'
import { WorkspaceId } from '@deepseek-ai/dsh-workspace'
import {
  ArtifactRef,
  CandidateId,
  DatasetImportPreviewId,
  DatasetSourceHandleId,
  EpisodeId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  EvaluationActionId,
  EvaluationRunId,
  HypothesisId,
  PromptOptimizationError,
  StudyId,
  type ControllerLeaseAction,
  type HypothesisAction,
} from '@deepseek-ai/dsh-prompt-optimization'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import LocalPromptOptimizationService, { type Config } from '@deepseek-ai/dsh-prompt-optimization-local'
import PromptOptimizationEvaluatorRegistry, { parseSegmentationOutput } from '@deepseek-ai/dsh-prompt-optimization-evaluator'
import * as OnlineEvaluator from '@deepseek-ai/dsh-prompt-optimization-evaluator-online'
import type { Config as OnlineEvaluatorConfig } from '@deepseek-ai/dsh-prompt-optimization-evaluator-online'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type {
  SubprocessCollectedOutputs,
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessOutputRead,
  SubprocessOutputReader,
  SubprocessSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { MAX_TIMER_DELAY_MS, TimeoutReason } from '@deepseek-ai/dsh-timeout'
import {
  parseCandidatePoolAction,
  parseDatasetImportPreview,
  parseDatasetSourceList,
  parseDevelopmentWork,
  parseDirectiveAction,
  parseEvaluationAction,
  parseEvaluationSettlement,
  parseEvaluationWorkerResult,
  parseObservation,
  parseProtectedWork,
  parseSelectionWork,
} from '../src/protocol.ts'

type Script =
  | { readonly kind: 'response'; readonly text: string; readonly outcome?: SubprocessOutcome; readonly lossy?: boolean; readonly missingStdout?: boolean; readonly onRead?: () => void }
  | { readonly kind: 'reject'; readonly error: Error }
  | { readonly kind: 'throw'; readonly error: Error }
  | { readonly kind: 'wait-for-abort' }

const fibers: Array<{ dispose(): Promise<void> }> = []
const EPISODE_ID = EpisodeId(`episode-${'1'.repeat(64)}`)
const CANDIDATE_PROMPT = 'A bounded Candidate Prompt for provider serialization.'
const CHECKPOINT_PROMPT = 'A frozen checkpoint system prompt.'
const SELECTION_CANDIDATE_PROMPT = 'A frozen Candidate system prompt.'
const CHECKPOINT_SHA256 = createHash('sha256').update(CHECKPOINT_PROMPT, 'utf8').digest('hex')
const SELECTION_CANDIDATE_SHA256 = createHash('sha256').update(SELECTION_CANDIDATE_PROMPT, 'utf8').digest('hex')
const SELECTION_MANIFEST_SHA256 = 'c'.repeat(64)
const SELECTION_PROVIDER = 'selection-test'
const SELECTION_MODEL = 'selection-model'
const SELECTION_MAX_TOKENS = 321

const DATASET_SOURCE_HANDLES = {
  optTrain: DatasetSourceHandleId(`dataset-source-${'1'.repeat(64)}`),
  optVal: DatasetSourceHandleId(`dataset-source-${'2'.repeat(64)}`),
  dev: DatasetSourceHandleId(`dataset-source-${'3'.repeat(64)}`),
  protected: DatasetSourceHandleId(`dataset-source-${'4'.repeat(64)}`),
}
const DATASET_PREVIEW_ID = DatasetImportPreviewId(`dataset-preview-${'5'.repeat(64)}`)
const DATASET_FINGERPRINT = '6'.repeat(64)
const DATASET_WORKSPACE_ID = WorkspaceId('workspace-1')

function provideDatasetWorkspace(ctx: Context, agent: Agent, sessionIds = [agent.session.id]): void {
  ctx.provide('workspaceRegistry', {
    get: (workspaceId: string) => workspaceId === DATASET_WORKSPACE_ID
      ? {
        id: DATASET_WORKSPACE_ID,
        path: '/workspace',
        title: 'Workspace',
        createdAt: '2026-08-27T00:00:00.000Z',
        updatedAt: '2026-08-27T00:00:00.000Z',
        sessionIds,
      }
      : undefined,
  } as never)
}

function datasetPreviewResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const split = (fill: string) => ({
    sample_count: 3,
    line_count: 3,
    byte_size: 128,
    issue_count: 0,
    issues: [],
    source_sha256: fill.repeat(64),
  })
  return {
    schema_version: 2,
    preview_id: DATASET_PREVIEW_ID,
    study_id: 'imported-study',
    workspace_id: DATASET_WORKSPACE_ID,
    source_fingerprint: DATASET_FINGERPRINT,
    valid: true,
    splits: {
      opt_train: split('a'),
      opt_val: split('b'),
      dev: split('c'),
      protected: split('d'),
    },
    overlaps: [],
    estimated_minimum_budget: {
      screening_samples: 6,
      selection_samples: 18,
      development_samples: 9,
      protected_samples: 9,
      inference_requests: 42,
    },
    budget_shortfalls: [],
    expires_at: 2_000_000_000,
    ...overrides,
  }
}

class FakeReader implements SubprocessOutputReader {
  constructor(private readonly text: string, private readonly lossy: boolean, private readonly onRead?: () => void) {}

  readFrom(_fromByte: number): SubprocessOutputRead {
    this.onRead?.()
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
        : { stdout: new FakeReader(script.text, script.lossy ?? false, script.onRead) }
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
  defaultReasoningEffort = false

  override resolveModel(provider: string, model: string) {
    return Promise.resolve({
      provider, id: model, name: model,
      reasoning: {
        efforts: [{ id: ReasoningEffortId('off'), name: 'Off' }],
        ...this.defaultReasoningEffort ? { defaultEffort: ReasoningEffortId('off') } : {},
      },
    })
  }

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

function success(result: unknown): Extract<Script, { kind: 'response' }> {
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
  options: {
    readonly attachJobController?: boolean
    readonly evaluator?: Partial<OnlineEvaluatorConfig>
  } = {},
) {
  const ctx = new Context()
  for (const plugin of [
    SessionStore,
    AgentRegistry,
    GoalService,
    LlmRuntime,
    FakeSubprocessRuntime,
    LocalJobRegistry,
    PromptOptimizationEvaluatorRegistry,
  ]) {
    const fiber = await ctx.plugin(plugin)
    fibers.unshift(fiber)
  }
  if (options.attachJobController ?? true) {
    ctx.jobs.attachController('prompt-optimization-provider-test')
  }
  const subprocess = ctx.subprocess as FakeSubprocessRuntime
  const selectionAdapter = new ScriptedSelectionAdapter()
  ctx.llm.registerAdapter([SELECTION_PROVIDER], selectionAdapter)
  const evaluatorFiber = await ctx.plugin(OnlineEvaluator, {
    evidenceGrade: 'authoritative',
    ...options.evaluator,
  })
  fibers.unshift(evaluatorFiber)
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

function completionCertificateResult(
  goalId: string,
  goalObjectiveSha256: string,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schema_version: 1,
    certificate_id: `completion-certificate-${'a'.repeat(64)}`,
    certificate_sha256: 'a'.repeat(64),
    study_id: 'segmentation-v1',
    study_revision: 20,
    terminal_state: 'completed',
    outcome: 'promoted',
    candidate_id: EVALUATION_CANDIDATE_ID,
    evaluation_run_id: EVALUATION_RUN_ID,
    goal_id: goalId,
    goal_objective_sha256: goalObjectiveSha256,
    metrics_summary_sha256: 'b'.repeat(64),
    protected_decision_sha256: 'c'.repeat(64),
    budget_audit_sha256: 'd'.repeat(64),
    artifact_manifest_sha256: 'e'.repeat(64),
    ...overrides,
  }
}

function exhaustionCertificateResult(
  directiveId: string,
  revision: number,
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  return {
    schema_version: 1,
    certificate_id: `completion-certificate-${'3'.repeat(64)}`,
    certificate_sha256: '3'.repeat(64),
    study_id: 'segmentation-v1',
    study_revision: revision,
    terminal_state: 'exhausted',
    outcome: 'exhausted',
    directive_id: directiveId,
    episode_id: EPISODE_ID,
    hypothesis_id: 'hypothesis-1',
    reason_codes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
    insufficient_budget_names: ['candidates'],
    goal_id: 'goal-test',
    goal_objective_sha256: '4'.repeat(64),
    exhaustion_summary_sha256: '5'.repeat(64),
    budget_audit_sha256: '6'.repeat(64),
    artifact_manifest_sha256: '7'.repeat(64),
    ...overrides,
  }
}

function observeResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 12,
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
    candidate_pool: { episodes: [], rankings: [] },
    frontier: { candidates: [] },
    evaluations: [],
    causal_ledger: [],
    finalist_decisions: [],
    directives: [],
    promotion: null,
    completion_certificate: null,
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
      protected_inputs_included: false,
      protected_outputs_included: false,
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

function directiveActionResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    action_id: `directive-action-${'5'.repeat(64)}`,
    directive_id: `directive-${'6'.repeat(64)}`,
    study_id: 'segmentation-v1',
    operation: 'continue',
    episode_id: EPISODE_ID,
    hypothesis_id: 'hypothesis-1',
    target_cluster_ids: ['cluster-model-suffix'],
    evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
    next_action: 'open_episode',
    study_state: 'exploring',
    controller_lease_id: `controller-lease-${'c'.repeat(64)}`,
    controller_lease_generation: 1,
    previous_revision: 18,
    new_revision: 19,
    ...overrides,
  }
}

function episodeActionResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    action_id: `episode-action-${'8'.repeat(64)}`,
    study_id: 'segmentation-v1',
    operation: 'open_episode',
    episode_id: EPISODE_ID,
    hypothesis_id: 'hypothesis-1',
    status: 'open',
    candidate_limit: 3,
    candidate_count: 0,
    controller_lease_id: `controller-lease-${'c'.repeat(64)}`,
    controller_lease_generation: 1,
    previous_revision: 4,
    new_revision: 5,
    ...overrides,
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
    episode_id: EPISODE_ID,
    candidate_ordinal: 1,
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

function evaluatorProtocolMetadata(options: {
  readonly temperature?: number
  readonly reasoningEffort?: string
} = {}): Record<string, unknown> {
  return {
    evaluator_backend_id: 'online_evaluator',
    evaluator_evidence_grade: 'authoritative',
    evaluator_execution_mode: 'online',
    evaluator_execution_identity: {
      provider: SELECTION_PROVIDER,
      model: SELECTION_MODEL,
      max_tokens: SELECTION_MAX_TOKENS,
      ...options.temperature === undefined ? {} : { temperature: options.temperature },
      ...options.reasoningEffort === undefined ? {} : { reasoning_effort: options.reasoningEffort },
    },
    evaluator_provider: SELECTION_PROVIDER,
    evaluator_model: SELECTION_MODEL,
    evaluator_max_tokens: SELECTION_MAX_TOKENS,
    ...options.temperature === undefined ? {} : { evaluator_temperature: options.temperature },
    ...options.reasoningEffort === undefined
      ? {}
      : { evaluator_reasoning_effort: options.reasoningEffort },
  }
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
      { name: 'model_calls', reserved: 6, remaining: 14 },
      { name: 'selection_samples', reserved: 12, remaining: 88 },
    ],
    selection: {
      checkpoint_artifact_ref: `artifact:sha256:${CHECKPOINT_SHA256}`,
      checkpoint_sha256: CHECKPOINT_SHA256,
      candidate_artifact_ref: `artifact:sha256:${SELECTION_CANDIDATE_SHA256}`,
      candidate_sha256: SELECTION_CANDIDATE_SHA256,
      manifest_artifact_ref: `artifact:sha256:${SELECTION_MANIFEST_SHA256}`,
      manifest_sha256: SELECTION_MANIFEST_SHA256,
      sample_count: 2,
      repeat_count: 3,
      ...evaluatorProtocolMetadata(),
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
    evaluation_scope: 'selection',
    evaluation_profile: 'selection-v1',
    request_template: 'segmentation-slash-v1',
    ...evaluatorProtocolMetadata(),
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
      repeat_count: 3,
    },
    user_prompt: JSON.stringify({
      task: 'segment each input into contiguous spans',
      samples: [
        { sample_id: 'sample-1', input: '甲乙' },
        { sample_id: 'sample-2', input: '丙丁' },
      ],
    }),
    calls: [
      { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 },
      { call_id: selectionCallId('candidate', 1), arm: 'candidate', repeat_index: 1 },
      { call_id: selectionCallId('baseline', 2), arm: 'baseline', repeat_index: 2 },
      { call_id: selectionCallId('candidate', 2), arm: 'candidate', repeat_index: 2 },
      { call_id: selectionCallId('baseline', 3), arm: 'baseline', repeat_index: 3 },
      { call_id: selectionCallId('candidate', 3), arm: 'candidate', repeat_index: 3 },
    ],
    ...overrides,
  }
}

function developmentActionResult(
  status: 'prepared' | 'running' | 'completed' | 'killed' | 'failed' | 'lost' = 'prepared',
  overrides: Record<string, unknown> = {},
): Record<string, unknown> {
  const manifestSha256 = '6'.repeat(64)
  return evaluationActionResult(status, {
    operation: 'evaluate_finalist',
    evaluation_scope: 'development',
    evaluation_profile: 'dev-v1',
    budgets: [
      { name: 'episodes', reserved: 1, remaining: 1 },
      { name: 'model_calls', reserved: 6, remaining: 14 },
      { name: 'development_samples', reserved: 12, remaining: 188 },
    ],
    development: {
      checkpoint_artifact_ref: `artifact:sha256:${CHECKPOINT_SHA256}`,
      checkpoint_sha256: CHECKPOINT_SHA256,
      candidate_artifact_ref: `artifact:sha256:${SELECTION_CANDIDATE_SHA256}`,
      candidate_sha256: SELECTION_CANDIDATE_SHA256,
      manifest_artifact_ref: `artifact:sha256:${manifestSha256}`,
      manifest_sha256: manifestSha256,
      sample_count: 2,
      repeat_count: 3,
      ...evaluatorProtocolMetadata(),
    },
    previous_revision: 16,
    new_revision: 17,
    ...overrides,
  })
}

function developmentWork(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const manifestSha256 = '6'.repeat(64)
  const calls = []
  for (let repeatIndex = 1; repeatIndex <= 3; repeatIndex += 1) {
    calls.push(
      { call_id: selectionCallId('baseline', repeatIndex), arm: 'baseline', repeat_index: repeatIndex },
      { call_id: selectionCallId('candidate', repeatIndex), arm: 'candidate', repeat_index: repeatIndex },
    )
  }
  const base = selectionWork()
  delete base.selection_manifest
  return {
    ...base,
    evaluation_scope: 'development',
    evaluation_profile: 'dev-v1',
    dev_manifest: {
      artifact_ref: `artifact:sha256:${manifestSha256}`,
      sha256: manifestSha256,
      sample_count: 2,
      repeat_count: 3,
    },
    calls,
    ...overrides,
  }
}

function modelScreenActionResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const manifestSha256 = '9'.repeat(64)
  return evaluationActionResult('prepared', {
    evaluation_profile: 'opt-train-screen-v1',
    budgets: [
      { name: 'episodes', reserved: 1, remaining: 4 },
      { name: 'model_calls', reserved: 2, remaining: 30 },
      { name: 'screening_samples', reserved: 4, remaining: 96 },
    ],
    screen: {
      checkpoint_artifact_ref: `artifact:sha256:${CHECKPOINT_SHA256}`,
      checkpoint_sha256: CHECKPOINT_SHA256,
      candidate_artifact_ref: `artifact:sha256:${SELECTION_CANDIDATE_SHA256}`,
      candidate_sha256: SELECTION_CANDIDATE_SHA256,
      manifest_artifact_ref: `artifact:sha256:${manifestSha256}`,
      manifest_sha256: manifestSha256,
      sample_count: 2,
      repeat_count: 1,
      ...evaluatorProtocolMetadata(),
    },
    ...overrides,
  })
}

function modelScreenWork(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const manifestSha256 = '9'.repeat(64)
  const base = selectionWork()
  Reflect.deleteProperty(base, 'selection_manifest')
  return {
    ...base,
    evaluation_scope: 'screen', evaluation_profile: 'opt-train-screen-v1',
    screen_manifest: {
      artifact_ref: `artifact:sha256:${manifestSha256}`, sha256: manifestSha256,
      sample_count: 2, repeat_count: 1,
    },
    calls: [],
    ...overrides,
  }
}

function protectedActionResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return evaluationActionResult('prepared', {
    operation: 'request_gate',
    evaluation_scope: 'protected',
    evaluation_profile: 'protected-v1',
    budgets: [
      { name: 'gate_requests', reserved: 1, remaining: 3 },
      { name: 'model_calls', reserved: 6, remaining: 8 },
      { name: 'protected_runs', reserved: 1, remaining: 3 },
    ],
    protected: {
      sample_count: 2,
      repeat_count: 3,
      ...evaluatorProtocolMetadata(),
    },
    previous_revision: 20,
    new_revision: 21,
    ...overrides,
  })
}

function protectedWork(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const manifestSha256 = '8'.repeat(64)
  const base = developmentWork()
  Reflect.deleteProperty(base, 'dev_manifest')
  return {
    ...base,
    evaluation_scope: 'protected',
    evaluation_profile: 'protected-v1',
    protected_manifest: {
      artifact_ref: `artifact:sha256:${manifestSha256}`,
      sha256: manifestSha256,
      sample_count: 2,
      repeat_count: 3,
    },
    ...overrides,
  }
}

function developmentSettlementResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  const decisionHash = '7'.repeat(64)
  return evaluationSettlementResult('completed', {
    evaluation_scope: 'development',
    evaluation_profile: 'dev-v1',
    metrics: { target_delta_boundary_f1_lcb_bps: 3333, guard_delta_boundary_f1_lcb_bps: 0 },
    evidence_ref: `artifact:sha256:${'4'.repeat(64)}`,
    causal_evidence_ref: undefined,
    finalist_decision: {
      decision: 'eligible',
      reason_code: 'FINALIST_THRESHOLDS_MET',
      gate_band: 'mid',
      reason_codes: [],
      decision_hash: decisionHash,
      report_ref: `artifact:sha256:${decisionHash}`,
    },
    budgets: [
      { name: 'episodes', committed: 1, released: 0, remaining: 1 },
      { name: 'model_calls', committed: 6, released: 0, remaining: 14 },
      { name: 'development_samples', committed: 12, released: 0, remaining: 188 },
    ],
    previous_revision: 17,
    new_revision: 18,
    ...overrides,
  })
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
      causal_evidence_ref: `artifact:sha256:${'5'.repeat(64)}`,
    } : {
      reason_code: status === 'killed' ? 'CANCELLED_BY_OWNER' : 'WORKER_FAILED',
    },
    budgets: [
      { name: 'episodes', committed: completed ? 1 : 0, released: completed ? 0 : 1, remaining: completed ? 4 : 5 },
      { name: 'model_calls', committed: completed ? 6 : 0, released: completed ? 0 : 6, remaining: completed ? 14 : 20 },
      { name: 'selection_samples', committed: completed ? 12 : 0, released: completed ? 0 : 12, remaining: completed ? 88 : 100 },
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
    { type: 'usage', usage: { inputTokens: 1, outputTokens: 1 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function onlineCallOutput(first: string, second = '丙/丁'): string {
  return JSON.stringify({
    outputs: [
      { sample_id: 'sample-1', segments: parseSegmentationOutput(first, '甲乙') },
      { sample_id: 'sample-2', segments: parseSegmentationOutput(second, '丙丁') },
    ],
  })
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

function modelScreenRequest() {
  return { ...screenRequest(), idempotencyKey: 'agent-model-screen-1', evaluationProfile: 'opt-train-screen-v1' as const }
}

function gateRequest() {
  return {
    studyId: StudyId('segmentation-v1'), expectedRevision: 20, idempotencyKey: 'agent-gate-1',
    candidateId: CandidateId(EVALUATION_CANDIDATE_ID),
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)], rationale: 'Run the protected Gate.',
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

function directiveRequest() {
  return {
    studyId: StudyId('segmentation-v1'),
    expectedRevision: 18,
    idempotencyKey: 'agent-continue-1',
    operation: 'continue' as const,
    episodeId: EPISODE_ID,
    targetClusterIds: ['cluster-model-suffix'],
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
    rationale: 'Continue from aggregate CandidatePool evidence.',
  }
}

function experimentRequest() {
  return {
    studyId: StudyId('segmentation-v1'),
    expectedRevision: 4,
    idempotencyKey: 'agent-candidate-1',
    operation: 'materialize_candidate' as const,
    episodeId: EPISODE_ID,
    hypothesisId: HypothesisId('hypothesis-1'),
    parentCandidateIds: [],
    candidatePrompt: CANDIDATE_PROMPT,
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
    rationale: 'The referenced aggregate failure cluster motivates this Candidate.',
  }
}

function openEpisodeRequest() {
  return {
    studyId: StudyId('segmentation-v1'), expectedRevision: 4, idempotencyKey: 'open-episode-1',
    operation: 'open_episode' as const, hypothesisId: HypothesisId('hypothesis-1'), candidateLimit: 3,
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)], rationale: 'Open a bounded Episode.',
  }
}

function candidatePoolRequest(operation: 'select_candidates' | 'select_finalist' = 'select_candidates') {
  return {
    studyId: StudyId('segmentation-v1'), expectedRevision: 12, idempotencyKey: `pool-${operation}`,
    operation, episodeId: EPISODE_ID,
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)], rationale: 'Commit a deterministic pool decision.',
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
      episodeId: EPISODE_ID,
      hypothesisId: HypothesisId('hypothesis-1'),
      parentCandidateIds: [],
      candidatePrompt: 'A bounded Candidate Prompt for protocol validation.',
      evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
      rationale: 'Validate strict Candidate action parsing.',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('maps malformed Directive, Episode, CandidatePool, and completion responses to protocol errors', async () => {
    const directiveCase = await setup()
    directiveCase.subprocess.scripts.push(success({}))
    await expect(directiveCase.ctx.promptOptimization.commitDirective(directiveCase.agent, directiveRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })

    const episodeCase = await setup()
    episodeCase.subprocess.scripts.push(success({}))
    await expect(episodeCase.ctx.promptOptimization.commitExperiment(episodeCase.agent, openEpisodeRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })

    const episodeRevisionCase = await setup()
    episodeRevisionCase.subprocess.scripts.push(success(episodeActionResult({ new_revision: 6 })))
    await expect(episodeRevisionCase.ctx.promptOptimization.commitExperiment(
      episodeRevisionCase.agent,
      openEpisodeRequest(),
    )).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })

    const poolCase = await setup()
    poolCase.subprocess.scripts.push(success({}))
    await expect(poolCase.ctx.promptOptimization.commitExperiment(poolCase.agent, candidatePoolRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })

    const certificateCase = await setup()
    const goal = certificateCase.ctx.goals.get(certificateCase.agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    certificateCase.subprocess.scripts.push(success({}))
    await expect(certificateCase.ctx.promptOptimization.authorizeGoalCompletion(certificateCase.agent, {
      goalId: goal.id, goalRevision: goal.revision,
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('rejects completion after the live Goal is complete and paired Evaluation without a route', async () => {
    const completeCase = await setup()
    const goal = completeCase.ctx.goals.get(completeCase.agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const completed = completeCase.ctx.goals.complete(completeCase.agent, goal)
    await expect(completeCase.ctx.promptOptimization.authorizeGoalCompletion(completeCase.agent, {
      goalId: completed.id, goalRevision: completed.revision,
    })).rejects.toMatchObject({ code: 'CONTROLLER_GOAL_NOT_WRITABLE' })

    for (const missing of ['provider', 'model'] as const) {
      const routeCase = await setup()
      Reflect.deleteProperty(routeCase.agent.options, missing)
      await expect(routeCase.ctx.promptOptimization.commitExperiment(routeCase.agent, selectionRequest()))
        .rejects.toMatchObject({ code: 'EVALUATOR_ROUTE_REQUIRED' })
      expect(routeCase.subprocess.spawns).toHaveLength(1)
    }

    const tokenCase = await setup()
    vi.spyOn(tokenCase.ctx.llm, 'resolveCallConfig').mockResolvedValue({
      provider: SELECTION_PROVIDER, model: SELECTION_MODEL,
    })
    await expect(tokenCase.ctx.promptOptimization.commitExperiment(tokenCase.agent, selectionRequest()))
      .rejects.toMatchObject({ code: 'EVALUATOR_ROUTE_REQUIRED' })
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
      { name: 'episodes', amount: 1, committed: 0, released: 1, reserved: 0, status: 'released' },
      { name: 'episodes', amount: 2, committed: 1, released: 1, reserved: 0, status: 'partially_committed' },
    ]) {
      expect(() => parseObservation(observeResult({
        evaluations: [{ ...evaluation, budgets: [budget] }],
      }))).not.toThrow()
    }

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

  it('strictly parses a closed Screen shortlist with no surviving Candidates', () => {
    const reportSha256 = '9'.repeat(64)
    const raw = {
      schema_version: 1,
      action_id: `candidate-pool-action-${'9'.repeat(64)}`,
      study_id: 'segmentation-v1',
      operation: 'select_candidates',
      episode_id: EPISODE_ID,
      status: 'closed',
      selected_candidate_ids: [],
      report_ref: `artifact:sha256:${reportSha256}`,
      report_sha256: reportSha256,
      controller_lease_id: `controller-lease-${'c'.repeat(64)}`,
      controller_lease_generation: 1,
      previous_revision: 12,
      new_revision: 13,
    }
    expect(parseCandidatePoolAction(raw)).toMatchObject({
      operation: 'select_candidates',
      status: 'closed',
      selectedCandidateIds: [],
    })
    expect(() => parseCandidatePoolAction({
      ...raw,
      selected_candidate_ids: [EVALUATION_CANDIDATE_ID],
    })).toThrow()
    expect(parseCandidatePoolAction({
      ...raw,
      operation: 'select_finalist',
      status: 'finalist_selected',
      selected_candidate_ids: [EVALUATION_CANDIDATE_ID],
      finalist_candidate_id: EVALUATION_CANDIDATE_ID,
    })).toMatchObject({ status: 'finalist_selected', finalistCandidateId: EVALUATION_CANDIDATE_ID })
    expect(parseCandidatePoolAction({
      ...raw,
      operation: 'select_finalist',
    })).toMatchObject({ status: 'closed', selectedCandidateIds: [] })
  })

  it('strictly parses development actions, private work, settlements, and public finalist evidence', () => {
    expect(parseEvaluationAction(developmentActionResult())).toMatchObject({
      operation: 'evaluate_finalist',
      evaluationScope: 'development',
      evaluationProfile: 'dev-v1',
      development: { repeatCount: 3, sampleCount: 2 },
    })
    expect(parseDevelopmentWork(developmentWork()).calls).toHaveLength(6)
    expect(parseEvaluationSettlement(developmentSettlementResult())).toMatchObject({
      evaluationScope: 'development',
      finalistDecision: { decision: 'eligible', gateBand: 'mid' },
    })

    const decisionHash = '7'.repeat(64)
    const causalRef = `artifact:sha256:${'5'.repeat(64)}`
    const reportRef = `artifact:sha256:${decisionHash}`
    const parsed = parseObservation(observeResult({
      candidate_pool: {
        episodes: [{
          episode_id: EPISODE_ID,
          hypothesis_id: 'hypothesis-1',
          status: 'finalist_selected',
          candidate_limit: 2,
          candidate_ids: [EVALUATION_CANDIDATE_ID],
          selected_candidate_id: EVALUATION_CANDIDATE_ID,
          created_revision: 4,
        }],
        rankings: [{
          action_id: `candidate-pool-action-${'8'.repeat(64)}`,
          operation: 'select_finalist',
          episode_id: EPISODE_ID,
          status: 'finalist_selected',
          selected_candidate_ids: [EVALUATION_CANDIDATE_ID],
          finalist_candidate_id: EVALUATION_CANDIDATE_ID,
          report_ref: `artifact:sha256:${'8'.repeat(64)}`,
          report_sha256: '8'.repeat(64),
          committed_revision: 16,
        }],
      },
      causal_ledger: [{
        evaluation_run_id: EVALUATION_RUN_ID,
        candidate_id: EVALUATION_CANDIDATE_ID,
        hypothesis_id: 'hypothesis-1',
        hypothesis_outcome: 'supported',
        aligned_sample_count: 2,
        outcome_counts: {
          fixed_badcase: 1, new_regression: 0, persistent_failure: 0, retained_correct: 1, unstable: 0,
        },
        cluster_outcomes: [{ cluster_id: 'cluster-model-suffix', outcome_counts: { fixed_badcase: 1 } }],
        reflection: {
          schema_version: 1,
          prioritized_failing_clusters: [{
            cluster_id: 'cluster-model-suffix',
            unresolved_count: 1,
            new_regression_count: 0,
            persistent_failure_count: 1,
            unstable_count: 0,
          }],
          unclustered_failure_count: 0,
          parse_failure_count: 0, candidate_hard_validity_bps: 10_000,
          delta_combined_score_bps: { overall: 500, target: 1_000, guard: 0 },
          transition_counts: { fixed_badcase: 1, new_regression: 0, persistent_failure: 0 },
        },
        evidence_ref: causalRef,
        committed_revision: 15,
      }],
      finalist_decisions: [{
        evaluation_run_id: EVALUATION_RUN_ID,
        candidate_id: EVALUATION_CANDIDATE_ID,
        episode_id: EPISODE_ID,
        decision: 'eligible',
        reason_code: 'FINALIST_THRESHOLDS_MET',
        gate_band: 'mid',
        reason_codes: [],
        decision_hash: decisionHash,
        report_ref: reportRef,
        committed_revision: 18,
      }],
    }))
    expect(parsed.causalLedger[0]?.hypothesisOutcome).toBe('supported')
    expect(parsed.causalLedger[0]?.reflection.deltaCombinedScoreBps.target).toBe(1_000)
    expect(parsed.causalLedger[0]?.reflection.prioritizedFailingClusters).toEqual([{
      clusterId: 'cluster-model-suffix',
      unresolvedCount: 1,
      newRegressionCount: 0,
      persistentFailureCount: 1,
      unstableCount: 0,
    }])
    expect(parsed.finalistDecisions[0]?.gateBand).toBe('mid')

    expect(() => parseEvaluationAction(selectionActionResult('prepared', {
      selection: { ...(selectionActionResult().selection as object), repeat_count: 2 },
    }))).toThrow()
    expect(() => parseSelectionWork(selectionWork({
      selection_manifest: {
        ...(selectionWork().selection_manifest as object),
        repeat_count: 2,
      },
    }))).toThrow()
    expect(() => parseEvaluationAction(developmentActionResult('prepared', {
      development: { ...(developmentActionResult().development as object), repeat_count: 2 },
    }))).toThrow()
    expect(() => parseEvaluationAction(developmentActionResult('prepared', {
      development: {
        ...(developmentActionResult().development as object),
        evaluator_temperature: 2.1,
      },
    }))).toThrow()
    expect(() => parseEvaluationAction(evaluationActionResult('prepared', {
      development: developmentActionResult().development,
    }))).toThrow()
    expect(() => parseDevelopmentWork(developmentWork({ private_samples: ['leak'] }))).toThrow()
    expect(() => parseEvaluationSettlement(developmentSettlementResult({ causal_evidence_ref: causalRef }))).toThrow()
    expect(() => parseObservation(observeResult({
      finalist_decisions: [{
        evaluation_run_id: EVALUATION_RUN_ID,
        candidate_id: EVALUATION_CANDIDATE_ID,
        episode_id: EPISODE_ID,
        decision: 'eligible',
        reason_code: 'FINALIST_THRESHOLDS_MET',
        gate_band: 'mid',
        reason_codes: [],
        decision_hash: decisionHash,
        report_ref: `artifact:sha256:${'9'.repeat(64)}`,
        committed_revision: 18,
      }],
    }))).toThrow()
  })

  it('keeps protected metrics out of settlement and rejects inconsistent worker decisions', () => {
    const protectedSettlement = evaluationSettlementResult('completed', {
      evaluation_scope: 'protected',
      evaluation_profile: 'protected-v1',
      metrics: undefined,
      evidence_ref: undefined,
      gate_decision: {
        decision: 'pass',
        reason_code: 'PROTECTED_THRESHOLDS_MET',
        decision_hash: '4'.repeat(64),
        repeat_count: 3,
        promoted: true,
      },
      completion_certificate: {
        schema_version: 1,
        certificate_id: `completion-certificate-${'a'.repeat(64)}`,
        certificate_sha256: 'a'.repeat(64),
        study_id: 'segmentation-v1',
        study_revision: 7,
        terminal_state: 'completed',
        outcome: 'promoted',
        candidate_id: EVALUATION_CANDIDATE_ID,
        evaluation_run_id: EVALUATION_RUN_ID,
        goal_id: 'goal-test',
        goal_objective_sha256: 'b'.repeat(64),
        metrics_summary_sha256: 'c'.repeat(64),
        protected_decision_sha256: '4'.repeat(64),
        budget_audit_sha256: 'd'.repeat(64),
        artifact_manifest_sha256: 'e'.repeat(64),
      },
      budgets: [
        { name: 'gate_requests', committed: 1, released: 0, remaining: 3 },
        { name: 'model_calls', committed: 6, released: 0, remaining: 14 },
        { name: 'protected_runs', committed: 1, released: 0, remaining: 3 },
      ],
    })
    expect(parseEvaluationSettlement(protectedSettlement)).not.toHaveProperty('metrics')
    expect(() => parseEvaluationSettlement({
      ...protectedSettlement,
      gate_decision: { ...(protectedSettlement.gate_decision as object), repeat_count: 2 },
    })).toThrow()
    expect(() => parseEvaluationSettlement({
      ...protectedSettlement,
      metrics: { private_metric: 1 },
    })).toThrow()
    expect(() => parseEvaluationWorkerResult({
      ...evaluationWorkerResult(),
      evaluation_profile: 'protected-v1',
      gate_decision: {
        decision: 'pass',
        reason_code: 'PROTECTED_THRESHOLDS_MET',
        decision_hash: '4'.repeat(64),
        repeat_count: 2,
        promoted: false,
      },
    })).toThrow()
  })

  it('covers strict protocol lifecycle branches and private-work coordinate guards', () => {
    const withEvaluator = (value: Record<string, unknown>, key: 'screen' | 'selection' | 'development') => ({
      ...value,
      [key]: {
        ...(value[key] as Record<string, unknown>),
        ...evaluatorProtocolMetadata({ temperature: 0.2, reasoningEffort: 'off' }),
      },
    })
    expect(parseEvaluationAction(withEvaluator(modelScreenActionResult(), 'screen'))).toMatchObject({
      screen: { evaluatorTemperature: 0.2, evaluatorReasoningEffort: 'off' },
    })
    expect(parseEvaluationAction(modelScreenActionResult()).screen).not.toHaveProperty('evaluatorTemperature')
    expect(parseEvaluationAction(withEvaluator(selectionActionResult(), 'selection'))).toMatchObject({
      selection: { evaluatorTemperature: 0.2, evaluatorReasoningEffort: 'off' },
    })
    expect(parseEvaluationAction(withEvaluator(developmentActionResult(), 'development'))).toMatchObject({
      development: { evaluatorTemperature: 0.2, evaluatorReasoningEffort: 'off' },
    })
    expect(parseEvaluationAction(protectedActionResult({
      protected: {
        ...(protectedActionResult().protected as Record<string, unknown>),
        ...evaluatorProtocolMetadata({ temperature: 0.2, reasoningEffort: 'off' }),
      },
    }))).toMatchObject({
      protected: { evaluatorTemperature: 0.2, evaluatorReasoningEffort: 'off' },
    })
    expect(parseEvaluationAction(protectedActionResult()).protected).not.toHaveProperty('evaluatorTemperature')

    for (const invalid of [
      modelScreenActionResult({ screen: undefined }),
      selectionActionResult('prepared', { selection: undefined }),
      developmentActionResult('prepared', { development: undefined }),
      protectedActionResult({ protected: undefined }),
    ]) expect(() => parseEvaluationAction(invalid)).toThrow()

    const extraCall = {
      call_id: `evaluation-call-${'9'.repeat(64)}`,
      arm: 'baseline',
      repeat_index: 1,
    }
    expect(() => parseSelectionWork(selectionWork({
      calls: [...selectionWork().calls as unknown[], extraCall],
    }))).toThrow()
    for (const parse of [parseDevelopmentWork, parseProtectedWork] as const) {
      const source = parse === parseDevelopmentWork ? developmentWork() : protectedWork()
      expect(() => parse({
        ...source,
        calls: [{ ...extraCall, repeat_index: 4 }],
      })).toThrow()
      expect(() => parse({
        ...source,
        calls: [...source.calls as unknown[], extraCall],
      })).toThrow()
    }
  })

  it('parses every directive route and enforces CandidatePool observation lifecycle', () => {
    const directiveBase = {
      schema_version: 1,
      action_id: `directive-action-${'1'.repeat(64)}`,
      directive_id: `directive-${'2'.repeat(64)}`,
      study_id: 'segmentation-v1',
      episode_id: EPISODE_ID,
      hypothesis_id: 'hypothesis-1',
      evidence_refs: [`artifact:sha256:${'3'.repeat(64)}`],
      controller_lease_id: `controller-lease-${'c'.repeat(64)}`,
      controller_lease_generation: 1,
      previous_revision: 18,
      new_revision: 19,
    }
    for (const route of [
      { operation: 'continue', target_cluster_ids: ['cluster-1'], next_action: 'open_episode', study_state: 'exploring' },
      { operation: 'reframe_hypothesis', target_cluster_ids: ['cluster-1'], next_action: 'revise_hypothesis', study_state: 'exploring' },
      { operation: 'switch_domain', target_cluster_ids: ['cluster-1'], next_action: 'propose_hypothesis', study_state: 'exploring' },
      {
        operation: 'mark_exhausted', target_cluster_ids: [], next_action: 'stop', study_state: 'exhausted',
        completion_certificate: exhaustionCertificateResult(`directive-${'2'.repeat(64)}`, 19),
      },
    ] as const) expect(parseDirectiveAction({ ...directiveBase, ...route }).operation).toBe(route.operation)
    expect(parseDirectiveAction({
      ...directiveBase,
      operation: 'mark_exhausted',
      target_cluster_ids: [],
      next_action: 'stop',
      study_state: 'exhausted',
      completion_certificate: exhaustionCertificateResult(`directive-${'2'.repeat(64)}`, 19),
    }).completionCertificate).toMatchObject({ insufficientBudgetNames: ['candidates'] })
    for (const route of [
      { operation: 'mark_exhausted', target_cluster_ids: ['cluster-1'], next_action: 'stop' },
      { operation: 'mark_exhausted', target_cluster_ids: [], next_action: 'open_episode' },
      { operation: 'continue', target_cluster_ids: [], next_action: 'open_episode' },
      { operation: 'continue', target_cluster_ids: ['cluster-1'], next_action: 'revise_hypothesis' },
      { operation: 'reframe_hypothesis', target_cluster_ids: ['cluster-1'], next_action: 'open_episode' },
      { operation: 'switch_domain', target_cluster_ids: ['cluster-1'], next_action: 'open_episode' },
    ]) expect(() => parseObservation(observeResult({
      directives: [{ ...observationDirectiveBase, ...route }],
    }))).toThrow()

    const candidateA = EVALUATION_CANDIDATE_ID
    const candidateB = `candidate-${'e'.repeat(64)}`
    const episode = {
      episode_id: EPISODE_ID,
      hypothesis_id: 'hypothesis-1',
      status: 'open',
      candidate_limit: 2,
      candidate_ids: [candidateA],
      created_revision: 4,
    }
    const observationDirectiveBase = {
      directive_id: `directive-${'4'.repeat(64)}`,
      episode_id: EPISODE_ID,
      hypothesis_id: 'hypothesis-1',
      evidence_refs: [`artifact:sha256:${'5'.repeat(64)}`],
      committed_revision: 19,
    }
    const valid = parseObservation(observeResult({
      candidate_pool: {
        episodes: [{ ...episode, status: 'closed', closed_revision: 18 }],
        rankings: [
          {
            action_id: `candidate-pool-action-${'6'.repeat(64)}`,
            operation: 'select_candidates', episode_id: EPISODE_ID, status: 'closed',
            selected_candidate_ids: [], report_ref: `artifact:sha256:${'6'.repeat(64)}`,
            report_sha256: '6'.repeat(64), committed_revision: 12,
          },
          {
            action_id: `candidate-pool-action-${'7'.repeat(64)}`,
            operation: 'select_finalist', episode_id: EPISODE_ID, status: 'finalist_selected',
            selected_candidate_ids: [candidateA, candidateB], finalist_candidate_id: candidateA,
            report_ref: `artifact:sha256:${'7'.repeat(64)}`,
            report_sha256: '7'.repeat(64), committed_revision: 16,
          },
          {
            action_id: `candidate-pool-action-${'8'.repeat(64)}`,
            operation: 'select_finalist', episode_id: EPISODE_ID, status: 'closed',
            selected_candidate_ids: [], report_ref: `artifact:sha256:${'8'.repeat(64)}`,
            report_sha256: '8'.repeat(64), committed_revision: 17,
          },
        ],
      },
      directives: [
        { ...observationDirectiveBase, operation: 'continue', target_cluster_ids: ['cluster-1'], next_action: 'open_episode' },
        { ...observationDirectiveBase, directive_id: `directive-${'5'.repeat(64)}`, operation: 'reframe_hypothesis', target_cluster_ids: ['cluster-1'], next_action: 'revise_hypothesis' },
        { ...observationDirectiveBase, directive_id: `directive-${'6'.repeat(64)}`, operation: 'switch_domain', target_cluster_ids: ['cluster-1'], next_action: 'propose_hypothesis' },
      ],
    }))
    expect(valid.candidatePool.episodes[0]?.closedRevision).toBe(18)
    expect(valid.directives).toHaveLength(3)

    for (const episodes of [
      [episode, episode],
      [{ ...episode, candidate_ids: [candidateA, candidateB, `candidate-${'d'.repeat(64)}`] }],
      [{ ...episode, selected_candidate_id: candidateA }],
      [{ ...episode, status: 'finalist_selected' }],
      [{ ...episode, status: 'closed' }],
    ]) expect(() => parseObservation(observeResult({
      candidate_pool: { episodes, rankings: [] },
    }))).toThrow()
  })

  it('enforces completion Certificate ownership and terminal Evaluation reason semantics', () => {
    const decisionHash = '4'.repeat(64)
    const promotion = {
      candidate_id: EVALUATION_CANDIDATE_ID,
      evaluation_run_id: EVALUATION_RUN_ID,
      prompt: { sha256: '5'.repeat(64), artifact_ref: `artifact:sha256:${'5'.repeat(64)}` },
      protected_decision_hash: decisionHash,
      promoted_revision: 22,
    }
    const certificate = completionCertificateResult('goal-test', '6'.repeat(64), {
      study_revision: 22,
      protected_decision_sha256: decisionHash,
    })
    expect(parseObservation(observeResult({
      state: 'completed', revision: 22, promotion, completion_certificate: certificate,
    })).completionCertificate).not.toBeNull()
    expect(() => parseObservation(observeResult({ state: 'completed' }))).toThrow()
    expect(() => parseObservation(observeResult({ completion_certificate: certificate }))).toThrow()
    expect(() => parseObservation(observeResult({
      state: 'completed', revision: 22, promotion,
      completion_certificate: { ...certificate, candidate_id: `candidate-${'0'.repeat(64)}` },
    }))).toThrow()

    const exhaustionDirective = {
      directive_id: `directive-${'2'.repeat(64)}`,
      operation: 'mark_exhausted',
      episode_id: EPISODE_ID,
      hypothesis_id: 'hypothesis-1',
      target_cluster_ids: [],
      evidence_refs: [`artifact:sha256:${'3'.repeat(64)}`],
      next_action: 'stop',
      committed_revision: 19,
    }
    const exhaustionCertificate = exhaustionCertificateResult(exhaustionDirective.directive_id, 19)
    expect(parseObservation(observeResult({
      state: 'exhausted', revision: 19, directives: [exhaustionDirective],
      completion_certificate: exhaustionCertificate,
    })).completionCertificate).toMatchObject({
      outcome: 'exhausted',
      insufficientBudgetNames: ['candidates'],
    })
    expect(() => parseObservation(observeResult({
      state: 'exhausted', revision: 19, directives: [exhaustionDirective],
      completion_certificate: exhaustionCertificateResult(exhaustionDirective.directive_id, 19, {
        insufficient_budget_names: [' '],
      }),
    }))).toThrow()
    for (const invalid of [
      { state: 'exhausted', revision: 19, directives: [exhaustionDirective] },
      {
        state: 'exhausted', revision: 19, promotion,
        directives: [exhaustionDirective], completion_certificate: exhaustionCertificate,
      },
      {
        state: 'exhausted', revision: 19, directives: [exhaustionDirective],
        completion_certificate: { ...exhaustionCertificate, study_id: 'other-study' },
      },
      {
        state: 'exhausted', revision: 19, directives: [exhaustionDirective],
        completion_certificate: { ...exhaustionCertificate, study_revision: 18 },
      },
      {
        state: 'exhausted', revision: 19, directives: [], completion_certificate: exhaustionCertificate,
      },
      {
        state: 'exhausted', revision: 19,
        directives: [{
          ...exhaustionDirective,
          operation: 'continue', target_cluster_ids: ['cluster-1'], next_action: 'open_episode',
        }],
        completion_certificate: exhaustionCertificate,
      },
      {
        state: 'exhausted', revision: 19, directives: [exhaustionDirective],
        completion_certificate: { ...exhaustionCertificate, episode_id: `episode-${'9'.repeat(64)}` },
      },
      {
        state: 'exhausted', revision: 19, directives: [exhaustionDirective],
        completion_certificate: { ...exhaustionCertificate, hypothesis_id: 'hypothesis-other' },
      },
    ]) expect(() => parseObservation(observeResult(invalid))).toThrow()

    const failedEvaluation = {
      evaluation_run_id: EVALUATION_RUN_ID,
      candidate_id: EVALUATION_CANDIDATE_ID,
      evaluation_scope: 'screen',
      evaluation_profile: 'static-v1',
      status: 'failed', attempt: 1, reason_code: 'WORKER_FAILED',
      budgets: [{ name: 'episodes', amount: 1, committed: 0, released: 1, reserved: 0, status: 'released' }],
    }
    expect(parseObservation(observeResult({ evaluations: [failedEvaluation] })).evaluations[0]?.reasonCode)
      .toBe('WORKER_FAILED')
    expect(() => parseObservation(observeResult({
      evaluations: [{ ...failedEvaluation, status: 'prepared', reason_code: undefined }],
    }))).not.toThrow()

    const vetoSettlement = evaluationSettlementResult('completed', {
      evaluation_scope: 'protected', evaluation_profile: 'protected-v1',
      metrics: undefined, evidence_ref: undefined,
      gate_decision: {
        decision: 'veto', reason_code: 'PROTECTED_TARGET_LCB_TOO_LOW',
        decision_hash: decisionHash, repeat_count: 3, promoted: false,
      },
      completion_certificate: undefined,
      budgets: [
        { name: 'gate_requests', committed: 1, released: 0, remaining: 3 },
        { name: 'model_calls', committed: 6, released: 0, remaining: 8 },
        { name: 'protected_runs', committed: 1, released: 0, remaining: 3 },
      ],
    })
    expect(parseEvaluationSettlement(vetoSettlement).gateDecision?.decision).toBe('veto')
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

    const episodeCase = await setup()
    episodeCase.subprocess.scripts.push(success(episodeActionResult({ candidate_limit: 2 })))
    await expect(episodeCase.ctx.promptOptimization.commitExperiment(
      episodeCase.agent,
      openEpisodeRequest(),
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

    const evaluatorCase = await setup({}, { evaluator: { temperature: 0.2 } })
    evaluatorCase.subprocess.scripts.push(success(selectionActionResult('prepared', {
      selection: {
        ...(selectionActionResult().selection as Record<string, unknown>),
        ...evaluatorProtocolMetadata({ temperature: 0.3 }),
      },
    })))
    await expect(evaluatorCase.ctx.promptOptimization.commitExperiment(
      evaluatorCase.agent,
      selectionRequest(),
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

    const episodeResult = episodeActionResult()
    subprocess.scripts.push(success(episodeResult), success(episodeResult))
    const episodeNotifications: unknown[] = []
    ctx.on('prompt-optimization/episode-committed', (action) => { episodeNotifications.push(action) })
    const firstEpisode = await ctx.promptOptimization.commitExperiment(agent, openEpisodeRequest())
    const replayedEpisode = await ctx.promptOptimization.commitExperiment(agent, openEpisodeRequest())
    expect(replayedEpisode).toEqual(firstEpisode)
    expect(episodeNotifications).toEqual([firstEpisode])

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

  it('serializes continuation directives, validates request identity, and emits once', async () => {
    const { ctx, subprocess, agent } = await setup()
    const result = directiveActionResult()
    subprocess.scripts.push(success(result), success(result), success({ ...result, episode_id: `episode-${'9'.repeat(64)}` }))
    const events: unknown[] = []
    ctx.on('prompt-optimization/directive-committed', (action) => { events.push(action) })
    const request = directiveRequest()
    const first = await ctx.promptOptimization.commitDirective(agent, request)
    const replayed = await ctx.promptOptimization.commitDirective(agent, request)
    expect(replayed).toEqual(first)
    expect(events).toEqual([first])
    const stdin = subprocess.spawns[1]!.stdio.stdin
    if (typeof stdin === 'string') throw new Error('expected batch stdin')
    expect(JSON.parse(stdin.data)).toMatchObject({
      method: 'directive',
      params: {
        study_id: 'segmentation-v1',
        expected_revision: 18,
        operation: 'continue',
        episode_id: EPISODE_ID,
        target_cluster_ids: ['cluster-model-suffix'],
        evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
      },
    })
    await expect(ctx.promptOptimization.commitDirective(agent, request))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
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
        episode_id: EPISODE_ID,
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

  it('freezes an adapter-default reasoning effort for Screen, Selection, and Gate requests', async () => {
    const screen = await setup()
    screen.selectionAdapter.defaultReasoningEffort = true
    screen.subprocess.scripts.push(success(modelScreenActionResult({
      status: 'completed',
      screen: { ...(modelScreenActionResult().screen as object), ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) },
    })))
    await expect(screen.ctx.promptOptimization.commitExperiment(screen.agent, modelScreenRequest()))
      .resolves.toMatchObject({ status: 'completed', screen: { evaluatorReasoningEffort: 'off' } })

    const selection = await setup()
    selection.selectionAdapter.defaultReasoningEffort = true
    selection.subprocess.scripts.push(success(selectionActionResult('completed', {
      selection: { ...(selectionActionResult().selection as object), ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) },
    })))
    await expect(selection.ctx.promptOptimization.commitExperiment(selection.agent, selectionRequest()))
      .resolves.toMatchObject({ status: 'completed', selection: { evaluatorReasoningEffort: 'off' } })

    const gate = await setup()
    gate.selectionAdapter.defaultReasoningEffort = true
    gate.subprocess.scripts.push(success(protectedActionResult({
      status: 'completed',
      protected: { ...(protectedActionResult().protected as object), ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) },
    })))
    await expect(gate.ctx.promptOptimization.requestGate(gate.agent, gateRequest()))
      .resolves.toMatchObject({ status: 'completed', protected: { evaluatorReasoningEffort: 'off' } })
  })

  it('reuses only a matching live Harness Job for a replayed running Evaluation', async () => {
    const live = await setup()
    const liveDone = Promise.withResolvers<{ status: 'killed' }>()
    const jobId = live.ctx.jobs.start({
      kind: 'prompt-optimization-evaluation',
      label: `segmentation-v1: ${EVALUATION_CANDIDATE_ID} (${EVALUATION_RUN_ID}, attempt 1)`,
      owner: live.agent,
      run: () => ({ cancel: () => { liveDone.resolve({ status: 'killed' }) }, done: liveDone.promise }),
    })
    live.subprocess.scripts.push(success(evaluationActionResult('running', { job_id: jobId })))
    await expect(live.ctx.promptOptimization.commitExperiment(live.agent, screenRequest()))
      .resolves.toMatchObject({ status: 'running', jobId })
    expect(live.agent.session.events.filter(event => event.type === 'prompt-optimization/evaluation-job'))
      .toHaveLength(1)
    live.ctx.jobs.kill(jobId, live.agent)
    await live.ctx.jobs.wait(jobId, 1_000, live.agent)

    for (const jobState of ['missing', 'wrong-label', 'completed'] as const) {
      const test = await setup()
      let returnedJobId = EVALUATION_JOB_ID
      if (jobState !== 'missing') {
        const pending = Promise.withResolvers<{ status: 'killed' }>()
        const created = test.ctx.jobs.start({
          kind: 'prompt-optimization-evaluation',
          label: jobState === 'wrong-label' ? 'wrong' : `segmentation-v1: ${EVALUATION_CANDIDATE_ID} (${EVALUATION_RUN_ID}, attempt 1)`,
          owner: test.agent,
          run: () => ({
            cancel: () => { pending.resolve({ status: 'killed' }) },
            done: jobState === 'completed' ? Promise.resolve({ status: 'completed' }) : pending.promise,
          }),
        })
        returnedJobId = created
        if (jobState === 'completed') await test.ctx.jobs.wait(created, 1_000, test.agent)
      }
      test.subprocess.scripts.push(success(evaluationActionResult('running', { job_id: returnedJobId })))
      await expect(test.ctx.promptOptimization.commitExperiment(test.agent, screenRequest()))
        .rejects.toMatchObject({ code: 'EVALUATION_RECOVERY_REQUIRED' })
      if (jobState === 'wrong-label') {
        test.ctx.jobs.kill(JobId(returnedJobId), test.agent)
        await test.ctx.jobs.wait(JobId(returnedJobId), 1_000, test.agent)
      }
    }

    const terminal = await setup()
    terminal.subprocess.scripts.push(success(evaluationActionResult('completed')))
    await expect(terminal.ctx.promptOptimization.commitExperiment(terminal.agent, screenRequest()))
      .resolves.toMatchObject({ status: 'completed' })
  })

  it('cancels a bound Evaluation when publication fails and rejects conflicting Job events', async () => {
    const listenerCase = await setup()
    listenerCase.subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      success(evaluationSettlementResult('killed')),
    )
    const failure = new Error('evaluation listener failed')
    listenerCase.ctx.on('prompt-optimization/evaluation-started', () => { throw failure })
    await expect(listenerCase.ctx.promptOptimization.commitExperiment(listenerCase.agent, screenRequest()))
      .rejects.toBe(failure)
    const listenerJob = listenerCase.ctx.jobs.list(listenerCase.agent)[0]
    if (listenerJob === undefined) throw new Error('expected failed-publication Job')
    await expect(listenerCase.ctx.jobs.wait(listenerJob.id, 1_000, listenerCase.agent))
      .resolves.toMatchObject({ status: 'killed', detail: 'CANCELLED_BY_OWNER' })

    const conflictCase = await setup()
    const goal = conflictCase.ctx.goals.get(conflictCase.agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    conflictCase.agent.session.append('prompt-optimization/evaluation-job', {
      version: 1, actionId: EvaluationActionId(EVALUATION_ACTION_ID), studyId: StudyId('segmentation-v1'),
      evaluationRunId: EvaluationRunId(EVALUATION_RUN_ID), candidateId: CandidateId(EVALUATION_CANDIDATE_ID),
      attempt: 1, jobId: JobId('prompt-optimization-evaluation-99'), harnessSessionId: conflictCase.agent.session.id,
      goalId: goal.id, previousRevision: 5, newRevision: 6,
    })
    conflictCase.subprocess.scripts.push(
      success(evaluationActionResult()), success(evaluationActionResult('running')),
      success(evaluationSettlementResult('killed')),
    )
    await expect(conflictCase.ctx.promptOptimization.commitExperiment(conflictCase.agent, screenRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it.each([
    {
      name: 'settles the prepared reservation after bind rejection',
      tail: [success(evaluationSettlementResult('failed', { reason_code: 'JOB_BIND_FAILED' }))],
      methods: ['experiment', 'evaluation_bind', 'evaluation_settle'],
      detail: 'JOB_BIND_FAILED',
    },
    {
      name: 'falls back to abandon when bound settlement rejects',
      tail: [failure('EVALUATION_RESULT_INVALID'), success(evaluationSettlementResult('failed', { reason_code: 'JOB_BIND_FAILED' }))],
      methods: ['experiment', 'evaluation_bind', 'evaluation_settle', 'evaluation_abandon'],
      detail: 'JOB_BIND_FAILED',
    },
    {
      name: 'requires recovery when both release paths reject',
      tail: [failure('EVALUATION_RESULT_INVALID'), failure('EVALUATION_RESULT_INVALID')],
      methods: ['experiment', 'evaluation_bind', 'evaluation_settle', 'evaluation_abandon'],
      detail: 'EVALUATION_RECOVERY_REQUIRED',
    },
  ])('$name', async ({ tail, methods, detail }) => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(success(evaluationActionResult()), success({}), ...tail)
    await expect(ctx.promptOptimization.commitExperiment(agent, screenRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    const job = ctx.jobs.list(agent)[0]
    if (job === undefined) throw new Error('expected failed bind Job')
    await expect(ctx.jobs.wait(job.id, 1_000, agent)).resolves.toMatchObject({ status: 'failed', detail })
    expect(subprocess.spawns.slice(1).map(rpcMethod)).toEqual(methods)
  })

  it('contains malformed terminal settlements and settlement listener failures inside the Job', async () => {
    const malformed = await setup()
    malformed.subprocess.scripts.push(
      success(evaluationActionResult()), success(evaluationActionResult('running')),
      success(evaluationWorkerResult()), success({}),
    )
    const malformedAction = await malformed.ctx.promptOptimization.commitExperiment(malformed.agent, screenRequest())
    if (malformedAction.operation !== 'screen_candidate' || malformedAction.jobId === undefined) throw new Error('expected Job')
    await expect(malformed.ctx.jobs.wait(malformedAction.jobId, 1_000, malformed.agent))
      .resolves.toMatchObject({ status: 'failed', detail: 'EVALUATION_RECOVERY_REQUIRED' })

    const listener = await setup()
    listener.ctx.on('prompt-optimization/evaluation-settled', () => { throw new Error('settlement listener failed') })
    listener.subprocess.scripts.push(
      success(evaluationActionResult()), success(evaluationActionResult('running')),
      success(evaluationWorkerResult()), success(evaluationSettlementResult('completed')),
    )
    const listenerAction = await listener.ctx.promptOptimization.commitExperiment(listener.agent, screenRequest())
    if (listenerAction.operation !== 'screen_candidate' || listenerAction.jobId === undefined) throw new Error('expected Job')
    await expect(listener.ctx.jobs.wait(listenerAction.jobId, 1_000, listener.agent))
      .resolves.toMatchObject({ status: 'completed', detail: 'revision 7' })
  })

  it('deduplicates concurrent launches and abandons a prepared action cancelled before dispatch', async () => {
    const concurrent = await setup()
    const goal = concurrent.ctx.goals.get(concurrent.agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const service = concurrent.ctx.promptOptimization as unknown as {
      ensureEvaluationJob(...args: unknown[]): Promise<unknown>
    }
    const action = parseEvaluationAction(evaluationActionResult())
    const controller = {
      harness_session_id: concurrent.agent.session.id, goal_id: goal.id, goal_phase: goal.phase,
    }
    concurrent.subprocess.scripts.push(
      success(evaluationActionResult('running')), success(evaluationWorkerResult()),
      success(evaluationSettlementResult('completed')),
    )
    const first = service.ensureEvaluationJob(concurrent.agent, action, controller, undefined)
    const second = service.ensureEvaluationJob(concurrent.agent, action, controller, undefined)
    expect(second).toBe(first)
    await expect(first).resolves.toMatchObject({ status: 'running' })
    const launchedJob = concurrent.ctx.jobs.list(concurrent.agent)[0]
    if (launchedJob === undefined) throw new Error('expected deduplicated Job')
    await concurrent.ctx.jobs.wait(launchedJob.id, 1_000, concurrent.agent)

    const cancelled = await setup()
    const cancelledGoal = cancelled.ctx.goals.get(cancelled.agent)
    if (cancelledGoal === undefined) throw new Error('expected active test Goal')
    const cancelledService = cancelled.ctx.promptOptimization as unknown as {
      ensureEvaluationJob(...args: unknown[]): Promise<unknown>
    }
    const signal = new AbortController()
    signal.abort('cancel before dispatch')
    cancelled.subprocess.scripts.push(success(evaluationSettlementResult('failed', {
      reason_code: 'CANCELLED_BEFORE_DISPATCH',
    })))
    await expect(cancelledService.ensureEvaluationJob(cancelled.agent, action, {
      harness_session_id: cancelled.agent.session.id, goal_id: cancelledGoal.id, goal_phase: cancelledGoal.phase,
    }, signal.signal)).rejects.toMatchObject({ code: 'CANCELLED' })
    expect(cancelled.subprocess.spawns.slice(1).map(rpcMethod)).toEqual(['evaluation_abandon'])
  })

  it('deduplicates settlement publication after a listener retry', async () => {
    const { ctx } = await setup()
    const service = ctx.promptOptimization as unknown as {
      announceEvaluationSettlement(value: ReturnType<typeof parseEvaluationSettlement>): void
    }
    const settlement = parseEvaluationSettlement(evaluationSettlementResult('completed'))
    const observed: unknown[] = []
    ctx.on('prompt-optimization/evaluation-settled', (value) => { observed.push(value) })
    service.announceEvaluationSettlement(settlement)
    service.announceEvaluationSettlement(settlement)
    expect(observed).toEqual([settlement])
  })

  it('rejects duplicate Evaluation Job events and ignores unrelated recorded runs during recovery lookup', async () => {
    const { ctx, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const action = parseEvaluationAction(evaluationActionResult('running'))
    const event = {
      version: 1 as const, actionId: action.actionId, studyId: action.studyId,
      evaluationRunId: action.evaluationRunId, candidateId: action.candidateId, attempt: action.attempt,
      jobId: action.jobId!, harnessSessionId: agent.session.id, goalId: goal.id,
      previousRevision: action.previousRevision, newRevision: action.newRevision,
    }
    agent.session.append('prompt-optimization/evaluation-job', event)
    const service = ctx.promptOptimization as unknown as {
      recordEvaluationJob(...args: unknown[]): void
      hasRecordedEvaluationJob(...args: unknown[]): boolean
    }
    expect(() => {
      service.recordEvaluationJob(agent, action, {
        harness_session_id: agent.session.id, goal_id: goal.id, goal_phase: goal.phase,
      })
    }).not.toThrow()
    agent.session.append('prompt-optimization/evaluation-job', event)
    expect(() => {
      service.recordEvaluationJob(agent, action, {
        harness_session_id: agent.session.id, goal_id: goal.id, goal_phase: goal.phase,
      })
    }).toThrow(/conflicts/)
    expect(service.hasRecordedEvaluationJob(agent, 'different-study', EVALUATION_RUN_ID)).toBe(false)
  })

  it('accepts a text block completed without deltas', async () => {
    const { ctx, subprocess, agent, selectionAdapter } = await setup()
    const output = '{"outputs":[]}'
    const call = { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 }
    selectionAdapter.scripts.push([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'text', text: output } },
      { type: 'finish', reason: { kind: 'stop' } },
    ], textSelectionScript('丙/丁'))
    subprocess.scripts.push(
      success(selectionActionResult()), success(selectionActionResult('running')),
      success(selectionWork({ calls: [call] })),
      success({
        schema_version: 1, study_id: 'segmentation-v1', evaluation_run_id: EVALUATION_RUN_ID,
        call_id: call.call_id, output_sha256: createHash('sha256').update(onlineCallOutput(output)).digest('hex'), recorded: true,
      }),
      success(selectionWorkerResult()), success(selectionSettlementResult('completed')),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) throw new Error('expected Selection Job')
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({ status: 'completed' })
  })

  it('reconstructs every paired-work scope with optional evaluator metadata', async () => {
    const cases = [
      {
        action: modelScreenActionResult({
          screen: { ...(modelScreenActionResult().screen as object), ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) },
        }),
        work: modelScreenWork({ ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) }),
        worker: { ...evaluationWorkerResult(), evaluation_profile: 'opt-train-screen-v1' },
      },
      {
        action: selectionActionResult('prepared', {
          selection: { ...(selectionActionResult().selection as object), ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) },
        }),
        work: selectionWork({ calls: [], ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) }),
        worker: selectionWorkerResult(),
      },
      {
        action: developmentActionResult('prepared', {
          development: { ...(developmentActionResult().development as object), ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) },
        }),
        work: developmentWork({ calls: [], ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) }),
        worker: { ...selectionWorkerResult(), evaluation_profile: 'dev-v1' },
      },
      {
        action: protectedActionResult({
          protected: { ...(protectedActionResult().protected as object), ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) },
        }),
        work: protectedWork({ calls: [], ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) }),
        worker: {
          ...evaluationWorkerResult(), evaluation_profile: 'protected-v1',
          gate_decision: {
            decision: 'veto', reason_code: 'PROTECTED_TARGET_LCB_TOO_LOW',
            decision_hash: '4'.repeat(64), repeat_count: 3, promoted: false,
          },
        },
      },
    ]
    for (const item of cases) {
      const test = await setup()
      const service = test.ctx.promptOptimization as unknown as {
        runPairedEvaluation(...args: unknown[]): Promise<unknown>
      }
      test.subprocess.scripts.push(success(item.work), success(item.worker))
      await expect(service.runPairedEvaluation(
        test.agent, parseEvaluationAction(item.action), JobId(EVALUATION_JOB_ID), new AbortController().signal,
      )).resolves.toMatchObject({ evaluation_profile: (item.worker as { evaluation_profile: string }).evaluation_profile })
    }
  })

  it('forwards frozen reasoning effort during a paired evaluator call', async () => {
    const { ctx, subprocess, agent, selectionAdapter } = await setup()
    const service = ctx.promptOptimization as unknown as {
      runPairedEvaluation(...args: unknown[]): Promise<unknown>
    }
    const call = { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 }
    const output = '{"outputs":[]}'
    selectionAdapter.scripts.push(textSelectionScript(output), textSelectionScript('丙/丁'))
    subprocess.scripts.push(
      success(selectionWork({ calls: [call], ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) })),
      success({
        schema_version: 1, study_id: 'segmentation-v1', evaluation_run_id: EVALUATION_RUN_ID,
        call_id: call.call_id, output_sha256: createHash('sha256').update(onlineCallOutput(output)).digest('hex'), recorded: true,
      }),
      success(selectionWorkerResult()),
    )
    const action = parseEvaluationAction(selectionActionResult('prepared', {
      selection: { ...(selectionActionResult().selection as object), ...evaluatorProtocolMetadata({ reasoningEffort: 'off' }) },
    }))
    await service.runPairedEvaluation(agent, action, JobId(EVALUATION_JOB_ID), new AbortController().signal)
    expect(selectionAdapter.requests[0]?.reasoningEffort).toBe('off')
    expect(agent.session.events.find(event => event.type === 'prompt-optimization/evaluation-llm-request')?.data)
      .toMatchObject({ evaluatorReasoningEffort: 'off' })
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
    expect(ctx.jobs.kill(started.jobId, agent)).toBe('requested')
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'killed', detail: 'CANCELLED_BY_OWNER',
    })
    const methods = subprocess.spawns.slice(1).map(rpcMethod)
    expect(methods).toEqual(['experiment', 'evaluation_bind', 'evaluation_execute', 'evaluation_settle'])
  })

  it('settles cancellation observed immediately after a worker response as killed', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      {
        ...success(evaluationWorkerResult()),
        onRead: () => {
          const job = ctx.jobs.list(agent)[0]
          if (job !== undefined) ctx.jobs.kill(job.id, agent, 'cancel after worker response')
        },
      },
      success(evaluationSettlementResult('killed')),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, screenRequest())
    if (started.operation !== 'screen_candidate' || started.jobId === undefined) throw new Error('expected Evaluation Job')
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent))
      .resolves.toMatchObject({ status: 'killed', detail: 'CANCELLED_BY_OWNER' })
  })

  it('settles a timeout observed immediately after a worker response as failed', async () => {
    const { ctx, subprocess, agent } = await setup()
    subprocess.scripts.push(
      success(evaluationActionResult()),
      success(evaluationActionResult('running')),
      {
        ...success(evaluationWorkerResult()),
        onRead: () => {
          const job = ctx.jobs.list(agent)[0]
          if (job !== undefined) {
            const jobs = ctx.jobs as unknown as {
              kill(id: JobId, owner: Agent, reason: unknown): unknown
            }
            jobs.kill(job.id, agent, new TimeoutReason('PROMPT_OPTIMIZATION_EVALUATION_TIMEOUT', 1))
          }
        },
      },
      success(evaluationSettlementResult('failed', { reason_code: 'WORKER_TIMEOUT' })),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, screenRequest())
    if (started.operation !== 'screen_candidate' || started.jobId === undefined) throw new Error('expected Evaluation Job')
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent))
      .resolves.toMatchObject({ status: 'failed', detail: 'WORKER_TIMEOUT' })
  })

  it('preserves stable evaluator failure codes while hiding transport details', async () => {
    const { ctx, subprocess, agent } = await setup()
    vi.spyOn(ctx.promptOptimizationEvaluators, 'execute').mockRejectedValueOnce(
      new PromptOptimizationError('private transport detail', 'EVALUATOR_RESULT_DOWNLOAD_FAILED'),
    )
    subprocess.scripts.push(
      success(selectionActionResult()),
      success(selectionActionResult('running')),
      success(selectionWork({ calls: [{
        call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1,
      }] })),
      success(selectionSettlementResult('failed', { reason_code: 'EVALUATOR_RESULT_DOWNLOAD_FAILED' })),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) {
      throw new Error('expected running Selection Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: 'EVALUATOR_RESULT_DOWNLOAD_FAILED',
    })
    const settlement = subprocess.spawns.at(-1)!.stdio.stdin
    if (typeof settlement === 'string') throw new Error('expected batch stdin')
    expect(JSON.parse(settlement.data)).toMatchObject({
      method: 'evaluation_settle',
      params: { outcome: 'failed', reason_code: 'EVALUATOR_RESULT_DOWNLOAD_FAILED' },
    })
    expect(JSON.stringify(ctx.jobs.read(started.jobId, agent))).not.toContain('private transport detail')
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
        calls: [{ call_id: selectionCallId('baseline', 4), arm: 'baseline', repeat_index: 4 }],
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
    selectionAdapter.scripts.push(textSelectionScript(output), textSelectionScript('丙/丁'))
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
          { name: 'model_calls', committed: 1, released: 5, remaining: 19 },
          { name: 'selection_samples', committed: 2, released: 10, remaining: 98 },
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
    expect(selectionAdapter.requests).toHaveLength(2)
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
    selectionAdapter.scripts.push(textSelectionScript(output), textSelectionScript('丙/丁'))
    subprocess.scripts.push(
      success(selectionActionResult()),
      success(selectionActionResult('running')),
      success(selectionWork({ calls: [call] })),
      success({
        schema_version: 1,
        study_id: 'segmentation-v1',
        evaluation_run_id: EVALUATION_RUN_ID,
        call_id: call.call_id,
        output_sha256: createHash('sha256').update(onlineCallOutput(output), 'utf8').digest('hex'),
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

  it('freezes deployment-owned evaluator temperature through dispatch and reconstruction', async () => {
    const { ctx, subprocess, agent, selectionAdapter } = await setup({}, { evaluator: { temperature: 0.2 } })
    const output = '{"outputs":[]}'
    const call = { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 }
    const metadata = {
      ...(selectionActionResult().selection as Record<string, unknown>),
      ...evaluatorProtocolMetadata({ temperature: 0.2 }),
    }
    selectionAdapter.scripts.push(textSelectionScript(output), textSelectionScript('丙/丁'))
    subprocess.scripts.push(
      success(selectionActionResult('prepared', { selection: metadata })),
      success(selectionActionResult('running', { selection: metadata })),
      success(selectionWork({ calls: [call], ...evaluatorProtocolMetadata({ temperature: 0.2 }) })),
      success({
        schema_version: 1,
        study_id: 'segmentation-v1',
        evaluation_run_id: EVALUATION_RUN_ID,
        call_id: call.call_id,
        output_sha256: createHash('sha256').update(onlineCallOutput(output), 'utf8').digest('hex'),
        recorded: true,
      }),
      success(selectionWorkerResult()),
      success(selectionSettlementResult('completed')),
    )

    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) {
      throw new Error('expected running Selection Evaluation Job')
    }
    expect(started.selection?.evaluatorTemperature).toBe(0.2)
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'completed', detail: 'revision 9',
    })
    expect(selectionAdapter.requests[0]?.temperature).toBe(0.2)
    const event = agent.session.events.find(
      item => item.type === 'prompt-optimization/evaluation-llm-request',
    )
    expect(event?.data).toMatchObject({ evaluatorTemperature: 0.2 })

    const experimentSpawn = subprocess.spawns.find(spawn => rpcMethod(spawn) === 'experiment')
    const stdin = experimentSpawn?.stdio.stdin
    if (stdin === undefined || typeof stdin === 'string') throw new Error('expected experiment stdin')
    expect(JSON.parse(stdin.data)).toMatchObject({ params: { evaluator_temperature: 0.2 } })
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
      success(selectionSettlementResult('failed', { reason_code: 'EVALUATOR_RESULT_INVALID' })),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) {
      throw new Error('expected running Selection Evaluation Job')
    }
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent)).resolves.toMatchObject({
      status: 'failed', detail: 'EVALUATOR_RESULT_INVALID',
    })
    expect(selectionAdapter.requests).toHaveLength(1)
    expect(subprocess.spawns.slice(1).map(rpcMethod)).toEqual([
      'experiment', 'evaluation_bind', 'evaluation_work', 'evaluation_settle',
    ])
  })

  it.each([
    ['a non-text block start', [
      { type: 'block-start', index: 0, blockType: 'reasoning' },
      { type: 'finish', reason: { kind: 'stop' } },
    ] satisfies StreamChunk[], 'EVALUATOR_RESULT_INVALID'],
    ['a non-text block end', [
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'reasoning', text: 'private' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ] satisfies StreamChunk[], 'EVALUATOR_RESULT_INVALID'],
    ['an empty response', [{ type: 'finish', reason: { kind: 'stop' } }] satisfies StreamChunk[], 'EVALUATOR_RESULT_INVALID'],
    ['a provider error finish', [{
      type: 'finish', reason: { kind: 'error', failure: { message: 'provider failed', code: 'SERVER' } },
    }] satisfies StreamChunk[], 'EVALUATOR_REQUEST_FAILED'],
    ['an aborted finish', [{
      type: 'finish', reason: { kind: 'aborted', failure: { message: 'provider aborted', code: 'ABORTED' } },
    }] satisfies StreamChunk[], 'EVALUATOR_REQUEST_FAILED'],
    ['a max-token finish', [{ type: 'finish', reason: { kind: 'max-tokens' } }] satisfies StreamChunk[], 'EVALUATOR_RESULT_INVALID'],
    ['a tool-calls finish', [{ type: 'finish', reason: { kind: 'tool-calls' } }] satisfies StreamChunk[], 'EVALUATOR_RESULT_INVALID'],
  ] as const)('settles Selection as failed for %s', async (_name, script, reasonCode) => {
    const { ctx, subprocess, agent, selectionAdapter } = await setup()
    const call = { call_id: selectionCallId('baseline', 1), arm: 'baseline', repeat_index: 1 }
    selectionAdapter.scripts.push(script)
    subprocess.scripts.push(
      success(selectionActionResult()), success(selectionActionResult('running')),
      success(selectionWork({ calls: [call] })),
      success(selectionSettlementResult('failed', { reason_code: reasonCode })),
    )
    const started = await ctx.promptOptimization.commitExperiment(agent, selectionRequest())
    if (started.operation !== 'evaluate_candidate' || started.jobId === undefined) throw new Error('expected Selection Job')
    await expect(ctx.jobs.wait(started.jobId, 1_000, agent))
      .resolves.toMatchObject({ status: 'failed', detail: reasonCode })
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


  it('lists, previews, and commits Workspace datasets without logging source identities', async () => {
    const { ctx, subprocess, agent } = await setup({ seedFile: '/template.json' })
    provideDatasetWorkspace(ctx, agent)
    const sourceResult = {
      sources: [
        {
          handle_id: DATASET_SOURCE_HANDLES.optTrain,
          relative_path: 'data/opt_train.jsonl',
          size_bytes: 128,
          stat_fingerprint: 'a'.repeat(64),
        },
      ],
      truncated: false,
    }
    const actionResult = {
      schema_version: 1,
      action_id: `dataset-import-action-${'7'.repeat(64)}`,
      study_id: 'imported-study',
      revision: 1,
      workspace_id: DATASET_WORKSPACE_ID,
      sample_counts: { opt_train: 3, opt_val: 3, dev: 3, protected: 3 },
      source_fingerprint: DATASET_FINGERPRINT,
    }
    subprocess.scripts.push(
      success(sourceResult),
      success(datasetPreviewResult()),
      success(actionResult),
      success(actionResult),
    )
    const importedEvents: unknown[] = []
    ctx.on('prompt-optimization/datasets-imported', (payload) => { importedEvents.push(payload.action) })

    const listed = await ctx.promptOptimization.listDatasetSources(agent, {
      workspaceId: DATASET_WORKSPACE_ID,
      query: 'opt_',
    })
    const preview = await ctx.promptOptimization.previewDatasetImport(agent, {
      studyId: StudyId('imported-study'),
      workspaceId: DATASET_WORKSPACE_ID,
      sources: DATASET_SOURCE_HANDLES,
    })
    const request = {
      studyId: StudyId('imported-study'),
      workspaceId: DATASET_WORKSPACE_ID,
      previewId: preview.previewId,
      sourceFingerprint: preview.sourceFingerprint,
      idempotencyKey: 'dataset-import-1',
    }
    const committed = await ctx.promptOptimization.commitDatasetImport(agent, request)
    const replayed = await ctx.promptOptimization.commitDatasetImport(agent, request)

    expect(listed.sources[0]).toMatchObject({ relativePath: 'data/opt_train.jsonl' })
    expect(preview.valid).toBe(true)
    expect(replayed).toEqual(committed)
    expect(importedEvents).toEqual([committed])
    const events = agent.session.events.filter(event => event.type === 'prompt-optimization/datasets-imported')
    expect(events).toHaveLength(1)
    expect(events[0]?.data).not.toHaveProperty('sourceFingerprint')
    expect(JSON.stringify(events)).not.toContain('data/opt_train.jsonl')

    const calls = subprocess.spawns.slice(-4).map((spec) => {
      const stdin = spec.stdio.stdin
      if (typeof stdin === 'string') throw new Error('expected batch stdin')
      return JSON.parse(stdin.data) as { method: string; params: Record<string, unknown> }
    })
    expect(calls.map(call => call.method)).toEqual([
      'dataset_sources', 'dataset_import_preview', 'dataset_import_commit', 'dataset_import_commit',
    ])
    expect(calls[0]?.params).toMatchObject({
      workspace_root: '/workspace',
      workspace_id: DATASET_WORKSPACE_ID,
      harness_session_id: agent.session.id,
      query: 'opt_',
    })
    expect(calls[1]?.params).toMatchObject({
      template_file: '/template.json',
      source_handle_ids: {
        opt_train: DATASET_SOURCE_HANDLES.optTrain,
        opt_val: DATASET_SOURCE_HANDLES.optVal,
        dev: DATASET_SOURCE_HANDLES.dev,
        protected: DATASET_SOURCE_HANDLES.protected,
      },
    })
  })

  it('strictly parses redacted dataset source and preview diagnostics', () => {
    const source = {
      handle_id: DATASET_SOURCE_HANDLES.optTrain,
      relative_path: 'data/opt_train.jsonl',
      size_bytes: 128,
      stat_fingerprint: 'a'.repeat(64),
    }
    expect(() => parseDatasetSourceList({
      sources: [source, { ...source, relative_path: 'data/opt_val.jsonl' }],
      truncated: false,
    })).toThrow()
    expect(() => parseDatasetSourceList({
      sources: [{ ...source, relative_path: '/private/opt_train.jsonl' }],
      truncated: false,
    })).toThrow()

    const parsed = parseDatasetImportPreview(datasetPreviewResult({
      valid: false,
      overlaps: [{
        left_split: 'dev',
        right_split: 'protected',
        count: 1,
        input_set_sha256: '9'.repeat(64),
      }],
      budget_shortfalls: [{
        name: 'selection_samples',
        required: 18,
        available: 10,
        shortfall: 8,
      }],
    }))
    expect(parsed.overlaps).toEqual([{
      leftSplit: 'dev',
      rightSplit: 'protected',
      count: 1,
      inputSetSha256: '9'.repeat(64),
    }])
    expect(parsed.budgetShortfalls).toEqual([{
      name: 'selection_samples',
      required: 18,
      available: 10,
      shortfall: 8,
    }])
    expect(() => parseDatasetImportPreview(datasetPreviewResult({
      valid: false,
      budget_shortfalls: [{
        name: 'selection_samples',
        required: 18,
        available: 10,
        shortfall: 7,
      }],
    }))).toThrow()
  })

  it('rejects dataset access without the exact Workspace ownership and template', async () => {
    const missingRegistry = await setup({ seedFile: '/template.json' })
    await expect(missingRegistry.ctx.promptOptimization.listDatasetSources(missingRegistry.agent, {
      workspaceId: DATASET_WORKSPACE_ID,
      query: '',
    })).rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' })
    expect(missingRegistry.subprocess.spawns).toHaveLength(2)

    const wrongOwner = await setup({ seedFile: '/template.json' })
    provideDatasetWorkspace(wrongOwner.ctx, wrongOwner.agent, [])
    await expect(wrongOwner.ctx.promptOptimization.listDatasetSources(wrongOwner.agent, {
      workspaceId: DATASET_WORKSPACE_ID,
      query: '',
    })).rejects.toMatchObject({ code: 'DATASET_SOURCE_OUTSIDE_WORKSPACE' })
    expect(wrongOwner.subprocess.spawns).toHaveLength(2)

    const missingTemplate = await setup()
    provideDatasetWorkspace(missingTemplate.ctx, missingTemplate.agent)
    await expect(missingTemplate.ctx.promptOptimization.previewDatasetImport(missingTemplate.agent, {
      studyId: StudyId('imported-study'),
      workspaceId: DATASET_WORKSPACE_ID,
      sources: DATASET_SOURCE_HANDLES,
    })).rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' })
    expect(missingTemplate.subprocess.spawns).toHaveLength(1)
  })

  it('rejects malformed dataset responses and honors caller cancellation', async () => {
    const malformed = await setup({ seedFile: '/template.json' })
    provideDatasetWorkspace(malformed.ctx, malformed.agent)
    malformed.subprocess.scripts.push(success({
      sources: [{
        handle_id: DATASET_SOURCE_HANDLES.optTrain,
        relative_path: '../protected.jsonl',
        size_bytes: 1,
        stat_fingerprint: 'a'.repeat(64),
      }],
      truncated: false,
    }))
    await expect(malformed.ctx.promptOptimization.listDatasetSources(malformed.agent, {
      workspaceId: DATASET_WORKSPACE_ID,
      query: '',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })

    const cancelled = await setup({ seedFile: '/template.json' })
    provideDatasetWorkspace(cancelled.ctx, cancelled.agent)
    cancelled.subprocess.scripts.push({ kind: 'wait-for-abort' })
    const controller = new AbortController()
    const pending = cancelled.ctx.promptOptimization.listDatasetSources(cancelled.agent, {
      workspaceId: DATASET_WORKSPACE_ID,
      query: '',
      signal: controller.signal,
    })
    controller.abort('cancel dataset listing')
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it('rejects malformed dataset preview and commit payloads', async () => {
    const test = await setup({ seedFile: '/template.json' })
    provideDatasetWorkspace(test.ctx, test.agent)
    test.subprocess.scripts.push(success({}), success({}))
    await expect(test.ctx.promptOptimization.previewDatasetImport(test.agent, {
      studyId: StudyId('imported-study'), workspaceId: DATASET_WORKSPACE_ID,
      sources: DATASET_SOURCE_HANDLES,
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(test.ctx.promptOptimization.commitDatasetImport(test.agent, {
      studyId: StudyId('imported-study'), workspaceId: DATASET_WORKSPACE_ID,
      previewId: DATASET_PREVIEW_ID, sourceFingerprint: DATASET_FINGERPRINT,
      idempotencyKey: 'dataset-malformed-action',
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('rejects duplicate dataset import Session Events and stale dataset Agents', async () => {
    const test = await setup({ seedFile: '/template.json' })
    provideDatasetWorkspace(test.ctx, test.agent)
    const actionResult = {
      schema_version: 1,
      action_id: `dataset-import-action-${'7'.repeat(64)}`,
      study_id: 'imported-study', revision: 1, workspace_id: DATASET_WORKSPACE_ID,
      sample_counts: { opt_train: 3, opt_val: 3, dev: 3, protected: 3 },
      source_fingerprint: DATASET_FINGERPRINT,
    }
    test.subprocess.scripts.push(success(actionResult), success(actionResult))
    const request = {
      studyId: StudyId('imported-study'), workspaceId: DATASET_WORKSPACE_ID,
      previewId: DATASET_PREVIEW_ID, sourceFingerprint: DATASET_FINGERPRINT,
      idempotencyKey: 'dataset-duplicate-event',
    }
    const committed = await test.ctx.promptOptimization.commitDatasetImport(test.agent, request)
    const event = test.agent.session.events.find(candidate => candidate.type === 'prompt-optimization/datasets-imported')
    if (event?.type !== 'prompt-optimization/datasets-imported') throw new Error('expected dataset import event')
    test.agent.session.append('prompt-optimization/datasets-imported', event.data)
    await expect(test.ctx.promptOptimization.commitDatasetImport(test.agent, request))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    expect(committed.studyId).toBe('imported-study')

    const staleAgent = { ...test.agent } as Agent
    await expect(test.ctx.promptOptimization.listDatasetSources(staleAgent, {
      workspaceId: DATASET_WORKSPACE_ID, query: '',
    })).rejects.toMatchObject({ code: 'CONTROLLER_AGENT_NOT_LIVE' })
  })

  it('rejects evaluator identities that cannot reconstruct an online route', async () => {
    const test = await setup()
    vi.spyOn(test.ctx.promptOptimizationEvaluators, 'prepare').mockResolvedValue({
      backendId: 'online_evaluator', evidenceGrade: 'authoritative', executionMode: 'online',
      executionIdentity: { route: 'missing-required-fields' },
    } as never)
    await expect(test.ctx.promptOptimization.commitExperiment(test.agent, selectionRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('forwards optional caller cancellation to evaluator preparation for Selection and Gate', async () => {
    const selection = await setup()
    const selectionSignal = new AbortController().signal
    const selectionPrepare = vi.spyOn(selection.ctx.promptOptimizationEvaluators, 'prepare')
    selection.subprocess.scripts.push(success(selectionActionResult('completed')))
    await selection.ctx.promptOptimization.commitExperiment(selection.agent, {
      ...selectionRequest(), signal: selectionSignal,
    })
    expect(selectionPrepare).toHaveBeenCalledWith('authoritative', selection.agent, expect.objectContaining({
      evaluationScope: 'selection', signal: selectionSignal,
    }))

    const gate = await setup()
    const gateSignal = new AbortController().signal
    const gatePrepare = vi.spyOn(gate.ctx.promptOptimizationEvaluators, 'prepare')
    gate.subprocess.scripts.push(success(protectedActionResult({ status: 'completed' })))
    await gate.ctx.promptOptimization.requestGate(gate.agent, { ...gateRequest(), signal: gateSignal })
    expect(gatePrepare).toHaveBeenCalledWith('authoritative', gate.agent, expect.objectContaining({
      evaluationScope: 'protected', signal: gateSignal,
    }))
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

    for (const code of ['EXHAUSTION_NOT_PROVEN', 'EXHAUSTION_REQUIRED'] as const) {
      const exhaustion = await setup()
      exhaustion.subprocess.scripts.push(failure(code, 'exhaustion decision', {
        study_id: 'segmentation-v1',
        reason_codes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
        insufficient_budget_names: ['model_calls'],
      }))
      await expect(exhaustion.ctx.promptOptimization.observe(exhaustion.agent, {
        studyId: StudyId('segmentation-v1'),
      })).rejects.toMatchObject({
        code,
        details: {
          study_id: 'segmentation-v1',
          reason_codes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
          insufficient_budget_names: ['model_calls'],
        },
      })
    }

    const unknown = await setup()
    unknown.subprocess.scripts.push(failure('PRIVATE_KERNEL_ERROR', 'must not escape'))
    await expect(unknown.ctx.promptOptimization.observe(unknown.agent, { studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE', message: 'prompt optimization backend failed' })
  })

  it('binds Goal completion authorization to the exact live Goal objective', async () => {
    const { ctx, subprocess, agent } = await setup()
    const goal = ctx.goals.get(agent)
    if (goal === undefined) throw new Error('expected active test Goal')
    const objectiveSha256 = createHash('sha256').update(goal.objective, 'utf8').digest('hex')
    subprocess.scripts.push(success(completionCertificateResult(goal.id, objectiveSha256)))
    const signal = new AbortController().signal
    const certificate = await ctx.promptOptimization.authorizeGoalCompletion(agent, {
      goalId: goal.id,
      goalRevision: goal.revision,
      signal,
    })
    expect(certificate).toMatchObject({
      goalId: goal.id,
      goalObjectiveSha256: objectiveSha256,
      studyRevision: 20,
    })
    const stdin = subprocess.spawns.at(-1)!.stdio.stdin
    if (typeof stdin === 'string') throw new Error('expected batch stdin')
    const request = JSON.parse(stdin.data) as { method: string; params: Record<string, unknown> }
    expect(request).toMatchObject({
      method: 'goal_completion_authorization',
      params: {
        harness_session_id: agent.session.id,
        goal_id: goal.id,
        goal_phase: 'active',
        goal_objective_sha256: objectiveSha256,
      },
    })
    expect(request.params).not.toHaveProperty('study_id')
    expect(request.params).not.toHaveProperty('certificate_id')

    const edited = ctx.goals.edit(agent, goal, { objective: 'A changed optimization objective.' })
    await expect(ctx.promptOptimization.authorizeGoalCompletion(agent, {
      goalId: goal.id,
      goalRevision: goal.revision,
    })).rejects.toMatchObject({ code: 'INVALID_CONTROLLER_CONTEXT' })

    subprocess.scripts.push(success(completionCertificateResult(goal.id, objectiveSha256)))
    await expect(ctx.promptOptimization.authorizeGoalCompletion(agent, {
      goalId: edited.id,
      goalRevision: edited.revision,
    })).rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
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
    expect(construct({ graceMs: 0 })).toThrow(/graceMs is outside/)
    expect(construct({ graceMs: Number.POSITIVE_INFINITY })).toThrow(/graceMs is outside/)
    expect(construct({ graceMs: MAX_TIMER_DELAY_MS + 1 })).toThrow(/graceMs is outside/)
    expect(construct({ evaluationTimeoutMs: 0 })).toThrow(/evaluationTimeoutMs is outside/)
    expect(construct({ evaluationTimeoutMs: MAX_TIMER_DELAY_MS + 1 })).toThrow(/evaluationTimeoutMs is outside/)
  })
})
