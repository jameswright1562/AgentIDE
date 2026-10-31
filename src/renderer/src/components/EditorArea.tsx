import { useEffect, useRef, useState } from 'react'
import { Sparkles, X, Circle, Play, Loader2 } from 'lucide-react'
import { monaco } from '../monaco'
import { useStore, set, basename, rel, noteVisible } from '../store'
import { closeTab, getModel, isGenerated, openFile, setEditor } from '../editor/workspace'
import { onGlyphClick, relayoutCards, syncAnnotations, trackLines } from '../editor/annotations'
import { inlineEdit, registerInline } from '../ai/inline'
import { installLanguageServers } from '../lsp'
import { askTutor } from '../ai/agent'
import { runFile } from '../run'
import FileIcon from './FileIcon'
import Welcome from './Welcome'
import { PlanGuide } from './PlanPanel'

function Tabs() {
  const tabs = useStore((s) => s.tabs)
  const active = useStore((s) => s.activePath)
  const dirty = useStore((s) => s.dirty)
  const notes = useStore((s) => s.annotations)
  const plan = useStore((s) => s.plan)
  const runState = useStore((s) => s.run.state)
  return (
    <div className="tabs">
      <div className="tabs-scroll">
        {tabs.map((t) => {
          const n = notes.filter((a) => a.path === t && noteVisible(a, plan)).length
          return (
            <div
              key={t}
              className={'tab' + (t === active ? ' active' : '')}
              title={rel(t)}
              onMouseDown={(e) => {
                if (e.button === 1) {
                  e.preventDefault()
                  closeTab(t)
                } else openFile(t)
              }}
            >
              <FileIcon name={basename(t)} />
              <span className="tab-name">{basename(t)}</span>
              {n > 0 && <span className="tab-notes" title={`${n} tutor note${n > 1 ? 's' : ''}`}>{n}</span>}
              <button
                className={'tab-close' + (dirty[t] ? ' dirty' : '')}
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => {
                  e.stopPropagation()
                  closeTab(t)
                }}
              >
                {dirty[t] ? <Circle size={9} fill="currentColor" className="dot" /> : null}
                <X size={13} className="x" />
              </button>
            </div>
          )
        })}
      </div>
      {active && (
        <div className="tabs-actions">
          <button className="run-btn" title="Run file (F5)" onClick={() => runFile()}>
            {runState === 'running' ? <Loader2 size={14} className="spin" /> : <Play size={14} />} Run
          </button>
        </div>
      )}
    </div>
  )
}

function Breadcrumbs() {
  const active = useStore((s) => s.activePath)
  if (!active) return null
  // generated files live in a long temp path; label them by what they are instead
  const parts = isGenerated(active) ? ['Swift library interface (read-only)', basename(active)] : rel(active).split('/')
  return (
    <div className="breadcrumbs">
      {parts.map((p, i) => (
        <span key={i}>
          {i > 0 && <span className="sep">›</span>}
          {p}
        </span>
      ))}
    </div>
  )
}

function InlineEditBox({ editor, onClose }: { editor: monaco.editor.IStandaloneCodeEditor; onClose: () => void }) {
  const [text, setText] = useState('')
  const busy = useStore((s) => s.inlineBusy)
  const ref = useRef<HTMLInputElement>(null)
  const sel = editor.getSelection()
  const pos = sel ? editor.getScrolledVisiblePosition({ lineNumber: sel.startLineNumber, column: 1 }) : null
  useEffect(() => ref.current?.focus(), [])
  return (
    <div className="inline-edit" style={{ top: Math.max(4, (pos?.top ?? 40) - 46) }}>
      <Sparkles size={14} className="accent" />
      <input
        ref={ref}
        value={text}
        placeholder={sel && !sel.isEmpty() ? 'Edit selection: e.g. "use a guard statement"' : 'Edit this line: e.g. "add a doc comment"'}
        onChange={(e) => setText(e.target.value)}
        onKeyDown={async (e) => {
          if (e.key === 'Escape') onClose()
          if (e.key === 'Enter' && text.trim()) {
            await inlineEdit(editor, text.trim())
            onClose()
          }
        }}
      />
      {busy ? <Loader2 size={14} className="spin" /> : <kbd>↵</kbd>}
    </div>
  )
}

export default function EditorArea() {
  const host = useRef<HTMLDivElement>(null)
  const [editor, setEd] = useState<monaco.editor.IStandaloneCodeEditor | null>(null)
  const [inlineOpen, setInlineOpen] = useState(false)
  const settings = useStore((s) => s.settings)
  const active = useStore((s) => s.activePath)
  const annotations = useStore((s) => s.annotations)

  useEffect(() => {
    const ed = monaco.editor.create(host.current!, {
      model: null,
      theme: 'agentide-dark',
      automaticLayout: true,
      glyphMargin: true,
      fontLigatures: true,
      smoothScrolling: true,
      cursorBlinking: 'smooth',
      cursorSmoothCaretAnimation: 'on',
      renderLineHighlight: 'all',
      bracketPairColorization: { enabled: true },
      guides: { bracketPairs: 'active', indentation: true },
      inlineSuggest: { enabled: true, mode: 'subwordSmart', showToolbar: 'onHover' },
      inlayHints: { enabled: 'on', fontSize: 12, padding: true },
      definitionLinkOpensInPeek: false,
      suggest: { showStatusBar: true, preview: true },
      quickSuggestions: { other: true, comments: false, strings: false },
      lightbulb: { enabled: monaco.editor.ShowLightbulbIconMode.OnCode },
      stickyScroll: { enabled: true },
      padding: { top: 10 },
      scrollbar: { verticalScrollbarSize: 10, horizontalScrollbarSize: 10 },
      fixedOverflowWidgets: true,
      lineNumbersMinChars: 4
    })
    setEditor(ed)
    setEd(ed)
    const inline = registerInline()
    installLanguageServers()

    ed.addAction({
      id: 'tutor.explain',
      label: 'Tutor: Explain this',
      contextMenuGroupId: '0_tutor',
      contextMenuOrder: 1,
      run: () => {
        const s = ed.getSelection()!
        askTutor(`Explain ${s.isEmpty() ? `line ${s.startLineNumber}` : `lines ${s.startLineNumber}-${s.endLineNumber}`} to me.`)
      }
    })
    ed.addAction({
      id: 'tutor.why',
      label: "Tutor: Why doesn't this work?",
      contextMenuGroupId: '0_tutor',
      contextMenuOrder: 2,
      run: () => {
        const s = ed.getSelection()!
        askTutor(`Why doesn't ${s.isEmpty() ? `line ${s.startLineNumber}` : `lines ${s.startLineNumber}-${s.endLineNumber}`} work? Point me at what to change.`)
      }
    })
    ed.addAction({
      id: 'tutor.improve',
      label: 'Tutor: How could I improve this?',
      contextMenuGroupId: '0_tutor',
      contextMenuOrder: 3,
      run: () => {
        const s = ed.getSelection()!
        askTutor(`How could I make ${s.isEmpty() ? 'this file' : `lines ${s.startLineNumber}-${s.endLineNumber}`} more idiomatic? Leave notes.`)
      }
    })
    ed.addAction({
      id: 'tutor.inlineEdit',
      label: 'AI: Edit with instruction…',
      contextMenuGroupId: '0_tutor',
      contextMenuOrder: 4,
      run: () => setInlineOpen(true)
    })

    const subs = [
      ed.onDidChangeCursorSelection((e) => {
        const s = e.selection
        const model = ed.getModel()
        set({ cursor: { line: s.positionLineNumber, col: s.positionColumn, selection: model ? model.getValueLengthInRange(s) : 0 } })
      }),
      ed.onDidChangeModel(() => syncAnnotations()),
      ed.onDidLayoutChange(() => relayoutCards()),
      ed.onDidChangeModelContent(() => {
        const m = ed.getModel()
        if (m) trackLines(m)
      }),
      ed.onMouseDown((e) => {
        if (e.target.type === monaco.editor.MouseTargetType.GUTTER_GLYPH_MARGIN && e.target.position) onGlyphClick(e.target.position.lineNumber)
      })
    ]
    const openInline = () => setInlineOpen(true)
    window.addEventListener('inline-edit', openInline)
    return () => {
      window.removeEventListener('inline-edit', openInline)
      subs.forEach((s) => s.dispose())
      inline.dispose()
      setEditor(null)
      ed.dispose()
    }
  }, [])

  useEffect(() => {
    if (!editor || !settings) return
    const e = settings.editor
    editor.updateOptions({
      fontSize: e.fontSize,
      fontFamily: e.fontFamily,
      minimap: { enabled: e.minimap, renderCharacters: false, scale: 1 },
      wordWrap: e.wordWrap ? 'on' : 'off',
      tabSize: e.tabSize
    })
    for (const m of monaco.editor.getModels()) m.updateOptions({ tabSize: e.tabSize })
  }, [editor, settings?.editor])

  useEffect(() => {
    syncAnnotations()
  }, [annotations, active, editor])

  useEffect(() => {
    if (!active && editor) editor.setModel(null)
    else if (active && editor && editor.getModel() !== getModel(active)) openFile(active, { focus: false })
  }, [active, editor])

  return (
    <div className="editor-area">
      <PlanGuide />
      <Tabs />
      <Breadcrumbs />
      <div className="editor-host-wrap">
        <div ref={host} className="editor-host" style={{ visibility: active ? 'visible' : 'hidden' }} />
        {!active && <Welcome />}
        {inlineOpen && editor && active && <InlineEditBox editor={editor} onClose={() => (setInlineOpen(false), editor.focus())} />}
      </div>
    </div>
  )
}

