import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import {
  HypothesisActionId,
  HypothesisId,
  PromptOptimizationService,
  StudyId,
  type HypothesisAction,
  type Observation,
} from '@deepseek-ai/dsh-prompt-optimization'
import * as PromptOptimizationInvariant from '@deepseek-ai/dsh-prompt-optimization/invariant'

const VALID: Observation = {
  schemaVersion: 1,
  studyId: StudyId('segmentation-v1'),
  revision: 3,
  state: 'exploring',
  objective: 'Improve segmentation precision.',
  prompt: { sha256: 'a'.repeat(64) },
  aggregateMetrics: [{ name: 'score_bps', value: 8340 }],
  failureClusters: [],
  hypotheses: [{
    hypothesisId: HypothesisId('hypothesis-1'),
    status: 'active',
    statement: 'Explicit suffix counterexamples may reduce over-segmentation.',
    falsificationCondition: 'Reject if the cluster score does not improve by 50 bps.',
    targetClusterIds: ['cluster-model-suffix'],
    evidenceRefs: [`artifact:sha256:${'b'.repeat(64)}`],
  }],
  budget: { counters: [{ name: 'episodes', hardLimit: 8, used: 2, remaining: 6 }] },
  allowedActions: [
    { kind: 'propose_hypothesis', mode: 'execute', reason: 'The study accepts a hypothesis mutation.' },
    { kind: 'request_experiment', mode: 'suggest_only', reason: 'No experiment executor is installed.' },
  ],
  artifactRefs: [],
  protection: {
    rawExamplesIncluded: false,
    perExampleOutputsIncluded: false,
    protectedMetricsIncluded: false,
  },
}

const ACTION: HypothesisAction = {
  schemaVersion: 1,
  actionId: HypothesisActionId(`hypothesis-action-${'a'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  hypothesisId: HypothesisId('hypothesis-2'),
  operation: 'propose',
  status: 'proposed',
  previousRevision: 3,
  newRevision: 4,
}

async function setup(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(InvariantRegistry)
  await ctx.plugin(PromptOptimizationInvariant)
  return ctx
}


describe('Prompt Optimization service definition', () => {
  it('rejects direct construction of the abstract capability', () => {
    const ctx = new Context()
    const ServiceConstructor = PromptOptimizationService as unknown as new (context: Context) => PromptOptimizationService
    expect(() => new ServiceConstructor(ctx)).toThrow(/abstract capability/)
  })
})

describe('Prompt Optimization observation invariant', () => {
  it('accepts a blind observation with executable hypothesis authority', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/observed', VALID) }).not.toThrow()
  })

  it('rejects an inconsistent hard-budget counter', async () => {
    const ctx = await setup()
    const invalid: Observation = {
      ...VALID,
      budget: { counters: [{ name: 'episodes', hardLimit: 8, used: 2, remaining: 7 }] },
    }
    expect(() => { ctx.emit('prompt-optimization/observed', invalid) }).toThrow(/is inconsistent/)
  })

  it('rejects invalid observation revisions, duplicate counters, and exposed protection flags', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/observed', { ...VALID, revision: 0 }) })
      .toThrow(/revision must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        budget: {
          counters: [
            ...VALID.budget.counters,
            { name: 'episodes', hardLimit: 8, used: 2, remaining: 6 },
          ],
        },
      })
    }).toThrow(/repeats budget counter/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        protection: { ...VALID.protection, protectedMetricsIncluded: true as false },
      })
    }).toThrow(/protection is not blind/)
  })

  it('rejects executable experiment authority', async () => {
    const ctx = await setup()
    const invalid: Observation = {
      ...VALID,
      allowedActions: [{ kind: 'request_experiment', mode: 'execute', reason: 'Invalid authority.' }],
    }
    expect(() => { ctx.emit('prompt-optimization/observed', invalid) }).toThrow(/unsupported execution authority/)
  })
})

describe('Prompt Optimization hypothesis invariant', () => {
  it('accepts a committed hypothesis action with a one-revision transition', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', ACTION) }).not.toThrow()
  })

  it('rejects a hypothesis action with a missing action identity', async () => {
    const ctx = await setup()
    const invalid = { ...ACTION, actionId: HypothesisActionId('') }
    expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', invalid) }).toThrow(/non-empty action and hypothesis identities/)
  })

  it('rejects a hypothesis action with a missing hypothesis identity', async () => {
    const ctx = await setup()
    const invalid = { ...ACTION, hypothesisId: HypothesisId('') }
    expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', invalid) }).toThrow(/non-empty action and hypothesis identities/)
  })

  it('rejects a hypothesis action with an invalid previous revision', async () => {
    const ctx = await setup()
    const invalid = { ...ACTION, previousRevision: 0 }
    expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', invalid) }).toThrow(/previous revision must be a positive safe integer/)
  })


  it('rejects operation and resulting-status mismatches', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', { ...ACTION, status: 'active' })
    }).toThrow(/status does not match its operation/)
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', {
        ...ACTION,
        operation: 'retire',
        status: 'proposed',
      })
    }).toThrow(/status does not match its operation/)
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', {
        ...ACTION,
        operation: 'revise',
        status: 'supported',
      })
    }).toThrow(/status does not match its operation/)
  })

  it('rejects a hypothesis action that skips a revision', async () => {
    const ctx = await setup()
    const invalid = { ...ACTION, newRevision: 5 }
    expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', invalid) }).toThrow(/advance exactly one safe revision/)
  })
})
