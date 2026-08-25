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
const EVIDENCE_REF = `artifact:sha256:${'b'.repeat(64)}`
const CANDIDATE_PROMPT = 'Segment compound product-model suffixes as one unit unless aggregate evidence identifies an explicit lexical boundary.'
const BASELINE_SELECTION_OUTPUT = JSON.stringify({
  outputs: [
    { sample_id: 'selection-target-1', segments: ['华为mate60pro', '手机壳'] },
    { sample_id: 'selection-guard-1', segments: ['苹果手机', '充电器'] },
  ],
})
const CANDIDATE_SELECTION_OUTPUT = JSON.stringify({
  outputs: [
    { sample_id: 'selection-target-1', segments: ['华为', 'mate60pro', '手机壳'] },
    { sample_id: 'selection-guard-1', segments: ['苹果手机', '充电器'] },
  ],
})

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

function textChunks(text: string): StreamChunk[] {
  return [
    { type: 'block-start', index: 0, blockType: 'text' },
    { type: 'text-delta', index: 0, text },
    { type: 'block-end', index: 0, block: { type: 'text', text } },
    { type: 'usage', usage: { inputTokens: 20, outputTokens: 20 } },
    { type: 'finish', reason: { kind: 'stop' } },
  ]
}

/** Deterministic adapter for one hypothesis, Candidate, Screen, and Selection Evaluation. */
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
    if (options.system?.includes('Evaluation protocol: return exactly one JSON object')) {
      yield* textChunks(options.system.startsWith(CANDIDATE_PROMPT)
        ? CANDIDATE_SELECTION_OUTPUT
        : BASELINE_SELECTION_OUTPUT)
      return
    }

    const history = JSON.stringify(options.messages)
    const lastResult = options.messages.at(-1)?.content.find(block => block.type === 'tool-result')
    if (lastResult === undefined) {
      yield* toolCallChunks(1, 'prompt_optimization_observe', {
        study_id: 'segmentation-v1',
        expected_revision: 4,
      })
      return
    }

    const observed = lastResult.content
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')
    if (observed.includes('"previous_revision": 4')
      && observed.includes('"new_revision": 5')
      && observed.includes('hypothesis-action-')) {
      yield* toolCallChunks(3, 'prompt_optimization_observe', {
        study_id: 'segmentation-v1',
        expected_revision: 5,
      })
      return
    }
    if (/"revision":\s*5/.test(observed)
      && observed.includes('hypothesis-2')
      && observed.includes('"candidates": []')) {
      yield* toolCallChunks(4, 'prompt_optimization_experiment', {
        study_id: 'segmentation-v1',
        expected_revision: 5,
        idempotency_key: 'agent-candidate-1',
        operation: 'materialize_candidate',
        hypothesis_id: 'hypothesis-2',
        parent_candidate_ids: [],
        candidate_prompt: CANDIDATE_PROMPT,
        evidence_refs: [EVIDENCE_REF],
        rationale: 'Materialize one bounded Prompt that directly tests the proposed suffix-boundary hypothesis.',
      })
      return
    }
    if (observed.includes('"previous_revision": 5')
      && observed.includes('"new_revision": 6')
      && observed.includes('candidate-action-')) {
      yield* toolCallChunks(5, 'prompt_optimization_observe', {
        study_id: 'segmentation-v1',
        expected_revision: 6,
      })
      return
    }
    if (/"revision":\s*6/.test(observed)
      && observed.includes('hypothesis-2')
      && observed.includes('candidate-')
      && observed.includes('"used": 8')) {
      const candidateId = /"candidate_id":\s*"(candidate-[0-9a-f]{64})"/.exec(observed)?.[1]
      if (candidateId === undefined) throw new Error('mock model did not receive a Candidate identity')
      yield* toolCallChunks(6, 'prompt_optimization_experiment', {
        study_id: 'segmentation-v1',
        expected_revision: 6,
        idempotency_key: 'agent-screen-1',
        operation: 'screen_candidate',
        candidate_id: candidateId,
        evaluation_profile: 'static-v1',
        evidence_refs: [EVIDENCE_REF],
        rationale: 'Run one deterministic structural Screen before choosing the next research action.',
      })
      return
    }
    if ((observed.includes('"operation": "screen_candidate"')
      || observed.includes('"operation": "evaluate_candidate"'))
      && observed.includes('"job_id": "prompt-optimization-evaluation-')) {
      const jobId = /"job_id":\s*"(prompt-optimization-evaluation-[1-9][0-9]*)"/.exec(observed)?.[1]
      if (jobId === undefined) throw new Error('mock model did not receive the Evaluation Job identity')
      yield* toolCallChunks(observed.includes('evaluate_candidate') ? 10 : 7, 'job_output', {
        job_id: jobId, wait: true, timeout_ms: 5_000,
      })
      return
    }
    if (observed.includes('"evaluation_run_id"')
      && observed.includes('"status":"completed"')
      && observed.includes('[status: completed')) {
      const selectionCompleted = history.includes('evaluate_candidate')
      yield* toolCallChunks(selectionCompleted ? 11 : 8, 'prompt_optimization_observe', {
        study_id: 'segmentation-v1',
        expected_revision: selectionCompleted ? 10 : 8,
      })
      return
    }
    if (/"revision":\s*8/.test(observed)
      && observed.includes('"evaluations"')
      && observed.includes('"status": "completed"')
      && observed.includes('"static_screen_pass_bps"')) {
      const candidateId = /"candidate_id":\s*"(candidate-[0-9a-f]{64})"/.exec(observed)?.[1]
      if (candidateId === undefined) throw new Error('mock model did not receive a screened Candidate identity')
      yield* toolCallChunks(9, 'prompt_optimization_experiment', {
        study_id: 'segmentation-v1',
        expected_revision: 8,
        idempotency_key: 'agent-selection-1',
        operation: 'evaluate_candidate',
        candidate_id: candidateId,
        evaluation_profile: 'selection-v1',
        evidence_refs: [EVIDENCE_REF],
        rationale: 'Compare the screened Candidate against the frozen checkpoint on trusted Selection data.',
      })
      return
    }
    if (/"revision":\s*10/.test(observed)
      && observed.includes('"evaluation_scope": "selection"')
      && observed.includes('"target_delta_f1_bps"')) {
      const reply = 'Committed hypothesis-2, materialized one Candidate, completed its static Screen and paired Selection Evaluation Jobs, and re-observed segmentation-v1 at revision 10. The Kernel persisted aggregate Selection deltas and committed the reserved episodes, model_calls, and selection_samples budgets. No protected evaluation, Gate, promotion, or Goal completion occurred.'
      yield { type: 'block-start', index: 0, blockType: 'text' }
      yield { type: 'text-delta', index: 0, text: reply }
      yield { type: 'block-end', index: 0, block: { type: 'text', text: reply } }
      yield { type: 'usage', usage: { inputTokens: 50, outputTokens: 60 } }
      yield { type: 'finish', reason: { kind: 'stop' } }
      return
    }
    if (!/"revision":\s*4/.test(observed)
      || !observed.includes('hypothesis-1')
      || !/"controller":\s*\{\s*"status":\s*"owned"/.test(observed)) {
      throw new Error('mock model did not receive the expected owned revision-4 blind observation')
    }
    yield* toolCallChunks(2, 'prompt_optimization_hypothesis', {
      study_id: 'segmentation-v1',
      expected_revision: 4,
      idempotency_key: 'agent-propose-1',
      operation: 'propose',
      hypothesis_id: 'hypothesis-2',
      statement: 'Adding explicit compound-noun counterexamples should reduce over-segmentation.',
      falsification_condition: 'Reject when the model-suffix cluster score does not improve by 50 bps.',
      target_cluster_ids: ['cluster-model-suffix'],
      evidence_refs: [EVIDENCE_REF],
      rationale: 'Cluster evidence shows suffix boundaries dominate remaining failures.',
    })
  }
}

export const name = 'prompt-optimizer-mock-llm'
export const inject = ['llm']

/** Register the deterministic Controller-owned Screen and Selection adapter. */
export function apply(ctx: Context): void {
  ctx.llm.registerAdapter(['prompt-optimizer-mock'], new PromptOptimizerMockAdapter())
}
