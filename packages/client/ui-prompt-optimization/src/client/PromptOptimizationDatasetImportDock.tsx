import { useEffect, useSyncExternalStore } from 'react'
import {
  Button, IconCheckOutline16, IconCloseOutline16, IconDataOutline16, IconLoadingOutline16,
} from '@deepseek-ai/dsh-client-ui-primitives'
import type { PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots'
import type { DatasetSplit } from '@deepseek-ai/dsh-prompt-optimization/types'
import type { DatasetImportController } from './dataset-import-controller.ts'
import { DATASET_SPLITS } from './dataset-import-controller.ts'
import css from './PromptOptimizationDatasetImportDock.module.css'

/** Business callbacks injected into the dataset import dock. */
export interface PromptOptimizationDatasetImportDockInjected {
  readonly controller: DatasetImportController
  /** Open the shared `@` menu for one split without mutating the chat draft. */
  readonly openSourcePicker: (split: DatasetSplit, input: PropsRuntime<'conversation.input.dock'>['input']) => void
}

/** Complete slot props for the Prompt Optimization dataset import dock. */
export type PromptOptimizationDatasetImportDockProps =
  PropsRuntime<'conversation.input.dock'>
  & PromptOptimizationDatasetImportDockInjected
  & PropsLocale<'promptOptimization'>

const SPLIT_LABELS = {
  opt_train: 'dataset.split.optTrain',
  opt_val: 'dataset.split.optVal',
  dev: 'dataset.split.dev',
  protected: 'dataset.split.protected',
} as const

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

function shortHash(hash: string): string {
  return `${hash.slice(0, 12)}…`
}

/** Render the human-only four-split import control for Prompt Optimizer Sessions. */
export function PromptOptimizationDatasetImportDock({
  controller, openSourcePicker, input, sessionId, useSessions, useWorkspaces, t,
}: PromptOptimizationDatasetImportDockProps) {
  const state = useSyncExternalStore(
    listener => controller.store.subscribe(listener),
    () => controller.store.getSnapshot(),
  )
  const agentPreset = useSessions(snapshot => snapshot.byId[sessionId]?.agentPreset)
  const workspace = useWorkspaces(snapshot => snapshot.items.find(item => item.sessionIds.includes(sessionId)))

  useEffect(() => {
    controller.setWorkspace(workspace?.workspaceId)
  }, [controller, workspace?.workspaceId])

  if (agentPreset !== 'prompt-optimizer') return null

  const busy = state.phase === 'previewing' || state.phase === 'committing'
  const locked = state.phase === 'committed'
  const allSelected = DATASET_SPLITS.every(split => state.selected[split] !== undefined)
  const studyIdValid = /^[a-z0-9][a-z0-9._-]{0,127}$/.test(state.studyId.trim())
  const canPreview = workspace !== undefined && allSelected && studyIdValid && !busy && !locked
  const canCommit = workspace !== undefined && state.preview?.valid === true && !busy && !locked
  const preview = state.preview

  return (
    <section className={css.dock} data-prompt-optimization-dataset-import="">
      <div className={css.panel}>
        <header className={css.header}>
          <span className={css.glyph}><IconDataOutline16 size={14} /></span>
          <div className={css.heading}>
            <strong>{t('dataset.title')}</strong>
            <span>{t(locked ? 'dataset.subtitle.committed' : 'dataset.subtitle.editing')}</span>
          </div>
        </header>

        {workspace === undefined
          ? <p className={css.error} role="alert">{t('dataset.workspaceRequired')}</p>
          : (
            <>
              <div className={css.formRow}>
                <label className={css.studyLabel} htmlFor={`prompt-optimization-study-${sessionId}`}>
                  {t('dataset.studyId')}
                </label>
                <input
                  id={`prompt-optimization-study-${sessionId}`}
                  className={css.studyInput}
                  value={state.studyId}
                  disabled={busy || locked}
                  placeholder={t('dataset.studyPlaceholder')}
                  spellCheck={false}
                  onChange={(event) => { controller.setStudyId(event.currentTarget.value) }}
                />
              </div>

              <div className={css.splits}>
                {DATASET_SPLITS.map((split) => {
                  const selected = state.selected[split]
                  return (
                    <div className={css.split} key={split} data-split={split}>
                      <div className={css.splitHead}>
                        <span className={css.splitLabel}>{t(SPLIT_LABELS[split])}</span>
                        {selected !== undefined && !locked && (
                          <button
                            type="button"
                            className={css.clear}
                            aria-label={`${t('dataset.clear')} ${t(SPLIT_LABELS[split])}`}
                            disabled={busy}
                            onClick={() => { controller.clearSource(split) }}
                          >
                            <IconCloseOutline16 size={12} />
                          </button>
                        )}
                      </div>
                      <button
                        type="button"
                        className={css.sourceButton}
                        disabled={busy || locked}
                        aria-pressed={state.activeSplit === split}
                        onClick={() => { openSourcePicker(split, input) }}
                      >
                        <span className={selected === undefined ? css.placeholder : css.path}>
                          {selected?.relativePath ?? t('dataset.chooseSource')}
                        </span>
                        {selected !== undefined && <span className={css.size}>{formatBytes(selected.sizeBytes)}</span>}
                      </button>
                    </div>
                  )
                })}
              </div>

              {state.sourceListTruncated && <p className={css.notice}>{t('dataset.sourcesTruncated')}</p>}

              {preview !== null && (
                <div className={css.preview} data-valid={preview.valid ? 'true' : 'false'}>
                  <div className={css.previewTitle}>
                    {preview.valid ? <IconCheckOutline16 size={14} /> : <IconCloseOutline16 size={14} />}
                    <strong>{t(preview.valid ? 'dataset.previewValid' : 'dataset.previewInvalid')}</strong>
                  </div>
                  <dl className={css.previewGrid}>
                    {DATASET_SPLITS.map(split => (
                      <div className={css.previewSplit} key={split}>
                        <dt>{t(SPLIT_LABELS[split])}</dt>
                        <dd>
                          {preview.splits[split].sampleCount} {t('dataset.samples')}
                          {' · '}{preview.splits[split].issueCount} {t('dataset.issues')}
                          {' · '}{shortHash(preview.splits[split].sourceSha256)}
                        </dd>
                      </div>
                    ))}
                  </dl>
                  {preview.overlaps.length > 0 && (
                    <ul className={css.issueList}>
                      {preview.overlaps.map(overlap => (
                        <li key={`${overlap.leftSplit}:${overlap.rightSplit}`}>
                          {t(SPLIT_LABELS[overlap.leftSplit])} ↔ {t(SPLIT_LABELS[overlap.rightSplit])}: {overlap.count}
                        </li>
                      ))}
                    </ul>
                  )}
                  {DATASET_SPLITS.some(split => preview.splits[split].issues.length > 0) && (
                    <ul className={css.issueList}>
                      {DATASET_SPLITS.flatMap(split => preview.splits[split].issues.map(issue => (
                        <li key={`${split}:${issue.line}:${issue.code}`}>
                          {t(SPLIT_LABELS[split])} · {t('dataset.line')} {issue.line} · {issue.code}
                        </li>
                      )))}
                    </ul>
                  )}
                  <p className={css.budget}>
                    {t('dataset.minimumBudget')}: {preview.estimatedMinimumBudget.inferenceRequests} {t('dataset.requests')}
                    {' · '}{preview.estimatedMinimumBudget.screeningSamples}/{preview.estimatedMinimumBudget.selectionSamples}/
                    {preview.estimatedMinimumBudget.developmentSamples}/{preview.estimatedMinimumBudget.protectedSamples}
                  </p>
                  {preview.budgetShortfalls.length > 0 && (
                    <ul className={css.issueList}>
                      {preview.budgetShortfalls.map(shortfall => (
                        <li key={shortfall.name}>
                          {t('dataset.budgetShortfall')} · {shortfall.name}: {shortfall.available}/{shortfall.required}
                        </li>
                      ))}
                    </ul>
                  )}
                </div>
              )}

              {state.error !== null && <p className={css.error} role="alert">{state.error}</p>}

              {state.committed !== null && (
                <p className={css.success} role="status">
                  {t('dataset.committed')}: {state.committed.studyId} · r{state.committed.revision}
                </p>
              )}

              <div className={css.actions}>
                <Button
                  size="sm"
                  variant="outline"
                  disabled={!canPreview}
                  onClick={() => { void controller.preview(workspace.workspaceId) }}
                >
                  {state.phase === 'previewing' && <IconLoadingOutline16 size={14} />}
                  {t('dataset.preview')}
                </Button>
                <Button
                  size="sm"
                  variant="primary"
                  disabled={!canCommit}
                  onClick={() => { void controller.commit() }}
                >
                  {state.phase === 'committing' && <IconLoadingOutline16 size={14} />}
                  {t('dataset.confirm')}
                </Button>
              </div>
            </>
          )}
      </div>
    </section>
  )
}
