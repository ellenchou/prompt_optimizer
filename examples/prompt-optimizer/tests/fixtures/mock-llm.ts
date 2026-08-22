import type { Context } from '@deepseek-ai/cordis'
import {
  CallId,
  LlmAdapter,
  ReasoningEffortId,
  type GenerateOptions,
  type LlmResolvedModelInfo,
  type StreamChunk,
} from '@deepseek-ai/dsh-llm'

const OFF = ReasoningEffortId('off')

function toolCallChunks(callIndex: number, name: string, args: Record<string, unknown>): StreamChunk[] {
  const callId = CallId(`call-${callIndex}`)
  const serialized = JSON.stringify(args)
  return [
    { type: 'block-start', index: 0, blockType: 'tool-call' },
    { type: 'tool-call-delta', index: 0, id: callId, name, argumentsDelta: serialized },
    { type: 'block-end', index: 0, block: { type: 'tool-call', id: callId, name, arguments: serialized } },
    { type: 'usage', usage: { inputTokens: 20, outputTokens: 8 } },
    { type: 'finish', reason: { kind: 'tool-calls' } },
  ]
}

/** Deterministic keyless adapter: observe, commit one hypothesis, then re-observe the new revision. */
class PromptOptimizerMockAdapter extends LlmAdapter {
  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {
      provider,
      id: model,
      name: model,
      reasoning: { efforts: [{ id: OFF, name: 'Off' }], defaultEffort: OFF },
    }
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const lastResult = options.messages.at(-1)?.content.find(block => block.type === 'tool-result')
    if (lastResult === undefined) {
      yield* toolCallChunks(1, 'prompt_optimization_observe', { study_id: 'segmentation-v1', expected_revision: 3 })
      return
    }

    const observed = lastResult.content
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')
    if (observed.includes('\"previous_revision\": 3') && observed.includes('\"new_revision\": 4') && observed.includes('hypothesis-action-')) {
      yield* toolCallChunks(3, 'prompt_optimization_observe', { study_id: 'segmentation-v1', expected_revision: 4 })
      return
    }
    if (/"revision":\s*4/.test(observed) && observed.includes('hypothesis-2')) {
      const reply = 'Committed hypothesis-2 and re-observed segmentation-v1 at revision 4. The kernel enforced the revision fence; still no experiment execution, candidate generation, budget spend, protected-data access, or promotion occurred.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: reply }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
      yield { type: 'usage', usage: { inputTokens: 40, outputTokens: 35 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (!/"revision":\s*3/.test(observed) || !observed.includes('hypothesis-1')) {
      throw new Error('mock model did not receive the expected revision-3 blind observation')
    }
    yield* toolCallChunks(2, 'prompt_optimization_hypothesis', {
      study_id: 'segmentation-v1',
      expected_revision: 3,
      idempotency_key: 'agent-propose-1',
      operation: 'propose',
      hypothesis_id: 'hypothesis-2',
      statement: 'Adding explicit compound-noun counterexamples should reduce over-segmentation.',
      falsification_condition: 'Reject when the model-suffix cluster score does not improve by 50 bps.',
      target_cluster_ids: ['cluster-model-suffix'],
      evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
      rationale: 'Cluster evidence shows suffix boundaries dominate remaining failures.',
    })
  }
}

export const name = 'prompt-optimizer-mock-llm'
export const inject = ['llm']

/** Register the deterministic hypothesis-write adapter. */
export function apply(ctx: Context): void {
  ctx.llm.registerAdapter(['prompt-optimizer-mock'], new PromptOptimizerMockAdapter())
}
