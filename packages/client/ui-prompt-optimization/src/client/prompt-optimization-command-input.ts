import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-runtime/client'
import type { CommandId } from '@deepseek-ai/dsh-commands/brand'
import type {} from '@deepseek-ai/dsh-commands/types'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'

/** Human-entered Prompt Optimization command projected independently of model messages. */
export interface PromptOptimizationCommandInputData {
  readonly commandId: CommandId
  readonly text: string
  readonly time: number
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ChatNodeDataMap {
    /** Human-entered `/prompt-optimizer` command input. */
    'prompt-optimization-command-input': PromptOptimizationCommandInputData
  }
}

interface PromptOptimizationCommandInputState extends PromptOptimizationCommandInputData {
  readonly seq: number
}

/**
 * Derive the visible command line from its structured durable run.
 * @param event - `/prompt-optimizer` command run.
 * @returns command text with trailing parser whitespace removed.
 */
export function promptOptimizationCommandText(event: SessionEvent<'command/run'>): string {
  return `/${event.data.name}${(event.data.args ?? '').trimEnd()}`
}

/** Prompt Optimization command input projection; the generic command Definition retains the result row. */
export const promptOptimizationCommandInputDefinition:
ConversationNodeDefinition<PromptOptimizationCommandInputState> = {
  kind: 'prompt-optimization-command-input',
  target: 'chat',
  match: event => event.type === 'command/run' && event.data.name === 'prompt-optimizer'
    ? { id: String(event.data.commandId), role: 'start' }
    : null,
  start: (_context, match) => {
    if (match.event.type !== 'command/run') {
      throw new Error('prompt-optimization-command-input start requires command/run')
    }
    return {
      commandId: match.event.data.commandId,
      seq: match.event.seq,
      time: match.event.time,
      text: promptOptimizationCommandText(match.event),
    }
  },
  update: context => context.state,
  buildViewNode: (context) => {
    if (context.state === undefined) return null
    return {
      key: context.key,
      kind: 'prompt-optimization-command-input',
      id: context.id,
      target: 'chat',
      anchorSeq: context.state.seq - 0.1,
      location: context.start?.location ?? { kind: 'unresolved' },
      visibility: 'visible',
      data: {
        commandId: context.state.commandId,
        text: context.state.text,
        time: context.state.time,
      },
    }
  },
}
