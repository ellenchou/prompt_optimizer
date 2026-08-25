import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CallId } from '@deepseek-ai/dsh-llm'
import {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  ControllerLeaseId,
  EvaluationActionId,
  EvaluationRunId,
  HypothesisActionId,
  HypothesisId,
  PromptOptimizationService,
  StudyId,
  type ControllerLeaseAction,
  type EvaluationAction,
  type EvaluationRecoveryRequest,
  type ExperimentAction,
  type ExperimentRequest,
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
const OBSERVED_CANDIDATE_ID = CandidateId(`candidate-${'d'.repeat(64)}`)
const OBSERVED_PROMPT_SHA256 = 'e'.repeat(64)
const OBSERVED_PROMPT_REF = ArtifactRef(`artifact:sha256:${OBSERVED_PROMPT_SHA256}`)
const CHECKPOINT_SHA256 = 'a'.repeat(64)
const CHECKPOINT_REF = ArtifactRef(`artifact:sha256:${CHECKPOINT_SHA256}`)
const SESSION = Session.create(SessionId('tool-prompt-optimization-agent'))
const AGENT = { id: SESSION.id, session: SESSION } as Agent
const OBSERVATION: Observation = {
  schemaVersion: 5,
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
  frontier: { candidates: [{
    candidateId: OBSERVED_CANDIDATE_ID,
    hypothesisId: HypothesisId('hypothesis-1'),
    status: 'materialized',
    generation: 1,
    parentCandidateIds: [],
    prompt: { sha256: OBSERVED_PROMPT_SHA256, artifactRef: OBSERVED_PROMPT_REF },
  }] },
  evaluations: [],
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
  },
}

class StubPromptOptimizationService extends PromptOptimizationService {
  readonly agents: Agent[] = []
  readonly observations: ObserveRequest[] = []
  readonly hypothesisCalls: HypothesisRequest[] = []
  readonly experimentCalls: ExperimentRequest[] = []
  readonly recoveryCalls: EvaluationRecoveryRequest[] = []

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

  async commitExperiment(agent: Agent, request: ExperimentRequest): Promise<ExperimentAction> {
    this.agents.push(agent)
    this.experimentCalls.push(request)
    if (request.operation === 'screen_candidate' || request.operation === 'evaluate_candidate') {
      return this.evaluationAction(
        request.studyId,
        request.expectedRevision,
        request.candidateId,
        request.operation,
      )
    }
    const promptSha256 = 'e'.repeat(64)
    return {
      schemaVersion: 1,
      actionId: CandidateActionId(`candidate-action-${'d'.repeat(64)}`),
      studyId: request.studyId,
      operation: 'materialize_candidate',
      candidateId: CandidateId(`candidate-${'f'.repeat(64)}`),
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
    operation: 'screen_candidate' | 'evaluate_candidate' | 'recover',
    evaluationRunId = EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`),
    attempt = 1,
  ): EvaluationAction {
    return {
      schemaVersion: 1,
      actionId: EvaluationActionId(`evaluation-${operation === 'recover' ? 'recovery' : 'action'}-${'2'.repeat(64)}`),
      studyId,
      operation,
      evaluationRunId,
      candidateId,
      evaluationScope: operation === 'evaluate_candidate' ? 'selection' : 'screen',
      evaluationProfile: operation === 'evaluate_candidate' ? 'selection-v1' : 'static-v1',
      status: 'running',
      attempt,
      jobId: `prompt-optimization-evaluation-${attempt}` as NonNullable<EvaluationAction['jobId']>,
      budgets: operation === 'evaluate_candidate'
        ? [
          { name: 'episodes', reserved: 1, remaining: 4 },
          { name: 'model_calls', reserved: 2, remaining: 18 },
          { name: 'selection_samples', reserved: 4, remaining: 96 },
        ]
        : [{ name: 'episodes', reserved: 1, remaining: 5 }],
      ...operation === 'evaluate_candidate' ? {
        selection: {
          checkpointArtifactRef: CHECKPOINT_REF,
          checkpointSha256: CHECKPOINT_SHA256,
          candidateArtifactRef: OBSERVED_PROMPT_REF,
          candidateSha256: OBSERVED_PROMPT_SHA256,
          manifestArtifactRef: ArtifactRef(`artifact:sha256:${'9'.repeat(64)}`),
          manifestSha256: '9'.repeat(64),
          sampleCount: 2,
          repeatCount: 1,
          evaluatorProvider: 'mock-provider',
          evaluatorModel: 'mock-model',
          evaluatorMaxTokens: 4096,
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
    hypothesis_id: 'hypothesis-1',
    parent_candidate_ids: [],
    candidate_prompt: 'Segment product model suffixes only when the suffix is a standalone token.',
    evidence_refs: [EVIDENCE_REF],
    rationale: 'This bounded Prompt directly tests the active suffix-boundary hypothesis.',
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
      .toContain('asynchronous static Screen Evaluation')
    expect(assembly.tools.map(tool => tool.name).sort()).toEqual([
      'prompt_optimization_experiment',
      'prompt_optimization_hypothesis',
      'prompt_optimization_observe',
      'prompt_optimization_recover',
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

describe('prompt_optimization_experiment tool', () => {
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
      evaluation_profile: 'static-v1',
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
        evaluationProfile: 'static-v1',
      })
    expect(text(result)).toContain('"operation": "screen_candidate"')
    expect(text(result)).toContain('"evaluation_run_id": "evaluation-run-')
    expect(text(result)).toContain('"job_id": "prompt-optimization-evaluation-1"')
    expect(ctx.tools.get('prompt_optimization_experiment')?.presentCall?.(args)).toEqual({
      card: 'generic',
      title: 'Start Prompt Optimization Screen Evaluation',
      kind: 'execute',
      rawInput: 'segmentation-v1',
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
        operation: 'screen_candidate', candidate_id: '../candidate', evaluation_profile: 'static-v1',
        evidence_refs: [EVIDENCE_REF], rationale: 'Run Screen.',
      }, 'candidate_id must be a valid Candidate identity'],
      [{
        study_id: 'segmentation-v1', expected_revision: 5, idempotency_key: 'screen-mixed',
        operation: 'screen_candidate', candidate_id: OBSERVED_CANDIDATE_ID, evaluation_profile: 'static-v1',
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
        evaluation_profile: 'static-v1',
        evidence_refs: [EVIDENCE_REF],
        rationale: 'Attempt a mismatched profile.',
      },
    })
    expect(result.isError).toBe(true)
    expect(text(result)).toContain('evaluate_candidate requires evaluation_profile selection-v1')
    expect((ctx.promptOptimization as StubPromptOptimizationService).experimentCalls).toHaveLength(0)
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

  it('rejects malformed recovery identifiers and rationales before the service call', async () => {
    const cases = [
      [{ study_id: '../escape', expected_revision: 6, idempotency_key: 'recover-1', evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`, rationale: 'Lost.' }, 'study_id must be a valid'],
      [{ study_id: 'segmentation-v1', expected_revision: 0, idempotency_key: 'recover-1', evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`, rationale: 'Lost.' }, 'expected_revision must be a positive'],
      [{ study_id: 'segmentation-v1', expected_revision: 6, idempotency_key: '../bad', evaluation_run_id: `evaluation-run-${'1'.repeat(64)}`, rationale: 'Lost.' }, 'idempotency_key must be a retry-safe'],
      [{ study_id: 'segmentation-v1', expected_revision: 6, idempotency_key: 'recover-1', evaluation_run_id: 'bad-run', rationale: 'Lost.' }, 'evaluation_run_id must be a valid'],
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

describe('prompt optimization tool validation and presentation', () => {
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
