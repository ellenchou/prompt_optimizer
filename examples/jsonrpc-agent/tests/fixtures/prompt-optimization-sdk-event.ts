/**
 * Loader fixture that appends deterministic Prompt Optimization events to each
 * root SDK turn so both SDK expected-output suites exercise the event type.
 * @module prompt-optimization-sdk-event
 */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent-loop'
import { GoalId } from '@deepseek-ai/dsh-goal'
import { JobId } from '@deepseek-ai/dsh-jobs'
import {
  ArtifactRef,
  CandidateId,
  ControllerLeaseActionId,
  ControllerLeaseId,
  EvaluationActionId,
  EvaluatorBackendId,
  EvaluationCallId,
  EvaluationRunId,
  StudyId,
} from '@deepseek-ai/dsh-prompt-optimization'

/** Fixture plugin name. */
export const name = 'prompt-optimization-sdk-event'

/**
 * Append deterministic Prompt Optimization events before a root Agent's first model step.
 * @param ctx - assembled JSON-RPC example context.
 */
export function apply(ctx: Context): void {
  const emitted = new WeakSet<object>()
  ctx.on('agent/pre-step', ({ agent }, next) => {
    if (agent.session.header.parentSession !== undefined || emitted.has(agent.session)) return next()
    emitted.add(agent.session)
    agent.session.append('prompt-optimization/controller-change', {
      version: 1,
      actionId: ControllerLeaseActionId(`controller-action-${'1'.repeat(64)}`),
      studyId: StudyId('sdk-snapshot-study'),
      operation: 'acquire',
      leaseId: ControllerLeaseId(`controller-lease-${'2'.repeat(64)}`),
      leaseGeneration: 1,
      status: 'active',
      harnessSessionId: agent.session.id,
      goalId: GoalId('sdk-snapshot-goal'),
      previousRevision: 3,
      newRevision: 4,
    })
    agent.session.append('prompt-optimization/evaluation-job', {
      version: 1,
      actionId: EvaluationActionId(`evaluation-action-${'3'.repeat(64)}`),
      studyId: StudyId('sdk-snapshot-study'),
      evaluationRunId: EvaluationRunId(`evaluation-run-${'4'.repeat(64)}`),
      candidateId: CandidateId(`candidate-${'5'.repeat(64)}`),
      attempt: 1,
      jobId: JobId('prompt-optimization-evaluation-1'),
      harnessSessionId: agent.session.id,
      goalId: GoalId('sdk-snapshot-goal'),
      previousRevision: 6,
      newRevision: 7,
    })
    agent.session.append('prompt-optimization/evaluation-llm-request', {
      version: 1,
      studyId: StudyId('sdk-snapshot-study'),
      evaluationRunId: EvaluationRunId(`evaluation-run-${'4'.repeat(64)}`),
      candidateId: CandidateId(`candidate-${'5'.repeat(64)}`),
      attempt: 1,
      callId: EvaluationCallId(`evaluation-call-${'6'.repeat(64)}`),
      arm: 'baseline',
      repeatIndex: 1,
      requestTemplate: 'segmentation-slash-v1',
      promptArtifactRef: ArtifactRef(`artifact:sha256:${'7'.repeat(64)}`),
      selectionManifestRef: ArtifactRef(`artifact:sha256:${'8'.repeat(64)}`),
      selectionManifestSha256: '8'.repeat(64),
      evaluatorBackendId: EvaluatorBackendId('online_evaluator'),
      evaluatorEvidenceGrade: 'authoritative',
      evaluatorExecutionMode: 'online',
      evaluatorProvider: 'snapshot-provider',
      evaluatorModel: 'snapshot-model',
      evaluatorMaxTokens: 4096,
      systemPromptSha256: '9'.repeat(64),
      userPromptSha256: 'a'.repeat(64),
    })
    return next()
  })
}
