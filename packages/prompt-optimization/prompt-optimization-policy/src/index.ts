/** Certificate policy for Prompt Optimization Goal completion. @module @deepseek-ai/dsh-prompt-optimization-policy */

import type { Context } from '@deepseek-ai/cordis'
import { GoalId } from '@deepseek-ai/dsh-goal'
import type { GoalId as GoalIdType } from '@deepseek-ai/dsh-goal/types'
import { PromptOptimizationError } from '@deepseek-ai/dsh-prompt-optimization'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'prompt-optimization-policy'
/** Services required to validate Goal completion before Tool dispatch. */
export const inject = ['promptOptimization', 'tools']

const GOAL_TOOL_NAME = 'update_goal'
const CERTIFICATE_REQUIRED = 'Prompt Optimization Goal completion requires a valid promotion or Kernel-proven hard-budget exhaustion completion certificate for the current Session, Goal, and objective. Re-observe the Study and continue the governed optimization process.'
const OBJECTIVE_MISMATCH = 'The available Prompt Optimization completion certificate belongs to an earlier Goal objective. Complete a governed optimization run for the current objective before ending the Goal.'

type CompletionArguments =
  | { readonly kind: 'unrelated' }
  | { readonly kind: 'invalid-completion' }
  | {
    readonly kind: 'completion'
    readonly goalId: GoalIdType
    readonly revision: number
  }

function completionArguments(value: unknown): CompletionArguments {
  if (typeof value !== 'object' || value === null) return { kind: 'invalid-completion' }
  const record = value as Record<string, unknown>
  if (record.action !== 'complete') return { kind: 'unrelated' }
  if (typeof record.goal_id !== 'string' || record.goal_id.length === 0
    || !Number.isSafeInteger(record.revision) || Number(record.revision) < 1) {
    return { kind: 'invalid-completion' }
  }
  return {
    kind: 'completion',
    goalId: GoalId(record.goal_id),
    revision: Number(record.revision),
  }
}

function denialReason(error: unknown): string {
  if (error instanceof PromptOptimizationError && error.code === 'GOAL_OBJECTIVE_MISMATCH') {
    return OBJECTIVE_MISMATCH
  }
  return CERTIFICATE_REQUIRED
}

/**
 * Require a revalidated promotion or hard-budget exhaustion certificate before model-driven Goal completion.
 * @param ctx - Cordis context carrying Prompt Optimization and Tool capabilities.
 */
export function apply(ctx: Context): void {
  ctx.on('tools/pre-execute', async (exec, next): Promise<PreToolDecision> => {
    if (exec.name !== GOAL_TOOL_NAME) return next()
    const args = completionArguments(exec.arguments)
    if (args.kind === 'unrelated') return next()
    if (args.kind === 'invalid-completion' || exec.agent === undefined) {
      return { kind: 'deny', reason: CERTIFICATE_REQUIRED }
    }
    try {
      await ctx.promptOptimization.authorizeGoalCompletion(exec.agent, {
        goalId: args.goalId,
        goalRevision: args.revision,
        signal: exec.signal,
      })
    } catch (error: unknown) {
      if (exec.signal.aborted) return next()
      return { kind: 'deny', reason: denialReason(error) }
    }
    return next()
  })
}
