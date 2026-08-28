import { describe, expect, it } from 'vitest'
import { EvaluationCallId } from '@deepseek-ai/dsh-prompt-optimization'
import {
  parseEvaluationSamples,
  parseGlmExecutionIdentity,
  parseGlmResultJsonl,
  planGlmShards,
  regroupCallOutputs,
} from '../src/protocol.ts'
import {
  BASELINE_CALL_ID,
  DEFAULT_IDENTITY,
  executionRequest,
  successfulResultLine,
} from './fixtures.ts'

describe('GLM batch protocol', () => {
  it('plans stable sample requests and isolates shard numbering per logical call', () => {
    const { request } = executionRequest()
    const identity = { ...DEFAULT_IDENTITY, max_requests_per_shard: 1 }

    const first = planGlmShards(request, identity)
    const replay = planGlmShards(request, identity)

    expect(first).toEqual(replay)
    expect(first.map(shard => [shard.callId, shard.shardIndex])).toEqual([
      [request.calls[0]!.callId, 0],
      [request.calls[0]!.callId, 1],
      [request.calls[1]!.callId, 0],
      [request.calls[1]!.callId, 1],
    ])
    expect(new Set(first.flatMap(shard => shard.requests.map(item => item.customId))).size).toBe(4)
    expect(first.every(shard => shard.inputJsonl.endsWith('\n'))).toBe(true)
    const [tempered] = planGlmShards(request, { ...identity, temperature: 0.25 })
    expect(tempered!.requests[0]!.jsonlLine).toContain('"temperature":0.25')
  })

  it('splits on exact UTF-8 byte limits and rejects an oversized request', () => {
    const fixture = executionRequest({ calls: [{ callId: BASELINE_CALL_ID, arm: 'baseline', repeatIndex: 1 }] })
    const unbounded = planGlmShards(fixture.request, DEFAULT_IDENTITY)
    const firstBytes = Buffer.byteLength(`${unbounded[0]!.requests[0]!.jsonlLine}\n`, 'utf8')
    const secondBytes = Buffer.byteLength(`${unbounded[0]!.requests[1]!.jsonlLine}\n`, 'utf8')
    const limit = Math.max(firstBytes, secondBytes)

    const split = planGlmShards(fixture.request, { ...DEFAULT_IDENTITY, max_shard_bytes: limit })
    expect(split).toHaveLength(2)
    expect(split.every(shard => Buffer.byteLength(shard.inputJsonl, 'utf8') <= limit)).toBe(true)
    expect(() => planGlmShards(fixture.request, {
      ...DEFAULT_IDENTITY,
      max_shard_bytes: Math.min(firstBytes, secondBytes) - 1,
    })).toThrow(expect.objectContaining({ code: 'EVALUATOR_RESULT_INVALID' }))
  })

  it('strictly validates the private sample request and frozen identity', () => {
    expect(parseEvaluationSamples(JSON.stringify({
      task: 'segment each input into contiguous spans',
      samples: [{ sample_id: 'sample-1', input: '甲乙' }],
    }), 1)).toEqual([{ sampleId: 'sample-1', input: '甲乙', index: 0 }])

    for (const invalid of [
      'not json',
      JSON.stringify({ task: 'wrong', samples: [] }),
      JSON.stringify({ task: 'segment each input into contiguous spans', samples: [] }),
      JSON.stringify({
        task: 'segment each input into contiguous spans',
        samples: [
          { sample_id: 'duplicate', input: 'a' },
          { sample_id: 'duplicate', input: 'b' },
        ],
      }),
    ]) {
      expect(() => parseEvaluationSamples(invalid, invalid.includes('duplicate') ? 2 : 1))
        .toThrow(expect.objectContaining({ code: 'EVALUATOR_RESULT_INVALID' }))
    }

    expect(parseGlmExecutionIdentity({ ...DEFAULT_IDENTITY })).toEqual(DEFAULT_IDENTITY)
    for (const invalid of [
      { ...DEFAULT_IDENTITY, secret: 'must-not-persist' },
      { ...DEFAULT_IDENTITY, oss_endpoint_mode: 'private' },
      { ...DEFAULT_IDENTITY, api_base_url: '' },
      { ...DEFAULT_IDENTITY, api_base_url: 'not a url' },
      { ...DEFAULT_IDENTITY, api_base_url: 'ftp://example.test' },
      { ...DEFAULT_IDENTITY, api_base_url: 'https://user:password@example.test' },
    ]) {
      expect(() => parseGlmExecutionIdentity(invalid))
        .toThrow(expect.objectContaining({ code: 'EVALUATOR_BACKEND_MISMATCH' }))
    }
  })

  it('parses successful, remote-error, and malformed model outputs without dropping samples', () => {
    const { request } = executionRequest({
      calls: [{ callId: BASELINE_CALL_ID, arm: 'baseline', repeatIndex: 1 }],
    })
    const requests = planGlmShards(request, DEFAULT_IDENTITY).flatMap(shard => shard.requests)
    const success = successfulResultLine(requests[0]!, ['甲', '乙'])
    const malformed = JSON.stringify({
      custom_id: requests[1]!.customId,
      response: { body: { choices: [{ message: { content: 'not-json' } }] } },
    })
    const results = parseGlmResultJsonl(`${success}\n${malformed}\n`, '', requests)
    expect(results.get(requests[0]!.customId)?.segments).toEqual(['甲', '乙'])
    expect(results.get(requests[1]!.customId)?.segments).toBeNull()

    const errors = parseGlmResultJsonl(
      success,
      JSON.stringify({ custom_id: requests[1]!.customId, error: { message: 'remote failure' } }),
      requests,
    )
    expect(errors.get(requests[1]!.customId)?.segments).toBeNull()
  })

  it('maps missing response choices and non-text choice content to parse failures', () => {
    const { request } = executionRequest({
      calls: [{ callId: BASELINE_CALL_ID, arm: 'baseline', repeatIndex: 1 }],
    })
    const requests = planGlmShards(request, DEFAULT_IDENTITY).flatMap(shard => shard.requests)
    const malformed = [
      { custom_id: requests[0]!.customId, response: null },
      { custom_id: requests[1]!.customId, response: { body: { choices: [null] } } },
    ].map(value => JSON.stringify(value)).join('\n')
    const results = parseGlmResultJsonl(malformed, '', requests)
    expect([...results.values()].map(result => result.segments)).toEqual([null, null])
  })

  it('rejects invalid, unknown, duplicate, and incomplete result files', () => {
    const { request } = executionRequest({
      calls: [{ callId: BASELINE_CALL_ID, arm: 'baseline', repeatIndex: 1 }],
      samples: [{ sample_id: 'sample-1', input: '甲乙' }],
    })
    const [planned] = planGlmShards(request, DEFAULT_IDENTITY).flatMap(shard => shard.requests)
    expect(planned).toBeDefined()
    const valid = successfulResultLine(planned!, ['甲', '乙'])
    const cases = [
      ['{', ''],
      [JSON.stringify({ response: {} }), ''],
      [JSON.stringify({ custom_id: 'unknown', response: {} }), ''],
      [`${valid}\n${valid}`, ''],
      ['', ''],
    ] as const
    for (const [success, error] of cases) {
      expect(() => parseGlmResultJsonl(success, error, [planned!]))
        .toThrow(expect.objectContaining({ code: 'EVALUATOR_RESULT_INVALID' }))
    }
  })

  it('regroups sample results in manifest order for each logical call', () => {
    const { request } = executionRequest()
    const requests = planGlmShards(request, DEFAULT_IDENTITY).flatMap(shard => shard.requests)
    const reversed = [...requests].reverse()
    const results = new Map(reversed.map(item => [item.customId, {
      customId: item.customId,
      segments: [`segment-${item.sampleIndex}`],
    }]))

    const grouped = regroupCallOutputs(requests, results)
    expect(grouped.map(item => item.callId)).toEqual(request.calls.map(call => call.callId))
    expect(JSON.parse(grouped[0]!.outputText)).toEqual({
      outputs: [
        { sample_id: 'sample-1', segments: ['segment-0'] },
        { sample_id: 'sample-2', segments: ['segment-1'] },
      ],
    })

    expect(() => regroupCallOutputs([
      { ...requests[0]!, callId: EvaluationCallId(`evaluation-call-${'9'.repeat(64)}`) },
    ], new Map())).toThrow(expect.objectContaining({ code: 'EVALUATOR_RESULT_INVALID' }))
  })
})
