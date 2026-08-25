import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runPromptOptimizerScenario } from './harness.ts'

const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'

describe('Prompt Optimization Controller-owned Selection Evaluation vertical slice', () => {
  it('runs attach -> hypothesis -> Candidate -> Screen -> Selection and verifies durable state', async () => {
    const result = await runPromptOptimizerScenario()

    expect(result.stderr).toBe('')
    expect(result.stdout).not.toContain(SECRET)
    expect(result.persisted).not.toContain(SECRET)
    for (const selectionInput of ['华为mate60pro手机壳', '苹果手机充电器']) {
      expect(result.stdout).not.toContain(selectionInput)
      expect(result.persisted).not.toContain(selectionInput)
    }
    expect(result.evidence.event_types).toContain('prompt-optimization/controller-change')
    expect(result.evidence.event_types.filter(type =>
      type === 'prompt-optimization/evaluation-llm-request')).toHaveLength(2)
    expect(result.evidence.tool_calls.map(call => call.name)).toEqual([
      'prompt_optimization_observe',
      'prompt_optimization_hypothesis',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
    ])
    expect(result.evidence.protection_flags_false).toBe(true)
    expect(result.evidence.persistence).toMatchObject({
      controller_change_count: 1,
      evaluation_job_count: 2,
      evaluation_llm_request_count: 2,
      tool_call_count: 11,
      tool_result_count: 11,
    })
    expect(result.evidence.artifact_store).toMatchObject({
      object_count: 5,
      content_hash_matches: true,
      content_matches_candidate_prompt: true,
      checkpoint_prompt_count: 1,
      selection_manifest_count: 1,
      evaluation_evidence_count: 2,
      all_content_hashes_match: true,
    })
    expect(result.evidence.database).toMatchObject({
      schema_version: 7,
      study_revision: 10,
      controller_leases: [{ generation: 1, status: 'active', acquired_revision: 4, ended_revision: null }],
      controller_actions: [{ operation: 'acquire', expected_revision: 3, committed_revision: 4 }],
      hypotheses: [
        { hypothesis_id: 'hypothesis-1', status: 'active' },
        { hypothesis_id: 'hypothesis-2', status: 'proposed' },
      ],
      hypothesis_actions: [{
        hypothesis_id: 'hypothesis-2',
        operation: 'propose',
        controller_generation: 1,
        expected_revision: 4,
        committed_revision: 5,
      }],
      candidate_actions: [{
        operation: 'materialize_candidate',
        hypothesis_id: 'hypothesis-2',
        status: 'committed',
        controller_generation: 1,
        expected_revision: 5,
        committed_revision: 6,
        request_contains_prompt_content: false,
      }],
      candidates: [{
        hypothesis_id: 'hypothesis-2',
        status: 'materialized',
        generation: 1,
        created_revision: 6,
      }],
      candidate_parents: [],
      evaluation_runs: [
        {
          evaluation_scope: 'screen', evaluation_profile: 'static-v1', status: 'completed',
          current_attempt: 1, reason_code: null, created_revision: 7, settled_revision: 8,
        },
        {
          evaluation_scope: 'selection', evaluation_profile: 'selection-v1', status: 'completed',
          current_attempt: 1, selection_manifest_id: 'selection-segmentation-v1',
          evaluator_provider: 'prompt-optimizer-mock', evaluator_model: 'prompt-optimizer-mock',
          evaluator_max_tokens: 4096, evaluator_reasoning_effort: 'off',
          reason_code: null, created_revision: 9, settled_revision: 10,
        },
      ],
      evaluation_actions: [
        {
          operation: 'screen_candidate', attempt: 1, status: 'completed',
          job_id: 'prompt-optimization-evaluation-1', expected_revision: 6, committed_revision: 7,
        },
        {
          operation: 'evaluate_candidate', attempt: 1, status: 'completed',
          job_id: 'prompt-optimization-evaluation-2', expected_revision: 8, committed_revision: 9,
        },
      ],
      budget_reservations: [
        { budget_name: 'episodes', amount: 1, committed_amount: 1, released_amount: 0, status: 'committed', created_revision: 7, settled_revision: 8 },
        { budget_name: 'episodes', amount: 1, committed_amount: 1, released_amount: 0, status: 'committed', created_revision: 9, settled_revision: 10 },
        { budget_name: 'model_calls', amount: 2, committed_amount: 2, released_amount: 0, status: 'committed', created_revision: 9, settled_revision: 10 },
        { budget_name: 'selection_samples', amount: 4, committed_amount: 4, released_amount: 0, status: 'committed', created_revision: 9, settled_revision: 10 },
      ],
      evaluation_call_results: [
        { arm: 'baseline', repeat_index: 1, created_attempt: 1 },
        { arm: 'candidate', repeat_index: 1, created_attempt: 1 },
      ],
      budgets: [
        { name: 'episodes', hard_limit: 8, used: 4 },
        { name: 'candidates', hard_limit: 32, used: 8 },
        { name: 'model_calls', hard_limit: 20, used: 2 },
        { name: 'selection_samples', hard_limit: 100, used: 4 },
      ],
    })
    expect(result.evidence.database.artifact_objects).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'checkpoint_prompt', media_type: 'text/plain; charset=utf-8' }),
      expect.objectContaining({ kind: 'selection_manifest', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'candidate_prompt', media_type: 'text/plain; charset=utf-8' }),
      expect.objectContaining({ kind: 'evaluation_evidence', media_type: 'application/json; charset=utf-8' }),
    ]))
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
