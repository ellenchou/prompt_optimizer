// Web e2e for the development-only Prompt Optimization mode: the existing
// preset picker composes the real local kernel, human commands establish Goal
// and Controller ownership, replay drives hypothesis, Candidate, Screen, and Selection
// actions through settled Jobs, and dedicated rows rebuild after reload.
import { DatabaseSync } from 'node:sqlite'
import { mkdtemp, rm } from 'node:fs/promises'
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
const SEED_FILE = fileURLToPath(new URL('../../../examples/prompt-optimizer/study.seed.json', import.meta.url))
const MODE = webSnapshotMode()
const SECRET = 'TOP_SECRET_PROTECTED_SAMPLE'
const CANDIDATE_PROMPT = 'Segment compound product-model suffixes as one unit unless aggregate evidence identifies an explicit lexical boundary.'

const ENV_KEYS = [
  'DSH_PROMPT_OPTIMIZER_PYTHON_EXECUTABLE',
  'DSH_PROMPT_OPTIMIZER_KERNEL_ROOT',
  'DSH_PROMPT_OPTIMIZER_DATABASE_PATH',
  'DSH_PROMPT_OPTIMIZER_ARTIFACT_ROOT',
  'DSH_PROMPT_OPTIMIZER_SEED_FILE',
] as const

function readRevision(databasePath: string): number | undefined {
  try {
    const database = new DatabaseSync(databasePath, { readOnly: true })
    try {
      return (database.prepare('SELECT revision FROM studies WHERE id = ?')
        .get('segmentation-v1') as { revision?: number } | undefined)?.revision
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

  it('selects the mode, attaches ownership, and completes Screen plus Selection Evaluation', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-prompt-optimization'))

    await page.getByRole('button', { name: '标准模式' }).click()
    await page.getByRole('menuitem', { name: /Prompt 自优化（实验）/ }).click()
    await expect.poll(() => {
      const agent = scaffold.ctx.agents.roots()[0]
      return agent === undefined ? undefined : scaffold.ctx.agentPresets.composedPreset(agent.ctx)
    }, { timeout: 20_000 }).toBe('prompt-optimizer')
    await expect.poll(() => readRevision(databasePath), { timeout: 20_000 }).toBe(3)

    await submit(page, '/goal Improve the segmentation-v1 prompt through one falsifiable hypothesis, Candidate, Screen, and Selection Evaluation.')
    await expect.poll(() => {
      const agent = scaffold.ctx.agents.roots()[0]
      return agent === undefined ? undefined : scaffold.ctx.goals.get(agent)?.objective
    }, { timeout: 10_000 }).toBe('Improve the segmentation-v1 prompt through one falsifiable hypothesis, Candidate, Screen, and Selection Evaluation.')

    await submit(page, '/prompt-optimizer attach segmentation-v1')
    await expect.poll(() => readRevision(databasePath), { timeout: 20_000 }).toBe(4)
    await page.locator('[data-prompt-optimization-command-input]').waitFor({ timeout: 10_000 })

    const settled = scaffold.whenTurnSettled(60_000)
    await submit(page, '观察 segmentation-v1，提交一个可证伪假设，物化一个 Candidate，完成静态 Screen，再完成一次 selection-v1 配对评估，分别收集 Job 输出，最后重新观察 revision 10。不要执行 protected evaluation、Gate、晋级或完成判定。')
    await settled
    await expect.poll(() => readRevision(databasePath), { timeout: 20_000 }).toBe(10)
    await expect.poll(() => page.locator('[data-prompt-optimization-row]').count(), { timeout: 20_000 }).toBe(9)

    const rows = page.locator('[data-prompt-optimization-row]')
    for (let index = 0; index < 9; index += 1) {
      await rows.nth(index).locator('[data-expandable]').click()
    }
    await page.getByText('hypothesis-web-1', { exact: true }).first().waitFor({ timeout: 10_000 })
    expect(await page.locator('body').textContent()).not.toContain(SECRET)
    expect(await page.locator('body').textContent()).not.toContain('华为mate60pro手机壳')
    expect(await page.locator('body').textContent()).not.toContain('苹果手机充电器')

    const snapshot = await captureStableAria(page, '[data-chat-flow]', scaffold.workspaceCwd)
    await compareOrRefreshGolden(UI_EXPECTED, snapshot, MODE)
    expect(snapshot).toContain('观察 Prompt Study')
    expect(snapshot).toContain('提出假设')
    expect(snapshot).toContain('物化 Candidate')
    expect(snapshot).toContain('运行 Candidate Screen')
    expect(snapshot).toContain('运行 Candidate Selection')
    expect(snapshot).toContain('Evaluation Run ID')
    expect(snapshot).toContain('static_screen_pass_bps: 10000')
    expect(snapshot).toContain('target_delta_f1_bps: 3333')
    expect(snapshot).toContain('selection_samples · reserved 4 · remaining 96')
    expect(snapshot).toContain('Selection manifest')
    expect(snapshot).toContain('reserved 0')
    expect(snapshot).toContain('Prompt Artifact')
    expect(snapshot).toContain('专属摘要和后续观测不显示 Candidate Prompt；原文仍保留在会话工具参数中，并作为 Candidate 内容写入私有 Artifact Store。')
    expect(snapshot).toContain('Revision 变化')
    expect(snapshot).toContain('6 → 7')
    expect(snapshot).toContain('revision 10')
    expect(snapshot).toContain('原始样本、Selection 输入、逐调用输出和 protected 指标均未进入观测')

    const candidateRow = rows.filter({ hasText: '物化 Candidate' })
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
      'job_output',
      'prompt_optimization_observe',
      'prompt_optimization_experiment',
      'job_output',
      'prompt_optimization_observe',
    ])
    expect(promptCalls.find(call => call.name === 'prompt_optimization_experiment')?.arguments)
      .toContain(CANDIDATE_PROMPT)
    expect(JSON.stringify(sessionEvents)).not.toContain(SECRET)
    expect(JSON.stringify(sessionEvents)).not.toContain('华为mate60pro手机壳')
    expect(JSON.stringify(sessionEvents)).not.toContain('苹果手机充电器')
  }, 100_000)

  it('locks the selected mode and reconstructs the same rows after reload without another mutation', async () => {
    onTestFailed(() => saveFailureShot(page, 'web-e2e-prompt-optimization-reload'))
    expect(await page.getByText('Prompt 自优化（实验）', { exact: true }).count()).toBeGreaterThanOrEqual(1)
    expect(await page.getByRole('button', { name: 'Prompt 自优化（实验）' }).count()).toBe(0)

    const warningStart = tripwire.warnings.length
    await page.reload({ waitUntil: 'load' })
    await page.waitForSelector('[class*="frame"]', { timeout: 30_000 })
    acknowledgeReloadConnectionLoss(tripwire, warningStart)
    await expect.poll(() => page.locator('[data-prompt-optimization-row]').count(), { timeout: 20_000 }).toBe(9)
    expect(await page.locator('[data-prompt-optimization-command-input]').count()).toBe(1)
    expect(readRevision(databasePath)).toBe(10)
    expect(await page.locator('body').textContent()).not.toContain(SECRET)
    expect(tripwire.pageErrors).toEqual([])
    expect(tripwire.warnings).toEqual([])
  }, 60_000)

  it('keeps the replay and UI snapshot inventory closed', async () => {
    await assertFixtureInventory(SNAPSHOT_DIR, ['replay.override.json', 'ui.expected.md'])
  })
})
