/**
 * Package-owned invariant companion for the Prompt Optimization evaluator registry.
 * @module @deepseek-ai/dsh-prompt-optimization-evaluator/invariant
 */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-prompt-optimization-evaluator'

/** Cordis companion plugin name. */
export const name = 'prompt-optimization-evaluator-invariant'
/** Service required before package ownership can be reserved. */
export const inject = ['invariants']

/** No runtime invariant: private provider state is validated at registration, preparation, and execution. */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant registry.
 * @returns the registration disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
