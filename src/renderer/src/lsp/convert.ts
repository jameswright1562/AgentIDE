// Conversions between Monaco and the language server protocol: document uris and language ids,
// 0-based vs 1-based positions and ranges, and markdown content.
import { monaco } from '../monaco'

export const toUri = (m: monaco.editor.ITextModel) => m.uri.toString()
// Monaco has one id for .ts and .tsx (and for .js and .jsx); the server needs to know which has JSX in it
const REACT: Record<string, string> = { tsx: 'typescriptreact', jsx: 'javascriptreact' }
const lspLanguage = (m: monaco.editor.ITextModel) => REACT[m.uri.path.split('.').pop()!] ?? m.getLanguageId()
export const openParams = (m: monaco.editor.ITextModel) => ({ textDocument: { uri: toUri(m), languageId: lspLanguage(m), version: m.getVersionId(), text: m.getValue() } })
export const pathOf = (u: string) => monaco.Uri.parse(u).fsPath

// ---- conversions between LSP (0-based) and Monaco (1-based) positions

export const toPos = (p: monaco.IPosition) => ({ line: p.lineNumber - 1, character: p.column - 1 })
export const toRange = (r: any): monaco.IRange => ({ startLineNumber: r.start.line + 1, startColumn: r.start.character + 1, endLineNumber: r.end.line + 1, endColumn: r.end.character + 1 })
export const fromRange = (r: monaco.IRange) => ({ start: { line: r.startLineNumber - 1, character: r.startColumn - 1 }, end: { line: r.endLineNumber - 1, character: r.endColumn - 1 } })
export const markdown = (c: any): monaco.IMarkdownString | undefined => {
  if (!c) return undefined
  if (typeof c === 'string') return { value: c }
  if (c.kind === 'markdown' || c.kind === 'plaintext') return { value: c.kind === 'plaintext' ? c.value.replace(/[\\`*_{}[\]()#+\-.!]/g, '\\$&') : c.value }
  if (c.language) return { value: '```' + c.language + '\n' + c.value + '\n```' }
  return undefined
}
