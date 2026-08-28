import { join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import { readPromptOptimizerDatabase, type PromptOptimizerEvidence } from './harness.ts'

const binScript = fileURLToPath(new URL('./fixtures/driver.ts', import.meta.url))
const defaultConfigPath = fileURLToPath(new URL('../real-model.cordis.yml', import.meta.url))
const configPath = process.env.DSH_PROMPT_OPTIMIZER_REAL_CONFIG === undefined
  ? defaultConfigPath
  : resolve(process.env.DSH_PROMPT_OPTIMIZER_REAL_CONFIG)
const kernelRoot = fileURLToPath(new URL('../../../python/prompt-optimization/src/', import.meta.url))
const seedFile = fileURLToPath(new URL('../autonomous-study.seed.json', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))
const hasKey = Boolean(process.env.DEEPSEEK_API_KEY)
const hasGlmBatchCredentials = ['GLM_TOKEN', 'JDCLOUD_AK', 'JDCLOUD_SK', 'GLM_BUCKET']
  .every(name => Boolean(process.env[name]))
const usesCustomComposition = process.env.DSH_PROMPT_OPTIMIZER_REAL_CONFIG !== undefined
const PRIVATE_INPUTS = [
  '荣耀magic6手机膜',
  '小米手机充电头',
  '华为mate60pro手机壳',
  '苹果手机充电器',
  '小米14ultra保护壳',
  '三星手机数据线',
  'TOP_SECRET_PROTECTED_SAMPLE',
  'HIDDEN_GUARD_SAMPLE',
]

interface StreamRecord {
  readonly type: string
  readonly event?: {
    readonly type?: string
    readonly data?: { readonly name?: string }
  }
}

describe.skipIf(!hasKey || (!usesCustomComposition && !hasGlmBatchCredentials))('Prompt Optimizer autonomous continuation with a real model', () => {
  it('continues failed Episodes and completes the Goal from a terminal certificate', async () => {
    let database: PromptOptimizerEvidence['database'] | undefined
    const task = [
      'Drive the attached segmentation-v1 Prompt Optimization Study autonomously until it produces a terminal Completion Certificate.',
      'The driver already created the active Goal and attached the Controller Lease; do not call create_goal or any Controller command.',
      'At the start of every Goal Round, observe the current Study revision. After every mutation or completed Job, re-observe before selecting the next action.',
      'Execute only one durable research mutation per Goal Round. Job collection and the required follow-up observation may remain in the same Round.',
      'If no active hypothesis exists for the current direction, commit one falsifiable hypothesis targeting cluster-model-suffix.',
      'For every new Episode, use candidate_limit 2 and materialize exactly two fresh, distinct Candidate Prompts. For the first Episode, use this concise first Prompt: "Segment compound product-model suffixes as one unit unless aggregate evidence identifies an explicit lexical boundary." Use a broader second Prompt that explicitly splits recognized brands from model identifiers while preserving accessory noun compounds. In later Episodes, derive two new Prompt variants from the latest aggregate evidence and do not reuse an existing Prompt verbatim.',
      'Run opt-train-screen-v1 for both Candidates and collect each returned Job exactly once with job_output wait=true. Commit select_candidates only after both Screens settle.',
      'Run selection-v1 for every shortlisted Candidate and collect each Job exactly once; the manifest owns K=3 repeats. Commit select_finalist only after all shortlisted Selection runs settle.',
      'Run dev-v1 for the unique Pareto finalist and collect its Job exactly once; the dev manifest owns K=3 repeats.',
      'Request the protected Gate only when observation reports one gate_ready finalist. Accept the existing one-shot approval path, collect the protected Job exactly once, and re-observe.',
      'After any unsuccessful settled Episode, commit exactly one evidence-grounded continuation directive from the current allowed actions. A non-terminal directive only records direction: end that research decision and let a later Goal Round observe its new revision and execute its next action. Use mark_exhausted only when the Kernel exposes it because the minimum complete next funnel no longer fits hard budgets.',
      'Continue across Goal Rounds until the Study is promoted or Kernel-proven exhausted. For either terminal outcome, re-observe the matching public Completion Certificate, call get_goal, and call update_goal complete with the exact live Goal id and revision.',
      'Never request private examples, per-example outputs, protected metrics, manifests, paths, evaluator overrides, threshold overrides, or a direct certificate. Report only aggregate evidence, public decisions, terminal outcome, and public Certificate hashes.',
    ].join(' ')
    const { stdout, stderr } = await runLoaderSmoke({
      label: 'prompt-optimizer real model autonomous continuation',
      tempDirPrefix: 'prompt-optimizer-real-',
      binScript,
      libBinScript: binScript,
      configPath,
      binArgs: [configPath, task],
      tsconfigPath,
      processTimeoutMs: 900_000,
      env: {
        DSH_PROMPT_OPTIMIZER_KERNEL_ROOT: kernelRoot,
        DSH_PROMPT_OPTIMIZER_SEED_FILE: seedFile,
        DSH_PROMPT_OPTIMIZER_GOAL_TIMEOUT_MS: String(840_000),
      },
      inspect: (cwd) => {
        database = readPromptOptimizerDatabase(join(cwd, 'prompt-optimizer.sqlite'))
      },
    })
    const events = stdout.trimEnd().split('\n')
      .map(line => JSON.parse(line) as StreamRecord)
      .flatMap(record => record.type === 'session_event' && record.event !== undefined ? [record.event] : [])
    const eventTypes = events.flatMap(event => event.type === undefined ? [] : [event.type])
    const toolNames = events.flatMap(event =>
      event.type === 'tool/call' && event.data?.name !== undefined ? [event.data.name] : [])

    expect(stderr).toBe('')
    for (const privateInput of PRIVATE_INPUTS) expect(stdout).not.toContain(privateInput)
    expect(toolNames).toContain('prompt_optimization_observe')
    expect(toolNames.slice(-2)).toEqual(['get_goal', 'update_goal'])

    expect(database).toBeDefined()
    if (database === undefined) throw new Error('real-model database was not inspected')
    expect(database.schema_version).toBe(16)
    expect(database.controller_actions).toEqual([
      expect.objectContaining({ operation: 'acquire', expected_revision: 3, committed_revision: 4 }),
    ])
    expect(toolNames.filter(name => name === 'prompt_optimization_hypothesis'))
      .toHaveLength(database.hypothesis_actions.length)

    expect(database.episodes.length).toBeGreaterThanOrEqual(1)
    expect(database.episode_actions).toHaveLength(database.episodes.length)
    expect(database.episode_actions.every(action =>
      action.operation === 'open_episode' && action.candidate_limit === 2)).toBe(true)
    expect(database.candidate_actions).toHaveLength(database.episodes.length * 2)
    expect(database.candidates).toHaveLength(database.episodes.length * 2)
    for (const episode of database.episodes) {
      expect(database.candidates.filter(candidate => candidate.episode_id === episode.episode_id))
        .toHaveLength(2)
      expect(database.candidate_actions
        .filter(action => action.episode_id === episode.episode_id)
        .map(action => action.candidate_ordinal)).toEqual([1, 2])
    }

    const screenRuns = database.evaluation_runs.filter(run => run.evaluation_scope === 'screen')
    const selectionRuns = database.evaluation_runs.filter(run => run.evaluation_scope === 'selection')
    const developmentRuns = database.evaluation_runs.filter(run => run.evaluation_scope === 'development')
    const protectedRuns = database.evaluation_runs.filter(run => run.evaluation_scope === 'protected')
    expect(screenRuns).toHaveLength(database.candidates.length)
    expect(screenRuns.every(run =>
      run.evaluation_profile === 'opt-train-screen-v1' && run.status === 'completed')).toBe(true)
    expect(selectionRuns.every(run =>
      run.evaluation_profile === 'selection-v1' && run.status === 'completed')).toBe(true)
    expect(developmentRuns.every(run =>
      run.evaluation_profile === 'dev-v1' && run.status === 'completed')).toBe(true)
    expect(protectedRuns.every(run =>
      run.evaluation_profile === 'protected-v1' && run.status === 'completed')).toBe(true)
    expect(database.evaluation_runs.every(run => run.current_attempt === 1)).toBe(true)
    expect(eventTypes.filter(type => type === 'prompt-optimization/screen-evaluation-llm-request'))
      .toHaveLength(screenRuns.length * 2)
    expect(eventTypes.filter(type => type === 'prompt-optimization/evaluation-llm-request'))
      .toHaveLength(selectionRuns.length * 6)
    expect(eventTypes.filter(type => type === 'prompt-optimization/development-evaluation-llm-request'))
      .toHaveLength(developmentRuns.length * 6)
    expect(eventTypes.filter(type => type === 'prompt-optimization/protected-evaluation-llm-request'))
      .toHaveLength(protectedRuns.length * 6)
    expect(database.evaluation_call_results).toHaveLength(
      screenRuns.length * 2 + selectionRuns.length * 6
      + developmentRuns.length * 6 + protectedRuns.length * 6,
    )
    expect(database.budget_reservations.every(reservation =>
      reservation.status === 'committed'
      && reservation.amount === reservation.committed_amount
      && reservation.released_amount === 0)).toBe(true)

    const closedEpisodes = database.episodes.filter(episode => episode.status === 'closed')
    expect(database.continuation_directives).toHaveLength(closedEpisodes.length)
    for (const episode of closedEpisodes) {
      expect(database.continuation_directives.filter(directive => directive.episode_id === episode.episode_id))
        .toHaveLength(1)
    }
    for (const directive of database.continuation_directives.filter(action => action.operation !== 'mark_exhausted')) {
      expect(database.episode_actions.some(action => action.committed_revision > directive.committed_revision)).toBe(true)
    }

    expect(database.completion_certificates).toHaveLength(1)
    const certificate = database.completion_certificates[0]
    if (certificate === undefined) throw new Error('real model did not produce a terminal certificate')
    expect(certificate.study_id).toBe('segmentation-v1')
    expect(certificate.study_revision).toBe(database.study_revision)
    expect(certificate.certificate_id).toBe(`completion-certificate-${certificate.certificate_sha256}`)
    expect(typeof certificate.goal_id).toBe('string')
    expect(typeof certificate.harness_session_id).toBe('string')
    expect(eventTypes.filter(type => type === 'goal/change')).toHaveLength(2)

    if (certificate.outcome === 'promoted') {
      expect(certificate.terminal_state).toBe('completed')
      expect(database.promotions).toHaveLength(1)
      expect(database.gate_decisions.at(-1)).toMatchObject({
        candidate_id: certificate.candidate_id,
        evaluation_run_id: certificate.evaluation_run_id,
        decision: 'pass',
        reason_code: 'PROTECTED_THRESHOLDS_MET',
        repeat_count: 3,
      })
      expect(database.promotions[0]).toMatchObject({
        candidate_id: certificate.candidate_id,
        evaluation_run_id: certificate.evaluation_run_id,
        promoted_revision: certificate.study_revision,
      })
      expect(database.continuation_directives.some(directive =>
        directive.operation === 'mark_exhausted')).toBe(false)
    } else {
      expect(certificate.terminal_state).toBe('exhausted')
      expect(database.promotions).toEqual([])
      expect(certificate.reason_codes).toEqual(['NEXT_EPISODE_BUDGET_INSUFFICIENT'])
      expect(Array.isArray(certificate.insufficient_budget_names)).toBe(true)
      expect((certificate.insufficient_budget_names as unknown[]).length).toBeGreaterThan(0)
      expect(certificate.exhaustion_summary_sha256).toMatch(/^[0-9a-f]{64}$/)
      expect(database.continuation_directives.at(-1)).toMatchObject({
        directive_id: certificate.directive_id,
        episode_id: certificate.episode_id,
        hypothesis_id: certificate.hypothesis_id,
        operation: 'mark_exhausted',
        next_action: 'stop',
        committed_revision: certificate.study_revision,
      })
    }

    expect(eventTypes.filter(type => type === 'approval/asked')).toHaveLength(protectedRuns.length)
    expect(eventTypes.filter(type => type === 'approval/decided')).toHaveLength(protectedRuns.length)
  }, 915_000)
})
