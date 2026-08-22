import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { CallId } from '@deepseek-ai/dsh-llm'
import {
  HypothesisActionId,
  HypothesisId,
  PromptOptimizationService,
  StudyId,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
} from '@deepseek-ai/dsh-prompt-optimization'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as ToolPromptOptimization from '@deepseek-ai/dsh-tool-prompt-optimization'

const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'
const SIGNAL = new AbortController().signal
const EVIDENCE_REF = `artifact:sha256:${'b'.repeat(64)}`
const OBSERVATION: Observation = {
  schemaVersion: 1,
  studyId: StudyId('segmentation-v1'),
  revision: 3,
  state: 'exploring',
  objective: 'Improve Chinese product-query segmentation precision.',
  prompt: { sha256: 'a'.repeat(64) },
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
    evidenceRefs: [`artifact:sha256:${'c'.repeat(64)}`],
  }],
  budget: { counters: [{ name: 'episodes', hardLimit: 8, used: 2, remaining: 6 }] },
  allowedActions: [
    { kind: 'propose_hypothesis', mode: 'execute', reason: 'The study accepts a hypothesis mutation.' },
    { kind: 'request_experiment', mode: 'suggest_only', reason: 'No experiment executor is installed.' },
  ],
  artifactRefs: [`artifact:sha256:${'d'.repeat(64)}`],
  protection: {
    rawExamplesIncluded: false,
    perExampleOutputsIncluded: false,
    protectedMetricsIncluded: false,
  },
}

class StubPromptOptimizationService extends PromptOptimizationService {
  readonly observations: ObserveRequest[] = []
  readonly hypothesisCalls: HypothesisRequest[] = []

  async observe(request: ObserveRequest): Promise<Observation> {
    this.observations.push(request)
    return OBSERVATION
  }

  async commitHypothesis(request: HypothesisRequest): Promise<HypothesisAction> {
    this.hypothesisCalls.push(request)
    return {
      schemaVersion: 1,
      actionId: HypothesisActionId(`hypothesis-action-${'a'.repeat(64)}`),
      studyId: request.studyId,
      hypothesisId: request.hypothesisId,
      operation: request.operation,
      status: request.operation === 'retire' ? 'retired' : 'proposed',
      previousRevision: request.expectedRevision,
      newRevision: request.expectedRevision + 1,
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

describe('prompt_optimization_observe tool', () => {
  it('projects only blind study facts and carries the revision fence', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
      callId: CallId('observe-1'),
      name: 'prompt_optimization_observe',
      arguments: { study_id: 'segmentation-v1', expected_revision: 3 },
    })
    const rendered = text(result)
    expect(result.isError).toBe(false)
    expect(rendered).toContain('"kind": "propose_hypothesis"')
    expect(rendered).toContain('"mode": "execute"')
    expect(rendered).not.toContain(SECRET)
    expect((ctx.promptOptimization as StubPromptOptimizationService).observations[0]).toMatchObject({
      studyId: 'segmentation-v1',
      expectedRevision: 3,
    })
  })

  it('publishes explicit hypothesis-capable guidance and both tools', async () => {
    const { ctx } = await setup()
    const assembly = await ctx.systemPrompt.assemble()
    expect(assembly.sections.find(section => section.name === 'tool:prompt-optimization')?.text)
      .toContain('hypothesis-capable')
    expect(assembly.tools.map(tool => tool.name).sort()).toEqual([
      'prompt_optimization_hypothesis',
      'prompt_optimization_observe',
    ])
  })

  it('removes both the guidance and both tools on plugin disposal', async () => {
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
      callId: CallId('hypothesis-1'),
      name: 'prompt_optimization_hypothesis',
      arguments: proposeArguments(),
    })
    expect(result.isError).toBe(false)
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
      callId: CallId('hypothesis-missing-id'),
      name: 'prompt_optimization_hypothesis',
      arguments: missing,
    })
    expect(missingResult.isError).toBe(true)

    const malformedResult = await ctx.tools.execute({
      signal: SIGNAL,
      callId: CallId('hypothesis-id'),
      name: 'prompt_optimization_hypothesis',
      arguments: { ...proposeArguments(), idempotency_key: 'agent-bad-id', hypothesis_id: '../escape' },
    })
    expect(malformedResult.isError).toBe(true)
    expect(text(malformedResult)).toContain('hypothesis_id must be a valid hypothesis identity')
    expect((ctx.promptOptimization as StubPromptOptimizationService).hypothesisCalls).toHaveLength(0)
  })

  it('rejects operation-specific replacement fields on retire', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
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

describe('prompt optimization tool validation and presentation', () => {
  it('rejects invalid observe identities and revision fences before the service call', async () => {
    const { ctx } = await setup()
    const invalidStudy = await ctx.tools.execute({
      signal: SIGNAL,
      callId: CallId('observe-invalid-study'),
      name: 'prompt_optimization_observe',
      arguments: { study_id: '../escape' },
    })
    expect(invalidStudy.isError).toBe(true)
    expect(text(invalidStudy)).toContain('study_id must be a valid Prompt Optimization study id')

    const invalidRevision = await ctx.tools.execute({
      signal: SIGNAL,
      callId: CallId('observe-invalid-revision'),
      name: 'prompt_optimization_observe',
      arguments: { study_id: 'segmentation-v1', expected_revision: 0 },
    })
    expect(invalidRevision.isError).toBe(true)
    expect(text(invalidRevision)).toContain('expected_revision must be a positive safe integer')
    expect((ctx.promptOptimization as StubPromptOptimizationService).observations).toHaveLength(0)
  })

  it('omits an absent observe fence and exposes read-only presentation metadata', async () => {
    const { ctx } = await setup()
    const result = await ctx.tools.execute({
      signal: SIGNAL,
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
