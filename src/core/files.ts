// Finding and searching files in a workspace folder: plain Node, shared by the app's main process and
// the VS Code extension (which has its own file watching and doesn't need Electron's trash).
import { promises as fsp } from 'fs'
import { join, relative } from 'path'
import type { SearchHit } from '../shared/types'

export const IGNORED_DIRS = new Set(['.git', 'node_modules', '.build', 'DerivedData', '.swiftpm', 'dist', 'out', '.next', '__pycache__', '.venv', 'Pods', 'release', 'Derived', '.terraform', 'SourcePackages'])
export const HIDDEN = new Set(['.DS_Store'])

export async function listAllFiles(root: string, limit = 8000): Promise<string[]> {
  const out: string[] = []
  async function walk(dir: string) {
    if (out.length >= limit) return
    let items
    try {
      items = await fsp.readdir(dir, { withFileTypes: true })
    } catch {
      return
    }
    for (const d of items) {
      if (out.length >= limit) return
      if (HIDDEN.has(d.name)) continue
      const p = join(dir, d.name)
      if (d.isDirectory()) {
        if (!IGNORED_DIRS.has(d.name)) await walk(p)
      } else out.push(relative(root, p))
    }
  }
  await walk(root)
  return out.sort()
}

export async function search(root: string, query: string, opts: { regex?: boolean; caseSensitive?: boolean }): Promise<SearchHit[]> {
  if (!query) return []
  const files = await listAllFiles(root, 5000)
  const flags = opts.caseSensitive ? 'g' : 'gi'
  const re = opts.regex ? new RegExp(query, flags) : new RegExp(query.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), flags)
  const hits: SearchHit[] = []
  for (const rel of files) {
    const p = join(root, rel)
    let text: string
    try {
      const st = await fsp.stat(p)
      if (st.size > 1_000_000) continue
      text = await fsp.readFile(p, 'utf8')
    } catch {
      continue
    }
    if (text.includes('\u0000')) continue // binary
    const lines = text.split('\n')
    for (let i = 0; i < lines.length; i++) {
      re.lastIndex = 0
      if (re.test(lines[i])) {
        hits.push({ path: p, line: i + 1, text: lines[i].slice(0, 300) })
        if (hits.length >= 2000) return hits
      }
    }
  }
  return hits
}
