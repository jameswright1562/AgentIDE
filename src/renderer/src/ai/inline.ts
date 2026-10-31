// Ghost-text completions as you type (Tab to accept) and ⌘K inline edits.
import { monaco } from '../monaco'
import type { Settings } from '@shared/types'
import { get, set, uid, rel, toast } from '../store'
import { fimSuggest, isFim } from './fim'
import { addAnnotation } from '../editor/annotations'
import { INLINE_PREFIX, INLINE_SUFFIX, SuggestionCache, cleanCompletion, inlineMessages, inlineWanted } from '../../../core/inline'

// Recent answers, so moving back to a spot you've just been doesn't ask the model again.
const cache = new SuggestionCache(100)

// Only one request at a time: a new one cancels the last, so slow local models never build a queue.
let inflight: string | null = null
// After a failure, stay quiet for a bit instead of retrying (and toasting) on every keystroke.
let pausedUntil = 0
const PAUSE_MS = 30_000

const isLocal = (url: string) => /localhost|127\.0\.0\.1|\[::1\]/.test(url)

// A chat model asked for the text at the cursor (OpenAI-style APIs and local chat servers).
async function chatSuggest(s: Settings, model: monaco.editor.ITextModel, position: monaco.Position, prefix: string, suffix: string, id: string): Promise<string> {
  const lineText = model.getLineContent(position.lineNumber)
  const mode = s.inline.mode === 'block' ? 'block' : 'line'
  const raw = await window.api.complete(id, {
    providerId: s.inline.providerId,
    model: s.inline.model,
    maxTokens: s.inline.maxTokens,
    temperature: 0.1,
    messages: inlineMessages({ path: rel(model.uri.fsPath), languageId: model.getLanguageId(), prefix, suffix, mode, learning: s.learning })
  })
  return cleanCompletion(raw, lineText.slice(0, position.column - 1), suffix, mode)
}

export function registerInline(): monaco.IDisposable {
  return monaco.languages.registerInlineCompletionsProvider('*', {
    debounceDelayMs: 0,
    async provideInlineCompletions(model, position, _context, token) {
      const s = get().settings
      if (!s || s.inline.mode === 'off' || model.uri.scheme !== 'file') return { items: [] }
      const provider = s.providers.find((p) => p.id === s.inline.providerId)
      const fim = isFim(provider)
      if (!fim && !s.inline.model) return { items: [] }

      const full = model.getValue()
      const offset = model.getOffsetAt(position)
      const prefix = full.slice(Math.max(0, offset - INLINE_PREFIX), offset)
      const suffix = full.slice(offset, offset + INLINE_SUFFIX)
      const lineText = model.getLineContent(position.lineNumber)
      const prefixLine = lineText.slice(0, position.column - 1)
      const afterCursor = lineText.slice(position.column - 1)
      if (!inlineWanted(prefixLine, afterCursor)) return { items: [] }

      const key = [model.uri.toString(), s.inline.providerId, s.inline.mode, prefix.slice(-400), suffix.slice(0, 100)].join('|')
      const range = new monaco.Range(position.lineNumber, position.column, position.lineNumber, position.column)
      const hit = cache.get(key)
      if (hit !== undefined) return { items: hit ? [{ insertText: hit, range }] : [] }
      if (fim) {
        // Down: stay silent (the status bar says so); watchFim() notices when it is back.
        if (get().fim.up === false) return { items: [] }
      } else {
        if (Date.now() < pausedUntil) return { items: [] }
        // subscription (CLI) providers take seconds per request: too slow for ghost text
        if (provider?.kind && provider.kind !== 'openai') return { items: [] }
        // A local server works through one request at a time; don't make the tutor's reply wait.
        if (get().chatBusy && s.inline.providerId === s.chat.providerId && provider && isLocal(provider.baseUrl)) return { items: [] }
      }

      await new Promise((r) => setTimeout(r, s.inline.debounceMs))
      if (token.isCancellationRequested) return { items: [] }

      const id = uid()
      if (inflight) window.api.abort(inflight)
      inflight = id
      const cancel = token.onCancellationRequested(() => window.api.abort(id))
      set({ inlineBusy: true })
      try {
        const mode = s.inline.mode === 'block' ? 'block' : 'line'
        const text = fim ? await fimSuggest(model, offset, mode, id) : await chatSuggest(s, model, position, prefix, suffix, id)
        if (token.isCancellationRequested || inflight !== id) return { items: [] }
        cache.set(key, text)
        return { items: text ? [{ insertText: text, range }] : [] }
      } catch (e) {
        const msg = (e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '')
        if (fim) {
          set({ fim: { ...get().fim, up: /Can't reach/.test(msg) ? false : get().fim.up, error: msg } })
          return { items: [] }
        }
        if (Date.now() >= pausedUntil) toast(`Inline suggestions paused for 30s: ${msg.slice(0, 140)}`)
        pausedUntil = Date.now() + PAUSE_MS
        return { items: [] }
      } finally {
        cancel.dispose()
        if (inflight === id) {
          inflight = null
          set({ inlineBusy: false })
        }
      }
    },
    disposeInlineCompletions() {}
  })
}

// ⌘K: rewrite the selection (or current line) from an instruction; shown as a note to accept.
export async function inlineEdit(editor: monaco.editor.ICodeEditor, instruction: string): Promise<void> {
  const s = get().settings!
  const model = editor.getModel()
  const sel = editor.getSelection()
  if (!model || !sel) return
  const start = sel.startLineNumber
  const end = sel.isEmpty() ? sel.startLineNumber : sel.endColumn === 1 && sel.endLineNumber > start ? sel.endLineNumber - 1 : sel.endLineNumber
  const original = model.getValueInRange(new monaco.Range(start, 1, end, model.getLineMaxColumn(end)))
  const before = model.getValueInRange(new monaco.Range(Math.max(1, start - 60), 1, start, 1))
  const after = end < model.getLineCount() ? model.getValueInRange(new monaco.Range(end + 1, 1, Math.min(model.getLineCount(), end + 30), 1)) : ''
  set({ inlineBusy: true })
  try {
    const raw = await window.api.complete(uid(), {
      providerId: s.chat.providerId,
      model: s.chat.model,
      cwd: get().root || undefined,
      maxTokens: 2048,
      temperature: 0.2,
      messages: [
        {
          role: 'system',
          content:
            'You rewrite a section of code according to an instruction. Reply with a short explanation (1-3 sentences, Markdown) then the full replacement code for the section in ONE fenced code block. Keep the original indentation. Do not include code from outside the section.'
        },
        {
          role: 'user',
          content: `File: ${rel(model.uri.fsPath)} (${model.getLanguageId()})\n\nCode before the section:\n${before}\n\n<<<SECTION lines ${start}-${end}>>>\n${original}\n<<<END SECTION>>>\n\nCode after:\n${after}\n\nInstruction: ${instruction}`
        }
      ]
    })
    const m = /```[\w+-]*\n([\s\S]*?)```/.exec(raw)
    if (!m) {
      toast('The model did not return code for that edit')
      return
    }
    const explanation = raw.slice(0, m.index).trim() || instruction
    addAnnotation({ path: model.uri.fsPath, startLine: start, endLine: end, kind: 'edit', title: instruction.slice(0, 60), message: explanation, suggestion: m[1].replace(/\n$/, '') })
  } catch (e) {
    toast((e as Error).message.replace(/^Error invoking remote method '[^']+': (Error: )?/, '').slice(0, 200))
  } finally {
    set({ inlineBusy: false })
  }
}
