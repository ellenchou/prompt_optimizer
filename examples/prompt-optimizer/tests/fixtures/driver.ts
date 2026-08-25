#!/usr/bin/env node
/** Loader driver for the Prompt Optimization Selection Evaluation slice. */

import type { Context } from '@deepseek-ai/cordis'
import type {} from '@deepseek-ai/dsh-agent'
import { boot, installFailLoud, loadEnv, resolveConfigPath } from '@deepseek-ai/dsh-app-boot'
import type {} from '@deepseek-ai/dsh-commands'
import type {} from '@deepseek-ai/dsh-goal'
import { runFixtureTurn } from '@deepseek-ai/dsh-loader-smoke'
import type { SessionEvent } from '@deepseek-ai/dsh-session'

const NAME = 'prompt-optimizer-test-driver'
const [configPath, ...taskParts] = process.argv.slice(2)
if (configPath === undefined || taskParts.length === 0 || taskParts.every(part => part.trim() === '')) {
  throw new Error(`${NAME}: expected <config-path> <task...>`)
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
  const disposeListener = ctx.on('session/event', (session, event: SessionEvent) => {
    if (session === agent.session) {
      process.stdout.write(`${JSON.stringify({ type: 'session_event', sessionId: session.id, event })}\n`)
    }
  })
  try {
    ctx.goals.create(agent, {
      objective: 'Materialize one Controller-owned Prompt Candidate and collect Screen plus Selection evidence.',
    })
    const attached = await ctx.commands.execute(
      agent,
      '/prompt-optimizer attach segmentation-v1',
      new AbortController().signal,
    )
    if (attached?.result.kind !== 'success') {
      throw new Error(`${NAME}: failed to attach Controller Lease: ${attached?.result.text ?? 'command unavailable'}`)
    }
    const result = await runFixtureTurn(ctx, { task: taskParts.join(' ') })
    process.stdout.write(`${JSON.stringify(result)}\n`)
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
