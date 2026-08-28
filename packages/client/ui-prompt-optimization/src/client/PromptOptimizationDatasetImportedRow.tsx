import { IconDataOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import { PromptOptimizationToolRow } from './PromptOptimizationObserveRow.tsx'
import css from './PromptOptimizationObserveRow.module.css'

/** Render the redacted durable record of a completed four-split dataset import. */
export function PromptOptimizationDatasetImportedRow({
  node, t,
}: PropsRuntime<'conversation.chat.node', 'prompt-optimization-dataset-imported'> & PropsLocale<'promptOptimization'>) {
  const { studyId, revision, workspaceId, sampleCounts, actionId } = node.data
  return (
    <PromptOptimizationToolRow
      state="ok"
      icon={<IconDataOutline16 size={14} />}
      title={t('dataset.imported.title')}
      summary={`${studyId} · r${revision} · ${t('dataset.imported.summary')}`}
      t={t}
    >
      <dl className={css.fields}>
        <dt className={css.label}>{t('field.study')}</dt><dd className={css.value}>{studyId}</dd>
        <dt className={css.label}>{t('field.revision')}</dt><dd className={css.value}>{revision}</dd>
        <dt className={css.label}>Workspace</dt><dd className={css.value}>{workspaceId}</dd>
        <dt className={css.label}>{t('dataset.split.optTrain')}</dt><dd className={css.value}>{sampleCounts.opt_train}</dd>
        <dt className={css.label}>{t('dataset.split.optVal')}</dt><dd className={css.value}>{sampleCounts.opt_val}</dd>
        <dt className={css.label}>{t('dataset.split.dev')}</dt><dd className={css.value}>{sampleCounts.dev}</dd>
        <dt className={css.label}>{t('dataset.split.protected')}</dt><dd className={css.value}>{sampleCounts.protected}</dd>
        <dt className={css.label}>Action</dt><dd className={css.value}>{actionId}</dd>
      </dl>
    </PromptOptimizationToolRow>
  )
}
