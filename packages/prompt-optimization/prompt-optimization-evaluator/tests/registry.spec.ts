import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  ArtifactRef,
  CandidateId,
  EvaluationCallId,
  EvaluationRunId,
  StudyId,
} from '@deepseek-ai/dsh-prompt-optimization'
import PromptOptimizationEvaluatorRegistry, {
  parseSegmentationEvaluationSamples,
  parseSegmentationOutput,
  PromptOptimizationEvaluatorBackendId,
  type EvaluatorEvidenceGrade,
  type EvaluatorExecutionRequest,
  type PromptOptimizationEvaluatorBackend,
} from '@deepseek-ai/dsh-prompt-optimization-evaluator'

const agent = {} as Agent

function backend(
  id: string,
  evidenceGrade: EvaluatorEvidenceGrade,
  options: {
    readonly available?: boolean
    readonly execute?: PromptOptimizationEvaluatorBackend['execute']
  } = {},
): PromptOptimizationEvaluatorBackend {
  return {
    id: PromptOptimizationEvaluatorBackendId(id),
    evidenceGrade,
    executionMode: evidenceGrade === 'advisory' ? 'online' : 'batch',
    supportsCancellation: true,
    supportsRecovery: evidenceGrade === 'authoritative',
    available: () => options.available ?? true,
    prepare: () => Promise.resolve({ route: `${id}-route` }),
    execute: options.execute ?? (request => Promise.resolve({
      calls: request.calls.map(call => ({ callId: call.callId, outputText: `output:${call.callId}` })),
    })),
  }
}

async function setup(config: ConstructorParameters<typeof PromptOptimizationEvaluatorRegistry>[1] = {}) {
  const ctx = new Context()
  const fiber = await ctx.plugin(PromptOptimizationEvaluatorRegistry, config)
  return { ctx, fiber, registry: ctx.promptOptimizationEvaluators }
}

function executionRequest(
  evaluator: Awaited<ReturnType<PromptOptimizationEvaluatorRegistry['prepare']>>,
): EvaluatorExecutionRequest {
  return {
    agent,
    evaluator,
    studyId: StudyId('study-1'),
    evaluationRunId: EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`),
    candidateId: CandidateId(`candidate-${'2'.repeat(64)}`),
    evaluationScope: 'screen',
    evaluationProfile: 'opt-train-screen-v1',
    attempt: 1,
    requestTemplate: 'segmentation-slash-v1',
    checkpointPrompt: {
      artifactRef: ArtifactRef(`artifact:sha256:${'3'.repeat(64)}`),
      sha256: '3'.repeat(64),
      systemPrompt: 'baseline',
    },
    candidatePrompt: {
      artifactRef: ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`),
      sha256: '4'.repeat(64),
      systemPrompt: 'candidate',
    },
    manifest: {
      artifactRef: ArtifactRef(`artifact:sha256:${'5'.repeat(64)}`),
      sha256: '5'.repeat(64),
      sampleCount: 2,
      repeatCount: 1,
    },
    userPrompt: 'private input',
    calls: [
      { callId: EvaluationCallId(`evaluation-call-${'6'.repeat(64)}`), arm: 'baseline', repeatIndex: 1 },
      { callId: EvaluationCallId(`evaluation-call-${'7'.repeat(64)}`), arm: 'candidate', repeatIndex: 1 },
    ],
    signal: new AbortController().signal,
  }
}

describe('segmentation evaluator protocol', () => {
  it('parses the private sample envelope without expected outputs', () => {
    expect(parseSegmentationEvaluationSamples(JSON.stringify({
      task: 'segment each input into contiguous spans',
      samples: [
        { sample_id: 'sample-1', input: '甲乙' },
        { sample_id: 'sample-2', input: 'a/b' },
      ],
    }), 2)).toEqual([
      { sampleId: 'sample-1', input: '甲乙', index: 0 },
      { sampleId: 'sample-2', input: 'a/b', index: 1 },
    ])
  })

  it('decodes slash-separated output including escaped literal slashes', () => {
    expect(parseSegmentationOutput('甲/乙', '甲乙')).toEqual(['甲', '乙'])
    expect(parseSegmentationOutput('a///b', 'a/b')).toEqual(['a/', 'b'])
    expect(parseSegmentationOutput('//', '/')).toEqual(['/'])
  })

  it('rejects empty tokens, prose, line breaks, and rewritten input', () => {
    expect(parseSegmentationOutput('/甲', '甲')).toBeNull()
    expect(parseSegmentationOutput('甲/', '甲')).toBeNull()
    expect(parseSegmentationOutput('甲\n', '甲')).toBeNull()
    expect(parseSegmentationOutput('分词：甲/乙', '甲乙')).toBeNull()
    expect(parseSegmentationOutput('甲/丙', '甲乙')).toBeNull()
  })
})

describe('PromptOptimizationEvaluatorRegistry', () => {
  it('prepares the explicitly configured backend for each evidence grade', async () => {
    const { registry } = await setup({ advisoryBackend: 'online', authoritativeBackend: 'glm-oss' })
    registry.register(backend('online', 'advisory'))
    registry.register(backend('glm-oss', 'authoritative'))

    await expect(registry.prepare('advisory', agent, {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })).resolves.toEqual({
      backendId: 'online',
      evidenceGrade: 'advisory',
      executionMode: 'online',
      executionIdentity: { route: 'online-route' },
    })
    await expect(registry.prepare('authoritative', agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).resolves.toMatchObject({ backendId: 'glm-oss', evidenceGrade: 'authoritative', executionMode: 'batch' })
  })

  it('rejects duplicate backend ids', async () => {
    const { registry } = await setup()
    registry.register(backend('online', 'advisory'))
    expect(() => registry.register(backend('online', 'advisory')))
      .toThrow(expect.objectContaining({ code: 'EVALUATOR_BACKEND_DUPLICATE' }))
  })

  it('supports explicit idempotent registration disposal', async () => {
    const { registry } = await setup()
    const dispose = registry.register(backend('online', 'advisory'))
    dispose()
    dispose()
    await expect(registry.prepare('advisory', agent, {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_UNAVAILABLE' })
  })

  it('rejects invalid backend registrations and configured ids', async () => {
    expect(() => new PromptOptimizationEvaluatorRegistry(new Context(), { advisoryBackend: 'UPPER' }))
      .toThrow(expect.objectContaining({ code: 'EVALUATOR_BACKEND_INVALID' }))

    const { registry } = await setup()
    expect(() => registry.register({
      ...backend('online', 'advisory'),
      supportsCancellation: 'yes',
    } as unknown as PromptOptimizationEvaluatorBackend))
      .toThrow(expect.objectContaining({ code: 'EVALUATOR_BACKEND_INVALID' }))
  })

  it('rejects a missing configured backend', async () => {
    const { registry } = await setup({ authoritativeBackend: 'glm-oss' })
    await expect(registry.prepare('authoritative', agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISSING' })
  })

  it('rejects an unavailable configured backend', async () => {
    const { registry } = await setup({ authoritativeBackend: 'glm-oss' })
    registry.register(backend('glm-oss', 'authoritative', { available: false }))
    await expect(registry.prepare('authoritative', agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_UNAVAILABLE' })
  })

  it('rejects a configured backend with the wrong evidence grade', async () => {
    const { registry } = await setup({ authoritativeBackend: 'online' })
    registry.register(backend('online', 'advisory'))
    await expect(registry.prepare('authoritative', agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISMATCH' })
  })

  it('auto-selects exactly one usable backend of the requested grade', async () => {
    const { registry } = await setup()
    registry.register(backend('offline', 'advisory', { available: false }))
    registry.register(backend('online', 'advisory'))
    await expect(registry.prepare('advisory', agent, {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })).resolves.toMatchObject({ backendId: 'online' })
  })

  it('rejects ambiguous unconfigured backends without using registration order', async () => {
    const { registry } = await setup()
    registry.register(backend('online-b', 'advisory'))
    registry.register(backend('online-a', 'advisory'))
    await expect(registry.prepare('advisory', agent, {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_AMBIGUOUS' })
  })

  it('executes the exact frozen backend and validates the complete call set', async () => {
    const { registry } = await setup()
    registry.register(backend('online', 'advisory'))
    const prepared = await registry.prepare('advisory', agent, {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })
    const request = executionRequest(prepared)
    await expect(registry.execute(request)).resolves.toEqual({
      calls: request.calls.map(call => ({ callId: call.callId, outputText: `output:${call.callId}` })),
    })
  })

  it('rejects execution when the frozen backend is missing, unavailable, or changed', async () => {
    const prepared = {
      backendId: PromptOptimizationEvaluatorBackendId('online'),
      evidenceGrade: 'advisory' as const,
      executionMode: 'online' as const,
      executionIdentity: { route: 'online-route' },
    }

    const missing = await setup()
    await expect(missing.registry.execute(executionRequest(prepared)))
      .rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISSING' })

    const unavailable = await setup()
    unavailable.registry.register(backend('online', 'advisory', { available: false }))
    await expect(unavailable.registry.execute(executionRequest(prepared)))
      .rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_UNAVAILABLE' })

    const changed = await setup()
    changed.registry.register({ ...backend('online', 'authoritative'), executionMode: 'batch' })
    await expect(changed.registry.execute(executionRequest(prepared)))
      .rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISMATCH' })
  })

  it('rejects invalid prepared execution identities', async () => {
    const identities: Readonly<Record<string, string | number | boolean>>[] = [
      {},
      Object.fromEntries(Array.from({ length: 33 }, (_, index) => [`field_${index}`, true])),
      { Invalid: true },
      { route: ' untrimmed' },
      { route: 'x'.repeat(1025) },
      { route: Number.NaN },
    ]
    for (const identity of identities) {
      const { registry } = await setup()
      registry.register({
        ...backend('online', 'advisory'),
        prepare: () => Promise.resolve(identity),
      })
      await expect(registry.prepare('advisory', agent, {
        evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
      })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_INVALID' })
    }
  })

  it('rejects dropped, duplicated, or fabricated call results', async () => {
    const cases: PromptOptimizationEvaluatorBackend['execute'][] = [
      () => Promise.resolve({ calls: [] }),
      request => Promise.resolve({ calls: request.calls.map(() => ({ callId: request.calls[0]!.callId, outputText: 'x' })) }),
      () => Promise.resolve({ calls: [{ callId: EvaluationCallId(`evaluation-call-${'8'.repeat(64)}`), outputText: 'x' }] }),
    ]
    for (const execute of cases) {
      const { registry } = await setup()
      registry.register(backend('online', 'advisory', { execute }))
      const prepared = await registry.prepare('advisory', agent, {
        evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
      })
      await expect(registry.execute(executionRequest(prepared)))
        .rejects.toMatchObject({ code: 'EVALUATOR_RESULT_INVALID' })
    }
  })

  it('removes a provider when its contributing fiber unloads', async () => {
    const { ctx, registry } = await setup()
    const providerFiber = await ctx.plugin(Object.assign((inner: Context) => {
      inner.promptOptimizationEvaluators.register(backend('online', 'advisory'))
    }, { inject: ['promptOptimizationEvaluators'] }))
    await expect(registry.prepare('advisory', agent, {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })).resolves.toMatchObject({ backendId: 'online' })
    await providerFiber.dispose()
    await expect(registry.prepare('advisory', agent, {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_UNAVAILABLE' })
  })
})
