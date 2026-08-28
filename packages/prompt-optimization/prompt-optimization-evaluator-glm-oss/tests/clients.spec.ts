import { describe, expect, it, vi } from 'vitest'
import {
  GlmRemoteError,
  JdcloudGlmBatchClient,
  JdcloudOssObjectStore,
} from '../src/clients.ts'

function fetchSequence(...steps: Array<Response | Error>): {
  readonly fetchImpl: typeof fetch
  readonly calls: Array<{ url: string; init?: RequestInit }>
} {
  const calls: Array<{ url: string; init?: RequestInit }> = []
  const mock = vi.fn(async (input: URL | RequestInfo, init?: RequestInit) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url
    calls.push({ url, ...init === undefined ? {} : { init } })
    const next = steps.shift()
    if (next instanceof Error) throw next
    if (next === undefined) throw new Error('unexpected fetch')
    return next
  })
  return { fetchImpl: mock, calls }
}

function client(fetchImpl: typeof fetch): JdcloudGlmBatchClient {
  return new JdcloudGlmBatchClient('secret-token', 'GLM-5.1', 'http://ai-api.jdcloud.com', 1_000, fetchImpl)
}

function replaceObjectClient(
  store: JdcloudOssObjectStore,
  send: (command: unknown, options: { abortSignal: AbortSignal }) => Promise<unknown>,
): void {
  Object.defineProperty(store, 'client', { value: { send } })
}

describe('JdcloudGlmBatchClient', () => {
  it('uses the exact JDCloud batch routes and payload fields', async () => {
    const fake = fetchSequence(
      Response.json({ id: 'batch-submit-1' }),
      Response.json({
        id: 'batch-submit-1',
        status: 'running',
        output_file_id: null,
        request_counts: { total: 0, completed: 0, failed: 0 },
      }),
      new Response('', { status: 409 }),
    )
    const api = client(fake.fetchImpl)
    const signal = new AbortController().signal

    await expect(api.submit(
      'https://bucket.s3.cn-north-1.jdcloud-oss.com/input.jsonl',
      'https://bucket.s3.cn-north-1.jdcloud-oss.com/output/',
      'study',
      'selection:shard-0',
      signal,
    )).resolves.toBe('batch-submit-1')
    await expect(api.query('batch-submit-1', signal)).resolves.toEqual({
      id: 'batch-submit-1',
      status: 'running',
    })
    await expect(api.cancel('batch-submit-1', signal)).resolves.toBeUndefined()

    expect(fake.calls.map(call => [call.url, call.init?.method])).toEqual([
      ['http://ai-api.jdcloud.com/v1/batch/submit', 'POST'],
      ['http://ai-api.jdcloud.com/v1/batch/batch-submit-1', 'GET'],
      ['http://ai-api.jdcloud.com/v1/batch/batch-submit-1/cancel', 'DELETE'],
    ])
    const firstCall = fake.calls[0]
    expect(firstCall).toBeDefined()
    const body = firstCall?.init?.body
    expect(typeof body).toBe('string')
    if (typeof body !== 'string') throw new Error('expected string request body')
    expect(JSON.parse(body)).toEqual({
      model: 'GLM-5.1',
      input_file_id: 'https://bucket.s3.cn-north-1.jdcloud-oss.com/input.jsonl',
      output_file_id: 'https://bucket.s3.cn-north-1.jdcloud-oss.com/output/',
      endpoint: '/v1/chat/completions',
      completion_window: '24h',
      metadata: { ds_name: 'study', ds_description: 'selection:shard-0' },
    })
    expect(firstCall?.init?.headers).toMatchObject({ Authorization: 'Bearer secret-token' })
  })

  it('classifies submission transport uncertainty separately from explicit rejection', async () => {
    const transport = client(fetchSequence(new TypeError('network')).fetchImpl)
    await expect(transport.submit('input', 'output/', 'name', 'description', new AbortController().signal))
      .rejects.toMatchObject({ retryable: false, submissionAmbiguous: true })

    const rejected = client(fetchSequence(new Response('denied', { status: 400 })).fetchImpl)
    await expect(rejected.submit('input', 'output/', 'name', 'description', new AbortController().signal))
      .rejects.toMatchObject({ retryable: false, submissionAmbiguous: false })

    const invalidSuccess = client(fetchSequence(Response.json({ id: 'not-a-batch' })).fetchImpl)
    await expect(invalidSuccess.submit('input', 'output/', 'name', 'description', new AbortController().signal))
      .rejects.toMatchObject({ retryable: false, submissionAmbiguous: true })
  })

  it('preserves caller cancellation during submission transport failure', async () => {
    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    const failure = new Error('abort transport')
    const api = client(fetchSequence(failure).fetchImpl)
    await expect(api.submit('input', 'output/', 'name', 'description', controller.signal)).rejects.toBe(failure)
  })

  it('treats propagation 404, throttling, and server errors as retryable queries', async () => {
    for (const status of [404, 429, 500]) {
      const api = client(fetchSequence(new Response('', { status })).fetchImpl)
      await expect(api.query('batch-query', new AbortController().signal))
        .rejects.toMatchObject({ retryable: true, submissionAmbiguous: false })
    }
    const rejected = client(fetchSequence(new Response('', { status: 400 })).fetchImpl)
    await expect(rejected.query('batch-query', new AbortController().signal))
      .rejects.toMatchObject({ retryable: false, submissionAmbiguous: false })
  })

  it('rejects malformed successful API responses', async () => {
    const invalidJson = client(fetchSequence(new Response('{')).fetchImpl)
    await expect(invalidJson.query('batch-query', new AbortController().signal))
      .rejects.toBeInstanceOf(GlmRemoteError)

    const wrongId = client(fetchSequence(Response.json({ id: 'batch-other', status: 'completed' })).fetchImpl)
    await expect(wrongId.query('batch-query', new AbortController().signal))
      .rejects.toMatchObject({ retryable: false })
  })

  it('projects terminal output locations and classifies query transport failures', async () => {
    const success = client(fetchSequence(Response.json({
      id: 'batch-query',
      status: 'completed',
      output_file_id: 'https://bucket/output.jsonl',
      error_file_id: 'https://bucket/error.jsonl',
    })).fetchImpl)
    await expect(success.query('batch-query', new AbortController().signal)).resolves.toEqual({
      id: 'batch-query',
      status: 'completed',
      outputFileUrl: 'https://bucket/output.jsonl',
      errorFileUrl: 'https://bucket/error.jsonl',
    })

    const transport = client(fetchSequence(new Error('network')).fetchImpl)
    await expect(transport.query('batch-query', new AbortController().signal))
      .rejects.toMatchObject({ retryable: true, submissionAmbiguous: false })

    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    const failure = new Error('abort transport')
    const cancelled = client(fetchSequence(failure).fetchImpl)
    await expect(cancelled.query('batch-query', controller.signal)).rejects.toBe(failure)
  })

  it('classifies cancellation transport and HTTP failures without exposing response bodies', async () => {
    const transport = client(fetchSequence(new Error('network')).fetchImpl)
    await expect(transport.cancel('batch-query', new AbortController().signal))
      .rejects.toMatchObject({ retryable: true, submissionAmbiguous: false })

    const rejected = client(fetchSequence(new Response('denied', { status: 503 })).fetchImpl)
    await expect(rejected.cancel('batch-query', new AbortController().signal))
      .rejects.toMatchObject({ retryable: true, submissionAmbiguous: false })

    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    const failure = new Error('abort transport')
    const cancelled = client(fetchSequence(failure).fetchImpl)
    await expect(cancelled.cancel('batch-query', controller.signal)).rejects.toBe(failure)
  })

  it('rejects oversized API responses and discards oversized error bodies', async () => {
    const oversized = 'x'.repeat(1_048_577)
    const success = client(fetchSequence(new Response(oversized)).fetchImpl)
    await expect(success.query('batch-query', new AbortController().signal))
      .rejects.toMatchObject({ message: 'GLM Batch API response exceeds 1 MiB' })

    const rejected = client(fetchSequence(new Response(oversized, { status: 400 })).fetchImpl)
    await expect(rejected.submit('input', 'output/', 'name', 'description', new AbortController().signal))
      .rejects.toMatchObject({ message: 'GLM Batch submission failed with HTTP 400' })
  })
})

describe('JdcloudOssObjectStore URL ownership', () => {
  const credentials = {
    token: 'token', accessKeyId: 'ak', secretAccessKey: 'sk', bucket: 'bucket-name',
  }

  it('uses a public gateway URL even when the process uses the internal endpoint', () => {
    const store = new JdcloudOssObjectStore(credentials, 'cn-north-1', 'internal')
    expect(store.publicObjectUrl('prefix/input.jsonl'))
      .toBe('https://bucket-name.s3.cn-north-1.jdcloud-oss.com/prefix/input.jsonl')
    expect(store.publicPrefixUrl('prefix/output'))
      .toBe('https://bucket-name.s3.cn-north-1.jdcloud-oss.com/prefix/output/')
    expect(store.publicPrefixUrl('prefix/output/'))
      .toBe('https://bucket-name.s3.cn-north-1.jdcloud-oss.com/prefix/output/')
    expect(store.objectKeyFromUrl(
      'https://bucket-name.s3-internal.cn-north-1.jdcloud-oss.com/prefix/output/success.jsonl',
    )).toBe('prefix/output/success.jsonl')
  })

  it('rejects result URLs outside the configured bucket and malformed object keys', () => {
    const store = new JdcloudOssObjectStore(credentials, 'cn-north-1', 'public')
    for (const value of [
      'not a url',
      'http://bucket-name.s3.cn-north-1.jdcloud-oss.com/output.jsonl',
      'https://other.s3.cn-north-1.jdcloud-oss.com/output.jsonl',
      'https://bucket-name.s3.cn-north-1.jdcloud-oss.com/',
      'https://bucket-name.s3.cn-north-1.jdcloud-oss.com/%E0%A4%A',
    ]) {
      expect(() => store.objectKeyFromUrl(value)).toThrow()
    }
  })

  it('uploads and downloads bounded UTF-8 objects through the configured bucket', async () => {
    const store = new JdcloudOssObjectStore(credentials, 'cn-north-1', 'public')
    const send = vi.fn()
      .mockResolvedValueOnce({})
      .mockResolvedValueOnce({
        Body: (async function* () {
          yield Uint8Array.from(Buffer.from('hello '))
          yield Uint8Array.from(Buffer.from('世界'))
        })(),
      })
    replaceObjectClient(store, send)
    const signal = new AbortController().signal

    await expect(store.put('input.jsonl', '{"x":1}\n', signal)).resolves.toBeUndefined()
    await expect(store.get('output.jsonl', signal)).resolves.toBe('hello 世界')
    expect(send).toHaveBeenCalledTimes(2)
    expect(send.mock.calls[0]?.[1]).toEqual({ abortSignal: signal })
  })

  it('rejects missing, oversized, and cancelled object downloads', async () => {
    const store = new JdcloudOssObjectStore(credentials, 'cn-north-1', 'public')
    replaceObjectClient(store, () => Promise.resolve({}))
    await expect(store.get('missing.jsonl', new AbortController().signal))
      .rejects.toThrow('has no body')

    replaceObjectClient(store, () => Promise.resolve({
      Body: (async function* () { yield new Uint8Array(134_217_729) })(),
    }))
    await expect(store.get('large.jsonl', new AbortController().signal))
      .rejects.toThrow('exceeds the 128 MiB result limit')

    const controller = new AbortController()
    controller.abort(new Error('cancelled'))
    replaceObjectClient(store, () => Promise.resolve({
      Body: (async function* () { yield Uint8Array.of(1) })(),
    }))
    await expect(store.get('cancelled.jsonl', controller.signal)).rejects.toThrow('cancelled')
  })
})
