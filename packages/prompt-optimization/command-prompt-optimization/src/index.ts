/**
 * Human-facing Controller Lease command for Prompt Optimization Studies.
 * @module @deepseek-ai/dsh-command-prompt-optimization
 */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type { CommandInvocation, CommandResult } from '@deepseek-ai/dsh-commands'
import {
  PromptOptimizationError,
  StudyId,
  type ControllerLeaseAction,
  type ControllerLeaseOperation,
  type Observation,
} from '@deepseek-ai/dsh-prompt-optimization'

export const name = 'command-prompt-optimization'
export const inject = ['agents', 'commands', 'promptOptimization']

const USAGE = 'Usage: /prompt-optimizer <attach|transfer|release|status> <study-id>'
const STUDY_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/u

type PromptOptimizerCommand =
  | { readonly kind: 'status'; readonly studyId: string }
  | { readonly kind: 'mutate'; readonly operation: ControllerLeaseOperation; readonly studyId: string }
  | { readonly kind: 'invalid' }

/** Parse the complete command suffix without accepting implicit operations. */
function parseCommand(rawInput: string): PromptOptimizerCommand {
  const parts = rawInput.trim().split(/\s+/u)
  if (parts.length !== 2) return { kind: 'invalid' }
  const [rawOperation, studyId] = parts
  if (rawOperation === undefined || studyId === undefined || !STUDY_ID.test(studyId)) {
    return { kind: 'invalid' }
  }
  switch (rawOperation.toLowerCase()) {
    case 'status':
      return { kind: 'status', studyId }
    case 'attach':
      return { kind: 'mutate', operation: 'acquire', studyId }
    case 'transfer':
      return { kind: 'mutate', operation: 'transfer', studyId }
    case 'release':
      return { kind: 'mutate', operation: 'release', studyId }
    default:
      return { kind: 'invalid' }
  }
}

/** Whether this exact Agent is a live runtime root allowed to accept human control. */
function isTopLevelAgent(ctx: Context, agent: Agent): boolean {
  return ctx.agents.roots().includes(agent)
}

/** Render caller-relative control state without exposing Session, Goal, or Lease identities. */
function renderStatus(observation: Observation): CommandResult {
  const executable = observation.allowedActions.some(action =>
    action.kind === 'propose_hypothesis' && action.mode === 'execute')
  return {
    kind: 'success',
    text: [
      `Prompt Optimization Study: ${observation.studyId}`,
      `Revision: ${observation.revision}`,
      `Controller: ${observation.controller.status}`,
      ...observation.controller.leaseGeneration === undefined
        ? []
        : [`Lease generation: ${observation.controller.leaseGeneration}`],
      `Hypothesis writes: ${executable ? 'execute' : 'suggest_only'}`,
    ].join('\n'),
  }
}

/** Render one accepted ownership mutation without exposing opaque controller identities. */
function renderMutation(action: ControllerLeaseAction): CommandResult {
  const verb = action.operation === 'acquire'
    ? 'attached'
    : action.operation === 'transfer'
      ? 'transferred'
      : 'released'
  return {
    kind: 'success',
    text: [
      `Prompt Optimization Controller Lease ${verb}.`,
      `Study: ${action.studyId}`,
      `Revision: ${action.newRevision}`,
      `Lease generation: ${action.leaseGeneration}`,
    ].join('\n'),
  }
}

/** Execute one human command through the Agent-aware Prompt Optimization service. */
async function executeCommand(ctx: Context, invocation: CommandInvocation): Promise<CommandResult> {
  const command = parseCommand(invocation.rawInput)
  if (command.kind === 'invalid') return { kind: 'error', text: USAGE }
  if (!isTopLevelAgent(ctx, invocation.agent)) {
    return { kind: 'error', text: 'Prompt Optimization Controller Lease commands require a live top-level Agent.' }
  }
  try {
    const studyId = StudyId(command.studyId)
    const observation = await ctx.promptOptimization.observe(invocation.agent, {
      studyId,
      signal: invocation.signal,
    })
    if (command.kind === 'status') return renderStatus(observation)
    const action = await ctx.promptOptimization.commitControllerLease(invocation.agent, {
      studyId,
      expectedRevision: observation.revision,
      idempotencyKey: `${command.operation}-${invocation.commandId}`,
      operation: command.operation,
      signal: invocation.signal,
    })
    return renderMutation(action)
  } catch (error: unknown) {
    if (error instanceof PromptOptimizationError) {
      return { kind: 'error', text: error.message }
    }
    throw error
  }
}

/** Register `/prompt-optimizer` for human command adapters only. */
export function apply(ctx: Context): void {
  ctx.commands.register({
    name: 'prompt-optimizer',
    description: 'inspect or change Prompt Optimization Controller Lease ownership',
    input: { hint: '<attach|transfer|release|status> <study-id>' },
    handler: invocation => executeCommand(ctx, invocation),
  })
}
