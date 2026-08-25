import { IconSparkle16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { PromptOptimizationToolRow } from './PromptOptimizationObserveRow.tsx'
import { hypothesisToolView } from './tool-model.ts'
import type { PromptOptimizationKey } from './locales.ts'
import css from './PromptOptimizationHypothesisRow.module.css'

type HypothesisRowProps = ToolCallViewProps & PropsLocale<'promptOptimization'>

function titleKey(operation: ReturnType<typeof hypothesisToolView>['operation']): PromptOptimizationKey {
  return operation === undefined ? 'hypothesis.title.unknown' : `hypothesis.title.${operation}`
}

function list(values: readonly string[], empty: string): string {
  return values.length === 0 ? empty : values.join(', ')
}

/** Render one revision-fenced Hypothesis Ledger mutation from the durable Tool slice. */
export function PromptOptimizationHypothesisRow({ block, inspect, t }: HypothesisRowProps) {
  const model = hypothesisToolView(block)
  const operation = model.operation ?? 'unknown'
  const transition = model.previousRevision === undefined || model.newRevision === undefined
    ? t('status.unknown')
    : `r${model.previousRevision} → r${model.newRevision}`
  const summary = model.state === 'running'
    ? `${operation} ${model.hypothesisId}${model.expectedRevision === undefined ? '' : ` · r${model.expectedRevision}`} · ${t('status.running')}`
    : model.state === 'error' || model.state === 'stopped'
      ? `${operation} ${model.hypothesisId} · ${model.errorCode ?? t('status.failed')}`
      : model.malformed
        ? `${operation} ${model.hypothesisId} · ${t('status.unknown')}`
        : `${operation} ${model.hypothesisId} · ${transition}`

  return (
    <PromptOptimizationToolRow
      state={model.state}
      icon={<IconSparkle16 size={14} />}
      title={t(titleKey(model.operation))}
      summary={summary}
      inspect={inspect}
      t={t}
    >
      {(model.state === 'error' || model.state === 'stopped') && (
        <div className={css.error}>
          {model.errorCode !== undefined && <div>{t('field.errorCode')}: {model.errorCode}</div>}
          {model.errorText !== undefined && <div>{t('field.error')}: {model.errorText}</div>}
        </div>
      )}
      {model.malformed && <div className={css.error}>{t('status.unknown')}</div>}
      <dl className={css.fields}>
        <dt className={css.label}>{t('field.study')}</dt><dd className={css.value}>{model.studyId}</dd>
        <dt className={css.label}>{t('field.operation')}</dt><dd className={css.value}>{operation}</dd>
        <dt className={css.label}>{t('field.hypothesis')}</dt><dd className={css.value}>{model.hypothesisId}</dd>
        {model.statement !== undefined && <><dt className={css.label}>{t('field.statement')}</dt><dd className={css.value}>{model.statement}</dd></>}
        {model.falsificationCondition !== undefined && <><dt className={css.label}>{t('field.falsification')}</dt><dd className={css.value}>{model.falsificationCondition}</dd></>}
        <dt className={css.label}>{t('field.targets')}</dt><dd className={css.value}>{list(model.targetClusterIds, t('empty.none'))}</dd>
        <dt className={css.label}>{t('field.evidence')}</dt><dd className={css.value}>{list(model.evidenceRefs, t('empty.none'))}</dd>
        {model.rationale !== undefined && <><dt className={css.label}>{t('field.rationale')}</dt><dd className={css.value}>{model.rationale}</dd></>}
        {model.resultingStatus !== undefined && <><dt className={css.label}>{t('field.resultStatus')}</dt><dd className={css.value}>{model.resultingStatus}</dd></>}
        {model.previousRevision !== undefined && model.newRevision !== undefined && (
          <><dt className={css.label}>{t('field.transition')}</dt><dd className={css.value}>{model.previousRevision} → {model.newRevision}</dd></>
        )}
      </dl>
    </PromptOptimizationToolRow>
  )
}
