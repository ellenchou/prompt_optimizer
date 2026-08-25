/**
 * Package-owned invariant companion for `@deepseek-ai/dsh-command-prompt-optimization`.
 * @module @deepseek-ai/dsh-command-prompt-optimization/invariant
 */

/* jscpd:ignore-start */
import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-command-prompt-optimization'

/** Cordis companion plugin name. */
export const name = 'command-prompt-optimization-invariant'
/** Service required before the companion can reserve package ownership. */
export const inject = ['invariants']

/**
 * No runtime invariant: the command owns no state or event stream; the Prompt Optimization
 * Service Definition checks Controller authority and Session Event publication.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant service.
 * @returns the installed registration's disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
/* jscpd:ignore-end */
