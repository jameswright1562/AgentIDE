// Prompt pieces and clean-up for the local llama.cpp fill-in-the-middle (FIM) model.
//
// The model (~/model-train) was trained on exactly what llama.cpp's /infill endpoint builds:
//   <|repo_name|>myproject\n
//   <|file_sep|>{path}\n{chunk of another file}   (0-3 times, paths relative to the repo root)
//   <|file_sep|>filename\n                          (literally "filename": /infill never sends the real name)
//   <|fim_prefix|>{prefix}<|fim_suffix|>{suffix}<|fim_middle|>
// so we send prefix, suffix and extra chunks to /infill and let the server add the wrapper.
// This file has no imports so it also runs under plain Node for tests.

import type { FimChunk } from './types'

// Window around the gap, as in scripts/build_dataset.py (MAX_PREFIX_CHARS / MAX_SUFFIX_CHARS).
export const PREFIX_CHARS = 3600
export const SUFFIX_CHARS = 1200
// Extra files, as in training: chunks of 8-64 lines, at most 3, and 2048 tokens in all.
export const CHUNK_LINES = 64
export const MIN_CHUNK_LINES = 8
export const MAX_CHUNKS = 2
const TOKEN_BUDGET = 2048
const CHARS_PER_TOKEN = 4 // measured on these repos (4.2-4.5); training trimmed by real token counts

export const STOP = ['<|endoftext|>', '<|fim_pad|>', '<|fim_prefix|>', '<|fim_suffix|>', '<|fim_middle|>', '<|file_sep|>', '<|repo_name|>']
export const BLOCK_LINES = 12

// Raw character window, not snapped to lines: that is how training cut it.
export function fimWindow(text: string, offset: number): { prefix: string; suffix: string } {
  return { prefix: text.slice(Math.max(0, offset - PREFIX_CHARS), offset), suffix: text.slice(offset, offset + SUFFIX_CHARS) }
}

// What the server turns a request into (mirrors format_prompt_infill in llama.cpp). Used by tests.
export function renderInfill(prefix: string, suffix: string, extra: FimChunk[]): string {
  const chunks = extra.map((c) => `<|file_sep|>${c.filename}\n${c.text}`).join('')
  return `<|repo_name|>myproject\n${chunks}<|file_sep|>filename\n<|fim_prefix|>${prefix}<|fim_suffix|>${suffix}<|fim_middle|>`
}

// Up to CHUNK_LINES whole lines from the top of a file, ending with a newline. Taking the top keeps
// the chunk the same from one keystroke to the next, so the server's prompt cache stays valid.
export function topChunk(text: string): string | null {
  const lines = text.split('\n').slice(0, CHUNK_LINES)
  if (lines.length < MIN_CHUNK_LINES || !lines.join('').trim()) return null
  return lines.join('\n') + '\n'
}

// Keep the newest chunks that fit what is left of the token budget after prefix and suffix.
// Oldest lines go first, like fit_header() in training.
export function fitChunks(chunks: FimChunk[], prefix: string, suffix: string): FimChunk[] {
  let room = TOKEN_BUDGET * CHARS_PER_TOKEN - prefix.length - suffix.length - 80
  const kept: FimChunk[] = []
  for (const c of [...chunks].reverse()) {
    const cost = c.filename.length + c.text.length + 16
    if (cost <= room) {
      kept.unshift(c)
      room -= cost
      continue
    }
    const lines = c.text.split('\n').slice(0, -1)
    const fit = Math.floor((room - c.filename.length - 16) / Math.max(1, c.text.length / Math.max(1, lines.length)))
    if (fit >= MIN_CHUNK_LINES) kept.unshift({ filename: c.filename, text: lines.slice(0, fit).join('\n') + '\n' })
    break
  }
  return kept
}

// A block that runs on into the code already below the cursor is re-typing the file: stop before that line.
// A line only counts as existing code if it is the first line after the cursor, or the next one matches too
// (a line that merely appears somewhere further down is a fair suggestion).
function cutAtExistingCode(lines: string[], suffix: string): string[] {
  const below = suffix.split('\n').map((l) => l.trim()).filter(Boolean)
  const mine = lines.map((l) => l.trim())
  const repeats = (i: number) => {
    const at = mine[i].length >= 10 ? below.indexOf(mine[i]) : -1
    if (at < 0) return false
    const next = mine.slice(i + 1).find(Boolean)
    return at === 0 || (next !== undefined && next === below[at + 1])
  }
  const i = lines.findIndex((_, n) => n > 0 && repeats(n))
  return i < 0 ? lines : lines.slice(0, i)
}

function dropLastPartialLine(text: string): string {
  const i = text.lastIndexOf('\n')
  return i < 0 ? text : text.slice(0, i)
}

// Turn the raw completion into what we show as ghost text ('' means show nothing).
export function cleanFim(raw: string, o: { mode: 'line' | 'block'; suffix: string; cut: boolean }): string {
  let t = raw
  const special = t.indexOf('<|')
  if (special >= 0) t = t.slice(0, special)
  t = t.replace(/\r\n/g, '\n')
  if (o.mode === 'line') t = t.split('\n')[0]
  else {
    if (o.cut) t = dropLastPartialLine(t) // stopped by the token limit mid-line
    t = cutAtExistingCode(t.split('\n'), o.suffix).slice(0, BLOCK_LINES).join('\n')
  }
  t = t.split('\n').map((l) => l.replace(/[ \t]+$/, '')).join('\n').replace(/\n+$/, '')
  if (!t.trim()) return ''
  // Nothing new if it only repeats the code already after the cursor (e.g. a closing bracket).
  if (o.suffix.trimStart().startsWith(t.trim())) return ''
  const after = o.suffix.split('\n')[0].trim()
  if (after && t.endsWith(after)) t = t.slice(0, t.length - after.length).replace(/[ \t]+$/, '')
  return t.trim() ? t : ''
}
