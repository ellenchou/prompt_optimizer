#!/usr/bin/env node
/** Loader driver for the autonomous Prompt Optimization Candidate funnel. */

import type { Context } from '@deepseek-ai/cordis'
import type { Agent } from '@deepseek-ai/dsh-agent'
import type {} from '@deepseek-ai/dsh-commands'
import type { GoalView } from '@deepseek-ai/dsh-goal'
import { boot, installFailLoud, loadEnv, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

const NAME = 'prompt-optimizer-test-driver'
const goalTimeoutMs = Number(process.env.DSH_PROMPT_OPTIMIZER_GOAL_TIMEOUT_MS ?? 30_000)
if (!Number.isSafeInteger(goalTimeoutMs) || goalTimeoutMs < 1) {
  throw new Error(`${NAME}: DSH_PROMPT_OPTIMIZER_GOAL_TIMEOUT_MS must be a positive safe integer`)
}
const maxGoalRounds = Number(process.env.DSH_PROMPT_OPTIMIZER_MAX_GOAL_ROUNDS ?? 32)
if (!Number.isSafeInteger(maxGoalRounds) || maxGoalRounds < 1) {
  throw new Error(`${NAME}: DSH_PROMPT_OPTIMIZER_MAX_GOAL_ROUNDS must be a positive safe integer`)
}
const [configPath, ...taskParts] = process.argv.slice(2)
if (configPath === undefined || taskParts.length === 0 || taskParts.every(part => part.trim() === '')) {
  throw new Error(`${NAME}: expected <config-path> <task...>`)
}

function assistantText(event: Extract<SessionEvent, { type: 'assistant/message' }>): string | undefined {
  const blocks = event.data.message.content.filter(block => block.type === 'text')
  return blocks.length === 0 ? undefined : blocks.map(block => block.text).join('')
}

function waitForTerminalGoal(ctx: Context, agent: Agent): Promise<GoalView> {
  return new Promise((resolve, reject) => {
    const timeout = setTimeout(() => {
      disposeGoal()
      disposeError()
      reject(new Error(`${NAME}: timed out waiting for autonomous Goal completion`))
    }, goalTimeoutMs)
    const finish = (goal: GoalView): void => {
      clearTimeout(timeout)
      disposeGoal()
      disposeError()
      resolve(goal)
    }
    const inspect = (): void => {
      const goal = ctx.goals.get(agent)
      if (goal?.phase === 'complete' || goal?.phase === 'blocked') finish(goal)
    }
    const disposeGoal = ctx.on('goal/changed', ({ agent: changed }) => {
      if (changed === agent) inspect()
    })
    const disposeError = ctx.on('agent/error', ({ agent: failed, error }) => {
      if (failed !== agent) return
      clearTimeout(timeout)
      disposeGoal()
      disposeError()
      reject(error instanceof Error ? error : new Error(String(error)))
    })
    inspect()
  })
}

const uninstallFailLoud = installFailLoud(NAME)
let ctx: Context | undefined
try {
  loadEnv(NAME)
  ctx = await boot(NAME, resolveConfigPath(configPath, undefined))
  const [agent] = ctx.agents.roots()
  if (agent === undefined || ctx.agents.roots().length !== 1) {
    throw new Error(`${NAME}: expected exactly one top-level Agent`)
  }
  let output = ''
  const disposeListener = ctx.on('session/event', (session, event: SessionEvent) => {
    if (session !== agent.session) return
    process.stdout.write(`${JSON.stringify({ type: 'session_event', sessionId: session.id, event })}\n`)
    if (event.type === 'assistant/message') output = assistantText(event) ?? output
  })
  try {
    ctx.goals.create(agent, {
      objective: taskParts.join(' '),
      maxGoalRounds,
    })
    const attached = await ctx.commands.execute(
      agent,
      '/prompt-optimizer attach segmentation-v1',
      new AbortController().signal,
    )
    if (attached?.result.kind !== 'success') {
      throw new Error(`${NAME}: failed to attach Controller Lease: ${attached?.result.text ?? 'command unavailable'}`)
    }
    const terminal = await waitForTerminalGoal(ctx, agent)
    if (terminal.phase !== 'complete') {
      throw new Error(`${NAME}: autonomous Goal blocked: ${terminal.blockedReason?.code ?? 'unknown'}`)
    }
    await agent.whenIdle()
    await ctx.sessions.flush(agent.session)
    process.stdout.write(`${JSON.stringify({ type: 'result', sessionId: agent.session.id, output })}\n`)
  } finally {
    disposeListener()
  }
} catch (error: unknown) {
  process.stderr.write(`${error instanceof Error ? error.message : String(error)}\n`)
  process.exitCode = 1
} finally {
  await ctx?.fiber.dispose()
  uninstallFailLoud()
}
