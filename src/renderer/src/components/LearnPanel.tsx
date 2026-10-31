import type { ReactNode } from 'react'
import { GraduationCap, Sparkles, BookOpen, HelpCircle, Bug, Trash2, CheckCircle2, Circle, Settings2, FolderPlus, Smartphone } from 'lucide-react'
import { useStore, set, saveSettings } from '../store'
import { askTutor } from '../ai/agent'
import { newLearningProject, newSwiftUIApp } from '../commands'

const ROADMAPS: Record<string, string[]> = {
  swift: [
    'Constants, variables and types',
    'Strings and string interpolation',
    'Optionals and if-let / guard',
    'Arrays, dictionaries and sets',
    'Control flow: if, switch, loops',
    'Functions and argument labels',
    'Closures',
    'Structs vs classes',
    'Enums with associated values',
    'Protocols and extensions',
    'Error handling: throws, try, catch',
    'Generics',
    'Async/await and Tasks',
    'SwiftUI views and state'
  ],
  python: ['Variables and types', 'Strings and f-strings', 'Lists, dicts and sets', 'Control flow', 'Functions', 'Comprehensions', 'Classes', 'Exceptions', 'Modules and packages', 'Iterators and generators', 'Type hints', 'async/await'],
  javascript: ['Variables: let and const', 'Types and coercion', 'Functions and arrow functions', 'Arrays and objects', 'Destructuring and spread', 'Classes', 'Promises', 'async/await', 'Modules', 'The DOM'],
  typescript: ['Basic types', 'Interfaces and type aliases', 'Union and literal types', 'Narrowing', 'Generics', 'Utility types', 'Classes', 'Modules', 'async/await with types']
}

const matches = (topic: string, name: string) => {
  const words = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((w) => w.length > 3))
  const a = words(topic)
  for (const w of words(name)) if (a.has(w)) return true
  return false
}

export default function LearnPanel() {
  const s = useStore((st) => st.settings)
  const busy = useStore((st) => st.chatBusy)
  const root = useStore((st) => st.root)
  if (!s) return null
  const L = s.learning
  const concepts = s.concepts.filter((c) => c.language.toLowerCase() === L.language.toLowerCase())
  const roadmap = ROADMAPS[L.language.toLowerCase()] || []
  const done = (t: string) => concepts.some((c) => matches(t, c.name))
  const nextTopic = roadmap.find((t) => !done(t))

  const action = (label: string, icon: ReactNode, prompt: string) => (
    <button className="learn-action" disabled={busy} onClick={() => askTutor(prompt)}>
      {icon}
      {label}
    </button>
  )

  return (
    <div className="learn">
      <div className="side-header">
        <span>Learning Hub</span>
        <div className="side-actions">
          <button title="Learning settings" onClick={() => set({ overlay: 'settings', settingsTab: 'learning' })}>
            <Settings2 size={14} />
          </button>
        </div>
      </div>
      <div className="learn-body">
        <div className={'learn-hero' + (L.enabled ? '' : ' off')}>
          <GraduationCap size={22} />
          <div>
            <b>{L.enabled ? `Learning ${L.language}` : 'Learning mode is off'}</b>
            <span>
              {L.enabled
                ? { hints: 'Hints first — solutions hidden until you ask', balanced: 'Explain, then show the change', direct: 'Straight answers' }[L.strictness]
                : 'The AI acts as a regular coding assistant'}
            </span>
          </div>
          <label className="switch" title="Learning mode">
            <input type="checkbox" checked={L.enabled} onChange={(e) => saveSettings({ learning: { ...L, enabled: e.target.checked } })} />
            <span />
          </label>
        </div>

        {!root && (
          <button className="btn primary wide" onClick={() => newLearningProject()}>
            <FolderPlus size={14} /> New {L.language} learning project
          </button>
        )}
        {L.language.toLowerCase() === 'swift' && (
          <button className="btn wide" onClick={() => newSwiftUIApp()}>
            <Smartphone size={14} /> New SwiftUI iPhone app
          </button>
        )}

        <div className="learn-actions">
          {action(nextTopic ? `Next: ${nextTopic}` : 'Next lesson', <BookOpen size={14} />, nextTopic ? `Teach me "${nextTopic}" in ${L.language}. Create a new numbered lesson file with explanations and small exercises, then open it.` : 'Give me the next lesson as a new file, building on what I already know.')}
          {action('Check my exercises', <CheckCircle2 size={14} />, 'Check the exercises in the current file. Leave notes on each one: praise what is right, hint at what is wrong.')}
          {action('Explain the last error', <Bug size={14} />, 'Explain the error from my last run in simple terms and leave a note on the line I need to change.')}
          {action('Quiz me', <HelpCircle size={14} />, `Quiz me on ${L.language} concepts I have learned so far. Ask one question at a time and wait for my answer.`)}
          {action('Explain this file', <Sparkles size={14} />, 'Walk me through the current file. Leave "explain" notes on the most important lines.')}
        </div>

        {roadmap.length > 0 && (
          <div className="learn-section">
            <h4>
              Roadmap <span>{roadmap.filter(done).length}/{roadmap.length}</span>
            </h4>
            <div className="roadmap-progress">
              <div style={{ width: `${(roadmap.filter(done).length / roadmap.length) * 100}%` }} />
            </div>
            {roadmap.map((t) => (
              <button
                key={t}
                className={'roadmap-item' + (done(t) ? ' done' : '') + (t === nextTopic ? ' next' : '')}
                disabled={busy}
                onClick={() => askTutor(`Teach me "${t}" in ${L.language}. Create a new numbered lesson file with explanations and small exercises, then open it.`)}
              >
                {done(t) ? <CheckCircle2 size={14} /> : <Circle size={14} />}
                {t}
              </button>
            ))}
          </div>
        )}

        <div className="learn-section">
          <h4>
            Concepts learned <span>{concepts.length}</span>
          </h4>
          {concepts.length === 0 && <p className="muted small">The tutor records concepts here as you master them.</p>}
          {concepts
            .slice()
            .sort((a, b) => b.learnedAt - a.learnedAt)
            .map((c) => (
              <div key={c.id} className="concept" title={c.summary}>
                <div className="concept-top">
                  <b>{c.name}</b>
                  <span className="dots">
                    {[1, 2, 3, 4, 5].map((i) => (
                      <i key={i} className={i <= c.confidence ? 'on' : ''} />
                    ))}
                  </span>
                  <button title="Forget" onClick={() => saveSettings({ concepts: s.concepts.filter((x) => x.id !== c.id) })}>
                    <Trash2 size={12} />
                  </button>
                </div>
                <p>{c.summary}</p>
              </div>
            ))}
        </div>
      </div>
    </div>
  )
}
