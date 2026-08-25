// @vitest-environment jsdom
import { cleanup, fireEvent, render } from '@testing-library/react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import type { ToolResultNode } from '@deepseek-ai/dsh-client-runtime/client'
import { makeTranslate } from '@deepseek-ai/dsh-client-test-runtime'
import { PromptOptimizationObserveRow, PromptOptimizationToolRow } from '../src/client/PromptOptimizationObserveRow.tsx'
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

function settled(name: string, args: unknown, result: unknown, over: Partial<ToolResultNode> = {}): ToolResultNode {
  return {
    kind: 'tool-result', seq: 3, time: 2_000, callId: 'c1',
    call: { name, argsRaw: JSON.stringify(args) }, callTime: 1_000,
    content: [{ type: 'text', text: JSON.stringify(result) }],
    isError: false, callView: null, resultView: null, subCalls: [], ...over,
  }
}

const observeResult = {
  schema_version: 5,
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
  frontier: { candidates: [{
    candidate_id: `candidate-${'d'.repeat(64)}`,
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
  budget: { counters: [{ name: 'episodes', hard_limit: 8, used: 2, reserved: 0, remaining: 6 }] },
  controller: { status: 'owned', lease_generation: 2 },
  allowed_actions: [{ kind: 'propose_hypothesis', mode: 'execute', reason: 'owned' }],
  protection: {
    raw_examples_included: false, per_example_outputs_included: false, protected_metrics_included: false,
    selection_inputs_included: false, selection_outputs_included: false,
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
      `candidate-${'d'.repeat(64)} · materialized · hypothesis-1 · g1 · 无 · artifact:sha256:${'e'.repeat(64)} · ${'e'.repeat(64)}`,
      `evaluation-run-${'f'.repeat(64)} · completed · candidate-${'d'.repeat(64)} · screen/static-v1 · Attempt 1 · episodes: 1 committed / 0 released / 0 reserved · static_screen_pass_bps: 10000 · artifact:sha256:${'f'.repeat(64)}`,
      'episodes: 2/8 · reserved 0 · 6', 'propose_hypothesis · execute · owned',
      '原始样本、Selection 输入、逐调用输出和 protected 指标均未进入观测',
    ]) expect(view.getByText(expected)).toBeTruthy()
    expect(view.getByText('2')).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: '检查调用' }))
    expect(inspect).toHaveBeenCalledOnce()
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
    expect(view.getAllByText('无')).toHaveLength(6)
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
      `artifact:sha256:${promptHash}`, promptHash, 'candidates · committed 1 · remaining 24', '5 → 6',
      'Test the active suffix-boundary hypothesis.',
    ]) expect(view.getByText(expected)).toBeTruthy()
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
    expect(screen.getByText(/原始样本、逐样本输出、worker 日志与文件路径均不会进入会话展示/)).toBeTruthy()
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
          { name: 'model_calls', reserved: 2, remaining: 18 },
          { name: 'selection_samples', reserved: 4, remaining: 96 },
        ],
        selection: {
          checkpoint_sha256: checkpointHash, manifest_sha256: manifestHash,
          sample_count: 2, repeat_count: 1,
          evaluator_provider: 'selection-mock', evaluator_model: 'selection-model',
        },
        previous_revision: 8, new_revision: 9,
      }),
    })
    expect(view.getByText(`${evaluationRunId} · r8 → r9`)).toBeTruthy()
    fireEvent.click(view.getByRole('button', { name: /运行 Candidate Selection/ }))
    for (const expected of [
      'selection', 'selection-v1', checkpointHash, manifestHash, '2 × 1',
      'selection-mock / selection-model', 'episodes · reserved 1 · remaining 3',
      'model_calls · reserved 2 · remaining 18',
      'selection_samples · reserved 4 · remaining 96',
    ]) expect(view.getByText(expected)).toBeTruthy()
    expect(view.container.textContent).not.toContain(privateInput)
    expect(view.getByText(/这里只显示 Evaluation Run、Harness Job 和聚合证据/)).toBeTruthy()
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
