import { promises as fsp, watch, FSWatcher, existsSync } from 'fs'
import { join, basename, dirname, resolve } from 'path'
import { homedir } from 'os'
import { shell, type WebContents } from 'electron'
import type { FileEntry } from '../shared/types'
import { IGNORED_DIRS, HIDDEN } from '../core/files'

export { listAllFiles, search } from '../core/files'

export async function readDir(dir: string): Promise<FileEntry[]> {
  const items = await fsp.readdir(dir, { withFileTypes: true })
  return items
    .filter((d) => !HIDDEN.has(d.name) && d.name !== '.git')
    .map((d) => ({ name: d.name, path: join(dir, d.name), isDir: d.isDirectory() }))
    .sort((a, b) => (a.isDir === b.isDir ? a.name.localeCompare(b.name, undefined, { numeric: true }) : a.isDir ? -1 : 1))
}

export const readFile = (p: string) => fsp.readFile(p, 'utf8')
export const writeFile = (p: string, content: string) => fsp.writeFile(p, content, 'utf8')
export const exists = (p: string) => existsSync(p)

export async function createFile(p: string, content = ''): Promise<void> {
  await fsp.mkdir(join(p, '..'), { recursive: true })
  if (existsSync(p)) throw new Error(`${basename(p)} already exists`)
  await fsp.writeFile(p, content, 'utf8')
}

export const createDir = (p: string) => fsp.mkdir(p, { recursive: true }).then(() => undefined)
export const rename = (from: string, to: string) => fsp.rename(from, to)
// Moves to the macOS Bin (recoverable), never a permanent delete.
export const trash = (p: string) => shell.trashItem(p)

let watchers: FSWatcher[] = []
// Watches every folder of the workspace; changes arrive in batches as 'fs:changed'.
export function watchFolders(roots: string[], wc: WebContents): void {
  watchers.forEach((w) => w.close())
  watchers = []
  let timer: NodeJS.Timeout | null = null
  const changed = new Set<string>()
  for (const root of roots) {
    try {
      watchers.push(
        watch(root, { recursive: true }, (_ev, name) => {
          if (!name) return
          const first = name.split(/[\\/]/)[0]
          if (IGNORED_DIRS.has(first)) return
          changed.add(join(root, name))
          if (timer) clearTimeout(timer)
          timer = setTimeout(() => {
            if (!wc.isDestroyed()) wc.send('fs:changed', [...changed])
            changed.clear()
          }, 250)
        })
      )
    } catch (e) {
      console.error('watch failed', root, e)
    }
  }
}

// VS Code's .code-workspace format: JSON with comments, folders relative to the file.
export async function readWorkspaceFile(file: string): Promise<{ path: string; name: string }[]> {
  const json = JSON.parse(stripJsonComments(await fsp.readFile(file, 'utf8')))
  const base = dirname(file)
  const folders: { path: string; name: string }[] = []
  for (const f of json.folders || []) {
    if (typeof f?.path !== 'string') continue // uri-based (remote) folders aren't supported
    const p = resolve(base, f.path.replace(/^~(?=\/)/, homedir()))
    if (existsSync(p) && !folders.some((x) => x.path === p)) folders.push({ path: p, name: f.name || basename(p) })
  }
  return folders
}

function stripJsonComments(text: string): string {
  let out = ''
  for (let i = 0; i < text.length; i++) {
    const c = text[i]
    if (c === '"') {
      const start = i
      for (i++; i < text.length && text[i] !== '"'; i++) if (text[i] === '\\') i++
      out += text.slice(start, i + 1)
    } else if (c === '/' && text[i + 1] === '/') {
      while (i < text.length && text[i] !== '\n') i++
      out += '\n'
    } else if (c === '/' && text[i + 1] === '*') {
      i = text.indexOf('*/', i + 2)
      if (i < 0) break
      i++
    } else out += c
  }
  return out.replace(/,(\s*[}\]])/g, '$1')
}
