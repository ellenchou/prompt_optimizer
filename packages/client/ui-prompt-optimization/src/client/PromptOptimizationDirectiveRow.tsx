import { IconEnhanceOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { PromptOptimizationToolRow } from './PromptOptimizationObserveRow.tsx'
import { directiveToolView } from './tool-model.ts'
import css from './PromptOptimizationHypothesisRow.module.css'

type DirectiveRowProps = ToolCallViewProps & PropsLocale<'promptOptimization'>

function list(values: readonly string[], empty: string): string {
  return values.length === 0 ? empty : values.join(', ')
}

/** Render one atomic continuation decision without implying that its next action already ran. */
export function PromptOptimizationDirectiveRow({ block, inspect, t }: DirectiveRowProps) {
  const model = directiveToolView(block)
  const operation = model.operation ?? 'unknown'
  const transition = model.previousRevision === undefined || model.newRevision === undefined
    ? t('status.unknown')
    : `r${model.previousRevision} → r${model.newRevision}`
  const summary = model.state === 'running'
    ? `${operation} ${model.episodeId ?? model.studyId} · ${t('status.running')}`
    : model.state === 'error' || model.state === 'stopped'
      ? `${operation} ${model.episodeId ?? model.studyId} · ${model.errorCode ?? t('status.failed')}`
      : model.malformed
        ? `${operation} ${model.studyId} · ${t('status.unknown')}`
        : `${operation} · ${transition}`
  return (
    <PromptOptimizationToolRow
      state={model.state}
      icon={<IconEnhanceOutline16 size={14} />}
      title={t('directive.title')}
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
        {model.directiveId !== undefined && <><dt className={css.label}>{t('field.directive')}</dt><dd className={css.value}>{model.directiveId}</dd></>}
        {model.episodeId !== undefined && <><dt className={css.label}>{t('field.episode')}</dt><dd className={css.value}>{model.episodeId}</dd></>}
        {model.hypothesisId !== undefined && <><dt className={css.label}>{t('field.hypothesis')}</dt><dd className={css.value}>{model.hypothesisId}</dd></>}
        <dt className={css.label}>{t('field.targets')}</dt><dd className={css.value}>{list(model.targetClusterIds, t('empty.none'))}</dd>
        <dt className={css.label}>{t('field.evidence')}</dt><dd className={css.value}>{list(model.evidenceRefs, t('empty.none'))}</dd>
        {model.nextAction !== undefined && <><dt className={css.label}>{t('field.nextAction')}</dt><dd className={css.value}>{model.nextAction}</dd></>}
        {model.studyState !== undefined && <><dt className={css.label}>{t('field.state')}</dt><dd className={css.value}>{model.studyState}</dd></>}
        {model.rationale !== undefined && <><dt className={css.label}>{t('field.rationale')}</dt><dd className={css.value}>{model.rationale}</dd></>}
        {model.previousRevision !== undefined && model.newRevision !== undefined && (
          <><dt className={css.label}>{t('field.transition')}</dt><dd className={css.value}>{model.previousRevision} → {model.newRevision}</dd></>
        )}
      </dl>
      <div>{t('directive.atomic')}</div>
    </PromptOptimizationToolRow>
  )
}
