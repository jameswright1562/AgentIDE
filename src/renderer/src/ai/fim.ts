// Ghost text from a local llama.cpp fill-in-the-middle model (see src/shared/fim.ts for the prompt format).
import type { FimChunk, Provider } from '@shared/types'
import { STOP, cleanFim, fimWindow, fitChunks, topChunk } from '@shared/fim'
import type { monaco } from '../monaco'
import { get, set, folderOf, dirname, toast } from '../store'
import { getModel, isGenerated } from '../editor/workspace'

export const isFim = (p?: Provider) => p?.kind === 'llamacpp-fim'
const LINE_TOKENS = 64 // a line of code rarely needs more; the server stops at the newline anyway

// Training paths are relative to the repo, without the repo's own name.
function repoRel(path: string): string {
  const f = folderOf(path)
  return f && path.startsWith(f.path + '/') ? path.slice(f.path.length + 1) : path.split('/').pop()!
}

// Chunks from other open files in the same folder of the workspace, nearest folder last (it sits closest to the cursor).
function openFileChunks(current: string): FimChunk[] {
  const here = folderOf(current)
  const near = dirname(current)
  const others = get().tabs.filter((p) => p !== current && folderOf(p)?.path === here?.path && !isGenerated(p))
  others.sort((a, b) => Number(dirname(a) === near) - Number(dirname(b) === near))
  const chunks: FimChunk[] = []
  for (const path of others.slice(-2)) {
    const text = getModel(path)?.getValue()
    const chunk = text && topChunk(text)
    if (chunk) chunks.push({ filename: repoRel(path), text: chunk })
  }
  return chunks
}

export async function refreshFim(p: Provider): Promise<boolean> {
  const st = await window.api.fimStatus(p.baseUrl)
  set({ fim: { up: st.up, model: st.model, ms: get().fim.ms, error: st.error } })
  return st.up
}

// While the server is not answering, check quietly now and then so suggestions resume once it starts.
export function watchFim(): () => void {
  const tick = () => {
    const s = get().settings
    const p = s?.providers.find((x) => x.id === s.inline.providerId)
    if (p && isFim(p) && s!.inline.mode !== 'off' && get().fim.up !== true) refreshFim(p)
  }
  tick()
  const t = window.setInterval(tick, 4000)
  return () => window.clearInterval(t)
}

// Existing settings point suggestions at a chat model. Once, if a FIM server is already running, switch to it.
export async function autoSelectFim(): Promise<void> {
  const s = get().settings
  if (!s || s.fimOffered) return
  const p = s.providers.find((x) => isFim(x))
  const next = { ...s, fimOffered: true }
  if (p && !isFim(s.providers.find((x) => x.id === s.inline.providerId)) && (await refreshFim(p))) {
    next.inline = { ...s.inline, providerId: p.id, debounceMs: Math.min(s.inline.debounceMs, 100) }
    window.api.setSettings(next)
    set({ settings: next })
    toast(`Inline suggestions now use your local model (${get().fim.model}). Change it in Settings > Models.`)
    return
  }
  if (p) {
    window.api.setSettings(next)
    set({ settings: next })
  }
}

// What the model should insert at the cursor, ready to show ('' for nothing). Throws if the server cannot be reached.
export async function fimSuggest(model: monaco.editor.ITextModel, offset: number, mode: 'line' | 'block', id: string): Promise<string> {
  const s = get().settings!
  const { prefix, suffix } = fimWindow(model.getValue(), offset)
  const extra = s.inline.openFiles ? fitChunks(openFileChunks(model.uri.fsPath), prefix, suffix) : []
  const r = await window.api.fimComplete(id, {
    providerId: s.inline.providerId,
    prefix,
    suffix,
    extra,
    maxTokens: mode === 'line' ? Math.min(s.inline.maxTokens, LINE_TOKENS) : s.inline.maxTokens,
    stop: mode === 'line' ? ['\n', ...STOP] : STOP
  })
  if (r.ms) set({ fim: { ...get().fim, up: true, ms: r.ms, error: undefined } })
  return cleanFim(r.text, { mode, suffix, cut: r.cut })
}
