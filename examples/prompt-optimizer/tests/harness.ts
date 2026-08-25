import { createHash } from 'node:crypto'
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
const CANDIDATE_PROMPT = 'Segment compound product-model suffixes as one unit unless aggregate evidence identifies an explicit lexical boundary.'
const EXPOSED_PROTECTION_FLAGS = [
  /"raw_examples_included":\s*true/,
  /"per_example_outputs_included":\s*true/,
  /"protected_metrics_included":\s*true/,
  /"selection_inputs_included":\s*true/,
  /"selection_outputs_included":\s*true/,
]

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

interface ControllerLeaseRow {
  readonly generation: number
  readonly status: string
  readonly acquired_revision: number
  readonly ended_revision: number | null
}

interface ControllerActionRow {
  readonly operation: string
  readonly expected_revision: number
  readonly committed_revision: number
}

interface HypothesisActionRow extends ControllerActionRow {
  readonly action_id: string
  readonly hypothesis_id: string
  readonly controller_generation: number
}

interface CandidateActionRow extends ControllerActionRow {
  readonly action_id: string
  readonly hypothesis_id: string
  readonly candidate_id: string
  readonly parent_candidate_ids_json: string
  readonly prompt_artifact_ref: string
  readonly prompt_sha256: string
  readonly prompt_byte_size: number
  readonly controller_generation: number
  readonly status: string
  readonly request_json: string
}

interface CandidateRow {
  readonly candidate_id: string
  readonly hypothesis_id: string
  readonly status: string
  readonly generation: number
  readonly prompt_artifact_ref: string
  readonly prompt_sha256: string
  readonly created_action_id: string
  readonly created_revision: number
}

interface CandidateParentRow {
  readonly candidate_id: string
  readonly position: number
  readonly parent_candidate_id: string
}

interface EvaluationRunRow {
  readonly evaluation_run_id: string
  readonly candidate_id: string
  readonly evaluation_scope: string
  readonly evaluation_profile: string
  readonly checkpoint_prompt_ref: string | null
  readonly candidate_prompt_ref: string | null
  readonly selection_manifest_id: string | null
  readonly selection_manifest_sha256: string | null
  readonly evaluator_provider: string | null
  readonly evaluator_model: string | null
  readonly evaluator_max_tokens: number | null
  readonly evaluator_reasoning_effort: string | null
  readonly status: string
  readonly current_attempt: number
  readonly evidence_ref: string | null
  readonly reason_code: string | null
  readonly created_revision: number
  readonly settled_revision: number | null
}

interface EvaluationActionRow {
  readonly action_id: string
  readonly operation: string
  readonly evaluation_run_id: string
  readonly attempt: number
  readonly status: string
  readonly job_id: string | null
  readonly expected_revision: number
  readonly committed_revision: number
}

interface BudgetReservationRow {
  readonly evaluation_run_id: string
  readonly budget_name: string
  readonly amount: number
  readonly committed_amount: number
  readonly released_amount: number
  readonly status: string
  readonly created_revision: number
  readonly settled_revision: number | null
}

interface EvaluationCallResultRow {
  readonly evaluation_run_id: string
  readonly call_id: string
  readonly arm: string
  readonly repeat_index: number
  readonly output_sha256: string
  readonly created_attempt: number
}

interface ArtifactObjectRow {
  readonly ref: string
  readonly sha256: string
  readonly kind: string
  readonly media_type: string
  readonly byte_size: number
  readonly created_action_id: string
}

interface BudgetRow {
  readonly name: string
  readonly hard_limit: number
  readonly used: number
}

/** Deterministic evidence projected from the assembled example and its durable state. */
export interface PromptOptimizerEvidence {
  readonly event_types: string[]
  readonly tool_calls: Array<{ name: string; arguments: string }>
  readonly tool_results: Array<Record<string, unknown>>
  readonly protection_flags_false: boolean
  readonly final_output: string | undefined
  readonly persistence: {
    readonly event_types: string[]
    readonly controller_change_count: number
    readonly evaluation_job_count: number
    readonly evaluation_llm_request_count: number
    readonly tool_call_count: number
    readonly tool_result_count: number
  }
  readonly artifact_store: {
    readonly object_count: number
    readonly prompt_sha256: string | undefined
    readonly byte_size: number | undefined
    readonly content_hash_matches: boolean
    readonly content_matches_candidate_prompt: boolean
    readonly checkpoint_prompt_count: number
    readonly selection_manifest_count: number
    readonly evaluation_evidence_count: number
    readonly all_content_hashes_match: boolean
  }
  readonly database: {
    readonly schema_version: number
    readonly study_revision: number
    readonly controller_leases: ControllerLeaseRow[]
    readonly controller_actions: ControllerActionRow[]
    readonly hypotheses: Array<{
      hypothesis_id: string
      status: string
      statement: string
      falsification_condition: string
      target_cluster_ids: unknown
      evidence_refs: unknown
      rationale: string
    }>
    readonly hypothesis_actions: HypothesisActionRow[]
    readonly candidate_actions: Array<Omit<CandidateActionRow, 'parent_candidate_ids_json' | 'request_json'> & {
      parent_candidate_ids: unknown
      request_contains_prompt_content: boolean
    }>
    readonly candidates: CandidateRow[]
    readonly candidate_parents: CandidateParentRow[]
    readonly evaluation_runs: EvaluationRunRow[]
    readonly evaluation_actions: EvaluationActionRow[]
    readonly budget_reservations: BudgetReservationRow[]
    readonly evaluation_call_results: EvaluationCallResultRow[]
    readonly artifact_objects: ArtifactObjectRow[]
    readonly budgets: BudgetRow[]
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
    const controllerLeases = database.prepare(`
      SELECT generation, status, acquired_revision, ended_revision
      FROM controller_leases WHERE study_id = ? ORDER BY generation
    `).all('segmentation-v1') as unknown as ControllerLeaseRow[]
    const controllerActions = database.prepare(`
      SELECT operation, expected_revision, committed_revision
      FROM controller_lease_actions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as ControllerActionRow[]
    const hypotheses = database.prepare(`
      SELECT hypothesis_id, status, statement, falsification_condition,
             target_cluster_ids_json, evidence_refs_json, rationale
      FROM hypotheses WHERE study_id = ? ORDER BY position
    `).all('segmentation-v1') as unknown as HypothesisRow[]
    const hypothesisActions = database.prepare(`
      SELECT action_id, operation, hypothesis_id, controller_generation,
             expected_revision, committed_revision
      FROM mutation_actions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as HypothesisActionRow[]
    const candidateActions = database.prepare(`
      SELECT action_id, operation, hypothesis_id, candidate_id, parent_candidate_ids_json,
             prompt_artifact_ref, prompt_sha256, prompt_byte_size, controller_generation,
             expected_revision, committed_revision, status, request_json
      FROM candidate_actions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as CandidateActionRow[]
    const candidates = database.prepare(`
      SELECT candidate_id, hypothesis_id, status, generation, prompt_artifact_ref,
             prompt_sha256, created_action_id, created_revision
      FROM candidates WHERE study_id = ? ORDER BY position
    `).all('segmentation-v1') as unknown as CandidateRow[]
    const candidateParents = database.prepare(`
      SELECT candidate_id, position, parent_candidate_id
      FROM candidate_parents WHERE study_id = ? ORDER BY candidate_id, position
    `).all('segmentation-v1') as unknown as CandidateParentRow[]
    const evaluationRuns = database.prepare(`
      SELECT evaluation_run_id, candidate_id, evaluation_scope, evaluation_profile,
             checkpoint_prompt_ref, candidate_prompt_ref, selection_manifest_id,
             selection_manifest_sha256, evaluator_provider, evaluator_model,
             evaluator_max_tokens, evaluator_reasoning_effort, status, current_attempt,
             evidence_ref, reason_code, created_revision, settled_revision
      FROM evaluation_runs WHERE study_id = ? ORDER BY position
    `).all('segmentation-v1') as unknown as EvaluationRunRow[]
    const evaluationActions = database.prepare(`
      SELECT action_id, operation, evaluation_run_id, attempt, status, job_id,
             expected_revision, committed_revision
      FROM evaluation_actions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as EvaluationActionRow[]
    const budgetReservations = database.prepare(`
      SELECT evaluation_run_id, budget_name, amount, committed_amount, released_amount,
             status, created_revision, settled_revision
      FROM budget_reservations WHERE study_id = ? ORDER BY created_revision
    `).all('segmentation-v1') as unknown as BudgetReservationRow[]
    const evaluationCallResults = database.prepare(`
      SELECT evaluation_run_id, call_id, arm, repeat_index, output_sha256, created_attempt
      FROM evaluation_call_results WHERE study_id = ? ORDER BY evaluation_run_id, repeat_index, arm
    `).all('segmentation-v1') as unknown as EvaluationCallResultRow[]
    const artifactObjects = database.prepare(`
      SELECT ref, sha256, kind, media_type, byte_size, created_action_id
      FROM artifact_objects ORDER BY ref
    `).all() as unknown as ArtifactObjectRow[]
    const budgets = database.prepare(`
      SELECT name, hard_limit, used
      FROM budget_counters WHERE study_id = ? ORDER BY position
    `).all('segmentation-v1') as unknown as BudgetRow[]
    const schema = database.prepare('PRAGMA user_version').get() as { user_version: number }
    return {
      schema_version: schema.user_version,
      study_revision: study.revision,
      controller_leases: controllerLeases,
      controller_actions: controllerActions,
      hypotheses: hypotheses.map(row => ({
        hypothesis_id: row.hypothesis_id,
        status: row.status,
        statement: row.statement,
        falsification_condition: row.falsification_condition,
        target_cluster_ids: JSON.parse(row.target_cluster_ids_json) as unknown,
        evidence_refs: JSON.parse(row.evidence_refs_json) as unknown,
        rationale: row.rationale,
      })),
      hypothesis_actions: hypothesisActions,
      candidate_actions: candidateActions.map(({ parent_candidate_ids_json, request_json, ...row }) => ({
        ...row,
        parent_candidate_ids: JSON.parse(parent_candidate_ids_json) as unknown,
        request_contains_prompt_content: request_json.includes(CANDIDATE_PROMPT),
      })),
      candidates,
      candidate_parents: candidateParents,
      evaluation_runs: evaluationRuns,
      evaluation_actions: evaluationActions,
      budget_reservations: budgetReservations,
      evaluation_call_results: evaluationCallResults,
      artifact_objects: artifactObjects,
      budgets,
    }
  } finally {
    database.close()
  }
}

/** Run the keyless Controller-owned Hypothesis-to-Selection scenario through the real Loader composition. */
export async function runPromptOptimizerScenario(): Promise<PromptOptimizerRun> {
  let persisted = ''
  let database: PromptOptimizerEvidence['database'] | undefined
  let artifactStore: PromptOptimizerEvidence['artifact_store'] | undefined
  const task = 'Use the attached Controller Lease to observe segmentation-v1, commit one hypothesis, materialize one Candidate Prompt, run and collect its static Screen Job, re-observe, run and collect one selection-v1 paired Evaluation, then re-observe revision 10. Do not run protected evaluation, Gate, promotion, or Goal completion.'
  const { stdout, stderr } = await runLoaderSmoke({
    label: 'prompt-optimizer Controller-owned Selection Evaluation',
    tempDirPrefix: 'prompt-optimizer-selection-',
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
      const promptArtifact = database.artifact_objects.find(artifact => artifact.kind === 'candidate_prompt')
      const objectChecks = await Promise.all(database.artifact_objects.map(async (artifact) => {
        const bytes = await readFile(join(cwd, 'prompt-optimizer-artifacts', artifact.sha256.slice(0, 2), artifact.sha256))
        return createHash('sha256').update(bytes).digest('hex') === artifact.sha256
      }))
      if (promptArtifact === undefined) {
        artifactStore = {
          object_count: database.artifact_objects.length,
          prompt_sha256: undefined,
          byte_size: undefined,
          content_hash_matches: false,
          content_matches_candidate_prompt: false,
          checkpoint_prompt_count: database.artifact_objects.filter(artifact => artifact.kind === 'checkpoint_prompt').length,
          selection_manifest_count: database.artifact_objects.filter(artifact => artifact.kind === 'selection_manifest').length,
          evaluation_evidence_count: database.artifact_objects.filter(artifact => artifact.kind === 'evaluation_evidence').length,
          all_content_hashes_match: objectChecks.every(Boolean),
        }
      } else {
        const bytes = await readFile(join(cwd, 'prompt-optimizer-artifacts', promptArtifact.sha256.slice(0, 2), promptArtifact.sha256))
        artifactStore = {
          object_count: database.artifact_objects.length,
          prompt_sha256: promptArtifact.sha256,
          byte_size: bytes.byteLength,
          content_hash_matches: createHash('sha256').update(bytes).digest('hex') === promptArtifact.sha256,
          content_matches_candidate_prompt: bytes.toString('utf8') === CANDIDATE_PROMPT,
          checkpoint_prompt_count: database.artifact_objects.filter(artifact => artifact.kind === 'checkpoint_prompt').length,
          selection_manifest_count: database.artifact_objects.filter(artifact => artifact.kind === 'selection_manifest').length,
          evaluation_evidence_count: database.artifact_objects.filter(artifact => artifact.kind === 'evaluation_evidence').length,
          all_content_hashes_match: objectChecks.every(Boolean),
        }
      }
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
  const hypothesisAction = parsePayload(1)
  const hypothesisObservation = parsePayload(2)
  const candidateAction = parsePayload(3)
  const candidateObservation = parsePayload(4)
  const screenAction = parsePayload(5)
  const screenJobOutput = payloadTexts[6]
  const screenObservation = parsePayload(7)
  const selectionAction = parsePayload(8)
  const selectionJobOutput = payloadTexts[9]
  const selectionObservation = parsePayload(10)
  const persistedRecords = persisted.trimEnd().split('\n').map(line => JSON.parse(line) as { type?: string })
  if (database === undefined || artifactStore === undefined) {
    throw new Error('prompt-optimizer durable state was not inspected')
  }
  type CandidateSummary = {
    candidate_id: string | undefined
    hypothesis_id: string | undefined
    generation: number | undefined
  }
  const summaries = (value: unknown): CandidateSummary[] => {
    const candidates = object(value)?.candidates
    return Array.isArray(candidates)
      ? (candidates as CandidateSummary[]).map(candidate => ({
        candidate_id: candidate.candidate_id,
        hypothesis_id: candidate.hypothesis_id,
        generation: candidate.generation,
      }))
      : []
  }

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
          controller: initial.controller,
          hypothesis_ids: Array.isArray(initial.hypotheses)
            ? (initial.hypotheses as Array<{ hypothesis_id?: string }>).map(hypothesis => hypothesis.hypothesis_id)
            : [],
          candidate_ids: summaries(initial.frontier).map(candidate => candidate.candidate_id),
          allowed_actions: initial.allowed_actions,
        },
        {
          action_id: hypothesisAction.action_id,
          hypothesis_id: hypothesisAction.hypothesis_id,
          operation: hypothesisAction.operation,
          status: hypothesisAction.status,
          previous_revision: hypothesisAction.previous_revision,
          new_revision: hypothesisAction.new_revision,
        },
        {
          revision: hypothesisObservation.revision,
          controller: hypothesisObservation.controller,
          hypotheses: Array.isArray(hypothesisObservation.hypotheses)
            ? (hypothesisObservation.hypotheses as Array<{ hypothesis_id?: string; status?: string }>).map(hypothesis => ({
              hypothesis_id: hypothesis.hypothesis_id,
              status: hypothesis.status,
            }))
            : [],
          candidates: summaries(hypothesisObservation.frontier),
          allowed_actions: hypothesisObservation.allowed_actions,
        },
        {
          action_id: candidateAction.action_id,
          candidate_id: candidateAction.candidate_id,
          hypothesis_id: candidateAction.hypothesis_id,
          operation: candidateAction.operation,
          status: candidateAction.status,
          generation: candidateAction.generation,
          parent_candidate_ids: candidateAction.parent_candidate_ids,
          prompt_artifact_ref: candidateAction.prompt_artifact_ref,
          prompt_sha256: candidateAction.prompt_sha256,
          budget: candidateAction.budget,
          previous_revision: candidateAction.previous_revision,
          new_revision: candidateAction.new_revision,
        },
        {
          revision: candidateObservation.revision,
          controller: candidateObservation.controller,
          candidates: summaries(candidateObservation.frontier),
          evaluations: candidateObservation.evaluations,
          budget: candidateObservation.budget,
          allowed_actions: candidateObservation.allowed_actions,
        },
        {
          action_id: screenAction.action_id,
          operation: screenAction.operation,
          evaluation_run_id: screenAction.evaluation_run_id,
          candidate_id: screenAction.candidate_id,
          evaluation_scope: screenAction.evaluation_scope,
          evaluation_profile: screenAction.evaluation_profile,
          status: screenAction.status,
          attempt: screenAction.attempt,
          job_id: screenAction.job_id,
          budgets: screenAction.budgets,
          previous_revision: screenAction.previous_revision,
          new_revision: screenAction.new_revision,
        },
        { job_output: screenJobOutput },
        {
          revision: screenObservation.revision,
          controller: screenObservation.controller,
          candidates: summaries(screenObservation.frontier),
          evaluations: screenObservation.evaluations,
          budget: screenObservation.budget,
          allowed_actions: screenObservation.allowed_actions,
        },
        {
          action_id: selectionAction.action_id,
          operation: selectionAction.operation,
          evaluation_run_id: selectionAction.evaluation_run_id,
          candidate_id: selectionAction.candidate_id,
          evaluation_scope: selectionAction.evaluation_scope,
          evaluation_profile: selectionAction.evaluation_profile,
          status: selectionAction.status,
          attempt: selectionAction.attempt,
          job_id: selectionAction.job_id,
          budgets: selectionAction.budgets,
          selection: selectionAction.selection,
          previous_revision: selectionAction.previous_revision,
          new_revision: selectionAction.new_revision,
        },
        { job_output: selectionJobOutput },
        {
          revision: selectionObservation.revision,
          controller: selectionObservation.controller,
          candidates: summaries(selectionObservation.frontier),
          evaluations: selectionObservation.evaluations,
          budget: selectionObservation.budget,
          allowed_actions: selectionObservation.allowed_actions,
        },
      ],
      protection_flags_false: payloadTexts.every(text =>
        EXPOSED_PROTECTION_FLAGS.every(pattern => !pattern.test(text)),
      ),
      final_output: records.at(-1)?.output,
      persistence: {
        event_types: persistedRecords.flatMap(record => record.type === undefined ? [] : [record.type]),
        controller_change_count: persistedRecords.filter(record =>
          record.type === 'prompt-optimization/controller-change').length,
        evaluation_job_count: persistedRecords.filter(record =>
          record.type === 'prompt-optimization/evaluation-job').length,
        evaluation_llm_request_count: persistedRecords.filter(record =>
          record.type === 'prompt-optimization/evaluation-llm-request').length,
        tool_call_count: persistedRecords.filter(record => record.type === 'tool/call').length,
        tool_result_count: persistedRecords.filter(record => record.type === 'tool/result').length,
      },
      artifact_store: artifactStore,
      database,
    },
  }
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}
