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
const seedFile = fileURLToPath(new URL('../autonomous-study.seed.json', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))
const CANDIDATE_PROMPT = 'Segment compound product-model suffixes as one unit unless aggregate evidence identifies an explicit lexical boundary.'
const ALTERNATIVE_CANDIDATE_PROMPT = 'Explicitly split recognized product brands from model identifiers while preserving complete accessory noun compounds and avoiding splits within known product names.'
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

interface EpisodeActionRow extends ControllerActionRow {
  readonly action_id: string
  readonly operation: string
  readonly episode_id: string
  readonly hypothesis_id: string
  readonly candidate_limit: number
  readonly controller_generation: number
}

interface EpisodeRow {
  readonly episode_id: string
  readonly hypothesis_id: string
  readonly status: string
  readonly candidate_limit: number
  readonly selected_candidate_id: string | null
  readonly created_action_id: string
  readonly created_revision: number
  readonly closed_revision: number | null
}

interface CandidateActionRow extends ControllerActionRow {
  readonly action_id: string
  readonly episode_id: string
  readonly hypothesis_id: string
  readonly candidate_id: string
  readonly candidate_ordinal: number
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
  readonly episode_id: string
  readonly candidate_ordinal: number
  readonly hypothesis_id: string
  readonly status: string
  readonly generation: number
  readonly prompt_artifact_ref: string
  readonly prompt_sha256: string
  readonly created_action_id: string
  readonly created_revision: number
}

interface CandidatePoolActionRow extends ControllerActionRow {
  readonly action_id: string
  readonly operation: string
  readonly episode_id: string
  readonly report_ref: string
  readonly report_sha256: string
  readonly result_json: string
}

interface CandidateRankingRow {
  readonly episode_id: string
  readonly stage: string
  readonly candidate_id: string
  readonly rank: number | null
  readonly selected: number
  readonly frontier: number
  readonly metrics_json: string
  readonly reason_codes_json: string
  readonly action_id: string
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
  readonly screen_manifest_id: string | null
  readonly screen_manifest_sha256: string | null
  readonly selection_manifest_id: string | null
  readonly selection_manifest_sha256: string | null
  readonly dev_manifest_id: string | null
  readonly dev_manifest_sha256: string | null
  readonly protected_manifest_id: string | null
  readonly protected_manifest_sha256: string | null
  readonly goal_objective_sha256: string | null
  readonly evaluator_backend_id: string | null
  readonly evaluator_evidence_grade: string | null
  readonly evaluator_execution_mode: string | null
  readonly evaluator_execution_identity_json: string | null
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

interface CausalLedgerRow {
  readonly evaluation_run_id: string
  readonly candidate_id: string
  readonly hypothesis_id: string
  readonly hypothesis_outcome: string
  readonly aligned_sample_count: number
  readonly outcome_counts_json: string
  readonly cluster_outcomes_json: string
  readonly evidence_ref: string
  readonly evidence_sha256: string
  readonly committed_revision: number
}

interface FinalistDecisionRow {
  readonly evaluation_run_id: string
  readonly candidate_id: string
  readonly episode_id: string
  readonly decision: string
  readonly reason_code: string
  readonly gate_band: string
  readonly reason_codes_json: string
  readonly opt_val_evidence_ref: string
  readonly dev_evidence_ref: string
  readonly decision_hash: string
  readonly report_ref: string
  readonly committed_revision: number
}

interface ContinuationDirectiveRow {
  readonly directive_id: string
  readonly operation: string
  readonly episode_id: string
  readonly hypothesis_id: string
  readonly target_cluster_ids_json: string
  readonly evidence_refs_json: string
  readonly rationale: string
  readonly next_action: string
  readonly committed_revision: number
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

interface GateDecisionRow {
  readonly evaluation_run_id: string
  readonly candidate_id: string
  readonly decision: string
  readonly reason_code: string
  readonly repeat_count: number
  readonly decision_hash: string
  readonly evidence_ref: string
  readonly committed_revision: number
}

interface PromotionRow {
  readonly candidate_id: string
  readonly evaluation_run_id: string
  readonly prompt_artifact_ref: string
  readonly prompt_sha256: string
  readonly protected_decision_hash: string
  readonly promoted_revision: number
}

interface CompletionCertificateBaseRow {
  readonly study_id: string
  readonly certificate_id: string
  readonly certificate_sha256: string
  readonly study_revision: number
  readonly harness_session_id: string
  readonly goal_id: string
  readonly goal_objective_sha256: string
  readonly budget_audit_sha256: string
  readonly artifact_manifest_sha256: string
}

interface PromotionCompletionCertificateRow extends CompletionCertificateBaseRow {
  readonly terminal_state: 'completed'
  readonly outcome: 'promoted'
  readonly candidate_id: string
  readonly evaluation_run_id: string
  readonly metrics_summary_sha256: string
  readonly protected_decision_sha256: string
}

interface ExhaustionCompletionCertificateRow extends CompletionCertificateBaseRow {
  readonly terminal_state: 'exhausted'
  readonly outcome: 'exhausted'
  readonly directive_id: string
  readonly episode_id: string
  readonly hypothesis_id: string
  readonly reason_codes: unknown
  readonly insufficient_budget_names: unknown
  readonly exhaustion_summary_sha256: string
}

type CompletionCertificateRow = PromotionCompletionCertificateRow | ExhaustionCompletionCertificateRow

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
    readonly screen_evaluation_llm_request_count: number
    readonly evaluation_llm_request_count: number
    readonly development_evaluation_llm_request_count: number
    readonly protected_evaluation_llm_request_count: number
    readonly approval_asked_count: number
    readonly approval_decided_count: number
    readonly goal_round_count: number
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
    readonly screen_manifest_count: number
    readonly selection_manifest_count: number
    readonly dev_manifest_count: number
    readonly protected_manifest_count: number
    readonly candidate_prompt_count: number
    readonly evaluation_evidence_count: number
    readonly causal_evidence_count: number
    readonly pareto_report_count: number
    readonly finalist_evaluation_evidence_count: number
    readonly finalist_report_count: number
    readonly protected_evaluation_evidence_count: number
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
    readonly episode_actions: EpisodeActionRow[]
    readonly episodes: EpisodeRow[]
    readonly candidate_actions: Array<Omit<CandidateActionRow, 'parent_candidate_ids_json' | 'request_json'> & {
      parent_candidate_ids: unknown
      request_contains_prompt_content: boolean
    }>
    readonly candidates: CandidateRow[]
    readonly candidate_parents: CandidateParentRow[]
    readonly candidate_pool_actions: Array<Omit<CandidatePoolActionRow, 'result_json'> & {
      status: string
      selected_candidate_ids: unknown
      finalist_candidate_id?: unknown
    }>
    readonly candidate_rankings: Array<Omit<CandidateRankingRow, 'metrics_json' | 'reason_codes_json'> & {
      metrics: unknown
      reason_codes: unknown
    }>
    readonly evaluation_runs: EvaluationRunRow[]
    readonly evaluation_actions: EvaluationActionRow[]
    readonly budget_reservations: BudgetReservationRow[]
    readonly evaluation_call_results: EvaluationCallResultRow[]
    readonly causal_ledger_entries: Array<Omit<CausalLedgerRow, 'outcome_counts_json' | 'cluster_outcomes_json'> & {
      outcome_counts: unknown
      cluster_outcomes: unknown
    }>
    readonly finalist_decisions: Array<Omit<FinalistDecisionRow, 'reason_codes_json'> & {
      reason_codes: unknown
    }>
    readonly continuation_directives: Array<Omit<ContinuationDirectiveRow, 'target_cluster_ids_json' | 'evidence_refs_json'> & {
      target_cluster_ids: unknown
      evidence_refs: unknown
    }>
    readonly gate_decisions: GateDecisionRow[]
    readonly promotions: PromotionRow[]
    readonly completion_certificates: CompletionCertificateRow[]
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

function stabilizeCompletionIdentities(
  evidence: PromptOptimizerEvidence,
): PromptOptimizerEvidence {
  const certificate = evidence.database.completion_certificates[0]
  if (certificate === undefined) return evidence
  const replacements = [
    [certificate.certificate_id, `completion-certificate-${'0'.repeat(64)}`],
    [certificate.certificate_sha256, '0'.repeat(64)],
    [certificate.harness_session_id, 'session-prompt-optimizer'],
    [certificate.goal_id, 'goal-prompt-optimizer'],
  ] as const
  let serialized = JSON.stringify(evidence)
  for (const [actual, stable] of replacements) serialized = serialized.replaceAll(actual, stable)
  return JSON.parse(serialized) as PromptOptimizerEvidence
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
    const episodeActions = database.prepare(`
      SELECT action_id, operation, episode_id, hypothesis_id, candidate_limit,
             controller_generation, expected_revision, committed_revision
      FROM episode_actions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as EpisodeActionRow[]
    const episodes = database.prepare(`
      SELECT episode_id, hypothesis_id, status, candidate_limit, selected_candidate_id,
             created_action_id, created_revision, closed_revision
      FROM episodes WHERE study_id = ? ORDER BY position
    `).all('segmentation-v1') as unknown as EpisodeRow[]
    const candidateActions = database.prepare(`
      SELECT action_id, operation, episode_id, hypothesis_id, candidate_id,
             candidate_ordinal, parent_candidate_ids_json, prompt_artifact_ref,
             prompt_sha256, prompt_byte_size, controller_generation, expected_revision,
             committed_revision, status, request_json
      FROM candidate_actions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as CandidateActionRow[]
    const candidates = database.prepare(`
      SELECT candidate_id, episode_id, candidate_ordinal, hypothesis_id, status,
             generation, prompt_artifact_ref, prompt_sha256, created_action_id,
             created_revision
      FROM candidates WHERE study_id = ? ORDER BY position
    `).all('segmentation-v1') as unknown as CandidateRow[]
    const candidateParents = database.prepare(`
      SELECT candidate_id, position, parent_candidate_id
      FROM candidate_parents WHERE study_id = ? ORDER BY candidate_id, position
    `).all('segmentation-v1') as unknown as CandidateParentRow[]
    const candidatePoolActions = database.prepare(`
      SELECT action_id, operation, episode_id, report_ref, report_sha256,
             expected_revision, committed_revision, result_json
      FROM candidate_pool_actions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as CandidatePoolActionRow[]
    const candidateRankings = database.prepare(`
      SELECT episode_id, stage, candidate_id, rank, selected, frontier,
             metrics_json, reason_codes_json, action_id
      FROM candidate_rankings WHERE study_id = ? ORDER BY episode_id, stage, candidate_id
    `).all('segmentation-v1') as unknown as CandidateRankingRow[]
    const evaluationRuns = database.prepare(`
      SELECT evaluation_run_id, candidate_id, evaluation_scope, evaluation_profile,
             checkpoint_prompt_ref, candidate_prompt_ref, screen_manifest_id,
             screen_manifest_sha256, selection_manifest_id, selection_manifest_sha256,
             dev_manifest_id, dev_manifest_sha256, protected_manifest_id,
             protected_manifest_sha256, goal_objective_sha256,
             evaluator_backend_id, evaluator_evidence_grade,
             evaluator_execution_mode, evaluator_execution_identity_json,
             evaluator_provider, evaluator_model,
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
    const causalLedgerEntries = database.prepare(`
      SELECT evaluation_run_id, candidate_id, hypothesis_id, hypothesis_outcome,
             aligned_sample_count, outcome_counts_json, cluster_outcomes_json,
             evidence_ref, evidence_sha256, committed_revision
      FROM causal_ledger_entries WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as CausalLedgerRow[]
    const finalistDecisions = database.prepare(`
      SELECT evaluation_run_id, candidate_id, episode_id, decision, reason_code,
             gate_band, reason_codes_json, opt_val_evidence_ref, dev_evidence_ref,
             decision_hash, report_ref, committed_revision
      FROM finalist_decisions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as FinalistDecisionRow[]
    const continuationDirectives = database.prepare(`
      SELECT directive_id, operation, episode_id, hypothesis_id,
             target_cluster_ids_json, evidence_refs_json, rationale, next_action,
             committed_revision
      FROM continuation_directives WHERE study_id = ? ORDER BY position
    `).all('segmentation-v1') as unknown as ContinuationDirectiveRow[]
    const gateDecisions = database.prepare(`
      SELECT evaluation_run_id, candidate_id, decision, reason_code, repeat_count,
             decision_hash, evidence_ref, committed_revision
      FROM gate_decisions WHERE study_id = ? ORDER BY committed_revision
    `).all('segmentation-v1') as unknown as GateDecisionRow[]
    const promotions = database.prepare(`
      SELECT candidate_id, evaluation_run_id, prompt_artifact_ref, prompt_sha256,
             protected_decision_hash, promoted_revision
      FROM promotions WHERE study_id = ? ORDER BY promoted_revision
    `).all('segmentation-v1') as unknown as PromotionRow[]
    const promotionCertificates = database.prepare(`
      SELECT study_id, certificate_id, certificate_sha256, study_revision,
             terminal_state, outcome, candidate_id, evaluation_run_id,
             harness_session_id, goal_id, goal_objective_sha256,
             metrics_summary_sha256, protected_decision_sha256,
             budget_audit_sha256, artifact_manifest_sha256
      FROM completion_certificates WHERE study_id = ? ORDER BY certificate_id
    `).all('segmentation-v1') as unknown as PromotionCompletionCertificateRow[]
    const exhaustionCertificates = database.prepare(`
      SELECT study_id, certificate_id, certificate_sha256, study_revision,
             terminal_state, outcome, directive_id, episode_id, hypothesis_id,
             reason_codes_json, insufficient_budget_names_json,
             harness_session_id, goal_id, goal_objective_sha256,
             exhaustion_summary_sha256, budget_audit_sha256,
             artifact_manifest_sha256
      FROM exhaustion_certificates WHERE study_id = ? ORDER BY certificate_id
    `).all('segmentation-v1') as unknown as Array<CompletionCertificateBaseRow & {
      terminal_state: 'exhausted'
      outcome: 'exhausted'
      directive_id: string
      episode_id: string
      hypothesis_id: string
      reason_codes_json: string
      insufficient_budget_names_json: string
      exhaustion_summary_sha256: string
    }>
    const completionCertificates: CompletionCertificateRow[] = [
      ...promotionCertificates,
      ...exhaustionCertificates.map(({
        reason_codes_json, insufficient_budget_names_json, ...certificate
      }) => ({
        ...certificate,
        reason_codes: JSON.parse(reason_codes_json) as unknown,
        insufficient_budget_names: JSON.parse(insufficient_budget_names_json) as unknown,
      })),
    ].sort((left, right) => left.study_revision - right.study_revision)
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
      episode_actions: episodeActions,
      episodes,
      candidate_actions: candidateActions.map(({ parent_candidate_ids_json, request_json, ...row }) => ({
        ...row,
        parent_candidate_ids: JSON.parse(parent_candidate_ids_json) as unknown,
        request_contains_prompt_content: request_json.includes(CANDIDATE_PROMPT)
          || request_json.includes(ALTERNATIVE_CANDIDATE_PROMPT),
      })),
      candidates,
      candidate_parents: candidateParents,
      candidate_pool_actions: candidatePoolActions.map(({ result_json, ...row }) => {
        const result = JSON.parse(result_json) as Record<string, unknown>
        return {
          ...row,
          status: String(result.status),
          selected_candidate_ids: result.selected_candidate_ids,
          ...result.finalist_candidate_id === undefined
            ? {}
            : { finalist_candidate_id: result.finalist_candidate_id },
        }
      }),
      candidate_rankings: candidateRankings.map(({ metrics_json, reason_codes_json, ...row }) => ({
        ...row,
        metrics: JSON.parse(metrics_json) as unknown,
        reason_codes: JSON.parse(reason_codes_json) as unknown,
      })),
      evaluation_runs: evaluationRuns,
      evaluation_actions: evaluationActions,
      budget_reservations: budgetReservations,
      evaluation_call_results: evaluationCallResults,
      causal_ledger_entries: causalLedgerEntries.map(({ outcome_counts_json, cluster_outcomes_json, ...row }) => ({
        ...row,
        outcome_counts: JSON.parse(outcome_counts_json) as unknown,
        cluster_outcomes: JSON.parse(cluster_outcomes_json) as unknown,
      })),
      finalist_decisions: finalistDecisions.map(({ reason_codes_json, ...row }) => ({
        ...row,
        reason_codes: JSON.parse(reason_codes_json) as unknown,
      })),
      continuation_directives: continuationDirectives.map(({
        target_cluster_ids_json, evidence_refs_json, ...row
      }) => ({
        ...row,
        target_cluster_ids: JSON.parse(target_cluster_ids_json) as unknown,
        evidence_refs: JSON.parse(evidence_refs_json) as unknown,
      })),
      gate_decisions: gateDecisions,
      promotions,
      completion_certificates: completionCertificates,
      artifact_objects: artifactObjects,
      budgets,
    }
  } finally {
    database.close()
  }
}

/** Run the keyless evidence-grade Candidate funnel through the real Loader composition. */
export async function runPromptOptimizerScenario(): Promise<PromptOptimizerRun> {
  let persisted = ''
  let database: PromptOptimizerEvidence['database'] | undefined
  let artifactStore: PromptOptimizerEvidence['artifact_store'] | undefined
  const task = 'Use the attached Controller Lease to observe segmentation-v1 revision 4, commit exactly one falsifiable hypothesis, and re-observe after every mutation or Job settlement. Open one CandidatePool Episode with limit two, materialize two Candidate Prompts, run opt-train-screen-v1 for each Candidate, commit deterministic Top-K, run K=3 selection-v1 for each shortlisted Candidate, select the Pareto finalist, and run K=3 dev-v1. Request the protected Gate only if the independent dev decision reports one gate-ready finalist. Collect each returned Harness Job exactly once with job_output wait=true, finish by re-observing revision 22, verify the matching Completion Certificate, call get_goal, and call update_goal complete with the exact Goal identity and revision. Report only aggregate evidence, promoted Candidate identity, and public Certificate hashes.'
  const { stdout, stderr } = await runLoaderSmoke({
    label: 'prompt-optimizer evidence-grade Candidate funnel',
    tempDirPrefix: 'prompt-optimizer-candidate-funnel-',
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
      const promptArtifacts = database.artifact_objects.filter(artifact => artifact.kind === 'candidate_prompt')
      const promptArtifact = promptArtifacts.find(artifact => artifact.sha256
        === createHash('sha256').update(CANDIDATE_PROMPT).digest('hex'))
      const objectChecks = await Promise.all(database.artifact_objects.map(async (artifact) => {
        const bytes = await readFile(join(cwd, 'prompt-optimizer-artifacts', artifact.sha256.slice(0, 2), artifact.sha256))
        return createHash('sha256').update(bytes).digest('hex') === artifact.sha256
      }))
      const promptBytes = promptArtifact === undefined
        ? undefined
        : await readFile(join(cwd, 'prompt-optimizer-artifacts', promptArtifact.sha256.slice(0, 2), promptArtifact.sha256))
      const count = (kind: string): number => database?.artifact_objects.filter(artifact => artifact.kind === kind).length ?? 0
      artifactStore = {
        object_count: database.artifact_objects.length,
        prompt_sha256: promptArtifact?.sha256,
        byte_size: promptBytes?.byteLength,
        content_hash_matches: promptArtifact !== undefined && promptBytes !== undefined
          && createHash('sha256').update(promptBytes).digest('hex') === promptArtifact.sha256,
        content_matches_candidate_prompt: promptBytes?.toString('utf8') === CANDIDATE_PROMPT,
        checkpoint_prompt_count: count('checkpoint_prompt'),
        screen_manifest_count: count('screen_manifest'),
        selection_manifest_count: count('selection_manifest'),
        dev_manifest_count: count('dev_manifest'),
        protected_manifest_count: count('protected_manifest'),
        candidate_prompt_count: promptArtifacts.length,
        evaluation_evidence_count: count('evaluation_evidence'),
        causal_evidence_count: count('causal_evidence'),
        pareto_report_count: count('pareto_report'),
        finalist_evaluation_evidence_count: count('finalist_evaluation_evidence'),
        finalist_report_count: count('finalist_report'),
        protected_evaluation_evidence_count: count('protected_evaluation_evidence'),
        all_content_hashes_match: objectChecks.every(Boolean),
      }
    },
  })

  const records = stdout.trimEnd().split('\n').map(line => JSON.parse(line) as StreamRecord)
  const events = records.slice(0, -1).flatMap(record => record.event === undefined ? [] : [record.event])
  const calls = events.filter((event): event is ToolCallEvent => event.type === 'tool/call')
  const results = events.filter((event): event is ToolResultEvent => event.type === 'tool/result')
  const payloadTexts = results.map(resultText)
  const persistedRecords = persisted.trimEnd().split('\n').map(line => JSON.parse(line) as { type?: string })
  if (database === undefined || artifactStore === undefined) {
    throw new Error('prompt-optimizer durable state was not inspected')
  }

  const evidence: PromptOptimizerEvidence = {
    event_types: events.map(event => event.type),
    tool_calls: calls.map(call => ({ name: call.data.name, arguments: call.data.arguments })),
    tool_results: payloadTexts.map(projectToolResult),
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
      screen_evaluation_llm_request_count: persistedRecords.filter(record =>
        record.type === 'prompt-optimization/screen-evaluation-llm-request').length,
      evaluation_llm_request_count: persistedRecords.filter(record =>
        record.type === 'prompt-optimization/evaluation-llm-request').length,
      development_evaluation_llm_request_count: persistedRecords.filter(record =>
        record.type === 'prompt-optimization/development-evaluation-llm-request').length,
      protected_evaluation_llm_request_count: persistedRecords.filter(record =>
        record.type === 'prompt-optimization/protected-evaluation-llm-request').length,
      approval_asked_count: persistedRecords.filter(record => record.type === 'approval/asked').length,
      approval_decided_count: persistedRecords.filter(record => record.type === 'approval/decided').length,
      goal_round_count: events.filter(event => event.type === 'user/message'
        && event.data.source.kind === 'goal' && event.data.source.round > 0).length,
      tool_call_count: persistedRecords.filter(record => record.type === 'tool/call').length,
      tool_result_count: persistedRecords.filter(record => record.type === 'tool/result').length,
    },
    artifact_store: artifactStore,
    database,
  }

  return {
    stdout,
    stderr,
    persisted,
    evidence: stabilizeCompletionIdentities(evidence),
  }
}

function projectToolResult(text: string): Record<string, unknown> {
  let payload: Record<string, unknown>
  try {
    payload = JSON.parse(text) as Record<string, unknown>
  } catch {
    return { job_output: text }
  }
  if (typeof payload.revision !== 'number') return payload
  return {
    revision: payload.revision,
    state: payload.state,
    controller: payload.controller,
    hypotheses: Array.isArray(payload.hypotheses)
      ? (payload.hypotheses as Array<Record<string, unknown>>).map(hypothesis => ({
        hypothesis_id: hypothesis.hypothesis_id,
        status: hypothesis.status,
      }))
      : [],
    candidate_pool: projectCandidatePool(payload.candidate_pool),
    candidates: candidateSummaries(payload.frontier),
    evaluations: projectEvaluations(payload.evaluations),
    causal_ledger: payload.causal_ledger,
    finalist_decisions: payload.finalist_decisions,
    directives: payload.directives,
    promotion: payload.promotion,
    completion_certificate: payload.completion_certificate,
    budget: payload.budget,
    allowed_actions: payload.allowed_actions,
    artifact_refs: payload.artifact_refs,
    protection: payload.protection,
  }
}

function projectCandidatePool(value: unknown): Record<string, unknown> {
  const pool = object(value)
  const episodes = pool?.episodes
  const rankings = pool?.rankings
  return {
    episodes: Array.isArray(episodes)
      ? (episodes as Array<Record<string, unknown>>).map(episode => ({
        episode_id: episode.episode_id,
        hypothesis_id: episode.hypothesis_id,
        status: episode.status,
        candidate_limit: episode.candidate_limit,
        candidate_ids: episode.candidate_ids,
        selected_candidate_id: episode.selected_candidate_id,
        created_revision: episode.created_revision,
        closed_revision: episode.closed_revision,
      }))
      : [],
    rankings: Array.isArray(rankings)
      ? (rankings as Array<Record<string, unknown>>).map(ranking => ({
        episode_id: ranking.episode_id,
        stage: ranking.stage,
        candidate_id: ranking.candidate_id,
        rank: ranking.rank,
        selected: ranking.selected,
        frontier: ranking.frontier,
        metrics: selectMetrics(ranking.metrics, [
          'screen_utility_bps',
          'badcase_recovery_rate_bps',
          'target_combined_lcb_bps',
          'overall_combined_lcb_bps',
          'prompt_growth_bytes',
        ]),
        reason_codes: ranking.reason_codes,
      }))
      : [],
  }
}

function projectEvaluations(value: unknown): Array<Record<string, unknown>> {
  if (!Array.isArray(value)) return []
  return (value as Array<Record<string, unknown>>).map(evaluation => ({
    evaluation_run_id: evaluation.evaluation_run_id,
    candidate_id: evaluation.candidate_id,
    evaluation_scope: evaluation.evaluation_scope,
    evaluation_profile: evaluation.evaluation_profile,
    screen_manifest_sha256: evaluation.screen_manifest_sha256,
    selection_manifest_sha256: evaluation.selection_manifest_sha256,
    dev_manifest_sha256: evaluation.dev_manifest_sha256,
    status: evaluation.status,
    attempt: evaluation.attempt,
    aggregate_metrics: evaluation.aggregate_metrics,
    gate_decision: evaluation.gate_decision,
    evidence_ref: evaluation.evidence_ref,
    budgets: evaluation.budgets,
  }))
}

function selectMetrics(value: unknown, names: readonly string[]): Record<string, unknown> {
  const metrics = object(value)
  if (metrics === undefined) return {}
  return Object.fromEntries(names.flatMap(name => name in metrics ? [[name, metrics[name]]] : []))
}

function candidateSummaries(value: unknown): Array<Record<string, unknown>> {
  const candidates = object(value)?.candidates
  return Array.isArray(candidates)
    ? (candidates as Array<Record<string, unknown>>).map(candidate => ({
      candidate_id: candidate.candidate_id,
      episode_id: candidate.episode_id,
      candidate_ordinal: candidate.candidate_ordinal,
      hypothesis_id: candidate.hypothesis_id,
      status: candidate.status,
      generation: candidate.generation,
    }))
    : []
}

function object(value: unknown): Record<string, unknown> | undefined {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
    ? value as Record<string, unknown>
    : undefined
}
