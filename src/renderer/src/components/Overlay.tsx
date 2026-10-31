import { useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useStore, set, get, basename, rel, resolvePath } from '../store'
import { commands } from '../commands'
import { listWorkspaceFiles, openFile } from '../editor/workspace'
import FileIcon from './FileIcon'

interface Item {
  key: string
  label: string
  detail?: string
  keys?: string
  icon?: ReactNode
  run: () => void
}

// Fuzzy subsequence match; returns a score (higher is better) or -1.
function score(q: string, text: string): number {
  if (!q) return 0
  const t = text.toLowerCase()
  const s = q.toLowerCase()
  const idx = t.indexOf(s)
  if (idx >= 0) return 1000 - idx - t.length * 0.1
  let ti = 0
  let total = 0
  let streak = 0
  for (const ch of s) {
    const found = t.indexOf(ch, ti)
    if (found < 0) return -1
    streak = found === ti ? streak + 1 : 0
    total += 10 + streak * 5 - (found - ti)
    ti = found + 1
  }
  return total - t.length * 0.1
}

export default function Overlay() {
  const overlay = useStore((s) => s.overlay)
  const [q, setQ] = useState('')
  const [files, setFiles] = useState<string[]>([])
  const [sel, setSel] = useState(0)
  const listRef = useRef<HTMLDivElement>(null)
  const mode = overlay === 'palette' || q.startsWith('>') ? 'commands' : 'files'

  useEffect(() => {
    setQ(overlay === 'palette' ? '>' : '')
    setSel(0)
    if (overlay === 'quickOpen' && get().root) listWorkspaceFiles().then(setFiles)
  }, [overlay])

  const items: Item[] = useMemo(() => {
    if (mode === 'commands') {
      const query = q.replace(/^>\s*/, '')
      return commands
        .map((c) => ({ c, s: score(query, c.label) }))
        .filter((x) => x.s >= 0)
        .sort((a, b) => b.s - a.s)
        .map(({ c }) => ({ key: c.id, label: c.label, keys: c.keys, run: c.run }))
    }
    const recent = get().tabs.map(rel)
    const pool = q ? files : [...recent.reverse(), ...files.filter((f) => !recent.includes(f))]
    return pool
      .map((f) => ({ f, s: q ? Math.max(score(q, basename(f)) * 1.5, score(q, f)) : 0 }))
      .filter((x) => x.s >= 0)
      .sort((a, b) => b.s - a.s)
      .slice(0, 60)
      .map(({ f }) => ({
        key: f,
        label: basename(f),
        detail: f.includes('/') ? f.slice(0, f.lastIndexOf('/')) : '',
        icon: <FileIcon name={basename(f)} />,
        run: () => openFile(resolvePath(f))
      }))
  }, [q, files, mode])

  useEffect(() => {
    listRef.current?.querySelector('.sel')?.scrollIntoView({ block: 'nearest' })
  }, [sel])

  if (overlay !== 'quickOpen' && overlay !== 'palette') return null
  const close = () => set({ overlay: null })
  const choose = (i: Item | undefined) => {
    close()
    i?.run()
  }

  return (
    <div className="overlay-backdrop" onMouseDown={close}>
      <div className="palette" onMouseDown={(e) => e.stopPropagation()}>
        <input
          autoFocus
          value={q}
          placeholder={mode === 'commands' ? 'Type a command' : get().root ? 'Search files by name (type > for commands)' : 'Open a folder first (type > for commands)'}
          onChange={(e) => {
            setQ(e.target.value)
            setSel(0)
          }}
          onKeyDown={(e) => {
            if (e.key === 'Escape') close()
            else if (e.key === 'ArrowDown') (e.preventDefault(), setSel((s) => Math.min(items.length - 1, s + 1)))
            else if (e.key === 'ArrowUp') (e.preventDefault(), setSel((s) => Math.max(0, s - 1)))
            else if (e.key === 'Enter') choose(items[sel])
          }}
        />
        <div className="palette-list" ref={listRef}>
          {items.map((it, i) => (
            <div key={it.key} className={'palette-item' + (i === sel ? ' sel' : '')} onMouseEnter={() => setSel(i)} onClick={() => choose(it)}>
              {it.icon}
              <span className="label">{it.label}</span>
              {it.detail && <span className="detail">{it.detail}</span>}
              {it.keys && <kbd>{it.keys}</kbd>}
            </div>
          ))}
          {!items.length && <div className="palette-empty">No matches</div>}
        </div>
      </div>
    </div>
  )
}
