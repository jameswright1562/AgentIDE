// Settings > Models: which model answers chat and which one writes inline (ghost-text) suggestions.
import { Check } from 'lucide-react'
import type { Settings } from '@shared/types'
import ModelSelect from '../ModelSelect'
import { isFim, isSub } from './providerKinds'
import { FimState, START_FIM, useFimStatus } from './FimStatus'

function ModelPicker({ s, which, setS }: { s: Settings; which: 'chat' | 'inline'; setS: (s: Settings) => void }) {
  const cfg = s[which]
  const provider = s.providers.find((p) => p.id === cfg.providerId)
  const [st] = useFimStatus(isFim(provider) ? provider!.baseUrl : null)
  // chat can't use the FIM server; for suggestions it is listed first
  const choices = s.providers
    .filter((p) => (which === 'chat' ? !isFim(p) : !isSub(p) || p.id === cfg.providerId))
    .sort((a, b) => Number(isFim(b)) * Number(which === 'inline') - Number(isFim(a)) * Number(which === 'inline'))
  const pick = (providerId: string) => {
    // a local model answers in tens of milliseconds, so it doesn't need the cloud-sized pause
    const quick = which === 'inline' && isFim(s.providers.find((p) => p.id === providerId)) && s.inline.debounceMs > 100
    setS({ ...s, [which]: { ...cfg, providerId, ...(quick ? { debounceMs: 100 } : {}) } })
  }
  return (
    <div className="row2">
      <label>
        Provider
        <select value={cfg.providerId} onChange={(e) => pick(e.target.value)}>
          {choices.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
            </option>
          ))}
        </select>
      </label>
      <label>
        Model
        {isFim(provider) ? (
          <span className="row" style={{ height: 30 }}>
            <FimState st={st} />
          </span>
        ) : provider ? (
          <ModelSelect providers={[provider]} providerId={cfg.providerId} model={cfg.model} onChange={(_pid, model) => setS({ ...s, [which]: { ...cfg, model } })} />
        ) : (
          <span className="muted small">Add a provider first.</span>
        )}
      </label>
    </div>
  )
}

// If a FIM server is running but suggestions use something else, say so and offer the switch.
function FimOffer({ s, setS }: { s: Settings; setS: (s: Settings) => void }) {
  const fimP = s.providers.find(isFim)
  const [st] = useFimStatus(fimP && s.inline.providerId !== fimP.id ? fimP.baseUrl : null)
  if (!fimP || s.inline.providerId === fimP.id || !st?.up) return null
  return (
    <div className="fim-offer">
      <Check size={14} className="accent" />
      <span>Your llama.cpp server is running{st.model && ` (${st.model})`}. It is faster and free for suggestions.</span>
      <button className="btn small" onClick={() => setS({ ...s, inline: { ...s.inline, providerId: fimP.id, debounceMs: Math.min(s.inline.debounceMs, 100) } })}>
        Use it
      </button>
    </div>
  )
}

export default function ModelsTab({ s, setS }: { s: Settings; setS: (s: Settings) => void }) {
  return (
    <>
      <h4>Chat & tutor</h4>
      <ModelPicker s={s} which="chat" setS={setS} />
      <div className="row2">
        <label>
          Temperature <b>{s.chat.temperature}</b>
          <input type="range" min={0} max={1.5} step={0.1} value={s.chat.temperature} onChange={(e) => setS({ ...s, chat: { ...s.chat, temperature: +e.target.value } })} />
        </label>
        <label>
          Max response tokens
          <input type="number" min={256} step={256} value={s.chat.maxTokens} onChange={(e) => setS({ ...s, chat: { ...s.chat, maxTokens: +e.target.value } })} />
        </label>
      </div>
      <label className="check">
        <input type="checkbox" checked={s.chat.useTools} onChange={(e) => setS({ ...s, chat: { ...s.chat, useTools: e.target.checked } })} />
        <span>
          Use tool calling <small>Lets the AI open files, pin notes and create lessons. Turn off for models without function calling — notes still work through a text fallback. Your Claude and ChatGPT subscriptions always use tools.</small>
        </span>
      </label>
      <label className="check">
        <input type="checkbox" checked={!!s.chat.allowAllCommands} onChange={(e) => setS({ ...s, chat: { ...s.chat, allowAllCommands: e.target.checked } })} />
        <span>
          Allow all commands <small>Run the AI's shell commands and file runs without an OK card. Edits to your files still ask. Only turn this on if you trust the model with your machine.</small>
        </span>
      </label>

      <h4>Inline suggestions (ghost text)</h4>
      <FimOffer s={s} setS={setS} />
      <ModelPicker s={s} which="inline" setS={setS} />
      <div className="row2">
        <label>
          Mode
          <select value={s.inline.mode} onChange={(e) => setS({ ...s, inline: { ...s.inline, mode: e.target.value as Settings['inline']['mode'] } })}>
            <option value="off">Off</option>
            <option value="line">Single line</option>
            <option value="block">Multi-line</option>
          </select>
        </label>
        <label>
          Delay after typing (ms)
          <input type="number" min={100} step={50} value={s.inline.debounceMs} onChange={(e) => setS({ ...s, inline: { ...s.inline, debounceMs: +e.target.value } })} />
        </label>
      </div>
      {isFim(s.providers.find((p) => p.id === s.inline.providerId)) ? (
        <>
          <label className="check">
            <input type="checkbox" checked={s.inline.openFiles === true} onChange={(e) => setS({ ...s, inline: { ...s.inline, openFiles: e.target.checked } })} />
            <span>
              Use other open files as context <small>The model was trained with snippets of other files, so this is supported. In a test on files it had never seen it made no difference to accuracy and added about 90 ms, so it is off by default.</small>
            </span>
          </label>
          <p className="muted small">
            The server must run a fill-in-the-middle model: <code>{START_FIM}</code>. Press Tab to accept, ⌥\ to ask for one.
          </p>
        </>
      ) : (
        <p className="muted small">Tip: a small, fast model works best here (e.g. gpt-5-mini, or qwen2.5-coder via Ollama). Press Tab to accept, ⌥\ to ask for one.</p>
      )}
    </>
  )
}
