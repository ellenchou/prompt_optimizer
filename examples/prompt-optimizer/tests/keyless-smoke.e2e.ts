import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runPromptOptimizerScenario } from './harness.ts'

const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'

describe('Prompt Optimization hypothesis vertical slice', () => {
  it('runs Loader -> model -> tool -> service -> SQLite -> model and persists the mutation', async () => {
    const result = await runPromptOptimizerScenario()

    expect(result.stderr).toBe('')
    expect(result.stdout).not.toContain(SECRET)
    expect(result.persisted).not.toContain(SECRET)
    expect(result.evidence.tool_calls.map(call => call.name)).toEqual([
      'prompt_optimization_observe',
      'prompt_optimization_hypothesis',
      'prompt_optimization_observe',
    ])
    expect(result.evidence.protection_flags_false).toBe(true)
    expect(result.evidence.persistence).toMatchObject({ tool_call_count: 3, tool_result_count: 3 })
    expect(result.evidence.database).toMatchObject({
      schema_version: 2,
      study_revision: 4,
      hypotheses: [
        { hypothesis_id: 'hypothesis-1', status: 'active' },
        { hypothesis_id: 'hypothesis-2', status: 'proposed' },
      ],
      actions: [{
        hypothesis_id: 'hypothesis-2',
        operation: 'propose',
        expected_revision: 3,
        committed_revision: 4,
      }],
    })
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
