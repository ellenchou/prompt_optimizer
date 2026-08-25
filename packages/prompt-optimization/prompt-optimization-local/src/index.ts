/**
 * Local Prompt Optimization provider over the repository-owned Python kernel.
 * @module @deepseek-ai/dsh-prompt-optimization-local
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GoalId, GoalPhase } from '@deepseek-ai/dsh-goal/types'
import { JobId, type JobOutcome } from '@deepseek-ai/dsh-jobs'
import {
  BlockAssembler,
  createUserMessage,
  deepFreeze,
  ReasoningEffortId,
  type FinishReason,
  type GenerateOptions,
  type LlmCallConfig,
} from '@deepseek-ai/dsh-llm'
import type { SessionId } from '@deepseek-ai/dsh-session'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { resolve } from 'node:path'
import {
  ArtifactRef,
  EvaluationCallId,
  PromptOptimizationError,
  PromptOptimizationService,
  type CandidateAction,
  type ControllerLeaseAction,
  type EvaluationAction,
  type EvaluateCandidateRequest,
  type EvaluationRecoveryRequest,
  type EvaluationSettlement,
  type ExperimentAction,
  type ExperimentRequest,
  type MaterializeCandidateRequest,
  type ScreenCandidateRequest,
  type ControllerLeaseRequest,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
  type PromptOptimizationErrorCode,
  type PromptOptimizationErrorDetail,
} from '@deepseek-ai/dsh-prompt-optimization'
import type { SubprocessHandle, SubprocessOutputReader } from '@deepseek-ai/dsh-subprocess'
import { deadline, MAX_TIMER_DELAY_MS, timeoutOf } from '@deepseek-ai/dsh-timeout'
import {
  parseCandidateAction, parseControllerLeaseAction, parseEvaluationAction,
  parseEvaluationSettlement, parseEvaluationWorkerResult, parseHypothesisAction, parseObservation, parseResponse,
  parseSelectionCallRecord, parseSelectionWork,
} from './protocol.ts'

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_OUTPUT_BYTES = 262_144
const DEFAULT_SELECTION_WORK_MAX_OUTPUT_BYTES = 2_097_152
const DEFAULT_SELECTION_MAX_TOKENS = 4_096
const MAX_SELECTION_OUTPUT_BYTES = 131_072
const DEFAULT_GRACE_MS = 3_000
const TIMEOUT_CODE = 'PROMPT_OPTIMIZATION_RPC_TIMEOUT'
const EVALUATION_TIMEOUT_CODE = 'PROMPT_OPTIMIZATION_EVALUATION_TIMEOUT'

declare module '@deepseek-ai/dsh-jobs' {
  interface JobKindMap {
    'prompt-optimization-evaluation': 'prompt-optimization-evaluation'
  }
}

/** Trusted deployment configuration for the local deterministic kernel. */
export interface Config {
  /** Python executable selected by the deployment, default `python3`. */
  pythonExecutable?: string
  /** Repository-owned module root containing `prompt_optimizer_kernel`. */
  kernelRoot: string
  /** SQLite study database path; resolved from the Harness process cwd. */
  databasePath: string
  /** Private content-addressed Artifact Store root; resolved from the Harness process cwd. */
  artifactRoot: string
  /** Optional trusted seed imported idempotently before the service becomes injectable. */
  seedFile?: string
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number
  /** Complete stdout and diagnostic-tail byte cap. */
  maxOutputBytes?: number
  /** Dedicated response cap for one shared Selection work payload. */
  selectionWorkMaxOutputBytes?: number
  /** Process-tree termination grace in milliseconds. */
  graceMs?: number
  /** Maximum wall time for one background Screen or Selection Evaluation worker. */
  evaluationTimeoutMs?: number
  /** Selection evaluator output cap used when the Agent has no explicit maxTokens. */
  selectionMaxTokens?: number
}

interface ResolvedConfig {
  readonly pythonExecutable: string
  readonly kernelRoot: string
  readonly databasePath: string
  readonly artifactRoot: string
  readonly seedFile?: string
  readonly timeoutMs: number
  readonly maxOutputBytes: number
  readonly selectionWorkMaxOutputBytes: number
  readonly graceMs: number
  readonly evaluationTimeoutMs: number
  readonly selectionMaxTokens: number
}

interface ControllerContextParams {
  readonly harness_session_id: SessionId
  readonly goal_id: GoalId
  readonly goal_phase: GoalPhase
}

interface RpcOptions {
  readonly detachedFromProvider?: boolean
  readonly timeoutMs?: number
  readonly timeoutCode?: string
  readonly maxOutputBytes?: number
}

type EvaluationWorkerResult = ReturnType<typeof parseEvaluationWorkerResult>
type SelectionWork = ReturnType<typeof parseSelectionWork>

/** Local Python-backed implementation of `ctx.promptOptimization`. */
export class LocalPromptOptimizationService extends PromptOptimizationService {
  static inject = ['subprocess', 'agents', 'goals', 'jobs', 'llm']

  static Config: z<Config> = z.object({
    pythonExecutable: z.string().default('python3'),
    kernelRoot: z.string().required(),
    databasePath: z.string().required(),
    artifactRoot: z.string().required(),
    seedFile: z.string(),
    timeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_TIMEOUT_MS),
    maxOutputBytes: z.number().step(1).min(1).default(DEFAULT_MAX_OUTPUT_BYTES),
    selectionWorkMaxOutputBytes: z.number().step(1).min(1).default(DEFAULT_SELECTION_WORK_MAX_OUTPUT_BYTES),
    graceMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_GRACE_MS),
    evaluationTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_TIMEOUT_MS),
    selectionMaxTokens: z.number().step(1).min(1).default(DEFAULT_SELECTION_MAX_TOKENS),
  })

  private readonly config: ResolvedConfig
  private readonly disposed = new AbortController()
  private readonly announcedControllerActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedHypothesisActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedCandidateActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedEvaluationActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedEvaluationSettlements = new Set<string>()
  private readonly evaluationLaunches = new Map<string, Promise<EvaluationAction>>()

  constructor(ctx: Context, config: Config) {
    super(ctx)
    this.config = resolveConfig(config)
    ctx.effect(() => () => { this.disposed.abort('prompt optimization provider disposed') }, 'prompt-optimization-local teardown')
  }

  /** Verify the protocol and import any trusted seed before publication. */
  protected async [Service.init](): Promise<void> {
    await this.rpc('health', {})
    if (this.config.seedFile !== undefined) {
      await this.rpc('bootstrap', { seed_file: this.config.seedFile })
    }
  }

  async observe(agent: Agent, request: ObserveRequest): Promise<Observation> {
    const controller = this.controllerContext(agent)
    const response = await this.rpc('observe', {
      study_id: request.studyId,
      ...request.expectedRevision === undefined ? {} : { expected_revision: request.expectedRevision },
      ...controller,
    }, request.signal)
    let observation: Observation
    try {
      observation = parseObservation(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid observation',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      {
        studyId: observation.studyId,
        ...request.expectedRevision === undefined ? {} : { revision: observation.revision },
      },
      {
        studyId: request.studyId,
        ...request.expectedRevision === undefined ? {} : { revision: request.expectedRevision },
      },
      'observation does not match its request',
    )
    this.ctx.emit('prompt-optimization/observed', observation)
    return observation
  }

  async commitControllerLease(
    agent: Agent,
    request: ControllerLeaseRequest,
  ): Promise<ControllerLeaseAction> {
    const controller = this.controllerContext(agent)
    const response = await this.rpc('controller_lease', {
      study_id: request.studyId,
      expected_revision: request.expectedRevision,
      idempotency_key: request.idempotencyKey,
      operation: request.operation,
      ...controller,
    }, request.signal)
    let action: ControllerLeaseAction
    try {
      action = parseControllerLeaseAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid Controller Lease action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      {
        studyId: action.studyId,
        operation: action.operation,
        previousRevision: action.previousRevision,
        harnessSessionId: action.harnessSessionId,
        goalId: action.goalId,
      },
      {
        studyId: request.studyId,
        operation: request.operation,
        previousRevision: request.expectedRevision,
        harnessSessionId: controller.harness_session_id,
        goalId: controller.goal_id,
      },
      'Controller Lease action does not match its request',
    )
    const eventData = controllerChangeEvent(action)
    const [existingEvent, ...duplicateEvents] = agent.session.events.filter(
      event => event.type === 'prompt-optimization/controller-change'
        && event.data.actionId === action.actionId,
    )
    if (existingEvent === undefined) {
      agent.session.append('prompt-optimization/controller-change', eventData)
    } else if (duplicateEvents.length > 0 || !isDeepStrictEqual(existingEvent.data, eventData)) {
      throw backendProtocolError('Controller Lease action conflicts with its existing Session Event')
    }
    this.announceOnce(this.announcedControllerActions, agent, action.actionId, () => {
      this.ctx.emit('prompt-optimization/controller-lease-committed', { agent, action })
    })
    return action
  }

  async commitHypothesis(agent: Agent, request: HypothesisRequest): Promise<HypothesisAction> {
    const controller = this.controllerContext(agent)
    const response = await this.rpc('hypothesis', hypothesisParams(request, controller), request.signal)
    let action: HypothesisAction
    try {
      action = parseHypothesisAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid hypothesis action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      {
        studyId: action.studyId,
        hypothesisId: action.hypothesisId,
        operation: action.operation,
        previousRevision: action.previousRevision,
      },
      {
        studyId: request.studyId,
        hypothesisId: request.hypothesisId,
        operation: request.operation,
        previousRevision: request.expectedRevision,
      },
      'hypothesis action does not match its request',
    )
    this.announceOnce(this.announcedHypothesisActions, agent, action.actionId, () => {
      this.ctx.emit('prompt-optimization/hypothesis-committed', action)
    })
    return action
  }

  async commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction> {
    const controller = this.controllerContext(agent)
    switch (request.operation) {
      case 'materialize_candidate':
        return this.materializeCandidate(agent, request, controller)
      case 'screen_candidate':
        return this.prepareEvaluation(agent, request, controller)
      case 'evaluate_candidate':
        return this.prepareEvaluation(agent, request, controller)
      /* v8 ignore next 2 -- ExperimentRequest is a closed discriminated union. */
      default:
        return assertNever(request)
    }
  }

  async recoverEvaluation(agent: Agent, request: EvaluationRecoveryRequest): Promise<EvaluationAction> {
    const controller = this.controllerContext(agent)
    if (this.hasRecordedEvaluationJob(agent, request.studyId, request.evaluationRunId)) {
      throw new PromptOptimizationError(
        'the current Evaluation attempt still has a process-local Harness Job',
        'EVALUATION_ALREADY_RUNNING',
      )
    }
    const response = await this.rpc('evaluation_recover', {
      study_id: request.studyId,
      expected_revision: request.expectedRevision,
      idempotency_key: request.idempotencyKey,
      evaluation_run_id: request.evaluationRunId,
      rationale: request.rationale,
      ...controller,
    }, request.signal)
    const action = this.parseEvaluationAction(response)
    assertBackendMatch(
      {
        studyId: action.studyId,
        operation: action.operation,
        evaluationRunId: action.evaluationRunId,
        previousRevision: action.previousRevision,
      },
      {
        studyId: request.studyId,
        operation: 'recover',
        evaluationRunId: request.evaluationRunId,
        previousRevision: request.expectedRevision,
      },
      'Evaluation recovery action does not match its request',
    )
    return this.ensureEvaluationJob(agent, action, controller, request.signal)
  }

  private async materializeCandidate(
    agent: Agent,
    request: MaterializeCandidateRequest,
    controller: ControllerContextParams,
  ): Promise<CandidateAction> {
    const response = await this.rpc('experiment', experimentParams(request, controller), request.signal)
    let action: CandidateAction
    try {
      action = parseCandidateAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid Candidate action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    const promptSha256 = createHash('sha256').update(request.candidatePrompt, 'utf8').digest('hex')
    assertBackendMatch(
      {
        studyId: action.studyId,
        hypothesisId: action.hypothesisId,
        operation: action.operation,
        previousRevision: action.previousRevision,
        parentCandidateIds: action.parentCandidateIds,
        promptSha256: action.promptSha256,
      },
      {
        studyId: request.studyId,
        hypothesisId: request.hypothesisId,
        operation: request.operation,
        previousRevision: request.expectedRevision,
        parentCandidateIds: request.parentCandidateIds,
        promptSha256,
      },
      'Candidate action does not match its request',
    )
    this.announceOnce(this.announcedCandidateActions, agent, action.actionId, () => {
      this.ctx.emit('prompt-optimization/candidate-committed', action)
    })
    return action
  }

  private async prepareEvaluation(
    agent: Agent,
    request: ScreenCandidateRequest | EvaluateCandidateRequest,
    controller: ControllerContextParams,
  ): Promise<EvaluationAction> {
    const evaluator = request.operation === 'evaluate_candidate'
      ? await this.selectionEvaluator(agent, request.signal)
      : undefined
    const response = await this.rpc(
      'experiment',
      experimentParams(request, controller, evaluator),
      request.signal,
    )
    const action = this.parseEvaluationAction(response)
    assertBackendMatch(
      {
        studyId: action.studyId,
        operation: action.operation,
        candidateId: action.candidateId,
        evaluationProfile: action.evaluationProfile,
        evaluationScope: action.evaluationScope,
        previousRevision: action.previousRevision,
      },
      {
        studyId: request.studyId,
        operation: request.operation,
        candidateId: request.candidateId,
        evaluationProfile: request.evaluationProfile,
        evaluationScope: request.operation === 'screen_candidate' ? 'screen' : 'selection',
        previousRevision: request.expectedRevision,
      },
      'Evaluation action does not match its request',
    )
    return this.ensureEvaluationJob(agent, action, controller, request.signal)
  }

  private async selectionEvaluator(
    agent: Agent,
    signal: AbortSignal | undefined,
  ): Promise<LlmCallConfig & { maxTokens: number }> {
    const { provider, model } = agent.options
    if (provider === undefined || provider.length === 0 || model === undefined || model.length === 0) {
      throw new PromptOptimizationError(
        'Selection Evaluation requires the Agent to have an explicit provider and model',
        'EVALUATOR_ROUTE_REQUIRED',
      )
    }
    const resolved = await this.ctx.llm.resolveCallConfig({
      provider,
      model,
      maxTokens: agent.options.maxTokens ?? this.config.selectionMaxTokens,
    }, signal)
    if (resolved.maxTokens === undefined) {
      throw new PromptOptimizationError(
        'Selection Evaluation requires a bounded evaluator output-token limit',
        'EVALUATOR_ROUTE_REQUIRED',
      )
    }
    return { ...resolved, maxTokens: resolved.maxTokens }
  }

  private parseEvaluationAction(response: unknown): EvaluationAction {
    try {
      return parseEvaluationAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid Evaluation action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
  }

  private ensureEvaluationJob(
    agent: Agent,
    action: EvaluationAction,
    controller: ControllerContextParams,
    signal: AbortSignal | undefined,
  ): Promise<EvaluationAction> {
    if (action.status !== 'prepared') {
      if (action.status === 'running' && action.jobId !== undefined) {
        try {
          const snapshot = this.ctx.jobs.get(action.jobId, agent)
          if (snapshot.kind === 'prompt-optimization-evaluation'
            && snapshot.label === evaluationJobLabel(action)
            && (snapshot.status === 'running' || snapshot.status === 'stopping')) {
            this.recordEvaluationJob(agent, action, controller)
            this.announceEvaluationAction(agent, action)
            return Promise.resolve(action)
          }
        } catch {
          // The process-local Job is absent; the durable run must use explicit recovery.
        }
        throw new PromptOptimizationError(
          'the durable Evaluation attempt has no live Harness Job; recover it explicitly',
          'EVALUATION_RECOVERY_REQUIRED',
        )
      }
      return Promise.resolve(action)
    }
    const existing = this.evaluationLaunches.get(action.actionId)
    if (existing !== undefined) return existing
    const launch = this.startEvaluationJob(agent, action, controller, signal)
    this.evaluationLaunches.set(action.actionId, launch)
    void launch.finally(() => {
      if (this.evaluationLaunches.get(action.actionId) === launch) {
        this.evaluationLaunches.delete(action.actionId)
      }
    }).catch(() => {})
    return launch
  }

  private async startEvaluationJob(
    agent: Agent,
    action: EvaluationAction,
    controller: ControllerContextParams,
    signal: AbortSignal | undefined,
  ): Promise<EvaluationAction> {
    if (signal?.aborted === true) {
      await this.abandonPreparedEvaluation(action, 'CANCELLED_BEFORE_DISPATCH')
      throw new PromptOptimizationError('prompt optimization request was cancelled', 'CANCELLED')
    }

    const jobReady = Promise.withResolvers<JobId>()
    const bound = Promise.withResolvers<EvaluationAction>()
    const published = Promise.withResolvers<void>()
    const taskController = new AbortController()
    let jobId: JobId
    try {
      jobId = this.ctx.jobs.start({
        kind: 'prompt-optimization-evaluation',
        label: evaluationJobLabel(action),
        owner: agent,
        run: () => ({
          cancel: (reason) => { taskController.abort(reason ?? 'evaluation cancelled') },
          done: this.runEvaluationAttempt(
            agent,
            action,
            controller,
            jobReady.promise,
            bound,
            published.promise,
            taskController.signal,
          ),
        }),
      })
    } catch (error: unknown) {
      await this.abandonPreparedEvaluation(action, 'JOB_START_FAILED')
      throw error
    }
    jobReady.resolve(jobId)

    let running: EvaluationAction
    try {
      running = await bound.promise
      this.recordEvaluationJob(agent, running, controller)
      this.announceEvaluationAction(agent, running)
      return running
    } catch (error: unknown) {
      taskController.abort('evaluation publication failed')
      throw error
    } finally {
      published.resolve()
    }
  }

  private async runEvaluationAttempt(
    agent: Agent,
    prepared: EvaluationAction,
    controller: ControllerContextParams,
    jobReady: Promise<JobId>,
    bound: PromiseWithResolvers<EvaluationAction>,
    published: Promise<void>,
    signal: AbortSignal,
  ): Promise<JobOutcome> {
    const jobId = await jobReady
    let running: EvaluationAction
    try {
      const response = await this.rpc('evaluation_bind', {
        study_id: prepared.studyId,
        evaluation_run_id: prepared.evaluationRunId,
        attempt: prepared.attempt,
        job_id: jobId,
        ...controller,
      }, undefined, { detachedFromProvider: true })
      running = this.parseEvaluationAction(response)
      assertBackendMatch(
        {
          actionId: running.actionId,
          studyId: running.studyId,
          evaluationRunId: running.evaluationRunId,
          attempt: running.attempt,
          status: running.status,
          jobId: running.jobId,
        },
        {
          actionId: prepared.actionId,
          studyId: prepared.studyId,
          evaluationRunId: prepared.evaluationRunId,
          attempt: prepared.attempt,
          status: 'running',
          jobId,
        },
        'bound Evaluation action does not match its prepared attempt',
      )
      bound.resolve(running)
    } catch (error: unknown) {
      bound.reject(error)
      return this.failUnpublishedEvaluation(prepared, jobId)
    }

    await published
    if (isSignalAborted(signal)) {
      return await this.settleBoundEvaluation(running, jobId, 'killed', 'CANCELLED_BY_OWNER')
    }
    using workerDeadline = deadline(signal, this.config.evaluationTimeoutMs, EVALUATION_TIMEOUT_CODE)
    try {
      const worker = running.evaluationScope === 'screen'
        ? parseEvaluationWorkerResult(await this.rpc('evaluation_execute', {
          study_id: running.studyId,
          evaluation_run_id: running.evaluationRunId,
        }, workerDeadline.signal, { detachedFromProvider: true }))
        : await this.runSelectionEvaluation(agent, running, jobId, workerDeadline.signal)
      assertBackendMatch(
        {
          studyId: worker.study_id,
          evaluationRunId: worker.evaluation_run_id,
          candidateId: worker.candidate_id,
          evaluationProfile: worker.evaluation_profile,
        },
        {
          studyId: running.studyId,
          evaluationRunId: running.evaluationRunId,
          candidateId: running.candidateId,
          evaluationProfile: running.evaluationProfile,
        },
        'Evaluation worker result does not match its attempt',
      )
      if (isSignalAborted(workerDeadline.signal)) {
        const timedOut = timeoutOf(workerDeadline.signal, EVALUATION_TIMEOUT_CODE) !== undefined
        return await this.settleBoundEvaluation(
          running,
          jobId,
          timedOut ? 'failed' : 'killed',
          timedOut ? 'WORKER_TIMEOUT' : 'CANCELLED_BY_OWNER',
        )
      }
      return await this.settleBoundEvaluation(running, jobId, 'completed', undefined, worker)
    } catch {
      const cancelled = isSignalAborted(signal)
      const timedOut = timeoutOf(workerDeadline.signal, EVALUATION_TIMEOUT_CODE) !== undefined
      const reasonCode = cancelled
        ? 'CANCELLED_BY_OWNER'
        : timedOut
          ? 'WORKER_TIMEOUT'
          : 'WORKER_FAILED'
      return await this.settleBoundEvaluation(
        running,
        jobId,
        cancelled ? 'killed' : 'failed',
        reasonCode,
      )
    }
  }

  private async runSelectionEvaluation(
    agent: Agent,
    action: EvaluationAction,
    jobId: JobId,
    signal: AbortSignal,
  ): Promise<EvaluationWorkerResult> {
    const workerParams = {
      study_id: action.studyId,
      evaluation_run_id: action.evaluationRunId,
      attempt: action.attempt,
      job_id: jobId,
    }
    const work = parseSelectionWork(await this.rpc(
      'evaluation_work',
      workerParams,
      signal,
      {
        detachedFromProvider: true,
        maxOutputBytes: this.config.selectionWorkMaxOutputBytes,
      },
    ))
    assertBackendMatch(
      {
        studyId: work.study_id,
        evaluationRunId: work.evaluation_run_id,
        candidateId: work.candidate_id,
        evaluationProfile: work.evaluation_profile,
      },
      {
        studyId: action.studyId,
        evaluationRunId: action.evaluationRunId,
        candidateId: action.candidateId,
        evaluationProfile: action.evaluationProfile,
      },
      'Selection work does not match its Evaluation attempt',
    )
    if (action.selection === undefined) {
      throw backendProtocolError('Selection action without frozen Selection identities')
    }
    assertBackendMatch(
      {
        checkpointArtifactRef: work.checkpoint_prompt.artifact_ref,
        checkpointSha256: work.checkpoint_prompt.sha256,
        candidateArtifactRef: work.candidate_prompt.artifact_ref,
        candidateSha256: work.candidate_prompt.sha256,
        manifestArtifactRef: work.selection_manifest.artifact_ref,
        manifestSha256: work.selection_manifest.sha256,
        sampleCount: work.selection_manifest.sample_count,
        repeatCount: work.selection_manifest.repeat_count,
        evaluatorProvider: work.evaluator_provider,
        evaluatorModel: work.evaluator_model,
        evaluatorMaxTokens: work.evaluator_max_tokens,
        ...work.evaluator_reasoning_effort === undefined
          ? {}
          : { evaluatorReasoningEffort: work.evaluator_reasoning_effort },
      },
      action.selection,
      'Selection work identities do not match its prepared action',
    )
    const callIds = new Set<string>()
    for (const call of work.calls) {
      const expectedCallId = selectionCallId(action.evaluationRunId, call.arm, call.repeat_index)
      if (call.call_id !== expectedCallId || callIds.has(call.call_id)) {
        throw backendProtocolError('Selection work call plan is inconsistent')
      }
      callIds.add(call.call_id)
    }
    for (const call of work.calls) {
      signal.throwIfAborted()
      const outputText = await this.runSelectionCall(agent, action, work, call, signal)
      const outputSha256 = createHash('sha256').update(outputText, 'utf8').digest('hex')
      const recorded = parseSelectionCallRecord(await this.rpc(
        'evaluation_record_call',
        {
          ...workerParams,
          call_id: call.call_id,
          output_text: outputText,
        },
        signal,
        { detachedFromProvider: true },
      ))
      assertBackendMatch(
        {
          studyId: recorded.study_id,
          evaluationRunId: recorded.evaluation_run_id,
          callId: recorded.call_id,
          outputSha256: recorded.output_sha256,
        },
        {
          studyId: action.studyId,
          evaluationRunId: action.evaluationRunId,
          callId: call.call_id,
          outputSha256,
        },
        'Selection call record does not match its work item',
      )
    }
    return parseEvaluationWorkerResult(await this.rpc(
      'evaluation_score',
      workerParams,
      signal,
      { detachedFromProvider: true },
    ))
  }

  private async runSelectionCall(
    agent: Agent,
    action: EvaluationAction,
    work: SelectionWork,
    call: SelectionWork['calls'][number],
    signal: AbortSignal,
  ): Promise<string> {
    const prompt = call.arm === 'baseline' ? work.checkpoint_prompt : work.candidate_prompt
    const proposedConfig: LlmCallConfig = {
      provider: work.evaluator_provider,
      model: work.evaluator_model,
      maxTokens: work.evaluator_max_tokens,
      ...work.evaluator_reasoning_effort === undefined
        ? {}
        : { reasoningEffort: ReasoningEffortId(work.evaluator_reasoning_effort) },
    }
    const prepared = await this.ctx.llm.prepareCall(proposedConfig, signal)
    assertBackendMatch(
      prepared.config,
      proposedConfig,
      'Selection evaluator effective config changed after preparation',
    )
    const messages = [createUserMessage({
      content: [{ type: 'text', text: work.user_prompt }],
      source: { kind: 'plugin', plugin: 'dsh-prompt-optimization-local' },
    })]
    const options: GenerateOptions = deepFreeze({
      ...prepared.config,
      messages,
      system: prompt.system_prompt,
      sessionId: agent.id,
      signal,
    })
    agent.session.append('prompt-optimization/evaluation-llm-request', {
      version: 1,
      studyId: action.studyId,
      evaluationRunId: action.evaluationRunId,
      candidateId: action.candidateId,
      attempt: action.attempt,
      callId: EvaluationCallId(call.call_id),
      arm: call.arm,
      repeatIndex: call.repeat_index,
      requestTemplate: work.request_template,
      promptArtifactRef: ArtifactRef(prompt.artifact_ref),
      selectionManifestRef: ArtifactRef(work.selection_manifest.artifact_ref),
      selectionManifestSha256: work.selection_manifest.sha256,
      evaluatorProvider: work.evaluator_provider,
      evaluatorModel: work.evaluator_model,
      evaluatorMaxTokens: work.evaluator_max_tokens,
      ...work.evaluator_reasoning_effort === undefined
        ? {}
        : { evaluatorReasoningEffort: work.evaluator_reasoning_effort },
      systemPromptSha256: createHash('sha256').update(prompt.system_prompt, 'utf8').digest('hex'),
      userPromptSha256: createHash('sha256').update(work.user_prompt, 'utf8').digest('hex'),
    })
    const assembler = new BlockAssembler()
    const blockTexts = new Map<number, string>()
    let outputBytes = 0
    for await (const chunk of prepared.stream(options)) {
      signal.throwIfAborted()
      switch (chunk.type) {
        case 'block-start':
          if (chunk.blockType !== 'text') {
            throw new Error('Prompt Optimization Selection evaluator returned non-text content')
          }
          break
        case 'text-delta': {
          const previous = blockTexts.get(chunk.index) ?? ''
          const next = previous + chunk.text
          outputBytes += Buffer.byteLength(next, 'utf8') - Buffer.byteLength(previous, 'utf8')
          blockTexts.set(chunk.index, next)
          break
        }
        case 'reasoning-delta':
        case 'tool-call-delta':
          throw new Error('Prompt Optimization Selection evaluator returned non-text content')
        case 'block-end': {
          if (chunk.block.type !== 'text') {
            throw new Error('Prompt Optimization Selection evaluator returned non-text content')
          }
          const previous = blockTexts.get(chunk.index) ?? ''
          outputBytes += Buffer.byteLength(chunk.block.text, 'utf8') - Buffer.byteLength(previous, 'utf8')
          blockTexts.set(chunk.index, chunk.block.text)
          break
        }
        case 'usage':
        case 'finish':
          break
        default:
          assertNever(chunk)
      }
      if (outputBytes > MAX_SELECTION_OUTPUT_BYTES) {
        throw new Error(`Prompt Optimization Selection evaluator output exceeded ${MAX_SELECTION_OUTPUT_BYTES} UTF-8 bytes`)
      }
      assembler.push(chunk)
    }
    signal.throwIfAborted()
    const failure = evaluationFinishError(assembler.finish)
    if (failure !== undefined) throw failure
    const blocks = assembler.blocks()
    if (blocks.some(block => block.type !== 'text')) {
      throw new Error('Prompt Optimization Selection evaluator returned non-text content')
    }
    const output = blocks
      .filter((block): block is Extract<(typeof blocks)[number], { type: 'text' }> => block.type === 'text')
      .map(block => block.text)
      .join('')
    if (output.length === 0) throw new Error('Prompt Optimization Selection evaluator returned no text')
    return output
  }

  private async failUnpublishedEvaluation(
    action: EvaluationAction,
    jobId: JobId,
  ): Promise<JobOutcome> {
    try {
      const settlement = await this.commitBoundSettlement(action, jobId, 'failed', 'JOB_BIND_FAILED')
      return evaluationJobOutcome(settlement)
    } catch {
      try {
        const settlement = await this.abandonPreparedEvaluation(action, 'JOB_BIND_FAILED')
        return evaluationJobOutcome(settlement)
      } catch (error: unknown) {
        this.ctx.logger.warn(`prompt optimization: Evaluation ${action.evaluationRunId} could not release its reservation after Job bind failure: ${String(error)}`)
        return recoveryRequiredOutcome(action)
      }
    }
  }

  private async settleBoundEvaluation(
    action: EvaluationAction,
    jobId: JobId,
    outcome: 'completed' | 'killed' | 'failed',
    reasonCode?: string,
    workerResult?: EvaluationWorkerResult,
  ): Promise<JobOutcome> {
    try {
      return evaluationJobOutcome(
        await this.commitBoundSettlement(action, jobId, outcome, reasonCode, workerResult),
      )
    } catch (error: unknown) {
      this.ctx.logger.warn(`prompt optimization: Evaluation ${action.evaluationRunId} settlement failed: ${String(error)}`)
      return recoveryRequiredOutcome(action)
    }
  }

  private async commitBoundSettlement(
    action: EvaluationAction,
    jobId: JobId,
    outcome: 'completed' | 'killed' | 'failed',
    reasonCode?: string,
    workerResult?: EvaluationWorkerResult,
  ): Promise<EvaluationSettlement> {
    const response = await this.rpc('evaluation_settle', {
      study_id: action.studyId,
      evaluation_run_id: action.evaluationRunId,
      attempt: action.attempt,
      job_id: jobId,
      outcome,
      ...reasonCode === undefined ? {} : { reason_code: reasonCode },
    }, undefined, { detachedFromProvider: true })
    const settlement = this.parseEvaluationSettlement(response)
    assertBackendMatch(
      {
        studyId: settlement.studyId,
        evaluationRunId: settlement.evaluationRunId,
        candidateId: settlement.candidateId,
        evaluationScope: settlement.evaluationScope,
        evaluationProfile: settlement.evaluationProfile,
        status: settlement.status,
        attempt: settlement.attempt,
      },
      {
        studyId: action.studyId,
        evaluationRunId: action.evaluationRunId,
        candidateId: action.candidateId,
        evaluationScope: action.evaluationScope,
        evaluationProfile: action.evaluationProfile,
        status: outcome,
        attempt: action.attempt,
      },
      'Evaluation settlement does not match its attempt',
    )
    assertEvaluationSettlementAccounting(settlement, action)
    if (outcome === 'completed') {
      if (workerResult === undefined) {
        throw new Error('completed Evaluation settlement requires its canonical worker result')
      }
      assertBackendMatch(
        {
          metrics: settlement.metrics,
          evidenceRef: settlement.evidenceRef,
        },
        {
          metrics: Object.entries(workerResult.metrics)
            .sort(([left], [right]) => left.localeCompare(right))
            .map(([name, value]) => ({ name, value })),
          evidenceRef: workerResult.evidence_artifact_ref,
        },
        'Evaluation settlement does not match its canonical worker result',
      )
    }
    this.announceEvaluationSettlement(settlement)
    return settlement
  }

  private async abandonPreparedEvaluation(
    action: EvaluationAction,
    reasonCode: string,
  ): Promise<EvaluationSettlement> {
    const response = await this.rpc('evaluation_abandon', {
      study_id: action.studyId,
      evaluation_run_id: action.evaluationRunId,
      action_id: action.actionId,
      attempt: action.attempt,
      reason_code: reasonCode,
    }, undefined, { detachedFromProvider: true })
    const settlement = this.parseEvaluationSettlement(response)
    assertBackendMatch(
      {
        studyId: settlement.studyId,
        evaluationRunId: settlement.evaluationRunId,
        candidateId: settlement.candidateId,
        evaluationProfile: settlement.evaluationProfile,
        status: settlement.status,
        attempt: settlement.attempt,
        reasonCode: settlement.reasonCode,
      },
      {
        studyId: action.studyId,
        evaluationRunId: action.evaluationRunId,
        candidateId: action.candidateId,
        evaluationProfile: action.evaluationProfile,
        status: 'failed',
        attempt: action.attempt,
        reasonCode,
      },
      'abandoned Evaluation settlement does not match its prepared attempt',
    )
    assertEvaluationSettlementAccounting(settlement, action)
    this.announceEvaluationSettlement(settlement)
    return settlement
  }

  private parseEvaluationSettlement(response: unknown): EvaluationSettlement {
    try {
      return parseEvaluationSettlement(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid Evaluation settlement',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
  }

  private recordEvaluationJob(
    agent: Agent,
    action: EvaluationAction,
    controller: ControllerContextParams,
  ): void {
    if (action.jobId === undefined) throw backendProtocolError('running Evaluation action without a Job identity')
    const data = {
      version: 1 as const,
      actionId: action.actionId,
      studyId: action.studyId,
      evaluationRunId: action.evaluationRunId,
      candidateId: action.candidateId,
      attempt: action.attempt,
      jobId: action.jobId,
      harnessSessionId: controller.harness_session_id,
      goalId: controller.goal_id,
      previousRevision: action.previousRevision,
      newRevision: action.newRevision,
    }
    const [existing, ...duplicates] = agent.session.events.filter(
      event => event.type === 'prompt-optimization/evaluation-job'
        && event.data.actionId === action.actionId,
    )
    if (existing === undefined) {
      agent.session.append('prompt-optimization/evaluation-job', data)
    } else if (duplicates.length > 0 || !isDeepStrictEqual(existing.data, data)) {
      throw backendProtocolError('Evaluation action that conflicts with its existing Session Event')
    }
  }

  private announceEvaluationAction(agent: Agent, action: EvaluationAction): void {
    this.announceOnce(this.announcedEvaluationActions, agent, action.actionId, () => {
      this.ctx.emit('prompt-optimization/evaluation-started', { agent, action })
    })
  }

  private announceEvaluationSettlement(settlement: EvaluationSettlement): void {
    if (this.announcedEvaluationSettlements.has(settlement.settlementId)) return
    this.announcedEvaluationSettlements.add(settlement.settlementId)
    try {
      this.ctx.emit('prompt-optimization/evaluation-settled', settlement)
    } catch (error: unknown) {
      this.announcedEvaluationSettlements.delete(settlement.settlementId)
      this.ctx.logger.warn(`prompt optimization: Evaluation settlement listener threw: ${String(error)}`)
    }
  }

  private hasRecordedEvaluationJob(
    agent: Agent,
    studyId: string,
    evaluationRunId: string,
  ): boolean {
    for (const event of agent.session.events.toReversed()) {
      if (event.type !== 'prompt-optimization/evaluation-job') continue
      const data = event.data
      if (data.studyId !== studyId || data.evaluationRunId !== evaluationRunId) continue
      try {
        const snapshot = this.ctx.jobs.get(data.jobId, agent)
        if (snapshot.kind === 'prompt-optimization-evaluation'
          && snapshot.label === evaluationJobLabel({
            studyId: data.studyId,
            candidateId: data.candidateId,
            evaluationRunId: data.evaluationRunId,
            attempt: data.attempt,
          })
          && (snapshot.status === 'running' || snapshot.status === 'stopping')) return true
      } catch {
        // A persisted process-local Job id is expected to disappear across Harness restarts.
      }
    }
    return false
  }

  /** Publish one action per live Agent, while allowing retry after a listener rejects it. */
  private announceOnce(
    registry: WeakMap<Agent, Set<string>>,
    agent: Agent,
    actionId: string,
    announce: () => void,
  ): void {
    let actionIds = registry.get(agent)
    if (actionIds === undefined) {
      actionIds = new Set()
      registry.set(agent, actionIds)
    }
    if (actionIds.has(actionId)) return
    actionIds.add(actionId)
    try {
      announce()
    } catch (error: unknown) {
      actionIds.delete(actionId)
      throw error
    }
  }

  /** Derive trusted controller facts from one exact live Agent and its current Goal. */
  private controllerContext(agent: Agent): ControllerContextParams {
    if (this.ctx.agents.get(agent.id) !== agent) {
      throw new PromptOptimizationError(
        'Prompt Optimization Agent is not the live registry entry',
        'CONTROLLER_AGENT_NOT_LIVE',
      )
    }
    const goal = this.ctx.goals.get(agent)
    if (goal === undefined) {
      throw new PromptOptimizationError(
        'Prompt Optimization requires a current Harness Goal',
        'CONTROLLER_GOAL_REQUIRED',
      )
    }
    return {
      harness_session_id: agent.session.id,
      goal_id: goal.id,
      goal_phase: goal.phase,
    }
  }

  private async rpc(
    method: string,
    params: Record<string, unknown>,
    signal?: AbortSignal,
    options: RpcOptions = {},
  ): Promise<unknown> {
    const parentSignal = options.detachedFromProvider === true
      ? signal
      : signal === undefined
        ? this.disposed.signal
        : AbortSignal.any([signal, this.disposed.signal])
    const timeoutCode = options.timeoutCode ?? TIMEOUT_CODE
    using d = deadline(parentSignal, options.timeoutMs ?? this.config.timeoutMs, timeoutCode)
    const request = JSON.stringify({ version: 1, method, params })
    const collect = { maxBytes: options.maxOutputBytes ?? this.config.maxOutputBytes }
    let handle: SubprocessHandle
    try {
      handle = this.ctx.subprocess.spawn({
        argv: [
          this.config.pythonExecutable,
          '-m',
          'prompt_optimizer_kernel',
          'rpc',
          '--database',
          this.config.databasePath,
          '--artifact-root',
          this.config.artifactRoot,
        ],
        cwd: this.config.kernelRoot,
        stdio: { stdin: { data: request }, stdout: collect, stderr: collect },
        graceMs: this.config.graceMs,
        signal: d.signal,
        env: {
          PYTHONPATH: this.config.kernelRoot,
          PYTHONNOUSERSITE: '1',
          PYTHONDONTWRITEBYTECODE: '1',
          PYTHONUTF8: '1',
        },
      })
      const outcome = await handle.done
      if (d.signal.aborted) {
        if (timeoutOf(d.signal, timeoutCode) !== undefined) {
          throw new PromptOptimizationError('prompt optimization backend timed out', 'BACKEND_TIMEOUT')
        }
        throw new PromptOptimizationError('prompt optimization request was cancelled', 'CANCELLED')
      }
      if (outcome.exitCode !== 0 || outcome.signal !== null) {
        throw new PromptOptimizationError('prompt optimization backend is unavailable', 'BACKEND_UNAVAILABLE')
      }
    } catch (error: unknown) {
      if (error instanceof PromptOptimizationError) throw error
      throw new PromptOptimizationError('prompt optimization backend is unavailable', 'BACKEND_UNAVAILABLE')
    }

    const stdout = readComplete(handle.collected.stdout)
    if (stdout === undefined) {
      throw new PromptOptimizationError('prompt optimization backend response exceeded its limit', 'BACKEND_PROTOCOL_ERROR')
    }
    try {
      const response = parseResponse(stdout)
      if (response.ok) return response.result
      throw kernelError(response.error.code, response.error.message, response.error.details)
    } catch (error: unknown) {
      if (error instanceof PromptOptimizationError) throw error
      throw new PromptOptimizationError('prompt optimization backend returned an invalid response', 'BACKEND_PROTOCOL_ERROR')
    }
  }
}

function backendProtocolError(subject: string): PromptOptimizationError {
  return new PromptOptimizationError(
    `prompt optimization backend returned a ${subject}`,
    'BACKEND_PROTOCOL_ERROR',
  )
}

function isSignalAborted(signal: AbortSignal): boolean {
  return signal.aborted
}

function evaluationFinishError(finish: FinishReason): Error | undefined {
  switch (finish.kind) {
    case 'stop':
      return undefined
    case 'error':
    case 'aborted': {
      const error = new Error(finish.failure.message) as Error & { code?: string }
      error.code = finish.failure.code
      return error
    }
    case 'max-tokens':
      return new Error('Prompt Optimization Selection evaluator reached its output-token limit')
    case 'tool-calls':
      return new Error('Prompt Optimization Selection evaluator unexpectedly requested a tool')
    default:
      return new Error(`Prompt Optimization Selection evaluator returned unsupported finish reason "${String((finish as { kind?: unknown }).kind)}"`)
  }
}

function assertBackendMatch(actual: unknown, expected: unknown, subject: string): void {
  if (!isDeepStrictEqual(actual, expected)) throw backendProtocolError(subject)
}

function controllerChangeEvent(action: ControllerLeaseAction) {
  return {
    version: 1 as const,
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
  }
}


function experimentParams(
  request: ExperimentRequest,
  controller: ControllerContextParams,
  evaluator?: LlmCallConfig & { readonly maxTokens: number },
): Record<string, unknown> {
  const common = {
    study_id: request.studyId,
    expected_revision: request.expectedRevision,
    idempotency_key: request.idempotencyKey,
    operation: request.operation,
    evidence_refs: request.evidenceRefs,
    rationale: request.rationale,
    ...controller,
  }
  switch (request.operation) {
    case 'materialize_candidate':
      return {
        ...common,
        hypothesis_id: request.hypothesisId,
        parent_candidate_ids: request.parentCandidateIds,
        candidate_prompt: request.candidatePrompt,
      }
    case 'screen_candidate':
      return {
        ...common,
        candidate_id: request.candidateId,
        evaluation_profile: request.evaluationProfile,
      }
    case 'evaluate_candidate':
      if (evaluator === undefined) throw new Error('Selection Evaluation requires a frozen evaluator route')
      return {
        ...common,
        candidate_id: request.candidateId,
        evaluation_profile: request.evaluationProfile,
        evaluator_provider: evaluator.provider,
        evaluator_model: evaluator.model,
        evaluator_max_tokens: evaluator.maxTokens,
        ...evaluator.reasoningEffort === undefined
          ? {}
          : { evaluator_reasoning_effort: evaluator.reasoningEffort },
      }
    /* v8 ignore next 2 -- ExperimentRequest is a closed discriminated union. */
    default:
      return assertNever(request)
  }
}

function hypothesisParams(
  request: HypothesisRequest,
  controller: ControllerContextParams,
): Record<string, unknown> {
  const common = {
    study_id: request.studyId,
    expected_revision: request.expectedRevision,
    idempotency_key: request.idempotencyKey,
    operation: request.operation,
    hypothesis_id: request.hypothesisId,
    evidence_refs: request.evidenceRefs,
    rationale: request.rationale,
    ...controller,
  }
  switch (request.operation) {
    case 'propose':
    case 'revise':
      return {
        ...common,
        statement: request.statement,
        falsification_condition: request.falsificationCondition,
        target_cluster_ids: request.targetClusterIds,
      }
    case 'retire':
      return common
    /* v8 ignore next 2 -- HypothesisRequest is a closed discriminated union. */
    default:
      return assertNever(request)
  }
}

/* v8 ignore next 3 -- only the ignored closed-union default calls this guard. */
function assertNever(value: never): never {
  throw new Error(`unsupported hypothesis request: ${String(value)}`)
}

function evaluationJobLabel(action: Pick<EvaluationAction, 'studyId' | 'candidateId' | 'evaluationRunId' | 'attempt'>): string {
  return `${action.studyId}: ${action.candidateId} (${action.evaluationRunId}, attempt ${action.attempt})`
}

function assertEvaluationSettlementAccounting(
  settlement: EvaluationSettlement,
  action: EvaluationAction,
): void {
  const expectedSettlementId = `evaluation-settlement-${createHash('sha256')
    .update(`${action.evaluationRunId}\0${action.attempt}`, 'utf8')
    .digest('hex')}`
  if (settlement.settlementId !== expectedSettlementId
    || settlement.previousRevision !== action.newRevision
    || settlement.newRevision !== action.newRevision + 1) {
    throw backendProtocolError('Evaluation settlement identity or revision does not match its attempt')
  }
  const reservations = new Map(action.budgets.map(budget => [budget.name, budget]))
  for (const budget of settlement.budgets) {
    const reservation = reservations.get(budget.name)
    if (reservation === undefined
      || budget.committed + budget.released !== reservation.reserved
      || budget.remaining !== reservation.remaining + budget.released
      || (settlement.status === 'completed'
        && (budget.committed !== reservation.reserved || budget.released !== 0))) {
      throw backendProtocolError('Evaluation settlement budget does not match its reservation')
    }
  }
}

function selectionCallId(
  evaluationRunId: EvaluationAction['evaluationRunId'],
  arm: 'baseline' | 'candidate',
  repeatIndex: number,
): string {
  return `evaluation-call-${createHash('sha256')
    .update(`${evaluationRunId}\0${arm}\0${repeatIndex}`, 'utf8')
    .digest('hex')}`
}

function recoveryRequiredOutcome(action: EvaluationAction): JobOutcome {
  return {
    status: 'failed',
    detail: 'EVALUATION_RECOVERY_REQUIRED',
    output: JSON.stringify({
      evaluation_run_id: action.evaluationRunId,
      status: 'failed',
      reason_code: 'EVALUATION_RECOVERY_REQUIRED',
    }),
  }
}

function evaluationJobOutcome(settlement: EvaluationSettlement): JobOutcome {
  return {
    status: settlement.status,
    ...settlement.status === 'completed'
      ? { detail: `revision ${settlement.newRevision}` }
      : settlement.reasonCode === undefined ? {} : { detail: settlement.reasonCode },
    output: JSON.stringify({
      evaluation_run_id: settlement.evaluationRunId,
      candidate_id: settlement.candidateId,
      status: settlement.status,
      attempt: settlement.attempt,
      ...settlement.evidenceRef === undefined ? {} : { evidence_ref: settlement.evidenceRef },
      ...settlement.reasonCode === undefined ? {} : { reason_code: settlement.reasonCode },
      previous_revision: settlement.previousRevision,
      new_revision: settlement.newRevision,
    }),
  }
}

function resolveConfig(config: Config): ResolvedConfig {
  const pythonExecutable = config.pythonExecutable ?? 'python3'
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputBytes = config.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
  const selectionWorkMaxOutputBytes = config.selectionWorkMaxOutputBytes
    ?? DEFAULT_SELECTION_WORK_MAX_OUTPUT_BYTES
  const graceMs = config.graceMs ?? DEFAULT_GRACE_MS
  const evaluationTimeoutMs = config.evaluationTimeoutMs ?? DEFAULT_TIMEOUT_MS
  const selectionMaxTokens = config.selectionMaxTokens ?? DEFAULT_SELECTION_MAX_TOKENS
  if (pythonExecutable.trim().length === 0) throw new Error('prompt-optimization-local: pythonExecutable must be non-empty')
  if (config.kernelRoot.trim().length === 0) throw new Error('prompt-optimization-local: kernelRoot must be non-empty')
  if (config.databasePath.trim().length === 0) throw new Error('prompt-optimization-local: databasePath must be non-empty')
  if (config.artifactRoot.trim().length === 0) throw new Error('prompt-optimization-local: artifactRoot must be non-empty')
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new Error('prompt-optimization-local: timeoutMs is outside the supported timer range')
  }
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes <= 0) {
    throw new Error('prompt-optimization-local: maxOutputBytes must be a positive safe integer')
  }
  if (!Number.isSafeInteger(selectionWorkMaxOutputBytes) || selectionWorkMaxOutputBytes <= 0) {
    throw new Error('prompt-optimization-local: selectionWorkMaxOutputBytes must be a positive safe integer')
  }
  if (!Number.isFinite(graceMs) || graceMs <= 0 || graceMs > MAX_TIMER_DELAY_MS) {
    throw new Error('prompt-optimization-local: graceMs is outside the supported timer range')
  }
  if (!Number.isFinite(evaluationTimeoutMs) || evaluationTimeoutMs <= 0 || evaluationTimeoutMs > MAX_TIMER_DELAY_MS) {
    throw new Error('prompt-optimization-local: evaluationTimeoutMs is outside the supported timer range')
  }
  if (!Number.isSafeInteger(selectionMaxTokens) || selectionMaxTokens <= 0) {
    throw new Error('prompt-optimization-local: selectionMaxTokens must be a positive safe integer')
  }
  return {
    pythonExecutable,
    kernelRoot: resolve(config.kernelRoot),
    databasePath: resolve(config.databasePath),
    artifactRoot: resolve(config.artifactRoot),
    ...config.seedFile === undefined ? {} : { seedFile: resolve(config.seedFile) },
    timeoutMs,
    maxOutputBytes,
    selectionWorkMaxOutputBytes,
    graceMs,
    evaluationTimeoutMs,
    selectionMaxTokens,
  }
}

function readComplete(reader: SubprocessOutputReader | undefined): string | undefined {
  if (reader === undefined) return undefined
  const output = reader.readFrom(0)
  return output.lossy ? undefined : output.text
}

function kernelError(
  code: string,
  message: string,
  details: Record<string, PromptOptimizationErrorDetail>,
): PromptOptimizationError {
  const known = new Set<PromptOptimizationErrorCode>([
    'INVALID_STUDY_ID',
    'INVALID_REVISION',
    'STUDY_NOT_FOUND',
    'STUDY_REVISION_MISMATCH',
    'INVALID_IDEMPOTENCY_KEY',
    'IDEMPOTENCY_CONFLICT',
    'INVALID_HYPOTHESIS_ID',
    'HYPOTHESIS_ALREADY_EXISTS',
    'HYPOTHESIS_NOT_FALSIFIABLE',
    'HYPOTHESIS_NOT_FOUND',
    'HYPOTHESIS_NOT_MUTABLE',
    'HYPOTHESIS_SCHEMA_INVALID',
    'CANDIDATE_SCHEMA_INVALID',
    'CANDIDATE_ALREADY_EXISTS',
    'INVALID_CANDIDATE_ID',
    'CANDIDATE_NOT_FOUND',
    'EVALUATION_SCHEMA_INVALID',
    'EVALUATION_PROFILE_INVALID',
    'INVALID_EVALUATION_RUN_ID',
    'EVALUATION_NOT_FOUND',
    'EVALUATION_ATTEMPT_STALE',
    'EVALUATION_ATTEMPT_CONFLICT',
    'EVALUATION_RESULT_INVALID',
    'EVALUATION_NOT_RECOVERABLE',
    'EVALUATION_PREREQUISITE_MISSING',
    'EVALUATION_ALREADY_EXISTS',
    'EVALUATION_OUTPUT_INVALID',
    'EVALUATION_CALL_SET_INVALID',
    'EVALUATION_CALL_SET_INCOMPLETE',
    'EVALUATION_CALL_CONFLICT',
    'SELECTION_MANIFEST_INVALID',
    'EVALUATION_ALREADY_RUNNING',
    'EVALUATION_RECOVERY_REQUIRED',
    'EVALUATOR_ROUTE_REQUIRED',
    'BUDGET_RESERVATION_INVALID',
    'INVALID_CANDIDATE_PROMPT',
    'CANDIDATE_PROMPT_TOO_LARGE',
    'FORBIDDEN_CANDIDATE_CONTENT',
    'INVALID_ARTIFACT_REF',
    'ARTIFACT_NOT_FOUND',
    'ARTIFACT_INTEGRITY_ERROR',
    'ARTIFACT_STORE_UNAVAILABLE',
    'BUDGET_COUNTER_NOT_FOUND',
    'BUDGET_EXHAUSTED',
    'ACTION_IN_PROGRESS',
    'UNKNOWN_REFERENCE',
    'FORBIDDEN_ARTIFACT_REF',
    'ACTION_NOT_ALLOWED',
    'INVALID_STATE',
    'OBSERVATION_LEAK',
    'INVALID_CONTROLLER_CONTEXT',
    'CONTROLLER_GOAL_NOT_WRITABLE',
    'CONTROLLER_LEASE_REQUIRED',
    'CONTROLLER_LEASE_HELD',
    'CONTROLLER_LEASE_NOT_FOUND',
    'CONTROLLER_LEASE_MISMATCH',
    'CONTROLLER_LEASE_OPERATION_INVALID',
  ])
  return known.has(code as PromptOptimizationErrorCode)
    ? new PromptOptimizationError(message, code as PromptOptimizationErrorCode, details)
    : new PromptOptimizationError('prompt optimization backend failed', 'BACKEND_UNAVAILABLE')
}

export default LocalPromptOptimizationService
