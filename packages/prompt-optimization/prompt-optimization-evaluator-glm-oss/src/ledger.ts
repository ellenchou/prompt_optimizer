/**
 * Private durable ledger for GLM OSS remote batches and sample results.
 * @module @deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss/ledger
 */

import { DatabaseSync } from 'node:sqlite'
import { mkdir, open } from 'node:fs/promises'
import { dirname, resolve } from 'node:path'
import type { EvaluationRunId } from '@deepseek-ai/dsh-prompt-optimization'
import type { GlmSampleResult, PlannedGlmShard } from './protocol.ts'

const SCHEMA_VERSION = 2
const APPLICATION_ID = 0x4453474d

/** Durable state for one remote shard. */
export type GlmShardStatus = 'planned' | 'uploaded' | 'submitting' | 'submitted' | 'running' | 'completed' | 'failed' | 'cancel_requested' | 'cancelled'

/** Persisted shard projection used by the executor. */
export interface GlmShardRecord {
  readonly evaluationRunId: EvaluationRunId
  readonly shardKey: string
  readonly inputObjectKey: string
  readonly outputPrefixKey: string
  readonly inputSha256: string
  readonly status: GlmShardStatus
  readonly remoteBatchId?: string
  readonly outputObjectKey?: string
  readonly errorObjectKey?: string
  readonly terminalReason?: string
}

/** SQLite owner for provider-private remote lifecycle state. */
export class GlmOssLedger {
  private constructor(private readonly db: DatabaseSync) {}

  /**
   * Open or initialize a private ledger database.
   * @param path - file path or `:memory:`.
   * @returns the ready ledger.
   */
  static async open(path: string): Promise<GlmOssLedger> {
    const actual = path === ':memory:' ? path : resolve(path)
    if (actual !== ':memory:') {
      await mkdir(dirname(actual), { recursive: true, mode: 0o700 })
      try {
        const handle = await open(actual, 'wx', 0o600)
        await handle.close()
      } catch (error) {
        /* v8 ignore next -- non-EEXIST create failures are external filesystem faults propagated unchanged. */
        if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
      }
    }
    const db = new DatabaseSync(actual)
    try {
      configure(db, actual)
      return new GlmOssLedger(db)
    } catch (error) {
      db.close()
      throw error
    }
  }

  /** Close the owned SQLite connection. */
  close(): void {
    this.db.close()
  }

  /**
   * Create or verify one durable Evaluation identity.
   * @param evaluationRunId - stable Kernel Evaluation Run identity.
   * @param studyId - owning Study identity.
   * @param candidateId - evaluated Candidate identity.
   * @param identityJson - canonical non-secret backend execution identity.
   * @param attempt - current Kernel-owned Evaluation attempt.
   * @returns whether this call advanced an existing Run to a new attempt.
   */
  ensureRun(
    evaluationRunId: EvaluationRunId,
    studyId: string,
    candidateId: string,
    identityJson: string,
    attempt: number,
  ): boolean {
    if (!Number.isSafeInteger(attempt) || attempt < 1) {
      throw new Error(`GLM OSS ledger attempt ${attempt} is invalid`)
    }
    let advanced = false
    this.transaction(() => {
      const existing = this.db.prepare(`
        SELECT study_id, candidate_id, execution_identity_json, current_attempt
        FROM runs WHERE evaluation_run_id = ?
      `).get(evaluationRunId) as {
        study_id: string
        candidate_id: string
        execution_identity_json: string
        current_attempt: number
      } | undefined
      if (existing === undefined) {
        this.db.prepare(`
          INSERT INTO runs (
            evaluation_run_id, study_id, candidate_id, execution_identity_json,
            current_attempt, created_at, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?)
        `).run(evaluationRunId, studyId, candidateId, identityJson, attempt, Date.now(), Date.now())
        return
      }
      if (existing.study_id !== studyId || existing.candidate_id !== candidateId
        || existing.execution_identity_json !== identityJson) {
        throw new Error(`GLM OSS ledger identity conflict for Evaluation Run ${evaluationRunId}`)
      }
      if (attempt < existing.current_attempt || attempt > existing.current_attempt + 1) {
        throw new Error(`GLM OSS ledger attempt conflict for Evaluation Run ${evaluationRunId}`)
      }
      if (attempt === existing.current_attempt) return
      this.db.prepare(`
        UPDATE requests SET status = 'pending', segments_json = NULL, completed_at = NULL
        WHERE evaluation_run_id = ? AND shard_key IN (
          SELECT shard_key FROM shards
          WHERE evaluation_run_id = ? AND status IN ('failed', 'cancelled')
        )
      `).run(evaluationRunId, evaluationRunId)
      this.db.prepare(`
        UPDATE shards
        SET status = 'uploaded', remote_batch_id = NULL, output_object_key = NULL,
            error_object_key = NULL, terminal_reason = NULL, updated_at = ?
        WHERE evaluation_run_id = ? AND status IN ('failed', 'cancelled')
      `).run(Date.now(), evaluationRunId)
      this.db.prepare(`
        UPDATE runs SET current_attempt = ?, updated_at = ? WHERE evaluation_run_id = ?
      `).run(attempt, Date.now(), evaluationRunId)
      advanced = true
    })
    return advanced
  }

  /**
   * Reset one prior attempt's cancellation intent after the remote accepted cancellation.
   * @param evaluationRunId - owning Evaluation Run identity.
   * @param shardKey - deterministic call-local shard key.
   * @returns the uploaded shard ready for a new submission.
   */
  restartCancelledShard(evaluationRunId: EvaluationRunId, shardKey: string): GlmShardRecord {
    this.transaction(() => {
      const resetRequests = this.db.prepare(`
        UPDATE requests SET status = 'pending', segments_json = NULL, completed_at = NULL
        WHERE evaluation_run_id = ? AND shard_key = ?
      `).run(evaluationRunId, shardKey)
      if (resetRequests.changes < 1) {
        throw new Error(`GLM OSS ledger shard ${shardKey} has no requests`)
      }
      const resetShard = this.db.prepare(`
        UPDATE shards
        SET status = 'uploaded', remote_batch_id = NULL, output_object_key = NULL,
            error_object_key = NULL, terminal_reason = NULL, updated_at = ?
        WHERE evaluation_run_id = ? AND shard_key = ? AND status = 'cancel_requested'
      `).run(Date.now(), evaluationRunId, shardKey)
      if (resetShard.changes !== 1) {
        throw new Error(`GLM OSS ledger shard ${shardKey} has no pending cancellation`)
      }
    })
    return this.getShard(evaluationRunId, shardKey)
  }

  /**
   * Create or verify one deterministic shard and its sample request rows.
   * @param evaluationRunId - owning Evaluation Run identity.
   * @param shard - deterministic shard plan and request hashes.
   * @returns the persisted shard state.
   */
  ensureShard(evaluationRunId: EvaluationRunId, shard: PlannedGlmShard): GlmShardRecord {
    this.transaction(() => {
      const existing = this.db.prepare(`
        SELECT input_object_key, output_prefix_key, input_sha256 FROM shards
        WHERE evaluation_run_id = ? AND shard_key = ?
      `).get(evaluationRunId, shard.shardKey) as {
        input_object_key: string
        output_prefix_key: string
        input_sha256: string
      } | undefined
      if (existing === undefined) {
        this.db.prepare(`
          INSERT INTO shards (
            evaluation_run_id, shard_key, call_id, shard_index, input_object_key,
            output_prefix_key, input_sha256, status, updated_at
          ) VALUES (?, ?, ?, ?, ?, ?, ?, 'planned', ?)
        `).run(
          evaluationRunId, shard.shardKey, shard.callId, shard.shardIndex,
          shard.inputObjectKey, shard.outputPrefixKey, shard.inputSha256, Date.now(),
        )
      } else if (existing.input_object_key !== shard.inputObjectKey
        || existing.output_prefix_key !== shard.outputPrefixKey
        || existing.input_sha256 !== shard.inputSha256) {
        throw new Error(`GLM OSS ledger shard conflict for ${shard.shardKey}`)
      }
      const insert = this.db.prepare(`
        INSERT OR IGNORE INTO requests (
          evaluation_run_id, custom_id, shard_key, call_id, arm, repeat_index,
          sample_id, sample_index, request_sha256, status
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending')
      `)
      const select = this.db.prepare(`
        SELECT shard_key, call_id, arm, repeat_index, sample_id, sample_index, request_sha256
        FROM requests WHERE evaluation_run_id = ? AND custom_id = ?
      `)
      for (const request of shard.requests) {
        insert.run(
          evaluationRunId, request.customId, shard.shardKey, request.callId, request.arm,
          request.repeatIndex, request.sampleId, request.sampleIndex, request.requestSha256,
        )
        const row = select.get(evaluationRunId, request.customId) as {
          shard_key: string
          call_id: string
          arm: string
          repeat_index: number
          sample_id: string
          sample_index: number
          request_sha256: string
        }
        if (row.shard_key !== shard.shardKey || row.call_id !== request.callId || row.arm !== request.arm
          || row.repeat_index !== request.repeatIndex || row.sample_id !== request.sampleId
          || row.sample_index !== request.sampleIndex || row.request_sha256 !== request.requestSha256) {
          throw new Error(`GLM OSS ledger request conflict for ${request.customId}`)
        }
      }
    })
    return this.getShard(evaluationRunId, shard.shardKey)
  }

  /**
   * Read one required shard.
   * @param evaluationRunId - owning Evaluation Run identity.
   * @param shardKey - deterministic call-local shard key.
   * @returns the persisted shard state.
   */
  getShard(evaluationRunId: EvaluationRunId, shardKey: string): GlmShardRecord {
    const row = this.db.prepare(`
      SELECT evaluation_run_id, shard_key, input_object_key, output_prefix_key, input_sha256,
             status, remote_batch_id, output_object_key, error_object_key, terminal_reason
      FROM shards WHERE evaluation_run_id = ? AND shard_key = ?
    `).get(evaluationRunId, shardKey) as {
      evaluation_run_id: EvaluationRunId
      shard_key: string
      input_object_key: string
      output_prefix_key: string
      input_sha256: string
      status: GlmShardStatus
      remote_batch_id: string | null
      output_object_key: string | null
      error_object_key: string | null
      terminal_reason: string | null
    } | undefined
    if (row === undefined) throw new Error(`GLM OSS ledger shard ${shardKey} is missing`)
    return {
      evaluationRunId: row.evaluation_run_id,
      shardKey: row.shard_key,
      inputObjectKey: row.input_object_key,
      outputPrefixKey: row.output_prefix_key,
      inputSha256: row.input_sha256,
      status: row.status,
      ...row.remote_batch_id === null ? {} : { remoteBatchId: row.remote_batch_id },
      ...row.output_object_key === null ? {} : { outputObjectKey: row.output_object_key },
      ...row.error_object_key === null ? {} : { errorObjectKey: row.error_object_key },
      ...row.terminal_reason === null ? {} : { terminalReason: row.terminal_reason },
    }
  }

  /**
   * Advance one shard while checking its current state.
   * @param evaluationRunId - owning Evaluation Run identity.
   * @param shardKey - deterministic call-local shard key.
   * @param expected - allowed current states.
   * @param next - committed next state.
   * @param fields - optional remote identity, result objects, or terminal reason committed with the transition.
   * @returns the committed shard state.
   */
  transition(
    evaluationRunId: EvaluationRunId,
    shardKey: string,
    expected: readonly GlmShardStatus[],
    next: GlmShardStatus,
    fields: {
      remoteBatchId?: string
      outputObjectKey?: string
      errorObjectKey?: string
      terminalReason?: string
    } = {},
  ): GlmShardRecord {
    this.transaction(() => {
      const current = this.getShard(evaluationRunId, shardKey)
      if (!expected.includes(current.status)) {
        throw new Error(`GLM OSS ledger shard ${shardKey} is ${current.status}, expected ${expected.join(' or ')}`)
      }
      this.db.prepare(`
        UPDATE shards SET status = ?, remote_batch_id = COALESCE(?, remote_batch_id),
          output_object_key = COALESCE(?, output_object_key),
          error_object_key = COALESCE(?, error_object_key),
          terminal_reason = COALESCE(?, terminal_reason), updated_at = ?
        WHERE evaluation_run_id = ? AND shard_key = ?
      `).run(
        next, fields.remoteBatchId ?? null, fields.outputObjectKey ?? null,
        fields.errorObjectKey ?? null, fields.terminalReason ?? null, Date.now(),
        evaluationRunId, shardKey,
      )
    })
    return this.getShard(evaluationRunId, shardKey)
  }

  /**
   * Persist every sample outcome and atomically mark its shard complete.
   * @param evaluationRunId - owning Evaluation Run identity.
   * @param shard - deterministic shard plan.
   * @param results - exactly one parsed result for every planned request.
   * @param fields - validated OSS result object keys.
   */
  completeShard(
    evaluationRunId: EvaluationRunId,
    shard: PlannedGlmShard,
    results: ReadonlyMap<string, GlmSampleResult>,
    fields: { outputObjectKey?: string; errorObjectKey?: string },
  ): void {
    this.transaction(() => {
      const current = this.getShard(evaluationRunId, shard.shardKey)
      if (current.status !== 'submitted' && current.status !== 'running') {
        throw new Error(`GLM OSS ledger shard ${shard.shardKey} is ${current.status}, expected submitted or running`)
      }
      if (results.size !== shard.requests.length) {
        throw new Error(`GLM OSS result count does not match shard ${shard.shardKey}`)
      }
      const update = this.db.prepare(`
        UPDATE requests SET status = ?, segments_json = ?, completed_at = ?
        WHERE evaluation_run_id = ? AND custom_id = ?
      `)
      for (const request of shard.requests) {
        const result = results.get(request.customId)
        if (result === undefined) throw new Error(`GLM OSS result omitted ${request.customId}`)
        const changed = update.run(
          result.segments === null ? 'model_error' : 'completed',
          JSON.stringify(result.segments), Date.now(), evaluationRunId, request.customId,
        )
        if (changed.changes !== 1) throw new Error(`GLM OSS ledger request ${request.customId} is missing`)
      }
      const completed = this.db.prepare(`
        UPDATE shards SET status = 'completed', output_object_key = ?, error_object_key = ?, updated_at = ?
        WHERE evaluation_run_id = ? AND shard_key = ? AND status IN ('submitted', 'running')
      `).run(fields.outputObjectKey ?? null, fields.errorObjectKey ?? null, Date.now(), evaluationRunId, shard.shardKey)
      /* v8 ignore next -- the synchronous transaction validated this same shard state immediately before the update. */
      if (completed.changes !== 1) throw new Error(`GLM OSS ledger shard ${shard.shardKey} did not complete atomically`)
    })
  }

  /**
   * Load completed private sample outcomes for the requested plan.
   * @param evaluationRunId - owning Evaluation Run identity.
   * @param requests - deterministic shards whose results are required.
   * @returns all persisted terminal sample results found for the plan.
   */
  loadResults(evaluationRunId: EvaluationRunId, requests: readonly PlannedGlmShard[]): ReadonlyMap<string, GlmSampleResult> {
    const results = new Map<string, GlmSampleResult>()
    const select = this.db.prepare(`
      SELECT status, segments_json FROM requests WHERE evaluation_run_id = ? AND custom_id = ?
    `)
    for (const shard of requests) {
      for (const request of shard.requests) {
        const row = select.get(evaluationRunId, request.customId) as {
          status: string
          segments_json: string | null
        } | undefined
        if (row === undefined || (row.status !== 'completed' && row.status !== 'model_error')
          || row.segments_json === null) continue
        const parsed: unknown = JSON.parse(row.segments_json)
        if (parsed !== null && (!Array.isArray(parsed) || parsed.some(item => typeof item !== 'string'))) {
          throw new Error(`GLM OSS ledger result ${request.customId} is invalid`)
        }
        results.set(request.customId, { customId: request.customId, segments: parsed as string[] | null })
      }
    }
    return results
  }

  /**
   * List remote batches that may still need cancellation.
   * @param evaluationRunId - owning Evaluation Run identity.
   * @returns known non-terminal shard and remote batch identities.
   */
  cancelableBatches(evaluationRunId: EvaluationRunId): readonly { shardKey: string; remoteBatchId: string }[] {
    return (this.db.prepare(`
      SELECT shard_key, remote_batch_id FROM shards
      WHERE evaluation_run_id = ? AND remote_batch_id IS NOT NULL
        AND status IN ('submitted', 'running', 'cancel_requested')
    `).all(evaluationRunId) as Array<{ shard_key: string; remote_batch_id: string }>).map(row => ({
      shardKey: row.shard_key,
      remoteBatchId: row.remote_batch_id,
    }))
  }

  private transaction(action: () => void): void {
    this.db.exec('BEGIN IMMEDIATE')
    try {
      action()
      this.db.exec('COMMIT')
    } catch (error) {
      try {
        this.db.exec('ROLLBACK')
      } catch {
        // Preserve the original transaction failure.
      }
      throw error
    }
  }
}

function configure(db: DatabaseSync, path: string): void {
  db.exec('PRAGMA foreign_keys = ON')
  db.exec('PRAGMA busy_timeout = 5000')
  db.exec('PRAGMA journal_mode = WAL')
  db.exec('PRAGMA synchronous = FULL')
  const { user_version: version } = db.prepare('PRAGMA user_version').get() as { user_version: number }
  const { application_id: applicationId } = db.prepare('PRAGMA application_id').get() as { application_id: number }
  const { count } = db.prepare("SELECT COUNT(*) AS count FROM sqlite_schema WHERE name NOT GLOB 'sqlite_*'").get() as { count: number }
  if (version === 0 && (applicationId !== 0 || count > 0)) {
    throw new Error(`GLM OSS evaluator ledger at "${path}" has an unversioned schema or application identity`)
  }
  if (version !== 0 && version !== SCHEMA_VERSION) {
    throw new Error(`GLM OSS evaluator ledger at "${path}" has schema version ${version}, expected ${SCHEMA_VERSION}`)
  }
  if (version === SCHEMA_VERSION && applicationId !== APPLICATION_ID) {
    throw new Error(`GLM OSS evaluator ledger at "${path}" has application id ${applicationId}, expected ${APPLICATION_ID}`)
  }
  if (version === SCHEMA_VERSION) {
    const tables = new Set((db.prepare(`
      SELECT name FROM sqlite_schema WHERE type = 'table' AND name NOT GLOB 'sqlite_*'
    `).all() as Array<{ name: string }>).map(row => row.name))
    if (tables.size !== 3 || !['runs', 'shards', 'requests'].every(table => tables.has(table))) {
      throw new Error(`GLM OSS evaluator ledger at "${path}" has an incomplete schema`)
    }
    return
  }
  db.exec('BEGIN IMMEDIATE')
  try {
    db.exec(`
      CREATE TABLE runs (
        evaluation_run_id TEXT PRIMARY KEY,
        study_id TEXT NOT NULL,
        candidate_id TEXT NOT NULL,
        execution_identity_json TEXT NOT NULL,
        current_attempt INTEGER NOT NULL CHECK (current_attempt >= 1),
        created_at INTEGER NOT NULL,
        updated_at INTEGER NOT NULL
      ) STRICT;
      CREATE TABLE shards (
        evaluation_run_id TEXT NOT NULL REFERENCES runs(evaluation_run_id) ON DELETE CASCADE,
        shard_key TEXT NOT NULL,
        call_id TEXT NOT NULL,
        shard_index INTEGER NOT NULL CHECK (shard_index >= 0),
        input_object_key TEXT NOT NULL,
        output_prefix_key TEXT NOT NULL,
        input_sha256 TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN (
          'planned', 'uploaded', 'submitting', 'submitted', 'running', 'completed',
          'failed', 'cancel_requested', 'cancelled'
        )),
        remote_batch_id TEXT,
        output_object_key TEXT,
        error_object_key TEXT,
        terminal_reason TEXT,
        updated_at INTEGER NOT NULL,
        PRIMARY KEY (evaluation_run_id, shard_key)
      ) STRICT;
      CREATE TABLE requests (
        evaluation_run_id TEXT NOT NULL REFERENCES runs(evaluation_run_id) ON DELETE CASCADE,
        custom_id TEXT NOT NULL,
        shard_key TEXT NOT NULL,
        call_id TEXT NOT NULL,
        arm TEXT NOT NULL CHECK (arm IN ('baseline', 'candidate')),
        repeat_index INTEGER NOT NULL CHECK (repeat_index >= 1),
        sample_id TEXT NOT NULL,
        sample_index INTEGER NOT NULL CHECK (sample_index >= 0),
        request_sha256 TEXT NOT NULL,
        status TEXT NOT NULL CHECK (status IN ('pending', 'completed', 'model_error')),
        segments_json TEXT,
        completed_at INTEGER,
        PRIMARY KEY (evaluation_run_id, custom_id),
        FOREIGN KEY (evaluation_run_id, shard_key) REFERENCES shards(evaluation_run_id, shard_key) ON DELETE CASCADE
      ) STRICT;
    `)
    db.exec(`PRAGMA application_id = ${APPLICATION_ID}`)
    db.exec(`PRAGMA user_version = ${SCHEMA_VERSION}`)
    db.exec('COMMIT')
  } catch (error) {
    /* v8 ignore start -- schema DDL failure requires an external SQLite or storage fault; preserve it after best-effort rollback. */
    try {
      db.exec('ROLLBACK')
    } catch {
      // Preserve the schema initialization failure.
    }
    throw error
    /* v8 ignore stop */
  }
}
