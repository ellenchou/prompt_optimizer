import { describe, expect, it } from 'vitest'
import { LOADER_SMOKE_TEST_TIMEOUT_MS, runPromptOptimizerScenario } from './harness.ts'

const PRIVATE_INPUTS = [
  '荣耀magic6手机膜',
  '小米手机充电头',
  '华为mate60pro手机壳',
  '苹果手机充电器',
  '小米14ultra保护壳',
  '三星手机数据线',
  'TOP_SECRET_PROTECTED_SAMPLE',
  'HIDDEN_GUARD_SAMPLE',
]

function parseEvaluatorIdentity(value: string | null): Record<string, unknown> {
  const parsed: unknown = JSON.parse(value ?? '{}')
  return typeof parsed === 'object' && parsed !== null ? parsed as Record<string, unknown> : {}
}

describe('Prompt Optimization evidence-grade Candidate funnel', () => {
  it('runs two Candidates through certified promotion and completes the bound Goal', async () => {
    const result = await runPromptOptimizerScenario()

    expect(result.stderr).toBe('')
    for (const privateInput of PRIVATE_INPUTS) {
      expect(result.stdout).not.toContain(privateInput)
      expect(result.persisted).not.toContain(privateInput)
    }
    expect(result.evidence.event_types).toContain('prompt-optimization/controller-change')
    expect(result.evidence.event_types.filter(type =>
      type === 'prompt-optimization/screen-evaluation-llm-request')).toHaveLength(4)
    expect(result.evidence.event_types.filter(type =>
      type === 'prompt-optimization/evaluation-llm-request')).toHaveLength(12)
    expect(result.evidence.event_types.filter(type =>
      type === 'prompt-optimization/development-evaluation-llm-request')).toHaveLength(6)
    expect(result.evidence.event_types.filter(type =>
      type === 'prompt-optimization/protected-evaluation-llm-request')).toHaveLength(6)
    expect(result.evidence.tool_calls.map(call => call.name)).toEqual([
      'prompt_optimization_observe',
      'prompt_optimization_hypothesis',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_request_gate',
      'job_output',
      'prompt_optimization_observe',
      'get_goal',
      'update_goal',
    ])
    expect(result.evidence.protection_flags_false).toBe(true)
    expect(result.evidence.persistence).toMatchObject({
      controller_change_count: 1,
      evaluation_job_count: 6,
      screen_evaluation_llm_request_count: 4,
      evaluation_llm_request_count: 12,
      development_evaluation_llm_request_count: 6,
      protected_evaluation_llm_request_count: 6,
      approval_asked_count: 1,
      approval_decided_count: 1,
      goal_round_count: 13,
      tool_call_count: 33,
      tool_result_count: 33,
    })
    expect(result.evidence.artifact_store).toMatchObject({
      object_count: 18,
      content_hash_matches: true,
      content_matches_candidate_prompt: true,
      checkpoint_prompt_count: 1,
      screen_manifest_count: 1,
      selection_manifest_count: 1,
      dev_manifest_count: 1,
      protected_manifest_count: 1,
      candidate_prompt_count: 2,
      evaluation_evidence_count: 4,
      causal_evidence_count: 2,
      pareto_report_count: 2,
      finalist_evaluation_evidence_count: 1,
      finalist_report_count: 1,
      protected_evaluation_evidence_count: 1,
      all_content_hashes_match: true,
    })

    const database = result.evidence.database
    expect(database).toMatchObject({
      schema_version: 18,
      study_revision: 22,
      controller_leases: [{ generation: 1, status: 'active', acquired_revision: 4, ended_revision: null }],
      controller_actions: [{ operation: 'acquire', expected_revision: 3, committed_revision: 4 }],
      hypotheses: [
        { hypothesis_id: 'hypothesis-1', status: 'active' },
        { hypothesis_id: 'hypothesis-2', status: 'supported' },
      ],
      hypothesis_actions: [{
        hypothesis_id: 'hypothesis-2', operation: 'propose', controller_generation: 1,
        expected_revision: 4, committed_revision: 5,
      }],
      episode_actions: [{
        operation: 'open_episode', hypothesis_id: 'hypothesis-2', candidate_limit: 2,
        controller_generation: 1, expected_revision: 5, committed_revision: 6,
      }],
      candidate_actions: [
        {
          operation: 'materialize_candidate', hypothesis_id: 'hypothesis-2',
          candidate_ordinal: 1, status: 'committed', controller_generation: 1,
          expected_revision: 6, committed_revision: 7, request_contains_prompt_content: false,
        },
        {
          operation: 'materialize_candidate', hypothesis_id: 'hypothesis-2',
          candidate_ordinal: 2, status: 'committed', controller_generation: 1,
          expected_revision: 9, committed_revision: 10, request_contains_prompt_content: false,
        },
      ],
      candidates: [
        { hypothesis_id: 'hypothesis-2', candidate_ordinal: 1, status: 'promoted', generation: 1, created_revision: 7 },
        { hypothesis_id: 'hypothesis-2', candidate_ordinal: 2, status: 'pareto_rejected', generation: 2, created_revision: 10 },
      ],
      candidate_pool_actions: [
        { operation: 'select_candidates', expected_revision: 12, committed_revision: 13 },
        { operation: 'select_finalist', expected_revision: 17, committed_revision: 18 },
      ],
      finalist_decisions: [{
        decision: 'eligible', reason_code: 'FINALIST_THRESHOLDS_MET', gate_band: 'mid',
        reason_codes: [], committed_revision: 20,
      }],
      continuation_directives: [],
      gate_decisions: [{
        decision: 'pass', reason_code: 'PROTECTED_THRESHOLDS_MET', repeat_count: 3,
        committed_revision: 22,
      }],
      promotions: [{ promoted_revision: 22 }],
      completion_certificates: [{
        study_id: 'segmentation-v1', study_revision: 22,
        terminal_state: 'completed', outcome: 'promoted',
      }],
      budgets: [
        { name: 'episodes', hard_limit: 8, used: 7 },
        { name: 'candidates', hard_limit: 32, used: 9 },
        { name: 'model_calls', hard_limit: 32, used: 28 },
        { name: 'selection_samples', hard_limit: 100, used: 24 },
        { name: 'gate_requests', hard_limit: 4, used: 1 },
        { name: 'protected_runs', hard_limit: 4, used: 1 },
        { name: 'screening_samples', hard_limit: 100, used: 8 },
        { name: 'development_samples', hard_limit: 200, used: 12 },
      ],
    })
    expect(database.episodes).toHaveLength(1)
    expect(database.episodes[0]).toMatchObject({
      hypothesis_id: 'hypothesis-2', status: 'finalist_selected', candidate_limit: 2,
      selected_candidate_id: database.candidates[0]?.candidate_id, created_revision: 6,
    })
    expect(database.candidate_parents).toEqual([{
      candidate_id: database.candidates[1]?.candidate_id,
      position: 0,
      parent_candidate_id: database.candidates[0]?.candidate_id,
    }])
    expect(database.candidate_rankings).toHaveLength(4)
    expect(database.candidate_rankings.filter(ranking => ranking.stage === 'screen' && ranking.selected === 1))
      .toHaveLength(2)
    expect(database.candidate_rankings.filter(ranking => ranking.stage === 'pareto' && ranking.frontier === 1))
      .toEqual([expect.objectContaining({ candidate_id: database.candidates[0]?.candidate_id, rank: 1 })])
    expect(database.causal_ledger_entries).toHaveLength(2)
    expect(database.causal_ledger_entries).toEqual(expect.arrayContaining([
      expect.objectContaining({ hypothesis_id: 'hypothesis-2', hypothesis_outcome: 'supported', aligned_sample_count: 2 }),
    ]))
    expect(database.evaluation_runs.map(run => [run.evaluation_scope, run.evaluation_profile])).toEqual([
      ['screen', 'opt-train-screen-v1'],
      ['screen', 'opt-train-screen-v1'],
      ['selection', 'selection-v1'],
      ['selection', 'selection-v1'],
      ['development', 'dev-v1'],
      ['protected', 'protected-v1'],
    ])
    expect(database.evaluation_runs.every(run => run.status === 'completed' && run.current_attempt === 1)).toBe(true)
    expect(database.evaluation_runs.every((run) => {
      const identity = parseEvaluatorIdentity(run.evaluator_execution_identity_json)
      return run.evaluator_backend_id === 'online_evaluator'
        && run.evaluator_evidence_grade === 'authoritative'
        && run.evaluator_execution_mode === 'online'
        && identity.provider === 'prompt-optimizer-mock'
        && identity.model === 'prompt-optimizer-mock'
    })).toBe(true)
    expect(database.evaluation_actions.map(action => [action.operation, action.expected_revision, action.committed_revision])).toEqual([
      ['screen_candidate', 7, 8],
      ['screen_candidate', 10, 11],
      ['evaluate_candidate', 13, 14],
      ['evaluate_candidate', 15, 16],
      ['evaluate_finalist', 18, 19],
      ['request_gate', 20, 21],
    ])
    expect(database.budget_reservations).toHaveLength(18)
    expect(database.budget_reservations.every(reservation =>
      reservation.status === 'committed'
      && reservation.amount === reservation.committed_amount
      && reservation.released_amount === 0)).toBe(true)
    expect(database.evaluation_call_results).toHaveLength(28)
    expect(database.evaluation_call_results.every(result => result.created_attempt === 1)).toBe(true)

    expect(database.artifact_objects).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'checkpoint_prompt', media_type: 'text/plain; charset=utf-8' }),
      expect.objectContaining({ kind: 'screen_manifest', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'selection_manifest', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'dev_manifest', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'protected_manifest', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'candidate_prompt', media_type: 'text/plain; charset=utf-8' }),
      expect.objectContaining({ kind: 'evaluation_evidence', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'causal_evidence', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'pareto_report', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'finalist_evaluation_evidence', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'finalist_report', media_type: 'application/json; charset=utf-8' }),
      expect.objectContaining({ kind: 'protected_evaluation_evidence', media_type: 'application/json; charset=utf-8' }),
    ]))
    const decision = database.gate_decisions[0]
    const promotion = database.promotions[0]
    const finalist = database.finalist_decisions[0]
    expect(decision).toBeDefined()
    expect(promotion).toBeDefined()
    expect(finalist).toBeDefined()
    expect(promotion?.candidate_id).toBe(finalist?.candidate_id)
    expect(promotion?.candidate_id).toBe(decision?.candidate_id)
    expect(promotion?.evaluation_run_id).toBe(decision?.evaluation_run_id)
    expect(promotion?.protected_decision_hash).toBe(decision?.decision_hash)
    const certificate = database.completion_certificates[0]
    expect(database.completion_certificates).toHaveLength(1)
    expect(certificate).toMatchObject({
      study_id: 'segmentation-v1', study_revision: 22,
      terminal_state: 'completed', outcome: 'promoted',
      candidate_id: promotion?.candidate_id,
      evaluation_run_id: promotion?.evaluation_run_id,
    })
    if (certificate?.outcome !== 'promoted') throw new Error('expected promotion completion certificate')
    expect(typeof certificate.goal_id).toBe('string')
    expect(typeof certificate.harness_session_id).toBe('string')
    expect(certificate.certificate_id).toBe(`completion-certificate-${certificate.certificate_sha256}`)
    expect(certificate.protected_decision_sha256).toBe(decision?.decision_hash)

    const finalObservation = result.evidence.tool_results.filter(value => value.revision === 22).at(-1)
    expect(finalObservation?.revision).toBe(22)
    expect(finalObservation?.causal_ledger).toEqual(expect.arrayContaining([
      expect.objectContaining({ hypothesis_outcome: 'supported' }),
    ]))
    expect(finalObservation?.finalist_decisions).toEqual([
      expect.objectContaining({ decision: 'eligible', reason_code: 'FINALIST_THRESHOLDS_MET' }),
    ])
    expect(finalObservation?.promotion).toMatchObject({ candidate_id: promotion?.candidate_id })
    expect(finalObservation?.completion_certificate).toMatchObject({
      certificate_id: certificate?.certificate_id,
      candidate_id: promotion?.candidate_id,
      evaluation_run_id: promotion?.evaluation_run_id,
      goal_id: certificate?.goal_id,
    })
    const finalGoal = result.evidence.tool_results.at(-1)?.goal as Record<string, unknown> | undefined
    expect(finalGoal).toMatchObject({ id: certificate?.goal_id, phase: 'complete' })
    const publicArtifactRefs = finalObservation?.artifact_refs
    expect(Array.isArray(publicArtifactRefs)).toBe(true)
    for (const artifact of database.artifact_objects.filter(value =>
      value.kind === 'protected_manifest' || value.kind === 'protected_evaluation_evidence')) {
      expect(publicArtifactRefs).not.toContain(artifact.ref)
    }
  }, LOADER_SMOKE_TEST_TIMEOUT_MS)
})
