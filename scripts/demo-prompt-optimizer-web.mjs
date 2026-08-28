/** Boot the development-only Prompt Optimization Web experience in an isolated Harness home. */
import { spawn } from 'node:child_process'
import { copyFile, mkdir } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

if (process.argv.length > 2) {
  console.error('usage: pnpm run demo:prompt-optimizer:web')
  process.exit(2)
}

const repoRoot = dirname(dirname(fileURLToPath(import.meta.url)))
const distIndex = join(repoRoot, 'apps/web/dist/index.html')
if (!existsSync(distIndex)) {
  console.error('Prompt Optimizer Web requires a built frontend. Run `pnpm run build` first.')
  process.exit(1)
}

const demoRoot = join(repoRoot, 'tmp/prompt-optimizer-web')
const home = join(demoRoot, 'home')
const state = join(demoRoot, 'state')
const sourcePreset = join(repoRoot, 'examples/prompt-optimizer/web-preset/prompt-optimizer')
const targetPreset = join(home, '.agent-presets/prompt-optimizer')
await mkdir(targetPreset, { recursive: true })
await mkdir(state, { recursive: true })
await Promise.all([
  copyFile(join(sourcePreset, 'agent.cordis.yml'), join(targetPreset, 'agent.cordis.yml')),
  copyFile(join(sourcePreset, 'preset.yml'), join(targetPreset, 'preset.yml')),
])

const env = {
  ...process.env,
  DSH_HOME: home,
  DSH_PROMPT_OPTIMIZER_PYTHON_EXECUTABLE:
    process.env.DSH_PROMPT_OPTIMIZER_PYTHON_EXECUTABLE ?? 'python3',
  DSH_PROMPT_OPTIMIZER_KERNEL_ROOT: join(repoRoot, 'python/prompt-optimization/src'),
  DSH_PROMPT_OPTIMIZER_DATABASE_PATH: join(state, 'prompt-optimizer.sqlite'),
  DSH_PROMPT_OPTIMIZER_GLM_LEDGER_PATH: join(state, 'prompt-optimizer-glm-oss.sqlite'),
  DSH_PROMPT_OPTIMIZER_ARTIFACT_ROOT: join(state, 'artifacts'),
  DSH_PROMPT_OPTIMIZER_SEED_FILE: join(repoRoot, 'examples/prompt-optimizer/study.seed.json'),
}

console.log('Prompt Optimizer Web: http://127.0.0.1:3082')
console.log(`Prompt Optimizer state: ${state}`)
const child = spawn(process.execPath, [
  '--import',
  'tsx/esm',
  'apps/cli/src/bin.ts',
  'web',
  '--patch',
  'examples/prompt-optimizer/web.cordis.yml',
], { cwd: repoRoot, env, stdio: 'inherit' })

for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => { child.kill(signal) })
}
child.on('error', (error) => {
  console.error(`Prompt Optimizer Web failed to start: ${error.message}`)
  process.exitCode = 1
})
child.on('exit', (code, signal) => {
  process.exit(signal === null ? code ?? 1 : 1)
})
