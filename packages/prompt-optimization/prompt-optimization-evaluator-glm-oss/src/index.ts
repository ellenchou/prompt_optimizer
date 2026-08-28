/**
 * Durable authoritative Prompt Optimization evaluation through JDCloud GLM Batch and OSS.
 * @module @deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { credentialRef } from '@deepseek-ai/dsh-credentials'
import { PromptOptimizationError } from '@deepseek-ai/dsh-prompt-optimization'
import {
  PromptOptimizationEvaluatorBackendId,
  type EvaluatorExecutionIdentity,
  type PromptOptimizationEvaluatorBackend,
} from '@deepseek-ai/dsh-prompt-optimization-evaluator'
import { JdcloudGlmBatchClient, JdcloudOssObjectStore, type GlmOssCredentials } from './clients.ts'
import { GlmOssExecutor, type GlmExecutorConfig } from './executor.ts'
import { GlmOssLedger } from './ledger.ts'
import { parseGlmExecutionIdentity, type GlmExecutionIdentity } from './protocol.ts'

const DEFAULT_MODEL = 'GLM-5.1'
const DEFAULT_API_BASE_URL = 'http://ai-api.jdcloud.com'
const DEFAULT_REGION = 'cn-north-1'
const DEFAULT_OBJECT_PREFIX = 'prompt-optimization'
const DEFAULT_MAX_TOKENS = 4_096
const DEFAULT_MAX_REQUESTS_PER_SHARD = 2_000
const DEFAULT_MAX_SHARD_BYTES = 996_147_200
const DEFAULT_POLL_INTERVAL_MS = 60_000
const DEFAULT_MAX_WAIT_MS = 86_400_000
const DEFAULT_MAX_QUERY_FAILURES = 10
const DEFAULT_MAX_CONCURRENT_SHARDS = 8
const DEFAULT_REQUEST_TIMEOUT_MS = 30_000
const DEFAULT_CANCEL_TIMEOUT_MS = 30_000

/** Deployment settings for authoritative GLM OSS batch evaluation. */
export interface Config {
  /** Private SQLite ledger path for remote batch and sample-result recovery. */
  ledgerPath: string
  /** GLM model submitted to the JDCloud batch endpoint. */
  model?: string
  /** Batch API base URL; the JDCloud endpoint requires `http://`. */
  apiBaseUrl?: string
  /** JDCloud OSS region. */
  region?: string
  /** Public or internal S3-compatible endpoint used by this process. */
  ossEndpointMode?: 'public' | 'internal'
  /** Object-key prefix for evaluator-owned input and result directories. */
  objectPrefix?: string
  /** Credential reference containing the GLM bearer token. */
  tokenEnv?: string
  /** Credential reference containing the JDCloud access-key id. */
  accessKeyEnv?: string
  /** Credential reference containing the JDCloud secret access key. */
  secretKeyEnv?: string
  /** Credential reference containing the JDCloud OSS bucket name. */
  bucketEnv?: string
  /** Generated-token limit for each sample request. */
  maxTokens?: number
  /** Optional sampling temperature frozen into each Evaluation Run. */
  temperature?: number
  /** Maximum sample requests in one remote batch shard. */
  maxRequestsPerShard?: number
  /** Maximum UTF-8 JSONL bytes in one remote batch shard. */
  maxShardBytes?: number
  /** Delay between remote status queries. */
  pollIntervalMs?: number
  /** Maximum wait for one remote batch before the Harness Job fails. */
  maxWaitMs?: number
  /** Consecutive retryable query failures allowed for one shard. */
  maxQueryFailures?: number
  /** Maximum remote shards submitted and polled concurrently. */
  maxConcurrentShards?: number
  /** Timeout for one GLM API request. */
  requestTimeoutMs?: number
  /** Timeout for one best-effort cancellation request. */
  cancelTimeoutMs?: number
}

interface ResolvedConfig extends GlmExecutorConfig {
  readonly ledgerPath: string
  readonly model: string
  readonly apiBaseUrl: string
  readonly region: string
  readonly ossEndpointMode: 'public' | 'internal'
  readonly objectPrefix: string
  readonly tokenEnv: string
  readonly accessKeyEnv: string
  readonly secretKeyEnv: string
  readonly bucketEnv: string
  readonly maxTokens: number
  readonly temperature?: number
  readonly maxRequestsPerShard: number
  readonly maxShardBytes: number
  readonly requestTimeoutMs: number
}

/** Cordis plugin name used by loader diagnostics. */
export const name = 'prompt-optimization-evaluator-glm-oss'
/** Services required by the GLM OSS evaluator Provider. */
export const inject = ['credentials', 'promptOptimizationEvaluators']

/** Configuration schema for the GLM OSS evaluator Provider. */
export const Config: z<Config> = z.object({
  ledgerPath: z.string().required(),
  model: z.string().default(DEFAULT_MODEL),
  apiBaseUrl: z.string().default(DEFAULT_API_BASE_URL),
  region: z.string().default(DEFAULT_REGION),
  ossEndpointMode: z.union(['public', 'internal'] as const).default('public'),
  objectPrefix: z.string().default(DEFAULT_OBJECT_PREFIX),
  tokenEnv: z.string().default('GLM_TOKEN'),
  accessKeyEnv: z.string().default('JDCLOUD_AK'),
  secretKeyEnv: z.string().default('JDCLOUD_SK'),
  bucketEnv: z.string().default('GLM_BUCKET'),
  maxTokens: z.number().step(1).min(1).default(DEFAULT_MAX_TOKENS),
  temperature: z.number().min(0).max(2),
  maxRequestsPerShard: z.number().step(1).min(1).default(DEFAULT_MAX_REQUESTS_PER_SHARD),
  maxShardBytes: z.number().step(1).min(1).max(1_073_741_824).default(DEFAULT_MAX_SHARD_BYTES),
  pollIntervalMs: z.number().step(1).min(1).default(DEFAULT_POLL_INTERVAL_MS),
  maxWaitMs: z.number().step(1).min(1).default(DEFAULT_MAX_WAIT_MS),
  maxQueryFailures: z.number().step(1).min(0).default(DEFAULT_MAX_QUERY_FAILURES),
  maxConcurrentShards: z.number().step(1).min(1).max(64).default(DEFAULT_MAX_CONCURRENT_SHARDS),
  requestTimeoutMs: z.number().step(1).min(1).default(DEFAULT_REQUEST_TIMEOUT_MS),
  cancelTimeoutMs: z.number().step(1).min(1).default(DEFAULT_CANCEL_TIMEOUT_MS),
})

/**
 * Register the durable authoritative GLM OSS evaluator.
 * @param ctx - Host context carrying credentials and evaluator registry.
 * @param config - deployment-owned remote, credential-reference, and ledger settings.
 */
export async function apply(ctx: Context, config: Config): Promise<void> {
  const resolved = resolveConfig(config)
  const ledger = await GlmOssLedger.open(resolved.ledgerPath)
  const executor = new GlmOssExecutor(ledger, resolved, async (identity) => {
    assertIdentityMatchesConfig(identity, resolved)
    const credentials = await resolveCredentials(ctx, resolved)
    if (credentials.bucket !== identity.bucket) {
      throw new PromptOptimizationError(
        'GLM OSS bucket changed after Evaluation preparation',
        'EVALUATOR_BACKEND_MISMATCH',
      )
    }
    const objectStore = new JdcloudOssObjectStore(credentials, identity.region, identity.oss_endpoint_mode)
    return {
      objectStore,
      batchClient: new JdcloudGlmBatchClient(
        credentials.token,
        identity.model,
        identity.api_base_url,
        resolved.requestTimeoutMs,
      ),
    }
  })
  const provider: PromptOptimizationEvaluatorBackend = {
    id: PromptOptimizationEvaluatorBackendId('glm_oss_evaluator'),
    evidenceGrade: 'authoritative',
    executionMode: 'batch',
    supportsCancellation: true,
    supportsRecovery: true,
    available: () => true,
    prepare: async (_agent, request): Promise<EvaluatorExecutionIdentity> => {
      request.signal?.throwIfAborted()
      const credentials = await resolveCredentials(ctx, resolved)
      request.signal?.throwIfAborted()
      return {
        request_format: 'glm-chat-batch-v1',
        model: resolved.model,
        max_tokens: resolved.maxTokens,
        ...resolved.temperature === undefined ? {} : { temperature: resolved.temperature },
        api_base_url: resolved.apiBaseUrl,
        bucket: credentials.bucket,
        region: resolved.region,
        oss_endpoint_mode: resolved.ossEndpointMode,
        object_prefix: resolved.objectPrefix,
        max_requests_per_shard: resolved.maxRequestsPerShard,
        max_shard_bytes: resolved.maxShardBytes,
      }
    },
    execute: request => executor.execute(request),
  }
  ctx.promptOptimizationEvaluators.register(provider)
  ctx.effect(() => async () => { await executor.close() }, 'prompt-optimization-evaluator-glm-oss teardown')
}

async function resolveCredentials(ctx: Context, config: ResolvedConfig): Promise<GlmOssCredentials> {
  const [token, accessKeyId, secretAccessKey, bucket] = await Promise.all([
    requireCredential(ctx, config.tokenEnv),
    requireCredential(ctx, config.accessKeyEnv),
    requireCredential(ctx, config.secretKeyEnv),
    requireCredential(ctx, config.bucketEnv),
  ])
  if (!/^[a-z0-9][a-z0-9.-]{1,126}$/.test(bucket)) {
    throw new PromptOptimizationError('configured GLM OSS bucket name is invalid', 'EVALUATOR_BACKEND_UNAVAILABLE')
  }
  return { token, accessKeyId, secretAccessKey, bucket }
}

async function requireCredential(ctx: Context, reference: string): Promise<string> {
  const resolved = await ctx.credentials.resolve(credentialRef(reference))
  if (resolved === undefined || resolved.value.length === 0) {
    throw new PromptOptimizationError(
      `Prompt Optimization evaluator credential "${reference}" is not configured`,
      'EVALUATOR_CREDENTIAL_UNAVAILABLE',
    )
  }
  return resolved.value
}

function resolveConfig(config: Config): ResolvedConfig {
  const resolved: ResolvedConfig = {
    ledgerPath: requireNonEmpty(config.ledgerPath, 'ledgerPath'),
    model: requireNonEmpty(config.model ?? DEFAULT_MODEL, 'model'),
    apiBaseUrl: normalizeApiBaseUrl(config.apiBaseUrl ?? DEFAULT_API_BASE_URL),
    region: requirePattern(config.region ?? DEFAULT_REGION, 'region', /^[a-z0-9-]{2,64}$/),
    ossEndpointMode: config.ossEndpointMode ?? 'public',
    objectPrefix: requirePattern(
      config.objectPrefix ?? DEFAULT_OBJECT_PREFIX,
      'objectPrefix',
      /^[A-Za-z0-9][A-Za-z0-9/_-]{0,255}$/,
    ),
    tokenEnv: credentialRef(config.tokenEnv ?? 'GLM_TOKEN'),
    accessKeyEnv: credentialRef(config.accessKeyEnv ?? 'JDCLOUD_AK'),
    secretKeyEnv: credentialRef(config.secretKeyEnv ?? 'JDCLOUD_SK'),
    bucketEnv: credentialRef(config.bucketEnv ?? 'GLM_BUCKET'),
    maxTokens: positiveInteger(config.maxTokens ?? DEFAULT_MAX_TOKENS, 'maxTokens'),
    maxRequestsPerShard: positiveInteger(
      config.maxRequestsPerShard ?? DEFAULT_MAX_REQUESTS_PER_SHARD,
      'maxRequestsPerShard',
    ),
    maxShardBytes: boundedInteger(config.maxShardBytes ?? DEFAULT_MAX_SHARD_BYTES, 'maxShardBytes', 1_073_741_824),
    pollIntervalMs: positiveInteger(config.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS, 'pollIntervalMs'),
    maxWaitMs: positiveInteger(config.maxWaitMs ?? DEFAULT_MAX_WAIT_MS, 'maxWaitMs'),
    maxQueryFailures: nonNegativeInteger(config.maxQueryFailures ?? DEFAULT_MAX_QUERY_FAILURES, 'maxQueryFailures'),
    maxConcurrentShards: boundedInteger(
      config.maxConcurrentShards ?? DEFAULT_MAX_CONCURRENT_SHARDS,
      'maxConcurrentShards',
      64,
    ),
    requestTimeoutMs: positiveInteger(config.requestTimeoutMs ?? DEFAULT_REQUEST_TIMEOUT_MS, 'requestTimeoutMs'),
    cancelTimeoutMs: positiveInteger(config.cancelTimeoutMs ?? DEFAULT_CANCEL_TIMEOUT_MS, 'cancelTimeoutMs'),
    ...config.temperature === undefined ? {} : { temperature: validTemperature(config.temperature) },
  }
  if (resolved.objectPrefix.endsWith('/')) {
    throw new Error('prompt-optimization-evaluator-glm-oss: objectPrefix cannot end with /')
  }
  return resolved
}

function assertIdentityMatchesConfig(identity: GlmExecutionIdentity, config: ResolvedConfig): void {
  const expected = parseGlmExecutionIdentity({
    request_format: 'glm-chat-batch-v1',
    model: config.model,
    max_tokens: config.maxTokens,
    ...config.temperature === undefined ? {} : { temperature: config.temperature },
    api_base_url: config.apiBaseUrl,
    bucket: identity.bucket,
    region: config.region,
    oss_endpoint_mode: config.ossEndpointMode,
    object_prefix: config.objectPrefix,
    max_requests_per_shard: config.maxRequestsPerShard,
    max_shard_bytes: config.maxShardBytes,
  })
  if (canonicalIdentity(identity) !== canonicalIdentity(expected)) {
    throw new PromptOptimizationError(
      'GLM OSS evaluator configuration changed after Evaluation preparation',
      'EVALUATOR_BACKEND_MISMATCH',
    )
  }
}


function canonicalIdentity(identity: GlmExecutionIdentity): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(identity).sort(([left], [right]) => left.localeCompare(right)),
  ))
}

function normalizeApiBaseUrl(value: string): string {
  const text = requireNonEmpty(value, 'apiBaseUrl').replace(/\/+$/, '')
  let url: URL
  try {
    url = new URL(text)
  } catch {
    throw new Error('prompt-optimization-evaluator-glm-oss: apiBaseUrl must be an absolute HTTP URL')
  }
  if ((url.protocol !== 'http:' && url.protocol !== 'https:') || url.username !== '' || url.password !== ''
    || url.pathname !== '/' || url.search !== '' || url.hash !== '') {
    throw new Error('prompt-optimization-evaluator-glm-oss: apiBaseUrl must be an origin-only HTTP URL')
  }
  if (url.hostname === 'ai-api.jdcloud.com' && url.protocol !== 'http:') {
    throw new Error('prompt-optimization-evaluator-glm-oss: ai-api.jdcloud.com batch requests require http://')
  }
  return url.origin
}

function requireNonEmpty(value: string, field: string): string {
  if (value.length === 0 || value !== value.trim()) {
    throw new Error(`prompt-optimization-evaluator-glm-oss: ${field} must be non-empty and trimmed`)
  }
  return value
}

function requirePattern(value: string, field: string, pattern: RegExp): string {
  const text = requireNonEmpty(value, field)
  if (!pattern.test(text)) throw new Error(`prompt-optimization-evaluator-glm-oss: ${field} is invalid`)
  return text
}

function positiveInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 1) {
    throw new Error(`prompt-optimization-evaluator-glm-oss: ${field} must be a positive safe integer`)
  }
  return value
}

function nonNegativeInteger(value: number, field: string): number {
  if (!Number.isSafeInteger(value) || value < 0) {
    throw new Error(`prompt-optimization-evaluator-glm-oss: ${field} must be a non-negative safe integer`)
  }
  return value
}

function boundedInteger(value: number, field: string, maximum: number): number {
  const integer = positiveInteger(value, field)
  if (integer > maximum) throw new Error(`prompt-optimization-evaluator-glm-oss: ${field} cannot exceed ${maximum}`)
  return integer
}

function validTemperature(value: number): number {
  if (!Number.isFinite(value) || value < 0 || value > 2) {
    throw new Error('prompt-optimization-evaluator-glm-oss: temperature must be between 0 and 2')
  }
  return value
}
