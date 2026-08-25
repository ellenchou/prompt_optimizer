/** Local Prompt Optimization provider invariant companion. @module @deepseek-ai/dsh-prompt-optimization-local/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-prompt-optimization-local'

/** Cordis companion plugin name. */
export const name = 'prompt-optimization-local-invariant'
/** Service required before package ownership can be reserved. */
export const inject = ['invariants']

/**
 * No runtime invariant: the Service Definition companion validates observations,
 * Controller Lease and Evaluation Session ordering, committed research
 * actions, and terminal Evaluation settlements. This provider's private process
 * configuration has no independently observable relationship after publication.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant registry.
 * @returns the registration disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
