/** Deterministic one-shot approval answerer for the keyless Prompt Optimizer example. */

import type { Context } from '@deepseek-ai/cordis'

export const name = 'prompt-optimizer-approve-gate'
export const inject = ['approval']

/** Approve only the protected Gate tool exercised by this deterministic fixture. */
export function apply(ctx: Context): void {
  ctx.on('approval/request', (request, next) => request.toolName === 'prompt_optimization_request_gate'
    ? Promise.resolve('allowed-once')
    : next())
}
