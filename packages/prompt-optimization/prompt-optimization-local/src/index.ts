/**
 * Local Prompt Optimization provider over the repository-owned Python kernel.
 * @module @deepseek-ai/dsh-prompt-optimization-local
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GoalId, GoalPhase } from '@deepseek-ai/dsh-goal/types'
import { JobId, type JobOutcome } from '@deepseek-ai/dsh-jobs'
import type { SessionId } from '@deepseek-ai/dsh-session'
import type {} from '@deepseek-ai/dsh-workspace'
import type { Workspace, WorkspaceId } from '@deepseek-ai/dsh-workspace/types'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import { resolve } from 'node:path'
import {
  ArtifactRef,
  EvaluationCallId,
  PromptOptimizationError,
  PromptOptimizationService,
  type CandidateAction,
  type CandidatePoolAction,
  type CandidatePoolRequest,
  type CompletionCertificate,
  type ControllerLeaseAction,
  type DatasetImportAction,
  type DatasetImportCommitRequest,
  type DatasetImportPreview,
  type DatasetImportPreviewRequest,
  type DatasetSourceList,
  type DatasetSourceListRequest,
  type ContinuationDirectiveAction,
  type ContinuationDirectiveRequest,
  type EpisodeAction,
  type EvaluationAction,
  type EvaluateCandidateRequest,
  type EvaluateFinalistRequest,
  type EvaluationRecoveryRequest,
  type EvaluationSettlement,
  type ExperimentAction,
  type ExperimentRequest,
  type GateRequest,
  type GoalCompletionAuthorizationRequest,
  type MaterializeCandidateRequest,
  type OpenEpisodeRequest,
  type ScreenCandidateRequest,
  type ControllerLeaseRequest,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
  type PromptOptimizationErrorCode,
  type PromptOptimizationErrorDetail,
} from '@deepseek-ai/dsh-prompt-optimization'
import type { PreparedEvaluator } from '@deepseek-ai/dsh-prompt-optimization-evaluator'
import type { SubprocessHandle, SubprocessOutputReader } from '@deepseek-ai/dsh-subprocess'
import { deadline, MAX_TIMER_DELAY_MS, timeoutOf } from '@deepseek-ai/dsh-timeout'
import {
  parseCandidateAction, parseCandidatePoolAction, parseCompletionCertificate, parseControllerLeaseAction, parseDatasetImportAction,
  parseDatasetImportPreview, parseDatasetSourceList, parseDirectiveAction,
  parseEpisodeAction, parseEvaluationAction,
  parseDevelopmentWork, parseEvaluationSettlement, parseEvaluationWorkerResult, parseHypothesisAction,
  parseObservation, parseResponse, parseProtectedWork, parseScreenWork, parseSelectionCallRecord,
  parseSelectionWork,
} from './protocol.ts'

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_OUTPUT_BYTES = 262_144
const DEFAULT_SELECTION_WORK_MAX_OUTPUT_BYTES = 2_097_152
const DEFAULT_GRACE_MS = 3_000
const TIMEOUT_CODE = 'PROMPT_OPTIMIZATION_RPC_TIMEOUT'
const EVALUATION_TIMEOUT_CODE = 'PROMPT_OPTIMIZATION_EVALUATION_TIMEOUT'
const EVALUATOR_FAILURE_CODES = new Set<PromptOptimizationErrorCode>([
  'EVALUATOR_BACKEND_MISMATCH',
  'EVALUATOR_RESULT_INVALID',
  'EVALUATOR_REQUEST_FAILED',
  'EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS',
  'EVALUATOR_UPLOAD_FAILED',
  'EVALUATOR_QUERY_RETRY_EXHAUSTED',
  'EVALUATOR_RESULT_DOWNLOAD_FAILED',
  'EVALUATOR_CREDENTIAL_UNAVAILABLE',
])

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
  /** Trusted Study template used only for human dataset imports. Defaults to seedFile. */
  datasetImportTemplateFile?: string
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number
  /** Complete stdout and diagnostic-tail byte cap. */
  maxOutputBytes?: number
  /** Dedicated response cap for one shared paired-evaluation work payload. */
  selectionWorkMaxOutputBytes?: number
  /** Process-tree termination grace in milliseconds. */
  graceMs?: number
  /** Maximum wall time for one background Screen, Selection, or protected Evaluation worker. */
  evaluationTimeoutMs?: number
}

interface ResolvedConfig {
  readonly pythonExecutable: string
  readonly kernelRoot: string
  readonly databasePath: string
  readonly artifactRoot: string
  readonly seedFile?: string
  readonly datasetImportTemplateFile?: string
  readonly timeoutMs: number
  readonly maxOutputBytes: number
  readonly selectionWorkMaxOutputBytes: number
  readonly graceMs: number
  readonly evaluationTimeoutMs: number
}

interface ControllerContextParams {
  readonly harness_session_id: SessionId
  readonly goal_id: GoalId
  readonly goal_phase: GoalPhase
}

interface LiveGoalContext {
  readonly controller: ControllerContextParams
  readonly goalRevision: number
  readonly goalObjectiveSha256: string
}

interface RpcOptions {
  readonly detachedFromProvider?: boolean
  readonly timeoutMs?: number
  readonly timeoutCode?: string
  readonly maxOutputBytes?: number
}

type EvaluationWorkerResult = ReturnType<typeof parseEvaluationWorkerResult>

/** Local Python-backed implementation of `ctx.promptOptimization`. */
export class LocalPromptOptimizationService extends PromptOptimizationService {
  static inject = ['subprocess', 'agents', 'goals', 'jobs', 'promptOptimizationEvaluators']

  static Config: z<Config> = z.object({
    pythonExecutable: z.string().default('python3'),
    kernelRoot: z.string().required(),
    databasePath: z.string().required(),
    artifactRoot: z.string().required(),
    seedFile: z.string(),
    datasetImportTemplateFile: z.string(),
    timeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_TIMEOUT_MS),
    maxOutputBytes: z.number().step(1).min(1).default(DEFAULT_MAX_OUTPUT_BYTES),
    selectionWorkMaxOutputBytes: z.number().step(1).min(1).default(DEFAULT_SELECTION_WORK_MAX_OUTPUT_BYTES),
    graceMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_GRACE_MS),
    evaluationTimeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_TIMEOUT_MS),
  })

  private readonly config: ResolvedConfig
  private readonly disposed = new AbortController()
  private readonly announcedDatasetImportActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedControllerActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedHypothesisActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedDirectiveActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedEpisodeActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedCandidateActions = new WeakMap<Agent, Set<string>>()
  private readonly announcedCandidatePoolActions = new WeakMap<Agent, Set<string>>()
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

  async listDatasetSources(agent: Agent, request: DatasetSourceListRequest): Promise<DatasetSourceList> {
    const workspace = this.datasetWorkspace(agent, request.workspaceId)
    const response = await this.rpc('dataset_sources', {
      workspace_root: workspace.path,
      workspace_id: request.workspaceId,
      harness_session_id: agent.session.id,
      query: request.query,
    }, request.signal)
    try {
      return parseDatasetSourceList(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned invalid dataset sources',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
  }

  async previewDatasetImport(
    agent: Agent,
    request: DatasetImportPreviewRequest,
  ): Promise<DatasetImportPreview> {
    this.datasetWorkspace(agent, request.workspaceId)
    const templateFile = this.requireDatasetImportTemplate()
    const response = await this.rpc('dataset_import_preview', {
      study_id: request.studyId,
      workspace_id: request.workspaceId,
      harness_session_id: agent.session.id,
      source_handle_ids: {
        opt_train: request.sources.optTrain,
        opt_val: request.sources.optVal,
        dev: request.sources.dev,
        protected: request.sources.protected,
      },
      template_file: templateFile,
    }, request.signal, { maxOutputBytes: this.config.selectionWorkMaxOutputBytes })
    let preview: DatasetImportPreview
    try {
      preview = parseDatasetImportPreview(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid dataset import preview',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      { studyId: preview.studyId, workspaceId: preview.workspaceId },
      { studyId: request.studyId, workspaceId: request.workspaceId },
      'dataset import preview does not match its request',
    )
    return preview
  }

  async commitDatasetImport(
    agent: Agent,
    request: DatasetImportCommitRequest,
  ): Promise<DatasetImportAction> {
    this.datasetWorkspace(agent, request.workspaceId)
    const response = await this.rpc('dataset_import_commit', {
      study_id: request.studyId,
      workspace_id: request.workspaceId,
      harness_session_id: agent.session.id,
      preview_id: request.previewId,
      source_fingerprint: request.sourceFingerprint,
      idempotency_key: request.idempotencyKey,
      template_file: this.requireDatasetImportTemplate(),
    }, request.signal, { maxOutputBytes: this.config.selectionWorkMaxOutputBytes })
    let action: DatasetImportAction
    try {
      action = parseDatasetImportAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid dataset import action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      {
        studyId: action.studyId,
        workspaceId: action.workspaceId,
        sourceFingerprint: action.sourceFingerprint,
      },
      {
        studyId: request.studyId,
        workspaceId: request.workspaceId,
        sourceFingerprint: request.sourceFingerprint,
      },
      'dataset import action does not match its request',
    )
    const eventData = {
      version: 1 as const,
      actionId: action.actionId,
      studyId: action.studyId,
      revision: action.revision,
      workspaceId: action.workspaceId,
      sampleCounts: action.sampleCounts,
    }
    const [existingEvent, ...duplicateEvents] = agent.session.events.filter(
      event => event.type === 'prompt-optimization/datasets-imported'
        && event.data.actionId === action.actionId,
    )
    if (existingEvent === undefined) {
      agent.session.append('prompt-optimization/datasets-imported', eventData)
    } else if (duplicateEvents.length > 0 || !isDeepStrictEqual(existingEvent.data, eventData)) {
      throw backendProtocolError('dataset import action conflicts with its existing Session Event')
    }
    this.announceOnce(this.announcedDatasetImportActions, agent, action.actionId, () => {
      this.ctx.emit('prompt-optimization/datasets-imported', { agent, action })
    })
    return action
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

  async commitDirective(
    agent: Agent,
    request: ContinuationDirectiveRequest,
  ): Promise<ContinuationDirectiveAction> {
    const liveGoal = this.liveGoalContext(agent)
    const response = await this.rpc('directive', {
      study_id: request.studyId,
      expected_revision: request.expectedRevision,
      idempotency_key: request.idempotencyKey,
      operation: request.operation,
      episode_id: request.episodeId,
      target_cluster_ids: request.targetClusterIds,
      evidence_refs: request.evidenceRefs,
      rationale: request.rationale,
      goal_objective_sha256: liveGoal.goalObjectiveSha256,
      ...liveGoal.controller,
    }, request.signal)
    let action: ContinuationDirectiveAction
    try {
      action = parseDirectiveAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid continuation directive action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      {
        studyId: action.studyId,
        operation: action.operation,
        episodeId: action.episodeId,
        targetClusterIds: action.targetClusterIds,
        evidenceRefs: action.evidenceRefs,
        previousRevision: action.previousRevision,
      },
      {
        studyId: request.studyId,
        operation: request.operation,
        episodeId: request.episodeId,
        targetClusterIds: request.targetClusterIds,
        evidenceRefs: request.evidenceRefs,
        previousRevision: request.expectedRevision,
      },
      'continuation directive action does not match its request',
    )
    this.announceOnce(this.announcedDirectiveActions, agent, action.actionId, () => {
      this.ctx.emit('prompt-optimization/directive-committed', action)
    })
    return action
  }

  async commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction> {
    const controller = this.controllerContext(agent)
    switch (request.operation) {
      case 'open_episode':
        return this.openEpisode(agent, request, controller)
      case 'materialize_candidate':
        return this.materializeCandidate(agent, request, controller)
      case 'screen_candidate':
        return this.prepareEvaluation(agent, request, controller)
      case 'select_candidates':
      case 'select_finalist':
        return this.commitCandidatePool(agent, request, controller)
      case 'evaluate_candidate':
      case 'evaluate_finalist':
        return this.prepareEvaluation(agent, request, controller)
      /* v8 ignore next 2 -- ExperimentRequest is a closed discriminated union. */
      default:
        return assertNever(request)
    }
  }

  private async openEpisode(
    agent: Agent,
    request: OpenEpisodeRequest,
    controller: ControllerContextParams,
  ): Promise<EpisodeAction> {
    const response = await this.rpc('experiment', experimentParams(request, controller), request.signal)
    let action: EpisodeAction
    try {
      action = parseEpisodeAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid Episode action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      {
        studyId: action.studyId,
        operation: action.operation,
        hypothesisId: action.hypothesisId,
        candidateLimit: action.candidateLimit,
        previousRevision: action.previousRevision,
      },
      {
        studyId: request.studyId,
        operation: request.operation,
        hypothesisId: request.hypothesisId,
        candidateLimit: request.candidateLimit,
        previousRevision: request.expectedRevision,
      },
      'Episode action does not match its request',
    )
    this.announceOnce(this.announcedEpisodeActions, agent, action.actionId, () => {
      this.ctx.emit('prompt-optimization/episode-committed', action)
    })
    return action
  }

  private async commitCandidatePool(
    agent: Agent,
    request: CandidatePoolRequest,
    controller: ControllerContextParams,
  ): Promise<CandidatePoolAction> {
    const response = await this.rpc('experiment', experimentParams(request, controller), request.signal)
    let action: CandidatePoolAction
    try {
      action = parseCandidatePoolAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid CandidatePool action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      {
        studyId: action.studyId,
        operation: action.operation,
        episodeId: action.episodeId,
        previousRevision: action.previousRevision,
      },
      {
        studyId: request.studyId,
        operation: request.operation,
        episodeId: request.episodeId,
        previousRevision: request.expectedRevision,
      },
      'CandidatePool action does not match its request',
    )
    this.announceOnce(this.announcedCandidatePoolActions, agent, action.actionId, () => {
      this.ctx.emit('prompt-optimization/candidate-pool-committed', action)
    })
    return action
  }

  async requestGate(agent: Agent, request: GateRequest): Promise<EvaluationAction> {
    const liveGoal = this.liveGoalContext(agent)
    const evaluator = await this.ctx.promptOptimizationEvaluators.prepare(
      'authoritative',
      agent,
      {
        evaluationScope: 'protected',
        evaluationProfile: 'protected-v1',
        ...request.signal === undefined ? {} : { signal: request.signal },
      },
    )
    const response = await this.rpc(
      'gate',
      gateParams(request, liveGoal.controller, evaluator, liveGoal.goalObjectiveSha256),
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
        operation: 'request_gate',
        candidateId: request.candidateId,
        evaluationProfile: 'protected-v1',
        evaluationScope: 'protected',
        previousRevision: request.expectedRevision,
      },
      'Gate action does not match its request',
    )
    assertEvaluationActionEvaluator(action, evaluator)
    return this.ensureEvaluationJob(agent, action, liveGoal.controller, request.signal)
  }

  async authorizeGoalCompletion(
    agent: Agent,
    request: GoalCompletionAuthorizationRequest,
  ): Promise<CompletionCertificate> {
    const liveGoal = this.liveGoalContext(agent)
    if (request.goalId !== liveGoal.controller.goal_id
      || request.goalRevision !== liveGoal.goalRevision) {
      throw new PromptOptimizationError(
        'Goal completion authorization does not match the current Goal revision',
        'INVALID_CONTROLLER_CONTEXT',
      )
    }
    if (liveGoal.controller.goal_phase === 'complete') {
      throw new PromptOptimizationError(
        'Prompt Optimization Goal is already complete',
        'CONTROLLER_GOAL_NOT_WRITABLE',
      )
    }
    const response = await this.rpc('goal_completion_authorization', {
      ...liveGoal.controller,
      goal_objective_sha256: liveGoal.goalObjectiveSha256,
    }, request.signal)
    let certificate: CompletionCertificate
    try {
      certificate = parseCompletionCertificate(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid completion certificate',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    assertBackendMatch(
      {
        goalId: certificate.goalId,
        goalObjectiveSha256: certificate.goalObjectiveSha256,
      },
      {
        goalId: liveGoal.controller.goal_id,
        goalObjectiveSha256: liveGoal.goalObjectiveSha256,
      },
      'completion certificate does not match the current Goal',
    )
    return certificate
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
        episodeId: action.episodeId,
        hypothesisId: action.hypothesisId,
        operation: action.operation,
        previousRevision: action.previousRevision,
        parentCandidateIds: action.parentCandidateIds,
        promptSha256: action.promptSha256,
      },
      {
        studyId: request.studyId,
        episodeId: request.episodeId,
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
    request: ScreenCandidateRequest | EvaluateCandidateRequest | EvaluateFinalistRequest,
    controller: ControllerContextParams,
  ): Promise<EvaluationAction> {
    const evaluator = request.operation === 'evaluate_candidate'
      || request.operation === 'evaluate_finalist'
      || request.evaluationProfile === 'opt-train-screen-v1'
      ? await this.ctx.promptOptimizationEvaluators.prepare(
        request.operation === 'screen_candidate'
          ? request.evidenceGrade ?? 'authoritative'
          : 'authoritative',
        agent,
        {
          evaluationScope: request.operation === 'screen_candidate'
            ? 'screen'
            : request.operation === 'evaluate_finalist'
              ? 'development'
              : 'selection',
          evaluationProfile: request.evaluationProfile as Exclude<typeof request.evaluationProfile, 'static-v1'>,
          ...request.signal === undefined ? {} : { signal: request.signal },
        },
      )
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
        evaluationScope: request.operation === 'screen_candidate'
          ? 'screen'
          : request.operation === 'evaluate_finalist'
            ? 'development'
            : 'selection',
        previousRevision: request.expectedRevision,
      },
      'Evaluation action does not match its request',
    )
    assertEvaluationActionEvaluator(action, evaluator)
    return this.ensureEvaluationJob(agent, action, controller, request.signal)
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
      /* v8 ignore next -- a public launch cannot replace its own in-flight action-id entry. */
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
        && running.evaluationProfile === 'static-v1'
        ? parseEvaluationWorkerResult(await this.rpc('evaluation_execute', {
          study_id: running.studyId,
          evaluation_run_id: running.evaluationRunId,
        }, workerDeadline.signal, { detachedFromProvider: true }))
        : await this.runPairedEvaluation(agent, running, jobId, workerDeadline.signal)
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
    } catch (error: unknown) {
      const cancelled = isSignalAborted(signal)
      const timedOut = timeoutOf(workerDeadline.signal, EVALUATION_TIMEOUT_CODE) !== undefined
      const evaluatorCode = typeof error === 'object' && error !== null
        && 'code' in error && typeof error.code === 'string'
        && isEvaluatorFailureCode(error.code)
        ? error.code
        : undefined
      const reasonCode = cancelled
        ? 'CANCELLED_BY_OWNER'
        : timedOut
          ? 'WORKER_TIMEOUT'
          : evaluatorCode ?? 'WORKER_FAILED'
      return await this.settleBoundEvaluation(
        running,
        jobId,
        cancelled ? 'killed' : 'failed',
        reasonCode,
      )
    }
  }

  private async runPairedEvaluation(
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
    const rawWork = await this.rpc(
      'evaluation_work',
      workerParams,
      signal,
      {
        detachedFromProvider: true,
        maxOutputBytes: this.config.selectionWorkMaxOutputBytes,
      },
    )
    const work = action.evaluationScope === 'screen'
      ? parseScreenWork(rawWork)
      : action.evaluationScope === 'selection'
        ? parseSelectionWork(rawWork)
        : action.evaluationScope === 'development'
          ? parseDevelopmentWork(rawWork)
          : parseProtectedWork(rawWork)
    assertBackendMatch(
      {
        studyId: work.study_id,
        evaluationRunId: work.evaluation_run_id,
        candidateId: work.candidate_id,
        evaluationScope: work.evaluation_scope,
        evaluationProfile: work.evaluation_profile,
      },
      {
        studyId: action.studyId,
        evaluationRunId: action.evaluationRunId,
        candidateId: action.candidateId,
        evaluationScope: action.evaluationScope,
        evaluationProfile: action.evaluationProfile,
      },
      'paired Evaluation work does not match its attempt',
    )
    if (work.evaluation_scope === 'screen') {
      /* v8 ignore next 3 -- parseEvaluationAction already enforces the exclusive Screen metadata variant. */
      if (action.screen === undefined || action.selection !== undefined
        || action.development !== undefined || action.protected !== undefined) {
        throw backendProtocolError('model-backed Screen action without frozen Screen identities')
      }
      assertBackendMatch(
        {
          checkpointArtifactRef: work.checkpoint_prompt.artifact_ref,
          checkpointSha256: work.checkpoint_prompt.sha256,
          candidateArtifactRef: work.candidate_prompt.artifact_ref,
          candidateSha256: work.candidate_prompt.sha256,
          manifestArtifactRef: work.screen_manifest.artifact_ref,
          manifestSha256: work.screen_manifest.sha256,
          sampleCount: work.screen_manifest.sample_count,
          repeatCount: work.screen_manifest.repeat_count,
          evaluatorBackendId: work.evaluator_backend_id,
          evaluatorEvidenceGrade: work.evaluator_evidence_grade,
          evaluatorExecutionMode: work.evaluator_execution_mode,
          evaluatorExecutionIdentity: work.evaluator_execution_identity,
          evaluatorProvider: work.evaluator_provider,
          evaluatorModel: work.evaluator_model,
          evaluatorMaxTokens: work.evaluator_max_tokens,
          ...work.evaluator_temperature === undefined
            ? {}
            : { evaluatorTemperature: work.evaluator_temperature },
          ...work.evaluator_reasoning_effort === undefined
            ? {}
            : { evaluatorReasoningEffort: work.evaluator_reasoning_effort },
        },
        action.screen,
        'opt_train Screen work identities do not match its prepared action',
      )
    } else if (work.evaluation_scope === 'selection') {
      /* v8 ignore next 3 -- parseEvaluationAction already enforces the exclusive Selection metadata variant. */
      if (action.selection === undefined || action.screen !== undefined
        || action.development !== undefined || action.protected !== undefined) {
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
          evaluatorBackendId: work.evaluator_backend_id,
          evaluatorEvidenceGrade: work.evaluator_evidence_grade,
          evaluatorExecutionMode: work.evaluator_execution_mode,
          evaluatorExecutionIdentity: work.evaluator_execution_identity,
          evaluatorProvider: work.evaluator_provider,
          evaluatorModel: work.evaluator_model,
          evaluatorMaxTokens: work.evaluator_max_tokens,
          ...work.evaluator_temperature === undefined
            ? {}
            : { evaluatorTemperature: work.evaluator_temperature },
          ...work.evaluator_reasoning_effort === undefined
            ? {}
            : { evaluatorReasoningEffort: work.evaluator_reasoning_effort },
        },
        action.selection,
        'Selection work identities do not match its prepared action',
      )
    } else if (work.evaluation_scope === 'development') {
      /* v8 ignore next 3 -- parseEvaluationAction already enforces the exclusive development metadata variant. */
      if (action.development === undefined || action.screen !== undefined
        || action.selection !== undefined || action.protected !== undefined) {
        throw backendProtocolError('dev action without frozen dev identities')
      }
      assertBackendMatch(
        {
          checkpointArtifactRef: work.checkpoint_prompt.artifact_ref,
          checkpointSha256: work.checkpoint_prompt.sha256,
          candidateArtifactRef: work.candidate_prompt.artifact_ref,
          candidateSha256: work.candidate_prompt.sha256,
          manifestArtifactRef: work.dev_manifest.artifact_ref,
          manifestSha256: work.dev_manifest.sha256,
          sampleCount: work.dev_manifest.sample_count,
          repeatCount: work.dev_manifest.repeat_count,
          evaluatorBackendId: work.evaluator_backend_id,
          evaluatorEvidenceGrade: work.evaluator_evidence_grade,
          evaluatorExecutionMode: work.evaluator_execution_mode,
          evaluatorExecutionIdentity: work.evaluator_execution_identity,
          evaluatorProvider: work.evaluator_provider,
          evaluatorModel: work.evaluator_model,
          evaluatorMaxTokens: work.evaluator_max_tokens,
          ...work.evaluator_temperature === undefined
            ? {}
            : { evaluatorTemperature: work.evaluator_temperature },
          ...work.evaluator_reasoning_effort === undefined
            ? {}
            : { evaluatorReasoningEffort: work.evaluator_reasoning_effort },
        },
        action.development,
        'dev work identities do not match its prepared action',
      )
    } else {
      /* v8 ignore next 3 -- parseEvaluationAction already enforces the exclusive protected metadata variant. */
      if (action.protected === undefined || action.screen !== undefined
        || action.selection !== undefined || action.development !== undefined) {
        throw backendProtocolError('protected action without frozen protected execution metadata')
      }
      assertBackendMatch(
        {
          sampleCount: work.protected_manifest.sample_count,
          repeatCount: work.protected_manifest.repeat_count,
          evaluatorBackendId: work.evaluator_backend_id,
          evaluatorEvidenceGrade: work.evaluator_evidence_grade,
          evaluatorExecutionMode: work.evaluator_execution_mode,
          evaluatorExecutionIdentity: work.evaluator_execution_identity,
          evaluatorProvider: work.evaluator_provider,
          evaluatorModel: work.evaluator_model,
          evaluatorMaxTokens: work.evaluator_max_tokens,
          ...work.evaluator_temperature === undefined
            ? {}
            : { evaluatorTemperature: work.evaluator_temperature },
          ...work.evaluator_reasoning_effort === undefined
            ? {}
            : { evaluatorReasoningEffort: work.evaluator_reasoning_effort },
        },
        action.protected,
        'protected work metadata does not match its prepared action',
      )
    }
    const callIds = new Set<string>()
    for (const call of work.calls) {
      const expectedCallId = selectionCallId(action.evaluationRunId, call.arm, call.repeat_index)
      if (call.call_id !== expectedCallId || callIds.has(call.call_id)) {
        throw backendProtocolError('paired Evaluation work call plan is inconsistent')
      }
      callIds.add(call.call_id)
    }
    const metadata = action.screen ?? action.selection ?? action.development ?? action.protected
    /* v8 ignore next -- the scope-specific checks above require exactly one matching metadata variant. */
    if (metadata === undefined) throw backendProtocolError('paired Evaluation action omitted evaluator metadata')
    const manifest = work.evaluation_scope === 'screen'
      ? work.screen_manifest
      : work.evaluation_scope === 'selection'
        ? work.selection_manifest
        : work.evaluation_scope === 'development'
          ? work.dev_manifest
          : work.protected_manifest
    const evaluation = await this.ctx.promptOptimizationEvaluators.execute({
      agent,
      evaluator: {
        backendId: metadata.evaluatorBackendId,
        evidenceGrade: metadata.evaluatorEvidenceGrade,
        executionMode: metadata.evaluatorExecutionMode,
        executionIdentity: metadata.evaluatorExecutionIdentity,
      },
      studyId: action.studyId,
      evaluationRunId: action.evaluationRunId,
      candidateId: action.candidateId,
      evaluationScope: work.evaluation_scope,
      evaluationProfile: work.evaluation_profile,
      attempt: action.attempt,
      requestTemplate: work.request_template,
      checkpointPrompt: {
        artifactRef: ArtifactRef(work.checkpoint_prompt.artifact_ref),
        sha256: work.checkpoint_prompt.sha256,
        systemPrompt: work.checkpoint_prompt.system_prompt,
      },
      candidatePrompt: {
        artifactRef: ArtifactRef(work.candidate_prompt.artifact_ref),
        sha256: work.candidate_prompt.sha256,
        systemPrompt: work.candidate_prompt.system_prompt,
      },
      manifest: {
        artifactRef: ArtifactRef(manifest.artifact_ref),
        sha256: manifest.sha256,
        sampleCount: manifest.sample_count,
        repeatCount: manifest.repeat_count,
      },
      userPrompt: work.user_prompt,
      calls: work.calls.map(call => ({
        callId: EvaluationCallId(call.call_id),
        arm: call.arm,
        repeatIndex: call.repeat_index,
      })),
      signal,
    })
    for (const call of evaluation.calls) {
      signal.throwIfAborted()
      const outputSha256 = createHash('sha256').update(call.outputText, 'utf8').digest('hex')
      const recorded = parseSelectionCallRecord(await this.rpc(
        'evaluation_record_call',
        {
          ...workerParams,
          call_id: call.callId,
          output_text: call.outputText,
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
          callId: call.callId,
          outputSha256,
        },
        'paired Evaluation call record does not match its work item',
      )
    }
    return parseEvaluationWorkerResult(await this.rpc(
      'evaluation_score',
      workerParams,
      signal,
      { detachedFromProvider: true },
    ))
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
      /* v8 ignore next 3 -- completed settlement is called only with the parsed worker result above. */
      if (workerResult === undefined) {
        throw new Error('completed Evaluation settlement requires its canonical worker result')
      }
      const metrics = Object.entries(workerResult.metrics)
        .sort(([left], [right]) => left.localeCompare(right))
        .map(([name, value]) => ({ name, value }))
      if (action.evaluationScope === 'protected') {
        /* v8 ignore next 3 -- parseEvaluationWorkerResult requires a Gate decision for protected-v1. */
        if (workerResult.gate_decision === undefined) {
          throw backendProtocolError('protected worker result without a Gate decision')
        }
        assertBackendMatch(
          { gateDecision: settlement.gateDecision },
          {
            gateDecision: {
              decision: workerResult.gate_decision.decision,
              reasonCode: workerResult.gate_decision.reason_code,
              decisionHash: workerResult.gate_decision.decision_hash,
              repeatCount: workerResult.gate_decision.repeat_count,
              promoted: workerResult.gate_decision.promoted,
            },
          },
          'protected Evaluation settlement does not match its canonical worker result',
        )
      } else {
        assertBackendMatch(
          { metrics: settlement.metrics, evidenceRef: settlement.evidenceRef },
          { metrics, evidenceRef: workerResult.evidence_artifact_ref },
          'Evaluation settlement does not match its canonical worker result',
        )
      }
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
    /* v8 ignore next -- parseEvaluationAction requires jobId for every running action. */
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

  /** Resolve the Workspace that owns the exact live Session. */
  private datasetWorkspace(agent: Agent, workspaceId: WorkspaceId): Workspace {
    if (this.ctx.agents.get(agent.id) !== agent) {
      throw new PromptOptimizationError(
        'Prompt Optimization Agent is not the live registry entry',
        'CONTROLLER_AGENT_NOT_LIVE',
      )
    }
    const registry = this.ctx.get('workspaceRegistry')
    if (registry === undefined) {
      throw new PromptOptimizationError(
        'Prompt Optimization dataset import requires the Workspace registry',
        'BACKEND_UNAVAILABLE',
      )
    }
    const workspace = registry.get(workspaceId)
    if (workspace === undefined || !workspace.sessionIds.includes(agent.session.id)) {
      throw new PromptOptimizationError(
        'Prompt Optimization dataset Workspace does not own this Session',
        'DATASET_SOURCE_OUTSIDE_WORKSPACE',
      )
    }
    return workspace
  }

  /** Resolve the deployment-owned Study template for human imports. */
  private requireDatasetImportTemplate(): string {
    if (this.config.datasetImportTemplateFile === undefined) {
      throw new PromptOptimizationError(
        'Prompt Optimization dataset import is not configured with a Study template',
        'BACKEND_UNAVAILABLE',
      )
    }
    return this.config.datasetImportTemplateFile
  }

  /** Derive trusted controller facts from one exact live Agent and its current Goal. */
  private controllerContext(agent: Agent): ControllerContextParams {
    return this.liveGoalContext(agent).controller
  }

  /** Freeze the exact live Goal identity and objective for one provider operation. */
  private liveGoalContext(agent: Agent): LiveGoalContext {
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
      controller: {
        harness_session_id: agent.session.id,
        goal_id: goal.id,
        goal_phase: goal.phase,
      },
      goalRevision: goal.revision,
      goalObjectiveSha256: createHash('sha256').update(goal.objective, 'utf8').digest('hex'),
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

function assertBackendMatch(actual: unknown, expected: unknown, subject: string): void {
  if (!isDeepStrictEqual(actual, expected)) throw backendProtocolError(subject)
}

function assertEvaluationActionEvaluator(
  action: EvaluationAction,
  evaluator: PreparedEvaluator | undefined,
): void {
  const metadata = action.screen ?? action.selection ?? action.development ?? action.protected
  if (evaluator === undefined) {
    /* v8 ignore next -- parsed static-v1 actions cannot contain evaluator metadata. */
    if (metadata !== undefined) throw backendProtocolError('Evaluation action added evaluator metadata')
    return
  }
  /* v8 ignore next -- parsed model-backed actions require their scope-specific evaluator metadata. */
  if (metadata === undefined) throw backendProtocolError('Evaluation action omitted evaluator metadata')
  const route = preparedEvaluatorRoute(evaluator)
  assertBackendMatch(
    {
      backendId: metadata.evaluatorBackendId,
      evidenceGrade: metadata.evaluatorEvidenceGrade,
      executionMode: metadata.evaluatorExecutionMode,
      executionIdentity: metadata.evaluatorExecutionIdentity,
      provider: metadata.evaluatorProvider,
      model: metadata.evaluatorModel,
      maxTokens: metadata.evaluatorMaxTokens,
      ...metadata.evaluatorTemperature === undefined
        ? {}
        : { temperature: metadata.evaluatorTemperature },
      ...metadata.evaluatorReasoningEffort === undefined
        ? {}
        : { reasoningEffort: metadata.evaluatorReasoningEffort },
    },
    {
      backendId: evaluator.backendId,
      evidenceGrade: evaluator.evidenceGrade,
      executionMode: evaluator.executionMode,
      executionIdentity: evaluator.executionIdentity,
      ...route,
    },
    'Evaluation action evaluator metadata does not match its request',
  )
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


interface FrozenEvaluatorRoute {
  readonly provider: string
  readonly model: string
  readonly maxTokens: number
  readonly temperature?: number
  readonly reasoningEffort?: string
}

function preparedEvaluatorRoute(evaluator: PreparedEvaluator): FrozenEvaluatorRoute {
  const provider = evaluator.executionIdentity.provider
  const model = evaluator.executionIdentity.model
  const maxTokens = evaluator.executionIdentity.max_tokens
  const temperature = evaluator.executionIdentity.temperature
  const reasoningEffort = evaluator.executionIdentity.reasoning_effort
  if (typeof provider !== 'string' || typeof model !== 'string'
    || !Number.isSafeInteger(maxTokens) || Number(maxTokens) < 1
    || (temperature !== undefined && (typeof temperature !== 'number' || temperature < 0 || temperature > 2))
    || (reasoningEffort !== undefined && typeof reasoningEffort !== 'string')) {
    throw backendProtocolError('invalid frozen evaluator execution identity')
  }
  return {
    provider,
    model,
    maxTokens: Number(maxTokens),
    ...temperature === undefined ? {} : { temperature },
    ...reasoningEffort === undefined ? {} : { reasoningEffort },
  }
}

function evaluatorParams(evaluator: PreparedEvaluator): Record<string, unknown> {
  const route = preparedEvaluatorRoute(evaluator)
  return {
    evaluator_backend_id: evaluator.backendId,
    evaluator_evidence_grade: evaluator.evidenceGrade,
    evaluator_execution_mode: evaluator.executionMode,
    evaluator_execution_identity: evaluator.executionIdentity,
    evaluator_provider: route.provider,
    evaluator_model: route.model,
    evaluator_max_tokens: route.maxTokens,
    ...route.temperature === undefined ? {} : { evaluator_temperature: route.temperature },
    ...route.reasoningEffort === undefined ? {} : { evaluator_reasoning_effort: route.reasoningEffort },
  }
}

function experimentParams(
  request: ExperimentRequest,
  controller: ControllerContextParams,
  evaluator?: PreparedEvaluator,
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
    case 'open_episode':
      return {
        ...common,
        hypothesis_id: request.hypothesisId,
        candidate_limit: request.candidateLimit,
      }
    case 'materialize_candidate':
      return {
        ...common,
        episode_id: request.episodeId,
        hypothesis_id: request.hypothesisId,
        parent_candidate_ids: request.parentCandidateIds,
        candidate_prompt: request.candidatePrompt,
      }
    case 'screen_candidate':
      /* v8 ignore next 3 -- prepareEvaluation always resolves an evaluator for opt-train-screen-v1. */
      if (request.evaluationProfile === 'opt-train-screen-v1' && evaluator === undefined) {
        throw new Error('opt_train Screen requires a frozen evaluator route')
      }
      return {
        ...common,
        candidate_id: request.candidateId,
        evaluation_profile: request.evaluationProfile,
        ...evaluator === undefined ? {} : evaluatorParams(evaluator),
      }
    case 'select_candidates':
    case 'select_finalist':
      return {
        ...common,
        episode_id: request.episodeId,
      }
    case 'evaluate_candidate':
    case 'evaluate_finalist':
      /* v8 ignore next -- prepareEvaluation always resolves an evaluator for paired Evaluation operations. */
      if (evaluator === undefined) throw new Error('paired Evaluation requires a frozen evaluator route')
      return {
        ...common,
        candidate_id: request.candidateId,
        evaluation_profile: request.evaluationProfile,
        ...evaluatorParams(evaluator),
      }
    /* v8 ignore next 2 -- ExperimentRequest is a closed discriminated union. */
    default:
      return assertNever(request)
  }
}

function gateParams(
  request: GateRequest,
  controller: ControllerContextParams,
  evaluator: PreparedEvaluator,
  goalObjectiveSha256: string,
): Record<string, unknown> {
  return {
    study_id: request.studyId,
    expected_revision: request.expectedRevision,
    idempotency_key: request.idempotencyKey,
    candidate_id: request.candidateId,
    evidence_refs: request.evidenceRefs,
    rationale: request.rationale,
    ...evaluatorParams(evaluator),
    goal_objective_sha256: goalObjectiveSha256,
    ...controller,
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
    /* v8 ignore next -- terminal non-completed settlements require reasonCode in the wire schema. */
    ...settlement.status === 'completed'
      ? { detail: `revision ${settlement.newRevision}` }
      : settlement.reasonCode === undefined ? {} : { detail: settlement.reasonCode },
    output: JSON.stringify({
      evaluation_run_id: settlement.evaluationRunId,
      candidate_id: settlement.candidateId,
      status: settlement.status,
      attempt: settlement.attempt,
      ...settlement.evidenceRef === undefined ? {} : { evidence_ref: settlement.evidenceRef },
      ...settlement.gateDecision === undefined ? {} : {
        gate_decision: {
          decision: settlement.gateDecision.decision,
          reason_code: settlement.gateDecision.reasonCode,
          decision_hash: settlement.gateDecision.decisionHash,
          repeat_count: settlement.gateDecision.repeatCount,
          promoted: settlement.gateDecision.promoted,
        },
      },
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
  const datasetImportTemplateFile = config.datasetImportTemplateFile ?? config.seedFile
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
  return {
    pythonExecutable,
    kernelRoot: resolve(config.kernelRoot),
    databasePath: resolve(config.databasePath),
    artifactRoot: resolve(config.artifactRoot),
    ...config.seedFile === undefined ? {} : { seedFile: resolve(config.seedFile) },
    ...datasetImportTemplateFile === undefined
      ? {}
      : { datasetImportTemplateFile: resolve(datasetImportTemplateFile) },
    timeoutMs,
    maxOutputBytes,
    selectionWorkMaxOutputBytes,
    graceMs,
    evaluationTimeoutMs,
  }
}

function readComplete(reader: SubprocessOutputReader | undefined): string | undefined {
  if (reader === undefined) return undefined
  const output = reader.readFrom(0)
  return output.lossy ? undefined : output.text
}

function isEvaluatorFailureCode(code: string): code is PromptOptimizationErrorCode {
  return EVALUATOR_FAILURE_CODES.has(code as PromptOptimizationErrorCode)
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
    'EPISODE_SCHEMA_INVALID',
    'INVALID_EPISODE_ID',
    'EPISODE_NOT_FOUND',
    'EPISODE_NOT_OPEN',
    'EPISODE_ALREADY_OPEN',
    'EPISODE_HYPOTHESIS_MISMATCH',
    'DIRECTIVE_SCHEMA_INVALID',
    'DIRECTIVE_NOT_ALLOWED',
    'DIRECTIVE_EVIDENCE_REQUIRED',
    'EXHAUSTION_NOT_PROVEN',
    'EXHAUSTION_REQUIRED',
    'EPISODE_NOT_CONTINUABLE',
    'CONTINUATION_DIRECTIVE_REQUIRED',
    'CANDIDATE_POOL_FULL',
    'PARETO_POLICY_INVALID',
    'EPISODE_NOT_SELECTING',
    'CANDIDATE_NOT_SHORTLISTED',
    'CANDIDATE_POOL_INCOMPLETE',
    'CANDIDATE_POOL_INSUFFICIENT',
    'CANDIDATE_POOL_SCHEMA_INVALID',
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
    'SCREEN_MANIFEST_INVALID',
    'SELECTION_MANIFEST_INVALID',
    'EPISODE_FINALIST_MISMATCH',
    'CANDIDATE_NOT_FINALIST',
    'FINALIST_EVIDENCE_INSUFFICIENT',
    'FINALIST_POLICY_INVALID',
    'DEV_MANIFEST_INVALID',
    'EVALUATION_ALREADY_RUNNING',
    'EVALUATION_RECOVERY_REQUIRED',
    'EVALUATOR_ROUTE_REQUIRED',
    'GATE_SCHEMA_INVALID',
    'CANDIDATE_NOT_GATE_READY',
    'GATE_FINALIST_INVALID',
    'CANDIDATE_ALREADY_PROMOTED',
    'PROTECTED_MANIFEST_INVALID',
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
    'COMPLETION_CERTIFICATE_NOT_FOUND',
    'COMPLETION_CERTIFICATE_INVALID',
    'COMPLETION_CERTIFICATE_AMBIGUOUS',
    'GOAL_OBJECTIVE_MISMATCH',
    'DATASET_SOURCE_NOT_FOUND',
    'DATASET_SOURCE_OUTSIDE_WORKSPACE',
    'DATASET_SOURCE_LINK_FORBIDDEN',
    'DATASET_SOURCE_CHANGED',
    'DATASET_SOURCE_TOO_LARGE',
    'DATASET_SOURCE_EXPIRED',
    'DATASET_ENCODING_INVALID',
    'DATASET_JSONL_INVALID',
    'DATASET_SCHEMA_INVALID',
    'DATASET_BUDGET_INSUFFICIENT',
    'DATASET_EMPTY',
    'DATASET_SAMPLE_DUPLICATE',
    'DATASET_SPLIT_OVERLAP',
    'DATASET_IMPORT_PREVIEW_STALE',
    'DATASET_IMPORT_ALREADY_COMMITTED',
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
