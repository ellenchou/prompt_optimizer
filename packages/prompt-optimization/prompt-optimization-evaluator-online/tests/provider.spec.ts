import { describe, expect, it, vi } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { LlmCallConfig, StreamChunk } from '@deepseek-ai/dsh-llm'
import {
  ArtifactRef,
  CandidateId,
  EvaluationCallId,
  EvaluationRunId,
  StudyId,
} from '@deepseek-ai/dsh-prompt-optimization'
import PromptOptimizationEvaluatorRegistry, {
  PromptOptimizationEvaluatorBackendId,
  type EvaluatorExecutionIdentity,
  type EvaluatorExecutionRequest,
} from '@deepseek-ai/dsh-prompt-optimization-evaluator'
import * as OnlineEvaluator from '../src/index.ts'

const BASELINE_CALL_ID = EvaluationCallId(`evaluation-call-${'1'.repeat(64)}`)
const CANDIDATE_CALL_ID = EvaluationCallId(`evaluation-call-${'2'.repeat(64)}`)

function successChunks(text = '甲/乙'): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 2, outputTokens: 2 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

function agent(options: { provider?: string; model?: string; maxTokens?: number } = {
  provider: 'provider-1', model: 'model-1',
}): Agent & { readonly session: { readonly append: ReturnType<typeof vi.fn> } } {
  return {
    id: 'agent-1',
    options,
    session: { append: vi.fn() },
  } as unknown as Agent & { readonly session: { readonly append: ReturnType<typeof vi.fn> } }
}

function request(
  evaluator: EvaluatorExecutionIdentity,
  options: {
    readonly scope?: EvaluatorExecutionRequest['evaluationScope']
    readonly calls?: EvaluatorExecutionRequest['calls']
    readonly signal?: AbortSignal
    readonly agent?: Agent
  } = {},
): EvaluatorExecutionRequest {
  return {
    agent: options.agent ?? agent(),
    evaluator: {
      backendId: PromptOptimizationEvaluatorBackendId('online_evaluator'),
      evidenceGrade: 'advisory',
      executionMode: 'online',
      executionIdentity: evaluator,
    },
    studyId: StudyId('study-1'),
    evaluationRunId: EvaluationRunId(`evaluation-run-${'3'.repeat(64)}`),
    candidateId: CandidateId(`candidate-${'4'.repeat(64)}`),
    evaluationScope: options.scope ?? 'selection',
    evaluationProfile: 'selection-v1',
    attempt: 1,
    requestTemplate: 'segmentation-slash-v1',
    checkpointPrompt: {
      artifactRef: ArtifactRef(`artifact:sha256:${'5'.repeat(64)}`),
      sha256: '5'.repeat(64),
      systemPrompt: 'baseline prompt',
    },
    candidatePrompt: {
      artifactRef: ArtifactRef(`artifact:sha256:${'6'.repeat(64)}`),
      sha256: '6'.repeat(64),
      systemPrompt: 'candidate prompt',
    },
    manifest: {
      artifactRef: ArtifactRef(`artifact:sha256:${'7'.repeat(64)}`),
      sha256: '7'.repeat(64),
      sampleCount: 1,
      repeatCount: 1,
    },
    userPrompt: JSON.stringify({
      task: 'segment each input into contiguous spans',
      samples: [{ sample_id: 'sample-1', input: '甲乙' }],
    }),
    calls: options.calls ?? [{ callId: BASELINE_CALL_ID, arm: 'baseline', repeatIndex: 1 }],
    signal: options.signal ?? new AbortController().signal,
  }
}

async function boot(
  chunks: readonly StreamChunk[] = successChunks(),
  config: OnlineEvaluator.Config = {},
  resolved: LlmCallConfig = {
    provider: 'provider-1', model: 'model-1', maxTokens: 512,
  },
) {
  const ctx = new Context()
  const resolveCallConfig = vi.fn().mockResolvedValue(resolved)
  const prepareCall = vi.fn().mockImplementation(async (route: LlmCallConfig) => ({
    config: route,
    retryPolicy: {},
    adapterDefaults: {},
    stream: async function* () { yield * chunks },
  }))
  Object.defineProperty(ctx, 'llm', { value: { resolveCallConfig, prepareCall } })
  await ctx.plugin(PromptOptimizationEvaluatorRegistry, { advisoryBackend: 'online_evaluator' })
  OnlineEvaluator.apply(ctx, config)
  return { ctx, resolveCallConfig, prepareCall }
}

describe('online evaluator Provider', () => {
  it('prepares a frozen explicit route and evaluates baseline and candidate calls', async () => {
    const { ctx, resolveCallConfig, prepareCall } = await boot(successChunks(), {
      evidenceGrade: 'advisory', maxTokens: 100, maxOutputBytes: 10_000, temperature: 0.25,
    }, {
      provider: 'provider-1', model: 'model-1', maxTokens: 77, temperature: 0.25, reasoningEffort: 'high' as never,
    })
    const owningAgent = agent({ provider: 'provider-1', model: 'model-1', maxTokens: 77 })
    const prepared = await ctx.promptOptimizationEvaluators.prepare('advisory', owningAgent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })
    expect(prepared.executionIdentity).toEqual({
      provider: 'provider-1', model: 'model-1', max_tokens: 77, temperature: 0.25, reasoning_effort: 'high',
    })
    expect(resolveCallConfig).toHaveBeenCalledWith(expect.objectContaining({ maxTokens: 77, temperature: 0.25 }), undefined)

    const execution = request(prepared.executionIdentity, {
      agent: owningAgent,
      calls: [
        { callId: BASELINE_CALL_ID, arm: 'baseline', repeatIndex: 1 },
        { callId: CANDIDATE_CALL_ID, arm: 'candidate', repeatIndex: 1 },
      ],
    })
    await expect(ctx.promptOptimizationEvaluators.execute({ ...execution, evaluator: prepared })).resolves.toEqual({
      calls: [
        { callId: BASELINE_CALL_ID, outputText: JSON.stringify({ outputs: [{ sample_id: 'sample-1', segments: ['甲', '乙'] }] }) },
        { callId: CANDIDATE_CALL_ID, outputText: JSON.stringify({ outputs: [{ sample_id: 'sample-1', segments: ['甲', '乙'] }] }) },
      ],
    })
    expect(prepareCall).toHaveBeenCalledTimes(2)
    expect(owningAgent.session.append).toHaveBeenCalledWith(
      'prompt-optimization/evaluation-llm-request',
      expect.objectContaining({ evaluatorTemperature: 0.25, evaluatorReasoningEffort: 'high' }),
    )
    await ctx.fiber.dispose()
  })

  it('uses defaults and rejects missing or unbounded model routes', async () => {
    const defaulted = await boot()
    const prepared = await defaulted.ctx.promptOptimizationEvaluators.prepare('advisory', agent(), {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })
    expect(defaulted.resolveCallConfig).toHaveBeenCalledWith({
      provider: 'provider-1', model: 'model-1', maxTokens: 4096,
    }, undefined)
    expect(prepared.executionIdentity).toEqual({ provider: 'provider-1', model: 'model-1', max_tokens: 512 })
    await defaulted.ctx.fiber.dispose()

    const missing = await boot()
    for (const options of [{ model: 'model-1' }, { provider: 'provider-1' }]) {
      await expect(missing.ctx.promptOptimizationEvaluators.prepare('advisory', agent(options), {
        evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
      })).rejects.toMatchObject({ code: 'EVALUATOR_ROUTE_REQUIRED' })
    }
    await missing.ctx.fiber.dispose()

    const unbounded = await boot(successChunks(), {}, { provider: 'provider-1', model: 'model-1' })
    await expect(unbounded.ctx.promptOptimizationEvaluators.prepare('advisory', agent(), {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_ROUTE_REQUIRED' })
    await unbounded.ctx.fiber.dispose()
  })

  it('rejects route drift and invalid durable route identities', async () => {
    const { ctx, prepareCall } = await boot()
    const prepared = await ctx.promptOptimizationEvaluators.prepare('advisory', agent(), {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })
    prepareCall.mockResolvedValueOnce({
      config: { provider: 'provider-1', model: 'changed', maxTokens: 512 },
      retryPolicy: {}, adapterDefaults: {}, stream: async function* () {},
    })
    await expect(ctx.promptOptimizationEvaluators.execute({
      ...request(prepared.executionIdentity), evaluator: prepared,
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISMATCH' })

    for (const identity of [
      { provider: 1, model: 'model-1', max_tokens: 1 },
      { provider: 'provider-1', model: 'model-1', max_tokens: 0 },
      { provider: 'provider-1', model: 'model-1', max_tokens: 1, temperature: 3 },
      { provider: 'provider-1', model: 'model-1', max_tokens: 1, reasoning_effort: 1 },
      { provider: 'provider-1', model: 'model-1', max_tokens: 1, extra: true },
    ]) {
      await expect(ctx.promptOptimizationEvaluators.execute({
        ...request(identity as never),
        evaluator: { ...prepared, executionIdentity: identity },
      })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISMATCH' })
    }
    await ctx.fiber.dispose()
  })

  it('rejects non-text, oversized, empty, and terminal-failure streams', async () => {
    const scripts: Array<{ readonly chunks: readonly StreamChunk[]; readonly code: string }> = [
      { chunks: [{ type: 'block-start', index: 0, blockType: 'reasoning' }, { type: 'finish', reason: { kind: 'stop' } }], code: 'EVALUATOR_RESULT_INVALID' },
      { chunks: [{ type: 'reasoning-delta', index: 0, text: 'secret' }, { type: 'finish', reason: { kind: 'stop' } }], code: 'EVALUATOR_RESULT_INVALID' },
      { chunks: [{ type: 'block-end', index: 0, block: { type: 'reasoning', text: 'secret' } }, { type: 'finish', reason: { kind: 'stop' } }], code: 'EVALUATOR_RESULT_INVALID' },
      { chunks: successChunks('甲乙'), code: 'EVALUATOR_RESULT_INVALID' },
      { chunks: [{ type: 'finish', reason: { kind: 'stop' } }], code: 'EVALUATOR_RESULT_INVALID' },
      { chunks: [{ type: 'finish', reason: { kind: 'error', failure: { code: 'provider-error', message: 'failed' } } }], code: 'EVALUATOR_REQUEST_FAILED' },
      { chunks: [{ type: 'finish', reason: { kind: 'aborted', failure: { code: 'aborted', message: 'failed' } } }], code: 'EVALUATOR_REQUEST_FAILED' },
      { chunks: [{ type: 'finish', reason: { kind: 'max-tokens' } }], code: 'EVALUATOR_RESULT_INVALID' },
      { chunks: [{ type: 'finish', reason: { kind: 'tool-calls' } }], code: 'EVALUATOR_RESULT_INVALID' },
    ]
    for (const [index, script] of scripts.entries()) {
      const maxOutputBytes = index === 3 ? 1 : 10_000
      const { ctx } = await boot(script.chunks, { maxOutputBytes })
      const prepared = await ctx.promptOptimizationEvaluators.prepare('advisory', agent(), {
        evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
      })
      await expect(ctx.promptOptimizationEvaluators.execute({
        ...request(prepared.executionIdentity), evaluator: prepared,
      })).rejects.toMatchObject({ code: script.code })
      await ctx.fiber.dispose()
    }
  })

  it('logs each evaluation scope without optional route metadata', async () => {
    for (const scope of ['screen', 'development', 'protected'] as const) {
      const { ctx } = await boot()
      const owningAgent = agent()
      const prepared = await ctx.promptOptimizationEvaluators.prepare('advisory', owningAgent, {
        evaluationScope: scope,
        evaluationProfile: scope === 'screen'
          ? 'opt-train-screen-v1'
          : scope === 'development'
            ? 'dev-v1'
            : 'protected-v1',
      })
      await ctx.promptOptimizationEvaluators.execute({
        ...request(prepared.executionIdentity, { scope, agent: owningAgent }), evaluator: prepared,
      })
      expect(owningAgent.session.append).toHaveBeenCalledWith(
        scope === 'screen'
          ? 'prompt-optimization/screen-evaluation-llm-request'
          : scope === 'development'
            ? 'prompt-optimization/development-evaluation-llm-request'
            : 'prompt-optimization/protected-evaluation-llm-request',
        expect.objectContaining({ evaluatorBackendId: 'online_evaluator' }),
      )
      const loggedCalls = JSON.stringify(owningAgent.session.append.mock.calls)
      expect(loggedCalls).not.toContain('"evaluatorTemperature"')
      expect(loggedCalls).not.toContain('"evaluatorReasoningEffort"')
      await ctx.fiber.dispose()
    }
  })

  it('accepts a completed text block without preceding deltas', async () => {
    const { ctx } = await boot([
      { type: 'block-start', index: 0, blockType: 'text' },
      { type: 'block-end', index: 0, block: { type: 'text', text: '甲/乙' } },
      { type: 'finish', reason: { kind: 'stop' } },
    ])
    const prepared = await ctx.promptOptimizationEvaluators.prepare('advisory', agent(), {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })
    await expect(ctx.promptOptimizationEvaluators.execute({
      ...request(prepared.executionIdentity), evaluator: prepared,
    })).resolves.toMatchObject({ calls: [{ callId: BASELINE_CALL_ID }] })
    await ctx.fiber.dispose()
  })

  it('validates direct configuration without relying on schema coercion', async () => {
    for (const config of [
      { maxTokens: 0 },
      { maxTokens: 1.5 },
      { maxOutputBytes: 0 },
      { maxOutputBytes: 1.5 },
      { temperature: -1 },
      { temperature: Number.POSITIVE_INFINITY },
    ]) {
      const ctx = new Context()
      Object.defineProperty(ctx, 'llm', { value: {} })
      await ctx.plugin(PromptOptimizationEvaluatorRegistry, {})
      expect(() => {
        OnlineEvaluator.apply(ctx, config)
      }).toThrow()
      await ctx.fiber.dispose()
    }
  })
})
