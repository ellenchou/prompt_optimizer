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
const ALTERNATIVE_CANDIDATE_PROMPT = 'Explicitly split recognized product brands from model identifiers while preserving complete accessory noun compounds and avoiding splits within known product names.'

const EVALUATION_OUTPUTS = new Map<string, { readonly baseline: string; readonly candidate: string }>([
  ['荣耀magic6手机膜', { baseline: '荣耀magic6/手机膜', candidate: '荣耀/magic6/手机膜' }],
  ['小米手机充电头', { baseline: '小米手机/充电头', candidate: '小米手机/充电头' }],
  ['华为mate60pro手机壳', { baseline: '华为mate60pro/手机壳', candidate: '华为/mate60pro/手机壳' }],
  ['苹果手机充电器', { baseline: '苹果手机/充电器', candidate: '苹果手机/充电器' }],
  ['小米14ultra保护壳', { baseline: '小米14ultra/保护壳', candidate: '小米/14ultra/保护壳' }],
  ['三星手机数据线', { baseline: '三星手机/数据线', candidate: '三星手机/数据线' }],
  ['TOP_SECRET_PROTECTED_SAMPLE', { baseline: 'TOP_SECRET_PROTECTED_SAMPLE', candidate: 'TOP_SECRET/_PROTECTED_SAMPLE' }],
  ['HIDDEN_GUARD_SAMPLE', { baseline: 'HIDDEN_GUARD/_SAMPLE', candidate: 'HIDDEN_GUARD/_SAMPLE' }],
])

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

function resultText(options: GenerateOptions): string {
  for (const message of options.messages.toReversed()) {
    const result = message.content.findLast(block => block.type === 'tool-result')
    if (result === undefined) continue
    return result.content
      .filter(block => block.type === 'text')
      .map(block => block.text)
      .join('')
  }
  return ''
}

function requiredMatch(text: string, pattern: RegExp, description: string): string {
  const value = pattern.exec(text)?.[1]
  if (value === undefined) throw new Error(`mock model did not receive ${description}`)
  return value
}

function userText(options: GenerateOptions): string {
  const message = options.messages.at(-1)
  if (message === undefined) return ''
  return message.content
    .filter(block => block.type === 'text')
    .map(block => block.text)
    .join('')
}

function evaluationOutput(options: GenerateOptions): string | undefined {
  const outputs = EVALUATION_OUTPUTS.get(userText(options))
  if (outputs === undefined) return undefined
  const candidateArm = options.system?.startsWith(CANDIDATE_PROMPT) === true
    || options.system?.startsWith(ALTERNATIVE_CANDIDATE_PROMPT) === true
  return outputs[candidateArm ? 'candidate' : 'baseline']
}

/** Deterministic adapter for the complete two-Candidate funnel and certified Goal completion. */
class PromptOptimizerMockAdapter extends LlmAdapter {
  private agentTurn = 0
  private stopAfterAtomicCommit = false
  private episodeId: string | undefined
  private firstCandidateId: string | undefined
  private secondCandidateId: string | undefined

  override async resolveModel(provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return {
      provider,
      id: model,
      name: model,
      reasoning: { efforts: [{ id: OFF, name: 'Off' }], defaultEffort: OFF },
    }
  }

  async * stream(options: GenerateOptions): AsyncIterable<StreamChunk> {
    const evaluation = evaluationOutput(options)
    if (evaluation !== undefined) {
      yield* textChunks(evaluation)
      return
    }

    if (this.stopAfterAtomicCommit) {
      this.stopAfterAtomicCommit = false
      yield* textChunks('Committed one atomic Prompt Optimization action. Continue from a fresh Kernel observation in the next Goal Round.')
      return
    }

    this.agentTurn += 1
    const observed = resultText(options)
    switch (this.agentTurn) {
      case 1:
        yield* toolCallChunks(1, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1',
          expected_revision: 4,
        })
        return
      case 2:
        if (!/"revision":\s*4/.test(observed)
          || !observed.includes('hypothesis-1')
          || !/"controller":\s*\{\s*"status":\s*"owned"/.test(observed)) {
          throw new Error('mock model did not receive the expected owned revision-4 blind observation')
        }
        this.stopAfterAtomicCommit = true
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
        return
      case 3:
        yield* toolCallChunks(3, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 5,
        })
        return
      case 4:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(4, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 5,
          idempotency_key: 'agent-episode-1',
          operation: 'open_episode',
          hypothesis_id: 'hypothesis-2',
          candidate_limit: 2,
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Open one bounded two-Candidate Episode for the suffix-boundary hypothesis.',
        })
        return
      case 5:
        this.episodeId = requiredMatch(observed, /"episode_id":\s*"(episode-[0-9a-f]{64})"/, 'the open Episode identity')
        yield* toolCallChunks(5, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 6,
        })
        return
      case 6:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(6, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 6,
          idempotency_key: 'agent-candidate-1',
          operation: 'materialize_candidate',
          episode_id: this.episodeId,
          hypothesis_id: 'hypothesis-2',
          parent_candidate_ids: [],
          candidate_prompt: CANDIDATE_PROMPT,
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Materialize the concise Candidate for empirical comparison.',
        })
        return
      case 7:
        this.firstCandidateId = requiredMatch(observed, /"candidate_id":\s*"(candidate-[0-9a-f]{64})"/, 'the first Candidate identity')
        yield* toolCallChunks(7, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 7,
        })
        return
      case 8:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(8, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 7,
          idempotency_key: 'agent-screen-1',
          operation: 'screen_candidate',
          candidate_id: this.firstCandidateId,
          evaluation_profile: 'opt-train-screen-v1',
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Run the inexpensive empirical opt_train Screen for Candidate one.',
        })
        return
      case 9:
        yield* toolCallChunks(9, 'job_output', {
          job_id: requiredMatch(observed, /"job_id":\s*"(prompt-optimization-evaluation-[1-9][0-9]*)"/, 'the first Screen Job identity'),
          wait: true,
          timeout_ms: 5_000,
        })
        return
      case 10:
        yield* toolCallChunks(10, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 9,
        })
        return
      case 11:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(11, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 9,
          idempotency_key: 'agent-candidate-2',
          operation: 'materialize_candidate',
          episode_id: this.episodeId,
          hypothesis_id: 'hypothesis-2',
          parent_candidate_ids: [this.firstCandidateId],
          candidate_prompt: ALTERNATIVE_CANDIDATE_PROMPT,
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Materialize a broader alternative Candidate for the same falsifiable hypothesis.',
        })
        return
      case 12:
        this.secondCandidateId = requiredMatch(observed, /"candidate_id":\s*"(candidate-[0-9a-f]{64})"/, 'the second Candidate identity')
        yield* toolCallChunks(12, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 10,
        })
        return
      case 13:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(13, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 10,
          idempotency_key: 'agent-screen-2',
          operation: 'screen_candidate',
          candidate_id: this.secondCandidateId,
          evaluation_profile: 'opt-train-screen-v1',
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Run the inexpensive empirical opt_train Screen for Candidate two.',
        })
        return
      case 14:
        yield* toolCallChunks(14, 'job_output', {
          job_id: requiredMatch(observed, /"job_id":\s*"(prompt-optimization-evaluation-[1-9][0-9]*)"/, 'the second Screen Job identity'),
          wait: true,
          timeout_ms: 5_000,
        })
        return
      case 15:
        yield* toolCallChunks(15, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 12,
        })
        return
      case 16:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(16, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 12,
          idempotency_key: 'agent-shortlist-1',
          operation: 'select_candidates',
          episode_id: this.episodeId,
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Commit deterministic Screen Top-K after both Candidate Screens settle.',
        })
        return
      case 17:
        yield* toolCallChunks(17, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 13,
        })
        return
      case 18:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(18, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 13,
          idempotency_key: 'agent-selection-1',
          operation: 'evaluate_candidate',
          candidate_id: this.firstCandidateId,
          evaluation_profile: 'selection-v1',
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Collect K=3 opt_val evidence for shortlisted Candidate one.',
        })
        return
      case 19:
        yield* toolCallChunks(19, 'job_output', {
          job_id: requiredMatch(observed, /"job_id":\s*"(prompt-optimization-evaluation-[1-9][0-9]*)"/, 'the first Selection Job identity'),
          wait: true,
          timeout_ms: 5_000,
        })
        return
      case 20:
        yield* toolCallChunks(20, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 15,
        })
        return
      case 21:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(21, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 15,
          idempotency_key: 'agent-selection-2',
          operation: 'evaluate_candidate',
          candidate_id: this.secondCandidateId,
          evaluation_profile: 'selection-v1',
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Collect K=3 opt_val evidence for shortlisted Candidate two.',
        })
        return
      case 22:
        yield* toolCallChunks(22, 'job_output', {
          job_id: requiredMatch(observed, /"job_id":\s*"(prompt-optimization-evaluation-[1-9][0-9]*)"/, 'the second Selection Job identity'),
          wait: true,
          timeout_ms: 5_000,
        })
        return
      case 23:
        yield* toolCallChunks(23, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 17,
        })
        return
      case 24:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(24, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 17,
          idempotency_key: 'agent-finalist-1',
          operation: 'select_finalist',
          episode_id: this.episodeId,
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Select the unique deterministic Pareto finalist from opt_val evidence.',
        })
        return
      case 25:
        yield* toolCallChunks(25, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 18,
        })
        return
      case 26:
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(26, 'prompt_optimization_experiment', {
          study_id: 'segmentation-v1',
          expected_revision: 18,
          idempotency_key: 'agent-development-1',
          operation: 'evaluate_finalist',
          candidate_id: this.firstCandidateId,
          evaluation_profile: 'dev-v1',
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Validate the Pareto finalist on the independent K=3 dev split.',
        })
        return
      case 27:
        yield* toolCallChunks(27, 'job_output', {
          job_id: requiredMatch(observed, /"job_id":\s*"(prompt-optimization-evaluation-[1-9][0-9]*)"/, 'the development Job identity'),
          wait: true,
          timeout_ms: 5_000,
        })
        return
      case 28:
        yield* toolCallChunks(28, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 20,
        })
        return
      case 29:
        if (!observed.includes('"status": "gate_ready"')) {
          throw new Error('mock model did not receive the unique dev-eligible finalist')
        }
        this.stopAfterAtomicCommit = true
        yield* toolCallChunks(29, 'prompt_optimization_request_gate', {
          study_id: 'segmentation-v1',
          expected_revision: 20,
          idempotency_key: 'agent-gate-1',
          candidate_id: this.firstCandidateId,
          evidence_refs: [EVIDENCE_REF],
          rationale: 'Request the protected Gate for the unique dev-eligible finalist.',
        })
        return
      case 30:
        yield* toolCallChunks(30, 'job_output', {
          job_id: requiredMatch(observed, /"job_id":\s*"(prompt-optimization-evaluation-[1-9][0-9]*)"/, 'the protected Gate Job identity'),
          wait: true,
          timeout_ms: 5_000,
        })
        return
      case 31:
        yield* toolCallChunks(31, 'prompt_optimization_observe', {
          study_id: 'segmentation-v1', expected_revision: 22,
        })
        return
      case 32: {
        if (!/"revision":\s*22/.test(observed)
          || !observed.includes('"reason_code": "PROTECTED_THRESHOLDS_MET"')
          || !observed.includes('"promotion"')
          || !observed.includes('"completion_certificate"')) {
          throw new Error('mock model did not receive the expected revision-22 certified promotion observation')
        }
        yield* toolCallChunks(32, 'get_goal', {})
        return
      }
      case 33: {
        const goalId = requiredMatch(observed, /"id":\s*"([^"]+)"/, 'the current Goal identity')
        const goalRevision = Number(requiredMatch(observed, /"revision":\s*([1-9][0-9]*)/, 'the current Goal revision'))
        yield* toolCallChunks(33, 'update_goal', {
          goal_id: goalId,
          revision: goalRevision,
          action: 'complete',
        })
        return
      }
      case 34: {
        if (!/"phase":\s*"complete"/.test(observed)) {
          throw new Error('mock model did not receive the completed Goal')
        }
        yield* textChunks('Completed one governed two-Candidate Episode: both Candidates passed opt_train Screen, entered deterministic Top-K, and completed K=3 opt_val Selection. The Kernel selected one Pareto finalist, completed K=3 independent dev evaluation, received one-shot human approval, passed the protected Gate, atomically promoted the finalist, and issued a matching Completion Certificate at revision 22. After re-observation, the Certificate policy revalidated the current Session, Goal, and objective before the Goal was marked complete. Only aggregate evidence, durable identities, and public Certificate hashes were reported.')
        return
      }
      default:
        throw new Error(`mock model received unexpected agent turn ${this.agentTurn}`)
    }
  }
}

export const name = 'prompt-optimizer-mock-llm'
export const inject = ['llm']

/** Register the deterministic evidence-grade Candidate funnel adapter. */
export function apply(ctx: Context): void {
  ctx.llm.registerAdapter(['prompt-optimizer-mock'], new PromptOptimizerMockAdapter())
}
