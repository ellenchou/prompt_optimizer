// @vitest-environment jsdom
/** Browser registration, locale ownership, HMR disposal, and inert node half. */
import { Context, Service } from '@deepseek-ai/cordis'
import { describe, expect, it, vi } from 'vitest'
import InvariantRegistry from '@deepseek-ai/dsh-invariants'
import {
  ConversationEventRegistry, createSnapshotStore, SlotRegistry, type SessionId, type WorkspaceId,
} from '@deepseek-ai/dsh-client-runtime/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import { LocaleRuntime } from '@deepseek-ai/dsh-client-locale/client'
import { apply, inject } from '../src/client/index.ts'
import { en, NS, zh } from '../src/client/locales.ts'
import {
  PromptOptimizationDatasetImportDock, type PromptOptimizationDatasetImportDockInjected,
} from '../src/client/PromptOptimizationDatasetImportDock.tsx'
import { PromptOptimizationDatasetImportedRow } from '../src/client/PromptOptimizationDatasetImportedRow.tsx'
import { PromptOptimizationDirectiveRow } from '../src/client/PromptOptimizationDirectiveRow.tsx'
import { PromptOptimizationExperimentRow } from '../src/client/PromptOptimizationExperimentRow.tsx'
import { PromptOptimizationObserveRow } from '../src/client/PromptOptimizationObserveRow.tsx'
import { PromptOptimizationHypothesisRow } from '../src/client/PromptOptimizationHypothesisRow.tsx'
import { PromptOptimizationCommandInputView } from '../src/client/PromptOptimizationCommandInputView.tsx'
import { apply as applyNode } from '../src/index.ts'
import * as invariant from '../src/invariant.ts'

async function bench() {
  const ctx = new Context()
  const sessionCtx = new Context()
  const sources = new Map<string, InputTriggerSource>()
  const toggleSource = vi.fn()
  class RemoteService extends Service {
    constructor(serviceCtx: Context) { super(serviceCtx, 'remote') }
  }
  new RemoteService(ctx)
  const remote = {
    listDatasetSources: vi.fn(),
    previewDatasetImport: vi.fn(),
    commitDatasetImport: vi.fn(),
  }
  ctx.provide('remote.promptOptimization', remote)
  const sessionId = 'session-1' as SessionId
  const workspaceId = 'workspace-1' as WorkspaceId
  const scope = vi.fn((id: SessionId) => id === sessionId ? sessionCtx : undefined)
  ctx.provide('sessions', { scope } as never)
  ctx.provide('workspaces', {
    list: createSnapshotStore({
      items: [{
        workspaceId, path: '/workspace', title: 'workspace', sessionIds: [sessionId],
        createdAt: '2026-08-27T00:00:00.000Z', updatedAt: '2026-08-27T00:00:00.000Z',
      }],
      archivedSessionIds: [], state: 'idle', phase: 'ready', error: null,
      baselinesReady: true, recentWorkspaceId: workspaceId,
    }),
  } as never)
  ctx.provide('inputTriggers', {
    registerSource: (source: InputTriggerSource) => {
      sources.set(source.name, source)
      return () => { sources.delete(source.name) }
    },
    sessionOf: () => ({ toggleSource }),
  } as never)
  await ctx.plugin(SlotRegistry).await()
  const events = new ConversationEventRegistry(ctx)
  ctx.slots.register({
    name: 'root',
    children: {
      'tool.call.toolview': { kind: 'keyed', scope: 'session' },
      'conversation.chat.node': { kind: 'keyed', scope: 'session' },
      'conversation.input.dock': { kind: 'list', scope: 'session' },
    },
  } as never, () => null)
  const locale = new LocaleRuntime(ctx)
  ctx.provide('locale', locale)
  const fiber = ctx.plugin({ inject: [...inject], apply })
  await fiber.await()
  return { ctx, sessionCtx, scope, remote, events, locale, fiber, sources, toggleSource, sessionId }
}

describe('ui-prompt-optimization browser plugin', () => {
  it('declares its browser dependencies', () => {
    expect(inject).toEqual([
      'conversationEvents', 'slots', 'locale', 'sessions', 'workspaces',
      'inputTriggers', 'remote', 'remote.promptOptimization',
    ])
  })

  it('registers all keyed Tool rows, the command Node, and bilingual copy', async () => {
    const b = await bench()
    const toolEntries = b.ctx.slots.entries('tool.call.toolview')
    expect(toolEntries.map(entry => entry.options.key)).toEqual([
      'prompt_optimization_observe',
      'prompt_optimization_hypothesis',
      'prompt_optimization_directive',
      'prompt_optimization_experiment',
      'prompt_optimization_request_gate',
      'prompt_optimization_recover',
    ])
    expect(toolEntries.map(entry => entry.component)).toEqual([
      PromptOptimizationObserveRow,
      PromptOptimizationHypothesisRow,
      PromptOptimizationDirectiveRow,
      PromptOptimizationExperimentRow,
      PromptOptimizationExperimentRow,
      PromptOptimizationExperimentRow,
    ])
    expect(toolEntries.every(entry => entry.locale === NS)).toBe(true)

    const chatEntries = b.ctx.slots.entries('conversation.chat.node')
    expect(chatEntries.map(entry => entry.options.key)).toEqual([
      'prompt-optimization-command-input',
      'prompt-optimization-dataset-imported',
    ])
    expect(chatEntries.map(entry => entry.component)).toEqual([
      PromptOptimizationCommandInputView,
      PromptOptimizationDatasetImportedRow,
    ])
    expect(chatEntries.every(entry => entry.locale === NS)).toBe(true)
    expect(b.events.entries().map(entry => entry.kind)).toEqual([
      'prompt-optimization-command-input',
      'prompt-optimization-dataset-imported',
    ])

    const dockEntry = b.ctx.slots.entries('conversation.input.dock')[0]
    expect(dockEntry?.options).toMatchObject({ id: 'prompt-optimization-dataset-import', order: -10 })
    expect(dockEntry?.component).toBe(PromptOptimizationDatasetImportDock)
    expect(b.sources.has('prompt-dataset')).toBe(true)

    const t = b.locale.bind(NS)
    b.locale.setLocale('zh')
    expect(t('observe.title')).toBe(zh['observe.title'])
    b.locale.setLocale('en')
    expect(t('observe.title')).toBe(en['observe.title'])
    await b.fiber.dispose()
  })

  it('opens the shared @ menu with a draft-stable synthetic span', async () => {
    const b = await bench()
    const entry = b.ctx.slots.entries('conversation.input.dock')[0]
    const injectDock = entry?.inject as ((sessionId: SessionId) => PromptOptimizationDatasetImportDockInjected) | undefined
    const dock = injectDock?.(b.sessionId)
    expect(dock).toBeDefined()

    dock!.openSourcePicker('dev', { draft: 'inspect ', draftRev: 9 } as never)

    expect(dock!.controller.store.getSnapshot().activeSplit).toBe('dev')
    expect(b.toggleSource).toHaveBeenCalledWith('prompt-dataset', {
      trigger: '@', query: '', position: 'inline',
      span: { start: 8, end: 8, draftRev: 9 },
    })
    dock!.openSourcePicker('opt_train', { draft: '   ', draftRev: 10 } as never)
    expect(b.toggleSource).toHaveBeenLastCalledWith('prompt-dataset', {
      trigger: '@', query: '', position: 'leading',
      span: { start: 3, end: 3, draftRev: 10 },
    })
    await b.fiber.dispose()
  })

  it('routes dataset operations through the scoped Remote and surfaces typed failures', async () => {
    const b = await bench()
    const entry = b.ctx.slots.entries('conversation.input.dock')[0]
    const injectDock = entry?.inject as ((sessionId: SessionId) => PromptOptimizationDatasetImportDockInjected) | undefined
    const dock = injectDock?.(b.sessionId)
    expect(dock).toBeDefined()
    const sourceRows = ['opt_train', 'opt_val', 'dev', 'protected'].map((split, index) => ({
      handleId: `dataset-source-${String(index + 1).padStart(64, '0')}`,
      relativePath: `${split}.jsonl`, sizeBytes: 100 + index, statFingerprint: String(index + 1).repeat(64).slice(0, 64),
    }))
    b.remote.listDatasetSources.mockResolvedValue({ ok: true, value: { sources: sourceRows, truncated: false } })
    const preview = {
      schemaVersion: 2, previewId: `dataset-preview-${'a'.repeat(64)}`, studyId: 'study-1',
      workspaceId: 'workspace-1', sourceFingerprint: 'b'.repeat(64), valid: true,
      splits: Object.fromEntries(['opt_train', 'opt_val', 'dev', 'protected'].map(split => [split, {
        sampleCount: 1, lineCount: 1, byteSize: 1, issueCount: 0, issues: [], sourceSha256: 'c'.repeat(64),
      }])),
      overlaps: [], estimatedMinimumBudget: {
        screeningSamples: 1, selectionSamples: 1, developmentSamples: 1, protectedSamples: 1, inferenceRequests: 4,
      },
      budgetShortfalls: [], expiresAt: Date.now() + 1_000,
    }
    b.remote.previewDatasetImport.mockResolvedValue({ ok: true, value: preview })
    b.remote.commitDatasetImport.mockResolvedValue({ ok: true, value: {
      schemaVersion: 1, actionId: `dataset-import-action-${'d'.repeat(64)}`, studyId: 'study-1',
      workspaceId: 'workspace-1', revision: 1,
      sampleCounts: { opt_train: 1, opt_val: 1, dev: 1, protected: 1 }, sourceFingerprint: 'b'.repeat(64),
    } })
    dock!.controller.setStudyId('study-1')
    for (const split of ['opt_train', 'opt_val', 'dev', 'protected'] as const) {
      dock!.controller.beginSelection(split)
      await dock!.controller.listSources('workspace-1' as WorkspaceId, split, new AbortController().signal)
      expect(dock!.controller.selectSource(`${split}.jsonl`)).toBe(true)
    }
    await dock!.controller.preview('workspace-1' as WorkspaceId)
    await dock!.controller.commit()
    expect(b.remote.previewDatasetImport).toHaveBeenCalledOnce()
    expect(b.remote.commitDatasetImport).toHaveBeenCalledOnce()

    b.remote.listDatasetSources.mockResolvedValueOnce({
      ok: false, error: { code: 'INVALID_REQUEST', message: 'bad query' },
    })
    dock!.controller.beginSelection('opt_train')
    await expect(dock!.controller.listSources(
      'workspace-1' as WorkspaceId, 'bad', new AbortController().signal,
    )).rejects.toThrow('promptOptimization.listDatasetSources failed: INVALID_REQUEST: bad query')
    await b.fiber.dispose()
  })

  it('rejects missing Session scopes and removes Session-local controllers on scope disposal', async () => {
    const b = await bench()
    const entry = b.ctx.slots.entries('conversation.input.dock')[0]
    const injectDock = entry?.inject as ((sessionId: SessionId) => PromptOptimizationDatasetImportDockInjected) | undefined
    expect(() => injectDock?.('missing-session' as SessionId)).toThrow('resolved no scope')

    const first = injectDock?.(b.sessionId)
    expect(first).toBeDefined()
    b.scope.mockReturnValueOnce(undefined)
    expect(() => {
      first!.openSourcePicker('dev', { draft: '', draftRev: 1 } as never)
    }).toThrow('resolved no scope')

    await b.sessionCtx.fiber.dispose()
    const replacement = injectDock?.(b.sessionId)
    expect(replacement?.controller).not.toBe(first!.controller)
    await b.fiber.dispose()
  })

  it('withdraws every contribution with the plugin fiber', async () => {
    const b = await bench()
    const t = b.locale.bind(NS)
    const dockEntry = b.ctx.slots.entries('conversation.input.dock')[0]
    const injectDock = dockEntry?.inject as ((sessionId: SessionId) => PromptOptimizationDatasetImportDockInjected) | undefined
    expect(injectDock?.(b.sessionId)).toBeDefined()
    await b.fiber.dispose()

    expect(b.ctx.slots.entries('tool.call.toolview')).toHaveLength(0)
    expect(b.ctx.slots.entries('conversation.chat.node')).toHaveLength(0)
    expect(b.ctx.slots.entries('conversation.input.dock')).toHaveLength(0)
    expect(b.events.entries()).toHaveLength(0)
    expect(b.sources.size).toBe(0)
    expect(t('observe.title')).toBe('observe.title')
    await b.sessionCtx.fiber.dispose()
  })

  it('keeps both dictionaries key-identical', () => {
    expect(Object.keys(en).sort()).toEqual(Object.keys(zh).sort())
  })
})

describe('ui-prompt-optimization node and invariant halves', () => {
  it('keeps the node half inert', () => {
    expect(applyNode).not.toThrow()
  })

  it('registers the package-owned no-op invariant installer', async () => {
    const ctx = new Context()
    await ctx.plugin(InvariantRegistry, { enabled: true })
    const fiber = ctx.plugin(invariant)
    await fiber.await()

    expect(invariant.name).toBe('client-ui-prompt-optimization-invariant')
    expect(invariant.inject).toEqual(['invariants'])
    await fiber.dispose()
  })
})
