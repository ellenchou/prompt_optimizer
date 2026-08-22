import { fileURLToPath } from 'node:url'
import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runPromptOptimizerScenario } from './harness.ts'

const expectedFile = fileURLToPath(new URL('./snapshots/hypothesis/evidence.expected.json', import.meta.url))
const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'

describe('Prompt Optimization hypothesis transcript snapshot', () => {
  it('pins the model-visible loop and independently observed durable mutation', async () => {
    const result = await runPromptOptimizerScenario()

    expect(result.stderr).toBe('')
    expect(result.stdout).not.toContain(SECRET)
    expect(result.persisted).not.toContain(SECRET)
    await expect(`${JSON.stringify(result.evidence, null, 2)}\n`).toMatchFileSnapshot(expectedFile)
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
