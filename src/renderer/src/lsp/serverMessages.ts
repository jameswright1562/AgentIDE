// What a language server tells us unprompted: live errors (diagnostics), messages to show,
// and edits it asks us to apply.
import { monaco } from '../monaco'
import { get, set, toast, type Problem } from '../store'
import { uri as fileUri } from '../editor/workspace'
import type { ServerDef } from './client'
import { pathOf, toRange } from './convert'

export const rawDiagnostics = new Map<string, any[]>() // uri -> LSP diagnostics, for quick fixes

export function onServerMessage(def: ServerDef, method: string, params: any): void {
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
