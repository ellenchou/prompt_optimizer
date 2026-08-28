import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  CredentialProvider,
  type CredentialInfo,
  type CredentialRef,
  type ResolvedCredential,
} from '@deepseek-ai/dsh-credentials'
import PromptOptimizationEvaluatorRegistry from '@deepseek-ai/dsh-prompt-optimization-evaluator'
import * as GlmOssEvaluator from '../src/index.ts'
import { executionRequest } from './fixtures.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

class MemoryCredentials extends CredentialProvider {
  onResolve: (() => void) | undefined

  constructor(ctx: Context, private readonly values: Readonly<Record<string, string>>) {
    super(ctx)
  }

  override resolve(ref: CredentialRef): Promise<ResolvedCredential | undefined> {
    this.onResolve?.()
    const value = this.values[ref]
    return Promise.resolve(value === undefined ? undefined : { value, source: 'memory' })
  }

  override describe(ref: CredentialRef): Promise<CredentialInfo> {
    return Promise.resolve({ configured: this.values[ref] !== undefined, writable: false })
  }

  override set(): Promise<void> {
    return Promise.reject(new Error('read only'))
  }

  override unset(): Promise<void> {
    return Promise.reject(new Error('read only'))
  }
}

async function ledgerPath(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-glm-oss-provider-'))
  roots.push(root)
  return join(root, 'ledger.sqlite3')
}

async function boot(values: Readonly<Record<string, string>>, config: Omit<GlmOssEvaluator.Config, 'ledgerPath'> = {}) {
  const ctx = new Context()
  await ctx.plugin(MemoryCredentials, values)
  await ctx.plugin(PromptOptimizationEvaluatorRegistry, { authoritativeBackend: 'glm_oss_evaluator' })
  const provider = await ctx.plugin(GlmOssEvaluator, { ledgerPath: await ledgerPath(), ...config })
  return { ctx, provider, credentialProvider: ctx.credentials as MemoryCredentials }
}

async function bootDirect(values: Readonly<Record<string, string>>, config: GlmOssEvaluator.Config) {
  const ctx = new Context()
  await ctx.plugin(MemoryCredentials, values)
  await ctx.plugin(PromptOptimizationEvaluatorRegistry, { authoritativeBackend: 'glm_oss_evaluator' })
  await GlmOssEvaluator.apply(ctx, config)
  return ctx
}

const credentials = {
  GLM_TOKEN: 'token',
  JDCLOUD_AK: 'access-key',
  JDCLOUD_SK: 'secret-key',
  GLM_BUCKET: 'prompt-optimization-bucket',
}

describe('GLM OSS evaluator Provider', () => {
  it('freezes an authoritative batch identity after resolving every credential', async () => {
    const { ctx } = await boot(credentials)
    await expect(ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).resolves.toEqual({
      backendId: 'glm_oss_evaluator',
      evidenceGrade: 'authoritative',
      executionMode: 'batch',
      executionIdentity: {
        request_format: 'glm-chat-batch-v1',
        model: 'GLM-5.1',
        max_tokens: 4096,
        api_base_url: 'http://ai-api.jdcloud.com',
        bucket: 'prompt-optimization-bucket',
        region: 'cn-north-1',
        oss_endpoint_mode: 'public',
        object_prefix: 'prompt-optimization',
        max_requests_per_shard: 2000,
        max_shard_bytes: 996147200,
      },
    })
    await ctx.fiber.dispose()
  })

  it('applies runtime defaults when invoked without schema-expanded optional fields', async () => {
    const ctx = await bootDirect(credentials, { ledgerPath: await ledgerPath() })
    await expect(ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).resolves.toMatchObject({
      executionIdentity: {
        model: 'GLM-5.1',
        max_tokens: 4096,
        api_base_url: 'http://ai-api.jdcloud.com',
        region: 'cn-north-1',
        oss_endpoint_mode: 'public',
        object_prefix: 'prompt-optimization',
        max_requests_per_shard: 2000,
        max_shard_bytes: 996147200,
      },
    })
    await ctx.fiber.dispose()
  })

  it('freezes explicit deployment settings including temperature', async () => {
    const { ctx } = await boot(credentials, {
      model: 'GLM-custom',
      apiBaseUrl: 'https://gateway.example.test/',
      region: 'cn-east-2',
      ossEndpointMode: 'internal',
      objectPrefix: 'custom/prefix',
      tokenEnv: 'GLM_TOKEN',
      accessKeyEnv: 'JDCLOUD_AK',
      secretKeyEnv: 'JDCLOUD_SK',
      bucketEnv: 'GLM_BUCKET',
      maxTokens: 512,
      temperature: 0.25,
      maxRequestsPerShard: 10,
      maxShardBytes: 1_000,
      pollIntervalMs: 2,
      maxWaitMs: 3,
      maxQueryFailures: 0,
      maxConcurrentShards: 1,
      requestTimeoutMs: 4,
      cancelTimeoutMs: 5,
    })
    const prepared = await ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'screen', evaluationProfile: 'opt-train-screen-v1',
    })
    expect(prepared).toMatchObject({
      executionIdentity: {
        model: 'GLM-custom',
        api_base_url: 'https://gateway.example.test',
        region: 'cn-east-2',
        oss_endpoint_mode: 'internal',
        object_prefix: 'custom/prefix',
        max_tokens: 512,
        temperature: 0.25,
        max_requests_per_shard: 10,
        max_shard_bytes: 1_000,
      },
    })
    const fixture = executionRequest()
    await expect(ctx.promptOptimizationEvaluators.execute({
      ...fixture.request,
      evaluator: { ...prepared, executionIdentity: { ...prepared.executionIdentity, model: 'drifted' } },
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISMATCH' })
    await ctx.fiber.dispose()
  })

  it('fails preparation before Kernel mutation when a required credential is missing', async () => {
    const { ctx } = await boot({ ...credentials, GLM_TOKEN: '' })
    await expect(ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_CREDENTIAL_UNAVAILABLE' })
    await ctx.fiber.dispose()
  })

  it('rejects an invalid bucket and preserves preparation cancellation', async () => {
    const invalidBucket = await boot({ ...credentials, GLM_BUCKET: 'Invalid_Bucket' })
    await expect(invalidBucket.ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_UNAVAILABLE' })
    await invalidBucket.ctx.fiber.dispose()

    const cancelled = await boot(credentials)
    const before = new AbortController()
    before.abort(new Error('cancelled before credentials'))
    await expect(cancelled.ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1', signal: before.signal,
    })).rejects.toThrow('cancelled before credentials')

    const during = new AbortController()
    cancelled.credentialProvider.onResolve = () => { during.abort(new Error('cancelled during credentials')) }
    await expect(cancelled.ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1', signal: during.signal,
    })).rejects.toThrow('cancelled during credentials')
    await cancelled.ctx.fiber.dispose()
  })

  it('rejects configuration drift while accepting reordered durable identity fields', async () => {
    const { ctx } = await boot(credentials)
    const prepared = await ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })
    const mismatch = executionRequest()
    await expect(ctx.promptOptimizationEvaluators.execute({
      ...mismatch.request,
      evaluator: { ...prepared, executionIdentity: { ...prepared.executionIdentity, model: 'GLM-other' } },
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISMATCH' })

    const controller = new AbortController()
    controller.abort(new Error('stop before transport'))
    const fixture = executionRequest({ signal: controller.signal })
    const reordered = Object.fromEntries(Object.entries(prepared.executionIdentity).reverse())
    await expect(ctx.promptOptimizationEvaluators.execute({
      ...fixture.request,
      evaluator: { ...prepared, executionIdentity: reordered },
    })).rejects.not.toMatchObject({ code: 'EVALUATOR_BACKEND_MISMATCH' })
    await ctx.fiber.dispose()
  })

  it('rejects bucket drift and constructs bound clients before observing mid-resolution cancellation', async () => {
    const { ctx } = await boot(credentials)
    const prepared = await ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })

    const mismatch = executionRequest({
      identity: { ...prepared.executionIdentity, bucket: 'different-bucket' } as never,
    })
    await expect(ctx.promptOptimizationEvaluators.execute({
      ...mismatch.request,
      evaluator: { ...prepared, executionIdentity: mismatch.request.evaluator.executionIdentity },
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISMATCH' })
    await ctx.fiber.dispose()

    const cancelled = await boot(credentials)
    const cancelledPrepared = await cancelled.ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })
    const controller = new AbortController()
    cancelled.credentialProvider.onResolve = () => { controller.abort(new Error('cancelled after client construction')) }
    const fixture = executionRequest({ signal: controller.signal })
    await expect(cancelled.ctx.promptOptimizationEvaluators.execute({
      ...fixture.request,
      evaluator: cancelledPrepared,
    })).rejects.toThrow('cancelled after client construction')
    await cancelled.ctx.fiber.dispose()
  })

  it('removes the backend and closes its ledger when the provider fiber unloads', async () => {
    const { ctx, provider } = await boot(credentials)
    await provider.dispose()
    await expect(ctx.promptOptimizationEvaluators.prepare('authoritative', {} as Agent, {
      evaluationScope: 'selection', evaluationProfile: 'selection-v1',
    })).rejects.toMatchObject({ code: 'EVALUATOR_BACKEND_MISSING' })
    await ctx.fiber.dispose()
  })

  it('rejects unsafe JDCloud and shard configuration at load', async () => {
    const cases = [
      { ledgerPath: '' },
      { ledgerPath: ':memory:', model: ' ' },
      { ledgerPath: ':memory:', apiBaseUrl: 'not a url' },
      { ledgerPath: ':memory:', apiBaseUrl: 'ftp://gateway.example.test' },
      { ledgerPath: ':memory:', apiBaseUrl: 'https://user:pass@gateway.example.test' },
      { ledgerPath: ':memory:', apiBaseUrl: 'https://gateway.example.test/path' },
      { ledgerPath: ':memory:', apiBaseUrl: 'https://ai-api.jdcloud.com' },
      { ledgerPath: ':memory:', region: 'INVALID' },
      { ledgerPath: ':memory:', objectPrefix: '../escape' },
      { ledgerPath: ':memory:', objectPrefix: 'prefix/' },
      { ledgerPath: ':memory:', maxTokens: 0 },
      { ledgerPath: ':memory:', maxQueryFailures: -1 },
      { ledgerPath: ':memory:', maxShardBytes: 1_073_741_825 },
      { ledgerPath: ':memory:', maxConcurrentShards: 65 },
      { ledgerPath: ':memory:', temperature: -1 },
      { ledgerPath: ':memory:', temperature: Number.POSITIVE_INFINITY },
    ]
    for (const config of cases) {
      const ctx = new Context()
      await ctx.plugin(MemoryCredentials, credentials)
      await ctx.plugin(PromptOptimizationEvaluatorRegistry, { authoritativeBackend: 'glm_oss_evaluator' })
      await expect(GlmOssEvaluator.apply(ctx, config)).rejects.toThrow()
      await ctx.fiber.dispose()
    }
  })
})
