// Connects language servers to the editor: keeps open files in sync and plugs the server's
// answers into Monaco (completion, hover, go to definition, signature help, live errors,
// inlay type hints, quick fixes, formatting). Swift uses sourcekit-lsp; TypeScript and
// JavaScript use typescript-language-server.
// The pieces: servers.ts (which servers), clients.ts (running clients), serverMessages.ts (errors the
// server pushes), providers.ts (Monaco providers), convert.ts (Monaco <-> LSP conversions). This file
// keeps open files in sync and wires it all up.
import { monaco, builtInTypeScriptStarted, setBuiltInTypeScript } from '../monaco'
import { get, set, toast, useStore } from '../store'
import { onFolderOpened, onSaved, openFile, uri as fileUri } from '../editor/workspace'
import { clientFor, enabled, existing, handled, restartLanguageServers } from './clients'
import { openParams, toUri } from './convert'
import { registerProviders } from './providers'
import { rawDiagnostics } from './serverMessages'
import { SERVERS } from './servers'

// ---- keep the server's copy of each open file up to date

function track(model: monaco.editor.ITextModel): void {
  if (!handled(model)) return
  // Listeners look the client up each time, so they keep working across server restarts.
  const sub = model.onDidChangeContent(() => {
    existing(model)?.notify('textDocument/didChange', { textDocument: { uri: toUri(model), version: model.getVersionId() }, contentChanges: [{ text: model.getValue() }] })
  })
  model.onWillDispose(() => {
    sub.dispose()
    existing(model)?.notify('textDocument/didClose', { textDocument: { uri: toUri(model) } })
    rawDiagnostics.delete(toUri(model))
    const live = { ...get().liveProblems }
    delete live[model.uri.fsPath]
    set({ liveProblems: live })
  })
  const c = clientFor(model)
  // still starting? then openAll() sends this file once the server is ready
  if (c?.isReady) c.notify('textDocument/didOpen', openParams(model))
}

// ---- Monaco's own TypeScript help

// It checks one file at a time with no idea about the project, so next to the server it would add wrong
// errors and duplicate answers. Monaco only reads this when the first .ts/.js file opens, so a change
// while the app is running needs a restart (diagnostics switch at once). Runs on every store change, which
// is before any file opens at launch: the settings arrive first.
let builtIn: boolean | null = null
function syncBuiltInTypeScript(): void {
  const on = !enabled()
  if (on === builtIn) return
  const first = builtIn === null
  builtIn = on
  setBuiltInTypeScript(on)
  if (!first && builtInTypeScriptStarted()) toast('Restart AgentIDE to finish switching the TypeScript help.')
}
syncBuiltInTypeScript()
useStore.subscribe(syncBuiltInTypeScript)

// ---- start-up

let installed = false
export function installLanguageServers(): void {
  if (installed) return
  installed = true
  for (const def of SERVERS) for (const lang of def.languages) registerProviders(lang)
  monaco.editor.onDidCreateModel((m) => track(m))
  for (const m of monaco.editor.getModels()) track(m)
  onFolderOpened(() => restartLanguageServers())
  // turning the setting on or off
  let was = enabled()
  useStore.subscribe(() => {
    const now = enabled()
    if (now !== was) {
      was = now
      restartLanguageServers()
    }
  })
  onSaved((path) => {
    const m = monaco.editor.getModel(fileUri(path))
    if (m && handled(m)) existing(m)?.notify('textDocument/didSave', { textDocument: { uri: toUri(m) } })
  })
  // Cmd+click / F12 into another file: open it as a tab
  monaco.editor.registerEditorOpener({
    openCodeEditor(_source, resource, selectionOrPosition) {
      const line = selectionOrPosition && 'startLineNumber' in selectionOrPosition ? selectionOrPosition.startLineNumber : selectionOrPosition?.lineNumber
      openFile(resource.fsPath, { line })
      return true
    }
  })
}

export { restartLanguageServers, SERVERS }
