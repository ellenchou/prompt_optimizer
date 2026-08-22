import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { runLoaderSmoke } from '@deepseek-ai/dsh-loader-smoke'
import { readPromptOptimizerDatabase, type PromptOptimizerEvidence } from './harness.ts'

const binScript = fileURLToPath(new URL('./fixtures/driver.ts', import.meta.url))
const configPath = fileURLToPath(new URL('../real-model.cordis.yml', import.meta.url))
const kernelRoot = fileURLToPath(new URL('../../../python/prompt-optimization/src/', import.meta.url))
const seedFile = fileURLToPath(new URL('../study.seed.json', import.meta.url))
const tsconfigPath = fileURLToPath(new URL('../../../tsconfig.json', import.meta.url))
const hasKey = Boolean(process.env.DEEPSEEK_API_KEY)

describe.skipIf(!hasKey)('Prompt Optimizer hypothesis loop with a real model', () => {
  it('commits exactly one new hypothesis and verifies it from SQLite', async () => {
    let database: PromptOptimizerEvidence['database'] | undefined
    const { stdout, stderr } = await runLoaderSmoke({
      label: 'prompt-optimizer real model',
      tempDirPrefix: 'prompt-optimizer-real-',
      binScript,
      libBinScript: binScript,
      configPath,
      binArgs: [configPath, 'Observe segmentation-v1 revision 3, commit exactly one new structured hypothesis, then re-observe revision 4.'],
      tsconfigPath,
      processTimeoutMs: 120_000,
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
    expect(stdout).not.toContain('TOP_SECRET_PROTECTED_SAMPLE')
    expect(database).toMatchObject({
      schema_version: 2,
      study_revision: 4,
      actions: [{ operation: 'propose', expected_revision: 3, committed_revision: 4 }],
    })
    expect(database?.hypotheses).toHaveLength(2)
    expect(database?.hypotheses.some(hypothesis => hypothesis.hypothesis_id !== 'hypothesis-1')).toBe(true)
  }, 135_000)
})
