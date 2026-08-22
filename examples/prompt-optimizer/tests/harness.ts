import { DatabaseSync } from 'node:sqlite'
import { readFile, readdir } from 'node:fs/promises'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

export { LOADER_SMOKE_TEST_TIMEOUT_MS }

const binScript = fileURLToPath(new URL('./fixtures/driver.ts', import.meta.url))
const defaultConfigPath = fileURLToPath(new URL('../cordis.yml', import.meta.url))
const kernelRoot = fileURLToPath(new URL('../../../python/prompt-optimization/src/', import.meta.url))
const seedFile = fileURLToPath(new URL('../study.seed.json', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))

interface StreamRecord {
  readonly type: string
  readonly event?: SessionEvent
  readonly output?: string
}

type ToolCallEvent = Extract<SessionEvent, { type: 'tool/call' }>
type ToolResultEvent = Extract<SessionEvent, { type: 'tool/result' }>

interface HypothesisRow {
  readonly hypothesis_id: string
  readonly status: string
  readonly statement: string
  readonly falsification_condition: string
  readonly target_cluster_ids_json: string
  readonly evidence_refs_json: string
  readonly rationale: string
}

interface ActionRow {
  readonly action_id: string
  readonly operation: string
  readonly hypothesis_id: string
  readonly expected_revision: number
  readonly committed_revision: number
  readonly request_sha256: string
  readonly request_json: string
  readonly result_json: string
}

/** Deterministic evidence projected from the assembled example and its SQLite state. */
export interface PromptOptimizerEvidence {
  readonly event_types: string[]
  readonly tool_calls: Array<{ name: string; arguments: string }>
  readonly tool_results: Array<Record<string, unknown>>
  readonly protection_flags_false: boolean
  readonly final_output: string | undefined
  readonly persistence: {
    readonly event_types: string[]
    readonly tool_call_count: number
    readonly tool_result_count: number
  }
  readonly database: {
    readonly schema_version: number
    readonly study_revision: number
    readonly hypotheses: Array<{
      hypothesis_id: string
      status: string
      statement: string
      falsification_condition: string
      target_cluster_ids: unknown
      evidence_refs: unknown
      rationale: string
    }>
    readonly actions: Array<{
      action_id: string
      operation: string
      hypothesis_id: string
      expected_revision: number
      committed_revision: number
      request_sha256: string
      request: unknown
      result: unknown
    }>
  }
}

/** Complete result from one deterministic Prompt Optimizer Loader run. */
export interface PromptOptimizerRun {
  readonly stdout: string
  readonly stderr: string
  readonly persisted: string
  readonly evidence: PromptOptimizerEvidence
}

function resultText(event: ToolResultEvent): string {
  return event.data.message.content[0].content
    .filter(block => block.type === 'text')
    .map(block => block.type === 'text' ? block.text : '')
    .join('')
}

/** Read authoritative Prompt Optimizer rows after the provider process has closed the database. */
export function readPromptOptimizerDatabase(path: string): PromptOptimizerEvidence['database'] {
  const database = new DatabaseSync(path, { readOnly: true })
  try {
    const study = database.prepare('SELECT revision FROM studies WHERE id = ?').get('segmentation-v1') as { revision: number }
    const hypotheses = database.prepare(`
      SELECT hypothesis_id, status, statement, falsification_condition,
             target_cluster_ids_json, evidence_refs_json, rationale
      FROM hypotheses WHERE study_id = ? ORDER BY position
    `).all('segmentation-v1') as unknown as HypothesisRow[]
    const actions = database.prepare(`
      SELECT action_id, operation, hypothesis_id, expected_revision,
             committed_revision, request_sha256, request_json, result_json
      FROM mutation_actions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as ActionRow[]
    const schema = database.prepare('PRAGMA user_version').get() as { user_version: number }
    return {
      schema_version: schema.user_version,
      study_revision: study.revision,
      hypotheses: hypotheses.map(row => ({
        hypothesis_id: row.hypothesis_id,
        status: row.status,
        statement: row.statement,
        falsification_condition: row.falsification_condition,
        target_cluster_ids: JSON.parse(row.target_cluster_ids_json) as unknown,
        evidence_refs: JSON.parse(row.evidence_refs_json) as unknown,
        rationale: row.rationale,
      })),
      actions: actions.map(row => ({
        action_id: row.action_id,
        operation: row.operation,
        hypothesis_id: row.hypothesis_id,
        expected_revision: row.expected_revision,
        committed_revision: row.committed_revision,
        request_sha256: row.request_sha256,
        request: JSON.parse(row.request_json) as unknown,
        result: JSON.parse(row.result_json) as unknown,
      })),
    }
  } finally {
    database.close()
  }
}

/**
 * Run the keyless observe → hypothesis commit → observe scenario through the real Loader composition.
 * @returns transcript, persisted session evidence, and independently queried SQLite state.
 */
export async function runPromptOptimizerScenario(): Promise<PromptOptimizerRun> {
  let persisted = ''
  let database: PromptOptimizerEvidence['database'] | undefined
  const task = 'Observe segmentation-v1, commit one structured hypothesis, and re-observe the new revision.'
  const { stdout, stderr } = await runLoaderSmoke({
    label: 'prompt-optimizer hypothesis write',
    tempDirPrefix: 'prompt-optimizer-hypothesis-',
    binScript,
    libBinScript: binScript,
    configPath: defaultConfigPath,
    binArgs: [defaultConfigPath, task],
    tsconfigPath,
    env: {
      DSH_PROMPT_OPTIMIZER_KERNEL_ROOT: kernelRoot,
      DSH_PROMPT_OPTIMIZER_SEED_FILE: seedFile,
      NODE_OPTIONS: [process.env.NODE_OPTIONS, '--disable-warning=ExperimentalWarning'].filter(Boolean).join(' '),
    },
    inspect: async (cwd) => {
      const relative = (await readdir(join(cwd, '.sessions'), { recursive: true }))
        .find(file => file.endsWith('.jsonl'))
      if (relative === undefined) throw new Error('prompt-optimizer example did not persist its session')
      persisted = await readFile(join(cwd, '.sessions', relative), 'utf8')
      database = readPromptOptimizerDatabase(join(cwd, 'prompt-optimizer.sqlite'))
    },
  })

  const records = stdout.trimEnd().split('\n').map(line => JSON.parse(line) as StreamRecord)
  const events = records.slice(0, -1).flatMap(record => record.event === undefined ? [] : [record.event])
  const calls = events.filter((event): event is ToolCallEvent => event.type === 'tool/call')
  const results = events.filter((event): event is ToolResultEvent => event.type === 'tool/result')
  const payloadTexts = results.map(resultText)
  const parsePayload = (index: number): Record<string, unknown> => {
    const payload = payloadTexts[index]
    if (payload === undefined) return {}
    try { return JSON.parse(payload) as Record<string, unknown> } catch { return {} }
  }
  const initial = parsePayload(0)
  const committed = parsePayload(1)
  const consolidated = parsePayload(2)
  const persistedRecords = persisted.trimEnd().split('\n').map(line => JSON.parse(line) as { type?: string })
  if (database === undefined) throw new Error('prompt-optimizer database was not inspected')

  return {
    stdout,
    stderr,
    persisted,
    evidence: {
      event_types: events.map(event => event.type),
      tool_calls: calls.map(call => ({ name: call.data.name, arguments: call.data.arguments })),
      tool_results: [
        {
          revision: initial.revision,
          hypothesis_ids: Array.isArray(initial.hypotheses)
            ? (initial.hypotheses as Array<{ hypothesis_id?: string }>).map(hypothesis => hypothesis.hypothesis_id)
            : [],
          allowed_actions: initial.allowed_actions,
        },
        {
          action_id: committed.action_id,
          hypothesis_id: committed.hypothesis_id,
          operation: committed.operation,
          status: committed.status,
          previous_revision: committed.previous_revision,
          new_revision: committed.new_revision,
        },
        {
          revision: consolidated.revision,
          hypotheses: Array.isArray(consolidated.hypotheses)
            ? (consolidated.hypotheses as Array<{ hypothesis_id?: string; status?: string }>).map(hypothesis => ({
              hypothesis_id: hypothesis.hypothesis_id,
              status: hypothesis.status,
            }))
            : [],
          allowed_actions: consolidated.allowed_actions,
        },
      ],
      protection_flags_false: payloadTexts.every(text =>
        !/"raw_examples_included":\s*true|"per_example_outputs_included":\s*true|"protected_metrics_included":\s*true/.test(text),
      ),
      final_output: records.at(-1)?.output,
      persistence: {
        event_types: persistedRecords.flatMap(record => record.type === undefined ? [] : [record.type]),
        tool_call_count: persistedRecords.filter(record => record.type === 'tool/call').length,
        tool_result_count: persistedRecords.filter(record => record.type === 'tool/result').length,
      },
      database,
    },
  }
}
