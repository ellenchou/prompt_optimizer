/**
 * Package-owned invariant companion for the Prompt Optimization completion policy.
 * @module @deepseek-ai/dsh-prompt-optimization-policy/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-prompt-optimization-policy'

/** Cordis companion plugin name. */
export const name = 'prompt-optimization-policy-invariant'
/** Service required before package ownership can be reserved. */
export const inject = ['invariants']

/**
 * No runtime invariant: this stateless policy owns no durable relationship
 * beyond the Tool pipeline.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant registry.
 * @returns the registration disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
