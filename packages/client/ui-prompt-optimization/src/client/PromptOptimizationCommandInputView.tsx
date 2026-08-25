import { memo } from 'react'
import { MessageText } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { PromptOptimizationCommandInputData } from './prompt-optimization-command-input.ts'
import css from './PromptOptimizationCommandInputView.module.css'

type PromptOptimizationCommandInputViewProps =
  PropsRuntime<'conversation.chat.node', 'prompt-optimization-command-input'>
  & PropsLocale<'promptOptimization'>

/** Right-aligned Prompt Optimization command input without ordinary message actions. */
export const PromptOptimizationCommandInputView = memo(function PromptOptimizationCommandInputView({
  node, t,
}: PromptOptimizationCommandInputViewProps) {
  const data: PromptOptimizationCommandInputData = node.data
  return (
    <div
      className={css.row}
      data-prompt-optimization-command-input=""
      role="group"
      aria-label={t('commandInput.aria')}
    >
      <div className={css.stack}>
        <div className={css.bubble}>
          <MessageText text={data.text} />
        </div>
      </div>
    </div>
  )
})
