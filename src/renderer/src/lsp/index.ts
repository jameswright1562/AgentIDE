// Connects language servers to the editor: keeps open files in sync and plugs the server's
// answers into Monaco (completion, hover, go to definition, signature help, live errors,
// inlay type hints, quick fixes, formatting). Swift uses sourcekit-lsp; TypeScript and
// JavaScript use typescript-language-server.
import { monaco, builtInTypeScriptStarted, setBuiltInTypeScript } from '../monaco'
import { get, set, toast, useStore, folderOf, type Problem } from '../store'
import { ensureModel, isGenerated, onFolderOpened, onSaved, openFile, uri as fileUri } from '../editor/workspace'
import { LspClient, type ServerDef } from './client'

// Inferred types and argument names shown as faint labels (the "Show inferred types" setting hides them).
const TS_PREFERENCES = {
  includeInlayParameterNameHints: 'literals',
  includeInlayFunctionParameterTypeHints: true,
  includeInlayVariableTypeHints: true,
  includeInlayPropertyDeclarationTypeHints: true,
  includeInlayFunctionLikeReturnTypeHints: true,
  includeInlayEnumMemberValueHints: true
}

// The server uses the TypeScript in the folder's own node_modules when there is one (VS Code calls this the
// "workspace version"), so errors match what the project builds with; otherwise our own copy. "typescript-js" is
// TypeScript 6 under another name: TypeScript 7 is native code and has no tsserver for the server to talk to.
async function typeScriptOptions() {
  return {
    hostInfo: 'AgentIDE',
    tsserver: { fallbackPath: (await window.api.lspBundled('typescript-js/lib/tsserver.js')) ?? undefined },
    disableAutomaticTypingAcquisition: true, // otherwise it downloads @types packages in the background
    preferences: TS_PREFERENCES
  }
}

const SERVERS: ServerDef[] = [
  { id: 'swift', name: 'Swift', languages: ['swift'], command: 'xcrun', args: ['sourcekit-lsp'] },
  {
    id: 'typescript',
    name: 'TypeScript',
    languages: ['typescript', 'javascript'],
    command: 'typescript-language-server/lib/cli.mjs',
    args: ['--stdio'],
    electronNode: true,
    initializationOptions: typeScriptOptions,
    completionTriggers: ['.', '"', "'", '/', '@', '<'],
    signatureTriggers: ['(', ',', '<']
  }
]

// One server per language per workspace folder, so each repo's own build setup applies
// (sourcekit-lsp reads buildServer.json / Package.swift from the folder it starts in).
const clients = new Map<string, LspClient>() // "<server id>|<folder>" -> client
const rawDiagnostics = new Map<string, any[]>() // uri -> LSP diagnostics, for quick fixes

const toUri = (m: monaco.editor.ITextModel) => m.uri.toString()
// Monaco has one id for .ts and .tsx (and for .js and .jsx); the server needs to know which has JSX in it
const REACT: Record<string, string> = { tsx: 'typescriptreact', jsx: 'javascriptreact' }
const lspLanguage = (m: monaco.editor.ITextModel) => REACT[m.uri.path.split('.').pop()!] ?? m.getLanguageId()
const openParams = (m: monaco.editor.ITextModel) => ({ textDocument: { uri: toUri(m), languageId: lspLanguage(m), version: m.getVersionId(), text: m.getValue() } })
const pathOf = (u: string) => monaco.Uri.parse(u).fsPath
const serverFor = (languageId: string) => SERVERS.find((d) => d.languages.includes(languageId))
const enabled = () => get().settings?.editor.languageServers !== false
// generated interface files are read-only references; the server doesn't need to track them
const handled = (m: monaco.editor.ITextModel) => m.uri.scheme === 'file' && !isGenerated(m.uri.fsPath) && !!serverFor(m.getLanguageId())

const generated = new Map<string, string>() // file name -> first path we opened
function generatedCopy(path: string): string {
  if (!isGenerated(path)) return path
  const name = path.split('/').pop()!
  if (!generated.has(name)) {
    const open = monaco.editor.getModels().find((m) => isGenerated(m.uri.fsPath) && m.uri.fsPath.endsWith('/' + name))
    generated.set(name, open ? open.uri.fsPath : path)
  }
  return generated.get(name)!
}

// ---- conversions between LSP (0-based) and Monaco (1-based) positions

const toPos = (p: monaco.IPosition) => ({ line: p.lineNumber - 1, character: p.column - 1 })
const toRange = (r: any): monaco.IRange => ({ startLineNumber: r.start.line + 1, startColumn: r.start.character + 1, endLineNumber: r.end.line + 1, endColumn: r.end.character + 1 })
const fromRange = (r: monaco.IRange) => ({ start: { line: r.startLineNumber - 1, character: r.startColumn - 1 }, end: { line: r.endLineNumber - 1, character: r.endColumn - 1 } })
const markdown = (c: any): monaco.IMarkdownString | undefined => {
  if (!c) return undefined
  if (typeof c === 'string') return { value: c }
  if (c.kind === 'markdown' || c.kind === 'plaintext') return { value: c.kind === 'plaintext' ? c.value.replace(/[\\`*_{}[\]()#+\-.!]/g, '\\$&') : c.value }
  if (c.language) return { value: '```' + c.language + '\n' + c.value + '\n```' }
  return undefined
}

const MAX_COMPLETIONS = 400
// Are the letters of `typed` in `name`, in order? (How Monaco's fuzzy matching decides if a name could match.)
function isSubsequence(typed: string, name: string): boolean {
  let i = 0
  for (const ch of name) if (ch === typed[i] && ++i === typed.length) return true
  return typed.length === 0
}

const K = monaco.languages.CompletionItemKind
// LSP CompletionItemKind (1-based) -> Monaco
const KINDS = [K.Text, K.Text, K.Method, K.Function, K.Constructor, K.Field, K.Variable, K.Class, K.Interface, K.Module, K.Property, K.Unit, K.Value, K.Enum, K.Keyword, K.Snippet, K.Color, K.File, K.Reference, K.Folder, K.EnumMember, K.Constant, K.Struct, K.Event, K.Operator, K.TypeParameter]

// ---- clients

const rootFor = (model: monaco.editor.ITextModel) => folderOf(model.uri.fsPath)?.path ?? get().root ?? model.uri.fsPath.replace(/\/[^/]*$/, '')
const keyFor = (model: monaco.editor.ITextModel) => `${serverFor(model.getLanguageId())?.id}|${rootFor(model)}`
// the running client for this file, without starting one
const existing = (model: monaco.editor.ITextModel) => clients.get(keyFor(model))

function clientFor(model: monaco.editor.ITextModel): LspClient | null {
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

function onServerMessage(def: ServerDef, method: string, params: any): void {
  if (method === 'textDocument/publishDiagnostics') return showDiagnostics(def, params.uri, params.diagnostics || [])
  if (method === 'window/showMessage' && params?.type === 1) toast(params.message)
  if (method === 'workspace/applyEdit') applyWorkspaceEdit(params.edit)
}

function showDiagnostics(def: ServerDef, u: string, diags: any[]): void {
  rawDiagnostics.set(u, diags)
  const path = pathOf(u)
  const model = monaco.editor.getModel(fileUri(path))
  const sev = (s?: number) => (s === 1 || !s ? monaco.MarkerSeverity.Error : s === 2 ? monaco.MarkerSeverity.Warning : s === 3 ? monaco.MarkerSeverity.Info : monaco.MarkerSeverity.Hint)
  // LSP tags: 1 = unused code (shown faded), 2 = deprecated (struck through)
  const tags = (d: any) => (d.tags || []).map((t: number) => (t === 1 ? monaco.MarkerTag.Unnecessary : monaco.MarkerTag.Deprecated))
  if (model) {
    monaco.editor.setModelMarkers(
      model,
      'lsp',
      diags.map((d) => ({ ...toRange(d.range), message: d.message, severity: sev(d.severity), tags: tags(d), source: d.source || def.name, code: d.code ? String(d.code) : undefined }))
    )
    monaco.editor.setModelMarkers(model, 'run', []) // live errors replace the ones from the last run
  }
  // Hints (e.g. "declared but never used") are only faint marks in the editor, not entries in Problems.
  const problems: Problem[] = diags
    .filter((d) => d.severity !== 4)
    .map((d) => ({
      path,
      line: d.range.start.line + 1,
      col: d.range.start.character + 1,
      severity: d.severity === 2 ? 'warning' : d.severity === 3 ? 'info' : 'error',
      message: d.message,
      source: def.name
    }))
  // an empty list still means "checked, no errors", which hides stale errors from the last run
  set({ liveProblems: { ...get().liveProblems, [path]: problems } })
}

function applyWorkspaceEdit(edit: any): void {
  const byUri: Record<string, any[]> = { ...(edit?.changes || {}) }
  for (const dc of edit?.documentChanges || []) if (dc.textDocument) byUri[dc.textDocument.uri] = [...(byUri[dc.textDocument.uri] || []), ...dc.edits]
  for (const [u, edits] of Object.entries(byUri)) {
    const model = monaco.editor.getModel(fileUri(pathOf(u)))
    model?.pushEditOperations([], edits.map((e: any) => ({ range: toRange(e.range), text: e.newText })), () => null)
  }
}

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

// ---- Monaco providers

function registerProviders(language: string): void {
  const L = monaco.languages
  const lsp = (model: monaco.editor.ITextModel) => clientFor(model)
  const def = serverFor(language)!

  L.registerCompletionItemProvider(language, {
    triggerCharacters: def.completionTriggers ?? ['.', ':', '(', '\\', '@', '#'],
    async provideCompletionItems(model, position, context, token) {
      const c = lsp(model)
      if (!c) return { suggestions: [] }
      const res = await c.ask(
        'textDocument/completion',
        { textDocument: { uri: toUri(model) }, position: toPos(position), context: { triggerKind: context.triggerKind === 1 ? 2 : 1, triggerCharacter: context.triggerCharacter } },
        token
      )
      if (!res) return { suggestions: [] }
      let items: any[] = Array.isArray(res) ? res : res.items || []
      const word = model.getWordUntilPosition(position)
      const fallback = new monaco.Range(position.lineNumber, word.startColumn, position.lineNumber, position.column)
      // Everything in scope can be thousands of names (TypeScript lists every global and auto-import), more
      // than Monaco copes with. Keep the ones that still match what's typed; ask again as the word grows.
      const cut = items.length > MAX_COMPLETIONS
      if (cut) {
        const typed = word.word.slice(0, position.column - word.startColumn).toLowerCase()
        if (typed) items = items.filter((it) => isSubsequence(typed, (it.filterText ?? it.label).toLowerCase()))
      }
      return {
        incomplete: cut || (!Array.isArray(res) && !!res.isIncomplete),
        suggestions: items.slice(0, MAX_COMPLETIONS).map((it) => {
          const te = it.textEdit
          const range = te ? (te.range ? toRange(te.range) : { insert: toRange(te.insert), replace: toRange(te.replace) }) : fallback
          return {
            label: it.labelDetails?.detail || it.labelDetails?.description ? { label: it.label, detail: it.labelDetails.detail, description: it.labelDetails.description } : it.label,
            kind: KINDS[it.kind] ?? K.Text,
            detail: it.detail,
            documentation: markdown(it.documentation),
            insertText: te?.newText ?? it.insertText ?? it.label,
            insertTextRules: it.insertTextFormat === 2 ? L.CompletionItemInsertTextRule.InsertAsSnippet : undefined,
            range,
            sortText: it.sortText,
            filterText: it.filterText,
            preselect: it.preselect,
            additionalTextEdits: it.additionalTextEdits?.map((e: any) => ({ range: toRange(e.range), text: e.newText })),
            _lsp: it,
            _server: keyFor(model)
          } as monaco.languages.CompletionItem
        })
      }
    },
    async resolveCompletionItem(item, token) {
      const raw = (item as any)._lsp
      const c = clients.get((item as any)._server)
      if (!raw || !c?.capabilities.completionProvider?.resolveProvider || item.documentation) return item
      const r = await c.ask('completionItem/resolve', raw, token)
      if (!r) return item
      // some servers (TypeScript's) only work out the edits that add an import once an item is picked
      const extra = r.additionalTextEdits?.map((e: any) => ({ range: toRange(e.range), text: e.newText }))
      return { ...item, documentation: markdown(r.documentation) ?? item.documentation, detail: r.detail ?? item.detail, additionalTextEdits: extra ?? item.additionalTextEdits }
    }
  })

  L.registerHoverProvider(language, {
    async provideHover(model, position, token) {
      const r = await lsp(model)?.ask('textDocument/hover', { textDocument: { uri: toUri(model) }, position: toPos(position) }, token)
      if (!r?.contents) return null
      const parts = (Array.isArray(r.contents) ? r.contents : [r.contents]).map(markdown).filter(Boolean) as monaco.IMarkdownString[]
      return parts.length ? { contents: parts, range: r.range ? toRange(r.range) : undefined } : null
    }
  })

  L.registerDefinitionProvider(language, {
    async provideDefinition(model, position, token) {
      const r = await lsp(model)?.ask('textDocument/definition', { textDocument: { uri: toUri(model) }, position: toPos(position) }, token)
      if (!r) return null
      const list: any[] = Array.isArray(r) ? r : [r]
      const out: monaco.languages.Location[] = []
      for (const l of list) {
        const u = l.targetUri ?? l.uri
        const range = l.targetSelectionRange ?? l.range
        if (!u || !range) continue
        // sourcekit-lsp writes a fresh copy of e.g. Swift.Misc.swiftinterface on every request: reuse the first
        const path = generatedCopy(pathOf(u))
        // Monaco can only jump to files it has loaded, so load the target first
        try {
          await ensureModel(path)
        } catch {
          continue
        }
        out.push({ uri: fileUri(path), range: toRange(range) })
      }
      return out
    }
  })

  L.registerSignatureHelpProvider(language, {
    signatureHelpTriggerCharacters: def.signatureTriggers ?? ['(', ','],
    signatureHelpRetriggerCharacters: [')'],
    async provideSignatureHelp(model, position, token) {
      const r = await lsp(model)?.ask('textDocument/signatureHelp', { textDocument: { uri: toUri(model) }, position: toPos(position) }, token)
      if (!r?.signatures?.length) return null
      return {
        value: {
          activeSignature: r.activeSignature ?? 0,
          activeParameter: r.activeParameter ?? r.signatures[r.activeSignature ?? 0]?.activeParameter ?? 0,
          signatures: r.signatures.map((s: any) => ({
            label: s.label,
            documentation: markdown(s.documentation),
            parameters: (s.parameters || []).map((p: any) => ({ label: p.label, documentation: markdown(p.documentation) }))
          }))
        },
        dispose() {}
      }
    }
  })

  L.registerInlayHintsProvider(language, {
    async provideInlayHints(model, range, token) {
      if (get().settings?.editor.inlayHints === false) return { hints: [], dispose() {} }
      const r = await lsp(model)?.ask('textDocument/inlayHint', { textDocument: { uri: toUri(model) }, range: fromRange(range) }, token)
      const hints = (r || []).map((h: any) => ({
        label: typeof h.label === 'string' ? h.label : h.label.map((p: any) => p.value).join(''),
        position: { lineNumber: h.position.line + 1, column: h.position.character + 1 },
        kind: h.kind === 2 ? L.InlayHintKind.Parameter : L.InlayHintKind.Type,
        paddingLeft: h.paddingLeft,
        paddingRight: h.paddingRight
      }))
      return { hints, dispose() {} }
    }
  })

  L.registerDocumentFormattingEditProvider(language, {
    async provideDocumentFormattingEdits(model, options, token) {
      const r = await lsp(model)?.ask('textDocument/formatting', { textDocument: { uri: toUri(model) }, options: { tabSize: options.tabSize, insertSpaces: options.insertSpaces } }, token)
      return (r || []).map((e: any) => ({ range: toRange(e.range), text: e.newText }))
    }
  })

  L.registerCodeActionProvider(language, {
    async provideCodeActions(model, range, _context, token) {
      const c = lsp(model)
      if (!c) return { actions: [], dispose() {} }
      const overlaps = (d: any) => d.range.start.line + 1 <= range.endLineNumber && d.range.end.line + 1 >= range.startLineNumber
      const diagnostics = (rawDiagnostics.get(toUri(model)) || []).filter(overlaps)
      const r = await c.ask('textDocument/codeAction', { textDocument: { uri: toUri(model) }, range: fromRange(range), context: { diagnostics } }, token)
      const actions: monaco.languages.CodeAction[] = []
      for (const a of r || []) {
        if (!a.edit) continue // plain commands aren't supported yet
        const edits: monaco.languages.IWorkspaceTextEdit[] = []
        const byUri: Record<string, any[]> = { ...(a.edit.changes || {}) }
        for (const dc of a.edit.documentChanges || []) if (dc.textDocument) byUri[dc.textDocument.uri] = [...(byUri[dc.textDocument.uri] || []), ...dc.edits]
        for (const [u, list] of Object.entries(byUri))
          for (const e of list) edits.push({ resource: fileUri(pathOf(u)), textEdit: { range: toRange(e.range), text: e.newText }, versionId: undefined })
        actions.push({ title: a.title, kind: a.kind || 'quickfix', isPreferred: a.isPreferred, edit: { edits } })
      }
      return { actions, dispose() {} }
    }
  })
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

export { SERVERS }
