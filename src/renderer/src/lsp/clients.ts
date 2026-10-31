// The running language-server clients: which server handles a file, one client per language
// per workspace folder, started on demand and stopped when the folder or setting changes.
import { monaco } from '../monaco'
import { get, set, folderOf } from '../store'
import { isGenerated } from '../editor/workspace'
import { LspClient } from './client'
import { openParams } from './convert'
import { onServerMessage, rawDiagnostics } from './serverMessages'
import { SERVERS } from './servers'

// One server per language per workspace folder, so each repo's own build setup applies
// (sourcekit-lsp reads buildServer.json / Package.swift from the folder it starts in).
export const clients = new Map<string, LspClient>() // "<server id>|<folder>" -> client

export const serverFor = (languageId: string) => SERVERS.find((d) => d.languages.includes(languageId))
export const enabled = () => get().settings?.editor.languageServers !== false
// generated interface files are read-only references; the server doesn't need to track them
export const handled = (m: monaco.editor.ITextModel) => m.uri.scheme === 'file' && !isGenerated(m.uri.fsPath) && !!serverFor(m.getLanguageId())

const rootFor = (model: monaco.editor.ITextModel) => folderOf(model.uri.fsPath)?.path ?? get().root ?? model.uri.fsPath.replace(/\/[^/]*$/, '')
export const keyFor = (model: monaco.editor.ITextModel) => `${serverFor(model.getLanguageId())?.id}|${rootFor(model)}`
// the running client for this file, without starting one
export const existing = (model: monaco.editor.ITextModel) => clients.get(keyFor(model))

export function clientFor(model: monaco.editor.ITextModel): LspClient | null {
  if (!enabled() || !handled(model)) return null
  const def = serverFor(model.getLanguageId())!
  const key = keyFor(model)
  let c = clients.get(key)
  if (c) return c
  const root = rootFor(model)
  c = new LspClient(def, root, (method, params) => onServerMessage(def, method, params), () => openAll(key))
  clients.set(key, c)
  c.start().catch(() => {})
  return c
}

function openAll(key: string): void {
  const c = clients.get(key)
  if (!c) return
  for (const m of monaco.editor.getModels()) {
    if (handled(m) && keyFor(m) === key) {
      c.notify('textDocument/didOpen', openParams(m))
    }
  }
}

// Stop servers (e.g. when a different folder opens); they restart when a matching file is opened.
export async function restartLanguageServers(): Promise<void> {
  const all = [...clients.values()]
  clients.clear()
  rawDiagnostics.clear()
  set({ liveProblems: {} })
  for (const m of monaco.editor.getModels()) monaco.editor.setModelMarkers(m, 'lsp', [])
  await Promise.all(all.map((c) => c.dispose()))
  if (!enabled()) return set({ lsp: {} })
  for (const m of monaco.editor.getModels()) if (handled(m)) clientFor(m)
}
