import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import LocalSubprocessRuntime from '@deepseek-ai/dsh-subprocess-local'
import { HypothesisId, StudyId, type HypothesisAction } from '@deepseek-ai/dsh-prompt-optimization'
import LocalPromptOptimizationService from '@deepseek-ai/dsh-prompt-optimization-local'

const KERNEL_ROOT = fileURLToPath(new URL('../../../../python/prompt-optimization/src/', import.meta.url))
const SEED_FILE = fileURLToPath(new URL('../../../../examples/prompt-optimizer/study.seed.json', import.meta.url))
const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'

let directory = ''
let ctx: Context
let fibers: Array<{ dispose(): Promise<void> }> = []

describe('local Prompt Optimization provider', () => {
  beforeEach(async () => {
    fibers = []
    directory = await mkdtemp(join(tmpdir(), 'dsh-prompt-optimization-'))
    ctx = new Context()
    const subprocessFiber = await ctx.plugin(LocalSubprocessRuntime)
    fibers.unshift(subprocessFiber)
    const providerFiber = await ctx.plugin(LocalPromptOptimizationService, {
      kernelRoot: KERNEL_ROOT,
      databasePath: join(directory, 'studies.db'),
      seedFile: SEED_FILE,
    })
    fibers.unshift(providerFiber)
  })

  afterEach(async () => {
    for (const fiber of fibers) await fiber.dispose()
    if (directory.length > 0) await rm(directory, { recursive: true, force: true })
  })

  it('bootstraps a trusted seed and returns a revision-fenced blind observation', async () => {
    const observed = await ctx.promptOptimization.observe({
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
    })
    const encoded = JSON.stringify(observed)
    expect(observed.revision).toBe(3)
    expect(observed.allowedActions).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'propose_hypothesis', mode: 'execute' }),
      expect.objectContaining({ kind: 'request_experiment', mode: 'suggest_only' }),
    ]))
    expect(encoded).not.toContain(SECRET)
    expect(encoded).not.toContain(directory)
    expect(encoded).not.toContain(SEED_FILE)
  })

  it('fails closed when the caller holds a stale revision', async () => {
    await expect(ctx.promptOptimization.observe({
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 2,
    })).rejects.toMatchObject({
      code: 'STUDY_REVISION_MISMATCH',
    })
  })

  it('commits one hypothesis, emits its revision transition, and replays the idempotency key', async () => {
    const events: HypothesisAction[] = []
    ctx.on('prompt-optimization/hypothesis-committed', (action) => { events.push(action) })
    const request = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'agent-propose-1',
      operation: 'propose' as const,
      hypothesisId: HypothesisId('hypothesis-2'),
      statement: 'Adding explicit compound-noun counterexamples should reduce over-segmentation.',
      falsificationCondition: 'Reject when the model-suffix cluster score does not improve by 50 bps.',
      targetClusterIds: ['cluster-model-suffix'],
      evidenceRefs: [`artifact:sha256:${'b'.repeat(64)}`],
      rationale: 'Cluster evidence shows suffix boundaries dominate remaining failures.',
    }
    const committed = await ctx.promptOptimization.commitHypothesis(request)
    expect(committed.actionId).toMatch(/^hypothesis-action-[0-9a-f]{64}$/)
    expect(committed).toMatchObject({
      hypothesisId: 'hypothesis-2',
      operation: 'propose',
      status: 'proposed',
      previousRevision: 3,
      newRevision: 4,
    })
    const replayed = await ctx.promptOptimization.commitHypothesis(request)
    expect(replayed).toEqual(committed)
    expect(events).toEqual([committed, committed])
    const observation = await ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') })
    expect(observation.revision).toBe(4)
    expect(observation.hypotheses.map(hypothesis => hypothesis.hypothesisId)).toEqual(['hypothesis-1', 'hypothesis-2'])
    expect(JSON.stringify(observation)).not.toContain(SECRET)
  })

  it('retires a mutable hypothesis without replacement fields', async () => {
    const retired = await ctx.promptOptimization.commitHypothesis({
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'agent-retire-1',
      operation: 'retire',
      hypothesisId: HypothesisId('hypothesis-1'),
      evidenceRefs: [`artifact:sha256:${'c'.repeat(64)}`],
      rationale: 'The current evidence supports closing this hypothesis without an experiment.',
    })
    expect(retired).toMatchObject({
      hypothesisId: 'hypothesis-1',
      operation: 'retire',
      status: 'retired',
      previousRevision: 3,
      newRevision: 4,
    })
    const observation = await ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') })
    expect(observation.hypotheses[0]?.status).toBe('retired')
  })

  it('maps invalid identities, conflicting retries, and foreign artifacts to stable errors', async () => {
    const base = {
      studyId: StudyId('segmentation-v1'),
      expectedRevision: 3,
      idempotencyKey: 'agent-propose-1',
      operation: 'propose' as const,
      hypothesisId: HypothesisId('hypothesis-2'),
      statement: 'Adding explicit compound-noun counterexamples should reduce over-segmentation.',
      falsificationCondition: 'Reject when the model-suffix cluster score does not improve by 50 bps.',
      targetClusterIds: ['cluster-model-suffix'],
      evidenceRefs: [`artifact:sha256:${'b'.repeat(64)}`],
      rationale: 'Cluster evidence shows suffix boundaries dominate remaining failures.',
    }
    await expect(ctx.promptOptimization.commitHypothesis({
      ...base,
      idempotencyKey: 'agent-invalid-id',
      hypothesisId: HypothesisId('../escape'),
    })).rejects.toMatchObject({ code: 'INVALID_HYPOTHESIS_ID' })
    await ctx.promptOptimization.commitHypothesis(base)
    await expect(ctx.promptOptimization.commitHypothesis({ ...base, statement: 'A different statement for the same key.' }))
      .rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' })
    await expect(ctx.promptOptimization.commitHypothesis({
      ...base,
      idempotencyKey: 'agent-propose-2',
      hypothesisId: HypothesisId('hypothesis-3'),
      expectedRevision: 4,
      evidenceRefs: [`artifact:sha256:${'e'.repeat(64)}`],
    })).rejects.toMatchObject({ code: 'FORBIDDEN_ARTIFACT_REF' })
  })
})
