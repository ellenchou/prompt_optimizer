/**
 * JDCloud OSS and GLM Batch clients used by the authoritative evaluator.
 * @module @deepseek-ai/dsh-prompt-optimization-evaluator-glm-oss/clients
 */

import { GetObjectCommand, PutObjectCommand, S3Client } from '@aws-sdk/client-s3'
import { randomUUID } from 'node:crypto'

const MAX_API_RESPONSE_BYTES = 1_048_576
const BATCH_ID = /^batch-[A-Za-z0-9._-]{1,255}$/

/** Credentials resolved for one evaluator operation. */
export interface GlmOssCredentials {
  readonly token: string
  readonly accessKeyId: string
  readonly secretAccessKey: string
  readonly bucket: string
}

/** Remote GLM Batch terminal and output metadata. */
export interface GlmBatchStatus {
  readonly id: string
  readonly status: string
  readonly outputFileUrl?: string
  readonly errorFileUrl?: string
}

/** Private object operations required by the evaluator engine. */
export interface GlmObjectStore {
  put(key: string, content: string, signal: AbortSignal): Promise<void>
  get(key: string, signal: AbortSignal): Promise<string>
  publicObjectUrl(key: string): string
  publicPrefixUrl(prefix: string): string
  objectKeyFromUrl(value: string): string
}

/** GLM Batch lifecycle operations required by the evaluator engine. */
export interface GlmBatchClient {
  submit(inputFileUrl: string, outputPrefixUrl: string, name: string, description: string, signal: AbortSignal): Promise<string>
  query(batchId: string, signal: AbortSignal): Promise<GlmBatchStatus>
  cancel(batchId: string, signal: AbortSignal): Promise<void>
}

/** Classified remote failure used to distinguish retryable queries and ambiguous submissions. */
export class GlmRemoteError extends Error {
  constructor(
    message: string,
    readonly retryable: boolean,
    readonly submissionAmbiguous: boolean,
  ) {
    super(message)
  }
}

/** AWS-S3-compatible JDCloud OSS object client. */
export class JdcloudOssObjectStore implements GlmObjectStore {
  private readonly client: S3Client

  constructor(
    private readonly credentials: GlmOssCredentials,
    readonly region: string,
    readonly endpointMode: 'public' | 'internal',
  ) {
    const host = endpointMode === 'internal'
      ? `s3-internal.${region}.jdcloud-oss.com`
      : `s3.${region}.jdcloud-oss.com`
    this.client = new S3Client({
      region,
      endpoint: `https://${host}`,
      forcePathStyle: false,
      credentials: {
        accessKeyId: credentials.accessKeyId,
        secretAccessKey: credentials.secretAccessKey,
      },
      requestChecksumCalculation: 'WHEN_REQUIRED',
      responseChecksumValidation: 'WHEN_REQUIRED',
    })
  }

  /** Upload one immutable JSONL object. */
  async put(key: string, content: string, signal: AbortSignal): Promise<void> {
    await this.client.send(new PutObjectCommand({
      Bucket: this.credentials.bucket,
      Key: key,
      Body: Buffer.from(content, 'utf8'),
      ContentType: 'application/x-ndjson; charset=utf-8',
    }), { abortSignal: signal })
  }

  /** Download one bounded UTF-8 result object. */
  async get(key: string, signal: AbortSignal): Promise<string> {
    const output = await this.client.send(new GetObjectCommand({
      Bucket: this.credentials.bucket,
      Key: key,
    }), { abortSignal: signal })
    if (output.Body === undefined) throw new Error(`JDCloud OSS object ${key} has no body`)
    const chunks: Buffer[] = []
    let bytes = 0
    for await (const chunk of output.Body as AsyncIterable<Uint8Array>) {
      signal.throwIfAborted()
      const buffer = Buffer.from(chunk)
      bytes += buffer.byteLength
      if (bytes > 134_217_728) throw new Error(`JDCloud OSS object ${key} exceeds the 128 MiB result limit`)
      chunks.push(buffer)
    }
    return Buffer.concat(chunks).toString('utf8')
  }

  /** Return the public virtual-host URL consumed by the GLM gateway. */
  publicObjectUrl(key: string): string {
    return `https://${this.credentials.bucket}.s3.${this.region}.jdcloud-oss.com/${key}`
  }

  /** Return the public directory URL consumed by the GLM gateway. */
  publicPrefixUrl(prefix: string): string {
    const normalized = prefix.endsWith('/') ? prefix : `${prefix}/`
    return this.publicObjectUrl(normalized)
  }

  /** Convert one gateway output URL back to a key in the configured bucket. */
  objectKeyFromUrl(value: string): string {
    let url: URL
    try {
      url = new URL(value)
    } catch {
      throw new Error('GLM Batch returned an invalid OSS result URL')
    }
    const allowed = new Set([
      `${this.credentials.bucket}.s3.${this.region}.jdcloud-oss.com`,
      `${this.credentials.bucket}.s3-internal.${this.region}.jdcloud-oss.com`,
    ])
    if (url.protocol !== 'https:' || !allowed.has(url.hostname) || url.search !== '' || url.hash !== '') {
      throw new Error('GLM Batch returned an OSS result URL outside the configured bucket')
    }
    let key: string
    try {
      key = decodeURIComponent(url.pathname.replace(/^\/+/, ''))
    } catch {
      throw new Error('GLM Batch returned an invalid OSS object key')
    }
    if (key.length === 0 || key.includes('\0')) throw new Error('GLM Batch returned an invalid OSS object key')
    return key
  }
}

/** HTTP client for the JDCloud GLM Batch lifecycle API. */
export class JdcloudGlmBatchClient implements GlmBatchClient {
  constructor(
    private readonly token: string,
    private readonly model: string,
    private readonly apiBaseUrl: string,
    private readonly requestTimeoutMs: number,
    private readonly fetchImpl: typeof fetch = fetch,
  ) {}

  async submit(
    inputFileUrl: string,
    outputPrefixUrl: string,
    name: string,
    description: string,
    signal: AbortSignal,
  ): Promise<string> {
    let response: Response
    try {
      response = await this.fetchJson('/v1/batch/submit', 'POST', signal, {
        model: this.model,
        input_file_id: inputFileUrl,
        output_file_id: outputPrefixUrl,
        endpoint: '/v1/chat/completions',
        completion_window: '24h',
        metadata: { ds_name: name, ds_description: description },
      })
    } catch (error) {
      if (signal.aborted) throw error
      throw new GlmRemoteError('GLM Batch submission outcome is ambiguous', false, true)
    }
    if (!response.ok) {
      await discardBounded(response)
      throw new GlmRemoteError(`GLM Batch submission failed with HTTP ${response.status}`, false, false)
    }
    const body = await readBoundedJson(response)
    if (!isRecord(body) || typeof body.id !== 'string' || !BATCH_ID.test(body.id)) {
      throw new GlmRemoteError('GLM Batch submission returned no valid batch id', false, true)
    }
    return body.id
  }

  async query(batchId: string, signal: AbortSignal): Promise<GlmBatchStatus> {
    let response: Response
    try {
      response = await this.fetchJson(`/v1/batch/${encodeURIComponent(batchId)}`, 'GET', signal)
    } catch (error) {
      if (signal.aborted) throw error
      throw new GlmRemoteError('GLM Batch status query failed', true, false)
    }
    if (!response.ok) {
      await discardBounded(response)
      throw new GlmRemoteError(
        `GLM Batch status query failed with HTTP ${response.status}`,
        response.status === 404 || response.status === 429 || response.status >= 500,
        false,
      )
    }
    const body = await readBoundedJson(response)
    if (!isRecord(body) || typeof body.id !== 'string' || body.id !== batchId || typeof body.status !== 'string') {
      throw new GlmRemoteError('GLM Batch status response is invalid', false, false)
    }
    return {
      id: body.id,
      status: body.status,
      ...typeof body.output_file_id === 'string' ? { outputFileUrl: body.output_file_id } : {},
      ...typeof body.error_file_id === 'string' ? { errorFileUrl: body.error_file_id } : {},
    }
  }

  async cancel(batchId: string, signal: AbortSignal): Promise<void> {
    let response: Response
    try {
      response = await this.fetchJson(`/v1/batch/${encodeURIComponent(batchId)}/cancel`, 'DELETE', signal)
    } catch (error) {
      if (signal.aborted) throw error
      throw new GlmRemoteError('GLM Batch cancellation failed', true, false)
    }
    if (!response.ok && response.status !== 409) {
      await discardBounded(response)
      throw new GlmRemoteError(`GLM Batch cancellation failed with HTTP ${response.status}`, response.status >= 500, false)
    }
    await discardBounded(response)
  }

  private fetchJson(path: string, method: 'GET' | 'POST' | 'DELETE', signal: AbortSignal, body?: unknown): Promise<Response> {
    const timeout = AbortSignal.timeout(this.requestTimeoutMs)
    return this.fetchImpl(`${this.apiBaseUrl}${path}`, {
      method,
      headers: {
        Authorization: `Bearer ${this.token}`,
        'Content-Type': 'application/json',
        'Trace-id': randomUUID().replaceAll('-', ''),
      },
      ...body === undefined ? {} : { body: JSON.stringify(body) },
      signal: AbortSignal.any([signal, timeout]),
      redirect: 'error',
    })
  }
}

/** Read a response body as bounded JSON. */
async function readBoundedJson(response: Response): Promise<unknown> {
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_API_RESPONSE_BYTES) {
    throw new GlmRemoteError('GLM Batch API response exceeds 1 MiB', false, false)
  }
  try {
    return JSON.parse(text)
  } catch {
    throw new GlmRemoteError('GLM Batch API returned invalid JSON', false, false)
  }
}

/** Consume at most the bounded diagnostic response without exposing it. */
async function discardBounded(response: Response): Promise<void> {
  const text = await response.text()
  if (Buffer.byteLength(text, 'utf8') > MAX_API_RESPONSE_BYTES) return
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
