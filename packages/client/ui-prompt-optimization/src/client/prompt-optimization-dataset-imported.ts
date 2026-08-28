import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-runtime/client'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'

/** Redacted durable dataset import fields projected into the conversation. */
export interface PromptOptimizationDatasetImportedData {
  readonly actionId: SessionEvent<'prompt-optimization/datasets-imported'>['data']['actionId']
  readonly studyId: SessionEvent<'prompt-optimization/datasets-imported'>['data']['studyId']
  readonly revision: number
  readonly workspaceId: SessionEvent<'prompt-optimization/datasets-imported'>['data']['workspaceId']
  readonly sampleCounts: SessionEvent<'prompt-optimization/datasets-imported'>['data']['sampleCounts']
  readonly time: number
}

declare module '@deepseek-ai/dsh-client-ui-conversation/client' {
  interface ChatNodeDataMap {
    /** Human-authorized immutable dataset import. */
    'prompt-optimization-dataset-imported': PromptOptimizationDatasetImportedData
  }
}

interface PromptOptimizationDatasetImportedState extends PromptOptimizationDatasetImportedData {
  readonly seq: number
}

/** Durable dataset-import event projection for reload-stable chat presentation. */
export const promptOptimizationDatasetImportedDefinition:
ConversationNodeDefinition<PromptOptimizationDatasetImportedState> = {
  kind: 'prompt-optimization-dataset-imported',
  target: 'chat',
  match: event => event.type === 'prompt-optimization/datasets-imported'
    ? { id: String(event.data.actionId), role: 'start' }
    : null,
  start: (_context, match) => {
    if (match.event.type !== 'prompt-optimization/datasets-imported') {
      throw new Error('prompt-optimization-dataset-imported start requires its dataset import event')
    }
    return {
      actionId: match.event.data.actionId,
      studyId: match.event.data.studyId,
      revision: match.event.data.revision,
      workspaceId: match.event.data.workspaceId,
      sampleCounts: match.event.data.sampleCounts,
      seq: match.event.seq,
      time: match.event.time,
    }
  },
  update: context => context.state,
  buildViewNode: (context) => {
    if (context.state === undefined) return null
    return {
      key: context.key,
      kind: 'prompt-optimization-dataset-imported',
      id: context.id,
      target: 'chat',
      anchorSeq: context.state.seq,
      location: context.start?.location ?? { kind: 'unresolved' },
      visibility: 'visible',
      data: {
        actionId: context.state.actionId,
        studyId: context.state.studyId,
        revision: context.state.revision,
        workspaceId: context.state.workspaceId,
        sampleCounts: context.state.sampleCounts,
        time: context.state.time,
      },
    }
  },
}
