/** Browser plugin for durable Prompt Optimization Tool and command presentation. */
import type { ClientContext } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import { PromptOptimizationCommandInputView } from './PromptOptimizationCommandInputView.tsx'
import { PromptOptimizationExperimentRow } from './PromptOptimizationExperimentRow.tsx'
import { PromptOptimizationHypothesisRow } from './PromptOptimizationHypothesisRow.tsx'
import { PromptOptimizationObserveRow } from './PromptOptimizationObserveRow.tsx'
import { en, NS, type PromptOptimizationKey, zh } from './locales.ts'
import { promptOptimizationCommandInputDefinition } from './prompt-optimization-command-input.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Prompt Optimization Tool and command presentation copy. */
    promptOptimization: PromptOptimizationKey
  }
}

/** Required services for locale, Conversation Definition, and existing keyed render seats. */
export const inject = ['conversationEvents', 'slots', 'locale']

/** Register Prompt Optimization dictionaries and durable presentation contributions. */
export function apply(ctx: ClientContext): void {
  ctx.conversationEvents.register(promptOptimizationCommandInputDefinition)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-prompt-optimization: dictionaries')

  ctx.slots.inject('tool.call.toolview', () => function* registerToolViews() {
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_observe',
      locale: NS,
    }, PromptOptimizationObserveRow)
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_hypothesis',
      locale: NS,
    }, PromptOptimizationHypothesisRow)
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_experiment',
      locale: NS,
    }, PromptOptimizationExperimentRow)
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_recover',
      locale: NS,
    }, PromptOptimizationExperimentRow)
  }())

  ctx.slots.inject('conversation.chat.node', () => ctx.slots.register({
    name: 'conversation.chat.node',
    key: 'prompt-optimization-command-input',
    locale: NS,
  }, PromptOptimizationCommandInputView))
}
