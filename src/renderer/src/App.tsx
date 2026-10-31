import { useEffect, useState, type ReactNode } from 'react'
import { Files, Search, GraduationCap, Settings as Gear, PanelLeft, PanelBottom, PanelRight, Play, Sparkles, GitBranch, AlertCircle, Loader2, Braces, ListChecks, Camera } from 'lucide-react'
import { useShallow } from 'zustand/react/shallow'
import { useStore, useToast, set, get, basename, mergeProblems, type SidebarView, noteVisible } from './store'
import { restartLanguageServers, SERVERS } from './lsp'
import { handleKey, runCommand } from './commands'
import { languageOf, onDiskChanged, openRecent, workspaceName } from './editor/workspace'
import { loadChatsFor } from './ai/chats'
import { runFile } from './run'
import { screenshotSimulator } from './ios'
import EditorArea from './components/EditorArea'
import Explorer from './components/Explorer'
import SearchPanel from './components/SearchPanel'
import LearnPanel from './components/LearnPanel'
import PlanPanel from './components/PlanPanel'
import ChatPanel from './components/ChatPanel'
import BottomPanel from './components/BottomPanel'
import Overlay from './components/Overlay'
import SimulatorPicker from './components/SimulatorPicker'
import SettingsModal from './components/SettingsModal'
import Logo from './components/Logo'
import ErrorBoundary from './components/ErrorBoundary'
import { autoSelectFim, watchFim } from './ai/fim'

function useSize(key: string, initial: number): [number, (n: number) => void] {
  const [v, setV] = useState(() => Number(localStorage.getItem(key)) || initial)
  return [
    v,
    (n: number) => {
      setV(n)
      localStorage.setItem(key, String(Math.round(n)))
    }
  ]
}

// Drag handle between panes. `sign` is -1 when dragging towards the start shrinks the pane.
function Resizer({ dir, value, onChange, sign = 1, min, max }: { dir: 'x' | 'y'; value: number; onChange: (n: number) => void; sign?: number; min: number; max: number }) {
  return (
    <div
      className={'resizer resizer-' + dir}
      onMouseDown={(e) => {
        e.preventDefault()
        const origin = dir === 'x' ? e.clientX : e.clientY
        const start = value
        document.body.classList.add('resizing-' + dir)
        const move = (ev: MouseEvent) => {
          const cur = dir === 'x' ? ev.clientX : ev.clientY
          onChange(Math.max(min, Math.min(max, start + sign * (cur - origin))))
        }
        const up = () => {
          document.body.classList.remove('resizing-' + dir)
          window.removeEventListener('mousemove', move)
          window.removeEventListener('mouseup', up)
        }
        window.addEventListener('mousemove', move)
        window.addEventListener('mouseup', up)
      }}
    />
  )
}

function TitleBar() {
  const root = useStore((s) => s.root)
  useStore((s) => s.wsKey) // re-render when folders are added or removed
  const { sidebarVisible, panelVisible, chatVisible } = useStore(useShallow((s) => ({ sidebarVisible: s.sidebarVisible, panelVisible: s.panelVisible, chatVisible: s.chatVisible })))
  const running = useStore((s) => s.run.state === 'running')
  const active = useStore((s) => s.activePath)
  const ios = useStore((s) => !!s.ios.project)
  return (
    <div className="titlebar">
      <div className="titlebar-left">
        <Logo size={16} />
        <span className="app-name">AgentIDE</span>
      </div>
      <button className="command-center" onClick={() => set({ overlay: 'quickOpen' })}>
        <Search size={13} />
        <span>{root ? workspaceName() : 'Search files and commands'}</span>
        <kbd>⌘P</kbd>
      </button>
      <div className="titlebar-right">
        <SimulatorPicker />
        {ios && (
          <button className="tb-btn" title="Screenshot the Simulator" onClick={() => screenshotSimulator()}>
            <Camera size={14} />
          </button>
        )}
        <button
          className="tb-btn run"
          title={ios ? 'Build and run in the Simulator (F5)' : 'Run current file (F5)'}
          disabled={!active && !ios}
          onClick={() => runFile()}
        >
          {running ? <Loader2 size={14} className="spin" /> : <Play size={14} />}
        </button>
        <span className="tb-sep" />
        <button className={'tb-btn' + (sidebarVisible ? ' on' : '')} title="Toggle sidebar (⌘B)" onClick={() => runCommand('toggleSidebar')}>
          <PanelLeft size={15} />
        </button>
        <button className={'tb-btn' + (panelVisible ? ' on' : '')} title="Toggle panel (⌘J)" onClick={() => runCommand('togglePanel')}>
          <PanelBottom size={15} />
        </button>
        <button className={'tb-btn' + (chatVisible ? ' on' : '')} title="Toggle AI tutor (⌘L)" onClick={() => runCommand('toggleChat')}>
          <PanelRight size={15} />
        </button>
      </div>
    </div>
  )
}

function ActivityBar() {
  const view = useStore((s) => s.sidebarView)
  const visible = useStore((s) => s.sidebarVisible)
  const notes = useStore((s) => s.annotations.filter((a) => noteVisible(a, s.plan)).length)
  const planLeft = useStore((s) => s.plan?.steps.filter((st) => st.status !== 'done').length ?? 0)
  const item = (id: SidebarView, icon: ReactNode, title: string, badge?: number) => (
    <button
      className={'act' + (visible && view === id ? ' on' : '')}
      title={title}
      onClick={() => set(visible && view === id ? { sidebarVisible: false } : { sidebarVisible: true, sidebarView: id })}
    >
      {icon}
      {badge ? <span className="act-badge">{badge}</span> : null}
    </button>
  )
  return (
    <div className="activitybar">
      {item('explorer', <Files size={21} strokeWidth={1.6} />, 'Explorer (⇧⌘E)', notes)}
      {item('search', <Search size={21} strokeWidth={1.6} />, 'Search (⇧⌘F)')}
      {item('learn', <GraduationCap size={22} strokeWidth={1.6} />, 'Learning Hub')}
      {item('plan', <ListChecks size={21} strokeWidth={1.6} />, 'Plan', planLeft)}
      <span className="spacer" />
      <button className="act" title="Settings (⌘,)" onClick={() => set({ overlay: 'settings', settingsTab: 'providers' })}>
        <Gear size={20} strokeWidth={1.6} />
      </button>
    </div>
  )
}

function StatusBar() {
  const s = useStore((st) => st.settings)
  const cursor = useStore((st) => st.cursor)
  const active = useStore((st) => st.activePath)
  const runProblems = useStore((st) => st.problems)
  const liveProblems = useStore((st) => st.liveProblems)
  const lsp = useStore((st) => st.lsp)
  const busy = useStore((st) => st.chatBusy || st.inlineBusy)
  const root = useStore((st) => st.root)
  useStore((st) => st.wsKey)
  const fim = useStore((st) => st.fim)
  const lang = active ? languageOf(active) : ''
  if (!s) return null
  const usingFim = s.inline.mode !== 'off' && s.providers.find((p) => p.id === s.inline.providerId)?.kind === 'llamacpp-fim'
  const fimDown = usingFim && fim.up === false
  const inlineTitle = fimDown
    ? "Inline suggestions are waiting for the llama.cpp server. Start it with: llama-server -m <model.gguf> --port 8012 -c 8192 -ngl 99 --cache-reuse 256 (click to cycle off / line / multi-line)"
    : usingFim && fim.ms
      ? `Inline suggestions from your local model, last answer in ${fim.ms} ms — click to cycle off / line / multi-line`
      : 'Inline suggestions — click to cycle off / line / multi-line'
  const problems = mergeProblems(runProblems, liveProblems)
  const errors = problems.filter((p) => p.severity === 'error').length
  const warnings = problems.filter((p) => p.severity === 'warning').length
  return (
    <div className="statusbar">
      <div className="sb-left">
        {root && (
          <span className="sb-item">
            <GitBranch size={12} /> {workspaceName()}
          </span>
        )}
        <button className="sb-item" onClick={() => set({ panelVisible: true, panelTab: 'problems' })}>
          <AlertCircle size={12} /> {errors} {warnings > 0 && `· ${warnings} ⚠`}
        </button>
      </div>
      <div className="sb-right">
        {active && (
          <>
            <span className="sb-item">
              Ln {cursor.line}, Col {cursor.col}
              {cursor.selection > 0 && ` (${cursor.selection} selected)`}
            </span>
            <span className="sb-item">Spaces: {s.editor.tabSize}</span>
            <span className="sb-item cap">{lang}</span>
          </>
        )}
        {Object.entries(lsp).map(([id, st]) => {
          const name = SERVERS.find((d) => d.id === id)?.name ?? id
          return (
            <button
              key={id}
              className={'sb-item lsp-' + st.state}
              title={
                st.state === 'error'
                  ? `${st.detail || 'The language server stopped'}. Click to restart.`
                  : st.state === 'busy'
                    ? `${st.detail || 'Working'}…`
                    : st.state === 'starting'
                      ? `Starting the ${name} language server…`
                      : `${name} language server: autocomplete, live errors, go to definition (⌘-click), hover docs`
              }
              onClick={() => restartLanguageServers()}
            >
              {st.state === 'starting' || st.state === 'busy' ? <Loader2 size={12} className="spin" /> : st.state === 'error' ? <AlertCircle size={12} /> : <Braces size={12} />}
              {name} {st.state === 'error' ? 'off' : st.state === 'busy' ? 'indexing' : ''}
            </button>
          )
        })}
        <button className={'sb-item' + (fimDown ? ' fim-down' : '')} title={inlineTitle} onClick={() => runCommand('cycleInline')}>
          <Sparkles size={12} /> Inline: {s.inline.mode === 'off' ? 'off' : s.inline.mode === 'line' ? 'line' : 'multi'}
          {usingFim && (fimDown ? ' · server off' : fim.model ? ` · ${fim.model}` : '')}
        </button>
        <button className="sb-item" title="Learning mode" onClick={() => runCommand('toggleLearning')}>
          <GraduationCap size={13} /> {s.learning.enabled ? s.learning.language : 'Assistant'}
        </button>
        <button className="sb-item model" onClick={() => set({ overlay: 'settings', settingsTab: 'models' })}>
          {busy ? <Loader2 size={12} className="spin" /> : <span className="ai-dot" />}
          {s.chat.model || 'no model'}
        </button>
      </div>
    </div>
  )
}

function Toast() {
  const text = useToast((t) => t.text)
  return text ? <div className="toast">{text}</div> : null
}

export default function App() {
  const ready = useStore((s) => s.settings !== null)
  const { sidebarVisible, sidebarView, panelVisible, chatVisible } = useStore(
    useShallow((s) => ({ sidebarVisible: s.sidebarVisible, sidebarView: s.sidebarView, panelVisible: s.panelVisible, chatVisible: s.chatVisible }))
  )
  const [sideW, setSideW] = useSize('w:side', 260)
  const [chatW, setChatW] = useSize('w:chat', 400)
  const [panelH, setPanelH] = useSize('h:panel', 260)

  useEffect(() => {
    window.api.getSettings().then(async (settings) => {
      set({ settings })
      autoSelectFim()
      if (settings.lastFolder) await openRecent(settings.lastFolder)
      else await loadChatsFor(null)
    })
    const onKey = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement | null)?.closest?.('.model-menu')) return // its own Esc/arrow handling
      if (get().overlay && e.key === 'Escape') {
        set({ overlay: null })
        return
      }
      if (handleKey(e)) {
        e.preventDefault()
        e.stopPropagation()
      }
    }
    window.addEventListener('keydown', onKey, true)
    const offMenu = window.api.onMenu((cmd) => runCommand(cmd))
    const offFs = window.api.onFsChanged((paths) => {
      set({ fsVersion: get().fsVersion + 1 })
      onDiskChanged(paths)
    })
    const stopFim = watchFim()
    return () => {
      stopFim()
      window.removeEventListener('keydown', onKey, true)
      offMenu()
      offFs()
    }
  }, [])

  if (!ready) return <div className="boot" />

  return (
    <div className="app">
      <TitleBar />
      <div className="workbench">
        <ActivityBar />
        {sidebarVisible && (
          <>
            <div className="sidebar" style={{ width: sideW }}>
              <ErrorBoundary area="sidebar" key={sidebarView}>
                {sidebarView === 'explorer' && <Explorer />}
                {sidebarView === 'search' && <SearchPanel />}
                {sidebarView === 'learn' && <LearnPanel />}
                {sidebarView === 'plan' && <PlanPanel />}
              </ErrorBoundary>
            </div>
            <Resizer dir="x" value={sideW} onChange={setSideW} min={180} max={520} />
          </>
        )}
        <div className="editor-column">
          <ErrorBoundary area="editor">
            <EditorArea />
          </ErrorBoundary>
          {panelVisible && <Resizer dir="y" value={panelH} onChange={setPanelH} sign={-1} min={120} max={window.innerHeight - 200} />}
          <div className="panel-wrap" style={{ height: panelVisible ? panelH : 0 }}>
            <ErrorBoundary area="bottom panel">
              <BottomPanel />
            </ErrorBoundary>
          </div>
        </div>
        {chatVisible && (
          <>
            <Resizer dir="x" value={chatW} onChange={setChatW} sign={-1} min={300} max={760} />
            <div className="chat-wrap" style={{ width: chatW }}>
              <ErrorBoundary area="AI tutor">
                <ChatPanel />
              </ErrorBoundary>
            </div>
          </>
        )}
      </div>
      <StatusBar />
      <ErrorBoundary area="command palette">
        <Overlay />
      </ErrorBoundary>
      <ErrorBoundary area="settings">
        <SettingsModal />
      </ErrorBoundary>
      <Toast />
    </div>
  )
}
