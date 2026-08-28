import { IconEnhanceOutline16 } from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import { PromptOptimizationToolRow } from './PromptOptimizationObserveRow.tsx'
import { experimentToolView } from './tool-model.ts'
import css from './PromptOptimizationHypothesisRow.module.css'

type ExperimentRowProps = ToolCallViewProps & PropsLocale<'promptOptimization'>

function list(values: readonly string[], empty: string): string {
  return values.length === 0 ? empty : values.join(', ')
}

/** Render one Candidate or Evaluation action while leaving raw Tool arguments to the shared inspector. */
export function PromptOptimizationExperimentRow({ block, inspect, t }: ExperimentRowProps) {
  const model = experimentToolView(block)
  const operation = model.operation ?? 'unknown'
  const identity = model.evaluationRunId ?? model.candidateId ?? model.episodeId ?? model.hypothesisId ?? model.studyId
  const transition = model.previousRevision === undefined || model.newRevision === undefined
    ? t('status.unknown')
    : `r${model.previousRevision} → r${model.newRevision}`
  const summary = model.state === 'running'
    ? `${operation} ${identity}${model.expectedRevision === undefined ? '' : ` · r${model.expectedRevision}`} · ${t('status.running')}`
    : model.state === 'error' || model.state === 'stopped'
      ? `${operation} ${identity} · ${model.errorCode ?? t('status.failed')}`
      : model.malformed
        ? `${operation} ${identity} · ${t('status.unknown')}`
        : `${identity} · ${transition}`

  return (
    <PromptOptimizationToolRow
      state={model.state}
      icon={<IconEnhanceOutline16 size={14} />}
      title={t(model.operation === 'open_episode'
        ? 'experiment.title.openEpisode'
        : model.operation === 'materialize_candidate'
          ? 'experiment.title.materialize'
          : model.operation === 'screen_candidate'
            ? 'experiment.title.screen'
            : model.operation === 'select_candidates'
              ? 'experiment.title.shortlist'
              : model.operation === 'evaluate_candidate'
                ? 'experiment.title.selection'
                : model.operation === 'select_finalist'
                  ? 'experiment.title.finalist'
                  : model.operation === 'evaluate_finalist'
                    ? 'experiment.title.development'
                    : model.operation === 'request_gate'
                      ? 'experiment.title.gate'
                      : model.operation === 'recover'
                        ? 'experiment.title.recover'
                        : 'experiment.title.unknown')}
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
        {model.hypothesisId !== undefined && <><dt className={css.label}>{t('field.hypothesis')}</dt><dd className={css.value}>{model.hypothesisId}</dd></>}
        {model.episodeId !== undefined && <><dt className={css.label}>{t('field.episode')}</dt><dd className={css.value}>{model.episodeId}</dd></>}
        {model.candidateLimit !== undefined && <><dt className={css.label}>{t('field.candidateLimit')}</dt><dd className={css.value}>{model.candidateLimit}</dd></>}
        {model.candidateCount !== undefined && <><dt className={css.label}>{t('field.candidateCount')}</dt><dd className={css.value}>{model.candidateCount}</dd></>}
        {model.candidateId !== undefined && <><dt className={css.label}>{t('field.candidate')}</dt><dd className={css.value}>{model.candidateId}</dd></>}
        {model.candidateOrdinal !== undefined && <><dt className={css.label}>{t('field.candidateOrdinal')}</dt><dd className={css.value}>{model.candidateOrdinal}</dd></>}
        {model.selectedCandidateIds.length > 0 && <><dt className={css.label}>{t('field.selectedCandidates')}</dt><dd className={css.value}>{list(model.selectedCandidateIds, t('empty.none'))}</dd></>}
        {model.finalistCandidateId !== undefined && <><dt className={css.label}>{t('field.finalist')}</dt><dd className={css.value}>{model.finalistCandidateId}</dd></>}
        {model.reportRef !== undefined && <><dt className={css.label}>{t('field.report')}</dt><dd className={css.value}>{model.reportRef} · {model.reportHash}</dd></>}
        {model.evaluationRunId !== undefined && <><dt className={css.label}>{t('field.evaluation')}</dt><dd className={css.value}>{model.evaluationRunId}</dd></>}
        {model.evaluationScope !== undefined && <><dt className={css.label}>{t('field.scope')}</dt><dd className={css.value}>{model.evaluationScope}</dd></>}
        {model.evaluationProfile !== undefined && <><dt className={css.label}>{t('field.profile')}</dt><dd className={css.value}>{model.evaluationProfile}</dd></>}
        {model.attempt !== undefined && <><dt className={css.label}>{t('field.attempt')}</dt><dd className={css.value}>{model.attempt}</dd></>}
        {model.jobId !== undefined && <><dt className={css.label}>{t('field.job')}</dt><dd className={css.value}>{model.jobId}</dd></>}
        {model.resultingStatus !== undefined && <><dt className={css.label}>{t('field.resultStatus')}</dt><dd className={css.value}>{model.resultingStatus}</dd></>}
        {model.generation !== undefined && <><dt className={css.label}>{t('field.candidateGeneration')}</dt><dd className={css.value}>{model.generation}</dd></>}
        <dt className={css.label}>{t('field.parents')}</dt><dd className={css.value}>{list(model.parentCandidateIds, t('empty.none'))}</dd>
        <dt className={css.label}>{t('field.evidence')}</dt><dd className={css.value}>{list(model.evidenceRefs, t('empty.none'))}</dd>
        {model.rationale !== undefined && <><dt className={css.label}>{t('field.rationale')}</dt><dd className={css.value}>{model.rationale}</dd></>}
        {model.promptArtifactRef !== undefined && <><dt className={css.label}>{t('field.artifact')}</dt><dd className={css.value}>{model.promptArtifactRef}</dd></>}
        {model.promptHash !== undefined && <><dt className={css.label}>{t('field.hash')}</dt><dd className={css.value}>{model.promptHash}</dd></>}
        {model.budgetName !== undefined && model.budgetRemaining !== undefined && (
          <>
            <dt className={css.label}>{t('field.budget')}</dt>
            <dd className={css.value}>
              {model.budgetName}
              {model.budgetCommitted === undefined ? '' : ` · ${t('field.committed')} ${model.budgetCommitted}`}
              {model.budgetReserved === undefined ? '' : ` · ${t('field.reserved')} ${model.budgetReserved}`}
              {' · '}{t('field.remaining')} {model.budgetRemaining}
            </dd>
          </>
        )}
        {model.budgets.length > 0 && (
          <>
            <dt className={css.label}>{t('field.budget')}</dt>
            <dd className={css.value}>
              {model.budgets.map(budget => (
                <div key={budget.name}>
                  {budget.name} · {t('field.reserved')} {budget.reserved} · {t('field.remaining')} {budget.remaining}
                </div>
              ))}
            </dd>
          </>
        )}
        {([
          ['screen', model.screen, 'field.screenManifest', 'field.screenSize'],
          ['selection', model.selection, 'field.selectionManifest', 'field.selectionSize'],
          ['development', model.development, 'field.devManifest', 'field.devSize'],
        ] as const).map(([kind, evaluation, manifestLabel, sizeLabel]) => evaluation === undefined ? null : (
          <div key={kind}>
            <dt className={css.label}>{t('field.checkpoint')}</dt><dd className={css.value}>{evaluation.checkpointHash}</dd>
            <dt className={css.label}>{t(manifestLabel)}</dt><dd className={css.value}>{evaluation.manifestHash}</dd>
            <dt className={css.label}>{t(sizeLabel)}</dt><dd className={css.value}>{evaluation.sampleCount} × {evaluation.repeatCount}</dd>
            <dt className={css.label}>{t('field.evaluator')}</dt><dd className={css.value}>{evaluation.evaluatorProvider} / {evaluation.evaluatorModel}</dd>
          </div>
        ))}
        {model.protected !== undefined && (
          <>
            <dt className={css.label}>{t('field.protectedSize')}</dt><dd className={css.value}>{model.protected.sampleCount} × {model.protected.repeatCount}</dd>
            <dt className={css.label}>{t('field.evaluator')}</dt><dd className={css.value}>{model.protected.evaluatorProvider} / {model.protected.evaluatorModel}</dd>
          </>
        )}
        {model.previousRevision !== undefined && model.newRevision !== undefined && (
          <><dt className={css.label}>{t('field.transition')}</dt><dd className={css.value}>{model.previousRevision} → {model.newRevision}</dd></>
        )}
      </dl>
      {model.operation === 'materialize_candidate' && <div>{t('candidate.promptPrivate')}</div>}
      {(model.operation === 'screen_candidate' || model.operation === 'evaluate_candidate' || model.operation === 'evaluate_finalist' || model.operation === 'request_gate' || model.operation === 'recover') && <div>{t('evaluation.aggregateOnly')}</div>}
    </PromptOptimizationToolRow>
  )
}
