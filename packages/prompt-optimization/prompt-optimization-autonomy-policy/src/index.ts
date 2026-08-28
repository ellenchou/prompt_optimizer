/**
 * Goal-round admission policy for autonomous Prompt Optimization studies.
 * @module @deepseek-ai/dsh-prompt-optimization-autonomy-policy
 */

import type { Context } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'
import { agentEvents } from '@deepseek-ai/dsh-agent'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { GoalRef, GoalView } from '@deepseek-ai/dsh-goal'
import type { GoalRoundAdmission, GoalRoundAdmissionRequest } from '@deepseek-ai/dsh-goal-round-driver'
import type {} from '@deepseek-ai/dsh-jobs'
import type { Observation } from '@deepseek-ai/dsh-prompt-optimization'
import { StudyId } from '@deepseek-ai/dsh-prompt-optimization'
import type { Session, SessionEvent } from '@deepseek-ai/dsh-session'
import type { PreToolDecision, ToolExecution } from '@deepseek-ai/dsh-tools'
import type {} from '@deepseek-ai/dsh-user-approval'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'prompt-optimization-autonomy-policy'
/** Services used to inspect Study state, correlate Jobs, and govern Goal rounds and Gate retries. */
export const inject = ['agents', 'goals', 'jobs', 'promptOptimization', 'tools']

const STUDY_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/
const GATE_TOOL_NAME = 'prompt_optimization_request_gate'
const GATE_REJECTION_REASON = 'The protected Prompt Optimization Gate was rejected for this Goal revision. Resume or edit the Goal explicitly before requesting the Gate again.'

/** Select the one Study whose state controls automatic Goal Round admission. */
export interface Config {
  /** Durable Prompt Optimization Study identity. */
  studyId: string
}

/** Loader-visible validation for the configured Study identity. */
export const Config: z<Config> = z.object({
  studyId: z.string().required().pattern(STUDY_ID),
})

interface GateRejection extends GoalRef {}

function exactGoal(left: GoalRef, right: GoalView): boolean {
  return left.id === right.id && left.revision === right.revision
}

function activeEvaluationHasJob(ctx: Context, agent: Agent, observation: Observation): boolean {
  const active = new Map(observation.evaluations
    .filter(evaluation => evaluation.status === 'prepared' || evaluation.status === 'running')
    .map(evaluation => [evaluation.evaluationRunId, evaluation.attempt]))
  if (active.size === 0) return false
  const knownJobs = new Set(ctx.jobs.list(agent).map(job => job.id))
  for (const event of agent.session.events.toReversed()) {
    if (event.type !== 'prompt-optimization/evaluation-job'
      || event.data.studyId !== observation.studyId
      || active.get(event.data.evaluationRunId) !== event.data.attempt) continue
    if (knownJobs.has(event.data.jobId)) return true
  }
  return false
}

function block(code: string, message: string): GoalRoundAdmission {
  return { kind: 'block', code, message }
}

/** Register deterministic Prompt Optimization admission and wake policies. */
export function apply(ctx: Context, config: Config): void {
  if (typeof config.studyId !== 'string' || !STUDY_ID.test(config.studyId)) {
    throw new Error('Prompt Optimization autonomy policy requires a valid `studyId`')
  }
  const studyId = StudyId(config.studyId)
  const deferred = new Set<Agent>()
  let gateApprovals = new WeakMap<Session, Set<string>>()
  let gateRejections = new WeakMap<Agent, GateRejection>()

  function liveGoal(agent: Agent): GoalView | undefined {
    if (ctx.agents.get(agent.id) !== agent) return undefined
    return ctx.goals.get(agent)
  }

  function rejectedForCurrentGoal(agent: Agent): boolean {
    const rejection = gateRejections.get(agent)
    if (rejection === undefined) return false
    const goal = liveGoal(agent)
    if (goal !== undefined && exactGoal(rejection, goal)) return true
    gateRejections.delete(agent)
    return false
  }

  function wake(agent: Agent): void {
    if (ctx.agents.get(agent.id) !== agent) {
      deferred.delete(agent)
      return
    }
    agentEvents(ctx, agent).emit('goal-round/wake', {})
  }

  function wakeDeferred(changedStudyId: string): void {
    if (changedStudyId !== studyId) return
    for (const agent of [...deferred]) wake(agent)
  }

  function defer(agent: Agent): GoalRoundAdmission {
    deferred.add(agent)
    return { kind: 'defer' }
  }

  async function decide({ agent, goal }: GoalRoundAdmissionRequest): Promise<GoalRoundAdmission> {
    if (rejectedForCurrentGoal(agent)) {
      deferred.delete(agent)
      return block('prompt-optimization-gate-rejected', GATE_REJECTION_REASON)
    }

    let observation: Observation
    try {
      observation = await ctx.promptOptimization.observe(agent, { studyId })
    } catch (error: unknown) {
      deferred.delete(agent)
      ctx.logger.warn(`prompt-optimization-autonomy-policy: Study observation failed: ${String(error)}`)
      return block(
        'prompt-optimization-observation-failed',
        `Prompt Optimization admission could not verify Study "${studyId}".`,
      )
    }

    if (observation.controller.status === 'unbound') return defer(agent)
    if (observation.controller.status === 'held_by_other') {
      deferred.delete(agent)
      return block(
        'prompt-optimization-controller-held',
        `Prompt Optimization Study "${studyId}" is controlled by another Session or Goal.`,
      )
    }
    if (observation.completionCertificate !== null) {
      deferred.delete(agent)
      return { kind: 'allow' }
    }
    if (observation.state === 'completed' || observation.state === 'exhausted') {
      deferred.delete(agent)
      return block(
        'prompt-optimization-certificate-missing',
        `Terminal Prompt Optimization Study "${studyId}" has no completion certificate.`,
      )
    }
    if (observation.state === 'job_running' && activeEvaluationHasJob(ctx, agent, observation)) {
      return defer(agent)
    }
    if (observation.allowedActions.some(action => action.mode === 'execute' && action.kind !== 'stop')) {
      deferred.delete(agent)
      return { kind: 'allow' }
    }

    deferred.delete(agent)
    return block(
      'prompt-optimization-not-actionable',
      `Prompt Optimization Study "${studyId}" has no executable research or completion action for Goal "${goal.id}".`,
    )
  }

  ctx.effect(() => () => {
    deferred.clear()
    gateApprovals = new WeakMap()
    gateRejections = new WeakMap()
  }, 'prompt-optimization-autonomy-policy state')

  ctx.on('goal-round/admit', async (request, next): Promise<GoalRoundAdmission> => {
    const decision = await decide(request)
    return decision.kind === 'allow' ? next() : decision
  })

  ctx.on('tools/pre-execute', (exec: ToolExecution, next): Promise<PreToolDecision> => {
    if (exec.name !== GATE_TOOL_NAME || exec.agent === undefined) return next()
    if (rejectedForCurrentGoal(exec.agent)) {
      return Promise.resolve({ kind: 'deny', reason: GATE_REJECTION_REASON })
    }
    return next()
  })

  ctx.on('session/event', (session: Session, event: SessionEvent) => {
    if (event.type === 'approval/asked') {
      if (event.data.toolName !== GATE_TOOL_NAME) return
      let approvals = gateApprovals.get(session)
      if (approvals === undefined) {
        approvals = new Set()
        gateApprovals.set(session, approvals)
      }
      approvals.add(event.data.id)
      return
    }
    if (event.type !== 'approval/decided') return
    const approvals = gateApprovals.get(session)
    if (approvals === undefined || !approvals.delete(event.data.id) || event.data.outcome !== 'rejected') return
    const agent = ctx.agents.get(session.id)
    if (agent === undefined || agent.session !== session) return
    try {
      const goal = liveGoal(agent)
      if (goal === undefined) return
      gateRejections.set(agent, { id: goal.id, revision: goal.revision })
      wake(agent)
    } catch (error: unknown) {
      ctx.logger.warn(`prompt-optimization-autonomy-policy: could not record Gate rejection: ${String(error)}`)
    }
  })

  ctx.on('agent/session-start', ({ agent }) => {
    deferred.delete(agent)
    gateApprovals.delete(agent.session)
    gateRejections.delete(agent)
  })
  ctx.on('agent/disposed', ({ agent }) => {
    deferred.delete(agent)
    gateApprovals.delete(agent.session)
    gateRejections.delete(agent)
  })

  ctx.on('prompt-optimization/controller-lease-committed', ({ agent, action }) => {
    if (action.studyId === studyId) wake(agent)
  })
  ctx.on('prompt-optimization/hypothesis-committed', (action) => { wakeDeferred(action.studyId) })
  ctx.on('prompt-optimization/directive-committed', (action) => { wakeDeferred(action.studyId) })
  ctx.on('prompt-optimization/episode-committed', (action) => { wakeDeferred(action.studyId) })
  ctx.on('prompt-optimization/candidate-committed', (action) => { wakeDeferred(action.studyId) })
  ctx.on('prompt-optimization/candidate-pool-committed', (action) => { wakeDeferred(action.studyId) })
  ctx.on('prompt-optimization/evaluation-started', ({ agent, action }) => {
    if (action.studyId === studyId) wake(agent)
  })
  ctx.on('prompt-optimization/evaluation-settled', (settlement) => { wakeDeferred(settlement.studyId) })
}
