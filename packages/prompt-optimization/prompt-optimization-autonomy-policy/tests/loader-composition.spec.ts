import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Include from '@deepseek-ai/cordis-plugin-include'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import AgentRegistry, { Inbox, agentEvents } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import GoalService from '@deepseek-ai/dsh-goal'
import type { GoalRoundAdmission } from '@deepseek-ai/dsh-goal-round-driver'
import * as GoalRoundDriver from '@deepseek-ai/dsh-goal-round-driver'
import LocalJobRegistry from '@deepseek-ai/dsh-jobs-local'
import {
  ArtifactRef,
  PromptOptimizationService,
  StudyId,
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
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'
import SystemPrompt from '@deepseek-ai/dsh-system-prompt'
import ToolRuntime from '@deepseek-ai/dsh-tools'
import * as AutonomyPolicy from '@deepseek-ai/dsh-prompt-optimization-autonomy-policy'

const studyId = StudyId('segmentation-v1')

class LoaderPromptOptimizationService extends PromptOptimizationService {
  override listDatasetSources(): Promise<never> { return Promise.reject(new Error('unused')) }
  override previewDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }

  controller: Observation['controller'] = { status: 'unbound' }

  override observe(_agent: Agent, _request: ObserveRequest): Promise<Observation> {
    return Promise.resolve({
      schemaVersion: 12,
      studyId,
      revision: 4,
      state: 'exploring',
      objective: 'Improve segmentation.',
      prompt: { sha256: 'a'.repeat(64), artifactRef: ArtifactRef(`artifact:sha256:${'a'.repeat(64)}`) },
      aggregateMetrics: [],
      failureClusters: [],
      hypotheses: [],
      candidatePool: { episodes: [], rankings: [] },
      frontier: { candidates: [] },
      evaluations: [],
      causalLedger: [],
      finalistDecisions: [],
      directives: [],
      promotion: null,
      completionCertificate: null,
      budget: { counters: [] },
      controller: this.controller,
      allowedActions: this.controller.status === 'owned'
        ? [{ kind: 'propose_hypothesis', mode: 'execute', reason: 'Research may continue.' }]
        : [{ kind: 'propose_hypothesis', mode: 'suggest_only', reason: 'Attach first.' }],
      artifactRefs: [],
      protection: {
        rawExamplesIncluded: false,
        perExampleOutputsIncluded: false,
        protectedMetricsIncluded: false,
        selectionInputsIncluded: false,
        selectionOutputsIncluded: false,
        protectedInputsIncluded: false,
        protectedOutputsIncluded: false,
      },
    })
  }

  override commitControllerLease(_agent: Agent, _request: ControllerLeaseRequest): Promise<ControllerLeaseAction> { return Promise.reject(new Error('unused')) }
  override commitHypothesis(_agent: Agent, _request: HypothesisRequest): Promise<HypothesisAction> { return Promise.reject(new Error('unused')) }
  override commitDirective(_agent: Agent, _request: ContinuationDirectiveRequest): Promise<ContinuationDirectiveAction> { return Promise.reject(new Error('unused')) }
  override commitExperiment(_agent: Agent, _request: ExperimentRequest): Promise<ExperimentAction> { return Promise.reject(new Error('unused')) }
  override requestGate(_agent: Agent, _request: GateRequest): Promise<EvaluationAction> { return Promise.reject(new Error('unused')) }
  override recoverEvaluation(_agent: Agent, _request: EvaluationRecoveryRequest): Promise<EvaluationAction> { return Promise.reject(new Error('unused')) }
  override authorizeGoalCompletion(_agent: Agent, _request: GoalCompletionAuthorizationRequest): Promise<CompletionCertificate> { return Promise.reject(new Error('unused')) }
}

function liveAgent(ctx: Context): Agent {
  const session = ctx.sessions.create(SessionId('autonomy-loader-agent'))
  const inbox = new Inbox(session, { inserted: () => {}, discarded: () => {}, claimed: () => {} })
  let status: AgentStatus = 'idle'
  return {
    id: session.id,
    options: {},
    session,
    inbox,
    ctx: new Context(),
    get status() { return status },
    send: () => {},
    followup: () => {},
    steer: () => {},
    inject: () => {},
    cancel() { status = 'idle' },
    runMaintenance: task => task(new AbortController().signal),
    whenIdle: () => Promise.resolve(),
  }
}

let root: string | undefined
let context: Context | undefined

afterEach(async () => {
  await context?.fiber.dispose()
  context = undefined
  if (root !== undefined) await rm(root, { recursive: true, force: true })
  root = undefined
})

describe('Prompt Optimization autonomy policy real Loader composition', () => {
  it('loads the named-export policy and gates the real Goal Round admission event', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-prompt-optimization-autonomy-policy-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@deepseek-ai/dsh-session'",
      "- name: '@deepseek-ai/dsh-agent'",
      "- name: '@deepseek-ai/dsh-goal'",
      "- name: '@deepseek-ai/dsh-jobs-local'",
      "- name: '@deepseek-ai/dsh-system-prompt'",
      "- name: '@deepseek-ai/dsh-tools'",
      "- name: '@test/prompt-optimization'",
      "- name: '@deepseek-ai/dsh-goal-round-driver'",
      "- name: '@deepseek-ai/dsh-prompt-optimization-autonomy-policy'",
      '  config:',
      '    studyId: segmentation-v1',
      '',
    ].join('\n'))

    context = new Context()
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(Loader)
    context.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['@deepseek-ai/dsh-session', SessionStore],
      ['@deepseek-ai/dsh-agent', AgentRegistry],
      ['@deepseek-ai/dsh-goal', GoalService],
      ['@deepseek-ai/dsh-jobs-local', LocalJobRegistry],
      ['@deepseek-ai/dsh-system-prompt', SystemPrompt],
      ['@deepseek-ai/dsh-tools', ToolRuntime],
      ['@test/prompt-optimization', LoaderPromptOptimizationService],
      ['@deepseek-ai/dsh-goal-round-driver', GoalRoundDriver],
      ['@deepseek-ai/dsh-prompt-optimization-autonomy-policy', AutonomyPolicy],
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

    expect('default' in AutonomyPolicy).toBe(false)
    expect(context.loader.unwrapExports(AutonomyPolicy)).toBe(AutonomyPolicy)
    const agent = liveAgent(context)
    context.agents.register(agent)
    const goal = context.goals.create(agent, { objective: 'Optimize the configured Study.' })
    const admission = () => agentEvents(context!, agent).waterfall(
      'goal-round/admit', { goal: context!.goals.get(agent)!, round: 1 },
      () => Promise.resolve<GoalRoundAdmission>({ kind: 'allow' }),
    )

    await expect(admission()).resolves.toEqual({ kind: 'defer' })
    ;(context.promptOptimization as LoaderPromptOptimizationService).controller = {
      status: 'owned', leaseGeneration: 1,
    }
    await expect(admission()).resolves.toEqual({ kind: 'allow' })
    expect(context.goals.get(agent)?.id).toBe(goal.id)
  })
})
