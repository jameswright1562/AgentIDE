// Inline ("ghost text") suggestions from a chat model: the prompt and the clean-up of its answer.
// Shared by the app's Monaco editor and the VS Code extension. Local FIM models use src/shared/fim.ts.
import type { ChatMessage, LearningProfile } from '../shared/types'

const FENCE = /^```[\w+-]*\n?|\n?```\s*$/g

// Characters of code sent before and after the cursor.
export const INLINE_PREFIX = 4000
export const INLINE_SUFFIX = 1500

// Don't suggest in the middle of a word, or when the rest of the line already has code.
export function inlineWanted(prefixLine: string, afterCursor: string): boolean {
  if (/\w$/.test(prefixLine) && /^\w/.test(afterCursor)) return false
  return !afterCursor.trim() || /^[)\]}"'`;,\s]*$/.test(afterCursor)
}

export function inlineMessages(o: { path: string; languageId: string; prefix: string; suffix: string; mode: 'line' | 'block'; learning?: LearningProfile }): ChatMessage[] {
  const L = o.learning
  return [
    {
      role: 'system',
      content:
        'You are a code completion engine in an IDE. You get a file with a <CURSOR> marker. Reply with ONLY the exact text to insert at <CURSOR>: no explanations, no markdown, no code fences, and never repeat text that is already before or after the cursor. ' +
        (o.mode === 'line' ? 'Complete only the rest of the current line (or the next line if the current one is finished). ' : 'You may complete up to ~12 lines, e.g. a whole block or function body. ') +
        (L?.enabled ? `The user is learning ${L.language}: prefer idiomatic, simple code. ` : '') +
        'If no completion makes sense, reply with nothing.'
    },
    { role: 'user', content: `File: ${o.path} (${o.languageId})\n\n${o.prefix}<CURSOR>${o.suffix}` }
  ]
}

export function cleanCompletion(text: string, prefixLine: string, suffix: string, mode: 'line' | 'block'): string {
  let t = text.replace(FENCE, '')
  t = t.replace(/<\|?cursor\|?>/gi, '')
  // models sometimes repeat the current line
  const trimmedPrefix = prefixLine.trimStart()
  if (trimmedPrefix && t.trimStart().startsWith(trimmedPrefix)) t = t.trimStart().slice(trimmedPrefix.length)
  if (mode === 'line') {
    const nl = t.indexOf('\n')
    if (nl === 0) {
      // completing onto the next line: allow one line
      const second = t.slice(1).split('\n')[0]
      t = second.trim() ? '\n' + second : ''
    } else if (nl > 0) t = t.slice(0, nl)
  } else {
    t = t.split('\n').slice(0, 14).join('\n')
  }
  // avoid duplicating what's already right after the cursor
  const after = suffix.split('\n')[0]
  if (after.trim() && t.endsWith(after.trim())) t = t.slice(0, t.length - after.trim().length)
  return t.trimEnd() === '' ? '' : t.replace(/\s+$/, (m) => (m.includes('\n') ? '' : m))
}

// Recent answers, so moving back to a spot you've just been doesn't ask the model again.
export class SuggestionCache {
  private map = new Map<string, string>()
  constructor(private size = 100) {}
  get = (key: string): string | undefined => this.map.get(key)
  set(key: string, text: string): void {
    this.map.delete(key)
    this.map.set(key, text)
    if (this.map.size > this.size) this.map.delete(this.map.keys().next().value!)
  }
}
