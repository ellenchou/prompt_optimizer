/** Browser plugin for durable Prompt Optimization Tool and command presentation. */
import type { ClientContext, ISessions, SessionId, WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import type {} from '@deepseek-ai/dsh-api-remotes/client'
import type {} from '@deepseek-ai/dsh-client-locale/client'
import type {} from '@deepseek-ai/dsh-client-ui-conversation/client'
import type { InputTriggerServiceContract } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type {} from '@deepseek-ai/dsh-client-ui-tool/client'
import type { DatasetImportAction, DatasetImportPreview, DatasetSourceList } from '@deepseek-ai/dsh-prompt-optimization/types'
import { PromptOptimizationCommandInputView } from './PromptOptimizationCommandInputView.tsx'
import { PromptOptimizationDatasetImportDock } from './PromptOptimizationDatasetImportDock.tsx'
import { PromptOptimizationDatasetImportedRow } from './PromptOptimizationDatasetImportedRow.tsx'
import type { PromptOptimizationDatasetImportDockInjected } from './PromptOptimizationDatasetImportDock.tsx'
import { DatasetImportController } from './dataset-import-controller.ts'
import {
  createPromptOptimizationDatasetSource, PROMPT_OPTIMIZATION_DATASET_SOURCE,
} from './dataset-source.ts'
import { PromptOptimizationDirectiveRow } from './PromptOptimizationDirectiveRow.tsx'
import { PromptOptimizationExperimentRow } from './PromptOptimizationExperimentRow.tsx'
import { PromptOptimizationHypothesisRow } from './PromptOptimizationHypothesisRow.tsx'
import { PromptOptimizationObserveRow } from './PromptOptimizationObserveRow.tsx'
import { en, NS, type PromptOptimizationKey, zh } from './locales.ts'
import { promptOptimizationCommandInputDefinition } from './prompt-optimization-command-input.ts'
import { promptOptimizationDatasetImportedDefinition } from './prompt-optimization-dataset-imported.ts'

declare module '@deepseek-ai/dsh-client-ui-slots' {
  interface LocaleNamespaceMap {
    /** Prompt Optimization Tool and command presentation copy. */
    promptOptimization: PromptOptimizationKey
  }
}

/** Required services for replay rows, Session/Workspace ownership, `@` selection, Remote import, and copy. */
export const inject = [
  'conversationEvents', 'slots', 'locale', 'sessions', 'workspaces',
  'inputTriggers', 'remote', 'remote.promptOptimization',
]

/** Register Prompt Optimization dictionaries and durable presentation contributions. */
export function apply(ctx: ClientContext): void {
  ctx.conversationEvents.register(promptOptimizationCommandInputDefinition)
  ctx.conversationEvents.register(promptOptimizationDatasetImportedDefinition)
  ctx.effect(() => ctx.locale.register(NS, { zh, en }), 'ui-prompt-optimization: dictionaries')

  const controllers = new Map<SessionId, DatasetImportController>()
  const sessions = ctx.get('sessions') as unknown as ISessions
  const workspaceFor = (sessionId: SessionId): WorkspaceId | undefined =>
    ctx.workspaces.list.getSnapshot().items.find(workspace => workspace.sessionIds.includes(sessionId))?.workspaceId
  const remoteValue = async <T>(operation: string, result: Promise<
    { readonly ok: true; readonly value: T } | { readonly ok: false; readonly error: { readonly code: string; readonly message: string } }
  >): Promise<T> => {
    const settled = await result
    if (!settled.ok) throw new Error(`${operation} failed: ${settled.error.code}: ${settled.error.message}`)
    return settled.value
  }
  const controllerFor = (sessionId: SessionId): DatasetImportController => {
    const existing = controllers.get(sessionId)
    if (existing !== undefined) return existing
    const actx = sessions.scope(sessionId)
    if (actx === undefined) {
      throw new Error(`ui-prompt-optimization: session "${String(sessionId)}" resolved no scope`)
    }
    const controller = new DatasetImportController({
      listSources: (workspaceId, query, signal): Promise<DatasetSourceList> => remoteValue(
        'promptOptimization.listDatasetSources',
        ctx.remote.promptOptimization.listDatasetSources(sessionId, { workspaceId, query }, signal),
      ),
      preview: (workspaceId, studyId, sources, signal): Promise<DatasetImportPreview> => remoteValue(
        'promptOptimization.previewDatasetImport',
        ctx.remote.promptOptimization.previewDatasetImport(sessionId, { studyId, workspaceId, sources }, signal),
      ),
      commit: (workspaceId, preview, idempotencyKey, signal): Promise<DatasetImportAction> => remoteValue(
        'promptOptimization.commitDatasetImport',
        ctx.remote.promptOptimization.commitDatasetImport(sessionId, {
          studyId: preview.studyId,
          workspaceId,
          previewId: preview.previewId,
          sourceFingerprint: preview.sourceFingerprint,
          idempotencyKey,
        }, signal),
      ),
    })
    controllers.set(sessionId, controller)
    actx.effect(() => () => {
      controller.dispose()
      if (controllers.get(sessionId) === controller) controllers.delete(sessionId)
    }, 'ui-prompt-optimization: dataset import controller')
    return controller
  }
  ctx.effect(() => () => {
    for (const controller of controllers.values()) controller.dispose()
    controllers.clear()
  }, 'ui-prompt-optimization: dataset import controllers')

  const inputTriggers = ctx.get('inputTriggers') as InputTriggerServiceContract
  ctx.effect(() => inputTriggers.registerSource(createPromptOptimizationDatasetSource({
    controllerFor,
    workspaceFor,
  })), 'ui-prompt-optimization: dataset source')

  ctx.slots.inject('conversation.input.dock', () => ctx.slots.register({
    name: 'conversation.input.dock',
    id: 'prompt-optimization-dataset-import',
    order: -10,
    locale: NS,
    inject: (sessionId): {
      controller: DatasetImportController
      openSourcePicker: PromptOptimizationDatasetImportDockInjected['openSourcePicker']
    } => ({
      controller: controllerFor(sessionId),
      openSourcePicker: (split, input) => {
        const workspaceId = workspaceFor(sessionId)
        const controller = controllerFor(sessionId)
        controller.setWorkspace(workspaceId)
        controller.beginSelection(split)
        const actx = sessions.scope(sessionId)
        if (actx === undefined) {
          throw new Error(`ui-prompt-optimization: session "${String(sessionId)}" resolved no scope`)
        }
        inputTriggers.sessionOf(actx).toggleSource(PROMPT_OPTIMIZATION_DATASET_SOURCE, {
          trigger: '@',
          query: '',
          position: input.draft.trim() === '' ? 'leading' : 'inline',
          span: { start: input.draft.length, end: input.draft.length, draftRev: input.draftRev },
        })
      },
    }),
  }, PromptOptimizationDatasetImportDock))

  ctx.slots.inject('tool.call.toolview', () => function* registerToolViews() {
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_observe',
      locale: NS,
    }, PromptOptimizationObserveRow)
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_hypothesis',
      locale: NS,
    }, PromptOptimizationHypothesisRow)
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_directive',
      locale: NS,
    }, PromptOptimizationDirectiveRow)
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_experiment',
      locale: NS,
    }, PromptOptimizationExperimentRow)
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_request_gate',
      locale: NS,
    }, PromptOptimizationExperimentRow)
    yield ctx.slots.register({
      name: 'tool.call.toolview',
      key: 'prompt_optimization_recover',
      locale: NS,
    }, PromptOptimizationExperimentRow)
  }())

  ctx.slots.inject('conversation.chat.node', () => function* registerChatRows() {
    yield ctx.slots.register({
      name: 'conversation.chat.node',
      key: 'prompt-optimization-command-input',
      locale: NS,
    }, PromptOptimizationCommandInputView)
    yield ctx.slots.register({
      name: 'conversation.chat.node',
      key: 'prompt-optimization-dataset-imported',
      locale: NS,
    }, PromptOptimizationDatasetImportedRow)
  }())
}
