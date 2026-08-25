// @vitest-environment jsdom
/** Browser registration, locale ownership, HMR disposal, and inert node half. */
import { Context } from '@deepseek-ai/cordis'
import { describe, expect, it } from 'vitest'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import {
  ConversationEventRegistry, SlotRegistry,
} from '@deepseek-ai/dsh-client-runtime/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply, inject } from '../src/client/index.ts'
import { en, NS, zh } from '../src/client/locales.ts'
import { PromptOptimizationExperimentRow } from '../src/client/PromptOptimizationExperimentRow.tsx'
import { PromptOptimizationObserveRow } from '../src/client/PromptOptimizationObserveRow.tsx'
import { PromptOptimizationHypothesisRow } from '../src/client/PromptOptimizationHypothesisRow.tsx'
import { PromptOptimizationCommandInputView } from '../src/client/PromptOptimizationCommandInputView.tsx'
import { apply as applyNode } from '../src/index.ts'
import * as invariant from '../src/invariant.ts'

async function bench() {
  const ctx = new Context()
  await ctx.plugin(SlotRegistry).await()
  const events = new ConversationEventRegistry(ctx)
  ctx.slots.register({
    name: 'root',
    children: {
      'tool.call.toolview': { kind: 'keyed', scope: 'session' },
      'conversation.chat.node': { kind: 'keyed', scope: 'session' },
    },
  } as never, () => null)
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  return { ctx, events, locale, fiber }
}

describe('ui-prompt-optimization browser plugin', () => {
  it('declares its browser dependencies', () => {
    expect(inject).toEqual(['conversationEvents', 'slots', 'locale'])
  })

  it('registers all keyed Tool rows, the command Node, and bilingual copy', async () => {
    const b = await bench()
    const toolEntries = b.ctx.slots.entries('tool.call.toolview')
    expect(toolEntries.map(entry => entry.options.key)).toEqual([
      'prompt_optimization_observe',
      'prompt_optimization_hypothesis',
      'prompt_optimization_experiment',
      'prompt_optimization_recover',
    ])
    expect(toolEntries.map(entry => entry.component)).toEqual([
      PromptOptimizationObserveRow,
      PromptOptimizationHypothesisRow,
      PromptOptimizationExperimentRow,
      PromptOptimizationExperimentRow,
    ])
    expect(toolEntries.every(entry => entry.locale === NS)).toBe(true)

    const commandEntry = b.ctx.slots.entries('conversation.chat.node')[0]
    expect(commandEntry?.options).toMatchObject({ key: 'prompt-optimization-command-input' })
    expect(commandEntry?.component).toBe(PromptOptimizationCommandInputView)
    expect(commandEntry?.locale).toBe(NS)
    expect(b.events.entries().map(entry => entry.kind)).toEqual(['prompt-optimization-command-input'])

    const t = b.locale.bind(NS)
    b.locale.setLocale('zh')
    expect(t('observe.title')).toBe(zh['observe.title'])
    b.locale.setLocale('en')
    expect(t('observe.title')).toBe(en['observe.title'])
    await b.fiber.dispose()
  })

  it('withdraws every contribution with the plugin fiber', async () => {
    const b = await bench()
    const t = b.locale.bind(NS)
    await b.fiber.dispose()

    expect(b.ctx.slots.entries('tool.call.toolview')).toHaveLength(0)
    expect(b.ctx.slots.entries('conversation.chat.node')).toHaveLength(0)
    expect(b.events.entries()).toHaveLength(0)
    expect(t('observe.title')).toBe('observe.title')
  })

  it('keeps both dictionaries key-identical', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})

describe('ui-prompt-optimization node and invariant halves', () => {
  it('keeps the node half inert', () => {
    expect(applyNode).not.toThrow()
  })

  it('registers the package-owned no-op invariant installer', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry, { enabled: true })
    const fiber = ctx.plugin(invariant)
    await fiber.await()

    expect(invariant.name).toBe('client-ui-prompt-optimization-invariant')
    expect(invariant.inject).toEqual(['invariants'])
    await fiber.dispose()
  })
})
