import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { GoalId } from '@deepseek-ai/dsh-goal'
import { JobId } from '@deepseek-ai/dsh-jobs'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import {
  ArtifactRef,
  CandidateActionId,
  CandidateId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  EvaluationActionId,
  EvaluationRunId,
  EvaluationSettlementId,
  HypothesisActionId,
  HypothesisId,
  PromptOptimizationService,
  StudyId,
  type CandidateAction,
  type ControllerLeaseAction,
  type EvaluationAction,
  type EvaluationSettlement,
  type HypothesisAction,
  type Observation,
} from '@deepseek-ai/dsh-prompt-optimization'
import * as PromptOptimizationInvariant from '@deepseek-ai/dsh-prompt-optimization/invariant'
import { Session, SessionId } from '@deepseek-ai/dsh-session'

const SESSION_ID = SessionId('session-owner')
const GOAL_ID = GoalId('goal-owner')
const LEASE_ID = ControllerLeaseId(`controller-lease-${'c'.repeat(64)}`)
const CANDIDATE_ID = CandidateId(`candidate-${'e'.repeat(64)}`)
const PROMPT_SHA256 = 'f'.repeat(64)
const PROMPT_ARTIFACT = ArtifactRef(`artifact:sha256:${PROMPT_SHA256}`)
const CHECKPOINT_SHA256 = 'a'.repeat(64)
const CHECKPOINT_ARTIFACT = ArtifactRef(`artifact:sha256:${CHECKPOINT_SHA256}`)

const VALID: Observation = {
  schemaVersion: 5,
  studyId: StudyId('segmentation-v1'),
  revision: 3,
  state: 'exploring',
  objective: 'Improve segmentation precision.',
  prompt: { sha256: CHECKPOINT_SHA256, artifactRef: CHECKPOINT_ARTIFACT },
  aggregateMetrics: [{ name: 'score_bps', value: 8340 }],
  failureClusters: [],
  hypotheses: [{
    hypothesisId: HypothesisId('hypothesis-1'),
    status: 'active',
    statement: 'Explicit suffix counterexamples may reduce over-segmentation.',
    falsificationCondition: 'Reject if the cluster score does not improve by 50 bps.',
    targetClusterIds: ['cluster-model-suffix'],
    evidenceRefs: [ArtifactRef(`artifact:sha256:${'b'.repeat(64)}`)],
  }],
  frontier: {
    candidates: [{
      candidateId: CANDIDATE_ID,
      hypothesisId: HypothesisId('hypothesis-1'),
      status: 'materialized',
      generation: 1,
      parentCandidateIds: [],
      prompt: { sha256: PROMPT_SHA256, artifactRef: PROMPT_ARTIFACT },
    }],
  },
  evaluations: [],
  budget: { counters: [
    { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
    { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
  ] },
  controller: { status: 'owned', leaseGeneration: 1 },
  allowedActions: [
    { kind: 'propose_hypothesis', mode: 'execute', reason: 'The active Goal owns the Controller Lease.' },
    { kind: 'request_experiment', mode: 'execute', reason: 'Materialize one Candidate.' },
  ],
  artifactRefs: [CHECKPOINT_ARTIFACT, PROMPT_ARTIFACT],
  protection: {
    rawExamplesIncluded: false,
    perExampleOutputsIncluded: false,
    protectedMetricsIncluded: false,
    selectionInputsIncluded: false,
    selectionOutputsIncluded: false,
  },
}

const ACTION: HypothesisAction = {
  schemaVersion: 1,
  actionId: HypothesisActionId(`hypothesis-action-${'a'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  hypothesisId: HypothesisId('hypothesis-2'),
  operation: 'propose',
  status: 'proposed',
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 3,
  newRevision: 4,
}

const CANDIDATE_ACTION: CandidateAction = {
  schemaVersion: 1,
  actionId: CandidateActionId(`candidate-action-${'d'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  operation: 'materialize_candidate',
  candidateId: CANDIDATE_ID,
  hypothesisId: HypothesisId('hypothesis-1'),
  status: 'materialized',
  generation: 1,
  parentCandidateIds: [],
  promptArtifactRef: PROMPT_ARTIFACT,
  promptSha256: PROMPT_SHA256,
  budget: { name: 'candidates', committed: 1, remaining: 24 },
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 4,
  newRevision: 5,
}

const EVALUATION_RUN_ID = EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`)
const EVALUATION_ACTION: EvaluationAction = {
  schemaVersion: 1,
  actionId: EvaluationActionId(`evaluation-action-${'2'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  operation: 'screen_candidate',
  evaluationRunId: EVALUATION_RUN_ID,
  candidateId: CANDIDATE_ID,
  evaluationScope: 'screen',
  evaluationProfile: 'static-v1',
  status: 'running',
  attempt: 1,
  jobId: JobId('prompt-optimization-evaluation-1'),
  budgets: [{ name: 'episodes', reserved: 1, remaining: 5 }],
  controllerLeaseId: LEASE_ID,
  controllerLeaseGeneration: 1,
  previousRevision: 5,
  newRevision: 6,
}
const EVALUATION_SETTLEMENT: EvaluationSettlement = {
  schemaVersion: 1,
  settlementId: EvaluationSettlementId(`evaluation-settlement-${'3'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  evaluationRunId: EVALUATION_RUN_ID,
  candidateId: CANDIDATE_ID,
  evaluationScope: 'screen',
  evaluationProfile: 'static-v1',
  status: 'completed',
  attempt: 1,
  metrics: [{ name: 'static_screen_pass_bps', value: 10_000 }],
  evidenceRef: ArtifactRef(`artifact:sha256:${'4'.repeat(64)}`),
  budgets: [{ name: 'episodes', committed: 1, released: 0, remaining: 5 }],
  previousRevision: 6,
  newRevision: 7,
}

const CONTROLLER_ACTION: ControllerLeaseAction = {
  schemaVersion: 1,
  actionId: ControllerLeaseActionId(`controller-action-${'d'.repeat(64)}`),
  studyId: StudyId('segmentation-v1'),
  operation: 'acquire',
  leaseId: LEASE_ID,
  leaseGeneration: 1,
  status: 'active',
  harnessSessionId: SESSION_ID,
  goalId: GOAL_ID,
  previousRevision: 3,
  newRevision: 4,
}

async function setup(): Promise<Context> {
  const ctx = new Context()
  await ctx.plugin(InvariantRegistry)
  await ctx.plugin(PromptOptimizationInvariant)
  return ctx
}

function agentWithControllerEvent(action: ControllerLeaseAction = CONTROLLER_ACTION): Agent {
  const session = Session.create(action.harnessSessionId)
  session.append('prompt-optimization/controller-change', {
    version: 1,
    actionId: action.actionId,
    studyId: action.studyId,
    operation: action.operation,
    leaseId: action.leaseId,
    leaseGeneration: action.leaseGeneration,
    status: action.status,
    harnessSessionId: action.harnessSessionId,
    goalId: action.goalId,
    previousRevision: action.previousRevision,
    newRevision: action.newRevision,
  })
  return { id: session.id, session } as Agent
}

describe('Prompt Optimization service definition', () => {
  it('rejects direct construction of the abstract capability', () => {
    const ctx = new Context()
    const ServiceConstructor = PromptOptimizationService as unknown as new (context: Context) => PromptOptimizationService
    expect(() => new ServiceConstructor(ctx)).toThrow(/abstract capability/)
  })
})

describe('Prompt Optimization observation invariant', () => {
  it('accepts a blind observation with owned executable hypothesis authority', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/observed', VALID) }).not.toThrow()
  })

  it('accepts an unbound observation without a Lease generation', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        controller: { status: 'unbound' },
        allowedActions: VALID.allowedActions.map(action => ({ ...action, mode: 'suggest_only' as const })),
      })
    }).not.toThrow()
  })

  it('rejects an inconsistent hard-budget counter', async () => {
    const ctx = await setup()
    const invalid: Observation = {
      ...VALID,
      budget: { counters: [{ name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 7 }] },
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
            { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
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

  it('requires ownership and remaining budget for executable Candidate authority', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        controller: { status: 'held_by_other', leaseGeneration: 2 },
      })
    }).toThrow(/without Controller Lease ownership/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        budget: { counters: [
          { name: 'episodes', hardLimit: 8, used: 8, reserved: 0, remaining: 0 },
          { name: 'candidates', hardLimit: 8, used: 8, reserved: 0, remaining: 0 },
        ] },
      })
    }).toThrow(/without a remaining Candidate or episode budget/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        allowedActions: [{ kind: 'stop', mode: 'execute', reason: 'Invalid authority.' }],
      })
    }).toThrow(/unsupported execution authority/)
  })

  it('requires Lease generation exactly when a controller is bound', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        controller: { status: 'unbound', leaseGeneration: 1 },
        allowedActions: [],
      })
    }).toThrow(/unbound controller must omit/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        controller: { status: 'owned' },
      })
    }).toThrow(/must expose a positive safe Lease generation/)
  })

  it('rejects inconsistent Candidate frontier identities and lineage', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [
          VALID.frontier.candidates[0]!,
          VALID.frontier.candidates[0]!,
        ] },
      })
    }).toThrow(/repeats Candidate/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          hypothesisId: HypothesisId('hypothesis-missing'),
        }] },
      })
    }).toThrow(/unknown hypothesis/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          generation: 0,
        }] },
      })
    }).toThrow(/generation must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          parentCandidateIds: [CANDIDATE_ID],
        }] },
      })
    }).toThrow(/cannot parent itself/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          prompt: { sha256: 'a'.repeat(64), artifactRef: PROMPT_ARTIFACT },
        }] },
      })
    }).toThrow(/Prompt identity is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        artifactRefs: [CHECKPOINT_ARTIFACT],
      })
    }).toThrow(/Prompt Artifact is outside Study scope/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [{
          ...VALID.frontier.candidates[0]!,
          parentCandidateIds: [CandidateId(`candidate-${'1'.repeat(64)}`)],
        }] },
      })
    }).toThrow(/unknown parent/)

    const childPromptSha256 = '1'.repeat(64)
    const childPromptArtifact = ArtifactRef(`artifact:sha256:${childPromptSha256}`)
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...VALID,
        frontier: { candidates: [
          VALID.frontier.candidates[0]!,
          {
            ...VALID.frontier.candidates[0]!,
            candidateId: CandidateId(`candidate-${'2'.repeat(64)}`),
            generation: 2,
            parentCandidateIds: [CANDIDATE_ID],
            prompt: { sha256: childPromptSha256, artifactRef: childPromptArtifact },
          },
        ] },
        artifactRefs: [...VALID.artifactRefs, childPromptArtifact],
      })
    }).not.toThrow()
  })
})

describe('Prompt Optimization hypothesis invariant', () => {
  it('accepts a committed hypothesis action with its Controller Lease and one-revision transition', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', ACTION) }).not.toThrow()
  })

  it('rejects missing action, hypothesis, or Controller Lease identity', async () => {
    const ctx = await setup()
    for (const invalid of [
      { ...ACTION, actionId: HypothesisActionId('') },
      { ...ACTION, hypothesisId: HypothesisId('') },
      { ...ACTION, controllerLeaseId: ControllerLeaseId('') },
    ]) {
      expect(() => { ctx.emit('prompt-optimization/hypothesis-committed', invalid) })
        .toThrow(/non-empty action, hypothesis, and Controller Lease identities/)
    }
  })

  it('rejects invalid hypothesis revisions and Lease generations', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', { ...ACTION, previousRevision: 0 })
    }).toThrow(/previous revision must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', { ...ACTION, newRevision: 5 })
    }).toThrow(/advance exactly one safe revision/)
    expect(() => {
      ctx.emit('prompt-optimization/hypothesis-committed', { ...ACTION, controllerLeaseGeneration: 0 })
    }).toThrow(/positive safe Controller Lease generation/)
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
})

describe('Prompt Optimization Candidate invariant', () => {
  it('accepts a consistent Candidate commit', async () => {
    const ctx = await setup()
    expect(() => { ctx.emit('prompt-optimization/candidate-committed', CANDIDATE_ACTION) }).not.toThrow()
  })

  it('rejects invalid revision, Prompt identity, lineage, and budget effects', async () => {
    const ctx = await setup()
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', { ...CANDIDATE_ACTION, newRevision: 6 })
    }).toThrow(/advance exactly one safe revision/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION, promptSha256: 'a'.repeat(64),
      })
    }).toThrow(/Prompt identity is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION, parentCandidateIds: [CANDIDATE_ID],
      })
    }).toThrow(/cannot parent itself/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION, budget: { name: 'candidates', committed: 1, remaining: -1 },
      })
    }).toThrow(/budget commit is invalid/)
  })

  it('rejects missing Candidate identities and invalid generations', async () => {
    const ctx = await setup()
    for (const invalid of [
      { ...CANDIDATE_ACTION, actionId: CandidateActionId('') },
      { ...CANDIDATE_ACTION, candidateId: CandidateId('') },
      { ...CANDIDATE_ACTION, hypothesisId: HypothesisId('') },
      { ...CANDIDATE_ACTION, controllerLeaseId: ControllerLeaseId('') },
    ]) {
      expect(() => { ctx.emit('prompt-optimization/candidate-committed', invalid) })
        .toThrow(/must record non-empty identities/)
    }
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', { ...CANDIDATE_ACTION, generation: 0 })
    }).toThrow(/Candidate generation must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/candidate-committed', {
        ...CANDIDATE_ACTION,
        controllerLeaseGeneration: 0,
      })
    }).toThrow(/positive safe Controller Lease generation/)
  })
})

describe('Prompt Optimization Evaluation invariant', () => {
  it('accepts a running attempt only after its matching Session Event is appended', async () => {
    const ctx = await setup()
    const session = Session.create(SESSION_ID)
    const agent = { id: session.id, session } as Agent
    session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: EVALUATION_ACTION.actionId,
      studyId: EVALUATION_ACTION.studyId,
      evaluationRunId: EVALUATION_ACTION.evaluationRunId,
      candidateId: EVALUATION_ACTION.candidateId,
      attempt: EVALUATION_ACTION.attempt,
      jobId: EVALUATION_ACTION.jobId!,
      harnessSessionId: SESSION_ID,
      goalId: GOAL_ID,
      previousRevision: EVALUATION_ACTION.previousRevision,
      newRevision: EVALUATION_ACTION.newRevision,
    })
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', { agent, action: EVALUATION_ACTION })
    }).not.toThrow()
  })

  it('rejects scope-inconsistent Evaluation budget names and Selection amounts', async () => {
    const ctx = await setup()
    const selectionAction: EvaluationAction = {
      ...EVALUATION_ACTION,
      operation: 'evaluate_candidate',
      evaluationScope: 'selection',
      evaluationProfile: 'selection-v1',
      budgets: [
        { name: 'episodes', reserved: 1, remaining: 5 },
        { name: 'model_calls', reserved: 1, remaining: 19 },
        { name: 'selection_samples', reserved: 4, remaining: 96 },
      ],
      selection: {
        checkpointArtifactRef: CHECKPOINT_ARTIFACT,
        checkpointSha256: CHECKPOINT_SHA256,
        candidateArtifactRef: PROMPT_ARTIFACT,
        candidateSha256: PROMPT_SHA256,
        manifestArtifactRef: ArtifactRef(`artifact:sha256:${'5'.repeat(64)}`),
        manifestSha256: '5'.repeat(64),
        sampleCount: 2,
        repeatCount: 1,
        evaluatorProvider: 'selection-mock',
        evaluatorModel: 'selection-model',
        evaluatorMaxTokens: 4096,
      },
    }
    const session = Session.create(SESSION_ID)
    const agent = { id: session.id, session } as Agent
    session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: selectionAction.actionId,
      studyId: selectionAction.studyId,
      evaluationRunId: selectionAction.evaluationRunId,
      candidateId: selectionAction.candidateId,
      attempt: selectionAction.attempt,
      jobId: selectionAction.jobId!,
      harnessSessionId: SESSION_ID,
      goalId: GOAL_ID,
      previousRevision: selectionAction.previousRevision,
      newRevision: selectionAction.newRevision,
    })
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', { agent, action: selectionAction })
    }).toThrow(/reservations are invalid/)

    const settlementCtx = await setup()
    expect(() => {
      settlementCtx.emit('prompt-optimization/evaluation-settled', {
        ...EVALUATION_SETTLEMENT,
        evaluationScope: 'selection',
        evaluationProfile: 'selection-v1',
      })
    }).toThrow(/budgets are invalid/)
  })

  it('rejects missing Job correlation and inconsistent terminal settlement fields', async () => {
    const ctx = await setup()
    const agent = { id: SESSION_ID, session: Session.create(SESSION_ID) } as Agent
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-started', { agent, action: EVALUATION_ACTION })
    }).toThrow(/lacks its Session Event/)
    expect(() => {
      ctx.emit('prompt-optimization/evaluation-settled', {
        ...EVALUATION_SETTLEMENT,
        status: 'failed',
      })
    }).toThrow(/unsuccessful Evaluation settlement is inconsistent/)
  })

  it('accepts partial Selection settlement only when committed and released units balance', async () => {
    const ctx = await setup()
    const failed: Observation = {
      ...VALID,
      revision: 9,
      evaluations: [{
        evaluationRunId: EVALUATION_RUN_ID,
        candidateId: CANDIDATE_ID,
        evaluationScope: 'selection',
        evaluationProfile: 'selection-v1',
        selectionManifestSha256: '5'.repeat(64),
        status: 'failed',
        attempt: 1,
        reasonCode: 'WORKER_FAILED',
        budgets: [
          { name: 'episodes', amount: 1, committed: 0, released: 1, reserved: 0, status: 'released' },
          { name: 'model_calls', amount: 2, committed: 1, released: 1, reserved: 0, status: 'partially_committed' },
          { name: 'selection_samples', amount: 4, committed: 2, released: 2, reserved: 0, status: 'partially_committed' },
        ],
      }],
      budget: { counters: [
        { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
        { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
        { name: 'model_calls', hardLimit: 20, used: 1, reserved: 0, remaining: 19 },
        { name: 'selection_samples', hardLimit: 100, used: 2, reserved: 0, remaining: 98 },
      ] },
    }
    expect(() => { ctx.emit('prompt-optimization/observed', failed) }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...failed,
        evaluations: [{
          ...failed.evaluations[0]!,
          budgets: failed.evaluations[0]!.budgets.map(budget => budget.name === 'model_calls'
            ? { ...budget, status: 'released' as const }
            : budget),
        }],
      })
    }).toThrow(/terminal Evaluation Run .* is inconsistent/)
  })

  it('requires active Evaluation state and reservation totals to match the observation', async () => {
    const ctx = await setup()
    const active: Observation = {
      ...VALID,
      state: 'job_running',
      evaluations: [{
        evaluationRunId: EVALUATION_RUN_ID,
        candidateId: CANDIDATE_ID,
        evaluationScope: 'screen',
        evaluationProfile: 'static-v1',
        status: 'running',
        attempt: 1,
        budgets: [{
          name: 'episodes', amount: 1, committed: 0, released: 0, reserved: 1, status: 'reserved',
        }],
      }],
      budget: { counters: [
        { name: 'episodes', hardLimit: 8, used: 2, reserved: 1, remaining: 5 },
        { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
      ] },
      allowedActions: [{ kind: 'recover', mode: 'execute', reason: 'Recover a lost Job.' }],
    }
    expect(() => { ctx.emit('prompt-optimization/observed', active) }).not.toThrow()
    expect(() => {
      ctx.emit('prompt-optimization/observed', {
        ...active,
        budget: { counters: [
          { name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 },
          { name: 'candidates', hardLimit: 32, used: 8, reserved: 0, remaining: 24 },
        ] },
      })
    }).toThrow(/reservation total is inconsistent/)
    expect(() => {
      ctx.emit('prompt-optimization/observed', { ...active, state: 'exploring' })
    }).toThrow(/state does not match its active Evaluation Run count/)
  })
})

describe('Prompt Optimization Controller Lease invariant', () => {
  it('accepts a commit when the matching unique Session Event exists', async () => {
    const ctx = await setup()
    const agent = agentWithControllerEvent()
    agent.session.append('session/end-seed', {})
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', { agent, action: CONTROLLER_ACTION })
    }).not.toThrow()
  })

  it('rejects missing or mismatched Session Events', async () => {
    const ctx = await setup()
    const missingSession = Session.create(SESSION_ID)
    const missingAgent = { id: missingSession.id, session: missingSession } as Agent
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent: missingAgent,
        action: CONTROLLER_ACTION,
      })
    }).toThrow(/lacks its Session Event/)

    const mismatchedAgent = agentWithControllerEvent()
    const mismatched = { ...CONTROLLER_ACTION, leaseGeneration: 2 }
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent: mismatchedAgent,
        action: mismatched,
      })
    }).toThrow(/Session Event does not match/)
  })

  it('rejects invalid Controller Lease revisions, generations, status, and Session ownership', async () => {
    const ctx = await setup()
    const agent = agentWithControllerEvent()
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, newRevision: 5 },
      })
    }).toThrow(/advance exactly one safe revision/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, leaseGeneration: 0 },
      })
    }).toThrow(/generation must be a positive safe integer/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, actionId: ControllerLeaseActionId('') },
      })
    }).toThrow(/must record non-empty identities/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, status: 'released' },
      })
    }).toThrow(/status does not match its operation/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, operation: 'release', status: 'active' },
      })
    }).toThrow(/status does not match its operation/)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', {
        agent,
        action: { ...CONTROLLER_ACTION, harnessSessionId: SessionId('session-other') },
      })
    }).toThrow(/targets a different Harness Session/)
  })
  it('rejects duplicate Controller Lease Session Events for one action', async () => {
    const ctx = await setup()
    const agent = agentWithControllerEvent()
    const duplicate = agent.session.events[0]
    if (duplicate?.type !== 'prompt-optimization/controller-change') {
      throw new Error('expected Controller Lease Session Event')
    }
    agent.session.append('prompt-optimization/controller-change', duplicate.data)
    expect(() => {
      ctx.emit('prompt-optimization/controller-lease-committed', { agent, action: CONTROLLER_ACTION })
    }).toThrow(/repeats Controller Lease Session Event/)
  })

})
