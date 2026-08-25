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
const seedFile = fileURLToPath(new URL('../study.seed.json', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))
const hasKey = Boolean(process.env.DEEPSEEK_API_KEY)

describe.skipIf(!hasKey)('Prompt Optimizer Selection Evaluation loop with a real model', () => {
  it('commits one hypothesis and Candidate, settles Screen and Selection Jobs, and verifies durable evidence', async () => {
    let database: PromptOptimizerEvidence['database'] | undefined
    const { stdout, stderr } = await runLoaderSmoke({
      label: 'prompt-optimizer real model',
      tempDirPrefix: 'prompt-optimizer-real-',
      binScript,
      libBinScript: binScript,
      configPath,
      binArgs: [configPath, 'Use the attached Controller Lease to observe segmentation-v1 revision 4, commit exactly one new structured hypothesis, re-observe revision 5, materialize exactly one Candidate Prompt from that hypothesis, re-observe revision 6, run exactly one static-v1 screen_candidate action, collect its Harness Job once with job_output wait=true, re-observe revision 8, then run exactly one selection-v1 evaluate_candidate action for the same Candidate, collect its Harness Job once, and re-observe revision 10. Do not run protected evaluation, Gate, promotion, Goal completion, or any other Prompt Optimization write.'],
      tsconfigPath,
      processTimeoutMs: 300_000,
      env: {
        DSH_PROMPT_OPTIMIZER_KERNEL_ROOT: kernelRoot,
        DSH_PROMPT_OPTIMIZER_SEED_FILE: seedFile,
      },
      inspect: (cwd) => {
        database = readPromptOptimizerDatabase(join(cwd, 'prompt-optimizer.sqlite'))
      },
    })
    expect(stderr).toBe('')
    expect(stdout).toContain('prompt_optimization_observe')
    expect(stdout).toContain('prompt_optimization_hypothesis')
    expect(stdout).toContain('prompt_optimization_experiment')
    expect(stdout).toContain('job_output')
    expect(stdout).toContain('prompt-optimization/evaluation-job')
    expect(stdout).not.toContain('TOP_SECRET_PROTECTED_SAMPLE')
    expect(stdout).not.toContain('华为mate60pro手机壳')
    expect(stdout).not.toContain('苹果手机充电器')
    expect(database).toMatchObject({
      schema_version: 7,
      study_revision: 10,
      controller_actions: [{ operation: 'acquire', expected_revision: 3, committed_revision: 4 }],
      hypothesis_actions: [{ operation: 'propose', expected_revision: 4, committed_revision: 5 }],
      candidate_actions: [{ operation: 'materialize_candidate', expected_revision: 5, committed_revision: 6 }],
      evaluation_runs: [
        {
          evaluation_scope: 'screen', evaluation_profile: 'static-v1', status: 'completed',
          current_attempt: 1, reason_code: null, created_revision: 7, settled_revision: 8,
        },
        {
          evaluation_scope: 'selection', evaluation_profile: 'selection-v1', status: 'completed',
          current_attempt: 1, selection_manifest_id: 'selection-segmentation-v1',
          reason_code: null, created_revision: 9, settled_revision: 10,
        },
      ],
      evaluation_actions: [
        {
          operation: 'screen_candidate', attempt: 1, status: 'completed',
          job_id: 'prompt-optimization-evaluation-1', expected_revision: 6, committed_revision: 7,
        },
        {
          operation: 'evaluate_candidate', attempt: 1, status: 'completed',
          job_id: 'prompt-optimization-evaluation-2', expected_revision: 8, committed_revision: 9,
        },
      ],
      budget_reservations: [
        { budget_name: 'episodes', amount: 1, status: 'committed', created_revision: 7, settled_revision: 8 },
        { budget_name: 'episodes', amount: 1, status: 'committed', created_revision: 9, settled_revision: 10 },
        { budget_name: 'model_calls', amount: 2, status: 'committed', created_revision: 9, settled_revision: 10 },
        { budget_name: 'selection_samples', amount: 4, status: 'committed', created_revision: 9, settled_revision: 10 },
      ],
      evaluation_call_results: [
        { arm: 'baseline', repeat_index: 1, created_attempt: 1 },
        { arm: 'candidate', repeat_index: 1, created_attempt: 1 },
      ],
      budgets: [
        { name: 'episodes', hard_limit: 8, used: 4 },
        { name: 'candidates', hard_limit: 32, used: 8 },
        { name: 'model_calls', hard_limit: 20, used: 2 },
        { name: 'selection_samples', hard_limit: 100, used: 4 },
      ],
    })
    expect(database?.hypotheses).toHaveLength(2)
    expect(database?.hypotheses.some(hypothesis => hypothesis.hypothesis_id !== 'hypothesis-1')).toBe(true)
    expect(database?.candidates).toHaveLength(1)
    expect(database?.artifact_objects).toHaveLength(5)
    expect(database?.artifact_objects).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'checkpoint_prompt', media_type: 'text/plain; charset=utf-8' }),
      expect.objectContaining({ kind: 'selection_manifest', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'candidate_prompt', media_type: 'text/plain; charset=utf-8' }),
      expect.objectContaining({ kind: 'evaluation_evidence', media_type: 'application/json; charset=utf-8' }),
    ]))
  }, 315_000)
})
