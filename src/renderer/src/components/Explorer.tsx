import { useEffect, useState, useCallback } from 'react'
import { ChevronRight, FilePlus, FolderPlus, RefreshCw, FolderOpen, FolderInput } from 'lucide-react'
import type { FileEntry } from '@shared/types'
import { useStore, get, set, basename, dirname, toast, noteVisible, isFolderRoot, folderOf } from '../store'
import { openFile, closeTab, openWorkspaceFile, removeFolderFromWorkspace, workspaceName } from '../editor/workspace'
import { pickFolder, pickFolderToAdd } from '../commands'
import FileIcon from './FileIcon'

const expanded = new Set<string>()
const seenRoots = new Set<string>() // workspace folders start expanded the first time they're shown
const clean = (e: unknown) => (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')

type Menu = { x: number; y: number; entry: FileEntry } | null
type Pending = { parent: string; kind: 'file' | 'dir' } | { rename: string } | null

function NameInput({ initial, onDone }: { initial: string; onDone: (v: string | null) => void }) {
  const [v, setV] = useState(initial)
  return (
    <input
      className="tree-input"
      autoFocus
      value={v}
      onFocus={(e) => e.target.setSelectionRange(0, initial.lastIndexOf('.') > 0 ? initial.lastIndexOf('.') : initial.length)}
      onChange={(e) => setV(e.target.value)}
      onBlur={() => onDone(v.trim() || null)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onDone(v.trim() || null)
        if (e.key === 'Escape') onDone(null)
      }}
    />
  )
}

function Node({ entry, depth, pending, setPending, setMenu }: { entry: FileEntry; depth: number; pending: Pending; setPending: (p: Pending) => void; setMenu: (m: Menu) => void }) {
  const [open, setOpen] = useState(expanded.has(entry.path))
  const [children, setChildren] = useState<FileEntry[] | null>(null)
  const fsVersion = useStore((s) => s.fsVersion)
  const active = useStore((s) => s.activePath)
  const dirty = useStore((s) => s.dirty[entry.path])
  const notes = useStore((s) => s.annotations.filter((a) => noteVisible(a, s.plan) && (entry.isDir ? a.path.startsWith(entry.path + '/') : a.path === entry.path)).length)

  const load = useCallback(() => {
    window.api.readDir(entry.path).then(setChildren).catch(() => setChildren([]))
  }, [entry.path])

  useEffect(() => {
    if (open) load()
  }, [open, fsVersion, load])

  // auto-expand when the tutor creates something inside
  useEffect(() => {
    if (pending && 'parent' in pending && pending.parent === entry.path && !open) {
      expanded.add(entry.path)
      setOpen(true)
    }
  }, [pending])

  const renaming = pending && 'rename' in pending && pending.rename === entry.path
  const pad = 8 + depth * 14

  return (
    <>
      <div
        className={'tree-row' + (active === entry.path ? ' active' : '') + (depth === 0 && isFolderRoot(entry.path) ? ' tree-root' : '')}
        style={{ paddingLeft: pad }}
        onClick={() => {
          if (entry.isDir) {
            const next = !open
            next ? expanded.add(entry.path) : expanded.delete(entry.path)
            setOpen(next)
          } else openFile(entry.path)
        }}
        onContextMenu={(e) => {
          e.preventDefault()
          setMenu({ x: e.clientX, y: e.clientY, entry })
        }}
      >
        {entry.isDir ? <ChevronRight size={13} className={'chev' + (open ? ' open' : '')} /> : <span className="chev-space" />}
        <FileIcon name={entry.name} dir={entry.isDir} open={open} />
        {renaming ? (
          <NameInput
            initial={entry.name}
            onDone={async (v) => {
              setPending(null)
              if (!v || v === entry.name) return
              const to = dirname(entry.path) + '/' + v
              try {
                await window.api.rename(entry.path, to)
                if (get().tabs.includes(entry.path)) {
                  closeTab(entry.path)
                  openFile(to)
                }
                set({ fsVersion: get().fsVersion + 1 })
              } catch (e) {
                toast(clean(e))
              }
            }}
          />
        ) : (
          <span className={'tree-name' + (dirty ? ' dirty' : '')}>{entry.name}</span>
        )}
        {notes > 0 && <span className="tree-badge" title="Tutor notes">{notes}</span>}
      </div>
      {entry.isDir && open && (
        <>
          {pending && 'parent' in pending && pending.parent === entry.path && (
            <div className="tree-row" style={{ paddingLeft: pad + 14 }}>
              <span className="chev-space" />
              <FileIcon name="x" dir={pending.kind === 'dir'} />
              <NameInput initial="" onDone={(v) => createEntry(entry.path, pending.kind, v, setPending)} />
            </div>
          )}
          {children?.map((c) => <Node key={c.path} entry={c} depth={depth + 1} pending={pending} setPending={setPending} setMenu={setMenu} />)}
        </>
      )}
    </>
  )
}

async function createEntry(parent: string, kind: 'file' | 'dir', name: string | null, setPending: (p: Pending) => void) {
  setPending(null)
  if (!name) return
  const p = parent + '/' + name
  try {
    if (kind === 'dir') await window.api.createDir(p)
    else {
      await window.api.createFile(p, '')
      openFile(p)
    }
    set({ fsVersion: get().fsVersion + 1 })
  } catch (e) {
    toast(clean(e))
  }
}

export default function Explorer() {
  const root = useStore((s) => s.root)
  const folders = useStore((s) => s.folders)
  const multi = folders.length > 1
  const fsVersion = useStore((s) => s.fsVersion)
  const [items, setItems] = useState<FileEntry[]>([])
  const [menu, setMenu] = useState<Menu>(null)
  const [pending, setPending] = useState<Pending>(null)

  useEffect(() => {
    if (root) window.api.readDir(root).then(setItems).catch(() => setItems([]))
  }, [root, fsVersion])

  useEffect(() => {
    const close = () => setMenu(null)
    window.addEventListener('click', close)
    return () => window.removeEventListener('click', close)
  }, [])

  if (!root)
    return (
      <div className="side-empty">
        <p>No folder open.</p>
        <button className="btn primary" onClick={pickFolder}>
          <FolderOpen size={14} /> Open Folder
        </button>
      </div>
    )

  const targetDir = () => {
    const a = get().activePath
    return a && folderOf(a) ? dirname(a) : root
  }
  for (const f of folders) if (!seenRoots.has(f.path)) (seenRoots.add(f.path), expanded.add(f.path))

  return (
    <div className="explorer">
      <div className="side-header">
        <span title={folders.map((f) => f.path).join('\n')}>{workspaceName()}</span>
        <div className="side-actions">
          <button title="New File" onClick={() => setPending({ parent: targetDir(), kind: 'file' })}>
            <FilePlus size={15} />
          </button>
          <button title="New Folder" onClick={() => setPending({ parent: targetDir(), kind: 'dir' })}>
            <FolderPlus size={15} />
          </button>
          <button title="Add Folder to Workspace…" onClick={pickFolderToAdd}>
            <FolderInput size={15} />
          </button>
          <button title="Refresh" onClick={() => set({ fsVersion: fsVersion + 1 })}>
            <RefreshCw size={14} />
          </button>
        </div>
      </div>
      <div
        className="file-tree"
        onContextMenu={(e) => {
          if (e.target === e.currentTarget && !multi) {
            e.preventDefault()
            setMenu({ x: e.clientX, y: e.clientY, entry: { name: basename(root), path: root, isDir: true } })
          }
        }}
      >
        {!multi && pending && 'parent' in pending && pending.parent === root && (
          <div className="tree-row" style={{ paddingLeft: 8 }}>
            <span className="chev-space" />
            <FileIcon name="x" dir={pending.kind === 'dir'} />
            <NameInput initial="" onDone={(v) => createEntry(root, pending.kind, v, setPending)} />
          </div>
        )}
        {multi
          ? folders.map((f) => <Node key={f.path} entry={{ name: f.name, path: f.path, isDir: true }} depth={0} pending={pending} setPending={setPending} setMenu={setMenu} />)
          : items.map((e) => <Node key={e.path} entry={e} depth={0} pending={pending} setPending={setPending} setMenu={setMenu} />)}
      </div>
      {menu && (
        <div className="ctx-menu" style={{ left: menu.x, top: menu.y }}>
          {menu.entry.isDir && (
            <>
              <button onClick={() => setPending({ parent: menu.entry.path, kind: 'file' })}>New File</button>
              <button onClick={() => setPending({ parent: menu.entry.path, kind: 'dir' })}>New Folder</button>
              <hr />
            </>
          )}
          {!isFolderRoot(menu.entry.path) && <button onClick={() => setPending({ rename: menu.entry.path })}>Rename</button>}
          {menu.entry.name.endsWith('.code-workspace') && <button onClick={() => openWorkspaceFile(menu.entry.path)}>Open as Workspace</button>}
          <button onClick={() => navigator.clipboard.writeText(menu.entry.path)}>Copy Path</button>
          <button onClick={() => window.api.reveal(menu.entry.path)}>Reveal in Finder</button>
          {multi && isFolderRoot(menu.entry.path) && (
            <>
              <hr />
              <button onClick={() => removeFolderFromWorkspace(menu.entry.path)}>Remove Folder from Workspace</button>
            </>
          )}
          {!isFolderRoot(menu.entry.path) && (
            <>
              <hr />
              <button
                className="danger"
                onClick={async () => {
                  if (!confirm(`Move "${menu.entry.name}" to the Bin?`)) return
                  for (const t of get().tabs) if (t === menu.entry.path || t.startsWith(menu.entry.path + '/')) closeTab(t)
                  await window.api.trash(menu.entry.path)
                  set({ fsVersion: get().fsVersion + 1 })
                }}
              >
                Move to Bin
              </button>
            </>
          )}
        </div>
      )}
    </div>
  )
}
