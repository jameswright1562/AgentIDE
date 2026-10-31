import { ChevronLeft, ChevronRight, ChevronUp, Eye, Lightbulb, MessageSquare, Check, X, CheckCheck } from 'lucide-react'
import { get, type Annotation } from '../store'
import Markdown, { CodeBlock } from './Markdown'
import { applySuggestion, kindMeta, nextNote, openNotes, updateAnnotation } from '../editor/annotations'
import { languageOf } from '../editor/workspace'
import { askTutor, focusChat } from '../ai/agent'
import { hintsLeft, solutionShown } from '../../../core/notes'

// Inline tutor note shown under the lines it refers to. Rendered inside a Monaco view zone,
// so it reads the store directly rather than through hooks.
export default function NoteCard({ note }: { note: Annotation }) {
  const meta = kindMeta[note.kind]
  const list = openNotes().sort((a, b) => (a.path === b.path ? a.startLine - b.startLine : a.path.localeCompare(b.path)))
  const index = list.findIndex((a) => a.id === note.id) + 1
  const showSolution = solutionShown(get().settings, note)
  const shownHints = (note.hints ?? []).slice(0, note.hintsShown ?? 0)
  const lines = note.startLine === note.endLine ? `line ${note.startLine}` : `lines ${note.startLine}–${note.endLine}`
  const where = `${note.path.split('/').pop()} ${lines}`

  return (
    <div className={`note-card note-${note.kind}`} style={{ ['--note' as string]: meta.color }} onMouseDown={(e) => e.stopPropagation()}>
      <div className="note-head">
        <span className="note-badge">
          {meta.icon} {meta.label}
        </span>
        <span className="note-title">{note.title}</span>
        <span className="note-spacer" />
        {list.length > 1 && (
          <span className="note-nav">
            <button title="Previous note" onClick={() => nextNote(note.id, -1)}>
              <ChevronLeft size={14} />
            </button>
            {index}/{list.length}
            <button title="Next note" onClick={() => nextNote(note.id, 1)}>
              <ChevronRight size={14} />
            </button>
          </span>
        )}
        <button className="note-icon" title="Collapse to a one-line hint" onClick={() => updateAnnotation(note.id, { collapsed: true })}>
          <ChevronUp size={14} />
        </button>
        <button className="note-icon" title="Dismiss" onClick={() => updateAnnotation(note.id, { status: 'dismissed' })}>
          <X size={14} />
        </button>
      </div>
      <div className="note-body">
        <Markdown text={note.message} />
        {shownHints.map((h, i) => (
          <div key={i} className="note-hint">
            <Markdown text={`**Hint ${i + 1}:** ${h}`} />
          </div>
        ))}
        {hintsLeft(note) > 0 && (
          <button className="note-reveal" onClick={() => updateAnnotation(note.id, { hintsShown: (note.hintsShown ?? 0) + 1 })}>
            <Lightbulb size={13} /> {note.hintsShown ? 'Next hint' : 'Show a hint'}
          </button>
        )}
        {note.suggestion !== undefined &&
          !hintsLeft(note) &&
          (showSolution ? (
            <div className="note-suggestion">
              <div className="note-suggestion-label">{note.kind === 'edit' ? 'Proposed code' : 'One way to write it'}</div>
              <CodeBlock code={note.suggestion} lang={languageOf(note.path)} actions={false} />
            </div>
          ) : (
            <button className="note-reveal" onClick={() => updateAnnotation(note.id, { revealed: true })}>
              <Eye size={13} /> Try it yourself first — or reveal the solution
            </button>
          ))}
      </div>
      <div className="note-actions">
        {note.suggestion !== undefined && showSolution && (
          <button className="primary" onClick={() => applySuggestion(note)}>
            <Check size={13} /> Apply
          </button>
        )}
        {note.kind !== 'praise' && note.kind !== 'explain' && note.kind !== 'edit' && (
          <button
            onClick={() => {
              updateAnnotation(note.id, { status: 'applied' })
              askTutor(`I've had a go at the note "${note.title}" on ${where}. Can you check my change?`)
            }}
          >
            <CheckCheck size={13} /> I've done it — check my work
          </button>
        )}
        <button onClick={() => focusChat(`About your note on ${where} ("${note.title}"): `)}>
          <MessageSquare size={13} /> Ask about this
        </button>
      </div>
    </div>
  )
}
