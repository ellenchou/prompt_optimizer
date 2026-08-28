// Web e2e for the development-only Prompt Optimization mode: the existing
// preset picker composes the real local kernel, human commands establish Goal
// and Controller ownership, replay drives hypothesis, Candidate, Screen, Selection,
// human-approved protected Gate, certified promotion, and Goal completion through settled Jobs,
// and dedicated rows rebuild after reload.
import { DatabaseSync } from 'node:sqlite'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { join } from 'node:path'
import type { Browser, Page } from 'playwright'
import { chromium } from 'playwright'
import { afterAll, beforeAll, describe, expect, it, onTestFailed } from 'vitest'
import type {} from '@deepseek-ai/dsh-agent-presets'
import type {} from '@deepseek-ai/dsh-goal'
import type { SessionEvent } from '@deepseek-ai/dsh-session'
import {
  acknowledgeReloadConnectionLoss, assertFixtureInventory, captureStableAria,
  compareOrRefreshGolden, launchWebScaffold, watchConsole, webSnapshotMode,
  type WebScaffold,
} from './scaffold.ts'
import { connectFreshWorkspaceZh, saveFailureShot, ZH_BROWSER_LOCALE } from './support.ts'

const SNAPSHOT_DIR = fileURLToPath(new URL('./snapshots/prompt-optimization', import.meta.url))
const REPLAY_OVERRIDE = join(SNAPSHOT_DIR, 'replay.override.json')
const REPLAY_ANCHOR = join(SNAPSHOT_DIR, 'override-only.jsonl')
const UI_EXPECTED = join(SNAPSHOT_DIR, 'ui.expected.md')
const WEB_OVERLAY = fileURLToPath(new URL('../../../examples/prompt-optimizer/web.cordis.yml', import.meta.url))
const WEB_PRESET_ROOT = fileURLToPath(new URL('../../../examples/prompt-optimizer/web-preset', import.meta.url))
const SHIPPED_PRESET_ROOT = fileURLToPath(new URL('../../cli/config/agent-presets', import.meta.url))
const KERNEL_ROOT = fileURLToPath(new URL('../../../python/prompt-optimization/src', import.meta.url))
const SEED_FILE = fileURLToPath(new URL('../../../examples/prompt-optimizer/autonomous-study.seed.json', import.meta.url))
const MODE = webSnapshotMode()
const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'
const CANDIDATE_PROMPT = 'Segment compound product-model suffixes as one unit unless aggregate evidence identifies an explicit lexical boundary.'
const IMPORT_STUDY_ID = 'segmentation-imported-web'
const IMPORT_DATASETS = {
  opt_train: ['进口训练样本甲', '进口训练样本乙'],
  opt_val: ['进口选择样本甲', '进口选择样本乙'],
  dev: ['进口开发样本甲', '进口开发样本乙'],
  protected: ['PRIVATE_PROTECTED_IMPORT_ALPHA', 'PRIVATE_PROTECTED_IMPORT_BETA'],
} as const

const ENV_KEYS = [
  'DSH_PROMPT_OPTIMIZER_PYTHON_EXECUTABLE',
  'DSH_PROMPT_OPTIMIZER_KERNEL_ROOT',
  'DSH_PROMPT_OPTIMIZER_DATABASE_PATH',
  'DSH_PROMPT_OPTIMIZER_GLM_LEDGER_PATH',
  'DSH_PROMPT_OPTIMIZER_AUTHORITATIVE_BACKEND',
  'DSH_PROMPT_OPTIMIZER_ARTIFACT_ROOT',
  'DSH_PROMPT_OPTIMIZER_SEED_FILE',
] as const

function readRevision(databasePath: string, studyId = 'segmentation-v1'): number | undefined {
  try {
    const database = new DatabaseSync(databasePath, { readOnly: true })
    try {
      return (database.prepare('SELECT revision FROM studies WHERE id = ?')
        .get(studyId) as { revision?: number } | undefined)?.revision
    } finally {
      database.close()
    }
  } catch {
    return undefined
  }
}

async function submit(page: Page, text: string): Promise<void> {
  const composer = page.locator('textarea:enabled').last()
  await composer.fill(text)
  await composer.press('Enter')
}

function normalizePromptOptimizationSnapshot(snapshot: string): string {
  return snapshot
    .replace(/dataset-import-action-[0-9a-f]{64}/g, 'dataset-import-action-{{sha256}}')
    .replace(/completion-certificate-[0-9a-f]{64}/g, 'completion-certificate-{{sha256}}')
    .replace(/(- term: Certificate 哈希\n- definition: )[0-9a-f]{64}/g, '$1{{sha256}}')
}

describe.skipIf(MODE === 'record')('web e2e: Prompt Optimization experimental preset', () => {
  let scaffold: WebScaffold
  let browser: Browser
  let page: Page
  let tripwire: ReturnType<typeof watchConsole>
  let stateRoot: string
  let databasePath: string
  let originalEnvironment: Partial<Record<(typeof ENV_KEYS)[number], string>>
  const sessionEvents: SessionEvent[] = []

  beforeAll(async () => {
    stateRoot = await mkdtemp(join(tmpdir(), 'dsh-web-prompt-optimization-'))
    databasePath = join(stateRoot, 'prompt-optimizer.sqlite')
    originalEnvironment = Object.fromEntries(ENV_KEYS.map(key => [key, process.env[key]]))
    Object.assign(process.env, {
      DSH_PROMPT_OPTIMIZER_PYTHON_EXECUTABLE:
        process.env.DSH_PROMPT_OPTIMIZER_PYTHON_EXECUTABLE ?? 'python3',
      DSH_PROMPT_OPTIMIZER_KERNEL_ROOT: KERNEL_ROOT,
      DSH_PROMPT_OPTIMIZER_DATABASE_PATH: databasePath,
      DSH_PROMPT_OPTIMIZER_GLM_LEDGER_PATH: join(stateRoot, 'prompt-optimizer-glm-oss.sqlite'),
      DSH_PROMPT_OPTIMIZER_AUTHORITATIVE_BACKEND: 'online_evaluator',
      DSH_PROMPT_OPTIMIZER_ARTIFACT_ROOT: join(stateRoot, 'artifacts'),
      DSH_PROMPT_OPTIMIZER_SEED_FILE: SEED_FILE,
    })
    scaffold = await launchWebScaffold({
      extraOverlayPath: WEB_OVERLAY,
      replayFixture: REPLAY_ANCHOR,
      replayOverride: REPLAY_OVERRIDE,
      paceMs: 5,
      agentPresets: {
        roots: [
          { path: SHIPPED_PRESET_ROOT, trust: 'system' },
          { path: WEB_PRESET_ROOT, trust: 'user' },
        ],
        default: 'standard',
      },
    })
    const datasetDirectory = join(scaffold.workspaceCwd, 'workspace', 'prompt-datasets')
    await mkdir(datasetDirectory, { recursive: true })
    for (const [split, samples] of Object.entries(IMPORT_DATASETS)) {
      const lines = samples.map((text, index) => JSON.stringify({
        id: `${split}-${index + 1}`,
        text,
        gold_seg: [text],
      }))
      await writeFile(join(datasetDirectory, `${split}.jsonl`), `${lines.join('\n')}\n`)
    }
    scaffold.ctx.on('session/event', (_session, event: SessionEvent) => { sessionEvents.push(event) })
    const executablePath = process.env.DSH_PLAYWRIGHT_EXECUTABLE_PATH
    browser = await chromium.launch(executablePath === undefined ? {} : { executablePath })
    page = await browser.newPage({ viewport: { width: 1680, height: 1000 }, locale: ZH_BROWSER_LOCALE })
    tripwire = watchConsole(page)
    await page.goto(scaffold.baseUrl, { waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    await connectFreshWorkspaceZh(page, scaffold.workspaceCwd)
  }, 120_000)

  afterAll(async () => {
    const failures: unknown[] = []
    await browser?.close().catch((error: unknown) => failures.push(error))
    await scaffold?.close().catch((error: unknown) => failures.push(error))
    await rm(stateRoot, { recursive: true, force: true }).catch((error: unknown) => failures.push(error))
    for (const key of ENV_KEYS) {
      const value = originalEnvironment?.[key]
      if (value === undefined) Reflect.deleteProperty(process.env, key)
      else process.env[key] = value
    }
    if (failures.length === 1) throw failures[0]
    if (failures.length > 1) throw new AggregateError(failures, 'Prompt Optimization Web teardown failed')
  })

  it('selects the mode and completes the certified Candidate funnel plus the bound Goal', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-prompt-optimization'))

    await page.getByRole('button', { name: '标准模式' }).click()
    await page.getByRole('menuitem', { name: /Prompt 自优化（实验）/ }).click()
    await expect.poll(() => {
      const agent = scaffold.ctx.agents.roots()[0]
      return agent === undefined ? undefined : scaffold.ctx.agentPresets.composedPreset(agent.ctx)
    }, { timeout: 20_000 }).toBe('prompt-optimizer')
    await expect.poll(() => readRevision(databasePath), { timeout: 20_000 }).toBe(3)

    const importDock = page.locator('[data-prompt-optimization-dataset-import]')
    await importDock.waitFor({ timeout: 20_000 })
    await importDock.getByLabel('Study ID').fill(IMPORT_STUDY_ID)
    for (const split of ['opt_train', 'opt_val', 'dev', 'protected'] as const) {
      await importDock.locator(`[data-split="${split}"] > button`).click()
      await page.getByRole('option', { name: new RegExp(`prompt-datasets/${split}\\.jsonl`) }).click()
    }
    await importDock.getByRole('button', { name: '校验预览' }).click()
    await importDock.getByText('数据集校验通过').waitFor({ timeout: 20_000 })
    const importText = await importDock.textContent()
    expect(importText).not.toContain('PRIVATE_PROTECTED_IMPORT')
    expect(importText).not.toContain(scaffold.workspaceCwd)
    await importDock.getByRole('button', { name: '确认导入' }).click()
    await importDock.getByRole('status').waitFor({ timeout: 20_000 })
    await expect.poll(() => readRevision(databasePath, IMPORT_STUDY_ID), { timeout: 20_000 }).toBe(1)
    await expect.poll(() => sessionEvents.filter(event =>
      event.type === 'prompt-optimization/datasets-imported').length).toBe(1)

    const objective = 'Improve segmentation-v1 through a two-Candidate evidence funnel and an approved protected Gate.'
    await submit(page, `/goal ${objective}`)
    await expect.poll(() => {
      const agent = scaffold.ctx.agents.roots()[0]
      return agent === undefined ? undefined : scaffold.ctx.goals.get(agent)?.objective
    }, { timeout: 10_000 }).toBe(objective)

    await submit(page, '/prompt-optimizer attach segmentation-v1')
    await expect.poll(() => readRevision(databasePath), { timeout: 20_000 }).toBe(4)
    await page.locator('[data-prompt-optimization-command-input]').waitFor({ timeout: 10_000 })

    const approval = page.locator('[data-approval-key]')
    await approval.waitFor({ timeout: 90_000 })
    expect(await approval.textContent()).toContain('Protected Prompt Optimization evaluation')
    await approval.getByRole('button', { name: '允许一次' }).click()
    await expect.poll(() => readRevision(databasePath), { timeout: 90_000 }).toBe(22)
    await expect.poll(() => {
      const agent = scaffold.ctx.agents.roots()[0]
      return agent === undefined ? undefined : scaffold.ctx.goals.get(agent)?.phase
    }, { timeout: 30_000 }).toBe('complete')
    const completedAgent = scaffold.ctx.agents.roots()[0]
    if (completedAgent === undefined) throw new Error('expected the completed Prompt Optimization Agent')
    await completedAgent.whenIdle()
    await scaffold.ctx.sessions.flush(completedAgent.session)
    await expect.poll(() => page.locator('[data-prompt-optimization-row]').count(), { timeout: 20_000 }).toBe(26)

    const rows = page.locator('[data-prompt-optimization-row]')
    for (let index = 0; index < 26; index += 1) {
      await rows.nth(index).locator('[data-expandable]').click()
    }
    await page.getByText('hypothesis-web-1', { exact: true }).first().waitFor({ timeout: 10_000 })
    const bodyText = await page.locator('body').textContent()
    expect(bodyText).not.toContain(SECRET)
    for (const privateInput of [
      '华为mate60pro手机壳', '苹果手机充电器', '小米14ultra保护壳', '三星手机数据线',
    ]) expect(bodyText).not.toContain(privateInput)

    const snapshot = normalizePromptOptimizationSnapshot(
      await captureStableAria(page, '[data-chat-flow]', scaffold.workspaceCwd),
    )
    await compareOrRefreshGolden(UI_EXPECTED, snapshot, MODE)
    for (const expected of [
      '已导入 Prompt Optimization 数据集', 'segmentation-imported-web',
      '观察 Prompt Study', '提出假设', '开启优化 Episode', '物化 Candidate',
      '运行 Candidate Screen', '选择 Screen Top-K', '运行 Candidate Selection',
      '选择 Pareto Finalist', '运行独立 Dev 评估', '请求受保护 Gate',
      'CandidatePool Episodes', 'Top-K / Pareto 排名', '因果账本', 'Finalist 决策',
      'opt-train-screen-v1', 'screening_samples · reserved 4',
      'selection_samples · reserved 12', 'Selection manifest', 'Dev manifest',
      'Dev 样本 × 重复次数', '2 × 3', '自适应区间', 'gate_ready',
      'PROTECTED_THRESHOLDS_MET', '晋级结果', 'Prompt Artifact', 'Revision 变化',
      'Completion Certificate', 'Certificate ID', 'Goal 目标哈希', '预算审计哈希',
      'revision 22', 'update_goal',
      '原始样本、Selection/Protected 输入、逐调用输出和 protected 指标均未进入观测',
    ]) expect(snapshot).toContain(expected)

    const candidateRow = rows.filter({ hasText: '物化 Candidate' }).first()
    await candidateRow.getByRole('button', { name: '检查调用' }).click()
    const candidatePrompt = page.getByLabel('Payload JSON').getByText(CANDIDATE_PROMPT, { exact: false })
    await candidatePrompt.waitFor({ state: 'visible' })
    expect(await candidatePrompt.isVisible()).toBe(true)
    await page.getByRole('tab', { name: '对话' }).click()

    const promptCalls = sessionEvents.flatMap(event => event.type === 'tool/call'
      ? [{ name: event.data.name, arguments: event.data.arguments }]
      : [])
    expect(promptCalls.map(call => call.name)).toEqual([
      'prompt_optimization_observe',
      'prompt_optimization_hypothesis',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_request_gate',
      'job_output',
      'prompt_optimization_observe',
      'get_goal',
      'update_goal',
    ])
    expect(promptCalls.filter(call => call.name === 'prompt_optimization_experiment'))
      .toHaveLength(10)
    expect(promptCalls.find(call => call.arguments.includes('web-candidate-1'))?.arguments)
      .toContain(CANDIDATE_PROMPT)
    expect(JSON.stringify(sessionEvents)).not.toContain(SECRET)
    expect(JSON.stringify(sessionEvents)).not.toContain('PRIVATE_PROTECTED_IMPORT')
    expect(JSON.stringify(sessionEvents)).not.toContain(scaffold.workspaceCwd)
    expect(JSON.stringify(sessionEvents)).not.toContain('sourceFingerprint')
    for (const privateInput of [
      '华为mate60pro手机壳', '苹果手机充电器', '小米14ultra保护壳', '三星手机数据线',
    ]) expect(JSON.stringify(sessionEvents)).not.toContain(privateInput)
    expect(sessionEvents.filter(event => event.type === 'approval/asked')).toHaveLength(1)
    expect(sessionEvents.filter(event => event.type === 'approval/decided')).toHaveLength(1)
    expect(sessionEvents.filter(event =>
      event.type === 'prompt-optimization/screen-evaluation-llm-request')).toHaveLength(4)
    expect(sessionEvents.filter(event =>
      event.type === 'prompt-optimization/evaluation-llm-request')).toHaveLength(12)
    expect(sessionEvents.filter(event =>
      event.type === 'prompt-optimization/development-evaluation-llm-request')).toHaveLength(6)
    expect(sessionEvents.filter(event =>
      event.type === 'prompt-optimization/protected-evaluation-llm-request')).toHaveLength(6)
    expect(sessionEvents.filter(event => event.type === 'goal/change')).toHaveLength(2)
    const agent = scaffold.ctx.agents.roots()[0]
    expect(agent === undefined ? undefined : scaffold.ctx.goals.get(agent)?.phase).toBe('complete')
  }, 140_000)

  it('locks the selected mode and reconstructs the same rows after reload without another mutation', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-prompt-optimization-reload'))
    expect(await page.getByText('Prompt 自优化（实验）', { exact: true }).count()).toBeGreaterThanOrEqual(1)
    expect(await page.getByRole('button', { name: 'Prompt 自优化（实验）' }).count()).toBe(0)

    const warningStart = tripwire.warnings.length
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    acknowledgeReloadConnectionLoss(tripwire, warningStart)
    const reconstructedRows = page.locator('[data-prompt-optimization-row]')
    for (let pageIndex = 0; pageIndex < 4; pageIndex += 1) {
      const loadOlder = page.getByRole('button', { name: '加载更早' })
      if (await loadOlder.count() === 0) break
      const previousCount = await reconstructedRows.count()
      await loadOlder.click()
      await expect.poll(() => reconstructedRows.count(), { timeout: 20_000 }).toBeGreaterThan(previousCount)
    }
    expect(await reconstructedRows.count()).toBe(26)
    expect(await page.locator('[data-prompt-optimization-command-input]').count()).toBe(1)
    expect(await page.getByText('segmentation-imported-web · r1 · 四个 split 已持久化').count()).toBe(1)
    expect(readRevision(databasePath)).toBe(22)
    const agent = scaffold.ctx.agents.roots()[0]
    expect(agent === undefined ? undefined : scaffold.ctx.goals.get(agent)?.phase).toBe('complete')
    expect(await page.locator('body').textContent()).not.toContain(SECRET)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it('keeps the replay and UI snapshot inventory closed', async () => {
    await assertFixtureInventory(SNAPSHOT_DIR, ['replay.override.json', 'ui.expected.md'])
  })
})
