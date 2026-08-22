/**
 * Local Prompt Optimization provider over the repository-owned Python kernel.
 * @module @deepseek-ai/dsh-prompt-optimization-local
 */

import { Context, Service } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { resolve } from 'node:path'
import {
  PromptOptimizationError,
  PromptOptimizationService,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
  type PromptOptimizationErrorCode,
  type PromptOptimizationErrorDetail,
} from '@deepseek-ai/dsh-prompt-optimization'
import type { SubprocessHandle, SubprocessOutputReader } from '@deepseek-ai/dsh-subprocess'
import { deadline, MAX_TIMER_DELAY_MS, timeoutOf } from '@deepseek-ai/dsh-timeout'
import { parseHypothesisAction, parseObservation, parseResponse } from './protocol.ts'

const DEFAULT_TIMEOUT_MS = 30_000
const DEFAULT_MAX_OUTPUT_BYTES = 262_144
const DEFAULT_GRACE_MS = 3_000
const TIMEOUT_CODE = 'PROMPT_OPTIMIZATION_RPC_TIMEOUT'

/** Trusted deployment configuration for the local deterministic kernel. */
export interface Config {
  /** Python executable selected by the deployment, default `python3`. */
  pythonExecutable?: string
  /** Repository-owned module root containing `prompt_optimizer_kernel`. */
  kernelRoot: string
  /** SQLite study database path; resolved from the Harness process cwd. */
  databasePath: string
  /** Optional trusted seed imported idempotently before the service becomes injectable. */
  seedFile?: string
  /** Per-request timeout in milliseconds. */
  timeoutMs?: number
  /** Complete stdout and diagnostic-tail byte cap. */
  maxOutputBytes?: number
  /** Process-tree termination grace in milliseconds. */
  graceMs?: number
}

interface ResolvedConfig {
  readonly pythonExecutable: string
  readonly kernelRoot: string
  readonly databasePath: string
  readonly seedFile?: string
  readonly timeoutMs: number
  readonly maxOutputBytes: number
  readonly graceMs: number
}

/** Local Python-backed implementation of `ctx.promptOptimization`. */
export class LocalPromptOptimizationService extends PromptOptimizationService {
  static inject = ['subprocess']

  static Config: z<Config> = z.object({
    pythonExecutable: z.string().default('python3'),
    kernelRoot: z.string().required(),
    databasePath: z.string().required(),
    seedFile: z.string(),
    timeoutMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_TIMEOUT_MS),
    maxOutputBytes: z.number().step(1).min(1).default(DEFAULT_MAX_OUTPUT_BYTES),
    graceMs: z.number().min(1).max(MAX_TIMER_DELAY_MS).default(DEFAULT_GRACE_MS),
  })

  private readonly config: ResolvedConfig
  private readonly disposed = new AbortController()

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

  async observe(request: ObserveRequest): Promise<Observation> {
    const response = await this.rpc('observe', {
      study_id: request.studyId,
      ...request.expectedRevision === undefined ? {} : { expected_revision: request.expectedRevision },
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
    this.ctx.emit('prompt-optimization/observed', observation)
    return observation
  }

  async commitHypothesis(request: HypothesisRequest): Promise<HypothesisAction> {
    const response = await this.rpc('hypothesis', hypothesisParams(request), request.signal)
    let action: HypothesisAction
    try {
      action = parseHypothesisAction(response)
    } catch {
      throw new PromptOptimizationError(
        'prompt optimization backend returned an invalid hypothesis action',
        'BACKEND_PROTOCOL_ERROR',
      )
    }
    this.ctx.emit('prompt-optimization/hypothesis-committed', action)
    return action
  }

  private async rpc(method: string, params: Record<string, unknown>, signal?: AbortSignal): Promise<unknown> {
    const parentSignal = signal === undefined
      ? this.disposed.signal
      : AbortSignal.any([signal, this.disposed.signal])
    using d = deadline(parentSignal, this.config.timeoutMs, TIMEOUT_CODE)
    const request = JSON.stringify({ version: 1, method, params })
    const collect = { maxBytes: this.config.maxOutputBytes }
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
        if (timeoutOf(d.signal, TIMEOUT_CODE) !== undefined) {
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

function hypothesisParams(request: HypothesisRequest): Record<string, unknown> {
  const common = {
    study_id: request.studyId,
    expected_revision: request.expectedRevision,
    idempotency_key: request.idempotencyKey,
    operation: request.operation,
    hypothesis_id: request.hypothesisId,
    evidence_refs: request.evidenceRefs,
    rationale: request.rationale,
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

function resolveConfig(config: Config): ResolvedConfig {
  const pythonExecutable = config.pythonExecutable ?? 'python3'
  const timeoutMs = config.timeoutMs ?? DEFAULT_TIMEOUT_MS
  const maxOutputBytes = config.maxOutputBytes ?? DEFAULT_MAX_OUTPUT_BYTES
  const graceMs = config.graceMs ?? DEFAULT_GRACE_MS
  if (pythonExecutable.trim().length === 0) throw new Error('prompt-optimization-local: pythonExecutable must be non-empty')
  if (config.kernelRoot.trim().length === 0) throw new Error('prompt-optimization-local: kernelRoot must be non-empty')
  if (config.databasePath.trim().length === 0) throw new Error('prompt-optimization-local: databasePath must be non-empty')
  if (!Number.isFinite(timeoutMs) || timeoutMs <= 0 || timeoutMs > MAX_TIMER_DELAY_MS) {
    throw new Error('prompt-optimization-local: timeoutMs is outside the supported timer range')
  }
  if (!Number.isSafeInteger(maxOutputBytes) || maxOutputBytes <= 0) {
    throw new Error('prompt-optimization-local: maxOutputBytes must be a positive safe integer')
  }
  if (!Number.isFinite(graceMs) || graceMs <= 0 || graceMs > MAX_TIMER_DELAY_MS) {
    throw new Error('prompt-optimization-local: graceMs is outside the supported timer range')
  }
  return {
    pythonExecutable,
    kernelRoot: resolve(config.kernelRoot),
    databasePath: resolve(config.databasePath),
    ...config.seedFile === undefined ? {} : { seedFile: resolve(config.seedFile) },
    timeoutMs,
    maxOutputBytes,
    graceMs,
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
    'UNKNOWN_REFERENCE',
    'FORBIDDEN_ARTIFACT_REF',
    'ACTION_NOT_ALLOWED',
    'INVALID_STATE',
    'OBSERVATION_LEAK',
  ])
  return known.has(code as PromptOptimizationErrorCode)
    ? new PromptOptimizationError(message, code as PromptOptimizationErrorCode, details)
    : new PromptOptimizationError('prompt optimization backend failed', 'BACKEND_UNAVAILABLE')
}

export default LocalPromptOptimizationService
