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
        <div className={css.sectionTitle}>{t('field.episodes')}</div>
        <ul className={css.list}>{model.episodes.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.episodes.map(episode => (
            <li key={episode.id} className={css.item}>
              {episode.id} · {episode.status} · {episode.hypothesisId}
              {' · '}{episode.candidateIds.length}/{episode.candidateLimit}
              {episode.selectedCandidateId === undefined ? '' : ` · ${t('field.finalist')} ${episode.selectedCandidateId}`}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.rankings')}</div>
        <ul className={css.list}>{model.rankings.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.rankings.map(ranking => (
            <li key={ranking.actionId} className={css.item}>
              {ranking.operation} · {ranking.status} · {ranking.episodeId}
              {' · '}{textList(ranking.selectedCandidateIds, t('empty.none'))}
              {ranking.finalistCandidateId === undefined ? '' : ` · ${t('field.finalist')} ${ranking.finalistCandidateId}`}
              {' · '}{ranking.reportRef}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.candidates')}</div>
        <ul className={css.list}>{model.candidates.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.candidates.map(candidate => (
            <li key={candidate.id} className={css.item}>
              {candidate.id} · {candidate.status} · {candidate.episodeId} #{candidate.candidateOrdinal}
              {' · '}{candidate.hypothesisId} · g{candidate.generation}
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
              {evaluation.screenManifestHash === undefined ? '' : ` · ${t('field.screenManifest')} ${evaluation.screenManifestHash}`}
              {evaluation.selectionManifestHash === undefined ? '' : ` · ${t('field.selectionManifest')} ${evaluation.selectionManifestHash}`}
              {evaluation.devManifestHash === undefined ? '' : ` · ${t('field.devManifest')} ${evaluation.devManifestHash}`}
              {' · '}{evaluation.budgets.map(budget => `${budget.name}: ${budget.committed} committed / ${budget.released} released / ${budget.reserved} reserved`).join(', ')}
              {evaluation.metrics.length === 0 ? '' : ` · ${evaluation.metrics.map(metric => `${metric.name}: ${metric.value}`).join(', ')}`}
              {evaluation.evidenceRef === undefined ? '' : ` · ${evaluation.evidenceRef}`}
              {evaluation.reasonCode === undefined ? '' : ` · ${evaluation.reasonCode}`}
              {evaluation.gateDecision === undefined ? '' : ` · ${t('field.gateDecision')} ${evaluation.gateDecision.decision}/${evaluation.gateDecision.reasonCode} · ${t('field.repeatCount')} ${evaluation.gateDecision.repeatCount} · ${t('field.promoted')} ${t(evaluation.gateDecision.promoted ? 'value.yes' : 'value.no')} · ${t('field.decisionHash')} ${evaluation.gateDecision.decisionHash}`}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.causalLedger')}</div>
        <ul className={css.list}>{model.causalLedger.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.causalLedger.map(entry => (
            <li key={entry.evaluationRunId} className={css.item}>
              {entry.candidateId} · {entry.hypothesisOutcome} · {entry.alignedSampleCount}
              {' · '}{Object.entries(entry.outcomeCounts).map(([name, count]) => `${name}: ${count}`).join(', ')}
              {entry.reflection === undefined ? '' : (
                ` · ${t('field.reflection')}: hard_validity ${entry.reflection.candidateHardValidityBps} bps`
                + `, parse_failures ${entry.reflection.parseFailureCount}`
                + `, combined_delta ${entry.reflection.overallDeltaCombinedScoreBps}/${entry.reflection.targetDeltaCombinedScoreBps}/${entry.reflection.guardDeltaCombinedScoreBps} bps`
                + (entry.reflection.prioritizedFailingClusters.length === 0
                  ? ''
                  : `, clusters ${entry.reflection.prioritizedFailingClusters.map(cluster => `${cluster.clusterId}:${cluster.unresolvedCount}`).join(', ')}`)
              )}
              {' · '}{entry.evidenceRef}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.finalistDecisions')}</div>
        <ul className={css.list}>{model.finalistDecisions.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.finalistDecisions.map(decision => (
            <li key={decision.evaluationRunId} className={css.item}>
              {decision.candidateId} · {decision.decision}/{decision.reasonCode}
              {' · '}{t('field.gateBand')} {decision.gateBand}
              {' · '}{textList(decision.reasonCodes, t('empty.none'))} · {decision.reportRef}
            </li>
          ))}</ul>
      </section>
      <section className={css.section}>
        <div className={css.sectionTitle}>{t('field.directives')}</div>
        <ul className={css.list}>{model.directives.length === 0
          ? <li className={css.muted}>{t('empty.none')}</li>
          : model.directives.map(directive => (
            <li key={directive.id} className={css.item}>
              {directive.operation} · {directive.episodeId} · {directive.hypothesisId}
              {' · '}{t('field.nextAction')} {directive.nextAction}
              {' · '}{textList(directive.targetClusterIds, t('empty.none'))}
            </li>
          ))}</ul>
      </section>
      {model.promotion !== undefined && (
        <section className={css.section}>
          <div className={css.sectionTitle}>{t('field.promotion')}</div>
          <div className={css.item}>
            {model.promotion.candidateId} · {model.promotion.evaluationRunId} · r{model.promotion.promotedRevision}
            {' · '}{model.promotion.artifactRef} · {model.promotion.promptHash}
            {' · '}{model.promotion.protectedDecisionHash}
          </div>
        </section>
      )}
      {model.certificate !== undefined && (
        <section className={css.section}>
          <div className={css.sectionTitle}>{t('field.completionCertificate')}</div>
          <dl className={css.fields}>
            <dt className={css.label}>{t('field.certificateId')}</dt><dd className={css.value}>{model.certificate.certificateId}</dd>
            <dt className={css.label}>{t('field.certificateHash')}</dt><dd className={css.value}>{model.certificate.certificateHash}</dd>
            <dt className={css.label}>{t('field.study')}</dt><dd className={css.value}>{model.certificate.studyId}</dd>
            <dt className={css.label}>{t('field.revision')}</dt><dd className={css.value}>{model.certificate.studyRevision}</dd>
            <dt className={css.label}>{t('field.outcome')}</dt><dd className={css.value}>{model.certificate.outcome}</dd>
            {model.certificate.outcome === 'promoted' ? (
              <>
                <dt className={css.label}>{t('field.candidate')}</dt><dd className={css.value}>{model.certificate.candidateId}</dd>
                <dt className={css.label}>{t('field.evaluation')}</dt><dd className={css.value}>{model.certificate.evaluationRunId}</dd>
                <dt className={css.label}>{t('field.metricsSummaryHash')}</dt><dd className={css.value}>{model.certificate.metricsSummaryHash}</dd>
                <dt className={css.label}>{t('field.decisionHash')}</dt><dd className={css.value}>{model.certificate.protectedDecisionHash}</dd>
              </>
            ) : (
              <>
                <dt className={css.label}>{t('field.directive')}</dt><dd className={css.value}>{model.certificate.directiveId}</dd>
                <dt className={css.label}>{t('field.episode')}</dt><dd className={css.value}>{model.certificate.episodeId}</dd>
                <dt className={css.label}>{t('field.hypothesis')}</dt><dd className={css.value}>{model.certificate.hypothesisId}</dd>
                <dt className={css.label}>{t('field.reasonCodes')}</dt><dd className={css.value}>{textList(model.certificate.reasonCodes, t('empty.none'))}</dd>
                <dt className={css.label}>{t('field.insufficientBudgets')}</dt><dd className={css.value}>{textList(model.certificate.insufficientBudgetNames, t('empty.none'))}</dd>
                <dt className={css.label}>{t('field.exhaustionSummaryHash')}</dt><dd className={css.value}>{model.certificate.exhaustionSummaryHash}</dd>
              </>
            )}
            <dt className={css.label}>{t('field.goal')}</dt><dd className={css.value}>{model.certificate.goalId}</dd>
            <dt className={css.label}>{t('field.goalObjectiveHash')}</dt><dd className={css.value}>{model.certificate.goalObjectiveHash}</dd>
            <dt className={css.label}>{t('field.budgetAuditHash')}</dt><dd className={css.value}>{model.certificate.budgetAuditHash}</dd>
            <dt className={css.label}>{t('field.artifactManifestHash')}</dt><dd className={css.value}>{model.certificate.artifactManifestHash}</dd>
          </dl>
        </section>
      )}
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
