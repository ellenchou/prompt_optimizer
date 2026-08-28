/** Prompt Optimization evaluator backend registry and deterministic selection. @module @deepseek-ai/dsh-prompt-optimization-evaluator */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { PromptOptimizationError } from '@deepseek-ai/dsh-prompt-optimization'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  PromptOptimizationEvaluatorBackendId,
} from './brand.ts'
import type {
  EvaluatorEvidenceGrade,
  EvaluatorExecutionRequest,
  EvaluatorExecutionResult,
  EvaluatorPrepareRequest,
  PreparedEvaluator,
  PromptOptimizationEvaluatorBackend,
} from './types.ts'

export { PromptOptimizationEvaluatorBackendId } from './brand.ts'
export type { PromptOptimizationEvaluatorBackendId as PromptOptimizationEvaluatorBackendIdType } from './brand.ts'
export type {
  EvaluatorCall,
  EvaluatorCallResult,
  EvaluatorEvidenceGrade,
  EvaluatorExecutionIdentity,
  EvaluatorExecutionIdentityValue,
  EvaluatorExecutionMode,
  EvaluatorExecutionRequest,
  EvaluatorExecutionResult,
  EvaluatorManifest,
  EvaluatorPrepareRequest,
  EvaluatorPrompt,
  PreparedEvaluator,
  PromptOptimizationEvaluatorBackend,
} from './types.ts'

/** Deployment-owned backend selection for advisory and authoritative evidence. */
export interface Config {
  /** Explicit backend for low-cost research probes; omitted permits unambiguous auto-selection. */
  advisoryBackend?: string
  /** Explicit backend for promotion-bearing evidence; omitted permits unambiguous auto-selection. */
  authoritativeBackend?: string
}

declare module '@deepseek-ai/cordis' {
  interface Context {
    promptOptimizationEvaluators: PromptOptimizationEvaluatorRegistry
  }
}

/** Host-plane evaluator registry shared by every Prompt Optimization Session. */
export class PromptOptimizationEvaluatorRegistry extends Service {
  static Config: z<Config> = z.object({
    advisoryBackend: z.string(),
    authoritativeBackend: z.string(),
  })

  private readonly providers = new Map<PromptOptimizationEvaluatorBackendId, PromptOptimizationEvaluatorBackend>()
  private readonly configured: Readonly<Partial<Record<EvaluatorEvidenceGrade, PromptOptimizationEvaluatorBackendId>>>

  constructor(ctx: Context, config: Config = {}) {
    super(ctx, 'promptOptimizationEvaluators')
    this.configured = {
      ...config.advisoryBackend === undefined
        ? {}
        : { advisory: validateBackendId(config.advisoryBackend) },
      ...config.authoritativeBackend === undefined
        ? {}
        : { authoritative: validateBackendId(config.authoritativeBackend) },
    }
  }

  /**
   * Register one evaluator backend for the calling plugin's lifetime.
   * @param provider - backend descriptor and implementation.
   * @returns an idempotent disposer that removes this exact registration.
   */
  register(provider: PromptOptimizationEvaluatorBackend): () => void {
    validateBackend(provider)
    if (this.providers.has(provider.id)) {
      throw evaluatorError(
        `Prompt Optimization evaluator backend "${provider.id}" is already registered`,
        'EVALUATOR_BACKEND_DUPLICATE',
      )
    }
    const dispose = this.ctx.effect(function* (this: PromptOptimizationEvaluatorRegistry) {
      this.providers.set(provider.id, provider)
      yield () => { this.providers.delete(provider.id) }
    }.bind(this), 'promptOptimizationEvaluators.register()')
    return () => void dispose()
  }

  /**
   * Select one backend by evidence authority and freeze its non-secret execution identity.
   * @param grade - advisory or authoritative evidence required by the caller.
   * @param agent - exact live Agent whose route may participate in provider preparation.
   * @param request - Evaluation profile and caller-owned cancellation.
   * @returns the immutable backend identity persisted with the Evaluation Run.
   */
  async prepare(
    grade: EvaluatorEvidenceGrade,
    agent: Agent,
    request: EvaluatorPrepareRequest,
  ): Promise<PreparedEvaluator> {
    const provider = this.resolve(grade)
    const executionIdentity = await provider.prepare(agent, request)
    validateExecutionIdentity(executionIdentity)
    return Object.freeze({
      backendId: provider.id,
      evidenceGrade: provider.evidenceGrade,
      executionMode: provider.executionMode,
      executionIdentity: Object.freeze({ ...executionIdentity }),
    })
  }

  /**
   * Execute private paired work through the exact backend frozen by the Kernel.
   * @param request - complete private work and frozen backend identity.
   * @returns exactly one non-empty output for every requested call.
   */
  async execute(request: EvaluatorExecutionRequest): Promise<EvaluatorExecutionResult> {
    const provider = this.providers.get(request.evaluator.backendId)
    if (provider === undefined) {
      throw evaluatorError(
        `Prompt Optimization evaluator backend "${request.evaluator.backendId}" is not registered`,
        'EVALUATOR_BACKEND_MISSING',
      )
    }
    if (!provider.available()) {
      throw evaluatorError(
        `Prompt Optimization evaluator backend "${provider.id}" is unavailable`,
        'EVALUATOR_BACKEND_UNAVAILABLE',
      )
    }
    if (provider.evidenceGrade !== request.evaluator.evidenceGrade
      || provider.executionMode !== request.evaluator.executionMode) {
      throw evaluatorError(
        `Prompt Optimization evaluator backend "${provider.id}" metadata changed after preparation`,
        'EVALUATOR_BACKEND_MISMATCH',
      )
    }
    const result = await provider.execute(request)
    validateExecutionResult(request, result)
    return result
  }

  /** Resolve one usable provider without relying on registration order. */
  private resolve(grade: EvaluatorEvidenceGrade): PromptOptimizationEvaluatorBackend {
    const configuredId = this.configured[grade]
    if (configuredId !== undefined) {
      const provider = this.providers.get(configuredId)
      if (provider === undefined) {
        throw evaluatorError(
          `configured ${grade} Prompt Optimization evaluator backend "${configuredId}" is not registered`,
          'EVALUATOR_BACKEND_MISSING',
        )
      }
      if (provider.evidenceGrade !== grade) {
        throw evaluatorError(
          `configured Prompt Optimization evaluator backend "${configuredId}" provides ${provider.evidenceGrade} evidence, not ${grade} evidence`,
          'EVALUATOR_BACKEND_MISMATCH',
        )
      }
      if (!provider.available()) {
        throw evaluatorError(
          `configured Prompt Optimization evaluator backend "${configuredId}" is unavailable`,
          'EVALUATOR_BACKEND_UNAVAILABLE',
        )
      }
      return provider
    }
    const usable = [...this.providers.values()]
      .filter(provider => provider.evidenceGrade === grade && provider.available())
      .sort((left, right) => left.id.localeCompare(right.id))
    const [single] = usable
    if (single === undefined) {
      throw evaluatorError(
        `no usable ${grade} Prompt Optimization evaluator backend is registered`,
        'EVALUATOR_BACKEND_UNAVAILABLE',
      )
    }
    if (usable.length > 1) {
      throw evaluatorError(
        `multiple usable ${grade} Prompt Optimization evaluator backends are registered (${usable.map(provider => provider.id).join(', ')}); configure one explicitly`,
        'EVALUATOR_BACKEND_AMBIGUOUS',
      )
    }
    return single
  }
}

/** Validate the stable provider identifier at the plugin configuration boundary. */
function validateBackendId(value: string): PromptOptimizationEvaluatorBackendId {
  if (!/^[a-z0-9][a-z0-9._-]{0,127}$/.test(value)) {
    throw evaluatorError(
      'Prompt Optimization evaluator backend ids must use 1-128 lowercase characters from [a-z0-9._-]',
      'EVALUATOR_BACKEND_INVALID',
    )
  }
  return PromptOptimizationEvaluatorBackendId(value)
}

/** Validate one same-process provider registration before publishing it. */
function validateBackend(provider: PromptOptimizationEvaluatorBackend): void {
  validateBackendId(provider.id)
  if (typeof provider.supportsCancellation !== 'boolean' || typeof provider.supportsRecovery !== 'boolean') {
    throw evaluatorError('Prompt Optimization evaluator capability flags are invalid', 'EVALUATOR_BACKEND_INVALID')
  }
}

/** Validate bounded JSON-safe execution identity before it crosses into durable storage. */
function validateExecutionIdentity(identity: Readonly<Record<string, string | number | boolean>>): void {
  const entries = Object.entries(identity)
  if (entries.length === 0 || entries.length > 32) {
    throw evaluatorError('Prompt Optimization evaluator execution identity must contain 1-32 fields', 'EVALUATOR_BACKEND_INVALID')
  }
  for (const [key, value] of entries) {
    if (!/^[a-z][a-z0-9_]{0,63}$/.test(key)) {
      throw evaluatorError('Prompt Optimization evaluator execution identity contains an invalid field name', 'EVALUATOR_BACKEND_INVALID')
    }
    if (typeof value === 'string') {
      if (value.length === 0 || value !== value.trim() || Buffer.byteLength(value, 'utf8') > 1024) {
        throw evaluatorError('Prompt Optimization evaluator execution identity contains an invalid string', 'EVALUATOR_BACKEND_INVALID')
      }
    } else if (typeof value === 'number' && !Number.isFinite(value)) {
      throw evaluatorError('Prompt Optimization evaluator execution identity contains an invalid number', 'EVALUATOR_BACKEND_INVALID')
    }
  }
}

/** Validate that a backend neither drops nor fabricates call results. */
function validateExecutionResult(
  request: EvaluatorExecutionRequest,
  result: EvaluatorExecutionResult,
): void {
  const expected = new Set(request.calls.map(call => call.callId))
  const seen = new Set<string>()
  if (result.calls.length !== expected.size) {
    throw evaluatorError('Prompt Optimization evaluator returned an incomplete call set', 'EVALUATOR_RESULT_INVALID')
  }
  for (const call of result.calls) {
    if (!expected.has(call.callId) || seen.has(call.callId) || call.outputText.length === 0) {
      throw evaluatorError('Prompt Optimization evaluator returned an invalid call result', 'EVALUATOR_RESULT_INVALID')
    }
    seen.add(call.callId)
  }
}

/** Construct one model-safe evaluator capability error. */
function evaluatorError(message: string, code:
  | 'EVALUATOR_BACKEND_DUPLICATE'
  | 'EVALUATOR_BACKEND_INVALID'
  | 'EVALUATOR_BACKEND_MISSING'
  | 'EVALUATOR_BACKEND_UNAVAILABLE'
  | 'EVALUATOR_BACKEND_AMBIGUOUS'
  | 'EVALUATOR_BACKEND_MISMATCH'
  | 'EVALUATOR_RESULT_INVALID'): PromptOptimizationError {
  return new PromptOptimizationError(message, code)
}


/** One private segmentation sample decoded from the Kernel-owned evaluator request. */
export interface SegmentationEvaluationSample {
  readonly sampleId: string
  readonly input: string
  readonly index: number
}

/**
 * Parse the exact private sample list shared by online and batch evaluators.
 * @param userPrompt - Kernel-owned serialized request containing no expected outputs.
 * @param expectedCount - sample count frozen in the immutable manifest.
 * @returns validated samples in manifest order.
 */
export function parseSegmentationEvaluationSamples(
  userPrompt: string,
  expectedCount: number,
): readonly SegmentationEvaluationSample[] {
  let value: unknown
  try {
    value = JSON.parse(userPrompt)
  } catch {
    throw evaluatorError('Prompt Optimization evaluator received an invalid private sample request', 'EVALUATOR_RESULT_INVALID')
  }
  if (!isRecord(value) || Object.keys(value).sort().join(',') !== 'samples,task'
    || value.task !== 'segment each input into contiguous spans' || !Array.isArray(value.samples)
    || !Number.isSafeInteger(expectedCount) || expectedCount < 1 || value.samples.length !== expectedCount) {
    throw evaluatorError('Prompt Optimization evaluator received an unsupported private sample request', 'EVALUATOR_RESULT_INVALID')
  }
  const seen = new Set<string>()
  return value.samples.map((raw, index) => {
    if (!isRecord(raw) || Object.keys(raw).sort().join(',') !== 'input,sample_id'
      || typeof raw.sample_id !== 'string' || !/^[A-Za-z0-9][A-Za-z0-9._:-]{0,255}$/.test(raw.sample_id)
      || typeof raw.input !== 'string' || raw.input.length === 0
      || Buffer.byteLength(raw.input, 'utf8') > 1_048_576 || seen.has(raw.sample_id)) {
      throw evaluatorError('Prompt Optimization evaluator received an invalid private sample', 'EVALUATOR_RESULT_INVALID')
    }
    seen.add(raw.sample_id)
    return { sampleId: raw.sample_id, input: raw.input, index }
  })
}

/**
 * Decode the original slash-separated segmentation protocol without accepting prose or rewrites.
 * @param output - exact model text for one sample.
 * @param input - original sample text that the decoded tokens must reconstruct.
 * @returns decoded tokens, or `null` when format or reconstruction is invalid.
 */
export function parseSegmentationOutput(output: string, input: string): readonly string[] | null {
  if (output.length === 0 || output.includes('\n') || output.includes('\r')) return null
  const segments: string[] = []
  let current = ''
  for (let index = 0; index < output.length;) {
    const character = output.charAt(index)
    if (character !== '/') {
      current += character
      index += 1
      continue
    }
    if (output[index + 1] === '/') {
      current += '/'
      index += 2
      continue
    }
    if (current.length === 0) return null
    segments.push(current)
    current = ''
    index += 1
  }
  if (current.length === 0) return null
  segments.push(current)
  return segments.join('') === input ? segments : null
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export default PromptOptimizationEvaluatorRegistry
