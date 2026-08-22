/** Prompt Optimization observation relationship invariants. @module @deepseek-ai/dsh-prompt-optimization/invariant */

import type { Context } from '@deepseek-ai/cordis'
import type { InvariantFailure, InvariantInstaller } from '@deepseek-ai/dsh-invariants'
import type { HypothesisAction, Observation } from './types.ts'

const PACKAGE_NAME = '@deepseek-ai/dsh-prompt-optimization'

/** Cordis companion plugin name. */
export const name = 'prompt-optimization-invariant'
/** Services required before the companion can reserve package ownership. */
export const inject = ['invariants']

function validateObservation(observation: Observation, fail: InvariantFailure): void {
  if (!Number.isSafeInteger(observation.revision) || observation.revision < 1) {
    fail(`study ${JSON.stringify(observation.studyId)} revision must be a positive safe integer`)
  }
  const counterNames = new Set<string>()
  for (const counter of observation.budget.counters) {
    if (counterNames.has(counter.name)) {
      fail(`study ${JSON.stringify(observation.studyId)} repeats budget counter ${JSON.stringify(counter.name)}`)
    }
    counterNames.add(counter.name)
    if (counter.used + counter.remaining !== counter.hardLimit) {
      fail(`study ${JSON.stringify(observation.studyId)} budget counter ${JSON.stringify(counter.name)} is inconsistent`)
    }
  }
  for (const action of observation.allowedActions) {
    if (action.mode === 'execute' && action.kind !== 'propose_hypothesis') {
      fail(`study ${JSON.stringify(observation.studyId)} grants unsupported execution authority to ${JSON.stringify(action.kind)}`)
    }
  }
  const protection: Readonly<Record<keyof Observation['protection'], boolean>> = observation.protection
  if (protection.rawExamplesIncluded
    || protection.perExampleOutputsIncluded
    || protection.protectedMetricsIncluded) {
    fail(`study ${JSON.stringify(observation.studyId)} observation protection is not blind`)
  }
}

function validateHypothesisAction(action: HypothesisAction, fail: InvariantFailure): void {
  if (!Number.isSafeInteger(action.previousRevision) || action.previousRevision < 1) {
    fail(`study ${JSON.stringify(action.studyId)} previous revision must be a positive safe integer`)
  }
  if (!Number.isSafeInteger(action.newRevision) || action.newRevision !== action.previousRevision + 1) {
    fail(`study ${JSON.stringify(action.studyId)} hypothesis action must advance exactly one safe revision`)
  }
  if (action.actionId.length === 0 || action.hypothesisId.length === 0) {
    fail(`study ${JSON.stringify(action.studyId)} hypothesis action must record non-empty action and hypothesis identities`)
  }
  if ((action.operation === 'propose' && action.status !== 'proposed')
    || (action.operation === 'revise' && action.status !== 'proposed' && action.status !== 'active')
    || (action.operation === 'retire' && action.status !== 'retired')) {
    fail(`study ${JSON.stringify(action.studyId)} hypothesis action status does not match its operation`)
  }
}

/** Install checks over every successful observation and hypothesis event. */
const install: InvariantInstaller = (ctx: Context, fail: InvariantFailure) => {
  ctx.on('prompt-optimization/observed', (observation) => { validateObservation(observation, fail) })
  ctx.on('prompt-optimization/hypothesis-committed', (action) => { validateHypothesisAction(action, fail) })
}

/**
 * Register this package's observation invariant.
 * @param ctx - Cordis context carrying the invariant registry.
 * @returns the registration disposer after setup succeeds.
 */
export const apply = (ctx: Context): Promise<() => void> =>
  Promise.resolve(ctx.invariants.register(PACKAGE_NAME, install))
