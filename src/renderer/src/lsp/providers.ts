// Registers Monaco's language providers (completion, hover, go to definition, signature help,
// inlay hints, formatting, quick fixes) and answers each one from the language server.
import { monaco } from '../monaco'
import { get } from '../store'
import { ensureModel, isGenerated, uri as fileUri } from '../editor/workspace'
import { clients, clientFor, keyFor, serverFor } from './clients'
import { fromRange, markdown, pathOf, toPos, toRange, toUri } from './convert'
import { rawDiagnostics } from './serverMessages'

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

export function registerProviders(language: string): void {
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
