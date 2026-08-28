import { vi, type Mock } from 'vitest'
import type { Agent } from '@deepseek-ai/dsh-agent'
import {
  ArtifactRef,
  CandidateId,
  EvaluationCallId,
  EvaluationRunId,
  StudyId,
} from '@deepseek-ai/dsh-prompt-optimization'
import {
  PromptOptimizationEvaluatorBackendId,
  type EvaluatorExecutionIdentity,
  type EvaluatorExecutionRequest,
} from '@deepseek-ai/dsh-prompt-optimization-evaluator'
import type {
  GlmExecutionIdentity,
  PlannedGlmRequest,
} from '../src/protocol.ts'

export const RUN_ID = EvaluationRunId(`evaluation-run-${'1'.repeat(64)}`)
export const CANDIDATE_ID = CandidateId(`candidate-${'2'.repeat(64)}`)
export const BASELINE_CALL_ID = EvaluationCallId(`evaluation-call-${'3'.repeat(64)}`)
export const CANDIDATE_CALL_ID = EvaluationCallId(`evaluation-call-${'4'.repeat(64)}`)

export const DEFAULT_IDENTITY: GlmExecutionIdentity = {
  request_format: 'glm-chat-batch-v1',
  model: 'GLM-5.1',
  max_tokens: 4096,
  temperature: 0,
  api_base_url: 'http://ai-api.jdcloud.com',
  bucket: 'prompt-optimization-test',
  region: 'cn-north-1',
  oss_endpoint_mode: 'public',
  object_prefix: 'prompt-optimization',
  max_requests_per_shard: 2_000,
  max_shard_bytes: 996_147_200,
}

export interface RequestFixture {
  readonly request: EvaluatorExecutionRequest
  readonly append: Mock
}

export function executionRequest(options: {
  readonly calls?: EvaluatorExecutionRequest['calls']
  readonly samples?: readonly { readonly sample_id: string; readonly input: string }[]
  readonly identity?: GlmExecutionIdentity
  readonly attempt?: number
  readonly signal?: AbortSignal
} = {}): RequestFixture {
  const samples = options.samples ?? [
    { sample_id: 'sample-1', input: '甲乙' },
    { sample_id: 'sample-2', input: '丙丁' },
  ]
  const append = vi.fn()
  const agent = { session: { append } } as unknown as Agent
  return {
    append,
    request: {
      agent,
      evaluator: {
        backendId: PromptOptimizationEvaluatorBackendId('glm_oss_evaluator'),
        evidenceGrade: 'authoritative',
        executionMode: 'batch',
        executionIdentity: (options.identity ?? DEFAULT_IDENTITY) as unknown as EvaluatorExecutionIdentity,
      },
      studyId: StudyId('study-1'),
      evaluationRunId: RUN_ID,
      candidateId: CANDIDATE_ID,
      evaluationScope: 'selection',
      evaluationProfile: 'selection-v1',
      attempt: options.attempt ?? 1,
      requestTemplate: 'segmentation-slash-v1',
      checkpointPrompt: {
        artifactRef: ArtifactRef(`artifact:sha256:${'5'.repeat(64)}`),
        sha256: '5'.repeat(64),
        systemPrompt: 'Return segmentation JSON for the baseline.',
      },
      candidatePrompt: {
        artifactRef: ArtifactRef(`artifact:sha256:${'6'.repeat(64)}`),
        sha256: '6'.repeat(64),
        systemPrompt: 'Return segmentation JSON for the candidate.',
      },
      manifest: {
        artifactRef: ArtifactRef(`artifact:sha256:${'7'.repeat(64)}`),
        sha256: '7'.repeat(64),
        sampleCount: samples.length,
        repeatCount: 1,
      },
      userPrompt: JSON.stringify({
        task: 'segment each input into contiguous spans',
        samples,
      }),
      calls: options.calls ?? [
        { callId: BASELINE_CALL_ID, arm: 'baseline', repeatIndex: 1 },
        { callId: CANDIDATE_CALL_ID, arm: 'candidate', repeatIndex: 1 },
      ],
      signal: options.signal ?? new AbortController().signal,
    },
  }
}

export function successfulResultLine(request: PlannedGlmRequest, segments: readonly string[]): string {
  return JSON.stringify({
    custom_id: request.customId,
    response: {
      body: {
        choices: [{
          message: {
            content: segments.map(segment => segment.replaceAll('/', '//')).join('/'),
          },
        }],
      },
    },
  })
}
