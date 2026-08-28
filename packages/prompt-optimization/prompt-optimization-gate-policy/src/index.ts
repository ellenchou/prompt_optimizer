/** Human-approval policy for protected Prompt Optimization Gate requests. @module @deepseek-ai/dsh-prompt-optimization-gate-policy */

import type { Context } from '@deepseek-ai/cordis'
import type { PreToolDecision } from '@deepseek-ai/dsh-tools'

/** Cordis plugin name used by loader diagnostics. */
export const name = 'prompt-optimization-gate-policy'
/** Tool runtime whose pre-execute decision chain this policy extends. */
export const inject = ['tools']

const GATE_TOOL_NAME = 'prompt_optimization_request_gate'
const APPROVAL_REASON = 'Protected Prompt Optimization evaluation may consume model and Gate budgets and may promote the sole finalist.'

/**
 * Require one-shot human approval for every protected Gate tool call.
 * @param ctx - Cordis context carrying the tool execution pipeline.
 */
export function apply(ctx: Context): void {
  ctx.on('tools/pre-execute', (exec, next): Promise<PreToolDecision> => {
    if (exec.name === GATE_TOOL_NAME) {
      return Promise.resolve({ kind: 'ask', reason: APPROVAL_REASON })
    }
    return next()
  })
}
