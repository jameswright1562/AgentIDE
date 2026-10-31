import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import { Check, ChevronDown, Loader2, RefreshCw, Search, AlertTriangle, Plus } from 'lucide-react'
import type { Provider } from '@shared/types'
import { fetchModels, providerKey, useModelLists } from '../ai/models'

interface Props {
  providers: Provider[] // one provider (settings) or all of them (quick switcher)
  providerId: string
  model: string
  onChange: (providerId: string, model: string) => void
  variant?: 'field' | 'pill'
  title?: string
}

type Row = { kind: 'model'; providerId: string; model: string } | { kind: 'custom'; providerId: string; model: string }

// Searchable dropdown of the models each provider offers. You can still type any model name.
export default function ModelSelect({ providers, providerId, model, onChange, variant = 'field', title }: Props) {
  const [open, setOpen] = useState(false)
  const [q, setQ] = useState('')
  const [sel, setSel] = useState(0)
  const [pos, setPos] = useState<{ left: number; top?: number; bottom?: number; width: number; maxHeight: number } | null>(null)
  const trigger = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLDivElement>(null)
  const lists = useModelLists()
  const current = providers.find((p) => p.id === providerId)

  // Load lists as soon as the picker is shown so it's ready when opened.
  useEffect(() => {
    providers.forEach((p) => fetchModels(p))
  }, [providers.map(providerKey).join(',')])

  useLayoutEffect(() => {
    if (!open || !trigger.current) return
    const r = trigger.current.getBoundingClientRect()
    const width = Math.max(r.width, 340)
    const left = Math.max(8, Math.min(r.left, window.innerWidth - width - 8))
    const below = window.innerHeight - r.bottom - 12
    const above = r.top - 12
    if (below >= 260 || below >= above) setPos({ left, top: r.bottom + 4, width, maxHeight: Math.min(420, below) })
    else setPos({ left, bottom: window.innerHeight - r.top + 4, width, maxHeight: Math.min(420, above) })
  }, [open])

  useEffect(() => {
    if (!open) return
    setQ('')
    setSel(0)
    const close = (e: MouseEvent) => {
      if (!(e.target as HTMLElement).closest('.model-menu') && !trigger.current?.contains(e.target as Node)) setOpen(false)
    }
    window.addEventListener('mousedown', close, true)
    return () => window.removeEventListener('mousedown', close, true)
  }, [open])

  const groups = useMemo(() => {
    // every word must appear, so "google e4b" finds google/gemma-4-e4b
    const words = q.trim().toLowerCase().split(/\s+/).filter(Boolean)
    return providers.map((p) => {
      const l = lists[providerKey(p)]
      const models = (l?.models || []).filter((m) => words.every((w) => m.toLowerCase().includes(w)))
      return { p, list: l, models }
    })
  }, [providers, lists, q])

  const rows: Row[] = useMemo(() => {
    const r: Row[] = []
    for (const g of groups) for (const m of g.models) r.push({ kind: 'model', providerId: g.p.id, model: m })
    const typed = q.trim()
    if (typed && !r.some((x) => x.model === typed)) r.push({ kind: 'custom', providerId: providerId || providers[0]?.id, model: typed })
    return r
  }, [groups, q, providerId, providers])

  useEffect(() => {
    listRef.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  const choose = (row: Row | undefined) => {
    if (!row) return
    onChange(row.providerId, row.model)
    setOpen(false)
  }

  let index = -1
  const rowEl = (row: Row) => {
    index++
    const i = index
    const active = row.providerId === providerId && row.model === model
    return (
      <div
        key={row.kind + row.providerId + row.model}
        className={'model-row' + (i === sel ? ' sel' : '') + (active ? ' active' : '')}
        onMouseEnter={() => setSel(i)}
        onMouseDown={(e) => e.preventDefault()}
        onClick={() => choose(row)}
      >
        {row.kind === 'custom' ? <Plus size={13} /> : active ? <Check size={13} /> : <span className="model-row-space" />}
        <span className="model-name">{row.kind === 'custom' ? `Use “${row.model}”` : row.model}</span>
      </div>
    )
  }

  return (
    <>
      <button
        ref={trigger}
        type="button"
        className={variant === 'pill' ? 'model-pill' : 'model-field'}
        title={`${title || 'Choose model'}${current ? ` (${current.name})` : ''}`}
        onClick={() => setOpen(!open)}
      >
        <span className="model-current">{model || 'Choose a model'}</span>
        <ChevronDown size={12} className="model-chev" />
      </button>
      {open &&
        pos &&
        createPortal(
          <div className="model-menu" style={{ left: pos.left, top: pos.top, bottom: pos.bottom, width: pos.width, maxHeight: pos.maxHeight }}>
            <div className="model-search">
              <Search size={13} />
              <input
                autoFocus
                value={q}
                placeholder="Search models, or type any name"
                onChange={(e) => {
                  setQ(e.target.value)
                  setSel(0)
                }}
                onKeyDown={(e) => {
                  if (e.key === 'Escape') (e.stopPropagation(), setOpen(false))
                  else if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(rows.length - 1, s + 1)))
                  else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)))
                  else if (e.key === 'Enter') (e.preventDefault(), choose(rows[sel]))
                }}
              />
            </div>
            <div className="model-list" ref={listRef}>
              {groups.map(({ p, list, models }) => (
                <div key={p.id} className="model-group">
                  {(providers.length > 1 || list?.status !== 'ok') && (
                    <div className="model-group-head">
                      <span>{p.name}</span>
                      {list?.status === 'loading' && <Loader2 size={12} className="spin" />}
                      <button title="Refresh list" onMouseDown={(e) => e.preventDefault()} onClick={() => fetchModels(p, true)}>
                        <RefreshCw size={11} />
                      </button>
                    </div>
                  )}
                  {list?.status === 'error' && (
                    <div className="model-error">
                      <AlertTriangle size={12} />
                      <span>{/401|unauthor|api key/i.test(list.error || '') ? 'Add an API key in AI Providers to list models.' : `Couldn't load models: ${list.error?.slice(0, 120)}`}</span>
                    </div>
                  )}
                  {list?.status === 'ok' && !models.length && !q && <div className="model-empty">No models found.</div>}
                  {models.map((m) => rowEl({ kind: 'model', providerId: p.id, model: m }))}
                </div>
              ))}
              {rows.filter((r) => r.kind === 'custom').map(rowEl)}
            </div>
          </div>,
          document.body
        )}
    </>
  )
}
