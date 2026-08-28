import { describe, expect, it } from 'vitest'
import type { RunningToolCall, ToolResultNode } from '@deepseek-ai/dsh-client-runtime/client'
import {
  directiveToolView, experimentToolView, hypothesisToolView, observationToolView,
  runningPromptOptimizationCall,
} from '../src/client/tool-model.ts'

const running = (name: string, args: unknown, over: Partial<RunningToolCall> = {}): RunningToolCall => ({
  ...runningPromptOptimizationCall(name, args as Record<string, unknown>),
  ...over,
})

const settled = (options: {
  name?: string
  args?: string
  result?: unknown
  content?: ToolResultNode['content']
  isError?: boolean
  error?: ToolResultNode['error']
  call?: ToolResultNode['call']
} = {}): ToolResultNode => ({
  kind: 'tool-result',
  seq: 3,
  time: 2_000,
  callId: 'prompt-optimization-call',
  call: options.call === undefined
    ? { name: options.name ?? 'prompt_optimization_observe', argsRaw: options.args ?? '{}' }
    : options.call,
  callTime: 1_000,
  content: options.content ?? [{ type: 'text', text: JSON.stringify(options.result ?? {}) }],
  isError: options.isError ?? false,
  ...options.error === undefined ? {} : { error: options.error },
  callView: null,
  resultView: null,
  subCalls: [],
})

const OBSERVATION = {
  schema_version: 12,
  study_id: 'segmentation-v1',
  revision: 4,
  state: 'exploring',
  objective: 'Improve segmentation.',
  prompt: { sha256: 'a'.repeat(64), artifact_ref: `artifact:sha256:${'a'.repeat(64)}` },
  aggregate_metrics: [
    { name: 'score_bps', value: 8340 },
    null,
    { name: 1, value: 2 },
    { name: 'unsafe', value: Number.MAX_SAFE_INTEGER + 1 },
  ],
  failure_clusters: [
    {
      cluster_id: 'cluster-model-suffix', label: 'suffix', count: 18,
      rate_bps: 1500, evidence_ref: `artifact:sha256:${'b'.repeat(64)}`,
    },
    'bad',
    { cluster_id: 'missing' },
  ],
  hypotheses: [
    {
      hypothesis_id: 'hypothesis-1', status: 'active', statement: 'Add examples.',
      falsification_condition: 'Reject without improvement.',
      target_cluster_ids: ['cluster-model-suffix'],
      evidence_refs: [`artifact:sha256:${'c'.repeat(64)}`],
    },
    { hypothesis_id: 'missing' },
  ],
  candidate_pool: {
    episodes: [{
      episode_id: `episode-${'1'.repeat(64)}`,
      hypothesis_id: 'hypothesis-1',
      status: 'open',
      candidate_limit: 3,
      candidate_ids: [`candidate-${'d'.repeat(64)}`],
      created_revision: 3,
    }, { episode_id: 'missing' }],
    rankings: [{ action_id: 'missing' }],
  },
  frontier: {
    candidates: [
      {
        candidate_id: `candidate-${'d'.repeat(64)}`,
        episode_id: `episode-${'1'.repeat(64)}`,
        candidate_ordinal: 1,
        hypothesis_id: 'hypothesis-1',
        status: 'materialized',
        generation: 1,
        parent_candidate_ids: [],
        prompt: {
          sha256: 'e'.repeat(64),
          artifact_ref: `artifact:sha256:${'e'.repeat(64)}`,
        },
      },
      { candidate_id: 'missing' },
    ],
  },
  evaluations: [
    {
      evaluation_run_id: `evaluation-run-${'f'.repeat(64)}`,
      candidate_id: `candidate-${'d'.repeat(64)}`,
      evaluation_scope: 'screen',
      evaluation_profile: 'static-v1',
      screen_manifest_sha256: '1'.repeat(64),
      selection_manifest_sha256: '2'.repeat(64),
      status: 'completed',
      attempt: 1,
      aggregate_metrics: [
        { name: 'static_screen_pass_bps', value: 10_000 },
        { name: 1, value: 2 },
      ],
      evidence_ref: `artifact:sha256:${'f'.repeat(64)}`,
      reason_code: 'SCREEN_REASON',
      budgets: [{
        name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed',
      }, { name: 'invalid' }],
    },
    { evaluation_run_id: 'missing' },
  ],
  causal_ledger: [{ evaluation_run_id: 'missing' }],
  finalist_decisions: [{ evaluation_run_id: 'missing' }],
  directives: [{ directive_id: 'missing' }],
  promotion: null,
  completion_certificate: null,
  budget: {
    counters: [
      { name: 'episodes', hard_limit: 8, used: 2, reserved: 0, remaining: 6 },
      { name: 'bad', hard_limit: '8', used: 2, reserved: 0, remaining: 6 },
    ],
  },
  controller: { status: 'owned', lease_generation: 2 },
  allowed_actions: [
    { kind: 'propose_hypothesis', mode: 'execute', reason: 'owned' },
    { kind: 1, mode: 'bad', reason: false },
  ],
  protection: {
    raw_examples_included: false,
    per_example_outputs_included: false,
    protected_metrics_included: false,
    selection_inputs_included: false,
    selection_outputs_included: false,
    protected_inputs_included: false,
    protected_outputs_included: false,
  },
}

describe('observationToolView', () => {
  it('parses the complete successful observation and filters malformed collection members', () => {
    const model = observationToolView(settled({
      args: JSON.stringify({ study_id: 'segmentation-v1', expected_revision: 4 }),
      result: OBSERVATION,
    }))

    expect(model).toEqual({
      state: 'ok',
      studyId: 'segmentation-v1',
      expectedRevision: 4,
      revision: 4,
      studyState: 'exploring',
      objective: 'Improve segmentation.',
      promptHash: 'a'.repeat(64),
      promptArtifactRef: `artifact:sha256:${'a'.repeat(64)}`,
      controllerStatus: 'owned',
      leaseGeneration: 2,
      metrics: [{ name: 'score_bps', value: 8340 }],
      clusters: [{
        id: 'cluster-model-suffix', label: 'suffix', count: 18, rateBps: 1500,
        evidenceRef: `artifact:sha256:${'b'.repeat(64)}`,
      }],
      hypotheses: [{
        id: 'hypothesis-1', status: 'active', statement: 'Add examples.',
        falsificationCondition: 'Reject without improvement.',
        targetClusterIds: ['cluster-model-suffix'],
        evidenceRefs: [`artifact:sha256:${'c'.repeat(64)}`],
      }],
      episodes: [{
        id: `episode-${'1'.repeat(64)}`,
        hypothesisId: 'hypothesis-1',
        status: 'open',
        candidateLimit: 3,
        candidateIds: [`candidate-${'d'.repeat(64)}`],
        createdRevision: 3,
      }],
      rankings: [],
      candidates: [{
        id: `candidate-${'d'.repeat(64)}`,
        episodeId: `episode-${'1'.repeat(64)}`,
        candidateOrdinal: 1,
        hypothesisId: 'hypothesis-1',
        status: 'materialized',
        generation: 1,
        parentCandidateIds: [],
        promptHash: 'e'.repeat(64),
        artifactRef: `artifact:sha256:${'e'.repeat(64)}`,
      }],
      evaluations: [{
        id: `evaluation-run-${'f'.repeat(64)}`,
        candidateId: `candidate-${'d'.repeat(64)}`,
        scope: 'screen',
        profile: 'static-v1',
        screenManifestHash: '1'.repeat(64),
        selectionManifestHash: '2'.repeat(64),
        status: 'completed',
        attempt: 1,
        metrics: [{ name: 'static_screen_pass_bps', value: 10_000 }],
        evidenceRef: `artifact:sha256:${'f'.repeat(64)}`,
        reasonCode: 'SCREEN_REASON',
        budgets: [{ name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' }],
      }],
      causalLedger: [],
      finalistDecisions: [],
      directives: [],
      promotion: undefined,
      certificate: undefined,
      budgets: [{ name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 }],
      actions: [{ kind: 'propose_hypothesis', mode: 'execute', reason: 'owned' }],
      protectionExcluded: true,
      errorCode: undefined,
      errorText: undefined,
      malformed: false,
    })
  })

  it('projects the complete public protected decision, promotion, and completion certificate identity', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'1'.repeat(64)}`
    const decisionHash = '2'.repeat(64)
    const model = observationToolView(settled({ result: {
      ...OBSERVATION,
      revision: 11,
      state: 'completed',
      frontier: {
        candidates: [{ ...OBSERVATION.frontier.candidates[0], status: 'promoted' }],
      },
      evaluations: [
        ...OBSERVATION.evaluations,
        {
          evaluation_run_id: evaluationRunId,
          candidate_id: candidateId,
          evaluation_scope: 'protected',
          evaluation_profile: 'protected-v1',
          status: 'completed',
          attempt: 1,
          gate_decision: {
            decision: 'pass',
            reason_code: 'PROTECTED_THRESHOLDS_MET',
            decision_hash: decisionHash,
            repeat_count: 3,
            promoted: true,
          },
          budgets: [
            { name: 'gate_requests', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
            { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
            { name: 'protected_runs', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
          ],
        },
      ],
      promotion: {
        candidate_id: candidateId,
        evaluation_run_id: evaluationRunId,
        prompt: { sha256: 'e'.repeat(64), artifact_ref: `artifact:sha256:${'e'.repeat(64)}` },
        protected_decision_hash: decisionHash,
        promoted_revision: 11,
      },
      completion_certificate: {
        schema_version: 1,
        certificate_id: `completion-certificate-${'7'.repeat(64)}`,
        certificate_sha256: '7'.repeat(64),
        study_id: 'segmentation-v1',
        study_revision: 11,
        terminal_state: 'completed',
        outcome: 'promoted',
        candidate_id: candidateId,
        evaluation_run_id: evaluationRunId,
        goal_id: 'goal-prompt-optimization',
        goal_objective_sha256: '3'.repeat(64),
        metrics_summary_sha256: '4'.repeat(64),
        protected_decision_sha256: decisionHash,
        budget_audit_sha256: '5'.repeat(64),
        artifact_manifest_sha256: '6'.repeat(64),
        private_payload: 'must-not-project',
      },
    } }))

    expect(model.evaluations[1]?.gateDecision).toEqual({
      decision: 'pass',
      reasonCode: 'PROTECTED_THRESHOLDS_MET',
      decisionHash,
      repeatCount: 3,
      promoted: true,
    })
    expect(model.promotion).toEqual({
      candidateId,
      evaluationRunId,
      promptHash: 'e'.repeat(64),
      artifactRef: `artifact:sha256:${'e'.repeat(64)}`,
      protectedDecisionHash: decisionHash,
      promotedRevision: 11,
    })
    expect(model.certificate).toEqual({
      certificateId: `completion-certificate-${'7'.repeat(64)}`,
      certificateHash: '7'.repeat(64),
      studyId: 'segmentation-v1',
      studyRevision: 11,
      outcome: 'promoted',
      candidateId,
      evaluationRunId,
      goalId: 'goal-prompt-optimization',
      goalObjectiveHash: '3'.repeat(64),
      metricsSummaryHash: '4'.repeat(64),
      protectedDecisionHash: decisionHash,
      budgetAuditHash: '5'.repeat(64),
      artifactManifestHash: '6'.repeat(64),
    })
    expect(JSON.stringify(model)).not.toContain('must-not-project')
  })

  it('projects the complete exhaustion certificate identity and evidence summary', () => {
    const directiveId = `directive-${'8'.repeat(64)}`
    const episodeId = `episode-${'1'.repeat(64)}`
    const model = observationToolView(settled({ result: {
      ...OBSERVATION,
      revision: 21,
      state: 'exhausted',
      directives: [{
        directive_id: directiveId,
        operation: 'mark_exhausted',
        episode_id: episodeId,
        hypothesis_id: 'hypothesis-1',
        target_cluster_ids: [],
        evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
        next_action: 'stop',
        committed_revision: 21,
      }],
      completion_certificate: {
        schema_version: 1,
        certificate_id: `completion-certificate-${'7'.repeat(64)}`,
        certificate_sha256: '7'.repeat(64),
        study_id: 'segmentation-v1',
        study_revision: 21,
        terminal_state: 'exhausted',
        outcome: 'exhausted',
        directive_id: directiveId,
        episode_id: episodeId,
        hypothesis_id: 'hypothesis-1',
        reason_codes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
        insufficient_budget_names: ['model_calls'],
        goal_id: 'goal-prompt-optimization',
        goal_objective_sha256: '3'.repeat(64),
        exhaustion_summary_sha256: '4'.repeat(64),
        budget_audit_sha256: '5'.repeat(64),
        artifact_manifest_sha256: '6'.repeat(64),
        private_requirements: [{ name: 'model_calls', required: 28, remaining: 27 }],
      },
    } }))

    expect(model.certificate).toEqual({
      certificateId: `completion-certificate-${'7'.repeat(64)}`,
      certificateHash: '7'.repeat(64),
      studyId: 'segmentation-v1',
      studyRevision: 21,
      outcome: 'exhausted',
      directiveId,
      episodeId,
      hypothesisId: 'hypothesis-1',
      reasonCodes: ['NEXT_EPISODE_BUDGET_INSUFFICIENT'],
      insufficientBudgetNames: ['model_calls'],
      exhaustionSummaryHash: '4'.repeat(64),
      goalId: 'goal-prompt-optimization',
      goalObjectiveHash: '3'.repeat(64),
      budgetAuditHash: '5'.repeat(64),
      artifactManifestHash: '6'.repeat(64),
    })
    expect(JSON.stringify(model)).not.toContain('private_requirements')
  })

  it('ignores malformed completion certificates without exposing partial protected data', () => {
    const model = observationToolView(settled({ result: {
      ...OBSERVATION,
      completion_certificate: {
        schema_version: 1,
        certificate_id: `completion-certificate-${'7'.repeat(64)}`,
        private_payload: 'must-not-project',
      },
    } }))

    expect(model.certificate).toBeUndefined()
    expect(JSON.stringify(model)).not.toContain('must-not-project')
  })

  it('rejects incomplete promoted, mismatched terminal, and incomplete exhausted certificates', () => {
    const common = {
      schema_version: 1,
      certificate_id: `completion-certificate-${'7'.repeat(64)}`,
      certificate_sha256: '7'.repeat(64),
      study_id: 'segmentation-v1', study_revision: 11,
      goal_id: 'goal-prompt-optimization', goal_objective_sha256: '3'.repeat(64),
      budget_audit_sha256: '5'.repeat(64), artifact_manifest_sha256: '6'.repeat(64),
    }
    const invalid = [
      { ...common, terminal_state: 'completed', outcome: 'promoted' },
      { ...common, terminal_state: 'completed', outcome: 'exhausted' },
      { ...common, terminal_state: 'exhausted', outcome: 'promoted' },
      { ...common, terminal_state: 'exhausted', outcome: 'exhausted' },
      {
        ...common, terminal_state: 'exhausted', outcome: 'exhausted',
        directive_id: 'directive-1', episode_id: 'episode-1', hypothesis_id: 'hypothesis-1',
        reason_codes: [], insufficient_budget_names: ['model_calls'], exhaustion_summary_sha256: '4'.repeat(64),
      },
      {
        ...common, terminal_state: 'exhausted', outcome: 'exhausted',
        directive_id: 'directive-1', episode_id: 'episode-1', hypothesis_id: 'hypothesis-1',
        reason_codes: ['BUDGET'], insufficient_budget_names: [], exhaustion_summary_sha256: '4'.repeat(64),
      },
    ]
    for (const completion_certificate of invalid) {
      expect(observationToolView(settled({ result: {
        ...OBSERVATION, completion_certificate,
      } })).certificate).toBeUndefined()
    }
  })

  it('projects CandidatePool rankings, causal evidence, dev eligibility, and continuation without private samples', () => {
    const episodeId = `episode-${'1'.repeat(64)}`
    const candidateId = `candidate-${'d'.repeat(64)}`
    const selectionRunId = `evaluation-run-${'6'.repeat(64)}`
    const developmentRunId = `evaluation-run-${'8'.repeat(64)}`
    const topKReport = `artifact:sha256:${'4'.repeat(64)}`
    const paretoReport = `artifact:sha256:${'5'.repeat(64)}`
    const causalEvidence = `artifact:sha256:${'7'.repeat(64)}`
    const devReport = `artifact:sha256:${'9'.repeat(64)}`
    const model = observationToolView(settled({ result: {
      ...OBSERVATION,
      revision: 19,
      candidate_pool: {
        episodes: [{
          episode_id: episodeId, hypothesis_id: 'hypothesis-1', status: 'closed',
          candidate_limit: 3, candidate_ids: [candidateId], selected_candidate_id: candidateId,
          created_revision: 3, closed_revision: 18,
        }],
        rankings: [
          {
            action_id: `candidate-pool-action-${'2'.repeat(64)}`,
            operation: 'select_candidates', episode_id: episodeId, status: 'shortlisted',
            selected_candidate_ids: [candidateId], report_ref: topKReport,
            report_sha256: '4'.repeat(64), committed_revision: 10,
          },
          {
            action_id: `candidate-pool-action-${'3'.repeat(64)}`,
            operation: 'select_finalist', episode_id: episodeId, status: 'finalist_selected',
            selected_candidate_ids: [candidateId], finalist_candidate_id: candidateId,
            report_ref: paretoReport, report_sha256: '5'.repeat(64), committed_revision: 16,
          },
        ],
      },
      frontier: { candidates: [{
        ...OBSERVATION.frontier.candidates[0], status: 'ineligible',
      }] },
      evaluations: [
        ...OBSERVATION.evaluations,
        {
          evaluation_run_id: developmentRunId, candidate_id: candidateId,
          evaluation_scope: 'development', evaluation_profile: 'dev-v1',
          dev_manifest_sha256: '8'.repeat(64), status: 'completed', attempt: 1,
          aggregate_metrics: [{ name: 'candidate_combined_score_lcb_bps', value: 8_750 }],
          evidence_ref: devReport,
          budgets: [
            { name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' },
            { name: 'model_calls', amount: 6, committed: 6, released: 0, reserved: 0, status: 'committed' },
            { name: 'development_samples', amount: 12, committed: 12, released: 0, reserved: 0, status: 'committed' },
          ],
          raw_samples: ['private-dev-input'],
        },
      ],
      causal_ledger: [{
        evaluation_run_id: selectionRunId, candidate_id: candidateId,
        hypothesis_id: 'hypothesis-1', hypothesis_outcome: 'supported',
        aligned_sample_count: 6, outcome_counts: { improved: 4, regressed: 1, unchanged: 1 },
        reflection: {
          schema_version: 1,
          prioritized_failing_clusters: [{
            cluster_id: 'cluster-model-suffix', unresolved_count: 2,
            new_regression_count: 1, persistent_failure_count: 1, unstable_count: 0,
          }],
          unclustered_failure_count: 0, parse_failure_count: 1,
          candidate_hard_validity_bps: 9_500,
          delta_combined_score_bps: { overall: 200, target: 400, guard: -50 },
          transition_counts: { fixed_badcase: 4, new_regression: 1, persistent_failure: 1 },
        },
        evidence_ref: causalEvidence, committed_revision: 13,
        per_sample_outputs: ['private-selection-output'],
      }],
      finalist_decisions: [{
        evaluation_run_id: developmentRunId, candidate_id: candidateId, episode_id: episodeId,
        decision: 'reject', reason_code: 'DEV_LCB_BELOW_ADAPTIVE_BAND', gate_band: 'late',
        reason_codes: ['TARGET_LCB_TOO_LOW', 'HYSTERESIS_HOLD'], decision_hash: 'a'.repeat(64),
        report_ref: devReport, committed_revision: 18,
        protected_metrics: { private_metric: 9_999 },
      }],
      directives: [{
        directive_id: `directive-${'b'.repeat(64)}`, operation: 'continue', episode_id: episodeId,
        hypothesis_id: 'hypothesis-1', target_cluster_ids: ['cluster-model-suffix'],
        evidence_refs: [devReport], next_action: 'open_episode', committed_revision: 19,
      }],
    } }))

    expect(model.episodes).toEqual([{
      id: episodeId, hypothesisId: 'hypothesis-1', status: 'closed', candidateLimit: 3,
      candidateIds: [candidateId], selectedCandidateId: candidateId,
      createdRevision: 3, closedRevision: 18,
    }])
    expect(model.rankings).toMatchObject([
      { operation: 'select_candidates', status: 'shortlisted', selectedCandidateIds: [candidateId], reportRef: topKReport },
      { operation: 'select_finalist', status: 'finalist_selected', finalistCandidateId: candidateId, reportRef: paretoReport },
    ])
    expect(model.causalLedger).toEqual([{
      evaluationRunId: selectionRunId, candidateId, hypothesisId: 'hypothesis-1',
      hypothesisOutcome: 'supported', alignedSampleCount: 6,
      outcomeCounts: { improved: 4, regressed: 1, unchanged: 1 },
      reflection: {
        prioritizedFailingClusters: [{
          clusterId: 'cluster-model-suffix', unresolvedCount: 2,
          newRegressionCount: 1, persistentFailureCount: 1, unstableCount: 0,
        }],
        unclusteredFailureCount: 0, parseFailureCount: 1, candidateHardValidityBps: 9_500,
        overallDeltaCombinedScoreBps: 200, targetDeltaCombinedScoreBps: 400,
        guardDeltaCombinedScoreBps: -50,
      },
      evidenceRef: causalEvidence, committedRevision: 13,
    }])
    expect(model.finalistDecisions).toMatchObject([{
      evaluationRunId: developmentRunId, candidateId, decision: 'reject',
      gateBand: 'late', reasonCodes: ['TARGET_LCB_TOO_LOW', 'HYSTERESIS_HOLD'],
    }])
    expect(model.directives).toMatchObject([{
      operation: 'continue', episodeId, nextAction: 'open_episode',
    }])
    expect(model.evaluations[1]).toMatchObject({
      scope: 'development', profile: 'dev-v1', devManifestHash: '8'.repeat(64),
    })
    expect(JSON.stringify(model)).not.toContain('private-dev-input')
    expect(JSON.stringify(model)).not.toContain('private-selection-output')
    expect(JSON.stringify(model)).not.toContain('private_metric')
  })

  it('filters invalid causal counters and accepts absent counter records', () => {
    const base = {
      evaluation_run_id: `evaluation-run-${'6'.repeat(64)}`,
      candidate_id: `candidate-${'d'.repeat(64)}`,
      hypothesis_id: 'hypothesis-1',
      hypothesis_outcome: 'supported',
      aligned_sample_count: 3,
      evidence_ref: `artifact:sha256:${'7'.repeat(64)}`,
      committed_revision: 12,
    }
    const model = observationToolView(settled({ result: {
      ...OBSERVATION,
      causal_ledger: [
        { ...base, outcome_counts: undefined },
        {
          ...base, evaluation_run_id: `evaluation-run-${'8'.repeat(64)}`, outcome_counts: { improved: 2, invalid: 'x' },
          reflection: {
            schema_version: 1,
            prioritized_failing_clusters: [
              { cluster_id: null, unresolved_count: 1, new_regression_count: 0, persistent_failure_count: 1, unstable_count: 0 },
            ],
            unclustered_failure_count: 0, parse_failure_count: 0, candidate_hard_validity_bps: 10_000,
            delta_combined_score_bps: { overall: 0, target: 0, guard: 0 },
          },
        },
      ],
    } }))

    expect(model.causalLedger.map(entry => entry.outcomeCounts)).toEqual([{}, { improved: 2 }])
  })

  it.each(['unbound', 'held_by_other'] as const)('accepts the %s Controller state', (status) => {
    const model = observationToolView(settled({ result: {
      ...OBSERVATION,
      controller: { status },
      protection: { ...OBSERVATION.protection, protected_metrics_included: true },
      aggregate_metrics: {}, failure_clusters: {}, hypotheses: {}, candidate_pool: {}, frontier: {},
      evaluations: {}, causal_ledger: {}, finalist_decisions: {}, directives: {}, budget: {}, allowed_actions: {},
    } }))
    expect(model.controllerStatus).toBe(status)
    expect(model.protectionExcluded).toBe(false)
    expect(model.metrics).toEqual([])
    expect(model.clusters).toEqual([])
    expect(model.hypotheses).toEqual([])
    expect(model.episodes).toEqual([])
    expect(model.rankings).toEqual([])
    expect(model.candidates).toEqual([])
    expect(model.evaluations).toEqual([])
    expect(model.causalLedger).toEqual([])
    expect(model.finalistDecisions).toEqual([])
    expect(model.directives).toEqual([])
    expect(model.budgets).toEqual([])
    expect(model.actions).toEqual([])
  })

  it('renders running state from call arguments and uses the call id for malformed arguments', () => {
    expect(observationToolView(running('prompt_optimization_observe', {
      study_id: 'segmentation-v1', expected_revision: 4,
    }))).toMatchObject({
      state: 'running', studyId: 'segmentation-v1', expectedRevision: 4, malformed: false,
    })
    expect(observationToolView({
      ...running('prompt_optimization_observe', {}), argsRaw: 'not-json', callId: 'fallback-call',
    })).toMatchObject({ state: 'running', studyId: 'fallback-call', malformed: false })
  })

  it('marks malformed successful results without throwing on opaque JSON values', () => {
    for (const content of [
      [{ type: 'text', text: 'not-json' }] as const,
      [{ type: 'text', text: '[]' }] as const,
      [] as const,
    ]) {
      expect(observationToolView(settled({
        args: JSON.stringify({ study_id: 'args-study' }), content,
      }))).toMatchObject({ state: 'ok', studyId: 'args-study', malformed: true })
    }
    expect(observationToolView(settled({
      args: JSON.stringify({ study_id: 'args-study' }), result: {
        study_id: 'result-study', revision: 4, controller: { status: 'future' },
      },
    }))).toMatchObject({ studyId: 'result-study', controllerStatus: undefined, malformed: true })
  })

  it('preserves errors, stopped calls, non-text content, and truncated call heads', () => {
    expect(observationToolView(settled({
      args: JSON.stringify({ study_id: 'failed-study' }), isError: true,
      content: [{ type: 'text', text: 'revision mismatch' }],
      error: { name: 'PromptOptimizationError', code: 'STUDY_REVISION_MISMATCH' },
    }))).toMatchObject({
      state: 'error', studyId: 'failed-study', errorCode: 'STUDY_REVISION_MISMATCH',
      errorText: 'revision mismatch', malformed: false,
    })
    expect(observationToolView(settled({
      call: null,
      isError: true,
      content: [],
      error: { name: 'ToolError', code: 'interrupted' },
    }))).toMatchObject({
      state: 'stopped', studyId: 'prompt-optimization-call',
      errorCode: 'interrupted', errorText: 'ToolError: interrupted', malformed: false,
    })
    expect(observationToolView(settled({
      isError: true,
      content: [{ type: 'image', data: 'opaque' } as never],
    })).errorText).toContain('"type": "image"')
    expect(observationToolView(settled({ isError: true, content: [] }))).toMatchObject({
      state: 'error', errorCode: undefined, errorText: undefined,
    })
  })
})

describe('hypothesisToolView', () => {
  const args = {
    study_id: 'segmentation-v1',
    expected_revision: 4,
    operation: 'propose',
    hypothesis_id: 'hypothesis-2',
    statement: 'Add examples.',
    falsification_condition: 'Reject without improvement.',
    target_cluster_ids: ['cluster-model-suffix'],
    evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
    rationale: 'Largest cluster.',
  }

  it('parses a successful revision transition and retains proposal evidence', () => {
    expect(hypothesisToolView(settled({
      name: 'prompt_optimization_hypothesis',
      args: JSON.stringify(args),
      result: {
        study_id: 'segmentation-v1', operation: 'propose', hypothesis_id: 'hypothesis-2',
        status: 'proposed', previous_revision: 4, new_revision: 5,
      },
    }))).toEqual({
      state: 'ok',
      studyId: 'segmentation-v1',
      expectedRevision: 4,
      operation: 'propose',
      hypothesisId: 'hypothesis-2',
      statement: 'Add examples.',
      falsificationCondition: 'Reject without improvement.',
      targetClusterIds: ['cluster-model-suffix'],
      evidenceRefs: [`artifact:sha256:${'b'.repeat(64)}`],
      rationale: 'Largest cluster.',
      resultingStatus: 'proposed',
      previousRevision: 4,
      newRevision: 5,
      errorCode: undefined,
      errorText: undefined,
      malformed: false,
    })
  })

  it.each(['revise', 'retire'] as const)('accepts %s from result or arguments', (operation) => {
    const result = hypothesisToolView(settled({
      name: 'prompt_optimization_hypothesis',
      args: JSON.stringify({ ...args, operation, target_cluster_ids: [1], evidence_refs: null }),
      result: {
        study_id: 'segmentation-v1', operation, hypothesis_id: 'hypothesis-2',
        status: operation === 'retire' ? 'retired' : 'active', previous_revision: 4, new_revision: 5,
      },
    }))
    expect(result.operation).toBe(operation)
    expect(result.targetClusterIds).toEqual([])
    expect(result.evidenceRefs).toEqual([])
  })

  it('uses call arguments while running and call identity when both JSON envelopes are unusable', () => {
    expect(hypothesisToolView(running('prompt_optimization_hypothesis', args))).toMatchObject({
      state: 'running', studyId: 'segmentation-v1', operation: 'propose',
      hypothesisId: 'hypothesis-2', malformed: false,
    })
    expect(hypothesisToolView(settled({
      name: 'prompt_optimization_hypothesis', args: 'null', content: [{ type: 'text', text: 'false' }],
    }))).toMatchObject({
      state: 'ok', studyId: 'prompt-optimization-call', hypothesisId: 'prompt-optimization-call',
      operation: undefined, malformed: true,
    })
  })

  it('rejects incomplete success envelopes and exposes persisted failures', () => {
    expect(hypothesisToolView(settled({
      name: 'prompt_optimization_hypothesis', args: JSON.stringify(args),
      result: {
        study_id: 'segmentation-v1', operation: 'future', hypothesis_id: 'hypothesis-2',
        previous_revision: 4, new_revision: 5,
      },
    }))).toMatchObject({ operation: 'propose', malformed: true })
    expect(hypothesisToolView(settled({
      name: 'prompt_optimization_hypothesis', args: JSON.stringify(args), isError: true,
      content: [{ type: 'text', text: 'forbidden artifact' }],
      error: { name: 'PromptOptimizationError', code: 'FORBIDDEN_ARTIFACT_REF' },
    }))).toMatchObject({
      state: 'error', operation: 'propose', errorCode: 'FORBIDDEN_ARTIFACT_REF',
      errorText: 'forbidden artifact', malformed: false,
    })
  })
})

describe('directiveToolView', () => {
  const args = {
    study_id: 'segmentation-v1', expected_revision: 18, operation: 'continue',
    episode_id: `episode-${'1'.repeat(64)}`,
    target_cluster_ids: ['cluster-model-suffix'],
    evidence_refs: [`artifact:sha256:${'9'.repeat(64)}`],
    rationale: 'Continue after the independent dev rejection.',
  }

  it('parses one atomic continuation decision and its next action', () => {
    expect(directiveToolView(settled({
      name: 'prompt_optimization_directive', args: JSON.stringify(args),
      result: {
        study_id: 'segmentation-v1', directive_id: `directive-${'a'.repeat(64)}`,
        operation: 'continue', episode_id: args.episode_id, hypothesis_id: 'hypothesis-1',
        target_cluster_ids: args.target_cluster_ids, evidence_refs: args.evidence_refs,
        next_action: 'open_episode', study_state: 'exploring',
        previous_revision: 18, new_revision: 19,
      },
    }))).toEqual({
      state: 'ok', studyId: 'segmentation-v1', expectedRevision: 18,
      operation: 'continue', directiveId: `directive-${'a'.repeat(64)}`,
      episodeId: args.episode_id, hypothesisId: 'hypothesis-1',
      targetClusterIds: ['cluster-model-suffix'], evidenceRefs: args.evidence_refs,
      nextAction: 'open_episode', studyState: 'exploring',
      rationale: 'Continue after the independent dev rejection.',
      previousRevision: 18, newRevision: 19,
      errorCode: undefined, errorText: undefined, malformed: false,
    })
  })

  it('falls back to the call identity for an unusable successful envelope', () => {
    expect(directiveToolView(settled({
      name: 'prompt_optimization_directive', args: 'null', content: [{ type: 'text', text: 'false' }],
    }))).toMatchObject({
      state: 'ok', studyId: 'prompt-optimization-call', operation: undefined,
      episodeId: undefined, malformed: true,
    })
  })

  it('keeps running metadata and exposes persisted failures', () => {
    expect(directiveToolView(running('prompt_optimization_directive', args))).toMatchObject({
      state: 'running', studyId: 'segmentation-v1', operation: 'continue',
      episodeId: args.episode_id, malformed: false,
    })
    expect(directiveToolView(settled({
      name: 'prompt_optimization_directive', args: JSON.stringify(args), isError: true,
      content: [{ type: 'text', text: 'evidence is outside the Episode' }],
      error: { name: 'PromptOptimizationError', code: 'DIRECTIVE_EVIDENCE_INVALID' },
    }))).toMatchObject({
      state: 'error', operation: 'continue', errorCode: 'DIRECTIVE_EVIDENCE_INVALID',
      errorText: 'evidence is outside the Episode', malformed: false,
    })
  })
})


describe('experimentToolView', () => {
  const args = {
    study_id: 'segmentation-v1',
    expected_revision: 5,
    operation: 'materialize_candidate',
    hypothesis_id: 'hypothesis-1',
    parent_candidate_ids: [],
    candidate_prompt: 'This exact Candidate Prompt must not enter the dedicated view model.',
    evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
    rationale: 'Test one bounded Candidate against the active hypothesis.',
  }

  it('parses an opened Episode with its bounded Candidate count', () => {
    const episodeId = `episode-${'1'.repeat(64)}`
    expect(experimentToolView(settled({
      name: 'prompt_optimization_experiment',
      args: JSON.stringify({
        study_id: 'segmentation-v1', expected_revision: 5, operation: 'open_episode',
        hypothesis_id: 'hypothesis-1', candidate_limit: 2,
      }),
      result: {
        study_id: 'segmentation-v1', operation: 'open_episode', episode_id: episodeId,
        hypothesis_id: 'hypothesis-1', status: 'open', candidate_limit: 2, candidate_count: 0,
        budget: { name: 'episodes', reserved: 1, remaining: 7 },
        previous_revision: 5, new_revision: 6,
      },
    }))).toMatchObject({
      operation: 'open_episode', episodeId, hypothesisId: 'hypothesis-1',
      candidateLimit: 2, candidateCount: 0, budgetName: 'episodes',
      budgetCommitted: undefined, budgetReserved: 1, budgetRemaining: 7, malformed: false,
    })
  })

  it('parses Candidate identity, lineage, Artifact, budget, and revision without Prompt content', () => {
    const promptHash = 'e'.repeat(64)
    const model = experimentToolView(settled({
      name: 'prompt_optimization_experiment',
      args: JSON.stringify(args),
      result: {
        study_id: 'segmentation-v1',
        operation: 'materialize_candidate',
        candidate_id: `candidate-${'d'.repeat(64)}`,
        episode_id: `episode-${'1'.repeat(64)}`,
        candidate_ordinal: 1,
        hypothesis_id: 'hypothesis-1',
        status: 'materialized',
        generation: 1,
        parent_candidate_ids: [],
        prompt_artifact_ref: `artifact:sha256:${promptHash}`,
        prompt_sha256: promptHash,
        budget: { name: 'candidates', committed: 1, remaining: 24 },
        previous_revision: 5,
        new_revision: 6,
      },
    }))
    expect(model).toEqual({
      state: 'ok',
      studyId: 'segmentation-v1',
      expectedRevision: 5,
      operation: 'materialize_candidate',
      hypothesisId: 'hypothesis-1',
      episodeId: `episode-${'1'.repeat(64)}`,
      candidateLimit: undefined,
      candidateCount: undefined,
      candidateId: `candidate-${'d'.repeat(64)}`,
      candidateOrdinal: 1,
      selectedCandidateIds: [],
      finalistCandidateId: undefined,
      reportRef: undefined,
      reportHash: undefined,
      evaluationRunId: undefined,
      evaluationScope: undefined,
      evaluationProfile: undefined,
      attempt: undefined,
      jobId: undefined,
      resultingStatus: 'materialized',
      generation: 1,
      parentCandidateIds: [],
      evidenceRefs: [`artifact:sha256:${'b'.repeat(64)}`],
      rationale: 'Test one bounded Candidate against the active hypothesis.',
      promptArtifactRef: `artifact:sha256:${promptHash}`,
      promptHash,
      budgetName: 'candidates',
      budgetCommitted: 1,
      budgetReserved: undefined,
      budgetRemaining: 24,
      budgets: [],
      screen: undefined,
      selection: undefined,
      development: undefined,
      protected: undefined,
      previousRevision: 5,
      newRevision: 6,
      errorCode: undefined,
      errorText: undefined,
      malformed: false,
    })
    expect(JSON.stringify(model)).not.toContain(args.candidate_prompt)
  })

  it('uses safe call metadata while running and rejects incomplete success envelopes', () => {
    expect(experimentToolView(running('prompt_optimization_experiment', args))).toMatchObject({
      state: 'running', studyId: 'segmentation-v1', expectedRevision: 5,
      operation: 'materialize_candidate', hypothesisId: 'hypothesis-1', malformed: false,
    })
    expect(experimentToolView(settled({
      name: 'prompt_optimization_experiment', args: JSON.stringify(args), result: {
        study_id: 'segmentation-v1', operation: 'materialize_candidate', hypothesis_id: 'hypothesis-1',
      },
    }))).toMatchObject({ state: 'ok', malformed: true })
  })

  it('parses a Screen Evaluation launch and its Harness Job correlation', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'f'.repeat(64)}`
    const screenArgs = {
      study_id: 'segmentation-v1', expected_revision: 6, operation: 'screen_candidate',
      candidate_id: candidateId, evaluation_profile: 'static-v1',
      evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
      rationale: 'Run one deterministic structural Screen.',
    }
    expect(experimentToolView(settled({
      name: 'prompt_optimization_experiment', args: JSON.stringify(screenArgs), result: {
        study_id: 'segmentation-v1', operation: 'screen_candidate',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'screen', evaluation_profile: 'static-v1', status: 'running', attempt: 1,
        job_id: 'prompt-optimization-evaluation-1',
        budgets: [{ name: 'episodes', reserved: 1, remaining: 4 }],
        previous_revision: 6, new_revision: 7,
      },
    }))).toEqual({
      state: 'ok',
      studyId: 'segmentation-v1',
      expectedRevision: 6,
      operation: 'screen_candidate',
      hypothesisId: undefined,
      episodeId: undefined,
      candidateLimit: undefined,
      candidateCount: undefined,
      candidateId,
      candidateOrdinal: undefined,
      selectedCandidateIds: [],
      finalistCandidateId: undefined,
      reportRef: undefined,
      reportHash: undefined,
      evaluationRunId,
      evaluationScope: 'screen',
      evaluationProfile: 'static-v1',
      attempt: 1,
      jobId: 'prompt-optimization-evaluation-1',
      resultingStatus: 'running',
      generation: undefined,
      parentCandidateIds: [],
      evidenceRefs: [`artifact:sha256:${'b'.repeat(64)}`],
      rationale: 'Run one deterministic structural Screen.',
      promptArtifactRef: undefined,
      promptHash: undefined,
      budgetName: undefined,
      budgetCommitted: undefined,
      budgetReserved: undefined,
      budgetRemaining: undefined,
      budgets: [{ name: 'episodes', reserved: 1, remaining: 4 }],
      screen: undefined,
      selection: undefined,
      development: undefined,
      protected: undefined,
      previousRevision: 6,
      newRevision: 7,
      errorCode: undefined,
      errorText: undefined,
      malformed: false,
    })
  })

  it('parses a model-backed Screen launch with frozen evaluator metadata', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'a'.repeat(64)}`
    expect(experimentToolView(settled({
      name: 'prompt_optimization_experiment',
      args: JSON.stringify({
        study_id: 'segmentation-v1', expected_revision: 7, operation: 'screen_candidate',
        candidate_id: candidateId, evaluation_profile: 'opt-train-screen-v1',
      }),
      result: {
        study_id: 'segmentation-v1', operation: 'screen_candidate',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'screen', evaluation_profile: 'opt-train-screen-v1',
        status: 'running', attempt: 1, job_id: 'prompt-optimization-evaluation-screen',
        budgets: [
          { name: 'episodes', reserved: 1, remaining: 4 },
          { name: 'model_calls', reserved: 2, remaining: 30 },
          { name: 'screening_samples', reserved: 4, remaining: 96 },
        ],
        screen: {
          checkpoint_sha256: '1'.repeat(64), manifest_sha256: '2'.repeat(64),
          sample_count: 2, repeat_count: 1,
          evaluator_provider: 'screen-provider', evaluator_model: 'screen-model',
        },
        previous_revision: 7, new_revision: 8,
      },
    }))).toMatchObject({
      operation: 'screen_candidate', evaluationScope: 'screen',
      evaluationProfile: 'opt-train-screen-v1', screen: {
        checkpointHash: '1'.repeat(64), manifestHash: '2'.repeat(64),
        sampleCount: 2, repeatCount: 1,
        evaluatorProvider: 'screen-provider', evaluatorModel: 'screen-model',
      },
      malformed: false,
    })
  })

  it('parses a Selection Evaluation without exposing trusted samples or call outputs', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'e'.repeat(64)}`
    const checkpointHash = '1'.repeat(64)
    const manifestHash = '2'.repeat(64)
    const privateInput = 'private-selection-input'
    const model = experimentToolView(settled({
      name: 'prompt_optimization_experiment',
      args: JSON.stringify({
        study_id: 'segmentation-v1', expected_revision: 8, operation: 'evaluate_candidate',
        candidate_id: candidateId, evaluation_profile: 'selection-v1',
        evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`], rationale: 'Run Selection.',
      }),
      result: {
        study_id: 'segmentation-v1', operation: 'evaluate_candidate',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'selection', evaluation_profile: 'selection-v1',
        status: 'running', attempt: 1, job_id: 'prompt-optimization-evaluation-2',
        budgets: [
          { name: 'episodes', reserved: 1, remaining: 3 },
          { name: 'model_calls', reserved: 6, remaining: 14 },
          { name: 'selection_samples', reserved: 12, remaining: 88 },
          { name: 'invalid' },
        ],
        selection: {
          checkpoint_sha256: checkpointHash, manifest_sha256: manifestHash,
          sample_count: 2, repeat_count: 3,
          evaluator_provider: 'selection-mock', evaluator_model: 'selection-model',
        },
        previous_revision: 8, new_revision: 9,
      },
    }))
    expect(model).toMatchObject({
      operation: 'evaluate_candidate', evaluationScope: 'selection',
      evaluationProfile: 'selection-v1', candidateId, evaluationRunId,
      budgets: [
        { name: 'episodes', reserved: 1, remaining: 3 },
        { name: 'model_calls', reserved: 6, remaining: 14 },
        { name: 'selection_samples', reserved: 12, remaining: 88 },
      ],
      selection: {
        checkpointHash, manifestHash, sampleCount: 2, repeatCount: 3,
        evaluatorProvider: 'selection-mock', evaluatorModel: 'selection-model',
      },
      malformed: false,
    })
    expect(JSON.stringify(model)).not.toContain(privateInput)
  })

  it('parses deterministic Screen Top-K and Pareto finalist actions', () => {
    const episodeId = `episode-${'1'.repeat(64)}`
    const firstCandidateId = `candidate-${'d'.repeat(64)}`
    const secondCandidateId = `candidate-${'7'.repeat(64)}`
    const shortlist = experimentToolView(settled({
      name: 'prompt_optimization_experiment',
      args: JSON.stringify({
        study_id: 'segmentation-v1', expected_revision: 10, operation: 'select_candidates',
        episode_id: episodeId, evidence_refs: [`artifact:sha256:${'4'.repeat(64)}`],
        rationale: 'Commit deterministic Screen Top-K.',
      }),
      result: {
        study_id: 'segmentation-v1', operation: 'select_candidates', episode_id: episodeId,
        status: 'shortlisted', selected_candidate_ids: [firstCandidateId, secondCandidateId],
        report_ref: `artifact:sha256:${'5'.repeat(64)}`, report_sha256: '5'.repeat(64),
        previous_revision: 10, new_revision: 11,
      },
    }))
    expect(shortlist).toMatchObject({
      operation: 'select_candidates', episodeId, resultingStatus: 'shortlisted',
      selectedCandidateIds: [firstCandidateId, secondCandidateId],
      reportRef: `artifact:sha256:${'5'.repeat(64)}`, reportHash: '5'.repeat(64),
      previousRevision: 10, newRevision: 11, malformed: false,
    })

    const finalist = experimentToolView(settled({
      name: 'prompt_optimization_experiment',
      args: JSON.stringify({
        study_id: 'segmentation-v1', expected_revision: 15, operation: 'select_finalist',
        episode_id: episodeId, evidence_refs: [`artifact:sha256:${'6'.repeat(64)}`],
        rationale: 'Commit the unique Pareto finalist.',
      }),
      result: {
        study_id: 'segmentation-v1', operation: 'select_finalist', episode_id: episodeId,
        status: 'finalist_selected', selected_candidate_ids: [firstCandidateId, secondCandidateId],
        finalist_candidate_id: firstCandidateId,
        report_ref: `artifact:sha256:${'7'.repeat(64)}`, report_sha256: '7'.repeat(64),
        previous_revision: 15, new_revision: 16,
      },
    }))
    expect(finalist).toMatchObject({
      operation: 'select_finalist', episodeId, resultingStatus: 'finalist_selected',
      selectedCandidateIds: [firstCandidateId, secondCandidateId], finalistCandidateId: firstCandidateId,
      reportRef: `artifact:sha256:${'7'.repeat(64)}`, reportHash: '7'.repeat(64),
      previousRevision: 15, newRevision: 16, malformed: false,
    })
  })

  it('parses an independent K-repeat dev launch without exposing dev samples', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'8'.repeat(64)}`
    const checkpointHash = '1'.repeat(64)
    const manifestHash = '9'.repeat(64)
    const model = experimentToolView(settled({
      name: 'prompt_optimization_experiment',
      args: JSON.stringify({
        study_id: 'segmentation-v1', expected_revision: 16, operation: 'evaluate_finalist',
        candidate_id: candidateId, evaluation_profile: 'dev-v1',
        evidence_refs: [`artifact:sha256:${'7'.repeat(64)}`],
        rationale: 'Validate the Pareto finalist on independent dev evidence.',
      }),
      result: {
        study_id: 'segmentation-v1', operation: 'evaluate_finalist',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'development', evaluation_profile: 'dev-v1',
        status: 'running', attempt: 1, job_id: 'prompt-optimization-evaluation-5',
        budgets: [
          { name: 'episodes', reserved: 1, remaining: 1 },
          { name: 'model_calls', reserved: 6, remaining: 14 },
          { name: 'development_samples', reserved: 12, remaining: 188 },
        ],
        development: {
          checkpoint_sha256: checkpointHash, manifest_sha256: manifestHash,
          sample_count: 2, repeat_count: 3,
          evaluator_provider: 'dev-provider', evaluator_model: 'dev-model',
          raw_samples: ['private-dev-input'],
        },
        previous_revision: 16, new_revision: 17,
      },
    }))
    expect(model).toMatchObject({
      operation: 'evaluate_finalist', candidateId, evaluationRunId,
      evaluationScope: 'development', evaluationProfile: 'dev-v1',
      development: {
        checkpointHash, manifestHash, sampleCount: 2, repeatCount: 3,
        evaluatorProvider: 'dev-provider', evaluatorModel: 'dev-model',
      },
      malformed: false,
    })
    expect(JSON.stringify(model)).not.toContain('private-dev-input')
  })

  it('infers a protected Gate request and requires complete protected evaluator metadata', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'9'.repeat(64)}`
    const result = {
      study_id: 'segmentation-v1',
      evaluation_run_id: evaluationRunId, candidate_id: candidateId,
      evaluation_scope: 'protected', evaluation_profile: 'protected-v1',
      status: 'running', attempt: 1, job_id: 'prompt-optimization-evaluation-gate',
      budgets: [
        { name: 'gate_requests', reserved: 1, remaining: 3 },
        { name: 'model_calls', reserved: 6, remaining: 8 },
        { name: 'protected_runs', reserved: 1, remaining: 3 },
      ],
      protected: {
        sample_count: 2, repeat_count: 3,
        evaluator_provider: 'protected-provider', evaluator_model: 'protected-model',
      },
      previous_revision: 20, new_revision: 21,
    }
    expect(experimentToolView(settled({
      name: 'prompt_optimization_request_gate',
      args: JSON.stringify({ study_id: 'segmentation-v1', expected_revision: 20, candidate_id: candidateId }),
      result,
    }))).toMatchObject({
      operation: 'request_gate', evaluationScope: 'protected', evaluationProfile: 'protected-v1',
      protected: {
        sampleCount: 2, repeatCount: 3,
        evaluatorProvider: 'protected-provider', evaluatorModel: 'protected-model',
      },
      malformed: false,
    })

    for (const missing of ['sample_count', 'repeat_count', 'evaluator_provider', 'evaluator_model'] as const) {
      const protectedMetadata = Object.fromEntries(
        Object.entries(result.protected).filter(([key]) => key !== missing),
      )
      expect(experimentToolView(settled({
        name: 'prompt_optimization_request_gate',
        args: JSON.stringify({ study_id: 'segmentation-v1', expected_revision: 20, candidate_id: candidateId }),
        result: { ...result, protected: protectedMetadata },
      })).malformed).toBe(true)
    }
  })

  it('infers the dedicated recovery operation and parses the replacement attempt', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'f'.repeat(64)}`
    expect(experimentToolView(running('prompt_optimization_recover', {
      study_id: 'segmentation-v1', expected_revision: 7,
      evaluation_run_id: evaluationRunId, rationale: 'Recorded Job is absent.',
    }))).toMatchObject({ operation: 'recover', state: 'running', malformed: false })

    expect(experimentToolView(settled({
      name: 'prompt_optimization_recover',
      args: JSON.stringify({
        study_id: 'segmentation-v1', expected_revision: 7,
        evaluation_run_id: evaluationRunId, rationale: 'Recorded Job is absent.',
      }),
      result: {
        study_id: 'segmentation-v1',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'screen', evaluation_profile: 'static-v1', status: 'running', attempt: 2,
        job_id: 'prompt-optimization-evaluation-2',
        budgets: [{ name: 'episodes', reserved: 1, remaining: 4 }],
        previous_revision: 7, new_revision: 8,
      },
    }))).toMatchObject({
      state: 'ok', studyId: 'segmentation-v1', expectedRevision: 7,
      operation: 'recover', candidateId, evaluationRunId, evaluationScope: 'screen',
      evaluationProfile: 'static-v1', attempt: 2, jobId: 'prompt-optimization-evaluation-2',
      resultingStatus: 'running', budgets: [{ name: 'episodes', reserved: 1, remaining: 4 }],
      previousRevision: 7, newRevision: 8, malformed: false,
    })
  })

  it('exposes persisted failure and stopped states', () => {
    expect(experimentToolView(settled({
      name: 'prompt_optimization_experiment', args: JSON.stringify(args), isError: true,
      content: [{ type: 'text', text: 'candidate budget exhausted' }],
      error: { name: 'PromptOptimizationError', code: 'BUDGET_EXHAUSTED' },
    }))).toMatchObject({
      state: 'error', errorCode: 'BUDGET_EXHAUSTED', errorText: 'candidate budget exhausted', malformed: false,
    })
    expect(experimentToolView(settled({
      name: 'prompt_optimization_experiment', args: JSON.stringify(args), isError: true,
      content: [], error: { name: 'ToolError', code: 'interrupted' },
    }))).toMatchObject({ state: 'stopped', errorCode: 'interrupted', malformed: false })
  })
})
