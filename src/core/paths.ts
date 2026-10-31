// Paths as the user and the AI see them. Pure functions of the workspace folders, so the app
// (zustand) and the extension (workspace folders) share them.
import type { WorkspaceFolder } from './types'

export const basename = (p: string): string => p.split('/').pop() || p
export const dirname = (p: string): string => p.slice(0, p.lastIndexOf('/')) || '/'

// Two folders called "app" would give the same path prefix: number the second one.
export function uniqueNames(folders: WorkspaceFolder[]): WorkspaceFolder[] {
  const seen = new Set<string>()
  return folders.map((f) => {
    let name = f.name
    for (let i = 2; seen.has(name); i++) name = `${f.name}-${i}`
    seen.add(name)
    return { ...f, name }
  })
}

// The workspace folder that contains `path` (the deepest, if folders are nested).
export function folderOf(folders: WorkspaceFolder[], path: string): WorkspaceFolder | null {
  let best: WorkspaceFolder | null = null
  for (const f of folders) if ((path === f.path || path.startsWith(f.path + '/')) && (!best || f.path.length > best.path.length)) best = f
  return best
}

// Relative to the folder, prefixed with the folder's name when the workspace has several ("ios/Sources/App.swift").
export function rel(folders: WorkspaceFolder[], path: string): string {
  const f = folderOf(folders, path)
  if (!f || path === f.path) return path
  const r = path.slice(f.path.length + 1)
  return folders.length > 1 ? `${f.name}/${r}` : r
}

export function resolvePath(folders: WorkspaceFolder[], p: string): string {
  if (p.startsWith('/')) return p
  p = p.replace(/^\.\//, '')
  if (folders.length > 1) {
    const f = folders.find((f) => p === f.name || p.startsWith(f.name + '/'))
    if (f) return p === f.name ? f.path : f.path + '/' + p.slice(f.name.length + 1)
  }
  return (folders[0] ? folders[0].path + '/' : '') + p
}
