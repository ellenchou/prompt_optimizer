/** Hypothesis tool invariant companion. @module @deepseek-ai/dsh-tool-prompt-optimization/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantInstaller } from '@deepseek-ai/dsh-invariants'

const PACKAGE_NAME = '@deepseek-ai/dsh-tool-prompt-optimization'

/** Cordis companion plugin name. */
export const name = 'tool-prompt-optimization-invariant'
/** Service required before package ownership can be reserved. */
export const inject = ['invariants']

/**
 * No runtime invariant: the tool has no independent state stream; the Service
 * Definition companions validate every observation and committed action before
 * the Consumer projects them.
 */
const install: InvariantInstaller = () => {}

/**
 * Register this package's invariant companion.
 * @param ctx - Cordis context carrying the invariant registry.
 * @returns the registration disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
