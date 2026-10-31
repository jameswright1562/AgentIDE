// Draws tutor notes into the editor: a highlighted line range, a gutter marker,
// and an inline card (a Monaco view zone) directly under the code to change.
import { createElement } from 'react'
import { createRoot, type Root } from 'react-dom/client'
import { monaco } from '../monaco'
import { get, set, type Annotation } from '../store'
import * as core from '../../../core/notes'
import { tutorStore } from '../host'
import { kindMeta } from '../../../core/notes'
import { getEditor, getModel, openFile } from './workspace'
import NoteCard from '../components/NoteCard'
import ErrorBoundary from '../components/ErrorBoundary'

interface Zone {
  zoneId: string
  node: HTMLElement
  root: Root
  key: string
  observer: ResizeObserver
}

const zones = new Map<string, Zone>()
// per model: annotation id -> decoration id
const decorations = new Map<string, Map<string, string>>()
const glyphs = new Map<string, string[]>() // per model: marker dots on each note's first line
let zoneModel: string | null = null

export { kindMeta } from '../../../core/notes'

export const addAnnotation = (a: Omit<Annotation, 'id' | 'status' | 'collapsed' | 'revealed' | 'createdAt'>): Annotation => core.addAnnotation(tutorStore, a)

export const updateAnnotation = (id: string, patch: Partial<Annotation>): void => core.updateAnnotation(tutorStore, id, patch)

// open notes you can see right now (a plan's notes only show on their own step)
export const openNotes = () => core.openNotes(tutorStore)

export async function goToNote(a: Annotation): Promise<void> {
  if (a.collapsed) updateAnnotation(a.id, { collapsed: false })
  await openFile(a.path, { line: a.startLine, endLine: a.endLine + 6 })
}

export function nextNote(fromId: string, dir: 1 | -1): void {
  const list = openNotes().sort((a, b) => (a.path === b.path ? a.startLine - b.startLine : a.path.localeCompare(b.path)))
  const i = list.findIndex((a) => a.id === fromId)
  const n = list[(i + dir + list.length) % list.length]
  if (n) goToNote(n)
}

export function applySuggestion(a: Annotation): void {
  const editor = getEditor()
  const model = getModel(a.path)
  if (!editor || !model || a.suggestion === undefined) return
  const end = Math.min(a.endLine, model.getLineCount())
  const range = new monaco.Range(a.startLine, 1, end, model.getLineMaxColumn(end))
  const text = core.suggestionText(a.suggestion, model.getLineContent(a.startLine))
  editor.pushUndoStop()
  editor.executeEdits('tutor', [{ range, text, forceMoveMarkers: true }])
  editor.pushUndoStop()
  updateAnnotation(a.id, { status: 'applied' })
}

const noteCard = (a: Annotation) => createElement(ErrorBoundary, { area: 'note', compact: true }, createElement(NoteCard, { note: a }))

function cardKey(a: Annotation): string {
  return [a.kind, a.title, a.message, a.suggestion, a.revealed, a.hintsShown ?? 0, openNotes().length].join('|')
}

function decorationFor(a: Annotation): monaco.editor.IModelDeltaDecoration {
  const meta = kindMeta[a.kind]
  const short = a.title || a.message.split('\n')[0]
  return {
    range: new monaco.Range(a.startLine, 1, a.endLine, Number.MAX_SAFE_INTEGER),
    options: {
      isWholeLine: true,
      className: `note-line note-line-${a.kind}`,
      overviewRuler: { color: meta.color, position: monaco.editor.OverviewRulerLane.Left },
      minimap: { color: meta.color, position: monaco.editor.MinimapPosition.Inline },
      stickiness: monaco.editor.TrackedRangeStickiness.NeverGrowsWhenTypingAtEdges,
      after: a.collapsed ? { content: `   ${meta.icon} ${short.slice(0, 80)}`, inlineClassName: `note-inline note-inline-${a.kind}` } : undefined
    }
  }
}

function removeZone(editor: monaco.editor.ICodeEditor, id: string): void {
  const z = zones.get(id)
  if (!z) return
  editor.changeViewZones((acc) => acc.removeZone(z.zoneId))
  z.observer.disconnect()
  // unmount after the current React render pass
  setTimeout(() => z.root.unmount())
  zones.delete(id)
}

// Bring editor decorations and cards in line with the store for the visible model.
export function syncAnnotations(): void {
  const editor = getEditor()
  const model = editor?.getModel()
  if (!editor) return
  const path = model?.uri.fsPath ?? null

  if (zoneModel !== path) {
    for (const id of [...zones.keys()]) removeZone(editor, id)
    zoneModel = path
  }
  if (!model || !path) return

  const visible = openNotes().filter((a) => a.path === path)
  const decoMap = decorations.get(path) || new Map<string, string>()
  decorations.set(path, decoMap)

  // decorations: just redo them all for this model (cheap)
  const oldIds = [...decoMap.values()]
  const newIds = model.deltaDecorations(oldIds, visible.map(decorationFor))
  decoMap.clear()
  visible.forEach((a, i) => decoMap.set(a.id, newIds[i]))
  glyphs.set(
    path,
    model.deltaDecorations(
      glyphs.get(path) || [],
      visible.map((a) => ({
        range: new monaco.Range(a.startLine, 1, a.startLine, 1),
        options: {
          glyphMarginClassName: `note-glyph note-glyph-${a.kind}`,
          glyphMarginHoverMessage: { value: `**${kindMeta[a.kind].label}:** ${a.title}\n\n_Click to ${a.collapsed ? 'expand' : 'collapse'}_` }
        }
      }))
    )
  )

  // view zones (cards)
  const wanted = new Set(visible.filter((a) => !a.collapsed).map((a) => a.id))
  for (const id of [...zones.keys()]) if (!wanted.has(id)) removeZone(editor, id)

  for (const a of visible) {
    if (a.collapsed) continue
    const key = cardKey(a)
    const existing = zones.get(a.id)
    if (existing && existing.key === key) continue
    if (existing) {
      existing.key = key
      existing.root.render(noteCard(a))
      continue
    }
    // Monaco sizes `node`; the inner wrapper sizes to the card so we can measure it.
    const node = document.createElement('div')
    node.className = 'note-zone'
    const inner = document.createElement('div')
    inner.className = 'note-zone-inner'
    inner.style.width = cardWidth(editor) + 'px'
    node.appendChild(inner)
    const root = createRoot(inner)
    let zoneId = ''
    const zone: monaco.editor.IViewZone = { afterLineNumber: a.endLine, heightInPx: 120, domNode: node, suppressMouseDown: false }
    editor.changeViewZones((acc) => {
      zoneId = acc.addZone(zone)
    })
    const observer = new ResizeObserver(() => {
      const h = inner.offsetHeight
      if (!h) return
      if (Math.abs((zone.heightInPx || 0) - h) > 1) {
        zone.heightInPx = h
        editor.changeViewZones((acc) => acc.layoutZone(zoneId))
      }
    })
    zones.set(a.id, { zoneId, node, root, key, observer })
    root.render(noteCard(a))
    observer.observe(inner)
  }
}

// Visible text area width, so cards never slide under the minimap or scrollbar.
function cardWidth(editor: monaco.editor.ICodeEditor): number {
  const l = editor.getLayoutInfo()
  return Math.max(260, l.contentWidth - l.verticalScrollbarWidth - 8)
}

export function relayoutCards(): void {
  const editor = getEditor()
  if (!editor) return
  const w = cardWidth(editor) + 'px'
  for (const z of zones.values()) (z.node.firstElementChild as HTMLElement).style.width = w
}

// Keep stored line numbers in step with edits so notes follow their code.
export function trackLines(model: monaco.editor.ITextModel): void {
  const path = model.uri.fsPath
  const map = decorations.get(path)
  if (!map) return
  let changed = false
  const annotations = get().annotations.map((a) => {
    const id = map.get(a.id)
    const r = id ? model.getDecorationRange(id) : null
    if (!r) return a
    const endLine = r.endLineNumber
    if (r.startLineNumber === a.startLine && endLine === a.endLine) return a
    changed = true
    return { ...a, startLine: r.startLineNumber, endLine: Math.max(r.startLineNumber, endLine) }
  })
  if (changed) set({ annotations })
}

export function onGlyphClick(line: number): boolean {
  const path = getEditor()?.getModel()?.uri.fsPath
  const a = openNotes().find((n) => n.path === path && line >= n.startLine && line <= n.endLine)
  if (!a) return false
  updateAnnotation(a.id, { collapsed: !a.collapsed })
  return true
}

export const clearNotes = (path?: string): number => core.clearNotes(tutorStore, path)
