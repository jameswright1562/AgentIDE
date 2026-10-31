import { FolderOpen, GraduationCap, Sparkles, KeyRound, Clock, Smartphone } from 'lucide-react'
import { useStore, set, toast } from '../store'
import { pickFolder, newLearningProject, newSwiftUIApp } from '../commands'
import { openRecent, recentLabel } from '../editor/workspace'
import Logo from './Logo'

export default function Welcome() {
  const s = useStore((st) => st.settings)
  const root = useStore((st) => st.root)
  if (!s) return null
  const chatProvider = s.providers.find((p) => p.id === s.chat.providerId)
  const needsKey = chatProvider && (chatProvider.kind ?? 'openai') === 'openai' && !chatProvider.apiKey && !/localhost|127\.0\.0\.1/.test(chatProvider.baseUrl)

  return (
    <div className="welcome">
      <div className="welcome-inner">
        <Logo size={56} />
        <h1>
          Agent<span>IDE</span>
        </h1>
        <p className="muted">An editor that teaches. Ask anything — the tutor opens the right file and pins notes to the exact lines.</p>

        {needsKey && (
          <button className="setup-card" onClick={() => set({ overlay: 'settings', settingsTab: 'providers' })}>
            <KeyRound size={18} />
            <div>
              <b>Connect an AI provider</b>
              <span>Use your Claude or ChatGPT subscription, or any OpenAI-compatible API: OpenAI, OpenRouter, Ollama, LM Studio…</span>
            </div>
          </button>
        )}

        {root ? (
          <p className="muted small">Pick a file from the Explorer, press ⌘P to find one, or ask the tutor (⌘L).</p>
        ) : (
          <div className="welcome-actions">
            <button className="big-btn primary" onClick={() => newLearningProject()}>
              <GraduationCap size={20} />
              <div>
                <b>Start learning {s.learning.language}</b>
                <span>Creates a project with your first lesson</span>
              </div>
            </button>
            <button className="big-btn" onClick={() => newSwiftUIApp()}>
              <Smartphone size={20} />
              <div>
                <b>New SwiftUI iPhone app</b>
                <span>Runs in the iOS Simulator</span>
              </div>
            </button>
            <button className="big-btn" onClick={pickFolder}>
              <FolderOpen size={20} />
              <div>
                <b>Open Folder</b>
                <span>⌘O</span>
              </div>
            </button>
          </div>
        )}

        {!root && s.recentFolders.length > 0 && (
          <div className="recent">
            <h4>
              <Clock size={13} /> Recent
            </h4>
            {s.recentFolders.map((f) => (
              <button key={f} onClick={async () => (await openRecent(f)) || toast(`${recentLabel(f)} isn't there any more`)} title={f}>
                <b>{recentLabel(f)}</b>
                <span>{f.replace(/^folders:/, '').split('\n')[0].replace(/^\/Users\/[^/]+/, '~')}</span>
              </button>
            ))}
          </div>
        )}

        <div className="shortcuts">
          <div><kbd>⌘P</kbd> Go to file</div>
          <div><kbd>⇧⌘P</kbd> Commands</div>
          <div><kbd>⌘L</kbd> Ask the tutor</div>
          <div><kbd>⌘K</kbd> Edit with AI</div>
          <div><kbd>Tab</kbd> Accept suggestion</div>
          <div><kbd>F5</kbd> Run file</div>
        </div>
        <p className="muted tiny">
          <Sparkles size={11} /> On your keyboard, ⌘ is the key you press as Ctrl.
        </p>
      </div>
    </div>
  )
}
