import { describe, expect, it, vi } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  PromptOptimizationService,
  SampleId,
} from '@deepseek-ai/dsh-prompt-optimization'

const agent = {} as Agent

describe('PromptOptimizationService browser Remote adapters', () => {
  it('forwards dataset source operations with the transport AbortSignal', async () => {
    const signal = new AbortController().signal
    const receiver = {
      listDatasetSources: vi.fn().mockResolvedValue({ sources: [], truncated: false }),
      previewDatasetImport: vi.fn().mockResolvedValue({ previewId: 'preview-1' }),
      commitDatasetImport: vi.fn().mockResolvedValue({ actionId: 'action-1' }),
    }
    const service = receiver as unknown as PromptOptimizationService
    const listRequest = { workspaceId: 'workspace-1', query: 'data' }
    const previewRequest = { workspaceId: 'workspace-1', studyId: 'study-1', sources: {} }
    const commitRequest = { workspaceId: 'workspace-1', previewId: 'preview-1', idempotencyKey: 'key-1' }

    await expect(PromptOptimizationService.prototype.remoteExportListDatasetSources.call(
      service, agent, listRequest as never, signal,
    )).resolves.toEqual({ sources: [], truncated: false })
    await expect(PromptOptimizationService.prototype.remoteExportPreviewDatasetImport.call(
      service, agent, previewRequest as never, signal,
    )).resolves.toEqual({ previewId: 'preview-1' })
    await expect(PromptOptimizationService.prototype.remoteExportCommitDatasetImport.call(
      service, agent, commitRequest as never, signal,
    )).resolves.toEqual({ actionId: 'action-1' })

    expect(receiver.listDatasetSources).toHaveBeenCalledWith(agent, { ...listRequest, signal })
    expect(receiver.previewDatasetImport).toHaveBeenCalledWith(agent, { ...previewRequest, signal })
    expect(receiver.commitDatasetImport).toHaveBeenCalledWith(agent, { ...commitRequest, signal })
  })

  it('brands sample identities without changing their wire value', () => {
    expect(SampleId('sample-1')).toBe('sample-1')
  })
})
