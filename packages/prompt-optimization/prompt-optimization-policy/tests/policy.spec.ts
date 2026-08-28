import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { GoalId } from '@deepseek-ai/dsh-goal'
import { CallId } from '@deepseek-ai/dsh-llm'
import {
  CandidateId,
  CompletionCertificateId,
  DirectiveId,
  EpisodeId,
  EvaluationRunId,
  HypothesisId,
  PromptOptimizationError,
  PromptOptimizationService,
  StudyId,
  type CompletionCertificate,
  type GoalCompletionAuthorizationRequest,
} from '@deepseek-ai/dsh-prompt-optimization'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { TOOL_ABORTED_BEFORE_DISPATCH, defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import * as CompletionPolicy from '@deepseek-ai/dsh-prompt-optimization-policy'

const signal = new AbortController().signal
const goalId = GoalId('goal-policy')
const agent = (() => {
  const session = Session.create(SessionId('session-policy'))
  return { id: session.id, session } as Agent
})()

const certificate: CompletionCertificate = {
  schemaVersion: 1,
  certificateId: CompletionCertificateId(`completion-certificate-${'a'.repeat(64)}`),
  certificateSha256: 'a'.repeat(64),
  studyId: StudyId('segmentation-v1'),
  studyRevision: 22,
  terminalState: 'completed',
  outcome: 'promoted',
  candidateId: CandidateId(`candidate-${'b'.repeat(64)}`),
  evaluationRunId: EvaluationRunId(`evaluation-run-${'c'.repeat(64)}`),
  goalId,
  goalObjectiveSha256: 'd'.repeat(64),
  metricsSummarySha256: 'e'.repeat(64),
  protectedDecisionSha256: 'f'.repeat(64),
  budgetAuditSha256: '1'.repeat(64),
  artifactManifestSha256: '2'.repeat(64),
}

const exhaustionCertificate: CompletionCertificate = {
  schemaVersion: 1,
  certificateId: CompletionCertificateId(`completion-certificate-${'3'.repeat(64)}`),
  certificateSha256: '3'.repeat(64),
  studyId: StudyId('segmentation-v1'),
  studyRevision: 23,
  terminalState: 'exhausted',
  outcome: 'exhausted',
  directiveId: DirectiveId(`directive-${'4'.repeat(64)}`),
  episodeId: EpisodeId(`episode-${'5'.repeat(64)}`),
  hypothesisId: HypothesisId('hypothesis-1'),
  reasonCodes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
  insufficientBudgetNames: ['model_calls'],
  goalId,
  goalObjectiveSha256: '6'.repeat(64),
  exhaustionSummarySha256: '7'.repeat(64),
  budgetAuditSha256: '8'.repeat(64),
  artifactManifestSha256: '9'.repeat(64),
}

class StubPromptOptimizationService extends PromptOptimizationService {
  override listDatasetSources(): Promise<never> { return Promise.reject(new Error('unused')) }
  override previewDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }

  readonly authorizationCalls: Array<{ agent: Agent; request: GoalCompletionAuthorizationRequest }> = []
  failure: Error | undefined
  authorization: ((request: GoalCompletionAuthorizationRequest) => Promise<CompletionCertificate>) | undefined

  override observe(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitControllerLease(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitHypothesis(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitDirective(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitExperiment(): Promise<never> { return Promise.reject(new Error('unused')) }
  override requestGate(): Promise<never> { return Promise.reject(new Error('unused')) }
  override recoverEvaluation(): Promise<never> { return Promise.reject(new Error('unused')) }

  override authorizeGoalCompletion(
    callingAgent: Agent,
    request: GoalCompletionAuthorizationRequest,
  ): Promise<CompletionCertificate> {
    this.authorizationCalls.push({ agent: callingAgent, request })
    if (this.authorization !== undefined) return this.authorization(request)
    if (this.failure !== undefined) return Promise.reject(this.failure)
    return Promise.resolve(certificate)
  }
}

async function setup() {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  await ctx.plugin(StubPromptOptimizationService)
  let updateExecutions = 0
  let ordinaryExecutions = 0
  ctx.tools.register(defineContentToolFixture({
    name: 'update_goal',
    description: 'update goal',
    parameters: {
      goal_id: { type: 'string', required: true },
      revision: { type: 'integer', required: true },
      action: { type: 'string', required: true },
    },
    async execute() {
      updateExecutions += 1
      return [{ type: 'text', text: 'updated' }]
    },
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'ordinary_tool',
    description: 'ordinary',
    parameters: {},
    async execute() {
      ordinaryExecutions += 1
      return [{ type: 'text', text: 'ordinary' }]
    },
  }))
  const fiber = await ctx.plugin(CompletionPolicy)
  return {
    ctx,
    fiber,
    service: ctx.promptOptimization as StubPromptOptimizationService,
    updateExecutions: () => updateExecutions,
    ordinaryExecutions: () => ordinaryExecutions,
  }
}

function updateArguments(action: string = 'complete') {
  return { goal_id: goalId, revision: 3, action }
}

describe('Prompt Optimization Goal completion policy', () => {
  it('delegates unrelated tools and non-completion Goal operations', async () => {
    const harness = await setup()
    const ordinary = await harness.ctx.tools.execute({
      signal,
      callId: CallId('ordinary'),
      name: 'ordinary_tool',
      arguments: {},
      agent,
    })
    const edit = await harness.ctx.tools.execute({
      signal,
      callId: CallId('edit'),
      name: 'update_goal',
      arguments: updateArguments('edit'),
      agent,
    })
    expect(ordinary.isError).toBe(false)
    expect(edit.isError).toBe(false)
    expect(harness.ordinaryExecutions()).toBe(1)
    expect(harness.updateExecutions()).toBe(1)
    expect(harness.service.authorizationCalls).toHaveLength(0)
  })

  it('denies completion before the Tool body when a certificate is unavailable', async () => {
    const harness = await setup()
    harness.service.failure = new PromptOptimizationError(
      'missing certificate',
      'COMPLETION_CERTIFICATE_NOT_FOUND',
    )
    const result = await harness.ctx.tools.execute({
      signal,
      callId: CallId('complete-denied'),
      name: 'update_goal',
      arguments: updateArguments(),
      agent,
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('requires a valid promotion or Kernel-proven hard-budget exhaustion completion certificate')
    expect(harness.updateExecutions()).toBe(0)
  })

  it('allows completion after revalidation and forwards the exact Agent and signal', async () => {
    const harness = await setup()
    const result = await harness.ctx.tools.execute({
      signal,
      callId: CallId('complete-allowed'),
      name: 'update_goal',
      arguments: updateArguments(),
      agent,
    })
    expect(result.isError).toBe(false)
    expect(harness.updateExecutions()).toBe(1)
    expect(harness.service.authorizationCalls).toEqual([{
      agent,
      request: { goalId, goalRevision: 3, signal },
    }])
  })

  it('allows completion with a Kernel-proven hard-budget exhaustion certificate', async () => {
    const harness = await setup()
    harness.service.authorization = () => Promise.resolve(exhaustionCertificate)
    const result = await harness.ctx.tools.execute({
      signal,
      callId: CallId('complete-exhausted'),
      name: 'update_goal',
      arguments: updateArguments(),
      agent,
    })
    expect(result.isError).toBe(false)
    expect(harness.updateExecutions()).toBe(1)
    expect(harness.service.authorizationCalls).toHaveLength(1)
  })

  it('uses a distinct denial for a certificate issued to an earlier objective', async () => {
    const harness = await setup()
    harness.service.failure = new PromptOptimizationError(
      'objective changed',
      'GOAL_OBJECTIVE_MISMATCH',
    )
    const result = await harness.ctx.tools.execute({
      signal,
      callId: CallId('objective-mismatch'),
      name: 'update_goal',
      arguments: updateArguments(),
      agent,
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('earlier Goal objective')
    expect(harness.updateExecutions()).toBe(0)
  })

  it('fails closed on malformed completion arguments', async () => {
    const malformedArguments: unknown[] = [
      null,
      { action: 'complete', goal_id: '', revision: 3 },
      { action: 'complete', goal_id: goalId, revision: 0 },
      { action: 'complete', goal_id: goalId, revision: 1.5 },
      { action: 'complete', goal_id: goalId, revision: Number.MAX_SAFE_INTEGER + 1 },
    ]
    for (const [index, argumentsValue] of malformedArguments.entries()) {
      const harness = await setup()
      const result = await harness.ctx.tools.execute({
        signal,
        callId: CallId(`malformed-completion-${index}`),
        name: 'update_goal',
        arguments: argumentsValue,
        agent,
      })
      expect(result.isError).toBe(true)
      expect(JSON.stringify(result.content)).toContain('requires a valid promotion or Kernel-proven hard-budget exhaustion completion certificate')
      expect(harness.updateExecutions()).toBe(0)
      expect(harness.service.authorizationCalls).toHaveLength(0)
      await harness.ctx.fiber.dispose()
    }
  })

  it('preserves caller cancellation while authorization is pending', async () => {
    const harness = await setup()
    const controller = new AbortController()
    harness.service.authorization = () => {
      controller.abort('caller cancelled completion')
      return Promise.reject(new PromptOptimizationError('cancelled', 'CANCELLED'))
    }
    const result = await harness.ctx.tools.execute({
      signal: controller.signal,
      callId: CallId('complete-cancelled'),
      name: 'update_goal',
      arguments: updateArguments(),
      agent,
    })
    expect(result.error?.info?.code).toBe(TOOL_ABORTED_BEFORE_DISPATCH)
    expect(harness.updateExecutions()).toBe(0)
  })

  it('fails closed on Provider cancellation that was not requested by the caller', async () => {
    const harness = await setup()
    harness.service.failure = new PromptOptimizationError('provider disposed', 'CANCELLED')
    const result = await harness.ctx.tools.execute({
      signal,
      callId: CallId('provider-cancelled'),
      name: 'update_goal',
      arguments: updateArguments(),
      agent,
    })
    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('requires a valid promotion or Kernel-proven hard-budget exhaustion completion certificate')
    expect(harness.updateExecutions()).toBe(0)
  })

  it('fails closed on unexpected Provider errors and subject-less completion', async () => {
    const harness = await setup()
    harness.service.failure = new Error('backend unavailable')
    const failure = await harness.ctx.tools.execute({
      signal,
      callId: CallId('provider-failure'),
      name: 'update_goal',
      arguments: updateArguments(),
      agent,
    })
    const subjectless = await harness.ctx.tools.execute({
      signal,
      callId: CallId('subjectless'),
      name: 'update_goal',
      arguments: updateArguments(),
    })
    expect(failure.isError).toBe(true)
    expect(subjectless.isError).toBe(true)
    expect(harness.updateExecutions()).toBe(0)
  })

  it('removes the completion decision when the policy is disposed', async () => {
    const harness = await setup()
    harness.service.failure = new Error('would deny while mounted')
    await harness.fiber.dispose()
    const result = await harness.ctx.tools.execute({
      signal,
      callId: CallId('after-dispose'),
      name: 'update_goal',
      arguments: updateArguments(),
      agent,
    })
    expect(result.isError).toBe(false)
    expect(harness.updateExecutions()).toBe(1)
    expect(harness.service.authorizationCalls).toHaveLength(0)
  })
})
