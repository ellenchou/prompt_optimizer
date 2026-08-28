/**
 * Deterministic GLM batch request planning and output projection.
 * @module @deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss/protocol
 */

import { createHash } from 'node:crypto'
import { PromptOptimizationError, type EvaluationCallId } from '@deepseek-ai/dsh-prompt-optimization'
import {
  parseSegmentationEvaluationSamples,
  parseSegmentationOutput,
  type EvaluatorCall,
  type EvaluatorExecutionRequest,
  type SegmentationEvaluationSample,
} from '@deepseek-ai/dsh-prompt-optimization-evaluator'

/** One trusted sample parsed from the Kernel-owned private request. */
export type GlmEvaluationSample = SegmentationEvaluationSample

/** Non-secret GLM request settings frozen into an Evaluation Run. */
export interface GlmExecutionIdentity {
  readonly request_format: 'glm-chat-batch-v1'
  readonly model: string
  readonly max_tokens: number
  readonly temperature?: number
  readonly api_base_url: string
  readonly bucket: string
  readonly region: string
  readonly oss_endpoint_mode: 'public' | 'internal'
  readonly object_prefix: string
  readonly max_requests_per_shard: number
  readonly max_shard_bytes: number
}

/** One sample-granular request persisted in the provider ledger. */
export interface PlannedGlmRequest {
  readonly customId: string
  readonly callId: EvaluationCallId
  readonly arm: EvaluatorCall['arm']
  readonly repeatIndex: number
  readonly sampleId: string
  readonly sampleIndex: number
  readonly input: string
  readonly jsonlLine: string
  readonly requestSha256: string
}

/** One remotely submitted JSONL object. */
export interface PlannedGlmShard {
  readonly shardKey: string
  readonly callId: EvaluationCallId
  readonly shardIndex: number
  readonly inputObjectKey: string
  readonly outputPrefixKey: string
  readonly inputJsonl: string
  readonly inputSha256: string
  readonly requests: readonly PlannedGlmRequest[]
}

/** Parsed sample result retained privately until regrouping. */
export interface GlmSampleResult {
  readonly customId: string
  readonly segments: readonly string[] | null
}

/**
 * Parse the exact private sample array produced by the Kernel request template.
 * @param userPrompt - private serialized evaluator request.
 * @param expectedCount - sample count frozen in the manifest.
 * @returns validated samples in manifest order.
 */
export function parseEvaluationSamples(userPrompt: string, expectedCount: number): readonly GlmEvaluationSample[] {
  return parseSegmentationEvaluationSamples(userPrompt, expectedCount)
}

/**
 * Build stable sample requests and line-safe shards for the missing Kernel calls.
 * @param request - complete private Evaluation work.
 * @param identity - frozen non-secret batch settings.
 * @returns deterministic per-call shards and sample request identities.
 */
export function planGlmShards(
  request: EvaluatorExecutionRequest,
  identity: GlmExecutionIdentity,
): readonly PlannedGlmShard[] {
  const samples = parseEvaluationSamples(request.userPrompt, request.manifest.sampleCount)
  const shards: PlannedGlmShard[] = []
  for (const call of request.calls) {
    const prompt = call.arm === 'baseline' ? request.checkpointPrompt.systemPrompt : request.candidatePrompt.systemPrompt
    const planned = samples.map(sample => planRequest(request, identity, call, sample, prompt))
    let current: PlannedGlmRequest[] = []
    let currentBytes = 0
    let shardIndex = 0
    const flush = () => {
      /* v8 ignore next -- every manifest has at least one sample, and callers invoke flush only after appending one. */
      if (current.length === 0) return
      const inputJsonl = `${current.map(item => item.jsonlLine).join('\n')}\n`
      const callHash = sha256(call.callId).slice(0, 24)
      const base = `${identity.object_prefix}/${request.evaluationRunId}/${callHash}/shard-${String(shardIndex).padStart(5, '0')}`
      shards.push({
        shardKey: `${call.callId}:${shardIndex}`,
        callId: call.callId,
        shardIndex,
        inputObjectKey: `${base}/input.jsonl`,
        outputPrefixKey: `${base}/result/`,
        inputJsonl,
        inputSha256: sha256(inputJsonl),
        requests: current,
      })
      shardIndex += 1
      current = []
      currentBytes = 0
    }
    for (const item of planned) {
      const bytes = Buffer.byteLength(`${item.jsonlLine}\n`, 'utf8')
      if (bytes > identity.max_shard_bytes) {
        throw evaluatorResultError('one GLM evaluator request exceeds the configured shard byte limit')
      }
      if (current.length > 0 && (current.length >= identity.max_requests_per_shard
        || currentBytes + bytes > identity.max_shard_bytes)) flush()
      current.push(item)
      currentBytes += bytes
    }
    flush()
  }
  return shards
}

/**
 * Parse success and error JSONL objects into exactly one result per planned request.
 * @param successJsonl - downloaded successful response records.
 * @param errorJsonl - downloaded failed response records.
 * @param requests - exact submitted request plan.
 * @returns one parsed or model-error result per request identity.
 */
export function parseGlmResultJsonl(
  successJsonl: string,
  errorJsonl: string,
  requests: readonly PlannedGlmRequest[],
): ReadonlyMap<string, GlmSampleResult> {
  const expected = new Map(requests.map(request => [request.customId, request]))
  const results = new Map<string, GlmSampleResult>()
  const parseLines = (text: string, failed: boolean) => {
    for (const line of text.split(/\r?\n/)) {
      if (line.trim().length === 0) continue
      let raw: unknown
      try {
        raw = JSON.parse(line)
      } catch {
        throw evaluatorResultError('GLM evaluator result file contains invalid JSONL')
      }
      if (!isRecord(raw) || typeof raw.custom_id !== 'string') {
        throw evaluatorResultError('GLM evaluator result line has no custom_id')
      }
      const planned = expected.get(raw.custom_id)
      if (planned === undefined || results.has(raw.custom_id)) {
        throw evaluatorResultError('GLM evaluator result contains an unknown or duplicate custom_id')
      }
      results.set(raw.custom_id, {
        customId: raw.custom_id,
        segments: failed ? null : parseSegments(raw, planned),
      })
    }
  }
  parseLines(successJsonl, false)
  parseLines(errorJsonl, true)
  if (results.size !== expected.size) {
    throw evaluatorResultError('GLM evaluator result omitted one or more submitted requests')
  }
  return results
}

/**
 * Reassemble sample-granular results into the Kernel's logical call outputs.
 * @param requests - submitted sample requests.
 * @param results - parsed results keyed by custom id.
 * @returns Kernel-compatible outputs grouped by logical call.
 */
export function regroupCallOutputs(
  requests: readonly PlannedGlmRequest[],
  results: ReadonlyMap<string, GlmSampleResult>,
): readonly { callId: EvaluationCallId; outputText: string }[] {
  const calls = new Map<EvaluationCallId, PlannedGlmRequest[]>()
  for (const request of requests) {
    const group = calls.get(request.callId) ?? []
    group.push(request)
    calls.set(request.callId, group)
  }
  return [...calls.entries()].map(([callId, items]) => ({
    callId,
    outputText: JSON.stringify({
      outputs: items
        .toSorted((left, right) => left.sampleIndex - right.sampleIndex)
        .map((item) => {
          const result = results.get(item.customId)
          if (result === undefined) throw evaluatorResultError('GLM evaluator ledger omitted a sample result')
          return { sample_id: item.sampleId, segments: result.segments }
        }),
    }),
  }))
}

/**
 * Parse and validate one frozen execution identity.
 * @param value - evaluator identity loaded from durable Kernel state.
 * @returns the strict GLM batch execution identity.
 */
export function parseGlmExecutionIdentity(value: Readonly<Record<string, string | number | boolean>>): GlmExecutionIdentity {
  const allowed = new Set([
    'request_format', 'model', 'max_tokens', 'temperature', 'api_base_url', 'bucket', 'region',
    'oss_endpoint_mode', 'object_prefix', 'max_requests_per_shard', 'max_shard_bytes',
  ])
  const identity = value as Partial<Record<keyof GlmExecutionIdentity, unknown>>
  if (Object.keys(value).some(key => !allowed.has(key))
    || identity.request_format !== 'glm-chat-batch-v1'
    || !nonEmptyString(identity.model) || !positiveInteger(identity.max_tokens)
    || (identity.temperature !== undefined
      && (typeof identity.temperature !== 'number' || !Number.isFinite(identity.temperature)
        || identity.temperature < 0 || identity.temperature > 2))
    || !validHttpUrl(identity.api_base_url)
    || !nonEmptyString(identity.bucket) || !/^[a-z0-9][a-z0-9.-]{1,126}$/.test(identity.bucket)
    || !nonEmptyString(identity.region) || !/^[a-z0-9-]{2,64}$/.test(identity.region)
    || (identity.oss_endpoint_mode !== 'public' && identity.oss_endpoint_mode !== 'internal')
    || !nonEmptyString(identity.object_prefix) || !validObjectPrefix(identity.object_prefix)
    || !positiveInteger(identity.max_requests_per_shard)
    || !positiveInteger(identity.max_shard_bytes)) {
    throw new PromptOptimizationError('GLM evaluator execution identity is invalid', 'EVALUATOR_BACKEND_MISMATCH')
  }
  return identity as unknown as GlmExecutionIdentity
}

function planRequest(
  request: EvaluatorExecutionRequest,
  identity: GlmExecutionIdentity,
  call: EvaluatorCall,
  sample: GlmEvaluationSample,
  systemPrompt: string,
): PlannedGlmRequest {
  const customId = `po-${sha256(`${request.evaluationRunId}\0${call.callId}\0${sample.sampleId}`).slice(0, 48)}`
  const body = {
    messages: [
      { role: 'system', content: systemPrompt },
      { role: 'user', content: sample.input },
    ],
    max_tokens: identity.max_tokens,
    ...identity.temperature === undefined ? {} : { temperature: identity.temperature },
  }
  const jsonlLine = JSON.stringify({ custom_id: customId, body })
  return {
    customId,
    callId: call.callId,
    arm: call.arm,
    repeatIndex: call.repeatIndex,
    sampleId: sample.sampleId,
    sampleIndex: sample.index,
    input: sample.input,
    jsonlLine,
    requestSha256: sha256(jsonlLine),
  }
}

function parseSegments(raw: Record<string, unknown>, request: PlannedGlmRequest): readonly string[] | null {
  const response = raw.response
  if (!isRecord(response) || !isRecord(response.body) || !Array.isArray(response.body.choices)) return null
  const choice: unknown = response.body.choices[0]
  if (!isRecord(choice) || !isRecord(choice.message) || typeof choice.message.content !== 'string') return null
  return parseSegmentationOutput(choice.message.content, request.input)
}

function validHttpUrl(value: unknown): value is string {
  if (!nonEmptyString(value)) return false
  try {
    const url = new URL(value)
    return (url.protocol === 'http:' || url.protocol === 'https:') && url.username === '' && url.password === ''
  } catch {
    return false
  }
}

function validObjectPrefix(value: string): boolean {
  return value === value.trim() && !value.startsWith('/') && !value.endsWith('/')
    && !value.includes('..') && /^[A-Za-z0-9][A-Za-z0-9/_-]{0,255}$/.test(value)
}

function positiveInteger(value: unknown): value is number {
  return Number.isSafeInteger(value) && Number(value) > 0
}

function nonEmptyString(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && value === value.trim()
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function sha256(value: string): string {
  return createHash('sha256').update(value, 'utf8').digest('hex')
}

function evaluatorResultError(message: string): PromptOptimizationError {
  return new PromptOptimizationError(message, 'EVALUATOR_RESULT_INVALID')
}
