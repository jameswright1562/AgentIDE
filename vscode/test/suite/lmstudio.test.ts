// Plumbing against a real (small, sometimes sloppy) local model in LM Studio. Skipped when LM Studio isn't running.
import * as assert from 'assert'
import type { TutorApi } from '../../src/extension'
import { api, reset, toolRows, useProvider, lastAssistant } from './util'

const URL = 'http://localhost:1234/v1'
const MODEL = 'google/gemma-4-e4b'

describe('LM Studio (' + MODEL + ')', function () {
  this.timeout(240_000)
  let a: TutorApi
  let restore: () => Promise<void>

  before(async function () {
    a = await api()
    const up = await fetch(`${URL}/models`, { signal: AbortSignal.timeout(3000) }).then((r) => r.ok, () => false)
    if (!up) return this.skip()
    restore = await useProvider(a, { id: 'lmstudio', name: 'LM Studio (local)', baseUrl: URL }, MODEL)
  })
  beforeEach(() => reset(a))
  after(async () => {
    await restore?.()
    await reset(a)
  })

  const summary = () => a.chat.entries().map((e) => (e.role === 'tool' ? `tool:${e.label}` : e.role === 'assistant' ? `assistant:${e.content.slice(0, 80).replace(/\n/g, ' ')}` : e.role))

  it('answers a plain question (streaming works)', async () => {
    await a.chat.ask('Reply with exactly one word: pong')
    console.log('      ', summary())
    assert.ok(!a.chat.entries().some((e) => e.role === 'error'), JSON.stringify(a.chat.entries().filter((e) => e.role === 'error')))
    assert.match(lastAssistant(a)?.content ?? '', /pong/i)
  })

  it('can use the editor tools (tool-call plumbing)', async () => {
    await a.chat.ask('Open Sources/main.swift and pin a note on the line with the bug in add() that explains how to fix it.')
    console.log('      ', summary())
    assert.ok(!a.chat.entries().some((e) => e.role === 'error' && !/tool|function/i.test(e.content)), JSON.stringify(a.chat.entries().filter((e) => e.role === 'error')))
    assert.strictEqual(a.chat.busy(), false)
    // the model is small and may skip the tool; when it uses it the note must land on a real line
    for (const n of a.notes.describe()) assert.ok(n.startLine >= 1 && n.startLine <= 12, `note at line ${n.startLine}`)
    assert.ok(toolRows(a).length > 0 || (lastAssistant(a)?.content.length ?? 0) > 0, 'a tool call or a reply')
    console.log(`       notes pinned: ${a.notes.describe().map((n) => `${n.path.split('/').pop()}:${n.startLine} "${n.label}"`).join(', ') || 'none'}`)
  })
})
