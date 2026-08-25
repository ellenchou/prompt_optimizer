import { describe, expect, it } from 'vitest'
import type { RunningToolCall, ToolResultNode } from '@deepseek-ai/dsh-client-runtime/client'
import {
  experimentToolView, hypothesisToolView, observationToolView, runningPromptOptimizationCall,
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
  schema_version: 5,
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
  frontier: {
    candidates: [
      {
        candidate_id: `candidate-${'d'.repeat(64)}`,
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
      status: 'completed',
      attempt: 1,
      aggregate_metrics: [
        { name: 'static_screen_pass_bps', value: 10_000 },
        { name: 1, value: 2 },
      ],
      evidence_ref: `artifact:sha256:${'f'.repeat(64)}`,
      budgets: [{
        name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed',
      }],
    },
    { evaluation_run_id: 'missing' },
  ],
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
      candidates: [{
        id: `candidate-${'d'.repeat(64)}`,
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
        status: 'completed',
        attempt: 1,
        metrics: [{ name: 'static_screen_pass_bps', value: 10_000 }],
        evidenceRef: `artifact:sha256:${'f'.repeat(64)}`,
        budgets: [{ name: 'episodes', amount: 1, committed: 1, released: 0, reserved: 0, status: 'committed' }],
      }],
      budgets: [{ name: 'episodes', hardLimit: 8, used: 2, reserved: 0, remaining: 6 }],
      actions: [{ kind: 'propose_hypothesis', mode: 'execute', reason: 'owned' }],
      protectionExcluded: true,
      errorCode: undefined,
      errorText: undefined,
      malformed: false,
    })
  })

  it.each(['unbound', 'held_by_other'] as const)('accepts the %s Controller state', (status) => {
    const model = observationToolView(settled({ result: {
      ...OBSERVATION,
      controller: { status },
      protection: { ...OBSERVATION.protection, protected_metrics_included: true },
      aggregate_metrics: {}, failure_clusters: {}, hypotheses: {}, frontier: {}, evaluations: {}, budget: {}, allowed_actions: {},
    } }))
    expect(model.controllerStatus).toBe(status)
    expect(model.protectionExcluded).toBe(false)
    expect(model.metrics).toEqual([])
    expect(model.clusters).toEqual([])
    expect(model.hypotheses).toEqual([])
    expect(model.candidates).toEqual([])
    expect(model.evaluations).toEqual([])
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

  it('parses Candidate identity, lineage, Artifact, budget, and revision without Prompt content', () => {
    const promptHash = 'e'.repeat(64)
    const model = experimentToolView(settled({
      name: 'prompt_optimization_experiment',
      args: JSON.stringify(args),
      result: {
        study_id: 'segmentation-v1',
        operation: 'materialize_candidate',
        candidate_id: `candidate-${'d'.repeat(64)}`,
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
      candidateId: `candidate-${'d'.repeat(64)}`,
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
      selection: undefined,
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
      candidateId,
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
      selection: undefined,
      previousRevision: 6,
      newRevision: 7,
      errorCode: undefined,
      errorText: undefined,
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
          { name: 'model_calls', reserved: 2, remaining: 18 },
          { name: 'selection_samples', reserved: 4, remaining: 96 },
        ],
        selection: {
          checkpoint_sha256: checkpointHash, manifest_sha256: manifestHash,
          sample_count: 2, repeat_count: 1,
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
        { name: 'model_calls', reserved: 2, remaining: 18 },
        { name: 'selection_samples', reserved: 4, remaining: 96 },
      ],
      selection: {
        checkpointHash, manifestHash, sampleCount: 2, repeatCount: 1,
        evaluatorProvider: 'selection-mock', evaluatorModel: 'selection-model',
      },
      malformed: false,
    })
    expect(JSON.stringify(model)).not.toContain(privateInput)
  })

  it('infers the dedicated recovery operation and parses the replacement attempt', () => {
    const candidateId = `candidate-${'d'.repeat(64)}`
    const evaluationRunId = `evaluation-run-${'f'.repeat(64)}`
    expect(experimentToolView(settled({
      name: 'prompt_optimization_recover',
      args: JSON.stringify({
        study_id: 'segmentation-v1', expected_revision: 7,
        evaluation_run_id: evaluationRunId, rationale: 'Recorded Job is absent.',
      }),
      result: {
        study_id: 'segmentation-v1', operation: 'recover',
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
