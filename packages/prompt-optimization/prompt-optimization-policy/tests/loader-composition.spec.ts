import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import type { Agent } from '@deepseek-ai/dsh-agent'
import { CallId } from '@deepseek-ai/dsh-llm'
import {
  PromptOptimizationError,
  PromptOptimizationService,
  type CompletionCertificate,
  type ControllerLeaseAction,
  type ControllerLeaseRequest,
  type ContinuationDirectiveAction,
  type ContinuationDirectiveRequest,
  type EvaluationAction,
  type EvaluationRecoveryRequest,
  type ExperimentAction,
  type ExperimentRequest,
  type GateRequest,
  type GoalCompletionAuthorizationRequest,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
} from '@deepseek-ai/dsh-prompt-optimization'
import { Session, SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime, { defineContentToolFixture } from '@deepseek-ai/dsh-tools'
import * as CompletionPolicy from '@deepseek-ai/dsh-prompt-optimization-policy'

class MissingCertificateService extends PromptOptimizationService {
  override listDatasetSources(): Promise<never> { return Promise.reject(new Error('unused')) }
  override previewDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }

  override observe(_agent: Agent, _request: ObserveRequest): Promise<Observation> {
    return Promise.reject(new Error('unused'))
  }

  override commitControllerLease(
    _agent: Agent,
    _request: ControllerLeaseRequest,
  ): Promise<ControllerLeaseAction> {
    return Promise.reject(new Error('unused'))
  }

  override commitHypothesis(_agent: Agent, _request: HypothesisRequest): Promise<HypothesisAction> {
    return Promise.reject(new Error('unused'))
  }

  override commitDirective(
    _agent: Agent,
    _request: ContinuationDirectiveRequest,
  ): Promise<ContinuationDirectiveAction> {
    return Promise.reject(new Error('unused'))
  }

  override commitExperiment(_agent: Agent, _request: ExperimentRequest): Promise<ExperimentAction> {
    return Promise.reject(new Error('unused'))
  }

  override requestGate(_agent: Agent, _request: GateRequest): Promise<EvaluationAction> {
    return Promise.reject(new Error('unused'))
  }

  override authorizeGoalCompletion(
    _agent: Agent,
    _request: GoalCompletionAuthorizationRequest,
  ): Promise<CompletionCertificate> {
    return Promise.reject(new PromptOptimizationError(
      'missing certificate',
      'COMPLETION_CERTIFICATE_NOT_FOUND',
    ))
  }

  override recoverEvaluation(
    _agent: Agent,
    _request: EvaluationRecoveryRequest,
  ): Promise<EvaluationAction> {
    return Promise.reject(new Error('unused'))
  }
}

let updateExecutions = 0
const UpdateGoalTool = {
  name: 'loader-update-goal-tool',
  inject: ['tools'],
  apply(ctx: Context): void {
    ctx.tools.register(defineContentToolFixture({
      name: 'update_goal',
      description: 'update goal',
      parameters: {
        goal_id: { type: 'string', required: true },
        revision: { type: 'integer', required: true },
        action: { type: 'string', required: true },
      },
      async execute() {
        updateExecutions += 1
        return [{ type: 'text', text: 'updated' }]
      },
    }))
  },
}

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  updateExecutions = 0
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('Prompt Optimization completion policy real Loader composition', () => {
  it('loads the named-export policy and denies completion without a certificate', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-prompt-optimization-policy-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@deepseek-ai/dsh-system-prompt'",
      "- name: '@deepseek-ai/dsh-tools'",
      "- name: '@test/prompt-optimization'",
      "- name: '@test/update-goal-tool'",
      "- name: '@deepseek-ai/dsh-prompt-optimization-policy'",
      '',
    ].join('\n'))

    context = new Context()
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(Loader)
    context.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
      ['@deepseek-ai/dsh-tools', ToolRuntime],
      ['@test/prompt-optimization', MissingCertificateService],
      ['@test/update-goal-tool', UpdateGoalTool],
      ['@deepseek-ai/dsh-prompt-optimization-policy', CompletionPolicy],
    ])
    context.loader.internal = {
      version: 'v2',
      async import(specifier: string) {
        if (!modules.has(specifier)) throw new Error(`unexpected Loader import: ${specifier}`)
        return modules.get(specifier)
      },
    } as unknown as NonNullable<typeof context.loader.internal>
    await context.loader.create({
      name: 'cordis:include',
      config: { path: pathToFileURL(configPath).href },
    })
    await context.loader.await()

    expect('default' in CompletionPolicy).toBe(false)
    expect(context.loader.unwrapExports(CompletionPolicy)).toBe(CompletionPolicy)
    const session = Session.create(SessionId('loader-completion-policy'))
    const agent = { id: session.id, session } as Agent
    const result = await context.tools.execute({
      signal: new AbortController().signal,
      callId: CallId('complete-without-certificate'),
      name: 'update_goal',
      arguments: { goal_id: 'goal-loader', revision: 1, action: 'complete' },
      agent,
    })

    expect(result.isError).toBe(true)
    expect(JSON.stringify(result.content)).toContain('requires a valid promotion or Kernel-proven hard-budget exhaustion completion certificate')
    expect(updateExecutions).toBe(0)
  })
})
