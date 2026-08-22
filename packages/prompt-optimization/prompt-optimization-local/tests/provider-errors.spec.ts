import { afterEach, describe, expect, it } from 'vitest'
import { Context } from '@deepseek-ai/cordis'
import {
  HypothesisId,
  StudyId,
} from '@deepseek-ai/dsh-prompt-optimization'
import LocalPromptOptimizationService, { type Config } from '@deepseek-ai/dsh-prompt-optimization-local'
import { SubprocessRuntime } from '@deepseek-ai/dsh-subprocess'
import type {
  SubprocessCollectedOutputs,
  SubprocessHandle,
  SubprocessOutcome,
  SubprocessOutputRead,
  SubprocessOutputReader,
  SubprocessSpawnSpec,
} from '@deepseek-ai/dsh-subprocess'
import { MAX_TIMER_DELAY_MS } from '@deepseek-ai/dsh-timeout'

type Script =
  | { readonly kind: 'response'; readonly text: string; readonly outcome?: SubprocessOutcome; readonly lossy?: boolean; readonly missingStdout?: boolean }
  | { readonly kind: 'reject'; readonly error: Error }
  | { readonly kind: 'throw'; readonly error: Error }
  | { readonly kind: 'wait-for-abort' }

const fibers: Array<{ dispose(): Promise<void> }> = []

class FakeReader implements SubprocessOutputReader {
  constructor(private readonly text: string, private readonly lossy: boolean) {}

  readFrom(_fromByte: number): SubprocessOutputRead {
    return { text: this.text, nextOffset: this.text.length, lossy: this.lossy }
  }
}

class FakeHandle implements SubprocessHandle {
  readonly pid = 42
  readonly stdin = undefined
  readonly stdout = undefined
  readonly stderr = undefined
  readonly collected: SubprocessCollectedOutputs
  readonly done: Promise<SubprocessOutcome>

  constructor(spec: SubprocessSpawnSpec, script: Exclude<Script, { kind: 'throw' }>) {
    if (script.kind === 'response') {
      this.collected = script.missingStdout === true
        ? {}
        : { stdout: new FakeReader(script.text, script.lossy ?? false) }
      this.done = Promise.resolve(script.outcome ?? { exitCode: 0, signal: null })
      return
    }
    this.collected = {}
    if (script.kind === 'reject') {
      this.done = Promise.reject(script.error)
      return
    }
    this.done = new Promise((resolve) => {
      const finish = () => { resolve({ exitCode: null, signal: 'SIGTERM' }) }
      if (spec.signal?.aborted === true) finish()
      else spec.signal?.addEventListener('abort', finish, { once: true })
    })
  }

  terminate(): void {}
  waitForExit(_signal?: AbortSignal): Promise<boolean> { return Promise.resolve(true) }
}

class FakeSubprocessRuntime extends SubprocessRuntime {
  readonly scripts: Script[] = []
  readonly spawns: SubprocessSpawnSpec[] = []

  resolveExecutable(command: string): Promise<string> { return Promise.resolve(command) }
  spawnTerminal(): Promise<never> { throw new Error('Prompt Optimization uses collected pipes') }

  spawn(spec: SubprocessSpawnSpec): SubprocessHandle {
    this.spawns.push(spec)
    const script = this.scripts.shift()
    if (script === undefined) throw new Error('missing fake subprocess script')
    if (script.kind === 'throw') throw script.error
    return new FakeHandle(spec, script)
  }
}

function success(result: unknown): Script {
  return { kind: 'response', text: JSON.stringify({ version: 1, ok: true, result }) }
}

function failure(code: string, message = 'kernel failure', details: Record<string, unknown> = {}): Script {
  return { kind: 'response', text: JSON.stringify({ version: 1, ok: false, error: { code, message, details } }) }
}

async function setup(config: Partial<Config> = {}) {
  const ctx = new Context()
  const subprocessFiber = await ctx.plugin(FakeSubprocessRuntime)
  fibers.unshift(subprocessFiber)
  const subprocess = ctx.subprocess as FakeSubprocessRuntime
  subprocess.scripts.push(success({ status: 'ok' }))
  if (config.seedFile !== undefined) subprocess.scripts.push(success({ imported: true }))
  const providerFiber = await ctx.plugin(LocalPromptOptimizationService, {
    kernelRoot: '/kernel',
    databasePath: '/data/studies.db',
    ...config,
  })
  fibers.unshift(providerFiber)
  return { ctx, subprocess }
}

function observeResult(overrides: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    schema_version: 1,
    study_id: 'segmentation-v1',
    revision: 3,
    state: 'exploring',
    objective: 'Improve segmentation precision.',
    prompt: { sha256: 'a'.repeat(64) },
    aggregate_metrics: { score_bps: 8340 },
    failure_clusters: [],
    hypotheses: [],
    budget: { counters: [] },
    allowed_actions: [],
    artifact_refs: [],
    protection: {
      raw_examples_included: false,
      per_example_outputs_included: false,
      protected_metrics_included: false,
    },
    ...overrides,
  }
}

function actionResult(operation: 'propose' | 'revise' | 'retire' = 'propose'): Record<string, unknown> {
  return {
    schema_version: 1,
    action_id: `hypothesis-action-${'a'.repeat(64)}`,
    study_id: 'segmentation-v1',
    hypothesis_id: 'hypothesis-1',
    operation,
    status: operation === 'retire' ? 'retired' : 'proposed',
    previous_revision: 3,
    new_revision: 4,
  }
}

function proposeRequest() {
  return {
    studyId: StudyId('segmentation-v1'),
    expectedRevision: 3,
    idempotencyKey: 'agent-propose-1',
    operation: 'propose' as const,
    hypothesisId: HypothesisId('hypothesis-1'),
    statement: 'A bounded hypothesis statement.',
    falsificationCondition: 'Reject when the target metric does not improve.',
    targetClusterIds: ['cluster-1'],
    evidenceRefs: [`artifact:sha256:${'b'.repeat(64)}`],
    rationale: 'The referenced cluster motivates this update.',
  }
}

afterEach(async () => {
  while (fibers.length > 0) await fibers.shift()!.dispose()
})

describe('local Prompt Optimization provider protocol failures', () => {
  it('initializes without a seed and applies explicit process configuration', async () => {
    const { subprocess } = await setup({
      pythonExecutable: '/usr/bin/python-test',
      timeoutMs: 1234,
      maxOutputBytes: 5678,
      graceMs: 90,
    })
    expect(subprocess.spawns).toHaveLength(1)
    expect(subprocess.spawns[0]).toMatchObject({
      argv: ['/usr/bin/python-test', '-m', 'prompt_optimizer_kernel', 'rpc', '--database', '/data/studies.db'],
      cwd: '/kernel',
      graceMs: 90,
      stdio: { stdout: { maxBytes: 5678 }, stderr: { maxBytes: 5678 } },
    })
  })

  it('bootstraps a configured seed after health succeeds', async () => {
    const { subprocess } = await setup({ seedFile: '/seed/study.json' })
    expect(subprocess.spawns).toHaveLength(2)
    const bootstrap = subprocess.spawns[1]!.stdio.stdin
    expect(bootstrap).toEqual({
      data: JSON.stringify({ version: 1, method: 'bootstrap', params: { seed_file: '/seed/study.json' } }),
    })
  })

  it('rejects invalid observations and hypothesis actions from a successful envelope', async () => {
    const { ctx, subprocess } = await setup()
    subprocess.scripts.push(
      success({}),
      success({}),
      success({ ...actionResult(), new_revision: 5 }),
      success({ ...actionResult('retire'), status: 'active' }),
    )
    await expect(ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(ctx.promptOptimization.commitHypothesis(proposeRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(ctx.promptOptimization.commitHypothesis(proposeRequest()))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    await expect(ctx.promptOptimization.commitHypothesis({
      ...proposeRequest(),
      operation: 'retire',
    }))
      .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
  })

  it('maps timeout and caller cancellation after the process settles', async () => {
    const timed = await setup({ timeoutMs: 1 })
    timed.subprocess.scripts.push({ kind: 'wait-for-abort' })
    await expect(timed.ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_TIMEOUT' })

    const cancelled = await setup()
    cancelled.subprocess.scripts.push({ kind: 'wait-for-abort' })
    const controller = new AbortController()
    const pending = cancelled.ctx.promptOptimization.observe({
      studyId: StudyId('segmentation-v1'),
      signal: controller.signal,
    })
    controller.abort('cancel test')
    await expect(pending).rejects.toMatchObject({ code: 'CANCELLED' })
  })

  it('maps spawn rejection, synchronous spawn failure, and abnormal exits to backend unavailable', async () => {
    const rejected = await setup()
    rejected.subprocess.scripts.push({ kind: 'reject', error: new Error('spawn rejected') })
    await expect(rejected.ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' })

    const thrown = await setup()
    thrown.subprocess.scripts.push({ kind: 'throw', error: new Error('spawn threw') })
    await expect(thrown.ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' })

    for (const outcome of [
      { exitCode: 9, signal: null },
      { exitCode: null, signal: 'SIGTERM' as const },
    ]) {
      const failed = await setup()
      failed.subprocess.scripts.push({ kind: 'response', text: '', outcome })
      await expect(failed.ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') }))
        .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE' })
    }
  })

  it('rejects missing, lossy, malformed, and structurally invalid stdout', async () => {
    for (const script of [
      { kind: 'response' as const, text: '', missingStdout: true },
      { kind: 'response' as const, text: '{}', lossy: true },
      { kind: 'response' as const, text: '{not-json' },
      { kind: 'response' as const, text: JSON.stringify({ version: 1, ok: true, result: {}, extra: true }) },
    ]) {
      const { ctx, subprocess } = await setup()
      subprocess.scripts.push(script)
      await expect(ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') }))
        .rejects.toMatchObject({ code: 'BACKEND_PROTOCOL_ERROR' })
    }
  })

  it('preserves known kernel codes and string-list details while hiding unknown codes', async () => {
    const known = await setup()
    known.subprocess.scripts.push(failure('UNKNOWN_REFERENCE', 'unknown reference', { references: ['cluster-missing'] }))
    await expect(known.ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'UNKNOWN_REFERENCE', details: { references: ['cluster-missing'] } })

    const unknown = await setup()
    unknown.subprocess.scripts.push(failure('PRIVATE_KERNEL_ERROR', 'must not escape'))
    await expect(unknown.ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1') }))
      .rejects.toMatchObject({ code: 'BACKEND_UNAVAILABLE', message: 'prompt optimization backend failed' })
  })

  it('forwards caller signals and serializes revise replacement fields', async () => {
    const { ctx, subprocess } = await setup()
    subprocess.scripts.push(success(observeResult()), success({ ...actionResult('revise'), status: 'active' }))
    const signal = new AbortController().signal
    await ctx.promptOptimization.observe({ studyId: StudyId('segmentation-v1'), signal })
    const revised = await ctx.promptOptimization.commitHypothesis({
      ...proposeRequest(),
      operation: 'revise',
      signal,
    })
    expect(revised.operation).toBe('revise')
    expect(subprocess.spawns.slice(-2).every(spec => spec.signal !== signal && spec.signal?.aborted === false)).toBe(true)
    const stdin = subprocess.spawns.at(-1)!.stdio.stdin
    if (typeof stdin === 'string') throw new Error('expected batch stdin')
    expect(stdin.data).toContain('"falsification_condition":"Reject when the target metric does not improve."')
  })
})

describe('local Prompt Optimization provider configuration', () => {
  function construct(overrides: Partial<Config>): () => LocalPromptOptimizationService {
    return () => new LocalPromptOptimizationService(new Context(), {
      kernelRoot: '/kernel',
      databasePath: '/data/studies.db',
      ...overrides,
    })
  }

  it('rejects empty executable and path values', () => {
    expect(construct({ pythonExecutable: ' ' })).toThrow(/pythonExecutable must be non-empty/)
    expect(construct({ kernelRoot: ' ' })).toThrow(/kernelRoot must be non-empty/)
    expect(construct({ databasePath: ' ' })).toThrow(/databasePath must be non-empty/)
  })

  it('rejects invalid timeout, output, and grace bounds', () => {
    expect(construct({ timeoutMs: 0 })).toThrow(/timeoutMs is outside/)
    expect(construct({ timeoutMs: Number.POSITIVE_INFINITY })).toThrow(/timeoutMs is outside/)
    expect(construct({ timeoutMs: MAX_TIMER_DELAY_MS + 1 })).toThrow(/timeoutMs is outside/)
    expect(construct({ maxOutputBytes: 0 })).toThrow(/maxOutputBytes must be a positive safe integer/)
    expect(construct({ maxOutputBytes: 1.5 })).toThrow(/maxOutputBytes must be a positive safe integer/)
    expect(construct({ graceMs: 0 })).toThrow(/graceMs is outside/)
    expect(construct({ graceMs: Number.POSITIVE_INFINITY })).toThrow(/graceMs is outside/)
    expect(construct({ graceMs: MAX_TIMER_DELAY_MS + 1 })).toThrow(/graceMs is outside/)
  })
})
