// Settings > Learning: learning mode, the language being learned and how much help to give.
import type { Settings } from '@shared/types'

export default function LearningTab({ s, setS }: { s: Settings; setS: (s: Settings) => void }) {
  const L = s.learning
  return (
    <>
      <label className="check">
        <input type="checkbox" checked={L.enabled} onChange={(e) => setS({ ...s, learning: { ...L, enabled: e.target.checked } })} />
        <span>
          Learning mode <small>The AI teaches instead of just fixing: it explains concepts and pins notes on the lines you should change.</small>
        </span>
      </label>
      <div className="row2">
        <label>
          Language I'm learning
          <input list="langs" value={L.language} onChange={(e) => setS({ ...s, learning: { ...L, language: e.target.value } })} />
          <datalist id="langs">
            {['Swift', 'Python', 'JavaScript', 'TypeScript', 'Go', 'Rust', 'Kotlin', 'Java', 'C', 'C++', 'Ruby'].map((l) => (
              <option key={l} value={l} />
            ))}
          </datalist>
        </label>
        <label>
          How much help?
          <select value={L.strictness} onChange={(e) => setS({ ...s, learning: { ...L, strictness: e.target.value as typeof L.strictness } })}>
            <option value="hints">Hints first (hide solutions)</option>
            <option value="balanced">Balanced (explain, then show)</option>
            <option value="direct">Direct answers</option>
          </select>
        </label>
      </div>
      <label>
        What I already know
        <input value={L.background} placeholder="e.g. C# and some JavaScript, new to iOS" onChange={(e) => setS({ ...s, learning: { ...L, background: e.target.value } })} />
      </label>
      <label>
        My goal
        <input value={L.goal} placeholder="e.g. build a SwiftUI app for tracking workouts" onChange={(e) => setS({ ...s, learning: { ...L, goal: e.target.value } })} />
      </label>
      <p className="muted small">{s.concepts.length} concepts recorded. Manage them in the Learning Hub sidebar.</p>
    </>
  )
}
