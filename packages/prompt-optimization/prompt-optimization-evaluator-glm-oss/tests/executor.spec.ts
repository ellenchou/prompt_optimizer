import { afterEach, describe, expect, it, vi } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { GlmRemoteError, type GlmBatchClient, type GlmObjectStore } from '../src/clients.ts'
import { GlmOssExecutor, type GlmExecutorClients } from '../src/executor.ts'
import { GlmOssLedger } from '../src/ledger.ts'
import { planGlmShards, type GlmExecutionIdentity, type PlannedGlmShard } from '../src/protocol.ts'
import {
  BASELINE_CALL_ID,
  DEFAULT_IDENTITY,
  executionRequest,
  RUN_ID,
  successfulResultLine,
} from './fixtures.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

class MemoryObjectStore implements GlmObjectStore {
  readonly objects = new Map<string, string>()
  readonly putCalls: string[] = []
  readonly getCalls: string[] = []
  putFailure?: Error
  getFailure?: Error
  onPut?: () => void
  onGet?: () => void

  async put(key: string, content: string, signal: AbortSignal): Promise<void> {
    signal.throwIfAborted()
    this.onPut?.()
    this.putCalls.push(key)
    if (this.putFailure !== undefined) throw this.putFailure
    this.objects.set(key, content)
  }

  async get(key: string, signal: AbortSignal): Promise<string> {
    signal.throwIfAborted()
    this.onGet?.()
    this.getCalls.push(key)
    if (this.getFailure !== undefined) throw this.getFailure
    const value = this.objects.get(key)
    if (value === undefined) throw new Error(`missing object ${key}`)
    return value
  }

  publicObjectUrl(key: string): string {
    return `https://objects.local/${key}`
  }

  publicPrefixUrl(prefix: string): string {
    return this.publicObjectUrl(prefix.endsWith('/') ? prefix : `${prefix}/`)
  }

  objectKeyFromUrl(value: string): string {
    const url = new URL(value)
    if (url.origin !== 'https://objects.local') throw new Error('outside object store')
    return decodeURIComponent(url.pathname.replace(/^\/+/, ''))
  }
}

class FakeBatchClient implements GlmBatchClient {
  readonly submit = vi.fn<GlmBatchClient['submit']>()
  readonly query = vi.fn<GlmBatchClient['query']>()
  readonly cancel = vi.fn<GlmBatchClient['cancel']>()
}

function executorConfig() {
  return {
    pollIntervalMs: 1,
    maxWaitMs: 2_000,
    maxQueryFailures: 2,
    maxConcurrentShards: 2,
    cancelTimeoutMs: 1_000,
  }
}

async function openFileLedger(): Promise<{ readonly path: string; readonly ledger: GlmOssLedger }> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-glm-oss-executor-'))
  roots.push(root)
  const path = join(root, 'ledger.sqlite3')
  return { path, ledger: await GlmOssLedger.open(path) }
}

function oneCallRequest(signal?: AbortSignal, attempt = 1) {
  return executionRequest({
    calls: [{ callId: BASELINE_CALL_ID, arm: 'baseline', repeatIndex: 1 }],
    attempt,
    ...signal === undefined ? {} : { signal },
  })
}

function canonicalIdentity(identity: GlmExecutionIdentity): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(identity).sort(([left], [right]) => left.localeCompare(right)),
  ))
}

function seedSubmitted(
  ledger: GlmOssLedger,
  shard: PlannedGlmShard,
  request: ReturnType<typeof oneCallRequest>['request'],
  status: 'submitting' | 'submitted' | 'running' = 'submitted',
): void {
  ledger.ensureRun(RUN_ID, request.studyId, request.candidateId, canonicalIdentity(DEFAULT_IDENTITY), request.attempt)
  ledger.ensureShard(RUN_ID, shard)
  ledger.transition(RUN_ID, shard.shardKey, ['planned'], 'uploaded')
  ledger.transition(RUN_ID, shard.shardKey, ['uploaded'], 'submitting')
  if (status === 'submitting') return
  ledger.transition(RUN_ID, shard.shardKey, ['submitting'], 'submitted', { remoteBatchId: 'batch-existing' })
  if (status === 'running') ledger.transition(RUN_ID, shard.shardKey, ['submitted'], 'running')
}

function successObject(store: MemoryObjectStore, shard: PlannedGlmShard, batchId = 'batch-1'): string {
  const key = `${shard.outputPrefixKey}${batchId}/success.jsonl`
  store.objects.set(key, `${shard.requests.map(request =>
    successfulResultLine(request, request.input.split(''))).join('\n')}\n`)
  return store.publicObjectUrl(key)
}

function clients(store: MemoryObjectStore, batch: FakeBatchClient): GlmExecutorClients {
  return { objectStore: store, batchClient: batch }
}

describe('GlmOssExecutor', () => {
  it('uploads, submits, polls only by status, persists results, and reconstructs logical calls', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const store = new MemoryObjectStore()
    const batch = new FakeBatchClient()
    const fixture = oneCallRequest()
    const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
    const outputFileUrl = successObject(store, shard!)
    batch.submit.mockResolvedValue('batch-1')
    batch.query
      .mockResolvedValueOnce({ id: 'batch-1', status: 'running' })
      .mockResolvedValueOnce({ id: 'batch-1', status: 'completed', outputFileUrl })
    batch.cancel.mockResolvedValue()
    const executor = new GlmOssExecutor(ledger, executorConfig(), async () => clients(store, batch))

    await expect(executor.execute(fixture.request)).resolves.toEqual({
      calls: [{
        callId: BASELINE_CALL_ID,
        outputText: JSON.stringify({ outputs: [
          { sample_id: 'sample-1', segments: ['甲', '乙'] },
          { sample_id: 'sample-2', segments: ['丙', '丁'] },
        ] }),
      }],
    })
    expect(store.putCalls).toEqual([shard!.inputObjectKey])
    expect(batch.submit).toHaveBeenCalledTimes(1)
    expect(batch.query).toHaveBeenCalledTimes(2)
    expect(batch.cancel).not.toHaveBeenCalled()
    expect(ledger.getShard(RUN_ID, shard!.shardKey)).toMatchObject({ status: 'completed' })
    expect(fixture.append).toHaveBeenCalledWith(
      'prompt-optimization/evaluation-llm-request',
      expect.objectContaining({
        evaluatorProvider: 'jdcloud-glm-batch',
        evaluatorModel: 'GLM-5.1',
        callId: BASELINE_CALL_ID,
      }),
    )
    await executor.close()
  })

  it('returns a completed shard from the durable ledger without upload, submit, or query', async () => {
    const { path, ledger } = await openFileLedger()
    const store = new MemoryObjectStore()
    const batch = new FakeBatchClient()
    const fixture = oneCallRequest()
    const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
    const outputFileUrl = successObject(store, shard!)
    batch.submit.mockResolvedValue('batch-1')
    batch.query.mockResolvedValue({ id: 'batch-1', status: 'completed', outputFileUrl })
    const first = new GlmOssExecutor(ledger, executorConfig(), async () => clients(store, batch))
    await first.execute(fixture.request)
    await first.close()

    const reopened = await GlmOssLedger.open(path)
    const recoveredStore = new MemoryObjectStore()
    const recoveredBatch = new FakeBatchClient()
    const recovered = new GlmOssExecutor(reopened, executorConfig(), async () => clients(recoveredStore, recoveredBatch))
    const result = await recovered.execute(fixture.request)
    expect(result.calls).toHaveLength(1)
    expect(recoveredStore.putCalls).toEqual([])
    expect(recoveredBatch.submit).not.toHaveBeenCalled()
    expect(recoveredBatch.query).not.toHaveBeenCalled()
    await recovered.close()
  })

  it('rejects new work after disposal and makes repeated close idempotent', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const executor = new GlmOssExecutor(
      ledger, executorConfig(), async () => clients(new MemoryObjectStore(), new FakeBatchClient()),
    )
    await executor.close()
    await executor.close()
    await expect(executor.execute(oneCallRequest().request)).rejects.toThrow('evaluator is disposed')
  })

  it('resumes a submitted shard from its durable batch id without resubmission', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const store = new MemoryObjectStore()
    const batch = new FakeBatchClient()
    const fixture = oneCallRequest()
    const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
    seedSubmitted(ledger, shard!, fixture.request, 'submitted')
    const outputFileUrl = successObject(store, shard!, 'batch-existing')
    batch.query.mockResolvedValue({ id: 'batch-existing', status: 'completed', outputFileUrl })
    const executor = new GlmOssExecutor(ledger, executorConfig(), async () => clients(store, batch))

    await expect(executor.execute(fixture.request)).resolves.toMatchObject({ calls: [{ callId: BASELINE_CALL_ID }] })
    expect(store.putCalls).toEqual([])
    expect(batch.submit).not.toHaveBeenCalled()
    expect(batch.query).toHaveBeenCalledWith('batch-existing', expect.any(AbortSignal))
    await executor.close()
  })

  it('does not blindly resubmit a persisted submitting intent without a batch id', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const store = new MemoryObjectStore()
    const batch = new FakeBatchClient()
    const fixture = oneCallRequest()
    const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
    seedSubmitted(ledger, shard!, fixture.request, 'submitting')
    const executor = new GlmOssExecutor(ledger, executorConfig(), async () => clients(store, batch))

    await expect(executor.execute(fixture.request)).rejects.toMatchObject({
      code: 'EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS',
    })
    expect(batch.submit).not.toHaveBeenCalled()
    expect(batch.cancel).not.toHaveBeenCalled()
    expect(ledger.getShard(RUN_ID, shard!.shardKey).status).toBe('submitting')
    await executor.close()
  })

  it('rejects terminal and unresolved cancellation ledger states without remote replay', async () => {
    for (const terminal of [
      { status: 'failed' as const, reason: 'remote_failed' },
      { status: 'cancelled' as const, reason: undefined },
    ]) {
      const ledger = await GlmOssLedger.open(':memory:')
      const fixture = oneCallRequest()
      const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
      ledger.ensureRun(RUN_ID, fixture.request.studyId, fixture.request.candidateId, canonicalIdentity(DEFAULT_IDENTITY), 1)
      ledger.ensureShard(RUN_ID, shard!)
      ledger.transition(RUN_ID, shard!.shardKey, ['planned'], terminal.status, {
        ...terminal.reason === undefined ? {} : { terminalReason: terminal.reason },
      })
      const executor = new GlmOssExecutor(
        ledger, executorConfig(), async () => clients(new MemoryObjectStore(), new FakeBatchClient()),
      )
      await expect(executor.execute(fixture.request)).rejects.toThrow(
        terminal.reason === undefined ? `terminal ${terminal.status}` : `terminal ${terminal.status}: ${terminal.reason}`,
      )
      await executor.close()
    }

    for (const withBatchId of [false, true]) {
      const ledger = await GlmOssLedger.open(':memory:')
      const fixture = oneCallRequest()
      const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
      ledger.ensureRun(RUN_ID, fixture.request.studyId, fixture.request.candidateId, canonicalIdentity(DEFAULT_IDENTITY), 1)
      ledger.ensureShard(RUN_ID, shard!)
      ledger.transition(RUN_ID, shard!.shardKey, ['planned'], 'cancel_requested', {
        ...withBatchId ? { remoteBatchId: 'batch-existing' } : {},
      })
      const executor = new GlmOssExecutor(
        ledger, executorConfig(), async () => clients(new MemoryObjectStore(), new FakeBatchClient()),
      )
      await expect(executor.execute(fixture.request)).rejects.toThrow('has a pending cancellation')
      await executor.close()
    }
  })

  it('classifies submission failures and rejects a backend that omits its batch id', async () => {
    for (const failure of [
      new GlmRemoteError('explicit rejection', false, false),
      new GlmRemoteError('retryable rejection', true, false),
      new Error('unknown submission transport'),
    ]) {
      const ledger = await GlmOssLedger.open(':memory:')
      const store = new MemoryObjectStore()
      const batch = new FakeBatchClient()
      batch.submit.mockRejectedValue(failure)
      const fixture = oneCallRequest()
      const executor = new GlmOssExecutor(ledger, executorConfig(), async () => clients(store, batch))
      if (failure instanceof GlmRemoteError) {
        await expect(executor.execute(fixture.request)).rejects.toBe(failure)
      } else {
        await expect(executor.execute(fixture.request)).rejects.toMatchObject({
          code: 'EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS',
        })
      }
      await executor.close()
    }

    const ledger = await GlmOssLedger.open(':memory:')
    const batch = new FakeBatchClient()
    batch.submit.mockResolvedValue(undefined as never)
    const executor = new GlmOssExecutor(
      ledger, executorConfig(), async () => clients(new MemoryObjectStore(), batch),
    )
    await expect(executor.execute(oneCallRequest().request)).rejects.toThrow('has no remote batch id')
    await executor.close()
  })

  it('preserves cancellation raised during upload, submission, download, and status query', async () => {
    const stages = ['upload', 'submission', 'download', 'query'] as const
    for (const stage of stages) {
      const controller = new AbortController()
      const ledger = await GlmOssLedger.open(':memory:')
      const store = new MemoryObjectStore()
      const batch = new FakeBatchClient()
      const fixture = oneCallRequest(controller.signal)
      const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
      const failure = new Error(`${stage} cancelled`)
      if (stage === 'upload') {
        store.onPut = () => { controller.abort(failure) }
        store.putFailure = failure
      } else if (stage === 'submission') {
        batch.submit.mockImplementation(async () => {
          controller.abort(failure)
          throw failure
        })
      } else {
        seedSubmitted(ledger, shard!, fixture.request, 'running')
        if (stage === 'download') {
          batch.query.mockResolvedValue({
            id: 'batch-existing', status: 'completed',
            outputFileUrl: store.publicObjectUrl(`${shard!.outputPrefixKey}batch-existing/success.jsonl`),
          })
          store.onGet = () => { controller.abort(failure) }
          store.getFailure = failure
        } else {
          batch.query.mockImplementation(async () => {
            controller.abort(failure)
            throw failure
          })
        }
      }
      const executor = new GlmOssExecutor(ledger, executorConfig(), async () => clients(store, batch))
      await expect(executor.execute(fixture.request)).rejects.toBe(failure)
      await executor.close()
    }
  })

  it('retries transient status failures and preserves the remote batch when retries are exhausted', async () => {
    const successfulLedger = await GlmOssLedger.open(':memory:')
    const successfulStore = new MemoryObjectStore()
    const successfulBatch = new FakeBatchClient()
    const successfulFixture = oneCallRequest()
    const [successfulShard] = planGlmShards(successfulFixture.request, DEFAULT_IDENTITY)
    seedSubmitted(successfulLedger, successfulShard!, successfulFixture.request)
    successfulBatch.query
      .mockRejectedValueOnce(new GlmRemoteError('retry', true, false))
      .mockResolvedValueOnce({
        id: 'batch-existing',
        status: 'completed',
        outputFileUrl: successObject(successfulStore, successfulShard!, 'batch-existing'),
      })
    const successfulExecutor = new GlmOssExecutor(
      successfulLedger, executorConfig(), async () => clients(successfulStore, successfulBatch),
    )
    const result = await successfulExecutor.execute(successfulFixture.request)
    expect(result.calls).toHaveLength(1)
    expect(successfulBatch.query).toHaveBeenCalledTimes(2)
    await successfulExecutor.close()

    const failedLedger = await GlmOssLedger.open(':memory:')
    const failedStore = new MemoryObjectStore()
    const failedBatch = new FakeBatchClient()
    const failedFixture = oneCallRequest()
    const [failedShard] = planGlmShards(failedFixture.request, DEFAULT_IDENTITY)
    seedSubmitted(failedLedger, failedShard!, failedFixture.request)
    failedBatch.query.mockRejectedValue(new GlmRemoteError('still unavailable', true, false))
    const failedExecutor = new GlmOssExecutor(
      failedLedger,
      { ...executorConfig(), maxQueryFailures: 0 },
      async () => clients(failedStore, failedBatch),
    )
    await expect(failedExecutor.execute(failedFixture.request)).rejects.toMatchObject({ code: 'EVALUATOR_QUERY_RETRY_EXHAUSTED' })
    expect(failedBatch.cancel).not.toHaveBeenCalled()
    expect(failedLedger.getShard(RUN_ID, failedShard!.shardKey).status).toBe('submitted')
    await failedExecutor.close()
  })

  it('cancels all known non-terminal remote shards when the caller aborts', async () => {
    const controller = new AbortController()
    const ledger = await GlmOssLedger.open(':memory:')
    const store = new MemoryObjectStore()
    const batch = new FakeBatchClient()
    const fixture = oneCallRequest(controller.signal)
    const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
    seedSubmitted(ledger, shard!, fixture.request, 'running')
    const queried = Promise.withResolvers<undefined>()
    batch.query.mockImplementation(async () => {
      queried.resolve(undefined)
      return { id: 'batch-existing', status: 'running' }
    })
    batch.cancel.mockResolvedValue()
    const executor = new GlmOssExecutor(
      ledger, { ...executorConfig(), pollIntervalMs: 10_000 }, async () => clients(store, batch),
    )

    const pending = executor.execute(fixture.request)
    await queried.promise
    controller.abort(new Error('owner cancelled'))
    await expect(pending).rejects.toThrow()
    expect(batch.cancel).toHaveBeenCalledWith('batch-existing', expect.any(AbortSignal))
    expect(ledger.getShard(RUN_ID, shard!.shardKey).status).toBe('cancelled')
    await executor.close()
  })

  it('cancels active remote shards before closing the executor ledger', async () => {
    const { path, ledger } = await openFileLedger()
    const store = new MemoryObjectStore()
    const batch = new FakeBatchClient()
    const fixture = oneCallRequest()
    const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
    seedSubmitted(ledger, shard!, fixture.request, 'running')
    const queried = Promise.withResolvers<undefined>()
    batch.query.mockImplementation(async () => {
      queried.resolve(undefined)
      return { id: 'batch-existing', status: 'running' }
    })
    batch.cancel.mockResolvedValue()
    const executor = new GlmOssExecutor(
      ledger, { ...executorConfig(), pollIntervalMs: 10_000 }, async () => clients(store, batch),
    )

    const pending = executor.execute(fixture.request)
    await queried.promise
    const closing = executor.close()
    await expect(pending).rejects.toThrow()
    await closing

    expect(batch.cancel).toHaveBeenCalledWith('batch-existing', expect.any(AbortSignal))
    const reopened = await GlmOssLedger.open(path)
    expect(reopened.getShard(RUN_ID, shard!.shardKey).status).toBe('cancelled')
    const retryStore = new MemoryObjectStore()
    const retryBatch = new FakeBatchClient()
    const retryFixture = oneCallRequest(undefined, 2)
    const [retryShard] = planGlmShards(retryFixture.request, DEFAULT_IDENTITY)
    const outputFileUrl = successObject(retryStore, retryShard!, 'batch-retry')
    retryBatch.submit.mockResolvedValue('batch-retry')
    retryBatch.query.mockResolvedValue({ id: 'batch-retry', status: 'completed', outputFileUrl })
    const retryExecutor = new GlmOssExecutor(
      reopened, executorConfig(), async () => clients(retryStore, retryBatch),
    )
    await expect(retryExecutor.execute(retryFixture.request)).resolves.toMatchObject({
      calls: [{ callId: BASELINE_CALL_ID }],
    })
    expect(retryBatch.submit).toHaveBeenCalledOnce()
    await retryExecutor.close()
  })

  it('confirms a persisted cancellation request before retrying on a new attempt', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const firstFixture = oneCallRequest()
    const [shard] = planGlmShards(firstFixture.request, DEFAULT_IDENTITY)
    seedSubmitted(ledger, shard!, firstFixture.request, 'running')
    ledger.transition(RUN_ID, shard!.shardKey, ['running'], 'cancel_requested')

    const store = new MemoryObjectStore()
    const batch = new FakeBatchClient()
    const retryFixture = oneCallRequest(undefined, 2)
    const [retryShard] = planGlmShards(retryFixture.request, DEFAULT_IDENTITY)
    const outputFileUrl = successObject(store, retryShard!, 'batch-retry')
    batch.cancel.mockResolvedValue()
    batch.submit.mockResolvedValue('batch-retry')
    batch.query.mockResolvedValue({ id: 'batch-retry', status: 'completed', outputFileUrl })
    const executor = new GlmOssExecutor(ledger, executorConfig(), async () => clients(store, batch))

    await expect(executor.execute(retryFixture.request)).resolves.toMatchObject({
      calls: [{ callId: BASELINE_CALL_ID }],
    })
    expect(batch.cancel).toHaveBeenCalledWith('batch-existing', expect.any(AbortSignal))
    expect(batch.submit).toHaveBeenCalledOnce()
    await executor.close()
  })

  it('marks terminal failure and invalid result ownership without accepting foreign evidence', async () => {
    const terminalLedger = await GlmOssLedger.open(':memory:')
    const terminalBatch = new FakeBatchClient()
    const terminalFixture = oneCallRequest()
    const [terminalShard] = planGlmShards(terminalFixture.request, DEFAULT_IDENTITY)
    seedSubmitted(terminalLedger, terminalShard!, terminalFixture.request)
    terminalBatch.query.mockResolvedValue({ id: 'batch-existing', status: 'expired' })
    const terminalExecutor = new GlmOssExecutor(
      terminalLedger, executorConfig(), async () => clients(new MemoryObjectStore(), terminalBatch),
    )
    await expect(terminalExecutor.execute(terminalFixture.request)).rejects.toThrow(/expired/)
    expect(terminalLedger.getShard(RUN_ID, terminalShard!.shardKey)).toMatchObject({
      status: 'failed', terminalReason: 'expired',
    })
    await terminalExecutor.close()

    const foreignLedger = await GlmOssLedger.open(':memory:')
    const foreignBatch = new FakeBatchClient()
    const foreignFixture = oneCallRequest()
    const [foreignShard] = planGlmShards(foreignFixture.request, DEFAULT_IDENTITY)
    seedSubmitted(foreignLedger, foreignShard!, foreignFixture.request)
    foreignBatch.query.mockResolvedValue({
      id: 'batch-existing',
      status: 'completed',
      outputFileUrl: 'https://objects.local/another-study/success.jsonl',
    })
    const foreignExecutor = new GlmOssExecutor(
      foreignLedger, executorConfig(), async () => clients(new MemoryObjectStore(), foreignBatch),
    )
    await expect(foreignExecutor.execute(foreignFixture.request)).rejects.toMatchObject({ code: 'EVALUATOR_RESULT_INVALID' })
    expect(foreignLedger.getShard(RUN_ID, foreignShard!.shardKey)).toMatchObject({
      status: 'failed', terminalReason: 'invalid_result_object',
    })
    await foreignExecutor.close()
  })

  it('handles cancelled terminals, missing result files, error-only results, and invalid JSONL', async () => {
    const cases = ['cancelled', 'missing', 'error-only', 'invalid-jsonl'] as const
    for (const kind of cases) {
      const ledger = await GlmOssLedger.open(':memory:')
      const store = new MemoryObjectStore()
      const batch = new FakeBatchClient()
      const fixture = oneCallRequest()
      const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
      seedSubmitted(ledger, shard!, fixture.request, 'running')
      if (kind === 'cancelled') {
        batch.query.mockResolvedValue({ id: 'batch-existing', status: 'cancelled' })
      } else if (kind === 'missing') {
        batch.query.mockResolvedValue({ id: 'batch-existing', status: 'completed' })
      } else if (kind === 'error-only') {
        const key = `${shard!.outputPrefixKey}batch-existing/error.jsonl`
        store.objects.set(key, `${shard!.requests.map(item => JSON.stringify({
          custom_id: item.customId, error: { message: 'remote failure' },
        })).join('\n')}\n`)
        batch.query.mockResolvedValue({
          id: 'batch-existing', status: 'completed', errorFileUrl: store.publicObjectUrl(key),
        })
      } else {
        const key = `${shard!.outputPrefixKey}batch-existing/success.jsonl`
        store.objects.set(key, '{\n')
        batch.query.mockResolvedValue({
          id: 'batch-existing', status: 'completed', outputFileUrl: store.publicObjectUrl(key),
        })
      }
      const executor = new GlmOssExecutor(ledger, executorConfig(), async () => clients(store, batch))
      if (kind === 'error-only') {
        const result = await executor.execute(fixture.request)
        expect(result.calls[0]!.outputText).toBe(JSON.stringify({
          outputs: [
            { sample_id: 'sample-1', segments: null },
            { sample_id: 'sample-2', segments: null },
          ],
        }))
      } else {
        await expect(executor.execute(fixture.request)).rejects.toThrow()
        expect(ledger.getShard(RUN_ID, shard!.shardKey).status).toBe(kind === 'cancelled' ? 'cancelled' : 'failed')
      }
      await executor.close()
    }
  })

  it('fails on timeout and non-retryable query errors, cancelling known remote work', async () => {
    for (const kind of ['timeout', 'non-retryable'] as const) {
      const ledger = await GlmOssLedger.open(':memory:')
      const store = new MemoryObjectStore()
      const batch = new FakeBatchClient()
      const fixture = oneCallRequest()
      const [shard] = planGlmShards(fixture.request, DEFAULT_IDENTITY)
      seedSubmitted(ledger, shard!, fixture.request, 'running')
      batch.cancel.mockResolvedValue()
      if (kind === 'timeout') {
        batch.query.mockResolvedValue({ id: 'batch-existing', status: 'running' })
      } else {
        batch.query.mockRejectedValue(new GlmRemoteError('bad request', false, false))
      }
      const executor = new GlmOssExecutor(
        ledger,
        { ...executorConfig(), maxWaitMs: kind === 'timeout' ? -1 : 2_000 },
        async () => clients(store, batch),
      )
      await expect(executor.execute(fixture.request)).rejects.toThrow()
      expect(batch.cancel).toHaveBeenCalledWith('batch-existing', expect.any(AbortSignal))
      await executor.close()
    }
  })

  it('logs reconstruction metadata for every evaluation scope and optional temperature state', async () => {
    for (const scope of ['screen', 'development', 'protected'] as const) {
      const controller = new AbortController()
      const { temperature: _temperature, ...identityWithoutTemperature } = DEFAULT_IDENTITY
      const fixture = executionRequest({ identity: identityWithoutTemperature, signal: controller.signal })
      const scopedRequest = {
        ...fixture.request,
        evaluationScope: scope,
        evaluationProfile: scope === 'screen'
          ? 'opt-train-screen-v1' as const
          : scope === 'development'
            ? 'dev-v1' as const
            : 'protected-v1' as const,
      }
      controller.abort(new Error('stop after reconstruction'))
      const ledger = await GlmOssLedger.open(':memory:')
      const executor = new GlmOssExecutor(
        ledger, executorConfig(), async () => clients(new MemoryObjectStore(), new FakeBatchClient()),
      )
      await expect(executor.execute(scopedRequest)).rejects.toThrow('stop after reconstruction')
      expect(fixture.append).toHaveBeenCalledWith(
        scope === 'screen'
          ? 'prompt-optimization/screen-evaluation-llm-request'
          : scope === 'development'
            ? 'prompt-optimization/development-evaluation-llm-request'
            : 'prompt-optimization/protected-evaluation-llm-request',
        expect.objectContaining({ evaluatorBackendId: 'glm_oss_evaluator' }),
      )
      expect(JSON.stringify(fixture.append.mock.calls)).not.toContain('"evaluatorTemperature"')
      await executor.close()
    }
  })

  it('keeps uploaded work recoverable after upload or result-download transport failure', async () => {
    const uploadLedger = await GlmOssLedger.open(':memory:')
    const uploadStore = new MemoryObjectStore()
    uploadStore.putFailure = new Error('upload network')
    const uploadBatch = new FakeBatchClient()
    const uploadFixture = oneCallRequest()
    const [uploadShard] = planGlmShards(uploadFixture.request, DEFAULT_IDENTITY)
    const uploadExecutor = new GlmOssExecutor(
      uploadLedger, executorConfig(), async () => clients(uploadStore, uploadBatch),
    )
    await expect(uploadExecutor.execute(uploadFixture.request)).rejects.toMatchObject({ code: 'EVALUATOR_UPLOAD_FAILED' })
    expect(uploadBatch.cancel).not.toHaveBeenCalled()
    expect(uploadLedger.getShard(RUN_ID, uploadShard!.shardKey).status).toBe('planned')
    await uploadExecutor.close()

    const downloadLedger = await GlmOssLedger.open(':memory:')
    const downloadStore = new MemoryObjectStore()
    downloadStore.getFailure = new Error('download network')
    const downloadBatch = new FakeBatchClient()
    const downloadFixture = oneCallRequest()
    const [downloadShard] = planGlmShards(downloadFixture.request, DEFAULT_IDENTITY)
    seedSubmitted(downloadLedger, downloadShard!, downloadFixture.request, 'running')
    downloadBatch.query.mockResolvedValue({
      id: 'batch-existing',
      status: 'completed',
      outputFileUrl: downloadStore.publicObjectUrl(`${downloadShard!.outputPrefixKey}batch-existing/success.jsonl`),
    })
    const downloadExecutor = new GlmOssExecutor(
      downloadLedger, executorConfig(), async () => clients(downloadStore, downloadBatch),
    )
    await expect(downloadExecutor.execute(downloadFixture.request)).rejects.toMatchObject({ code: 'EVALUATOR_RESULT_DOWNLOAD_FAILED' })
    expect(downloadBatch.cancel).not.toHaveBeenCalled()
    expect(downloadLedger.getShard(RUN_ID, downloadShard!.shardKey).status).toBe('running')
    await downloadExecutor.close()
  })
})
