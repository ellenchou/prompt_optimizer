import { describe, expect, it, vi } from 'vitest'
import type { WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import {
  DatasetImportActionId, DatasetImportPreviewId, DatasetSourceHandleId, StudyId,
} from '@deepseek-ai/dsh-prompt-optimization/brand'
import type {
  DatasetImportAction, DatasetImportPreview, DatasetSourceEntry, DatasetSourceList, DatasetSplit,
} from '@deepseek-ai/dsh-prompt-optimization/types'
import {
  DATASET_SPLITS, DatasetImportController, type DatasetImportControllerRemote,
} from '../src/client/dataset-import-controller.ts'
import { createPromptOptimizationDatasetSource } from '../src/client/dataset-source.ts'

const workspaceId = 'workspace-1' as WorkspaceId
const sourceFingerprint = 'a'.repeat(64)

function source(split: DatasetSplit, ordinal: number): DatasetSourceEntry {
  return {
    handleId: DatasetSourceHandleId(`dataset-source-${String(ordinal).padStart(64, '0')}`),
    relativePath: `data/${split}.jsonl`,
    sizeBytes: ordinal * 1024,
    statFingerprint: String(ordinal).repeat(64).slice(0, 64),
  }
}

const sources = Object.fromEntries(DATASET_SPLITS.map((split, index) => [split, source(split, index + 1)])) as Record<
  DatasetSplit,
  DatasetSourceEntry
>

function preview(valid = true): DatasetImportPreview {
  return {
    schemaVersion: 2,
    previewId: DatasetImportPreviewId(`dataset-preview-${'b'.repeat(64)}`),
    studyId: StudyId('segmentation-v2'),
    workspaceId,
    sourceFingerprint,
    valid,
    splits: {
      opt_train: { sampleCount: 40, lineCount: 40, byteSize: 4_000, issueCount: 0, issues: [], sourceSha256: '1'.repeat(64) },
      opt_val: { sampleCount: 30, lineCount: 30, byteSize: 3_000, issueCount: 0, issues: [], sourceSha256: '2'.repeat(64) },
      dev: { sampleCount: 20, lineCount: 20, byteSize: 2_000, issueCount: 0, issues: [], sourceSha256: '3'.repeat(64) },
      protected: { sampleCount: 10, lineCount: 10, byteSize: 1_000, issueCount: valid ? 0 : 1, issues: valid ? [] : [{ line: 7, code: 'DATASET_SCHEMA_INVALID' }], sourceSha256: '4'.repeat(64) },
    },
    overlaps: valid ? [] : [{ leftSplit: 'dev', rightSplit: 'protected', count: 1, inputSetSha256: '5'.repeat(64) }],
    estimatedMinimumBudget: {
      screeningSamples: 40,
      selectionSamples: 30,
      developmentSamples: 20,
      protectedSamples: 10,
      inferenceRequests: 100,
    },
    budgetShortfalls: [],
    expiresAt: Date.now() + 60_000,
  }
}

function action(): DatasetImportAction {
  return {
    schemaVersion: 1,
    actionId: DatasetImportActionId(`dataset-import-action-${'c'.repeat(64)}`),
    studyId: StudyId('segmentation-v2'),
    workspaceId,
    revision: 1,
    sampleCounts: { opt_train: 40, opt_val: 30, dev: 20, protected: 10 },
    sourceFingerprint,
  }
}

function remote(overrides: Partial<DatasetImportControllerRemote> = {}): DatasetImportControllerRemote {
  return {
    listSources: async () => ({ sources: Object.values(sources), truncated: false }),
    preview: async () => preview(),
    commit: async () => action(),
    ...overrides,
  }
}

async function selectAll(controller: DatasetImportController): Promise<void> {
  for (const split of DATASET_SPLITS) {
    controller.beginSelection(split)
    await controller.listSources(workspaceId, split, new AbortController().signal)
    expect(controller.selectSource(sources[split].relativePath)).toBe(true)
  }
}

describe('DatasetImportController', () => {
  it('keeps opaque handles and stat fingerprints out of its public snapshot', async () => {
    const controller = new DatasetImportController(remote())
    await selectAll(controller)

    const serialized = JSON.stringify(controller.store.getSnapshot())
    for (const item of Object.values(sources)) {
      expect(serialized).not.toContain(item.handleId)
      expect(serialized).not.toContain(item.statFingerprint)
      expect(serialized).toContain(item.relativePath)
    }
  })

  it('previews exactly four private handles and invalidates the preview after an edit', async () => {
    const inspect = vi.fn(async (_workspaceId, _studyId, handles) => {
      expect(handles).toEqual({
        optTrain: sources.opt_train.handleId,
        optVal: sources.opt_val.handleId,
        dev: sources.dev.handleId,
        protected: sources.protected.handleId,
      })
      return preview()
    })
    const controller = new DatasetImportController(remote({ preview: inspect }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)
    await controller.preview(workspaceId)

    expect(inspect).toHaveBeenCalledOnce()
    expect(controller.store.getSnapshot()).toMatchObject({ phase: 'preview-valid', error: null })
    expect(JSON.stringify(controller.store.getSnapshot())).not.toContain(sourceFingerprint)

    controller.setStudyId('segmentation-v3')
    expect(controller.store.getSnapshot()).toMatchObject({ phase: 'editing', preview: null })
  })

  it('retains redacted validation issues and overlap counts for an invalid preview', async () => {
    const controller = new DatasetImportController(remote({ preview: async () => preview(false) }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)
    await controller.preview(workspaceId)

    expect(controller.store.getSnapshot()).toMatchObject({
      phase: 'preview-invalid',
      preview: {
        valid: false,
        overlaps: [{ leftSplit: 'dev', rightSplit: 'protected', count: 1 }],
        splits: { protected: { issueCount: 1, issues: [{ line: 7, code: 'DATASET_SCHEMA_INVALID' }] } },
      },
    })
  })

  it('retains hard-budget shortfalls and blocks commit eligibility', async () => {
    const shortfallPreview: DatasetImportPreview = {
      ...preview(),
      valid: false,
      budgetShortfalls: [{
        name: 'selection_samples', required: 360, available: 100, shortfall: 260,
      }],
    }
    const controller = new DatasetImportController(remote({ preview: async () => shortfallPreview }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)
    await controller.preview(workspaceId)

    expect(controller.store.getSnapshot()).toMatchObject({
      phase: 'preview-invalid',
      preview: { budgetShortfalls: shortfallPreview.budgetShortfalls },
    })
    await controller.commit()
    expect(controller.store.getSnapshot()).toMatchObject({
      phase: 'error', error: 'Preview the selected datasets successfully before committing.',
    })
  })

  it('discards a prior valid preview when a refresh fails', async () => {
    const previewRemote = vi.fn()
      .mockResolvedValueOnce(preview())
      .mockRejectedValueOnce(new Error('preview transport failure'))
    const commit = vi.fn(async () => action())
    const controller = new DatasetImportController(remote({ preview: previewRemote, commit }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)

    await controller.preview(workspaceId)
    expect(controller.store.getSnapshot().phase).toBe('preview-valid')
    await controller.preview(workspaceId)

    expect(controller.store.getSnapshot()).toMatchObject({
      phase: 'error', preview: null, error: 'preview transport failure',
    })
    await controller.commit()
    expect(commit).not.toHaveBeenCalled()
  })

  it('reuses the same idempotency key when a commit is retried', async () => {
    const keys: string[] = []
    const commit = vi.fn(async (_workspaceId, _preview, key: string) => {
      keys.push(key)
      if (keys.length === 1) throw new Error('temporary transport failure')
      return action()
    })
    const controller = new DatasetImportController(remote({ commit }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)
    await controller.preview(workspaceId)

    await controller.commit()
    expect(controller.store.getSnapshot()).toMatchObject({ phase: 'error', error: 'temporary transport failure' })
    await controller.commit()

    expect(keys).toEqual([
      `web-dataset-preview-${'b'.repeat(64)}`,
      `web-dataset-preview-${'b'.repeat(64)}`,
    ])
    expect(controller.store.getSnapshot()).toMatchObject({
      phase: 'committed',
      committed: { studyId: 'segmentation-v2', revision: 1 },
    })
  })

  it('resets all transient source authority when Workspace ownership changes', async () => {
    const controller = new DatasetImportController(remote())
    controller.setWorkspace(workspaceId)
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)

    controller.setWorkspace('workspace-2' as WorkspaceId)

    expect(controller.store.getSnapshot()).toEqual({
      phase: 'editing', studyId: '', activeSplit: null, selected: {}, preview: null,
      committed: null, error: null, sourceListTruncated: false,
    })
  })

  it('drops a preview settlement after disposal', async () => {
    let resolvePreview!: (value: DatasetImportPreview) => void
    const controller = new DatasetImportController(remote({
      preview: () => new Promise((resolve) => { resolvePreview = resolve }),
    }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)
    const pending = controller.preview(workspaceId)
    controller.dispose()
    resolvePreview(preview())
    await pending

    expect(controller.store.getSnapshot().phase).toBe('previewing')
  })

  it('reports discovery failures, ignores aborted settlements, and rejects stale picks', async () => {
    const listSources = vi.fn<DatasetImportControllerRemote['listSources']>()
    listSources.mockRejectedValue('string failure')
    const failed = new DatasetImportController(remote({ listSources }))
    await expect(failed.listSources(workspaceId, '', new AbortController().signal)).rejects.toBe('string failure')
    expect(failed.store.getSnapshot()).toMatchObject({ phase: 'error', error: 'string failure' })

    const abortedSignal = new AbortController()
    abortedSignal.abort('cancelled')
    const aborted = new DatasetImportController(remote())
    await expect(aborted.listSources(workspaceId, '', abortedSignal.signal)).resolves.toEqual([])
    expect(aborted.store.getSnapshot().error).toBeNull()

    const rejectedAfterAbort = new AbortController()
    const pendingFailure = Promise.withResolvers<DatasetSourceList>()
    const stale = new DatasetImportController(remote({ listSources: () => pendingFailure.promise }))
    const pending = stale.listSources(workspaceId, '', rejectedAfterAbort.signal)
    rejectedAfterAbort.abort('cancelled')
    pendingFailure.reject(new Error('late failure'))
    await expect(pending).rejects.toThrow('late failure')
    expect(stale.store.getSnapshot().error).toBeNull()

    stale.beginSelection('opt_train')
    expect(stale.selectSource('missing.jsonl')).toBe(false)
    expect(stale.store.getSnapshot()).toMatchObject({
      activeSplit: null,
      error: 'The selected dataset source is no longer available; open the picker again.',
    })
  })

  it('clears every selected role and the matching active picker', async () => {
    const controller = new DatasetImportController(remote())
    await selectAll(controller)
    for (const split of DATASET_SPLITS) {
      controller.beginSelection(split)
      controller.clearSource(split)
      expect(controller.store.getSnapshot().selected[split]).toBeUndefined()
      expect(controller.store.getSnapshot().activeSplit).toBeNull()
    }
    controller.clearSource('opt_train')
    expect(controller.store.getSnapshot().activeSplit).toBeNull()
  })

  it('validates Study identity and complete source selection before preview', async () => {
    const inspect = vi.fn(async () => preview())
    const controller = new DatasetImportController(remote({ preview: inspect }))
    controller.setStudyId('Invalid Study')
    await controller.preview(workspaceId)
    expect(controller.store.getSnapshot().error).toMatch(/Study ID must start/)
    controller.setStudyId('segmentation-v2')
    await controller.preview(workspaceId)
    expect(controller.store.getSnapshot().error).toBe('Select one JSONL file for every dataset split before previewing.')
    expect(inspect).not.toHaveBeenCalled()
  })

  it('blocks edits while previewing and ignores stale preview failures', async () => {
    const pendingPreview = Promise.withResolvers<DatasetImportPreview>()
    const controller = new DatasetImportController(remote({ preview: () => pendingPreview.promise }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)
    const before = controller.store.getSnapshot()
    const pending = controller.preview(workspaceId)
    controller.setStudyId('ignored')
    controller.beginSelection('dev')
    controller.clearSource('dev')
    expect(controller.selectSource(sources.dev.relativePath)).toBe(false)
    await controller.preview(workspaceId)
    expect(controller.store.getSnapshot()).toEqual(expect.objectContaining({
      phase: 'previewing', studyId: before.studyId,
    }))
    controller.dispose()
    pendingPreview.reject(new Error('late preview failure'))
    await pending
    expect(controller.store.getSnapshot().error).toBeNull()
  })

  it('ignores stale commit settlements and committed or disposed follow-up commands', async () => {
    const pendingCommit = Promise.withResolvers<DatasetImportAction>()
    const commit = vi.fn(() => pendingCommit.promise)
    const controller = new DatasetImportController(remote({ commit }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)
    await controller.preview(workspaceId)
    const pending = controller.commit()
    controller.dispose()
    controller.dispose()
    pendingCommit.resolve(action())
    await pending
    expect(controller.store.getSnapshot().phase).toBe('committing')
    expect(controller.selectSource(sources.dev.relativePath)).toBe(false)
    controller.setStudyId('ignored')
    controller.beginSelection('dev')
    controller.clearSource('dev')
    await controller.preview(workspaceId)
    await controller.commit()

    const committedRemote = vi.fn(async () => action())
    const committed = new DatasetImportController(remote({ commit: committedRemote }))
    committed.setStudyId('segmentation-v2')
    await selectAll(committed)
    await committed.preview(workspaceId)
    await committed.commit()
    await committed.commit()
    expect(committedRemote).toHaveBeenCalledOnce()
  })

  it('ignores a stale commit rejection after disposal', async () => {
    const pendingCommit = Promise.withResolvers<DatasetImportAction>()
    const controller = new DatasetImportController(remote({ commit: () => pendingCommit.promise }))
    controller.setStudyId('segmentation-v2')
    await selectAll(controller)
    await controller.preview(workspaceId)
    const pending = controller.commit()
    controller.dispose()
    pendingCommit.reject(new Error('late commit failure'))
    await pending
    expect(controller.store.getSnapshot()).toMatchObject({ phase: 'committing', error: null })
  })
})

describe('Prompt Optimization dataset input source', () => {
  it('lists only display-safe paths while inactive sources stay silent', async () => {
    const controller = new DatasetImportController(remote())
    const sourceEntry = createPromptOptimizationDatasetSource({
      controllerFor: () => controller,
      workspaceFor: () => workspaceId,
    })
    const session = { sessionId: 'session-1' as Parameters<typeof sourceEntry.candidates>[0]['sessionId'] }

    expect(await sourceEntry.candidates(session, { query: '', position: 'inline', signal: new AbortController().signal })).toEqual([])
    controller.setWorkspace(workspaceId)
    controller.beginSelection('opt_train')
    const candidates = await sourceEntry.candidates(session, {
      query: 'train', position: 'inline', signal: new AbortController().signal,
    })

    expect(candidates).toContainEqual({ name: 'data/opt_train.jsonl', description: '1 KB' })
    expect(JSON.stringify(candidates)).not.toContain('dataset-source-')
    expect(JSON.stringify(candidates)).not.toContain(sources.opt_train.statFingerprint)
    expect(sourceEntry.codec).toBeUndefined()
  })

  it('handles a menu pick without inserting anything into the draft', async () => {
    const controller = new DatasetImportController(remote())
    controller.setWorkspace(workspaceId)
    controller.beginSelection('dev')
    await controller.listSources(workspaceId, 'dev', new AbortController().signal)
    const sourceEntry = createPromptOptimizationDatasetSource({
      controllerFor: () => controller,
      workspaceFor: () => workspaceId,
    })

    expect(sourceEntry.onPick({
      candidate: { name: sources.dev.relativePath },
      session: { sessionId: 'session-1' as never },
      position: 'inline', via: 'menu', span: { start: 0, end: 0, draftRev: 1 },
    })).toBe('handled')
    expect(controller.store.getSnapshot().selected.dev).toEqual({
      relativePath: sources.dev.relativePath,
      sizeBytes: sources.dev.sizeBytes,
    })
  })

  it('formats byte, kilobyte, and megabyte candidates and requires a Workspace', async () => {
    const sizes = [
      { ...sources.opt_train, relativePath: 'small.jsonl', sizeBytes: 512 },
      { ...sources.opt_val, relativePath: 'medium.jsonl', sizeBytes: 1_025 },
      { ...sources.dev, relativePath: 'large.jsonl', sizeBytes: 1_572_864 },
    ]
    const controller = new DatasetImportController(remote({
      listSources: async () => ({ sources: sizes, truncated: true }),
    }))
    controller.beginSelection('opt_train')
    const withoutWorkspace = createPromptOptimizationDatasetSource({
      controllerFor: () => controller,
      workspaceFor: () => undefined,
    })
    await expect(withoutWorkspace.candidates({ sessionId: 'session-1' as never }, {
      query: '', position: 'inline', signal: new AbortController().signal,
    })).rejects.toThrow('not attached to a Workspace')

    const sourceEntry = createPromptOptimizationDatasetSource({
      controllerFor: () => controller,
      workspaceFor: () => workspaceId,
    })
    await expect(sourceEntry.candidates({ sessionId: 'session-1' as never }, {
      query: '', position: 'inline', signal: new AbortController().signal,
    })).resolves.toEqual([
      { name: 'small.jsonl', description: '512 B' },
      { name: 'medium.jsonl', description: '2 KB' },
      { name: 'large.jsonl', description: '1.5 MB' },
    ])
    expect(controller.store.getSnapshot().sourceListTruncated).toBe(true)
  })
})
