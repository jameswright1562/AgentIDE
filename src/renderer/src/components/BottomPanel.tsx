import { useEffect, useRef, useState } from 'react'
import { Terminal as TermIcon, Play, AlertCircle, X, Plus, Square, RotateCw, Sparkles, Trash2, AlertTriangle, Info } from 'lucide-react'
import { Terminal } from '@xterm/xterm'
import { FitAddon } from '@xterm/addon-fit'
import { useStore, mergeProblems, set, get, uid, rel, basename } from '../store'
import { RUN_ID, runBuffer, onRunData, runFile, setRunSize, stopRun } from '../run'
import { askTutor } from '../ai/agent'
import { openFile } from '../editor/workspace'

const theme = {
  background: '#0b0e14',
  foreground: '#cdd6e8',
  cursor: '#8fa8ff',
  selectionBackground: '#2d3c63',
  black: '#1c2230',
  brightBlack: '#4b5468',
  red: '#ff6b81',
  brightRed: '#ff8a9c',
  green: '#6fdc8c',
  brightGreen: '#8ef0a8',
  yellow: '#f5c76a',
  brightYellow: '#ffd98a',
  blue: '#82aaff',
  brightBlue: '#a3c1ff',
  magenta: '#c792ea',
  brightMagenta: '#dcb0f5',
  cyan: '#5ad1e6',
  brightCyan: '#89e6f5',
  white: '#cdd6e8',
  brightWhite: '#ffffff'
}

function useXterm(visible: boolean, onReady: (t: Terminal, fit: FitAddon) => (() => void) | void, onResize?: (c: number, r: number) => void) {
  const host = useRef<HTMLDivElement>(null)
  const state = useRef<{ term: Terminal; fit: FitAddon } | null>(null)
  const fontSize = useStore((s) => s.settings?.editor.fontSize ?? 14)

  useEffect(() => {
    const term = new Terminal({
      theme,
      fontFamily: "'JetBrainsMono Nerd Font', 'JetBrainsMono NF', 'MesloLGS NF', 'JetBrains Mono', 'SF Mono', Menlo, monospace",
      fontSize: Math.max(11, fontSize - 1),
      cursorBlink: true,
      allowProposedApi: true,
      scrollback: 5000,
      macOptionIsMeta: true
    })
    const fit = new FitAddon()
    term.loadAddon(fit)
    term.open(host.current!)
    state.current = { term, fit }
    const cleanup = onReady(term, fit)
    // Edit → Select All from the menu bar, while this terminal has focus
    const selectAll = () => host.current?.contains(document.activeElement) && term.selectAll()
    window.addEventListener('terminal-select-all', selectAll)
    const ro = new ResizeObserver(() => {
      if (!host.current?.offsetWidth) return
      try {
        fit.fit()
        onResize?.(term.cols, term.rows)
      } catch {
        /* not visible yet */
      }
    })
    ro.observe(host.current!)
    return () => {
      window.removeEventListener('terminal-select-all', selectAll)
      ro.disconnect()
      cleanup?.()
      term.dispose()
    }
  }, [])

  useEffect(() => {
    if (visible && state.current) {
      requestAnimationFrame(() => {
        try {
          state.current!.fit.fit()
          onResize?.(state.current!.term.cols, state.current!.term.rows)
          state.current!.term.focus()
        } catch {
          /* ignore */
        }
      })
    }
  }, [visible])
  return host
}

function ShellTerminal({ id, visible }: { id: string; visible: boolean }) {
  const root = useStore((s) => s.root)
  const started = useRef(false)
  const host = useXterm(
    visible,
    (term) => {
      const offData = window.api.onTermData((tid, d) => tid === id && term.write(d))
      const offExit = window.api.onTermExit((tid) => tid === id && term.write('\r\n\x1b[2m[process exited]\x1b[0m\r\n'))
      const sub = term.onData((d) => window.api.termWrite(id, d))
      return () => {
        offData()
        offExit()
        sub.dispose()
        window.api.termKill(id)
      }
    },
    (c, r) => {
      if (!started.current) {
        started.current = true
        window.api.termCreate(id, root || undefined, c, r)
      } else window.api.termResize(id, c, r)
    }
  )
  return <div ref={host} className="xterm-host" style={{ display: visible ? 'block' : 'none' }} />
}

function RunTerminal({ visible }: { visible: boolean }) {
  const host = useXterm(
    visible,
    (term) => {
      term.write(runBuffer() || '\x1b[2mPress F5 or ▶ Run to run the current file (in an iOS project: build and run the app).\x1b[0m\r\n')
      const off = onRunData((d) => term.write(d))
      const sub = term.onData((d) => get().run.state === 'running' && window.api.termWrite(RUN_ID, d))
      return () => {
        off()
        sub.dispose()
      }
    },
    (c, r) => {
      setRunSize(c, r)
      window.api.termResize(RUN_ID, c, r)
    }
  )
  return <div ref={host} className="xterm-host" style={{ display: visible ? 'block' : 'none' }} />
}

function Problems() {
  const run = useStore((s) => s.problems)
  const live = useStore((s) => s.liveProblems)
  const problems = mergeProblems(run, live)
  if (!problems.length) return <div className="panel-empty">No problems. Errors appear here as you type (Swift, TypeScript and JavaScript) and when you run a file.</div>
  return (
    <div className="problems">
      {problems.map((p, i) => (
        <div key={i} className={'problem ' + p.severity} onClick={() => openFile(p.path, { line: p.line, col: p.col })}>
          {p.severity === 'error' ? <AlertCircle size={14} /> : p.severity === 'warning' ? <AlertTriangle size={14} /> : <Info size={14} />}
          <span className="msg">{p.message}</span>
          <span className="src">{p.source ?? 'Run'}</span>
          <span className="where">
            {basename(p.path)}:{p.line}
          </span>
          <button
            className="ask"
            title="Ask the tutor"
            onClick={(e) => {
              e.stopPropagation()
              askTutor(`Explain this ${p.severity} at ${rel(p.path)}:${p.line} — "${p.message}" — and point me at what to change.`)
            }}
          >
            <Sparkles size={12} /> Explain
          </button>
        </div>
      ))}
    </div>
  )
}

export default function BottomPanel() {
  const visible = useStore((s) => s.panelVisible)
  const tab = useStore((s) => s.panelTab)
  const run = useStore((s) => s.run)
  const problems = useStore((s) => mergeProblems(s.problems, s.liveProblems).filter((p) => p.severity !== 'info').length)
  const learning = useStore((s) => s.settings?.learning.enabled)
  const [terms, setTerms] = useState<string[]>(() => [uid()])
  const [activeTerm, setActiveTerm] = useState(terms[0])

  const failed = run.state === 'done' && run.code !== 0 && run.code !== null

  return (
    <div className="panel" style={{ display: visible ? 'flex' : 'none' }}>
      <div className="panel-tabs">
        <button className={tab === 'terminal' ? 'on' : ''} onClick={() => set({ panelTab: 'terminal' })}>
          <TermIcon size={13} /> Terminal
        </button>
        <button className={tab === 'run' ? 'on' : ''} onClick={() => set({ panelTab: 'run' })}>
          <Play size={13} /> Run {run.state === 'running' && <span className="live-dot" />}
          {failed && <span className="err-dot" />}
        </button>
        <button className={tab === 'problems' ? 'on' : ''} onClick={() => set({ panelTab: 'problems' })}>
          <AlertCircle size={13} /> Problems {problems > 0 && <span className="count">{problems}</span>}
        </button>
        <span className="spacer" />
        {tab === 'terminal' && (
          <>
            {terms.length > 1 &&
              terms.map((t, i) => (
                <button key={t} className={'term-pick' + (t === activeTerm ? ' on' : '')} onClick={() => setActiveTerm(t)}>
                  zsh {i + 1}
                </button>
              ))}
            <button
              title="New terminal"
              onClick={() => {
                const id = uid()
                setTerms([...terms, id])
                setActiveTerm(id)
              }}
            >
              <Plus size={14} />
            </button>
            <button
              title="Kill terminal"
              onClick={() => {
                const rest = terms.filter((t) => t !== activeTerm)
                const next = rest.length ? rest : [uid()]
                setTerms(next)
                setActiveTerm(next[next.length - 1])
              }}
            >
              <Trash2 size={13} />
            </button>
          </>
        )}
        {tab === 'run' && (
          <>
            {failed && learning && (
              <button className="ask-btn" onClick={() => askTutor('My program failed. Explain the error in simple terms and leave a note on the line I need to change.')}>
                <Sparkles size={13} /> Ask tutor why it failed
              </button>
            )}
            {run.state === 'running' ? (
              <button title="Stop" onClick={stopRun}>
                <Square size={12} fill="currentColor" />
              </button>
            ) : (
              <button title="Run again (F5)" onClick={() => runFile(run.path || undefined, { script: !run.ios })}>
                <RotateCw size={13} />
              </button>
            )}
          </>
        )}
        <button title="Close panel (⌘J)" onClick={() => set({ panelVisible: false })}>
          <X size={14} />
        </button>
      </div>
      <div className="panel-body">
        {terms.map((t) => (
          <ShellTerminal key={t} id={t} visible={visible && tab === 'terminal' && t === activeTerm} />
        ))}
        <RunTerminal visible={visible && tab === 'run'} />
        {tab === 'problems' && <Problems />}
      </div>
    </div>
  )
}
