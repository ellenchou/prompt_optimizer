/**
 * Package-owned invariant companion for the Prompt Optimization Gate approval
 * policy.
 * @module @deepseek-ai/dsh-prompt-optimization-gate-policy/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-prompt-optimization-gate-policy'

/** Cordis companion plugin name. */
export const name = 'prompt-optimization-gate-policy-invariant'
/** Service required before package ownership can be reserved. */
export const inject = ['invariants']

/**
 * No runtime invariant: this stateless policy owns no durable state and the
 * Tool Runtime enforces every returned approval decision before dispatch.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant registry.
 * @returns the registration disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
