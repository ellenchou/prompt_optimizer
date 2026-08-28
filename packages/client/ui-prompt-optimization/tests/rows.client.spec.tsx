// @vitest-environment jsdom
import { cleanup, fireEvent, render, within } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { PromptOptimizationObserveRow, PromptOptimizationToolRow } from '../src/client/PromptOptimizationObserveRow.tsx'
import { PromptOptimizationDirectiveRow } from '../src/client/PromptOptimizationDirectiveRow.tsx'
import { PromptOptimizationExperimentRow } from '../src/client/PromptOptimizationExperimentRow.tsx'
import { PromptOptimizationHypothesisRow } from '../src/client/PromptOptimizationHypothesisRow.tsx'
import { runningPromptOptimizationCall } from '../src/client/tool-model.ts'
import { zh } from '../src/client/locales.ts'

afterEach(cleanup)

const t = makeTranslate(zh)

function renderObserve(props: { readonly block: unknown; readonly inspect?: () => void }) {
  return render(<PromptOptimizationObserveRow {...props as Parameters<typeof PromptOptimizationObserveRow>[0]} t={t} />)
}

function renderHypothesis(props: { readonly block: unknown; readonly inspect?: () => void }) {
  return render(<PromptOptimizationHypothesisRow {...props as Parameters<typeof PromptOptimizationHypothesisRow>[0]} t={t} />)
}

function renderExperiment(props: { readonly block: unknown; readonly inspect?: () => void }) {
  return render(<PromptOptimizationExperimentRow {...props as Parameters<typeof PromptOptimizationExperimentRow>[0]} t={t} />)
}

function renderDirective(props: { readonly block: unknown; readonly inspect?: () => void }) {
  return render(<PromptOptimizationDirectiveRow {...props as Parameters<typeof PromptOptimizationDirectiveRow>[0]} t={t} />)
}

function settled(name: string, args: unknown, result: unknown, over: Partial<ToolResultNode> = {}): ToolResultNode {
  return {
    kind: 'tool-result', seq: 3, time: 2_000, callId: 'c1',
    call: { name, argsRaw: JSON.stringify(args) }, callTime: 1_000,
    content: [{ type: 'text', text: JSON.stringify(result) }],
    isError: false, callView: null, resultView: null, subCalls: [], ...over,
  }
}

const observeResult = {
  schema_version: 12,
  study_id: 'segmentation-v1', revision: 4, state: 'exploring', objective: 'Improve segmentation.',
  prompt: { sha256: 'a'.repeat(64), artifact_ref: `artifact:sha256:${'a'.repeat(64)}` },
  aggregate_metrics: [{ name: 'score_bps', value: 8340 }],
  failure_clusters: [{
    cluster_id: 'cluster-model-suffix', label: 'suffix', count: 18, rate_bps: 1500,
    evidence_ref: `artifact:sha256:${'b'.repeat(64)}`,
  }],
  hypotheses: [{
    hypothesis_id: 'hypothesis-1', status: 'active', statement: 'Add examples.',
    falsification_condition: 'Reject without improvement.',
    target_cluster_ids: ['cluster-model-suffix'], evidence_refs: [`artifact:sha256:${'c'.repeat(64)}`],
  }],
  candidate_pool: {
    episodes: [{
      episode_id: `episode-${'1'.repeat(64)}`,
      hypothesis_id: 'hypothesis-1', status: 'open', candidate_limit: 3,
      candidate_ids: [`candidate-${'d'.repeat(64)}`], created_revision: 3,
    }],
    rankings: [],
  },
  frontier: { candidates: [{
    candidate_id: `candidate-${'d'.repeat(64)}`,
    episode_id: `episode-${'1'.repeat(64)}`, candidate_ordinal: 1,
    hypothesis_id: 'hypothesis-1', status: 'materialized', generation: 1,
    parent_candidate_ids: [],
    prompt: { sha256: 'e'.repeat(64), artifact_ref: `artifact:sha256:${'e'.repeat(64)}` },
  }] },
  evaluations: [{
    evaluation_run_id: `evaluation-run-${'f'.repeat(64)}`,
    candidate_id: `candidate-${'d'.repeat(64)}`,
    evaluation_scope: 'screen', evaluation_profile: 'static-v1', status: 'completed', attempt: 1,
    aggregate_metrics: [{ name: 'static_screen_pass_bps', value: 10_000 }],
    evidence_ref: `artifact:sha256:${'f'.repeat(64)}`,
    budgets: [{
      name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed',
    }],
  }],
  causal_ledger: [],
  finalist_decisions: [],
  directives: [],
  promotion: null,
  completion_certificate: null,
  budget: { counters: [{ name: 'episodes', hard_limit: 8, used: 2, reserved: 0, remaining: 6 }] },
  controller: { status: 'owned', lease_generation: 2 },
  allowed_actions: [{ kind: 'propose_hypothesis', mode: 'execute', reason: 'owned' }],
  protection: {
    raw_examples_included: false, per_example_outputs_included: false, protected_metrics_included: false,
    selection_inputs_included: false, selection_outputs_included: false,
    protected_inputs_included: false, protected_outputs_included: false,
  },
}

describe('PromptOptimizationToolRow', () => {
  it.each([
    ['running', 'ongoing'],
    ['error', 'error'],
    ['stopped', 'warning'],
  ] as const)('maps %s to the shared state dot %s', (state, dot) => {
    const view = render(
      <PromptOptimizationToolRow state={state} icon={<i data-testid="icon" />} title="Title" summary="Summary" t={t}>
        <span>Body</span>
      </PromptOptimizationToolRow>,
    )
    expect(view.container.querySelector(`[data-state="${dot}"]`)).not.toBeNull()
    expect(view.queryByTestId('icon')).toBeNull()
  })

  it('keeps the success icon and toggles details plus inspect action', () => {
    const inspect = vi.fn()
    const view = render(
      <PromptOptimizationToolRow state="ok" icon={<i data-testid="icon" />} title="Title" summary="Summary" inspect={inspect} t={t}>
        <span>Body</span>
      </PromptOptimizationToolRow>,
    )
    expect(view.getByTestId('icon')).toBeTruthy()
    expect(view.queryByText('Body')).toBeNull()
    fireEvent.click(view.getByRole('button', { name: /Title/ }))
    expect(view.getByText('Body')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: '检查调用' }))
    expect(inspect).toHaveBeenCalledOnce()
  })
})

describe('PromptOptimizationObserveRow', () => {
  it('summarizes a running observation with and without an expected revision', () => {
    const withRevision = renderObserve({
      block: runningPromptOptimizationCall('prompt_optimization_observe', {
        study_id: 'segmentation-v1', expected_revision: 4,
      }),
    })
    expect(withRevision.getByText('segmentation-v1 · r4 · 运行中')).toBeTruthy()
    cleanup()
    const withoutRevision = renderObserve({
      block: runningPromptOptimizationCall('prompt_optimization_observe', { study_id: 'segmentation-v1' }),
    })
    expect(withoutRevision.getByText('segmentation-v1 · 运行中')).toBeTruthy()
  })

  it('renders the complete blind observation and its protected-data signal', () => {
    const inspect = vi.fn()
    const view = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'segmentation-v1', expected_revision: 4 }, observeResult),
      inspect,
    })
    expect(view.getByText('segmentation-v1 · r4 · Controller 已拥有')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /观察 Prompt Study/ }))
    for (const expected of [
      'Improve segmentation.', 'a'.repeat(64), `artifact:sha256:${'a'.repeat(64)}`, 'score_bps: 8340',
      `cluster-model-suffix · suffix · 18 · 1500 bps · artifact:sha256:${'b'.repeat(64)}`,
      'hypothesis-1 · active · Add examples. · Reject without improvement. · cluster-model-suffix',
      `episode-${'1'.repeat(64)} · open · hypothesis-1 · 1/3`,
      `candidate-${'d'.repeat(64)} · materialized · episode-${'1'.repeat(64)} #1 · hypothesis-1 · g1 · 无 · artifact:sha256:${'e'.repeat(64)} · ${'e'.repeat(64)}`,
      `evaluation-run-${'f'.repeat(64)} · completed · candidate-${'d'.repeat(64)} · screen/static-v1 · Attempt 1 · episodes: 1 committed / 0 released / 0 reserved · static_screen_pass_bps: 10000 · artifact:sha256:${'f'.repeat(64)}`,
      'episodes: 2/8 · reserved 0 · 6', 'propose_hypothesis · execute · owned',
      '原始样本、Selection/Protected 输入、逐调用输出和 protected 指标均未进入观测',
    ]) expect(view.getByText(expected)).toBeTruthy()
    expect(view.getByText('2')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: '检查调用' }))
    expect(inspect).toHaveBeenCalledOnce()
  })

  it('renders causal reflection both with and without prioritized clusters', () => {
    const causalBase = {
      candidate_id: `candidate-${'d'.repeat(64)}`,
      hypothesis_id: 'hypothesis-1', hypothesis_outcome: 'rejected', aligned_sample_count: 2,
      outcome_counts: { persistent_failure: 1, retained_correct: 1 },
      evidence_ref: `artifact:sha256:${'9'.repeat(64)}`, committed_revision: 4,
    }
    const reflection = {
      schema_version: 1,
      unclustered_failure_count: 0, parse_failure_count: 1, candidate_hard_validity_bps: 9_500,
      delta_combined_score_bps: { overall: -20, target: -10, guard: -30 },
      transition_counts: { fixed_badcase: 0, new_regression: 0, persistent_failure: 1 },
    }
    const view = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'segmentation-v1' }, {
        ...observeResult,
        causal_ledger: [
          { ...causalBase, evaluation_run_id: `evaluation-run-${'1'.repeat(64)}` },
          {
            ...causalBase, evaluation_run_id: `evaluation-run-${'2'.repeat(64)}`,
            reflection: { ...reflection, prioritized_failing_clusters: [] },
          },
          {
            ...causalBase, evaluation_run_id: `evaluation-run-${'3'.repeat(64)}`,
            reflection: {
              ...reflection,
              prioritized_failing_clusters: [{
                cluster_id: 'cluster-model-suffix', unresolved_count: 1,
                new_regression_count: 0, persistent_failure_count: 1, unstable_count: 0,
              }],
            },
          },
        ],
      }),
    })
    fireEvent.click(view.getByRole('button', { name: /观察 Prompt Study/ }))
    expect(view.getByText(/clusters cluster-model-suffix:1/)).toBeTruthy()
    expect(view.getAllByText(/candidate-.*rejected.*persistent_failure: 1/)).toHaveLength(3)
  })

  it('renders the complete public Gate decision, promotion, and Certificate without protected data', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'1'.repeat(64)}`
    const decisionHash = '2'.repeat(64)
    const view = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'segmentation-v1' }, {
        ...observeResult,
        revision: 11,
        state: 'completed',
        frontier: { candidates: [{ ...observeResult.frontier.candidates[0], status: 'promoted' }] },
        evaluations: [
          ...observeResult.evaluations,
          {
            evaluation_run_id: evaluationRunId,
            candidate_id: candidateId,
            evaluation_scope: 'protected',
            evaluation_profile: 'protected-v1',
            screen_manifest_sha256: '8'.repeat(64),
            selection_manifest_sha256: '9'.repeat(64),
            status: 'completed',
            attempt: 1,
            reason_code: 'GATE_COMPLETED',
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
          protected_metrics: { private_metric: 9_999 },
          harness_session_id: 'private-session',
        },
      }),
    })
    fireEvent.click(view.getByRole('button', { name: /观察 Prompt Study/ }))
    expect(view.getByText(new RegExp(
      `Screen manifest ${'8'.repeat(64)} · Selection manifest ${'9'.repeat(64)}.*GATE_COMPLETED.*Gate 裁决 pass/PROTECTED_THRESHOLDS_MET · 重复次数 3 · 已晋级 是 · 裁决哈希 ${decisionHash}`,
    ))).toBeTruthy()
    expect(view.getByText(new RegExp(
      `${candidateId} · ${evaluationRunId} · r11 .* ${decisionHash}`,
    ))).toBeTruthy()
    const certificate = view.getByText('Completion Certificate').closest('section')
    expect(certificate).not.toBeNull()
    for (const expected of [
      `completion-certificate-${'7'.repeat(64)}`, '7'.repeat(64), 'segmentation-v1',
      '11', 'promoted', candidateId, evaluationRunId, 'goal-prompt-optimization',
      '3'.repeat(64), '4'.repeat(64), decisionHash, '5'.repeat(64), '6'.repeat(64),
    ]) expect(within(certificate as HTMLElement).getByText(expected)).toBeTruthy()
    expect(view.container.textContent).not.toContain('private_metric')
    expect(view.container.textContent).not.toContain('private-session')
  })

  it('renders a Kernel-proven exhaustion Certificate without private requirement rows', () => {
    const directiveId = `directive-${'8'.repeat(64)}`
    const episodeId = `episode-${'1'.repeat(64)}`
    const view = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'segmentation-v1' }, {
        ...observeResult,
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
      }),
    })

    fireEvent.click(view.getByRole('button', { name: /观察 Prompt Study/ }))
    const certificate = view.getByText('Completion Certificate').closest('section')
    expect(certificate).not.toBeNull()
    for (const expected of [
      `completion-certificate-${'7'.repeat(64)}`, '7'.repeat(64), 'segmentation-v1', '21',
      'exhausted', directiveId, episodeId, 'hypothesis-1',
      'NEXT_EPISODE_BUDGET_INSUFFICIENT', 'model_calls', 'goal-prompt-optimization',
      '3'.repeat(64), '4'.repeat(64), '5'.repeat(64), '6'.repeat(64),
    ]) expect(within(certificate as HTMLElement).getByText(expected)).toBeTruthy()
    expect(view.container.textContent).not.toContain('private_requirements')
    expect(view.container.textContent).not.toContain('remaining')
  })

  it('renders a vetoed Gate decision without a promotion', () => {
    const view = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'segmentation-v1' }, {
        ...observeResult,
        evaluations: [{
          ...observeResult.evaluations[0],
          gate_decision: {
            decision: 'veto', reason_code: 'PROTECTED_TARGET_LCB_TOO_LOW',
            decision_hash: '2'.repeat(64), repeat_count: 3, promoted: false,
          },
        }],
      }),
    })
    fireEvent.click(view.getByRole('button', { name: /观察 Prompt Study/ }))
    expect(view.getByText(/Gate 裁决 veto\/PROTECTED_TARGET_LCB_TOO_LOW · 重复次数 3 · 已晋级 否/)).toBeTruthy()
  })

  it('does not render a partial malformed completion certificate', () => {
    const view = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'segmentation-v1' }, {
        ...observeResult,
        completion_certificate: {
          schema_version: 1,
          certificate_id: `completion-certificate-${'7'.repeat(64)}`,
          protected_metrics: { private_metric: 9_999 },
        },
      }),
    })
    fireEvent.click(view.getByRole('button', { name: /观察 Prompt Study/ }))
    expect(view.queryByText('Completion Certificate')).toBeNull()
    expect(view.container.textContent).not.toContain('private_metric')
  })

  it('renders CandidatePool, Pareto, causal, dev, adaptive-band, and continuation evidence', () => {
    const episodeId = `episode-${'1'.repeat(64)}`
    const candidateId = `candidate-${'d'.repeat(64)}`
    const topKReport = `artifact:sha256:${'4'.repeat(64)}`
    const paretoReport = `artifact:sha256:${'5'.repeat(64)}`
    const causalEvidence = `artifact:sha256:${'7'.repeat(64)}`
    const devReport = `artifact:sha256:${'9'.repeat(64)}`
    const view = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'segmentation-v1' }, {
        ...observeResult,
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
        frontier: { candidates: [{ ...observeResult.frontier.candidates[0], status: 'ineligible' }] },
        evaluations: [
          ...observeResult.evaluations,
          {
            evaluation_run_id: `evaluation-run-${'8'.repeat(64)}`,
            candidate_id: candidateId, evaluation_scope: 'development', evaluation_profile: 'dev-v1',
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
          evaluation_run_id: `evaluation-run-${'6'.repeat(64)}`, candidate_id: candidateId,
          hypothesis_id: 'hypothesis-1', hypothesis_outcome: 'supported', aligned_sample_count: 6,
          outcome_counts: { improved: 4, regressed: 1, unchanged: 1 },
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
          evaluation_run_id: `evaluation-run-${'8'.repeat(64)}`, candidate_id: candidateId,
          episode_id: episodeId, decision: 'reject', reason_code: 'DEV_LCB_BELOW_ADAPTIVE_BAND',
          gate_band: 'late', reason_codes: ['TARGET_LCB_TOO_LOW', 'HYSTERESIS_HOLD'],
          decision_hash: 'a'.repeat(64), report_ref: devReport, committed_revision: 18,
          protected_metrics: { private_metric: 9_999 },
        }],
        directives: [{
          directive_id: `directive-${'b'.repeat(64)}`, operation: 'continue', episode_id: episodeId,
          hypothesis_id: 'hypothesis-1', target_cluster_ids: ['cluster-model-suffix'],
          evidence_refs: [devReport], next_action: 'open_episode', committed_revision: 19,
        }],
      }),
    })
    fireEvent.click(view.getByRole('button', { name: /观察 Prompt Study/ }))
    for (const expected of [
      `${episodeId} · closed · hypothesis-1 · 1/3 · Finalist ${candidateId}`,
      `select_candidates · shortlisted · ${episodeId} · ${candidateId} · ${topKReport}`,
      `select_finalist · finalist_selected · ${episodeId} · ${candidateId} · Finalist ${candidateId} · ${paretoReport}`,
      `${candidateId} · supported · 6 · improved: 4, regressed: 1, unchanged: 1 · 下一轮反思: hard_validity 9500 bps, parse_failures 1, combined_delta 200/400/-50 bps, clusters cluster-model-suffix:2 · ${causalEvidence}`,
      `${candidateId} · reject/DEV_LCB_BELOW_ADAPTIVE_BAND · 自适应区间 late · TARGET_LCB_TOO_LOW, HYSTERESIS_HOLD · ${devReport}`,
      `continue · ${episodeId} · hypothesis-1 · 下一原子动作 open_episode · cluster-model-suffix`,
    ]) expect(view.getByText(expected)).toBeTruthy()
    expect(view.getByText(new RegExp(`Dev manifest ${'8'.repeat(64)}`))).toBeTruthy()
    expect(view.container.textContent).not.toContain('private-dev-input')
    expect(view.container.textContent).not.toContain('private-selection-output')
    expect(view.container.textContent).not.toContain('private_metric')
  })

  it('renders empty sections and an unbound Controller without a protection claim', () => {
    const view = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'empty' }, {
        study_id: 'empty', revision: 7, controller: { status: 'unbound' },
        hypotheses: [{
          hypothesis_id: 'h-empty-targets', status: 'proposed', statement: 'Empty target fixture.',
          falsification_condition: 'Reject.', target_cluster_ids: [], evidence_refs: [],
        }],
      }),
    })
    expect(view.getByText('empty · r7 · Controller 未绑定')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /观察 Prompt Study/ }))
    for (const sectionTitle of [
      '聚合指标', '失败簇', 'CandidatePool Episodes', 'Top-K / Pareto 排名',
      'Candidate frontier', 'Evaluation runs', '因果账本', 'Finalist 决策',
      'Continuation 指令', '硬预算', '允许动作',
    ]) {
      const section = view.getByText(sectionTitle).closest('section')
      expect(section).not.toBeNull()
      expect(within(section as HTMLElement).getByText('无')).toBeTruthy()
    }
    expect(view.getByText(/h-empty-targets · proposed · Empty target fixture. · Reject. · 无/)).toBeTruthy()
    expect(view.queryByText(/Selection 输入.*protected 指标均未进入观测/)).toBeNull()
  })

  it('renders error, stopped, and malformed summaries', () => {
    const error = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'failed' }, {}, {
        isError: true,
        error: { name: 'PromptOptimizationError', code: 'STUDY_REVISION_MISMATCH' },
        content: [{ type: 'text', text: 'revision mismatch' }],
      }),
    })
    expect(error.getByText('failed · STUDY_REVISION_MISMATCH')).toBeTruthy()
    fireEvent.click(error.getByRole('button', { name: /观察 Prompt Study/ }))
    expect(error.getByText(/错误码: STUDY_REVISION_MISMATCH/)).toBeTruthy()
    expect(error.getByText(/错误: revision mismatch/)).toBeTruthy()
    cleanup()

    const stopped = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'stopped' }, {}, {
        isError: true, error: { name: 'ToolError', code: 'interrupted' }, content: [],
      }),
    })
    expect(stopped.getByText('stopped · interrupted')).toBeTruthy()
    cleanup()

    const codeLess = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'failed-no-code' }, {}, {
        isError: true, content: [],
      }),
    })
    expect(codeLess.getByText('failed-no-code · 失败')).toBeTruthy()
    cleanup()

    const malformed = renderObserve({
      block: settled('prompt_optimization_observe', { study_id: 'broken' }, {}, {
        content: [{ type: 'text', text: '{}' }],
      }),
    })
    expect(malformed.getByText('broken · 结果格式无法识别')).toBeTruthy()
    fireEvent.click(malformed.getByRole('button', { name: /观察 Prompt Study/ }))
    expect(malformed.getByText('结果格式无法识别')).toBeTruthy()
  })
})

describe('PromptOptimizationHypothesisRow', () => {
  const args = {
    study_id: 'segmentation-v1', expected_revision: 4, operation: 'propose',
    hypothesis_id: 'hypothesis-2', statement: 'Add examples.',
    falsification_condition: 'Reject without improvement.',
    target_cluster_ids: ['cluster-model-suffix'], evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
    rationale: 'Largest cluster.',
  }

  it('summarizes running proposals with and without a revision', () => {
    const withRevision = renderHypothesis({
      block: runningPromptOptimizationCall('prompt_optimization_hypothesis', args),
    })
    expect(withRevision.getByText('propose hypothesis-2 · r4 · 运行中')).toBeTruthy()
    cleanup()
    const withoutRevision = renderHypothesis({
      block: runningPromptOptimizationCall('prompt_optimization_hypothesis', {
        ...args, expected_revision: undefined,
      }),
    })
    expect(withoutRevision.getByText('propose hypothesis-2 · 运行中')).toBeTruthy()
  })

  it.each([
    ['propose', '提出假设', 'proposed'],
    ['revise', '修订假设', 'active'],
    ['retire', '淘汰假设', 'retired'],
  ] as const)('renders a successful %s transition', (operation, title, status) => {
    const view = renderHypothesis({
      block: settled('prompt_optimization_hypothesis', { ...args, operation }, {
        study_id: 'segmentation-v1', operation, hypothesis_id: 'hypothesis-2', status,
        previous_revision: 4, new_revision: 5,
      }),
    })
    expect(view.getByText(`${operation} hypothesis-2 · r4 → r5`)).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: new RegExp(title) }))
    for (const expected of [
      'segmentation-v1', operation, 'hypothesis-2', 'Add examples.',
      'Reject without improvement.', 'cluster-model-suffix',
      `artifact:sha256:${'b'.repeat(64)}`, 'Largest cluster.', status, '4 → 5',
    ]) expect(view.getByText(expected)).toBeTruthy()
    cleanup()
  })

  it('renders empty proposal lists, unknown results, failures, and stopped calls', () => {
    const empty = renderHypothesis({
      block: settled('prompt_optimization_hypothesis', {
        study_id: 'empty', hypothesis_id: 'h-empty', operation: 'revise',
      }, {
        study_id: 'empty', hypothesis_id: 'h-empty', operation: 'revise', status: 'active',
        previous_revision: 8, new_revision: 9,
      }),
    })
    fireEvent.click(empty.getByRole('button', { name: /修订假设/ }))
    expect(empty.getAllByText('无')).toHaveLength(2)
    cleanup()

    const malformed = renderHypothesis({
      block: settled('prompt_optimization_hypothesis', {}, {}),
    })
    expect(malformed.getByText('unknown c1 · 结果格式无法识别')).toBeTruthy()
    expect(malformed.getByText('提交假设动作')).toBeTruthy()
    fireEvent.click(malformed.getByRole('button', { name: /提交假设动作/ }))
    expect(malformed.getByText('结果格式无法识别')).toBeTruthy()
    cleanup()

    const failed = renderHypothesis({
      block: settled('prompt_optimization_hypothesis', {
        study_id: 'failed', hypothesis_id: 'h-failed', operation: 'retire',
      }, {}, {
        isError: true, error: { name: 'PromptOptimizationError', code: 'HYPOTHESIS_NOT_MUTABLE' },
        content: [{ type: 'text', text: 'not mutable' }],
      }),
    })
    expect(failed.getByText('retire h-failed · HYPOTHESIS_NOT_MUTABLE')).toBeTruthy()
    fireEvent.click(failed.getByRole('button', { name: /淘汰假设/ }))
    expect(failed.getByText(/错误码: HYPOTHESIS_NOT_MUTABLE/)).toBeTruthy()
    expect(failed.getByText(/错误: not mutable/)).toBeTruthy()
    cleanup()

    const stopped = renderHypothesis({
      block: settled('prompt_optimization_hypothesis', {
        study_id: 'stopped', hypothesis_id: 'h-stopped', operation: 'propose',
      }, {}, {
        isError: true, error: { name: 'ToolError', code: 'interrupted' }, content: [],
      }),
    })
    expect(stopped.getByText('propose h-stopped · interrupted')).toBeTruthy()
    cleanup()

    const codeLess = renderHypothesis({
      block: settled('prompt_optimization_hypothesis', {
        study_id: 'failed-no-code', hypothesis_id: 'h-failed-no-code', operation: 'propose',
      }, {}, { isError: true, content: [] }),
    })
    expect(codeLess.getByText('propose h-failed-no-code · 失败')).toBeTruthy()
  })
})


describe('PromptOptimizationExperimentRow', () => {
  const args = {
    study_id: 'segmentation-v1', expected_revision: 5, operation: 'materialize_candidate',
    hypothesis_id: 'hypothesis-1', parent_candidate_ids: [],
    candidate_prompt: 'Sensitive Candidate Prompt content that must stay out of the dedicated row.',
    evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`],
    rationale: 'Test the active suffix-boundary hypothesis.',
  }

  it('summarizes running Candidate materialization without rendering Prompt content', () => {
    const view = renderExperiment({
      block: runningPromptOptimizationCall('prompt_optimization_experiment', args),
    })
    expect(view.getByText('materialize_candidate hypothesis-1 · r5 · 运行中')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /物化 Candidate/ }))
    expect(view.queryByText(args.candidate_prompt)).toBeNull()
    expect(view.getByText('专属摘要和后续观测不显示 Candidate Prompt；原文仍保留在会话工具参数中，并作为 Candidate 内容写入私有 Artifact Store。')).toBeTruthy()

    cleanup()
    const withoutRevision = { ...args } as Partial<typeof args>
    delete withoutRevision.expected_revision
    const noRevision = renderExperiment({
      block: runningPromptOptimizationCall('prompt_optimization_experiment', withoutRevision),
    })
    expect(noRevision.getByText('materialize_candidate hypothesis-1 · 运行中')).toBeTruthy()
  })

  it('renders committed Candidate identity, Artifact, budget, and revision', () => {
    const promptHash = 'e'.repeat(64)
    const candidateId = `candidate-${'d'.repeat(64)}`
    const view = renderExperiment({
      block: settled('prompt_optimization_experiment', args, {
        study_id: 'segmentation-v1', operation: 'materialize_candidate', candidate_id: candidateId,
        episode_id: `episode-${'1'.repeat(64)}`, candidate_ordinal: 1,
        hypothesis_id: 'hypothesis-1', status: 'materialized', generation: 1,
        parent_candidate_ids: [], prompt_artifact_ref: `artifact:sha256:${promptHash}`,
        prompt_sha256: promptHash, budget: { name: 'candidates', committed: 1, remaining: 24 },
        previous_revision: 5, new_revision: 6,
      }),
    })
    expect(view.getByText(`${candidateId} · r5 → r6`)).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /物化 Candidate/ }))
    for (const expected of [
      'segmentation-v1', 'materialize_candidate', 'hypothesis-1', candidateId, 'materialized',
      `episode-${'1'.repeat(64)}`,
      `artifact:sha256:${promptHash}`, promptHash, 'candidates · committed 1 · remaining 24', '5 → 6',
      'Test the active suffix-boundary hypothesis.',
    ]) expect(view.getByText(expected)).toBeTruthy()
    expect(view.getByText('Candidate 序号').nextElementSibling?.textContent).toBe('1')
    expect(view.queryByText(args.candidate_prompt)).toBeNull()
  })

  it('renders Screen and recovery Evaluation attempts without protected worker data', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'f'.repeat(64)}`
    const screen = renderExperiment({
      block: settled('prompt_optimization_experiment', {
        study_id: 'segmentation-v1', expected_revision: 6, operation: 'screen_candidate',
        candidate_id: candidateId, evaluation_profile: 'static-v1',
        evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`], rationale: 'Run Screen.',
      }, {
        study_id: 'segmentation-v1', operation: 'screen_candidate',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'screen', evaluation_profile: 'static-v1', status: 'running', attempt: 1,
        job_id: 'prompt-optimization-evaluation-1',
        budgets: [{ name: 'episodes', reserved: 1, remaining: 4 }],
        previous_revision: 6, new_revision: 7,
      }),
    })
    expect(screen.getByText(`${evaluationRunId} · r6 → r7`)).toBeTruthy()
    fireEvent.click(screen.getByRole('button', { name: /运行 Candidate Screen/ }))
    for (const expected of [
      candidateId, evaluationRunId, 'screen', 'static-v1', 'prompt-optimization-evaluation-1',
      'running', 'episodes · reserved 1 · remaining 4', '6 → 7',
    ]) expect(screen.getByText(expected)).toBeTruthy()
    expect(screen.getByText(/原始样本、逐样本输出、protected 指标与 evidence、worker 日志和文件路径均不会进入会话展示/)).toBeTruthy()
    cleanup()

    const recovery = renderExperiment({
      block: settled('prompt_optimization_recover', {
        study_id: 'segmentation-v1', expected_revision: 7,
        evaluation_run_id: evaluationRunId, rationale: 'Recorded Job is absent.',
      }, {
        study_id: 'segmentation-v1', operation: 'recover',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'screen', evaluation_profile: 'static-v1', status: 'running', attempt: 2,
        job_id: 'prompt-optimization-evaluation-2',
        budgets: [{ name: 'episodes', reserved: 1, remaining: 4 }],
        previous_revision: 7, new_revision: 8,
      }),
    })
    expect(recovery.getByText(`${evaluationRunId} · r7 → r8`)).toBeTruthy()
    fireEvent.click(recovery.getByRole('button', { name: /恢复 Evaluation/ }))
    expect(recovery.getByText('prompt-optimization-evaluation-2')).toBeTruthy()
    expect(recovery.getByText('2')).toBeTruthy()
  })

  it('renders Selection identity and aggregate-only budget details without private data', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'e'.repeat(64)}`
    const checkpointHash = '1'.repeat(64)
    const manifestHash = '2'.repeat(64)
    const privateInput = '华为mate60pro手机壳'
    const view = renderExperiment({
      block: settled('prompt_optimization_experiment', {
        study_id: 'segmentation-v1', expected_revision: 8, operation: 'evaluate_candidate',
        candidate_id: candidateId, evaluation_profile: 'selection-v1',
        evidence_refs: [`artifact:sha256:${'b'.repeat(64)}`], rationale: 'Run Selection.',
      }, {
        study_id: 'segmentation-v1', operation: 'evaluate_candidate',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'selection', evaluation_profile: 'selection-v1', status: 'running', attempt: 1,
        job_id: 'prompt-optimization-evaluation-3',
        budgets: [
          { name: 'episodes', reserved: 1, remaining: 3 },
          { name: 'model_calls', reserved: 6, remaining: 14 },
          { name: 'selection_samples', reserved: 12, remaining: 88 },
        ],
        selection: {
          checkpoint_sha256: checkpointHash, manifest_sha256: manifestHash,
          sample_count: 2, repeat_count: 3,
          evaluator_provider: 'selection-mock', evaluator_model: 'selection-model',
        },
        previous_revision: 8, new_revision: 9,
      }),
    })
    expect(view.getByText(`${evaluationRunId} · r8 → r9`)).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /运行 Candidate Selection/ }))
    for (const expected of [
      'selection', 'selection-v1', checkpointHash, manifestHash, '2 × 3',
      'selection-mock / selection-model', 'episodes · reserved 1 · remaining 3',
      'model_calls · reserved 6 · remaining 14',
      'selection_samples · reserved 12 · remaining 88',
    ]) expect(view.getByText(expected)).toBeTruthy()
    expect(view.container.textContent).not.toContain(privateInput)
    expect(view.getByText(/这里只显示 Evaluation Run、Harness Job 和聚合结果/)).toBeTruthy()
  })

  it('renders deterministic Screen Top-K and Pareto finalist commits', () => {
    const episodeId = `episode-${'1'.repeat(64)}`
    const firstCandidateId = `candidate-${'d'.repeat(64)}`
    const secondCandidateId = `candidate-${'7'.repeat(64)}`
    const shortlistReport = `artifact:sha256:${'5'.repeat(64)}`
    const shortlist = renderExperiment({
      block: settled('prompt_optimization_experiment', {
        study_id: 'segmentation-v1', expected_revision: 10, operation: 'select_candidates',
        episode_id: episodeId, evidence_refs: [`artifact:sha256:${'4'.repeat(64)}`],
        rationale: 'Commit deterministic Screen Top-K.',
      }, {
        study_id: 'segmentation-v1', operation: 'select_candidates', episode_id: episodeId,
        status: 'shortlisted', selected_candidate_ids: [firstCandidateId, secondCandidateId],
        report_ref: shortlistReport, report_sha256: '5'.repeat(64),
        previous_revision: 10, new_revision: 11,
      }),
    })
    expect(shortlist.getByText(`${episodeId} · r10 → r11`)).toBeTruthy()
    fireEvent.click(shortlist.getByRole('button', { name: /选择 Screen Top-K/ }))
    expect(shortlist.getByText(`${firstCandidateId}, ${secondCandidateId}`)).toBeTruthy()
    expect(shortlist.getByText(`${shortlistReport} · ${'5'.repeat(64)}`)).toBeTruthy()
    cleanup()

    const finalistReport = `artifact:sha256:${'8'.repeat(64)}`
    const finalist = renderExperiment({
      block: settled('prompt_optimization_experiment', {
        study_id: 'segmentation-v1', expected_revision: 15, operation: 'select_finalist',
        episode_id: episodeId, evidence_refs: [`artifact:sha256:${'6'.repeat(64)}`],
        rationale: 'Commit the unique Pareto finalist.',
      }, {
        study_id: 'segmentation-v1', operation: 'select_finalist', episode_id: episodeId,
        status: 'finalist_selected', selected_candidate_ids: [firstCandidateId, secondCandidateId],
        finalist_candidate_id: firstCandidateId,
        report_ref: finalistReport, report_sha256: '8'.repeat(64),
        previous_revision: 15, new_revision: 16,
      }),
    })
    expect(finalist.getByText(`${episodeId} · r15 → r16`)).toBeTruthy()
    fireEvent.click(finalist.getByRole('button', { name: /选择 Pareto Finalist/ }))
    expect(finalist.getByText(firstCandidateId)).toBeTruthy()
    expect(finalist.getByText(`${finalistReport} · ${'8'.repeat(64)}`)).toBeTruthy()
  })

  it('renders independent K-repeat dev evaluation metadata without private samples', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'8'.repeat(64)}`
    const checkpointHash = '1'.repeat(64)
    const manifestHash = '9'.repeat(64)
    const view = renderExperiment({
      block: settled('prompt_optimization_experiment', {
        study_id: 'segmentation-v1', expected_revision: 16, operation: 'evaluate_finalist',
        candidate_id: candidateId, evaluation_profile: 'dev-v1',
        evidence_refs: [`artifact:sha256:${'8'.repeat(64)}`],
        rationale: 'Validate the finalist on independent dev evidence.',
      }, {
        study_id: 'segmentation-v1', operation: 'evaluate_finalist',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'development', evaluation_profile: 'dev-v1', status: 'running', attempt: 1,
        job_id: 'prompt-optimization-evaluation-5',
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
      }),
    })
    expect(view.getByText(`${evaluationRunId} · r16 → r17`)).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /运行独立 Dev 评估/ }))
    for (const expected of [
      'development', 'dev-v1', checkpointHash, manifestHash, '2 × 3',
      'dev-provider / dev-model', 'model_calls · reserved 6 · remaining 14',
      'development_samples · reserved 12 · remaining 188',
    ]) expect(view.getByText(expected)).toBeTruthy()
    expect(view.container.textContent).not.toContain('private-dev-input')
  })

  it('renders opened Episode budgets and protected Gate metadata', () => {
    const episodeId = `episode-${'1'.repeat(64)}`
    const opened = renderExperiment({
      block: settled('prompt_optimization_experiment', {
        study_id: 'segmentation-v1', expected_revision: 5, operation: 'open_episode',
        hypothesis_id: 'hypothesis-1', candidate_limit: 2,
      }, {
        study_id: 'segmentation-v1', operation: 'open_episode', episode_id: episodeId,
        hypothesis_id: 'hypothesis-1', status: 'open', candidate_limit: 2, candidate_count: 0,
        budget: { name: 'episodes', reserved: 1, remaining: 7 },
        previous_revision: 5, new_revision: 6,
      }),
    })
    expect(opened.getByText(`${episodeId} · r5 → r6`)).toBeTruthy()
    fireEvent.click(opened.getByRole('button', { name: /开启优化 Episode/ }))
    expect(opened.getByText('Candidate 上限').nextElementSibling?.textContent).toBe('2')
    expect(opened.getByText('Candidate 数量').nextElementSibling?.textContent).toBe('0')
    expect(opened.getByText('episodes · reserved 1 · remaining 7')).toBeTruthy()
    cleanup()

    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'9'.repeat(64)}`
    const gate = renderExperiment({
      block: settled('prompt_optimization_request_gate', {
        study_id: 'segmentation-v1', expected_revision: 20, candidate_id: candidateId,
      }, {
        study_id: 'segmentation-v1', operation: 'request_gate',
        evaluation_run_id: evaluationRunId, candidate_id: candidateId,
        evaluation_scope: 'protected', evaluation_profile: 'protected-v1',
        status: 'running', attempt: 1, job_id: 'prompt-optimization-evaluation-6',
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
      }),
    })
    expect(gate.getByText(`${evaluationRunId} · r20 → r21`)).toBeTruthy()
    fireEvent.click(gate.getByRole('button', { name: /请求受保护 Gate/ }))
    expect(gate.getByText('2 × 3')).toBeTruthy()
    expect(gate.getByText('protected-provider / protected-model')).toBeTruthy()
    expect(gate.getByText(/这里只显示 Evaluation Run、Harness Job 和聚合结果/)).toBeTruthy()
  })

  it('renders malformed, failure, and stopped Candidate actions', () => {
    const malformed = renderExperiment({
      block: settled('prompt_optimization_experiment', {}, {}),
    })
    expect(malformed.getByText('unknown c1 · 结果格式无法识别')).toBeTruthy()
    cleanup()

    const failed = renderExperiment({
      block: settled('prompt_optimization_experiment', args, {}, {
        isError: true, error: { name: 'PromptOptimizationError', code: 'BUDGET_EXHAUSTED' },
        content: [{ type: 'text', text: 'candidate budget exhausted' }],
      }),
    })
    expect(failed.getByText('materialize_candidate hypothesis-1 · BUDGET_EXHAUSTED')).toBeTruthy()
    fireEvent.click(failed.getByRole('button', { name: /物化 Candidate/ }))
    expect(failed.getByText(/错误码: BUDGET_EXHAUSTED/)).toBeTruthy()
    cleanup()

    const stopped = renderExperiment({
      block: settled('prompt_optimization_experiment', args, {}, {
        isError: true, error: { name: 'ToolError', code: 'interrupted' }, content: [],
      }),
    })
    expect(stopped.getByText('materialize_candidate hypothesis-1 · interrupted')).toBeTruthy()
    cleanup()

    const codeLess = renderExperiment({
      block: settled('prompt_optimization_experiment', args, {}, {
        isError: true,
        content: [{ type: 'text', text: 'candidate materialization failed' }],
      }),
    })
    expect(codeLess.getByText('materialize_candidate hypothesis-1 · 失败')).toBeTruthy()
  })
})

describe('PromptOptimizationDirectiveRow', () => {
  const evidenceRef = `artifact:sha256:${'9'.repeat(64)}`
  const args = {
    study_id: 'segmentation-v1', expected_revision: 18, operation: 'continue',
    episode_id: `episode-${'1'.repeat(64)}`,
    target_cluster_ids: ['cluster-model-suffix'],
    evidence_refs: [evidenceRef],
    rationale: 'Continue after the independent dev rejection.',
  }

  it('renders one atomic continuation decision without implying execution', () => {
    const view = renderDirective({
      block: settled('prompt_optimization_directive', args, {
        study_id: 'segmentation-v1', directive_id: `directive-${'a'.repeat(64)}`,
        operation: 'continue', episode_id: args.episode_id, hypothesis_id: 'hypothesis-1',
        target_cluster_ids: args.target_cluster_ids, evidence_refs: args.evidence_refs,
        next_action: 'open_episode', study_state: 'exploring',
        previous_revision: 18, new_revision: 19,
      }),
    })
    expect(view.getByText('continue · r18 → r19')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /选择下一轮优化方向/ }))
    for (const expected of [
      `directive-${'a'.repeat(64)}`, args.episode_id, 'hypothesis-1', 'cluster-model-suffix',
      evidenceRef, 'open_episode', 'exploring', '18 → 19',
      '该指令只记录下一轮研究方向，不会自动执行后续 Hypothesis、Episode、Candidate、Evaluation 或 Gate。',
    ]) expect(view.getByText(expected)).toBeTruthy()
  })

  it('renders running, stopped, malformed, and empty directive values', () => {
    const running = renderDirective({
      block: runningPromptOptimizationCall('prompt_optimization_directive', {
        study_id: 'segmentation-v1', target_cluster_ids: [], evidence_refs: [],
      }),
    })
    expect(running.getByText('unknown segmentation-v1 · 运行中')).toBeTruthy()
    fireEvent.click(running.getByRole('button', { name: /选择下一轮优化方向/ }))
    expect(running.getAllByText('无')).toHaveLength(2)
    cleanup()

    const stopped = renderDirective({
      block: settled('prompt_optimization_directive', { study_id: 'stopped', operation: 'continue' }, {}, {
        isError: true, content: [],
      }),
    })
    expect(stopped.getByText('continue stopped · 失败')).toBeTruthy()
    cleanup()

    const malformed = renderDirective({
      block: settled('prompt_optimization_directive', { study_id: 'malformed' }, {}),
    })
    expect(malformed.getByText('unknown malformed · 结果格式无法识别')).toBeTruthy()
    fireEvent.click(malformed.getByRole('button', { name: /选择下一轮优化方向/ }))
    expect(malformed.getByText('结果格式无法识别')).toBeTruthy()
  })

  it('renders directive failures against the requested Episode', () => {
    const view = renderDirective({
      block: settled('prompt_optimization_directive', args, {}, {
        isError: true,
        error: { name: 'PromptOptimizationError', code: 'FORBIDDEN_ARTIFACT_REF' },
        content: [{ type: 'text', text: 'evidence is outside the Episode' }],
      }),
    })
    expect(view.getByText(`continue ${args.episode_id} · FORBIDDEN_ARTIFACT_REF`)).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /选择下一轮优化方向/ }))
    expect(view.getByText(/错误: evidence is outside the Episode/)).toBeTruthy()
  })
})
