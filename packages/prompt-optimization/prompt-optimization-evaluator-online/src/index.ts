/** Online evaluator backend over the Harness LLM runtime. @module @deepseek-ai/dsh-prompt-optimization-evaluator-online */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import {
  BlockAssembler,
  createUserMessage,
  deepFreeze,
  ReasoningEffortId,
  type FinishReason,
  type GenerateOptions,
  type LlmCallConfig,
} from '@deepseek-ai/dsh-llm'
import { createHash } from 'node:crypto'
import { isDeepStrictEqual } from 'node:util'
import {
  PromptOptimizationError,
} from '@deepseek-ai/dsh-prompt-optimization'
import {
  parseSegmentationEvaluationSamples,
  parseSegmentationOutput,
  PromptOptimizationEvaluatorBackendId,
  type EvaluatorCall,
  type EvaluatorExecutionIdentity,
  type EvaluatorExecutionRequest,
  type PromptOptimizationEvaluatorBackend,
} from '@deepseek-ai/dsh-prompt-optimization-evaluator'

const DEFAULT_MAX_TOKENS = 4_096
const DEFAULT_MAX_OUTPUT_BYTES = 131_072

/** Deployment settings for the low-latency online evaluator. */
export interface Config {
  /** Output-token limit used when the owning Agent does not set one. */
  maxTokens?: number
  /** Evidence authority assigned by the deployment; defaults to advisory. */
  evidenceGrade?: 'advisory' | 'authoritative'
  /** Optional sampling temperature frozen into every Evaluation Run. */
  temperature?: number
  /** Maximum complete UTF-8 response retained for one evaluator call. */
  maxOutputBytes?: number
}

interface ResolvedConfig {
  readonly evidenceGrade: 'advisory' | 'authoritative'
  readonly maxTokens: number
  readonly temperature?: number
  readonly maxOutputBytes: number
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'prompt-optimization-evaluator-online'
/** Services required by the online evaluator Provider. */
export const inject = ['llm', 'promptOptimizationEvaluators']

/** Configuration schema for the online evaluator Provider. */
export const Config: z<Config> = z.object({
  evidenceGrade: z.union(['advisory', 'authoritative'] as const).default('advisory'),
  maxTokens: z.number().step(1).min(1).default(DEFAULT_MAX_TOKENS),
  temperature: z.number().min(0).max(2),
  maxOutputBytes: z.number().step(1).min(1).default(DEFAULT_MAX_OUTPUT_BYTES),
})

/**
 * Register the online evaluator backend.
 * @param ctx - Host context carrying LLM and evaluator services.
 * @param config - deployment-owned evaluator authority and limits.
 */
export function apply(ctx: Context, config: Config = {}): void {
  const resolved = resolveConfig(config)
  const provider: PromptOptimizationEvaluatorBackend = {
    id: PromptOptimizationEvaluatorBackendId('online_evaluator'),
    evidenceGrade: resolved.evidenceGrade,
    executionMode: 'online',
    supportsCancellation: true,
    supportsRecovery: true,
    available: () => true,
    prepare: async (agent, request) => {
      const { provider, model } = agent.options
      if (provider === undefined || provider.length === 0 || model === undefined || model.length === 0) {
        throw new PromptOptimizationError(
          'Online Prompt Optimization evaluation requires the Agent to have an explicit provider and model',
          'EVALUATOR_ROUTE_REQUIRED',
        )
      }
      const route = await ctx.llm.resolveCallConfig({
        provider,
        model,
        maxTokens: agent.options.maxTokens ?? resolved.maxTokens,
        ...resolved.temperature === undefined ? {} : { temperature: resolved.temperature },
      }, request.signal)
      if (route.maxTokens === undefined) {
        throw new PromptOptimizationError(
          'Online Prompt Optimization evaluation requires a bounded output-token limit',
          'EVALUATOR_ROUTE_REQUIRED',
        )
      }
      return {
        provider: route.provider,
        model: route.model,
        max_tokens: route.maxTokens,
        ...route.temperature === undefined ? {} : { temperature: route.temperature },
        ...route.reasoningEffort === undefined ? {} : { reasoning_effort: route.reasoningEffort },
      }
    },
    execute: request => executeOnline(ctx, resolved, request),
  }
  ctx.promptOptimizationEvaluators.register(provider)
}

/** Execute every logical arm/repeat as deterministic sample-level model requests. */
async function executeOnline(
  ctx: Context,
  config: ResolvedConfig,
  request: EvaluatorExecutionRequest,
): Promise<{ calls: { callId: EvaluatorCall['callId']; outputText: string }[] }> {
  const route = parseRoute(request.evaluator.executionIdentity)
  const samples = parseSegmentationEvaluationSamples(request.userPrompt, request.manifest.sampleCount)
  const results: { callId: EvaluatorCall['callId']; outputText: string }[] = []
  for (const call of request.calls) {
    request.signal.throwIfAborted()
    const prompt = call.arm === 'baseline' ? request.checkpointPrompt : request.candidatePrompt
    appendRequestEvent(request, call, route, prompt)
    const outputs: { sample_id: string; segments: readonly string[] | null }[] = []
    for (const sample of samples) {
      request.signal.throwIfAborted()
      const output = await executeSample(
        ctx,
        config,
        request,
        route,
        prompt.systemPrompt,
        sample.input,
      )
      outputs.push({
        sample_id: sample.sampleId,
        segments: parseSegmentationOutput(output, sample.input),
      })
    }
    results.push({ callId: call.callId, outputText: JSON.stringify({ outputs }) })
  }
  return { calls: results }
}

/** Execute one private segmentation sample through the frozen online route. */
async function executeSample(
  ctx: Context,
  config: ResolvedConfig,
  request: EvaluatorExecutionRequest,
  route: LlmCallConfig & { readonly maxTokens: number },
  systemPrompt: string,
  input: string,
): Promise<string> {
  const prepared = await ctx.llm.prepareCall(route, request.signal)
  if (!isDeepStrictEqual(prepared.config, route)) {
    throw new PromptOptimizationError(
      'online evaluator effective route changed after durable preparation',
      'EVALUATOR_BACKEND_MISMATCH',
    )
  }
  const messages = [createUserMessage({
    content: [{ type: 'text', text: input }],
    source: { kind: 'plugin', plugin: 'dsh-prompt-optimization-evaluator-online' },
  })]
  const options: GenerateOptions = deepFreeze({
    ...prepared.config,
    messages,
    system: systemPrompt,
    sessionId: request.agent.id,
    signal: request.signal,
  })
  const assembler = new BlockAssembler()
  const blockTexts = new Map<number, string>()
  let outputBytes = 0
  for await (const chunk of prepared.stream(options)) {
    request.signal.throwIfAborted()
    switch (chunk.type) {
      case 'block-start':
        if (chunk.blockType !== 'text') throw new PromptOptimizationError('Prompt Optimization online evaluator returned non-text content', 'EVALUATOR_RESULT_INVALID')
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
        throw new PromptOptimizationError('Prompt Optimization online evaluator returned non-text content', 'EVALUATOR_RESULT_INVALID')
      case 'block-end': {
        if (chunk.block.type !== 'text') throw new PromptOptimizationError('Prompt Optimization online evaluator returned non-text content', 'EVALUATOR_RESULT_INVALID')
        const previous = blockTexts.get(chunk.index) ?? ''
        outputBytes += Buffer.byteLength(chunk.block.text, 'utf8') - Buffer.byteLength(previous, 'utf8')
        blockTexts.set(chunk.index, chunk.block.text)
        break
      }
      case 'usage':
      case 'finish':
        break
      /* v8 ignore next -- StreamChunk is a closed union emitted by the LLM runtime. */
      default:
        /* v8 ignore next -- StreamChunk is a closed union emitted by the LLM runtime. */
        assertNever(chunk)
    }
    if (outputBytes > config.maxOutputBytes) {
      throw new PromptOptimizationError(`Prompt Optimization online evaluator output exceeded ${config.maxOutputBytes} UTF-8 bytes`, 'EVALUATOR_RESULT_INVALID')
    }
    assembler.push(chunk)
  }
  request.signal.throwIfAborted()
  const failure = finishError(assembler.finish)
  if (failure !== undefined) throw failure
  const blocks = assembler.blocks()
  /* v8 ignore next -- every non-text stream variant is rejected before it reaches the assembler. */
  if (blocks.some(block => block.type !== 'text')) {
    throw new PromptOptimizationError('Prompt Optimization online evaluator returned non-text content', 'EVALUATOR_RESULT_INVALID')
  }
  const output = blocks
    .filter((block): block is Extract<(typeof blocks)[number], { type: 'text' }> => block.type === 'text')
    .map(block => block.text)
    .join('')
  if (output.length === 0) throw new PromptOptimizationError('Prompt Optimization online evaluator returned no text', 'EVALUATOR_RESULT_INVALID')
  return output
}

/** Append the scope-specific reconstruction event without including private sample content. */
function appendRequestEvent(
  request: EvaluatorExecutionRequest,
  call: EvaluatorCall,
  route: LlmCallConfig & { readonly maxTokens: number },
  prompt: EvaluatorExecutionRequest['checkpointPrompt'],
): void {
  const common = {
    version: 1 as const,
    studyId: request.studyId,
    evaluationRunId: request.evaluationRunId,
    candidateId: request.candidateId,
    attempt: request.attempt,
    callId: call.callId,
    arm: call.arm,
    repeatIndex: call.repeatIndex,
    requestTemplate: request.requestTemplate,
    promptArtifactRef: prompt.artifactRef,
    evaluatorBackendId: request.evaluator.backendId,
    evaluatorEvidenceGrade: request.evaluator.evidenceGrade,
    evaluatorExecutionMode: request.evaluator.executionMode,
    evaluatorProvider: route.provider,
    evaluatorModel: route.model,
    evaluatorMaxTokens: route.maxTokens,
    ...route.temperature === undefined ? {} : { evaluatorTemperature: route.temperature },
    ...route.reasoningEffort === undefined ? {} : { evaluatorReasoningEffort: route.reasoningEffort },
    systemPromptSha256: createHash('sha256').update(prompt.systemPrompt, 'utf8').digest('hex'),
    userPromptSha256: createHash('sha256').update(request.userPrompt, 'utf8').digest('hex'),
  }
  switch (request.evaluationScope) {
    case 'screen':
      request.agent.session.append('prompt-optimization/screen-evaluation-llm-request', {
        ...common,
        screenManifestRef: request.manifest.artifactRef,
        screenManifestSha256: request.manifest.sha256,
      })
      return
    case 'selection':
      request.agent.session.append('prompt-optimization/evaluation-llm-request', {
        ...common,
        selectionManifestRef: request.manifest.artifactRef,
        selectionManifestSha256: request.manifest.sha256,
      })
      return
    case 'development':
      request.agent.session.append('prompt-optimization/development-evaluation-llm-request', {
        ...common,
        devManifestRef: request.manifest.artifactRef,
        devManifestSha256: request.manifest.sha256,
      })
      return
    case 'protected':
      request.agent.session.append('prompt-optimization/protected-evaluation-llm-request', {
        ...common,
        protectedManifestRef: request.manifest.artifactRef,
        protectedManifestSha256: request.manifest.sha256,
      })
      return
    /* v8 ignore next -- EvaluationScope is a closed union validated at the process boundary. */
    default:
      /* v8 ignore next -- EvaluationScope is a closed union validated at the process boundary. */
      assertNever(request.evaluationScope)
  }
}

/** Parse the online backend's frozen non-secret identity. */
function parseRoute(identity: EvaluatorExecutionIdentity): LlmCallConfig & { readonly maxTokens: number } {
  const provider = identity.provider
  const model = identity.model
  const maxTokens = identity.max_tokens
  const temperature = identity.temperature
  const reasoningEffort = identity.reasoning_effort
  if (typeof provider !== 'string' || typeof model !== 'string'
    || !Number.isSafeInteger(maxTokens) || Number(maxTokens) < 1
    || (temperature !== undefined && (typeof temperature !== 'number' || temperature < 0 || temperature > 2))
    || (reasoningEffort !== undefined && typeof reasoningEffort !== 'string')) {
    throw new PromptOptimizationError(
      'online evaluator execution identity is invalid',
      'EVALUATOR_BACKEND_MISMATCH',
    )
  }
  const allowed = new Set(['provider', 'model', 'max_tokens', 'temperature', 'reasoning_effort'])
  if (Object.keys(identity).some(key => !allowed.has(key))) {
    throw new PromptOptimizationError(
      'online evaluator execution identity contains unsupported fields',
      'EVALUATOR_BACKEND_MISMATCH',
    )
  }
  return {
    provider,
    model,
    maxTokens: Number(maxTokens),
    ...temperature === undefined ? {} : { temperature },
    ...reasoningEffort === undefined ? {} : { reasoningEffort: ReasoningEffortId(reasoningEffort) },
  }
}

/** Normalize online evaluator configuration and reject invalid direct construction. */
function resolveConfig(config: Config): ResolvedConfig {
  const maxTokens = config.maxTokens ?? DEFAULT_MAX_TOKENS
  const maxOutputBytes = config.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
  if (!Number.isSafeInteger(maxTokens) || maxTokens < 1) {
    throw new Error('prompt-optimization-evaluator-online: maxTokens must be a positive safe integer')
  }
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes < 1) {
    throw new Error('prompt-optimization-evaluator-online: maxOutputBytes must be a positive safe integer')
  }
  if (config.temperature !== undefined
    && (!Number.isFinite(config.temperature) || config.temperature < 0 || config.temperature > 2)) {
    throw new Error('prompt-optimization-evaluator-online: temperature must be between 0 and 2')
  }
  const evidenceGrade = config.evidenceGrade ?? 'advisory'
  return {
    evidenceGrade,
    maxTokens,
    maxOutputBytes,
    ...config.temperature === undefined ? {} : { temperature: config.temperature },
  }
}

/** Normalize terminal model outcomes into the existing paired-evaluator failure behavior. */
function finishError(finish: FinishReason): Error | undefined {
  switch (finish.kind) {
    case 'stop':
      return undefined
    case 'error':
    case 'aborted':
      return new PromptOptimizationError(
        `Prompt Optimization online evaluator request failed (${finish.failure.code})`,
        'EVALUATOR_REQUEST_FAILED',
      )
    case 'max-tokens':
      return new PromptOptimizationError(
        'Prompt Optimization online evaluator reached its output-token limit',
        'EVALUATOR_RESULT_INVALID',
      )
    case 'tool-calls':
      return new PromptOptimizationError(
        'Prompt Optimization online evaluator unexpectedly requested a tool',
        'EVALUATOR_RESULT_INVALID',
      )
    /* v8 ignore next -- FinishReason is a closed union emitted by the LLM runtime. */
    default:
      /* v8 ignore next -- FinishReason is a closed union emitted by the LLM runtime. */
      return new Error(`Prompt Optimization online evaluator returned unsupported finish reason "${String((finish as { kind?: unknown }).kind)}"`)
  }
}

/* v8 ignore next -- called only by closed-union exhaustiveness guards above. */
function assertNever(value: never): never {
  /* v8 ignore next -- called only by closed-union exhaustiveness guards above. */
  throw new Error(`unexpected Prompt Optimization evaluator value: ${String(value)}`)
}
