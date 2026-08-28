import { describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import { CallId } from '@deepseek-ai/dsh-llm'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import * as GatePolicy from '@deepseek-ai/dsh-prompt-optimization-gate-policy'

const signal = new AbortController().signal

async function setup() {
  const ctx = new Context()
  await ctx.plugin(SystemPrompt)
  await ctx.plugin(ToolRuntime)
  let gateExecutions = 0
  let ordinaryExecutions = 0
  ctx.tools.register(defineContentToolFixture({
    name: 'prompt_optimization_request_gate',
    description: 'gate',
    parameters: {},
    async execute() {
      gateExecutions += 1
      return [{ type: 'text', text: 'gate started' }]
    },
  }))
  ctx.tools.register(defineContentToolFixture({
    name: 'ordinary_tool',
    description: 'ordinary',
    parameters: {},
    async execute() {
      ordinaryExecutions += 1
      return [{ type: 'text', text: 'ordinary ran' }]
    },
  }))
  const fiber = await ctx.plugin(GatePolicy)
  return {
    ctx,
    fiber,
    gateExecutions: () => gateExecutions,
    ordinaryExecutions: () => ordinaryExecutions,
  }
}

describe('Prompt Optimization Gate approval policy', () => {
  it('requires approval before the protected Gate tool body can run', async () => {
    const harness = await setup()
    const result = await harness.ctx.tools.execute({
      signal,
      callId: CallId('gate-denied'),
      name: 'prompt_optimization_request_gate',
      arguments: {},
    })
    expect(result).toMatchObject({ isError: true })
    expect(result.content).toEqual([{
      type: 'text',
      text: 'Error: Protected Prompt Optimization evaluation may consume model and Gate budgets and may promote the sole finalist.',
    }])
    expect(harness.gateExecutions()).toBe(0)
  })

  it('delegates unrelated tools and removes the decision on disposal', async () => {
    const harness = await setup()
    const ordinary = await harness.ctx.tools.execute({
      signal,
      callId: CallId('ordinary'),
      name: 'ordinary_tool',
      arguments: {},
    })
    expect(ordinary.isError).toBe(false)
    expect(harness.ordinaryExecutions()).toBe(1)

    await harness.fiber.dispose()
    const gate = await harness.ctx.tools.execute({
      signal,
      callId: CallId('gate-after-dispose'),
      name: 'prompt_optimization_request_gate',
      arguments: {},
    })
    expect(gate.isError).toBe(false)
    expect(harness.gateExecutions()).toBe(1)
  })
})
