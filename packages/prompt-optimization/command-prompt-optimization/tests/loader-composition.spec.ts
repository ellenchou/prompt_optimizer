import { afterEach, describe, expect, it } from 'vitest'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { Context } from '@deepseek-ai/cordis'
import Loader from '@deepseek-ai/cordis-plugin-loader'
import Include from '@deepseek-ai/cordis-plugin-include'
import AgentRegistry, { Inbox } from '@deepseek-ai/dsh-agent'
import type { Agent, AgentStatus } from '@deepseek-ai/dsh-agent'
import * as CommandPromptOptimization from '@deepseek-ai/dsh-command-prompt-optimization'
import CommandRuntime from '@deepseek-ai/dsh-commands'
import { GoalId } from '@deepseek-ai/dsh-goal'
import {
  ArtifactRef,
  ControllerLeaseActionId,
  ControllerLeaseId,
  PromptOptimizationService,
  type ExperimentAction,
  type EvaluationAction,
  type EvaluationRecoveryRequest,
  type ControllerLeaseAction,
  type ContinuationDirectiveAction,
  type ContinuationDirectiveRequest,
  type ControllerLeaseRequest,
  type ExperimentRequest,
  type GateRequest,
  type HypothesisAction,
  type HypothesisRequest,
  type Observation,
  type ObserveRequest,
} from '@deepseek-ai/dsh-prompt-optimization'
import SessionStore, { SessionId } from '@deepseek-ai/dsh-session'

class LoaderPromptOptimizationService extends PromptOptimizationService {
  override listDatasetSources(): Promise<never> { return Promise.reject(new Error('unused')) }
  override previewDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }
  override commitDatasetImport(): Promise<never> { return Promise.reject(new Error('unused')) }

  async observe(_agent: Agent, request: ObserveRequest): Promise<Observation> {
    return {
      schemaVersion: 12,
      studyId: request.studyId,
      revision: 3,
      state: 'exploring',
      objective: 'Loader-composed Controller Lease test.',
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
      controller: { status: 'unbound' },
      allowedActions: [{
        kind: 'propose_hypothesis',
        mode: 'suggest_only',
        reason: 'A human must attach this Study.',
      }],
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
    }
  }

  async commitControllerLease(
    agent: Agent,
    request: ControllerLeaseRequest,
  ): Promise<ControllerLeaseAction> {
    return {
      schemaVersion: 1,
      actionId: ControllerLeaseActionId(`controller-action-${'d'.repeat(64)}`),
      studyId: request.studyId,
      operation: request.operation,
      leaseId: ControllerLeaseId(`controller-lease-${'c'.repeat(64)}`),
      leaseGeneration: 1,
      status: 'active',
      harnessSessionId: agent.session.id,
      goalId: GoalId('goal-loader'),
      previousRevision: request.expectedRevision,
      newRevision: request.expectedRevision + 1,
    }
  }

  async commitHypothesis(_agent: Agent, _request: HypothesisRequest): Promise<HypothesisAction> {
    throw new Error('hypothesis commit is outside this command composition test')
  }

  async commitDirective(
    _agent: Agent,
    _request: ContinuationDirectiveRequest,
  ): Promise<ContinuationDirectiveAction> {
    throw new Error('continuation directives are outside this Controller command test')
  }

  async commitExperiment(_agent: Agent, _request: ExperimentRequest): Promise<ExperimentAction> {
    throw new Error('Candidate materialization is outside this command composition test')
  }

  async requestGate(_agent: Agent, _request: GateRequest): Promise<EvaluationAction> {
    throw new Error('protected Gate is outside this Controller command test')
  }

  async authorizeGoalCompletion(): Promise<never> {
    throw new Error('Goal completion authorization is outside this test')
  }

  async recoverEvaluation(_agent: Agent, _request: EvaluationRecoveryRequest): Promise<EvaluationAction> {
    throw new Error('Evaluation recovery is outside this Controller command test')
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

/** Register one root Agent through the same live registry consumed by the command. */
function registerAgent(ctx: Context): Agent {
  const session = ctx.sessions.create(SessionId('loader-prompt-optimizer'))
  const inbox = new Inbox(session, { inserted: () => {}, discarded: () => {}, claimed: () => {} })
  let status: AgentStatus = 'idle'
  const agent: Agent = {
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
  ctx.agents.register(agent)
  return agent
}

describe('/prompt-optimizer real Loader composition', () => {
  it('discovers and executes attach through the assembled command plane', async () => {
    root = await mkdtemp(join(tmpdir(), 'dsh-command-prompt-optimizer-loader-'))
    const configPath = join(root, 'cordis.yml')
    await writeFile(configPath, [
      "- name: '@deepseek-ai/dsh-session'",
      "- name: '@deepseek-ai/dsh-agent'",
      "- name: '@deepseek-ai/dsh-commands'",
      "- name: '@test/prompt-optimization'",
      "- name: '@deepseek-ai/dsh-command-prompt-optimization'",
      '',
    ].join('\n'))

    context = new Context()
    context.baseUrl = pathToFileURL(root).href + '/'
    await context.plugin(Loader)
    context.loader.builtins.include = Include
    const modules = new Map<string, unknown>([
      ['@deepseek-ai/dsh-session', SessionStore],
      ['@deepseek-ai/dsh-agent', AgentRegistry],
      ['@deepseek-ai/dsh-commands', CommandRuntime],
      ['@test/prompt-optimization', LoaderPromptOptimizationService],
      ['@deepseek-ai/dsh-command-prompt-optimization', CommandPromptOptimization],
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

    const agent = registerAgent(context)
    expect(context.commands.list(agent).map(command => command.name)).toContain('prompt-optimizer')
    const execution = await context.commands.execute(
      agent,
      '/prompt-optimizer attach segmentation-v1',
      new AbortController().signal,
    )
    expect(execution?.result).toEqual({
      kind: 'success',
      text: [
        'Prompt Optimization Controller Lease attached.',
        'Study: segmentation-v1',
        'Revision: 4',
        'Lease generation: 1',
      ].join('\n'),
    })
    expect(agent.session.deriveMessages()).toEqual([])
  })
})
