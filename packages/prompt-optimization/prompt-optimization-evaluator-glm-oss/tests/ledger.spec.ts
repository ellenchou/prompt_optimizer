import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { GlmOssLedger } from '../src/ledger.ts'
import { planGlmShards } from '../src/protocol.ts'
import { DEFAULT_IDENTITY, executionRequest, RUN_ID } from './fixtures.ts'

const roots: string[] = []

afterEach(async () => {
  await Promise.all(roots.splice(0).map(root => rm(root, { recursive: true, force: true })))
})

async function ledgerPath(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), 'dsh-glm-oss-ledger-'))
  roots.push(root)
  return join(root, 'ledger.sqlite3')
}

function identityJson(): string {
  return JSON.stringify(Object.fromEntries(
    Object.entries(DEFAULT_IDENTITY).sort(([left], [right]) => left.localeCompare(right)),
  ))
}

function rawDb(ledger: GlmOssLedger): DatabaseSync {
  return (ledger as unknown as { readonly db: DatabaseSync }).db
}

describe('GlmOssLedger', () => {
  it('atomically persists shard identity and private sample results across reopen', async () => {
    const path = await ledgerPath()
    const { request } = executionRequest({ calls: [
      { callId: executionRequest().request.calls[0]!.callId, arm: 'baseline', repeatIndex: 1 },
    ] })
    const [shard] = planGlmShards(request, DEFAULT_IDENTITY)
    expect(shard).toBeDefined()

    const first = await GlmOssLedger.open(path)
    first.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), request.attempt)
    expect(first.ensureShard(RUN_ID, shard!)).toMatchObject({ status: 'planned' })
    first.transition(RUN_ID, shard!.shardKey, ['planned'], 'uploaded')
    first.transition(RUN_ID, shard!.shardKey, ['uploaded'], 'submitting')
    first.transition(RUN_ID, shard!.shardKey, ['submitting'], 'submitted', { remoteBatchId: 'batch-test' })
    const results = new Map(shard!.requests.map(item => [item.customId, {
      customId: item.customId,
      segments: item.sampleIndex === 0 ? ['甲', '乙'] : null,
    }]))
    first.completeShard(RUN_ID, shard!, results, {
      outputObjectKey: `${shard!.outputPrefixKey}batch-test/success.jsonl`,
      errorObjectKey: `${shard!.outputPrefixKey}batch-test/error.jsonl`,
    })
    first.close()

    const reopened = await GlmOssLedger.open(path)
    expect(reopened.getShard(RUN_ID, shard!.shardKey)).toMatchObject({
      status: 'completed',
      remoteBatchId: 'batch-test',
      outputObjectKey: `${shard!.outputPrefixKey}batch-test/success.jsonl`,
      errorObjectKey: `${shard!.outputPrefixKey}batch-test/error.jsonl`,
    })
    expect([...reopened.loadResults(RUN_ID, [shard!]).values()]).toEqual([
      { customId: shard!.requests[0]!.customId, segments: ['甲', '乙'] },
      { customId: shard!.requests[1]!.customId, segments: null },
    ])
    reopened.close()
  })

  it('rejects run, shard, request, transition, and completion conflicts', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const { request } = executionRequest({ calls: [
      { callId: executionRequest().request.calls[0]!.callId, arm: 'baseline', repeatIndex: 1 },
    ] })
    const [shard] = planGlmShards(request, DEFAULT_IDENTITY)
    ledger.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), request.attempt)
    expect(() => {
      ledger.ensureRun(RUN_ID, 'different-study', request.candidateId, identityJson(), request.attempt)
    })
      .toThrow(/identity conflict/)
    ledger.ensureShard(RUN_ID, shard!)
    expect(() => ledger.ensureShard(RUN_ID, { ...shard!, inputSha256: '0'.repeat(64) }))
      .toThrow(/shard conflict/)
    expect(() => ledger.ensureShard(RUN_ID, {
      ...shard!,
      requests: [{ ...shard!.requests[0]!, requestSha256: '0'.repeat(64) }],
    })).toThrow(/request conflict/)
    expect(() => ledger.transition(RUN_ID, shard!.shardKey, ['uploaded'], 'submitting'))
      .toThrow(/expected uploaded/)
    expect(() => {
      ledger.completeShard(RUN_ID, shard!, new Map(), {})
    })
      .toThrow(/expected submitted or running/)
    ledger.close()
  })

  it('retains submission intent without a batch id for ambiguity-safe recovery', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const { request } = executionRequest({ calls: [
      { callId: executionRequest().request.calls[0]!.callId, arm: 'baseline', repeatIndex: 1 },
    ] })
    const [shard] = planGlmShards(request, DEFAULT_IDENTITY)
    ledger.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), request.attempt)
    ledger.ensureShard(RUN_ID, shard!)
    ledger.transition(RUN_ID, shard!.shardKey, ['planned'], 'uploaded')
    ledger.transition(RUN_ID, shard!.shardKey, ['uploaded'], 'submitting')

    expect(ledger.getShard(RUN_ID, shard!.shardKey)).toMatchObject({ status: 'submitting' })
    expect(ledger.cancelableBatches(RUN_ID)).toEqual([])
    ledger.close()
  })

  it('restarts only safe terminal shards when the Kernel advances the attempt', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const { request } = executionRequest({ calls: [
      { callId: executionRequest().request.calls[0]!.callId, arm: 'baseline', repeatIndex: 1 },
    ] })
    const [shard] = planGlmShards(request, DEFAULT_IDENTITY)
    expect(ledger.ensureRun(
      RUN_ID, request.studyId, request.candidateId, identityJson(), request.attempt,
    )).toBe(false)
    expect(ledger.ensureRun(
      RUN_ID, request.studyId, request.candidateId, identityJson(), request.attempt,
    )).toBe(false)
    ledger.ensureShard(RUN_ID, shard!)
    ledger.transition(RUN_ID, shard!.shardKey, ['planned'], 'failed', { terminalReason: 'remote_failed' })

    expect(ledger.ensureRun(
      RUN_ID, request.studyId, request.candidateId, identityJson(), 2,
    )).toBe(true)
    const restarted = ledger.getShard(RUN_ID, shard!.shardKey)
    expect(restarted).toMatchObject({ status: 'uploaded' })
    expect(restarted).not.toHaveProperty('remoteBatchId')
    expect(restarted).not.toHaveProperty('terminalReason')
    expect(() => ledger.ensureRun(
      RUN_ID, request.studyId, request.candidateId, identityJson(), 4,
    )).toThrow(/attempt conflict/)
    expect(() => ledger.ensureRun(
      RUN_ID, request.studyId, request.candidateId, identityJson(), 1,
    )).toThrow(/attempt conflict/)
    ledger.close()
  })

  it('validates attempts, required shards, and cancellation restart state', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const { request } = executionRequest({ calls: [
      { callId: executionRequest().request.calls[0]!.callId, arm: 'baseline', repeatIndex: 1 },
    ] })
    const [shard] = planGlmShards(request, DEFAULT_IDENTITY)
    expect(() => ledger.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), 0))
      .toThrow(/attempt 0 is invalid/)
    ledger.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), 1)
    expect(() => ledger.getShard(RUN_ID, 'missing')).toThrow(/is missing/)
    expect(() => ledger.restartCancelledShard(RUN_ID, 'missing')).toThrow(/has no requests/)

    ledger.ensureShard(RUN_ID, shard!)
    expect(() => ledger.restartCancelledShard(RUN_ID, shard!.shardKey)).toThrow(/has no pending cancellation/)
    ledger.transition(RUN_ID, shard!.shardKey, ['planned'], 'cancel_requested', { remoteBatchId: 'batch-cancel' })
    expect(ledger.cancelableBatches(RUN_ID)).toEqual([
      { shardKey: shard!.shardKey, remoteBatchId: 'batch-cancel' },
    ])
    expect(ledger.restartCancelledShard(RUN_ID, shard!.shardKey)).toMatchObject({ status: 'uploaded' })
    ledger.close()
  })

  it('rejects incomplete and corrupted sample completion state', async () => {
    const { request } = executionRequest({ calls: [
      { callId: executionRequest().request.calls[0]!.callId, arm: 'baseline', repeatIndex: 1 },
    ] })
    const [shard] = planGlmShards(request, DEFAULT_IDENTITY)

    const countMismatch = await GlmOssLedger.open(':memory:')
    countMismatch.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), 1)
    countMismatch.ensureShard(RUN_ID, shard!)
    countMismatch.transition(RUN_ID, shard!.shardKey, ['planned'], 'submitted', { remoteBatchId: 'batch-1' })
    expect(() => {
      countMismatch.completeShard(RUN_ID, shard!, new Map(), {})
    }).toThrow(/result count/)
    countMismatch.close()

    const omitted = await GlmOssLedger.open(':memory:')
    omitted.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), 1)
    omitted.ensureShard(RUN_ID, shard!)
    omitted.transition(RUN_ID, shard!.shardKey, ['planned'], 'submitted', { remoteBatchId: 'batch-2' })
    const wrongResults = new Map(shard!.requests.map((item, index) => [
      index === 0 ? 'unknown' : item.customId,
      { customId: item.customId, segments: null },
    ]))
    expect(() => {
      omitted.completeShard(RUN_ID, shard!, wrongResults, {})
    }).toThrow(/result omitted/)
    omitted.close()

    const missingRow = await GlmOssLedger.open(':memory:')
    missingRow.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), 1)
    missingRow.ensureShard(RUN_ID, shard!)
    missingRow.transition(RUN_ID, shard!.shardKey, ['planned'], 'submitted', { remoteBatchId: 'batch-3' })
    rawDb(missingRow).prepare('DELETE FROM requests WHERE evaluation_run_id = ? AND custom_id = ?')
      .run(RUN_ID, shard!.requests[0]!.customId)
    const results = new Map(shard!.requests.map(item => [item.customId, { customId: item.customId, segments: null }]))
    expect(() => {
      missingRow.completeShard(RUN_ID, shard!, results, {})
    }).toThrow(/request .* is missing/)
    missingRow.close()
  })

  it('skips pending results and rejects corrupted persisted segment JSON', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const { request } = executionRequest({ calls: [
      { callId: executionRequest().request.calls[0]!.callId, arm: 'baseline', repeatIndex: 1 },
    ] })
    const [shard] = planGlmShards(request, DEFAULT_IDENTITY)
    ledger.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), 1)
    ledger.ensureShard(RUN_ID, shard!)
    expect(ledger.loadResults(RUN_ID, [shard!]).size).toBe(0)
    rawDb(ledger).prepare(`
      UPDATE requests SET status = 'completed', segments_json = '{"invalid":true}'
      WHERE evaluation_run_id = ? AND custom_id = ?
    `).run(RUN_ID, shard!.requests[0]!.customId)
    expect(() => ledger.loadResults(RUN_ID, [shard!])).toThrow(/result .* is invalid/)
    ledger.close()
  })

  it('completes a shard without optional result object keys', async () => {
    const ledger = await GlmOssLedger.open(':memory:')
    const { request } = executionRequest({ calls: [
      { callId: executionRequest().request.calls[0]!.callId, arm: 'baseline', repeatIndex: 1 },
    ] })
    const [shard] = planGlmShards(request, DEFAULT_IDENTITY)
    ledger.ensureRun(RUN_ID, request.studyId, request.candidateId, identityJson(), 1)
    ledger.ensureShard(RUN_ID, shard!)
    ledger.transition(RUN_ID, shard!.shardKey, ['planned'], 'submitted', { remoteBatchId: 'batch-no-results' })
    ledger.completeShard(RUN_ID, shard!, new Map(shard!.requests.map(item => [
      item.customId,
      { customId: item.customId, segments: null },
    ])), {})
    expect(ledger.getShard(RUN_ID, shard!.shardKey)).toEqual(expect.objectContaining({ status: 'completed' }))
    ledger.close()
  })

  it('rejects foreign and incomplete schemas instead of repairing them silently', async () => {
    const unversionedPath = await ledgerPath()
    const unversioned = new DatabaseSync(unversionedPath)
    unversioned.exec('CREATE TABLE foreign_table (id INTEGER) STRICT;')
    unversioned.close()
    await expect(GlmOssLedger.open(unversionedPath)).rejects.toThrow(/unversioned schema/)

    const stalePath = await ledgerPath()
    const stale = new DatabaseSync(stalePath)
    stale.exec('PRAGMA user_version = 1;')
    stale.close()
    await expect(GlmOssLedger.open(stalePath)).rejects.toThrow(/schema version 1/)

    const foreignPath = await ledgerPath()
    const foreign = new DatabaseSync(foreignPath)
    foreign.exec('CREATE TABLE foreign_table (id INTEGER) STRICT; PRAGMA user_version = 2; PRAGMA application_id = 1;')
    foreign.close()
    await expect(GlmOssLedger.open(foreignPath)).rejects.toThrow(/application id/)

    const incompletePath = await ledgerPath()
    const incomplete = new DatabaseSync(incompletePath)
    incomplete.exec('PRAGMA application_id = 1146308429; PRAGMA user_version = 2; CREATE TABLE runs (id INTEGER) STRICT;')
    incomplete.close()
    await expect(GlmOssLedger.open(incompletePath)).rejects.toThrow(/incomplete schema/)
  })
})
