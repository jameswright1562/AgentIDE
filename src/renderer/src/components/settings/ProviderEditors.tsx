// The card for one provider in Settings: a Claude/ChatGPT subscription, a local llama.cpp server,
// or an API provider with a base URL and key. ProviderEditor picks the right one.
import { useEffect, useState } from 'react'
import { Trash2, RefreshCw, Check, Eye, EyeOff } from 'lucide-react'
import type { SubStatus, Provider } from '@shared/types'
import { toast } from '../../store'
import { fetchModels, providerKey, useModelLists } from '../../ai/models'
import { runInPanel } from '../../run'
import { isFim, isSub } from './providerKinds'
import { FimState, START_FIM, useFimStatus } from './FimStatus'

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

export function ProviderEditor({ p, onChange, onDelete }: { p: Provider; onChange: (p: Provider) => void; onDelete: () => void }) {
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
