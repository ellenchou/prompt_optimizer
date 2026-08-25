// @vitest-environment jsdom
import { cleanup, render, within } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import type {
  ChatConversationViewNode, ChatSnapshot, ConversationEventInput,
  ConversationNodeDefinition, ConversationViewDefinition,
} from '@deepseek-ai/dsh-client-runtime/client'
import { ConversationNodeAssembler } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { commandDefinition } from '@deepseek-ai/dsh-client-ui-conversation/src/client/conversation-nodes/command.ts'
import { chatViewDefinition } from '@deepseek-ai/dsh-client-ui-conversation/src/client/conversation-nodes/chat-snapshot-builder.ts'
import { PromptOptimizationCommandInputView } from '../src/client/PromptOptimizationCommandInputView.tsx'
import {
  promptOptimizationCommandInputDefinition, promptOptimizationCommandText,
} from '../src/client/prompt-optimization-command-input.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

class TestEventDefinitions {
  entries(): readonly ConversationNodeDefinition[] {
    return [commandDefinition, promptOptimizationCommandInputDefinition]
  }

  fallbackEntry(): undefined {
    return undefined
  }
}

class TestViewDefinitions {
  entries(): readonly ConversationViewDefinition[] {
    return [chatViewDefinition]
  }
}

function entry(seq: number, type: string, data: unknown): ConversationEventInput {
  return {
    event: { seq, time: 1_700_000_000_000 + seq, type, data } as ConversationEventInput['event'],
    view: undefined,
  }
}

function snapshot(entries: readonly ConversationEventInput[], hasMore = false): ChatSnapshot {
  const assembler = new ConversationNodeAssembler(new TestEventDefinitions(), new TestViewDefinitions())
  assembler.replaceWindow(entries, hasMore)
  assembler.flush()
  const value = assembler.snapshot('chat') as ChatSnapshot | undefined
  if (value === undefined) throw new Error('chat view was not registered')
  return value
}

function node(value: ChatSnapshot, kind: string): ChatConversationViewNode | undefined {
  return value.nodes.values().find(candidate => candidate.kind === kind)
}

describe('Prompt Optimization command input projection', () => {
  it('places a separate input bubble before the generic result and restores it on replay', () => {
    const run = entry(1, 'command/run', {
      commandId: 'command-prompt-optimizer', name: 'prompt-optimizer',
      args: ' attach segmentation-v1 ', source: { kind: 'user' },
    })
    const done = entry(2, 'command/done', {
      commandId: 'command-prompt-optimizer', kind: 'success', text: 'attached',
    })
    const value = snapshot([run, done])

    expect(value.order.map(key => value.nodes.get(key)?.kind)).toEqual([
      'prompt-optimization-command-input',
      'command',
    ])
    expect(node(value, 'prompt-optimization-command-input')).toMatchObject({
      anchorSeq: 0.9,
      data: {
        commandId: 'command-prompt-optimizer',
        text: '/prompt-optimizer attach segmentation-v1',
      },
    })
    expect(node(value, 'command')?.data).toMatchObject({
      name: 'prompt-optimizer', args: ' attach segmentation-v1 ',
      outcome: { kind: 'success', text: 'attached' },
    })

    const doneOnly = snapshot([done], true)
    expect(node(doneOnly, 'prompt-optimization-command-input')).toBeUndefined()
  })

  it('ignores other commands and preserves internal multiline arguments', () => {
    const goal = entry(1, 'command/run', {
      commandId: 'command-goal', name: 'goal', args: '', source: { kind: 'user' },
    })
    const promptOptimizer = entry(2, 'command/run', {
      commandId: 'command-prompt-optimizer', name: 'prompt-optimizer',
      args: '\nstatus\nsegmentation-v1 \n', source: { kind: 'user' },
    })

    expect(promptOptimizationCommandInputDefinition.match(goal.event)).toBeNull()
    expect(promptOptimizationCommandText(promptOptimizer.event as SessionEvent<'command/run'>))
      .toBe('/prompt-optimizer\nstatus\nsegmentation-v1')
  })

  it('covers the Definition fallback paths without inventing missing state', () => {
    const run = entry(3, 'command/run', {
      commandId: 'command-prompt-optimizer', name: 'prompt-optimizer', source: { kind: 'user' },
    })
    const match = { ...run, role: 'start' as const, location: { kind: 'session' as const } }
    const state = promptOptimizationCommandInputDefinition.start({} as never, match, {} as never)

    expect(state.text).toBe('/prompt-optimizer')
    expect(promptOptimizationCommandInputDefinition.update({ state } as never, match)).toBe(state)
    expect(promptOptimizationCommandInputDefinition.buildViewNode!({ state: undefined } as never)).toBeNull()
    expect(promptOptimizationCommandInputDefinition.buildViewNode!({
      key: 'prompt-optimization-command-input', id: 'command-prompt-optimizer', state, start: undefined,
    } as never)).toMatchObject({ location: { kind: 'unresolved' } })

    const done = entry(4, 'command/done', { commandId: 'command-prompt-optimizer', kind: 'success' })
    expect(() => promptOptimizationCommandInputDefinition.start({} as never, {
      ...done, role: 'start', location: { kind: 'session' },
    } as never, {} as never)).toThrow('prompt-optimization-command-input start requires command/run')
  })

  it('renders a right-aligned command bubble without action controls', () => {
    const props = {
      node: {
        key: 'prompt-optimization-command-input:one',
        data: {
          commandId: 'command-prompt-optimizer',
          text: '/prompt-optimizer status segmentation-v1',
          time: 1_700_000_000_000,
        },
      },
      t: makeTranslate(zh),
    } as unknown as Parameters<typeof PromptOptimizationCommandInputView>[0]
    const view = render(<PromptOptimizationCommandInputView {...props} />)
    const bubble = view.getByRole('group', { name: 'Prompt 自优化命令输入' })

    expect(bubble.textContent).toBe('/prompt-optimizer status segmentation-v1')
    expect(within(bubble).queryByRole('button')).toBeNull()
  })
})
