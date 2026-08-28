/** Session-local state machine for human-authorized Prompt Optimization dataset import. */
import { createSnapshotStore } from '@deepseek-ai/dsh-client-runtime/client'
import type { SnapshotStore, WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import type {
  DatasetImportAction,
  DatasetImportPreview,
  DatasetSourceEntry,
  DatasetSourceList,
  DatasetSplit,
  StudyDatasetSourceHandles,
} from '@deepseek-ai/dsh-prompt-optimization/types'
import type { StudyId } from '@deepseek-ai/dsh-prompt-optimization/brand'

/** Ordered dataset roles required by a Prompt Optimization Study. */
export const DATASET_SPLITS = ['opt_train', 'opt_val', 'dev', 'protected'] as const satisfies readonly DatasetSplit[]

/** Human-visible selected source metadata. Opaque handles remain controller-private. */
export interface DatasetSourceSelection {
  readonly relativePath: string
  readonly sizeBytes: number
}

/** Preview fields safe to render in the browser. */
export type DatasetImportPreviewView = Pick<
  DatasetImportPreview,
  'valid' | 'splits' | 'overlaps' | 'estimatedMinimumBudget' | 'budgetShortfalls' | 'expiresAt'
>

/** Committed fields safe to retain in the browser control. */
export type DatasetImportCommittedView = Pick<DatasetImportAction, 'actionId' | 'studyId' | 'revision' | 'sampleCounts'>

/** Lifecycle of one Session's import control. */
export type DatasetImportPhase =
  | 'editing'
  | 'previewing'
  | 'preview-valid'
  | 'preview-invalid'
  | 'committing'
  | 'committed'
  | 'error'

/** Browser-visible state for one Session's import control. */
export interface DatasetImportControllerState {
  phase: DatasetImportPhase
  studyId: string
  activeSplit: DatasetSplit | null
  selected: Partial<Record<DatasetSplit, DatasetSourceSelection>>
  preview: DatasetImportPreviewView | null
  committed: DatasetImportCommittedView | null
  error: string | null
  sourceListTruncated: boolean
}

/** Host calls used by the controller after the plugin resolves the current Agent scope. */
export interface DatasetImportControllerRemote {
  /** Discover bounded Workspace JSONL sources. */
  listSources(workspaceId: WorkspaceId, query: string, signal: AbortSignal): Promise<DatasetSourceList>
  /** Validate four selected sources without durable mutation. */
  preview(
    workspaceId: WorkspaceId,
    studyId: StudyId,
    sources: StudyDatasetSourceHandles,
    signal: AbortSignal,
  ): Promise<DatasetImportPreview>
  /** Commit a valid preview exactly once. */
  commit(
    workspaceId: WorkspaceId,
    preview: DatasetImportPreview,
    idempotencyKey: string,
    signal: AbortSignal,
  ): Promise<DatasetImportAction>
}

const STUDY_ID = /^[a-z0-9][a-z0-9._-]{0,127}$/

function initialState(): DatasetImportControllerState {
  return {
    phase: 'editing',
    studyId: '',
    activeSplit: null,
    selected: {},
    preview: null,
    committed: null,
    error: null,
    sourceListTruncated: false,
  }
}

function failureText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

/**
 * Own one Session's transient dataset-selection state and Remote transactions.
 * Durable truth starts only after `commit`; reload reconstructs the resulting
 * Session event rather than persisting opaque source handles in the browser.
 */
export class DatasetImportController {
  /** React-readable state containing no source handles or commit fingerprint. */
  readonly store: SnapshotStore<DatasetImportControllerState> = createSnapshotStore(initialState())

  private readonly selectedSources = new Map<DatasetSplit, DatasetSourceEntry>()
  private readonly candidateSources = new Map<string, DatasetSourceEntry>()
  private operation: AbortController | null = null
  private workspaceId: WorkspaceId | undefined
  private generation = 0
  private disposed = false

  /** @param remote - scoped Host operations for this Session. */
  constructor(private readonly remote: DatasetImportControllerRemote) {}

  /**
   * Reset transient selections when the Session moves to another Workspace.
   * @param workspaceId - current owning Workspace, or undefined when unaccounted.
   */
  setWorkspace(workspaceId: WorkspaceId | undefined): void {
    if (this.disposed || this.workspaceId === workspaceId) return
    if (this.workspaceId === undefined) {
      this.workspaceId = workspaceId
      return
    }
    this.workspaceId = workspaceId
    ++this.generation
    this.operation?.abort('dataset import Workspace changed')
    this.operation = null
    this.commitPreview = null
    this.candidateSources.clear()
    this.selectedSources.clear()
    this.store.set(initialState())
  }

  /**
   * Update the proposed Study identity and invalidate any prior preview.
   * @param studyId - human-entered candidate Study id.
   */
  setStudyId(studyId: string): void {
    if (this.disposed || this.busyOrCommitted()) return
    this.invalidatePreview()
    this.store.update((state) => {
      state.studyId = studyId
      state.error = null
    })
  }

  /**
   * Mark the split that the next `@` source pick will fill.
   * @param split - target dataset role.
   */
  beginSelection(split: DatasetSplit): void {
    if (this.disposed || this.busyOrCommitted()) return
    this.store.update((state) => {
      state.activeSplit = split
      state.error = null
    })
  }

  /**
   * Report whether the programmatic dataset picker currently owns the next pick.
   * @returns true while one split is waiting for a source selection.
   */
  hasActiveSelection(): boolean {
    return !this.disposed && this.store.getSnapshot().activeSplit !== null
  }

  /**
   * Query Workspace JSONL candidates while retaining their opaque handles privately.
   * @param workspaceId - Workspace that owns the current Session.
   * @param query - case-insensitive relative-path filter.
   * @param signal - input-menu supersession signal.
   * @returns display-safe source entries; callers must not expose `handleId` or `statFingerprint`.
   */
  async listSources(workspaceId: WorkspaceId, query: string, signal: AbortSignal): Promise<readonly DatasetSourceEntry[]> {
    this.setWorkspace(workspaceId)
    try {
      const result = await this.remote.listSources(workspaceId, query, signal)
      if (this.disposed || signal.aborted) return []
      this.candidateSources.clear()
      for (const source of result.sources) this.candidateSources.set(source.relativePath, source)
      this.store.update((state) => {
        state.sourceListTruncated = result.truncated
        state.error = null
      })
      return result.sources
    } catch (error) {
      if (!this.disposed && !signal.aborted) this.fail(failureText(error))
      throw error
    }
  }

  /**
   * Apply a display candidate to the active split without exposing its handle.
   * @param relativePath - exact relative path returned by the latest source query.
   * @returns whether the candidate and active split were still current.
   */
  selectSource(relativePath: string): boolean {
    if (this.disposed || this.busyOrCommitted()) return false
    const state = this.store.getSnapshot()
    const source = this.candidateSources.get(relativePath)
    if (state.activeSplit === null || source === undefined) {
      this.store.update((draft) => {
        draft.activeSplit = null
        draft.error = 'The selected dataset source is no longer available; open the picker again.'
      })
      return false
    }
    const split = state.activeSplit
    this.selectedSources.set(split, source)
    this.invalidatePreview()
    this.store.update((draft) => {
      draft.activeSplit = null
      draft.selected[split] = { relativePath: source.relativePath, sizeBytes: source.sizeBytes }
      draft.error = null
    })
    return true
  }

  /**
   * Clear one selected dataset role and any preview derived from it.
   * @param split - dataset role to clear.
   */
  clearSource(split: DatasetSplit): void {
    if (this.disposed || this.busyOrCommitted()) return
    this.selectedSources.delete(split)
    this.invalidatePreview()
    this.store.update((state) => {
      switch (split) {
        case 'opt_train':
          delete state.selected.opt_train
          break
        case 'opt_val':
          delete state.selected.opt_val
          break
        case 'dev':
          delete state.selected.dev
          break
        case 'protected':
          delete state.selected.protected
          break
      }
      if (state.activeSplit === split) state.activeSplit = null
      state.error = null
    })
  }

  /**
   * Validate the current four-source selection without creating a Study.
   * @param workspaceId - Workspace that owns all selected source handles.
   */
  async preview(workspaceId: WorkspaceId): Promise<void> {
    this.setWorkspace(workspaceId)
    if (this.disposed || this.busyOrCommitted()) return
    const state = this.store.getSnapshot()
    const studyId = state.studyId.trim()
    if (!STUDY_ID.test(studyId)) {
      this.fail('Study ID must start with a lowercase letter or digit and contain only lowercase letters, digits, dot, underscore, or hyphen.')
      return
    }
    const sources = this.sourceHandles()
    if (sources === undefined) {
      this.fail('Select one JSONL file for every dataset split before previewing.')
      return
    }
    const generation = this.beginOperation('previewing')
    const operation = this.operation
    /* v8 ignore next -- beginOperation synchronously installs this operation before returning. */
    if (operation === null) return
    try {
      const preview = await this.remote.preview(workspaceId, studyId as StudyId, sources, operation.signal)
      if (!this.isCurrent(generation, operation)) return
      const safePreview: DatasetImportPreviewView = {
        valid: preview.valid,
        splits: preview.splits,
        overlaps: preview.overlaps,
        estimatedMinimumBudget: preview.estimatedMinimumBudget,
        budgetShortfalls: preview.budgetShortfalls,
        expiresAt: preview.expiresAt,
      }
      this.store.update((draft) => {
        draft.studyId = studyId
        draft.preview = safePreview
        draft.phase = preview.valid ? 'preview-valid' : 'preview-invalid'
        draft.error = null
      })
      this.commitPreview = preview
    } catch (error) {
      if (!this.isCurrent(generation, operation)) return
      this.fail(failureText(error))
    } finally {
      if (this.operation === operation) this.operation = null
    }
  }

  /** Commit the currently valid preview through a retry-stable idempotency key. */
  async commit(): Promise<void> {
    if (this.disposed || this.store.getSnapshot().phase === 'committed') return
    const preview = this.commitPreview
    if (preview === null || !preview.valid) {
      this.fail('Preview the selected datasets successfully before committing.')
      return
    }
    const generation = this.beginOperation('committing')
    const operation = this.operation
    /* v8 ignore next -- beginOperation synchronously installs this operation before returning. */
    if (operation === null) return
    try {
      const action = await this.remote.commit(
        preview.workspaceId,
        preview,
        `web-${String(preview.previewId)}`,
        operation.signal,
      )
      if (!this.isCurrent(generation, operation)) return
      this.store.update((state) => {
        state.phase = 'committed'
        state.activeSplit = null
        state.error = null
        state.committed = {
          actionId: action.actionId,
          studyId: action.studyId,
          revision: action.revision,
          sampleCounts: action.sampleCounts,
        }
      })
    } catch (error) {
      if (!this.isCurrent(generation, operation)) return
      this.fail(failureText(error))
    } finally {
      if (this.operation === operation) this.operation = null
    }
  }

  /** Abort in-flight work and prevent late state publication. */
  dispose(): void {
    if (this.disposed) return
    this.disposed = true
    ++this.generation
    this.operation?.abort('dataset import controller disposed')
    this.operation = null
    this.candidateSources.clear()
    this.selectedSources.clear()
  }

  private commitPreview: DatasetImportPreview | null = null

  private sourceHandles(): StudyDatasetSourceHandles | undefined {
    const optTrain = this.selectedSources.get('opt_train')?.handleId
    const optVal = this.selectedSources.get('opt_val')?.handleId
    const dev = this.selectedSources.get('dev')?.handleId
    const protectedSource = this.selectedSources.get('protected')?.handleId
    if (optTrain === undefined || optVal === undefined || dev === undefined || protectedSource === undefined) {
      return undefined
    }
    return { optTrain, optVal, dev, protected: protectedSource }
  }

  private busyOrCommitted(): boolean {
    const phase = this.store.getSnapshot().phase
    return phase === 'previewing' || phase === 'committing' || phase === 'committed'
  }

  private invalidatePreview(): void {
    this.commitPreview = null
    this.store.update((state) => {
      state.preview = null
      state.committed = null
      state.phase = 'editing'
    })
  }

  private beginOperation(phase: 'previewing' | 'committing'): number {
    this.operation?.abort('dataset import operation superseded')
    const operation = new AbortController()
    this.operation = operation
    const generation = ++this.generation
    if (phase === 'previewing') this.commitPreview = null
    this.store.update((state) => {
      state.phase = phase
      state.error = null
      if (phase === 'previewing') state.preview = null
    })
    return generation
  }

  private isCurrent(generation: number, operation: AbortController): boolean {
    return !this.disposed && !operation.signal.aborted && this.operation === operation && this.generation === generation
  }

  private fail(message: string): void {
    this.store.update((state) => {
      state.phase = 'error'
      state.error = message
    })
  }
}
