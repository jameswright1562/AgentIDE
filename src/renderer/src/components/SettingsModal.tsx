import { useEffect, useState } from 'react'
import { X, Plus, Trash2, RefreshCw, Check, Eye, EyeOff, Server, Cpu, GraduationCap, Code2 } from 'lucide-react'
import type { FimStatus, SubStatus, Provider, Settings } from '@shared/types'
import { useStore, set, get, uid, toast } from '../store'
import { fetchModels, providerKey, useModelLists } from '../ai/models'
import ModelSelect from './ModelSelect'
import { runInPanel } from '../run'

const PRESETS: { name: string; baseUrl: string; kind?: Provider['kind'] }[] = [
  { name: 'Claude (your subscription)', baseUrl: '', kind: 'claude-subscription' },
  { name: 'ChatGPT (your subscription)', baseUrl: '', kind: 'chatgpt-subscription' },
  { name: 'llama.cpp FIM (local)', baseUrl: 'http://127.0.0.1:8012', kind: 'llamacpp-fim' },
  { name: 'OpenAI', baseUrl: 'https://api.openai.com/v1' },
  { name: 'OpenRouter', baseUrl: 'https://openrouter.ai/api/v1' },
  { name: 'Anthropic (OpenAI-compatible)', baseUrl: 'https://api.anthropic.com/v1' },
  { name: 'Google Gemini (OpenAI-compatible)', baseUrl: 'https://generativelanguage.googleapis.com/v1beta/openai' },
  { name: 'Groq', baseUrl: 'https://api.groq.com/openai/v1' },
  { name: 'Mistral', baseUrl: 'https://api.mistral.ai/v1' },
  { name: 'DeepSeek', baseUrl: 'https://api.deepseek.com/v1' },
  { name: 'Together AI', baseUrl: 'https://api.together.xyz/v1' },
  { name: 'xAI', baseUrl: 'https://api.x.ai/v1' },
  { name: 'Ollama (local)', baseUrl: 'http://localhost:11434/v1' },
  { name: 'LM Studio (local)', baseUrl: 'http://localhost:1234/v1' },
  { name: 'Custom', baseUrl: 'http://localhost:8000/v1' }
]


const isFim = (p?: Provider) => p?.kind === 'llamacpp-fim'
const isSub = (p?: Provider) => p?.kind === 'claude-subscription' || p?.kind === 'chatgpt-subscription'

const SUB_INFO = {
  'claude-subscription': { app: 'Claude', sdk: 'Claude Agent SDK', plan: 'Claude Pro, Max, Team or Enterprise plan', extra: '--effort high' },
  'chatgpt-subscription': { app: 'ChatGPT', sdk: 'Codex SDK', plan: 'ChatGPT Plus, Pro, Business or Enterprise plan', extra: 'model_reasoning_effort="high"' }
}

// Claude / ChatGPT subscription: the chat runs through the agent SDK and your sign-in, so there's no URL or key.
function SubscriptionEditor({ p, onChange, onDelete }: { p: Provider; onChange: (p: Provider) => void; onDelete: () => void }) {
  const kind = p.kind as 'claude-subscription' | 'chatgpt-subscription'
  const info = SUB_INFO[kind]
  const [status, setStatus] = useState<SubStatus | null>(null)
  const [extra, setExtra] = useState((p.cliArgs || []).join(' '))
  const check = () => {
    setStatus(null)
    window.api.subStatus(kind).then(setStatus)
  }
  useEffect(check, [kind])
  return (
    <div className="provider">
      <div className="provider-top">
        <input className="provider-name" value={p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} />
        <button className="icon-btn danger" title="Remove provider" onClick={onDelete}>
          <Trash2 size={14} />
        </button>
      </div>
      <p className="muted small">
        Uses your {info.plan} through the {info.sdk}, so there's no API key and no extra cost. Replies take a few seconds to start.
      </p>
      <div className="row sub-status">
        {!status ? (
          <span className="muted small">
            <RefreshCw size={12} className="spin" /> Checking sign-in…
          </span>
        ) : status.loggedIn ? (
          <span className="ok-text">
            <Check size={13} /> {status.detail}
          </span>
        ) : (
          <span className="warn-text">{status.detail}</span>
        )}
      </div>
      <div className="row">
        <button className={'btn' + (status && !status.loggedIn ? ' primary' : '')} onClick={async () => runInPanel(await window.api.subLoginCommand(kind))}>
          {status?.loggedIn ? 'Switch account' : 'Sign in'}
        </button>
        <button className="btn" onClick={check}>
          <RefreshCw size={13} /> Check again
        </button>
      </div>
      {status && !status.loggedIn && <small className="muted">Sign-in opens in your browser and the Run panel shows its progress. Then click Check again.</small>}
      <label>
        Extra options (optional)
        <input
          value={extra}
          placeholder={info.extra}
          onChange={(e) => {
            setExtra(e.target.value)
            onChange({ ...p, cliArgs: e.target.value.match(/(?:[^\s"']+|"[^"]*"|'[^']*')+/g) || undefined })
          }}
        />
        <small>{kind === 'claude-subscription' ? 'Claude Code flags, e.g. --effort high' : 'Codex settings as key=value, e.g. model_reasoning_effort="high"'}</small>
      </label>
    </div>
  )
}

// Asks the llama.cpp server who it is; re-checks every few seconds while it is not answering.
function useFimStatus(baseUrl: string | null): [FimStatus | null, () => void] {
  const [st, setSt] = useState<FimStatus | null>(null)
  const [n, setN] = useState(0)
  useEffect(() => {
    if (baseUrl === null) return
    let live = true
    const check = () => window.api.fimStatus(baseUrl).then((r) => live && setSt(r))
    check()
    const t = window.setInterval(() => !st?.up && check(), 4000)
    return () => {
      live = false
      clearInterval(t)
    }
  }, [baseUrl, n, st?.up])
  return [st, () => (setSt(null), setN(n + 1))]
}

const START_FIM = 'llama-server -m <model.gguf> --port 8012 -c 8192 -ngl 99 --cache-reuse 256'

function FimState({ st }: { st: FimStatus | null }) {
  if (!st)
    return (
      <span className="muted small">
        <RefreshCw size={12} className="spin" /> Checking the server…
      </span>
    )
  return st.up ? (
    <span className="ok-text">
      <Check size={13} /> Running{st.model && ` · ${st.model}`}
      {st.nCtx > 0 && ` · ${st.nCtx} token context`}
    </span>
  ) : (
    <span className="warn-text">{st.error || 'Not running'}</span>
  )
}

// A local llama.cpp server with a fill-in-the-middle model: used only for inline suggestions.
function FimEditor({ p, onChange, onDelete }: { p: Provider; onChange: (p: Provider) => void; onDelete: () => void }) {
  const [st, recheck] = useFimStatus(p.baseUrl)
  return (
    <div className="provider">
      <div className="provider-top">
        <input className="provider-name" value={p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} />
        <button className="icon-btn danger" title="Remove provider" onClick={onDelete}>
          <Trash2 size={14} />
        </button>
      </div>
      <p className="muted small">A model you run yourself with llama.cpp, used for inline (ghost-text) suggestions only, not for chat. Nothing leaves your Mac and there is no key.</p>
      <label>
        Server address
        <input value={p.baseUrl} placeholder="http://127.0.0.1:8012" onChange={(e) => onChange({ ...p, baseUrl: e.target.value })} />
      </label>
      <div className="row">
        <FimState st={st} />
        <button className="btn" onClick={recheck}>
          <RefreshCw size={13} /> Check again
        </button>
      </div>
      {st && !st.up && (
        <small className="muted">
          Start it in a terminal: <code className="fim-hint">{START_FIM}</code>
        </small>
      )}
    </div>
  )
}

function ProviderEditor({ p, onChange, onDelete }: { p: Provider; onChange: (p: Provider) => void; onDelete: () => void }) {
  if (isFim(p)) return <FimEditor p={p} onChange={onChange} onDelete={onDelete} />
  if (isSub(p)) return <SubscriptionEditor p={p} onChange={onChange} onDelete={onDelete} />
  return <ApiProviderEditor p={p} onChange={onChange} onDelete={onDelete} />
}

function ApiProviderEditor({ p, onChange, onDelete }: { p: Provider; onChange: (p: Provider) => void; onDelete: () => void }) {
  const list = useModelLists((l) => l[providerKey(p)])
  const [show, setShow] = useState(false)
  const [busy, setBusy] = useState(false)
  const [headers, setHeaders] = useState(p.headers ? JSON.stringify(p.headers) : '')
  return (
    <div className="provider">
      <div className="provider-top">
        <input className="provider-name" value={p.name} onChange={(e) => onChange({ ...p, name: e.target.value })} />
        <button className="icon-btn danger" title="Remove provider" onClick={onDelete}>
          <Trash2 size={14} />
        </button>
      </div>
      <label>
        Base URL
        <input value={p.baseUrl} placeholder="https://api.example.com/v1" onChange={(e) => onChange({ ...p, baseUrl: e.target.value })} />
      </label>
      <label>
        API key
        <div className="row">
          <input type={show ? 'text' : 'password'} value={p.apiKey} placeholder={/localhost|127\.0\.0\.1/.test(p.baseUrl) ? 'Not needed for local servers' : 'sk-…'} onChange={(e) => onChange({ ...p, apiKey: e.target.value })} autoComplete="off" spellCheck={false} />
          <button className="icon-btn" title={show ? 'Hide' : 'Show'} onClick={() => setShow(!show)}>
            {show ? <EyeOff size={14} /> : <Eye size={14} />}
          </button>
        </div>
        <small>Stored encrypted with your macOS Keychain.</small>
      </label>
      <label>
        Extra headers (JSON, optional)
        <input
          value={headers}
          placeholder='{"api-version": "2024-10-01"}'
          onChange={(e) => {
            setHeaders(e.target.value)
            try {
              onChange({ ...p, headers: e.target.value.trim() ? JSON.parse(e.target.value) : undefined })
            } catch {
              /* wait for valid JSON */
            }
          }}
        />
      </label>
      <div className="row">
        <button
          className="btn"
          disabled={busy}
          onClick={async () => {
            setBusy(true)
            const r = await fetchModels(p, true)
            setBusy(false)
            if (r.status === 'error') toast(`Couldn't reach ${p.name}: ${r.error?.slice(0, 160)}`)
          }}
        >
          <RefreshCw size={13} className={busy ? 'spin' : ''} /> Test & fetch models
        </button>
        {list?.status === 'ok' && <span className="ok-text"><Check size={13} /> {list.models.length} models available</span>}
      </div>
    </div>
  )
}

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

export default function SettingsModal() {
  const overlay = useStore((st) => st.overlay)
  const tab = useStore((st) => st.settingsTab)
  const [s, setS] = useState<Settings | null>(null)

  useEffect(() => {
    if (overlay === 'settings') setS(structuredClone(get().settings!))
  }, [overlay])

  if (overlay !== 'settings' || !s) return null

  const close = () => set({ overlay: null })
  const save = async () => {
    set({ settings: s, overlay: null })
    await window.api.setSettings(s)
    toast('Settings saved')
  }
  const tabs = [
    { id: 'providers', label: 'AI Providers', icon: <Server size={15} /> },
    { id: 'models', label: 'Models', icon: <Cpu size={15} /> },
    { id: 'learning', label: 'Learning', icon: <GraduationCap size={15} /> },
    { id: 'editor', label: 'Editor', icon: <Code2 size={15} /> }
  ]
  const L = s.learning

  return (
    <div className="overlay-backdrop" onMouseDown={close}>
      <div className="settings" onMouseDown={(e) => e.stopPropagation()}>
        <div className="settings-nav">
          <h3>Settings</h3>
          {tabs.map((t) => (
            <button key={t.id} className={tab === t.id ? 'on' : ''} onClick={() => set({ settingsTab: t.id })}>
              {t.icon} {t.label}
            </button>
          ))}
        </div>
        <div className="settings-main">
          <div className="settings-head">
            <h2>{tabs.find((t) => t.id === tab)?.label}</h2>
            <button className="icon-btn" onClick={close}>
              <X size={16} />
            </button>
          </div>
          <div className="settings-body">
            {tab === 'providers' && (
              <>
                <p className="muted">
                  Use your Claude or ChatGPT subscription, or any server that speaks the OpenAI Chat Completions API. API requests go from the app directly to the provider.
                </p>
                {s.providers.map((p, i) => (
                  <ProviderEditor
                    key={p.id}
                    p={p}
                    onChange={(np) => setS({ ...s, providers: s.providers.map((x, j) => (j === i ? np : x)) })}
                    onDelete={() => setS({ ...s, providers: s.providers.filter((_, j) => j !== i) })}
                  />
                ))}
                <div className="add-provider">
                  <Plus size={14} />
                  <select
                    value=""
                    onChange={(e) => {
                      const preset = PRESETS.find((x) => x.name === e.target.value)
                      if (preset) setS({ ...s, providers: [...s.providers, { id: uid(), name: preset.name, baseUrl: preset.baseUrl, apiKey: '', kind: preset.kind }] })
                    }}
                  >
                    <option value="">Add a provider…</option>
                    {PRESETS.map((x) => (
                      <option key={x.name}>{x.name}</option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {tab === 'models' && (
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
            )}

            {tab === 'learning' && (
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
            )}

            {tab === 'editor' && (
              <>
                <div className="row2">
                  <label>
                    Font size
                    <input type="number" min={9} max={28} value={s.editor.fontSize} onChange={(e) => setS({ ...s, editor: { ...s.editor, fontSize: +e.target.value } })} />
                  </label>
                  <label>
                    Tab size
                    <input type="number" min={1} max={8} value={s.editor.tabSize} onChange={(e) => setS({ ...s, editor: { ...s.editor, tabSize: +e.target.value } })} />
                  </label>
                </div>
                <label>
                  Font family
                  <input value={s.editor.fontFamily} onChange={(e) => setS({ ...s, editor: { ...s.editor, fontFamily: e.target.value } })} />
                </label>
                <label className="check">
                  <input type="checkbox" checked={s.editor.minimap} onChange={(e) => setS({ ...s, editor: { ...s.editor, minimap: e.target.checked } })} />
                  <span>Show minimap</span>
                </label>
                <label className="check">
                  <input type="checkbox" checked={s.editor.languageServers !== false} onChange={(e) => setS({ ...s, editor: { ...s.editor, languageServers: e.target.checked } })} />
                  <span>
                    Language servers <small>Autocomplete, errors as you type, ⌘-click to go to a definition, docs on hover and quick fixes, for Swift (Xcode's sourcekit-lsp) and TypeScript / JavaScript.</small>
                  </span>
                </label>
                <label className="check">
                  <input type="checkbox" checked={s.editor.inlayHints !== false} onChange={(e) => setS({ ...s, editor: { ...s.editor, inlayHints: e.target.checked } })} />
                  <span>
                    Show inferred types <small>Faint labels such as <code>: Double</code> after names, showing the type the language worked out for you.</small>
                  </span>
                </label>
                <label className="check">
                  <input type="checkbox" checked={s.editor.wordWrap} onChange={(e) => setS({ ...s, editor: { ...s.editor, wordWrap: e.target.checked } })} />
                  <span>Word wrap</span>
                </label>
              </>
            )}
          </div>
          <div className="settings-foot">
            <button className="btn" onClick={close}>
              Cancel
            </button>
            <button className="btn primary" onClick={save}>
              Save
            </button>
          </div>
        </div>
      </div>
    </div>
  )
}
