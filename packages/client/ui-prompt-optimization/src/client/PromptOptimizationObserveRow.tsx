import { useState, type ReactNode } from 'react'
import {
  DisclosureRow, IconInspectOutline12, IconSearchOutline16, StateDot,
  type StateDotState,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale } from '@deepseek-ai/dsh-client-ui-slots'
import type { ToolCallViewProps } from '@deepseek-ai/dsh-client-ui-tool/client'
import {
  observationToolView, type PromptOptimizationToolState,
} from './tool-model.ts'
import css from './PromptOptimizationObserveRow.module.css'

type PromptOptimizationToolRowProps = PropsLocale<'promptOptimization'> & {
  readonly state: PromptOptimizationToolState
  readonly icon: ReactNode
  readonly title: string
  readonly summary: string
  readonly inspect?: (() => void) | undefined
  readonly children: ReactNode
}

function dotState(state: PromptOptimizationToolState): StateDotState | undefined {
  switch (state) {
    case 'running': return 'ongoing'
    case 'ok': return undefined
    case 'error': return 'error'
    case 'stopped': return 'warning'
    /* v8 ignore next -- PromptOptimizationToolState is closed. */
    default: return state satisfies never
  }
}

/** Shared Prompt Optimization disclosure chrome used by both domain tools. */
export function PromptOptimizationToolRow({
  state, icon, title, summary, inspect, children, t,
}: PromptOptimizationToolRowProps) {
  const [open, setOpen] = useState(false)
  const statusDot = dotState(state)
  return (
    <div className={css.root} data-prompt-optimization-row data-state={state}>
      <DisclosureRow
        icon={statusDot === undefined ? icon : <StateDot state={statusDot} />}
        title={title}
        open={open}
        expandable
        expandOnRowClick
        keepContentWhenOpen
        onToggle={() => { setOpen(value => !value) }}
        rowClassName={css.row}
        leadingClassName={css.leading}
        titleClassName={css.title}
        collapsedContent={(
          <>
            <span className={css.separator} aria-hidden />
            <span className={css.summary}>{summary}</span>
          </>
        )}
      >
        <div className={css.body}>
          {children}
          {inspect !== undefined && (
            <button type="button" className={css.inspectButton} onClick={inspect}>
              <IconInspectOutline12 />
              {t('action.inspect')}
            </button>
          )}
        </div>
      </DisclosureRow>
    </div>
  )
}

type ObserveRowProps = ToolCallViewProps & PropsLocale<'promptOptimization'>

function controllerLabel(
  status: ReturnType<typeof observationToolView>['controllerStatus'],
  t: ObserveRowProps['t'],
): string | undefined {
  return status === undefined ? undefined : t(`controller.${status}`)
}

function textList(values: readonly string[], empty: string): string {
  return values.length === 0 ? empty : values.join(', ')
}

/** Render one blind Prompt Optimization observation from the durable Tool slice. */
export function PromptOptimizationObserveRow({ block, inspect, t }: ObserveRowProps) {
  const model = observationToolView(block)
  const controller = controllerLabel(model.controllerStatus, t)
  const revision = model.revision ?? model.expectedRevision
  const success = model.revision === undefined || controller === undefined
    ? t('status.unknown')
    : `r${model.revision} · ${controller}`
  const summary = model.state === 'running'
    ? `${model.studyId}${revision === undefined ? '' : ` · r${revision}`} · ${t('status.running')}`
    : model.state === 'error' || model.state === 'stopped'
      ? `${model.studyId} · ${model.errorCode ?? t('status.failed')}`
      : model.malformed
        ? `${model.studyId} · ${t('status.unknown')}`
        : `${model.studyId} · ${success}`

  return (
    <PromptOptimizationToolRow
      state={model.state}
      icon={<IconSearchOutline16 size={14} />}
      title={t('observe.title')}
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
        {revision !== undefined && <><dt className={css.label}>{t('field.revision')}</dt><dd className={css.value}>{revision}</dd></>}
        {model.studyState !== undefined && <><dt className={css.label}>{t('field.state')}</dt><dd className={css.value}>{model.studyState}</dd></>}
        {model.objective !== undefined && <><dt className={css.label}>{t('field.objective')}</dt><dd className={css.value}>{model.objective}</dd></>}
        {model.promptHash !== undefined && <><dt className={css.label}>{t('field.prompt')}</dt><dd className={css.value}>{model.promptHash}</dd></>}
        {model.promptArtifactRef !== undefined && <><dt className={css.label}>{t('field.checkpointArtifact')}</dt><dd className={css.value}>{model.promptArtifactRef}</dd></>}
        {controller !== undefined && <><dt className={css.label}>{t('field.controller')}</dt><dd className={css.value}>{controller}</dd></>}
        {model.leaseGeneration !== undefined && <><dt className={css.label}>{t('field.generation')}</dt><dd className={css.value}>{model.leaseGeneration}</dd></>}
      </dl>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.metrics')}</div>
        <ul className={css.list}>{model.metrics.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.metrics.map(metric => <li key={metric.name} className={css.item}>{metric.name}: {metric.value}</li>)}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.clusters')}</div>
        <ul className={css.list}>{model.clusters.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.clusters.map(cluster => (
            <li key={cluster.id} className={css.item}>
              {cluster.id} · {cluster.label} · {cluster.count} · {cluster.rateBps} bps · {cluster.evidenceRef}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.hypotheses')}</div>
        <ul className={css.list}>{model.hypotheses.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.hypotheses.map(hypothesis => (
            <li key={hypothesis.id} className={css.item}>
              {hypothesis.id} · {hypothesis.status} · {hypothesis.statement} · {hypothesis.falsificationCondition}
              {' · '}{textList(hypothesis.targetClusterIds, t('empty.none'))}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.candidates')}</div>
        <ul className={css.list}>{model.candidates.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.candidates.map(candidate => (
            <li key={candidate.id} className={css.item}>
              {candidate.id} · {candidate.status} · {candidate.hypothesisId} · g{candidate.generation}
              {' · '}{textList(candidate.parentCandidateIds, t('empty.none'))}
              {' · '}{candidate.artifactRef} · {candidate.promptHash}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.evaluations')}</div>
        <ul className={css.list}>{model.evaluations.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.evaluations.map(evaluation => (
            <li key={evaluation.id} className={css.item}>
              {evaluation.id} · {evaluation.status} · {evaluation.candidateId} · {evaluation.scope}/{evaluation.profile}
              {' · '}{t('field.attempt')} {evaluation.attempt}
              {evaluation.selectionManifestHash === undefined ? '' : ` · ${t('field.selectionManifest')} ${evaluation.selectionManifestHash}`}
              {' · '}{evaluation.budgets.map(budget => `${budget.name}: ${budget.committed} committed / ${budget.released} released / ${budget.reserved} reserved`).join(', ')}
              {evaluation.metrics.length === 0 ? '' : ` · ${evaluation.metrics.map(metric => `${metric.name}: ${metric.value}`).join(', ')}`}
              {evaluation.evidenceRef === undefined ? '' : ` · ${evaluation.evidenceRef}`}
              {evaluation.reasonCode === undefined ? '' : ` · ${evaluation.reasonCode}`}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.budget')}</div>
        <ul className={css.list}>{model.budgets.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.budgets.map(counter => (
            <li key={counter.name} className={css.item}>
              {counter.name}: {counter.used}/{counter.hardLimit} · {t('field.reserved')} {counter.reserved} · {counter.remaining}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.actions')}</div>
        <ul className={css.list}>{model.actions.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.actions.map(action => (
            <li key={`${action.kind}:${action.mode}`} className={css.item}>
              {action.kind} · {action.mode} · {action.reason}
            </li>
          ))}</ul>
      </section>
      {model.protectionExcluded && <div className={css.protection}>{t('protection.excluded')}</div>}
    </PromptOptimizationToolRow>
  )
}
