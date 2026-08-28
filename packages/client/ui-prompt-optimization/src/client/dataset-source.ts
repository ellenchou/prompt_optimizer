/** `@` source that lets the Prompt Optimization import dock select Workspace JSONL files. */
import type { SessionId, WorkspaceId } from '@deepseek-ai/dsh-client-runtime/client'
import type { InputTriggerSource } from '@deepseek-ai/dsh-client-ui-input-trigger/client'
import type { DatasetImportController } from './dataset-import-controller.ts'

/** Stable input-trigger source name used by the programmatic import launcher. */
export const PROMPT_OPTIMIZATION_DATASET_SOURCE = 'prompt-dataset'

/** Dependencies needed to route one global source to its Session-local controller. */
export interface PromptOptimizationDatasetSourceDeps {
  /** Resolve the controller for an Agent-backed client Session. */
  controllerFor(sessionId: SessionId): DatasetImportController
  /** Resolve the Workspace currently accounting for the Session. */
  workspaceFor(sessionId: SessionId): WorkspaceId | undefined
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${Math.ceil(bytes / 1024)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`
}

/**
 * Create the display-only `@` candidate source. Opaque handles stay in the
 * controller and never enter candidate labels, draft references, or clipboard text.
 * @param deps - Session and Workspace resolvers owned by the browser plugin.
 * @returns an Input Trigger source whose picks are handled outside the draft.
 */
export function createPromptOptimizationDatasetSource(
  deps: PromptOptimizationDatasetSourceDeps,
): InputTriggerSource {
  return {
    trigger: '@',
    name: PROMPT_OPTIMIZATION_DATASET_SOURCE,
    order: 30,
    async candidates(session, request) {
      const controller = deps.controllerFor(session.sessionId)
      if (!controller.hasActiveSelection()) return []
      const workspaceId = deps.workspaceFor(session.sessionId)
      if (workspaceId === undefined) throw new Error('This Prompt Optimization Session is not attached to a Workspace.')
      const sources = await controller.listSources(workspaceId, request.query, request.signal)
      return sources.map(source => ({
        name: source.relativePath,
        description: formatBytes(source.sizeBytes),
      }))
    },
    onPick({ candidate, session }) {
      deps.controllerFor(session.sessionId).selectSource(candidate.name)
      return 'handled'
    },
  }
}
