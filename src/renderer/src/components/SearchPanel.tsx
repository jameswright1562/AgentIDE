import { useEffect, useRef, useState, type ReactNode } from 'react'
import { CaseSensitive, Regex } from 'lucide-react'
import type { SearchHit } from '@shared/types'
import { useStore, rel, basename } from '../store'
import { openFile, searchWorkspace } from '../editor/workspace'
import FileIcon from './FileIcon'

export default function SearchPanel() {
  const root = useStore((s) => s.root)
  const wsKey = useStore((s) => s.wsKey)
  const [q, setQ] = useState('')
  const [cs, setCs] = useState(false)
  const [re, setRe] = useState(false)
  const [hits, setHits] = useState<SearchHit[]>([])
  const [error, setError] = useState('')
  const input = useRef<HTMLInputElement>(null)

  useEffect(() => input.current?.focus(), [])
  useEffect(() => {
    if (!root || !q) return setHits([])
    const t = setTimeout(() => {
      searchWorkspace(q, { regex: re, caseSensitive: cs })
        .then((h) => (setHits(h), setError('')))
        .catch((e) => setError(String(e.message).replace(/^Error invoking remote method '[^']+': /, '')))
    }, 250)
    return () => clearTimeout(t)
  }, [q, cs, re, root, wsKey])

  const groups = new Map<string, SearchHit[]>()
  for (const h of hits) groups.set(h.path, [...(groups.get(h.path) || []), h])

  const highlight = (text: string) => {
    try {
      const rx = new RegExp(re ? q : q.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), cs ? 'g' : 'gi')
      const parts: (string | ReactNode)[] = []
      let last = 0
      for (const m of text.matchAll(rx)) {
        if (!m[0]) break
        parts.push(text.slice(last, m.index), <mark key={m.index}>{m[0]}</mark>)
        last = m.index! + m[0].length
      }
      parts.push(text.slice(last))
      return parts
    } catch {
      return text
    }
  }

  return (
    <div className="search-panel">
      <div className="side-header">
        <span>Search</span>
      </div>
      <div className="search-box">
        <input ref={input} value={q} placeholder={root ? 'Search in files' : 'Open a folder to search'} disabled={!root} onChange={(e) => setQ(e.target.value)} />
        <button className={cs ? 'on' : ''} title="Match case" onClick={() => setCs(!cs)}>
          <CaseSensitive size={15} />
        </button>
        <button className={re ? 'on' : ''} title="Regular expression" onClick={() => setRe(!re)}>
          <Regex size={14} />
        </button>
      </div>
      {error && <div className="search-error">{error}</div>}
      {q && !error && (
        <div className="search-summary">
          {hits.length} result{hits.length === 1 ? '' : 's'} in {groups.size} file{groups.size === 1 ? '' : 's'}
        </div>
      )}
      <div className="search-results">
        {[...groups].map(([path, list]) => (
          <div key={path} className="search-group">
            <div className="search-file" title={path}>
              <FileIcon name={basename(path)} />
              <b>{basename(path)}</b>
              <span>{rel(path).split('/').slice(0, -1).join('/')}</span>
              <em>{list.length}</em>
            </div>
            {list.slice(0, 50).map((h) => (
              <div key={h.line} className="search-hit" onClick={() => openFile(h.path, { line: h.line })}>
                <span className="ln">{h.line}</span>
                <span className="txt">{highlight(h.text.trim())}</span>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  )
}
