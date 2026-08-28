/** Durable GLM OSS shard execution and recovery engine. @module @deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss/executor */

import { setTimeout as sleep } from 'node:timers/promises'
import { createHash } from 'node:crypto'
import { PromptOptimizationError } from '@deepseek-ai/dsh-prompt-optimization'
import type { EvaluatorExecutionRequest, EvaluatorExecutionResult } from '@deepseek-ai/dsh-prompt-optimization-evaluator'
import type { GlmBatchClient, GlmBatchStatus, GlmObjectStore } from './clients.ts'
import { GlmRemoteError } from './clients.ts'
import type { GlmOssLedger, GlmShardRecord } from './ledger.ts'
import {
  parseGlmExecutionIdentity,
  parseGlmResultJsonl,
  planGlmShards,
  regroupCallOutputs,
  type GlmExecutionIdentity,
  type GlmSampleResult,
  type PlannedGlmShard,
} from './protocol.ts'

const TERMINAL = new Set(['completed', 'failed', 'expired', 'cancelled'])

class RecoverableGlmTransportError extends PromptOptimizationError {
  constructor(
    message: string,
    code: 'EVALUATOR_UPLOAD_FAILED' | 'EVALUATOR_RESULT_DOWNLOAD_FAILED',
    options: ErrorOptions,
  ) {
    super(message, code)
    this.cause = options.cause
  }
}

/** Runtime-only polling and concurrency limits. */
export interface GlmExecutorConfig {
  readonly pollIntervalMs: number
  readonly maxWaitMs: number
  readonly maxQueryFailures: number
  readonly maxConcurrentShards: number
  readonly cancelTimeoutMs: number
}

/** Bound clients for one execution after credentials are resolved. */
export interface GlmExecutorClients {
  readonly objectStore: GlmObjectStore
  readonly batchClient: GlmBatchClient
}

/** Execute and recover GLM batches while retaining remote identity in SQLite. */
export class GlmOssExecutor {
  private readonly active = new Set<Promise<unknown>>()
  private readonly lifecycle = new AbortController()
  private disposed = false

  constructor(
    private readonly ledger: GlmOssLedger,
    private readonly config: GlmExecutorConfig,
    private readonly clients: (identity: GlmExecutionIdentity) => Promise<GlmExecutorClients>,
  ) {}

  /**
   * Execute all missing logical calls and return Kernel-compatible grouped outputs.
   * @param request - private Kernel work plus the frozen evaluator identity and caller cancellation.
   * @returns one complete output for each requested logical call.
   */
  execute(request: EvaluatorExecutionRequest): Promise<EvaluatorExecutionResult> {
    if (this.disposed) return Promise.reject(new Error('GLM OSS evaluator is disposed'))
    const execution = this.executeTracked(request)
    this.active.add(execution)
    void execution.finally(() => { this.active.delete(execution) }).catch(() => {})
    return execution
  }

  /** Reject new work, await accepted executions, then close the ledger. */
  async close(): Promise<void> {
    if (this.disposed) return
    this.disposed = true
    this.lifecycle.abort(new Error('GLM OSS evaluator disposed'))
    await Promise.allSettled([...this.active])
    this.ledger.close()
  }

  private async executeTracked(request: EvaluatorExecutionRequest): Promise<EvaluatorExecutionResult> {
    const identity = parseGlmExecutionIdentity(request.evaluator.executionIdentity)
    const identityJson = canonicalIdentity(identity)
    const advancedAttempt = this.ledger.ensureRun(
      request.evaluationRunId,
      request.studyId,
      request.candidateId,
      identityJson,
      request.attempt,
    )
    const shards = planGlmShards(request, identity)
    for (const shard of shards) this.ledger.ensureShard(request.evaluationRunId, shard)
    appendReconstructionEvents(request, identity)
    const internal = new AbortController()
    const signal = AbortSignal.any([request.signal, internal.signal, this.lifecycle.signal])
    signal.throwIfAborted()
    const clients = await this.clients(identity)
    signal.throwIfAborted()
    const workers = this.runWorkers(shards, this.config.maxConcurrentShards, shard =>
      this.executeShard(request, shard, clients, signal, advancedAttempt))
    try {
      await Promise.all(workers)
    } catch (error) {
      internal.abort(error)
      await Promise.allSettled(workers)
      if (shouldCancelRemote(error, request.signal, this.lifecycle.signal)) {
        await this.cancelRemote(request, clients)
      }
      throw error
    }
    const plannedRequests = shards.flatMap(shard => shard.requests)
    const results = this.ledger.loadResults(request.evaluationRunId, shards)
    return { calls: [...regroupCallOutputs(plannedRequests, results)] }
  }

  private runWorkers(
    shards: readonly PlannedGlmShard[],
    concurrency: number,
    execute: (shard: PlannedGlmShard) => Promise<void>,
  ): Promise<void>[] {
    let cursor = 0
    return Array.from({ length: Math.min(concurrency, shards.length) }, async () => {
      while (cursor < shards.length) {
        const index = cursor
        cursor += 1
        const shard = shards[index]
        /* v8 ignore else -- the cursor guard and immutable shard array make this index present. */
        if (shard !== undefined) await execute(shard)
      }
    })
  }

  private async executeShard(
    request: EvaluatorExecutionRequest,
    shard: PlannedGlmShard,
    clients: GlmExecutorClients,
    signal: AbortSignal,
    advancedAttempt: boolean,
  ): Promise<void> {
    signal.throwIfAborted()
    let record = this.ledger.getShard(request.evaluationRunId, shard.shardKey)
    if (record.status === 'completed') return
    if (record.status === 'failed' || record.status === 'cancelled') {
      throw remoteFailure(record)
    }
    if (record.status === 'cancel_requested') {
      if (!advancedAttempt || record.remoteBatchId === undefined) {
        throw new Error(`GLM OSS shard ${shard.shardKey} has a pending cancellation`)
      }
      await clients.batchClient.cancel(record.remoteBatchId, signal)
      record = this.ledger.restartCancelledShard(request.evaluationRunId, shard.shardKey)
    }
    if (record.status === 'submitting' && record.remoteBatchId === undefined) {
      throw new PromptOptimizationError(
        `GLM OSS shard ${shard.shardKey} has an ambiguous remote submission`,
        'EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS',
      )
    }
    if (record.status === 'planned') {
      try {
        await clients.objectStore.put(shard.inputObjectKey, shard.inputJsonl, signal)
      } catch (error) {
        if (signal.aborted) throw error
        throw new RecoverableGlmTransportError(
          `GLM OSS shard ${shard.shardKey} input upload failed`,
          'EVALUATOR_UPLOAD_FAILED',
          { cause: error },
        )
      }
      record = this.ledger.transition(request.evaluationRunId, shard.shardKey, ['planned'], 'uploaded')
    }
    if (record.status === 'uploaded') {
      this.ledger.transition(request.evaluationRunId, shard.shardKey, ['uploaded'], 'submitting')
      let remoteBatchId: string
      try {
        remoteBatchId = await clients.batchClient.submit(
          clients.objectStore.publicObjectUrl(shard.inputObjectKey),
          clients.objectStore.publicPrefixUrl(shard.outputPrefixKey),
          `prompt-optimization-${request.evaluationRunId.slice(-24)}`,
          `${request.evaluationScope}:${shard.shardKey}`,
          signal,
        )
      } catch (error) {
        if (signal.aborted) throw error
        if (error instanceof GlmRemoteError && !error.submissionAmbiguous) {
          this.ledger.transition(
            request.evaluationRunId, shard.shardKey, ['submitting'], 'failed',
            { terminalReason: error.message },
          )
          throw error
        }
        throw new PromptOptimizationError(
          `GLM OSS shard ${shard.shardKey} remote submission is ambiguous`,
          'EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS',
        )
      }
      record = this.ledger.transition(
        request.evaluationRunId, shard.shardKey, ['submitting'], 'submitted', { remoteBatchId },
      )
    }
    if (record.remoteBatchId === undefined) {
      throw new Error(`GLM OSS shard ${shard.shardKey} has no remote batch id`)
    }
    const terminal = await this.waitForTerminal(request, shard, record, clients.batchClient, signal)
    if (terminal.status !== 'completed') {
      this.ledger.transition(
        request.evaluationRunId, shard.shardKey, ['submitted', 'running', 'cancel_requested'],
        terminal.status === 'cancelled' ? 'cancelled' : 'failed',
        { terminalReason: terminal.status },
      )
      throw new Error(`GLM Batch ${terminal.id} ended with status ${terminal.status}`)
    }
    if (terminal.outputFileUrl === undefined && terminal.errorFileUrl === undefined) {
      this.ledger.transition(
        request.evaluationRunId, shard.shardKey, ['submitted', 'running'], 'failed',
        { terminalReason: 'completed_without_result_files' },
      )
      throw new PromptOptimizationError(
        `GLM Batch ${terminal.id} completed without result files`,
        'EVALUATOR_RESULT_INVALID',
      )
    }
    let outputObjectKey: string | undefined
    let errorObjectKey: string | undefined
    try {
      outputObjectKey = terminal.outputFileUrl === undefined
        ? undefined
        : resultObjectKey(clients.objectStore, terminal.outputFileUrl, shard.outputPrefixKey)
      errorObjectKey = terminal.errorFileUrl === undefined
        ? undefined
        : resultObjectKey(clients.objectStore, terminal.errorFileUrl, shard.outputPrefixKey)
    } catch (error) {
      this.ledger.transition(
        request.evaluationRunId, shard.shardKey, ['submitted', 'running'], 'failed',
        { terminalReason: 'invalid_result_object' },
      )
      const invalid = new PromptOptimizationError(
        `GLM OSS shard ${shard.shardKey} returned an invalid result object`,
        'EVALUATOR_RESULT_INVALID',
      )
      invalid.cause = error
      throw invalid
    }
    let successJsonl: string
    let errorJsonl: string
    try {
      [successJsonl, errorJsonl] = await Promise.all([
        outputObjectKey === undefined ? Promise.resolve('') : clients.objectStore.get(outputObjectKey, signal),
        errorObjectKey === undefined ? Promise.resolve('') : clients.objectStore.get(errorObjectKey, signal),
      ])
    } catch (error) {
      if (signal.aborted) throw error
      throw new RecoverableGlmTransportError(
        `GLM OSS shard ${shard.shardKey} result download failed`,
        'EVALUATOR_RESULT_DOWNLOAD_FAILED',
        { cause: error },
      )
    }
    let results: ReadonlyMap<string, GlmSampleResult>
    try {
      results = parseGlmResultJsonl(successJsonl, errorJsonl, shard.requests)
    } catch (error) {
      this.ledger.transition(
        request.evaluationRunId, shard.shardKey, ['submitted', 'running'], 'failed',
        { terminalReason: 'invalid_result_jsonl' },
      )
      throw error
    }
    this.ledger.completeShard(request.evaluationRunId, shard, results, {
      ...outputObjectKey === undefined ? {} : { outputObjectKey },
      ...errorObjectKey === undefined ? {} : { errorObjectKey },
    })
  }

  private async waitForTerminal(
    request: EvaluatorExecutionRequest,
    shard: PlannedGlmShard,
    record: GlmShardRecord,
    client: GlmBatchClient,
    signal: AbortSignal,
  ): Promise<GlmBatchStatus> {
    const remoteBatchId = record.remoteBatchId
    /* v8 ignore next -- executeShard checks this same immutable record immediately before calling waitForTerminal. */
    if (remoteBatchId === undefined) {
      throw new Error(`GLM OSS shard ${shard.shardKey} has no remote batch id`)
    }
    const startedAt = Date.now()
    let failures = 0
    while (true) {
      signal.throwIfAborted()
      if (Date.now() - startedAt > this.config.maxWaitMs) {
        throw new Error(`GLM Batch ${remoteBatchId} exceeded the configured wait limit`)
      }
      try {
        const status = await client.query(remoteBatchId, signal)
        failures = 0
        if (TERMINAL.has(status.status)) return status
        if (record.status === 'submitted') {
          record = this.ledger.transition(request.evaluationRunId, shard.shardKey, ['submitted'], 'running')
        }
      } catch (error) {
        if (signal.aborted) throw error
        if (!(error instanceof GlmRemoteError) || !error.retryable) throw error
        if (failures >= this.config.maxQueryFailures) {
          const exhausted = new PromptOptimizationError(
            `GLM OSS shard ${shard.shardKey} exhausted status-query retries`,
            'EVALUATOR_QUERY_RETRY_EXHAUSTED',
          )
          exhausted.cause = error
          throw exhausted
        }
        failures += 1
      }
      await sleep(this.config.pollIntervalMs, undefined, { signal })
    }
  }

  private async cancelRemote(request: EvaluatorExecutionRequest, clients: GlmExecutorClients): Promise<void> {
    const batches = this.ledger.cancelableBatches(request.evaluationRunId)
    await Promise.allSettled(batches.map(async ({ shardKey, remoteBatchId }) => {
      const record = this.ledger.getShard(request.evaluationRunId, shardKey)
      if (record.status !== 'cancel_requested') {
        this.ledger.transition(
          request.evaluationRunId, shardKey, ['submitted', 'running'], 'cancel_requested',
        )
      }
      const signal = AbortSignal.timeout(this.config.cancelTimeoutMs)
      await clients.batchClient.cancel(remoteBatchId, signal)
      this.ledger.transition(request.evaluationRunId, shardKey, ['cancel_requested'], 'cancelled')
    }))
  }
}


function shouldCancelRemote(
  error: unknown,
  callerSignal: AbortSignal,
  lifecycleSignal: AbortSignal,
): boolean {
  if (callerSignal.aborted || lifecycleSignal.aborted) return true
  if (error instanceof RecoverableGlmTransportError) return false
  if (error instanceof GlmRemoteError && error.retryable) return false
  return !(error instanceof PromptOptimizationError
    && new Set([
      'EVALUATOR_REMOTE_SUBMISSION_AMBIGUOUS',
      'EVALUATOR_UPLOAD_FAILED',
      'EVALUATOR_QUERY_RETRY_EXHAUSTED',
      'EVALUATOR_RESULT_DOWNLOAD_FAILED',
    ]).has(error.code))
}

function resultObjectKey(store: GlmObjectStore, url: string, expectedPrefix: string): string {
  const key = store.objectKeyFromUrl(url)
  if (!key.startsWith(expectedPrefix)) {
    throw new Error('GLM Batch returned a result object outside the submitted output prefix')
  }
  return key
}

function appendReconstructionEvents(request: EvaluatorExecutionRequest, identity: GlmExecutionIdentity): void {
  for (const call of request.calls) {
    const prompt = call.arm === 'baseline' ? request.checkpointPrompt : request.candidatePrompt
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
      evaluatorProvider: 'jdcloud-glm-batch',
      evaluatorModel: identity.model,
      evaluatorMaxTokens: identity.max_tokens,
      ...identity.temperature === undefined ? {} : { evaluatorTemperature: identity.temperature },
      systemPromptSha256: sha256(prompt.systemPrompt),
      userPromptSha256: sha256(request.userPrompt),
    }
    switch (request.evaluationScope) {
      case 'screen':
        request.agent.session.append('prompt-optimization/screen-evaluation-llm-request', {
          ...common,
          screenManifestRef: request.manifest.artifactRef,
          screenManifestSha256: request.manifest.sha256,
        })
        break
      case 'selection':
        request.agent.session.append('prompt-optimization/evaluation-llm-request', {
          ...common,
          selectionManifestRef: request.manifest.artifactRef,
          selectionManifestSha256: request.manifest.sha256,
        })
        break
      case 'development':
        request.agent.session.append('prompt-optimization/development-evaluation-llm-request', {
          ...common,
          devManifestRef: request.manifest.artifactRef,
          devManifestSha256: request.manifest.sha256,
        })
        break
      case 'protected':
        request.agent.session.append('prompt-optimization/protected-evaluation-llm-request', {
          ...common,
          protectedManifestRef: request.manifest.artifactRef,
          protectedManifestSha256: request.manifest.sha256,
        })
        break
      /* v8 ignore next -- EvaluationScope is a closed union validated at the process boundary. */
      default:
        /* v8 ignore next -- EvaluationScope is a closed union validated at the process boundary. */
        assertNever(request.evaluationScope)
    }
  }
}

function remoteFailure(record: GlmShardRecord): Error {
  return new Error(`GLM OSS shard ${record.shardKey} is terminal ${record.status}${record.terminalReason === undefined ? '' : `: ${record.terminalReason}`}`)
}

function canonicalIdentity(identity: GlmExecutionIdentity): string {
  return JSON.stringify(Object.fromEntries(Object.entries(identity).sort(([left], [right]) => left.localeCompare(right))))
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

/* v8 ignore next -- called only by the closed-union exhaustiveness guard above. */
function assertNever(value: never): never {
  /* v8 ignore next -- called only by the closed-union exhaustiveness guard above. */
  throw new Error(`unexpected Prompt Optimization evaluation scope: ${String(value)}`)
}
