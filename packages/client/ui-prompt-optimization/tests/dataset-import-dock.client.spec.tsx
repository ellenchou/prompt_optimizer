// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, waitFor } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { SessionId, WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import {
  DatasetImportActionId, DatasetImportPreviewId, DatasetSourceHandleId, StudyId,
} from '@deepseek-ai/dsh-prompt-optimization/brand'
import type {
  DatasetImportAction, DatasetImportPreview, DatasetSourceEntry, DatasetSplit,
} from '@deepseek-ai/dsh-prompt-optimization/types'
import {
  PromptOptimizationDatasetImportDock, type PromptOptimizationDatasetImportDockProps,
} from '../src/client/PromptOptimizationDatasetImportDock.tsx'
import {
  DATASET_SPLITS, DatasetImportController, type DatasetImportControllerRemote,
} from '../src/client/dataset-import-controller.ts'
import { zh } from '../src/client/locales.ts'

const t = makeTranslate(zh)
const sessionId = 'session-1' as SessionId
const workspaceId = 'workspace-1' as WorkspaceId

const entries = Object.fromEntries(DATASET_SPLITS.map((split, index) => [split, {
  handleId: DatasetSourceHandleId(`dataset-source-${String(index + 1).padStart(64, '0')}`),
  relativePath: `datasets/${split}.jsonl`,
  sizeBytes: 2048 + index,
  statFingerprint: String(index + 1).repeat(64).slice(0, 64),
}])) as Record<DatasetSplit, DatasetSourceEntry>

function preview(valid = true): DatasetImportPreview {
  return {
    schemaVersion: 2,
    previewId: DatasetImportPreviewId(`dataset-preview-${'b'.repeat(64)}`),
    studyId: StudyId('segmentation-v2'),
    workspaceId,
    sourceFingerprint: 'a'.repeat(64),
    valid,
    splits: {
      opt_train: { sampleCount: 40, lineCount: 40, byteSize: 4000, issueCount: 0, issues: [], sourceSha256: '1'.repeat(64) },
      opt_val: { sampleCount: 30, lineCount: 30, byteSize: 3000, issueCount: 0, issues: [], sourceSha256: '2'.repeat(64) },
      dev: { sampleCount: 20, lineCount: 20, byteSize: 2000, issueCount: 0, issues: [], sourceSha256: '3'.repeat(64) },
      protected: { sampleCount: 10, lineCount: 10, byteSize: 1000, issueCount: valid ? 0 : 1, issues: valid ? [] : [{ line: 8, code: 'DATASET_SCHEMA_INVALID' }], sourceSha256: '4'.repeat(64) },
    },
    overlaps: valid ? [] : [{ leftSplit: 'dev', rightSplit: 'protected', count: 2, inputSetSha256: '5'.repeat(64) }],
    estimatedMinimumBudget: {
      screeningSamples: 40, selectionSamples: 30, developmentSamples: 20, protectedSamples: 10,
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
    revision: 1,
    workspaceId,
    sampleCounts: { opt_train: 40, opt_val: 30, dev: 20, protected: 10 },
    sourceFingerprint: 'a'.repeat(64),
  }
}

function controller(valid = true, previewResult?: DatasetImportPreview): DatasetImportController {
  const remote: DatasetImportControllerRemote = {
    listSources: async () => ({ sources: Object.values(entries), truncated: false }),
    preview: async () => previewResult ?? preview(valid),
    commit: async () => action(),
  }
  return new DatasetImportController(remote)
}

async function selectAll(instance: DatasetImportController): Promise<void> {
  instance.setWorkspace(workspaceId)
  for (const split of DATASET_SPLITS) {
    instance.beginSelection(split)
    await instance.listSources(workspaceId, split, new AbortController().signal)
    instance.selectSource(entries[split].relativePath)
  }
}

function props(
  instance: DatasetImportController,
  options: { preset?: string; workspace?: boolean; openSourcePicker?: PromptOptimizationDatasetImportDockProps['openSourcePicker'] } = {},
): PromptOptimizationDatasetImportDockProps {
  const preset = options.preset ?? 'prompt-optimizer'
  const hasWorkspace = options.workspace ?? true
  return {
    controller: instance,
    openSourcePicker: options.openSourcePicker ?? (() => {}),
    sessionId,
    session: {} as never,
    input: { draft: '', draftRev: 7, phase: 'plain', imageIds: [], occurrences: [], queue: [] },
    useSession: (() => { throw new Error('unused') }) as never,
    useProjection: (() => undefined) as never,
    useSessions: selector => selector({
      ids: [sessionId],
      byId: {
        [sessionId]: {
          id: sessionId, displayTitle: 'Prompt optimizer', running: false, blank: false,
          updatedAt: 1, agentPreset: preset,
        },
      },
      current: sessionId,
      phase: 'ready',
      subagentsByParent: {},
      jobsBySession: {},
      currentAddress: undefined,
    }),
    useWorkspaces: selector => selector({
      items: hasWorkspace ? [{
        workspaceId, path: '/private/workspace', title: 'workspace', sessionIds: [sessionId],
        createdAt: '2026-08-27T00:00:00.000Z', updatedAt: '2026-08-27T00:00:00.000Z',
      }] : [],
      archivedSessionIds: [], state: 'idle', phase: 'ready', error: null,
      baselinesReady: true, recentWorkspaceId: hasWorkspace ? workspaceId : undefined,
    }),
    t,
  } as PromptOptimizationDatasetImportDockProps
}

afterEach(cleanup)

describe('PromptOptimizationDatasetImportDock', () => {
  it('renders only for the prompt-optimizer preset', () => {
    const view = render(<PromptOptimizationDatasetImportDock {...props(controller(), { preset: 'standard' })} />)
    expect(view.container.firstChild).toBeNull()
  })

  it('explains that a Workspace is required', () => {
    const view = render(<PromptOptimizationDatasetImportDock {...props(controller(), { workspace: false })} />)
    expect(view.getByRole('alert').textContent).toContain('当前 Session 不属于任何 Workspace')
  })

  it('opens the shared @ source picker for the requested split', () => {
    const openSourcePicker = vi.fn()
    const view = render(<PromptOptimizationDatasetImportDock {...props(controller(), { openSourcePicker })} />)

    fireEvent.click(view.getAllByRole('button', { name: '使用 @ 选择 JSONL 文件' })[0]!)

    expect(openSourcePicker).toHaveBeenCalledWith('opt_train', expect.objectContaining({ draftRev: 7 }))
  })

  it('previews redacted counts and commits a locked Study', async () => {
    const instance = controller()
    await act(async () => { await selectAll(instance) })
    const view = render(<PromptOptimizationDatasetImportDock {...props(instance)} />)

    fireEvent.change(view.getByLabelText('Study ID'), { target: { value: 'segmentation-v2' } })
    fireEvent.click(view.getByRole('button', { name: '校验预览' }))

    await waitFor(() => { expect(view.getByText('数据集校验通过')).toBeTruthy() })
    expect(view.getByText(/100 次推理请求/)).toBeTruthy()
    expect(view.getByText(/444444444444…/)).toBeTruthy()
    expect(view.container.textContent).not.toContain('4'.repeat(64))
    expect(view.container.textContent).not.toContain('dataset-source-')
    expect(view.container.textContent).not.toContain('/private/workspace')

    fireEvent.click(view.getByRole('button', { name: '确认导入' }))
    await waitFor(() => { expect(view.getByRole('status').textContent).toContain('segmentation-v2 · r1') })
    for (const button of view.getAllByRole('button', { name: /datasets\/.+\.jsonl/ })) {
      expect((button as HTMLButtonElement).disabled).toBe(true)
    }
  })

  it('shows hard-budget shortfalls without exposing source handles', async () => {
    const shortfall: DatasetImportPreview = {
      ...preview(),
      valid: false,
      budgetShortfalls: [{
        name: 'selection_samples' as const, required: 360, available: 100, shortfall: 260,
      }],
    }
    const instance = controller(true, shortfall)
    await act(async () => { await selectAll(instance) })
    const view = render(<PromptOptimizationDatasetImportDock {...props(instance)} />)

    fireEvent.change(view.getByLabelText('Study ID'), { target: { value: 'segmentation-v2' } })
    fireEvent.click(view.getByRole('button', { name: '校验预览' }))

    await waitFor(() => { expect(view.getByText('数据集校验失败')).toBeTruthy() })
    expect(view.getByText('模板硬预算不足 · selection_samples: 100/360')).toBeTruthy()
    expect((view.getByRole('button', { name: '确认导入' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('shows line-safe issues and overlap counts without enabling commit', async () => {
    const instance = controller(false)
    await act(async () => { await selectAll(instance) })
    const view = render(<PromptOptimizationDatasetImportDock {...props(instance)} />)

    fireEvent.change(view.getByLabelText('Study ID'), { target: { value: 'segmentation-v2' } })
    fireEvent.click(view.getByRole('button', { name: '校验预览' }))

    await waitFor(() => { expect(view.getByText('数据集校验失败')).toBeTruthy() })
    expect(view.getByText('dev ↔ protected: 2')).toBeTruthy()
    expect(view.getByText('protected · 第 8 · DATASET_SCHEMA_INVALID')).toBeTruthy()
    expect((view.getByRole('button', { name: '确认导入' }) as HTMLButtonElement).disabled).toBe(true)
  })

  it('renders all byte-size bands, truncation, errors, and clears a selected split', async () => {
    const instance = controller()
    instance.store.update((state) => {
      state.selected = {
        opt_train: { relativePath: 'small.jsonl', sizeBytes: 512 },
        opt_val: { relativePath: 'medium.jsonl', sizeBytes: 1_025 },
        dev: { relativePath: 'large.jsonl', sizeBytes: 1_572_864 },
        protected: { relativePath: 'protected.jsonl', sizeBytes: 2_048 },
      }
      state.sourceListTruncated = true
      state.error = 'preview failed'
    })
    const clear = vi.spyOn(instance, 'clearSource')
    const view = render(<PromptOptimizationDatasetImportDock {...props(instance)} />)

    for (const text of ['512 B', '1.5 MB', '匹配文件超过显示上限，请输入更具体的路径关键词。', 'preview failed']) expect(view.getByText(text)).toBeTruthy()
    expect(view.getAllByText('2 KB')).toHaveLength(2)
    fireEvent.click(view.getByRole('button', { name: '清除 opt_train' }))
    expect(clear).toHaveBeenCalledWith('opt_train')
  })
})
