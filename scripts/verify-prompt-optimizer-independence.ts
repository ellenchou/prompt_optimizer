/** Fail when the standalone Prompt Optimization slice links to its reference repository. */

import { lstatSync, readFileSync, readdirSync, readlinkSync } from 'node:fs'
import { extname, join, relative, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'

const root = resolve(fileURLToPath(new URL('..', import.meta.url)))
const capabilityRoots = [
  'packages/prompt-optimization',
  'python/prompt-optimization',
  'examples/prompt-optimizer',
] as const
const referenceRepositoryToken = ['self', 'evolve', 'prompt', 'graph', 'agent'].join('_')
const textExtensions = new Set([
  '', '.json', '.md', '.py', '.toml', '.ts', '.yaml', '.yml',
])
const violations: string[] = []

function filesBelow(directory: string): string[] {
  return readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const path = join(directory, entry.name)
    if (entry.isDirectory()) {
      if (entry.name === '__pycache__' || entry.name === 'lib' || entry.name === 'node_modules') return []
      return filesBelow(path)
    }
    return [path]
  })
}

for (const capabilityRoot of capabilityRoots) {
  const absoluteRoot = resolve(root, capabilityRoot)
  for (const path of filesBelow(absoluteRoot)) {
    const label = `${capabilityRoot}/${relative(absoluteRoot, path).replaceAll('\\', '/')}`
    const stat = lstatSync(path)
    if (stat.isSymbolicLink()) {
      violations.push(`${label}: symbolic links are forbidden (${readlinkSync(path)})`)
      continue
    }
    if (!textExtensions.has(extname(path))) continue
    if (readFileSync(path, 'utf8').includes(referenceRepositoryToken)) {
      violations.push(`${label}: references the external source repository at runtime`)
    }
  }
}

if (violations.length > 0) {
  console.error('verify-prompt-optimizer-independence: standalone boundary violations:')
  for (const violation of violations) console.error(`- ${violation}`)
  process.exitCode = 1
} else {
  console.log('verify-prompt-optimizer-independence: standalone Prompt Optimization roots passed.')
}
